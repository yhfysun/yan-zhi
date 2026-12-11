import { describe, expect, it, vi } from 'vitest';
import {
  applyMutationResult,
  checkVerifyLedger,
  computePropertyHash,
  createVerifyLedger,
  hashSymbolSource,
  SIX_QUESTIONS,
  sixQuestionChecklist,
  type VerifyProperty,
} from './verify-ledger';

function goodProperty(overrides: Partial<VerifyProperty> = {}): VerifyProperty {
  const symbols = ['foo', 'bar'];
  return {
    id: 'workflow:状态机',
    statement: '已取消的任务不会再被执行',
    symbols,
    codeHash: computePropertyHash(symbols, { foo: 'a1', bar: 'b2' }),
    status: 'holds',
    mutationKilled: true,
    evidenceRef: 'receipt-1',
    verifiedAt: 100,
    ...overrides,
  };
}

function hashes(overrides: Record<string, string> = {}): Record<string, string> {
  return { foo: 'a1', bar: 'b2', ...overrides };
}

describe('verify ledger · 哈希锚点', () => {
  it('computePropertyHash 与符号顺序无关', () => {
    expect(computePropertyHash(['foo', 'bar'], hashes())).toBe(computePropertyHash(['bar', 'foo'], hashes()));
  });

  it('任一符号变化都会改变组合哈希', () => {
    const before = computePropertyHash(['foo', 'bar'], hashes());
    expect(computePropertyHash(['foo', 'bar'], hashes({ bar: 'changed' }))).not.toBe(before);
  });

  it('缺失符号哈希也会改变结果，且 hashSymbolSource 稳定可复现', () => {
    expect(computePropertyHash(['foo', 'missing'], hashes())).not.toBe(computePropertyHash(['foo', 'bar'], hashes()));
    expect(hashSymbolSource('function a(){}')).toBe(hashSymbolSource('function a(){}'));
    expect(hashSymbolSource('a')).not.toBe(hashSymbolSource('b'));
  });
});

describe('verify ledger · 建账本', () => {
  it('去重 id、裁剪字段，并保留有效状态', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      updatedAt: 200,
      properties: [
        goodProperty(),
        goodProperty({ id: 'workflow:状态机', statement: '重复' }),
        goodProperty({ id: 'x', symbols: [], status: 'stale' }),
      ],
    });
    expect(ledger.properties).toHaveLength(2);
    expect(ledger.properties[0].statement).not.toBe('重复');
    expect(ledger.properties[1].status).toBe('stale');
    expect(ledger.schemaVersion).toBe(1);
    expect(ledger.updatedAt).toBe(200);
  });
});

describe('verify ledger · 交付门禁', () => {
  it('全部有效且有证据 → ship，并保留原始账本', () => {
    const ledger = createVerifyLedger({ target: 'workflow', properties: [goodProperty()] });
    const result = checkVerifyLedger({ ledger, currentHashes: hashes(), now: 300 });
    expect(result.decision).toBe('ship');
    expect(result.refreshed.properties[0].status).toBe('holds');
    expect(result.summary).toContain('放行');
    expect(ledger.properties[0].status).toBe('holds');
  });

  it('★★ 代码哈希变化 → stale → blocked，即使原状态是 holds', () => {
    const ledger = createVerifyLedger({ target: 'workflow', properties: [goodProperty()] });
    const result = checkVerifyLedger({ ledger, currentHashes: hashes({ bar: 'new-hash' }), now: 300 });
    expect(result.decision).toBe('blocked');
    expect(result.refreshed.properties[0].status).toBe('stale');
    expect(result.issues.some((i) => i.reason === 'stale')).toBe(true);
    expect(result.summary).toContain('拦截');
  });

  it('★★ 未做变异验证 → conditional，不是直接放行', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      properties: [goodProperty({ mutationKilled: false })],
    });
    const result = checkVerifyLedger({ ledger, currentHashes: hashes() });
    expect(result.decision).toBe('conditional');
    expect(result.issues.some((i) => i.reason === 'not-mutated')).toBe(true);
  });

  it('缺证据引用 → conditional', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      properties: [goodProperty({ evidenceRef: undefined })],
    });
    expect(checkVerifyLedger({ ledger, currentHashes: hashes() }).decision).toBe('conditional');
  });

  it('broken 状态 → blocked', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      properties: [goodProperty({ status: 'broken' })],
    });
    expect(checkVerifyLedger({ ledger, currentHashes: hashes() }).decision).toBe('blocked');
  });

  it('空账本 → blocked', () => {
    const result = checkVerifyLedger({ ledger: createVerifyLedger({ target: 'x' }), currentHashes: hashes() });
    expect(result.decision).toBe('blocked');
    expect(result.issues.some((i) => i.reason === 'empty-symbols' && i.propertyId === '*')).toBe(true);
  });

  it('没有覆盖符号 → blocked', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      properties: [goodProperty({ symbols: [] })],
    });
    expect(checkVerifyLedger({ ledger, currentHashes: hashes() }).decision).toBe('blocked');
  });

  it('★ 调用方没提供相关哈希时不误判 stale（降级 conditional）', () => {
    const ledger = createVerifyLedger({ target: 'workflow', properties: [goodProperty()] });
    const result = checkVerifyLedger({ ledger, currentHashes: {} });
    expect(result.refreshed.properties[0].status).toBe('holds');
    expect(result.decision).toBe('ship');
  });

  it('hard issue 优先于 soft issue', () => {
    const ledger = createVerifyLedger({
      target: 'workflow',
      properties: [goodProperty({ mutationKilled: false })],
    });
    const result = checkVerifyLedger({ ledger, currentHashes: hashes({ foo: 'changed' }) });
    expect(result.decision).toBe('blocked');
    expect(result.refreshed.properties[0].status).toBe('stale');
  });
});

describe('verify ledger · 变异验证与六问题', () => {
  it('★ 植入 bug 后性质失败 → mutationKilled=true，状态 holds', () => {
    const p = applyMutationResult(goodProperty({ mutationKilled: false }), true, 'mutant-1');
    expect(p.mutationKilled).toBe(true);
    expect(p.status).toBe('holds');
    expect(p.evidenceRef).toBe('mutant-1');
  });

  it('★★ 植入 bug 后性质仍通过 → 空洞断言，标记 broken', () => {
    const p = applyMutationResult(goodProperty(), false);
    expect(p.mutationKilled).toBe(false);
    expect(p.status).toBe('broken');
    expect(checkVerifyLedger({
      ledger: createVerifyLedger({ target: 'x', properties: [p] }),
      currentHashes: hashes(),
    }).decision).toBe('blocked');
  });

  it('六问题覆盖状态/变迁/前置/后置/不变量/活性', () => {
    expect(SIX_QUESTIONS.map((q) => q.label)).toEqual(['状态', '变迁', '前置条件', '后置条件', '不变量', '活性']);
    const list = sixQuestionChecklist();
    expect(list).toContain('1. 状态');
    expect(list).toContain('6. 活性');
  });

  it('时间戳由 now 覆盖，便于确定性测试', () => {
    vi.spyOn(Date, 'now').mockReturnValue(999);
    const result = checkVerifyLedger({
      ledger: createVerifyLedger({ target: 'x', properties: [goodProperty()] }),
      currentHashes: hashes(),
      now: 777,
    });
    expect(result.refreshed.updatedAt).toBe(777);
    vi.restoreAllMocks();
  });
});
