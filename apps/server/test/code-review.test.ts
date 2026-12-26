/**
 * 独立代码审查的守门测试（2026-12-05 · Selune-Agent工程机制接入方案 §5.3）
 *
 * ★ 这个文件守三条命门：
 *   ① **解析容错** —— 模型输出带围栏、带解释文字、中文冒号，都必须能抠出 JSON；
 *      抠不出时**不能默认通过**（证据不足 ⇒ 阻断）。
 *   ② **无位置不算阻断** —— 阻断项必须对应具体代码位置或证据缺口，
 *      否则审查 Agent 会退化成"泛泛吐槽机器"，真问题被淹没。
 *   ③ **打回轮次上限** —— 同一轮最多自动打回 2 次，超过转人工；
 *      且"审查 Agent 挂了"也计入轮次，不能因此放行代码。
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
  parseReviewResult,
  decideReject,
  buildReviewContext,
  type ReviewResult,
  resolveReviewerModel,
} from '../src/services/code-review.js';

describe('★★ 解析：模型输出必须能抠出 JSON', () => {
  it('标准 JSON 直接解析', () => {
    const r = parseReviewResult(JSON.stringify({
      status: 'passed',
      blockingFindings: [],
      nonBlockingFindings: [],
      missingTests: [],
      evidenceGaps: [],
    }));
    expect(r.status).toBe('passed');
  });

  it('带 ```json 围栏也能解析', () => {
    const r = parseReviewResult('```json\n{"status":"changes_requested","blockingFindings":[{"title":"空指针","file":"a.ts","line":10,"reason":"x"}]}\n```');
    expect(r.status).toBe('changes_requested');
    expect(r.blockingFindings.length).toBe(1);
  });

  it('JSON 前后带解释文字也能解析', () => {
    const r = parseReviewResult('我审查完了，结论如下：\n{"status":"passed","blockingFindings":[]}\n以上。');
    expect(r.status).toBe('passed');
  });

  it('中文状态词能归一化', () => {
    expect(parseReviewResult('{"status":"通过"}').status).toBe('passed');
    expect(parseReviewResult('{"status":"打回"}').status).toBe('changes_requested');
    expect(parseReviewResult('{"status":"阻断"}').status).toBe('blocked');
  });

  it('★ 解析不出来 ⇒ 视为证据不足，不得默认通过', () => {
    const r = parseReviewResult('我觉得这段代码写得挺好的。');
    expect(r.status).toBe('blocked');
    expect(r.evidenceGaps.length).toBeGreaterThan(0);
  });

  it('空输出也不得默认通过', () => {
    const r = parseReviewResult('');
    expect(r.status).toBe('blocked');
  });

  it('非法 JSON ⇒ 记为证据缺口', () => {
    const r = parseReviewResult('{status: passed,}');
    expect(r.status).toBe('blocked');
    expect(r.evidenceGaps[0]).toContain('JSON');
  });

  it('未知状态归一为 pending（不是通过）', () => {
    expect(parseReviewResult('{"status":"whatever"}').status).toBe('pending');
  });
});

describe('★★ 阻断项有效性：没有位置的不算阻断项', () => {
  it('有 file 的阻断项被保留', () => {
    const r = parseReviewResult(JSON.stringify({
      status: 'changes_requested',
      blockingFindings: [{
        title: '空指针',
        file: 'src/a.ts',
        line: 10,
        reason: '可能为 undefined',
        impact: '筛选后首屏会崩溃',
        fix: '在访问字段前保留空值分支并补边界测试',
      }],
    }));
    expect(r.blockingFindings.length).toBe(1);
    expect(r.blockingFindings[0].file).toBe('src/a.ts');
    expect(r.blockingFindings[0].line).toBe(10);
    expect(r.blockingFindings[0].impact).toContain('崩溃');
    expect(r.blockingFindings[0].fix).toContain('空值分支');
  });

  it('★ 没有 file 也没有 evidenceGap 的条目被丢弃（不是阻断项）', () => {
    const r = parseReviewResult(JSON.stringify({
      status: 'changes_requested',
      blockingFindings: [
        { title: '感觉不太好', reason: '读不懂' },
        { title: '空指针', file: 'src/a.ts', reason: '可能为 undefined' },
      ],
    }));
    expect(r.blockingFindings.length).toBe(1);
    expect(r.blockingFindings[0].file).toBe('src/a.ts');
  });

  it('有 evidenceGap 标记的条目即使无 file 也保留', () => {
    const r = parseReviewResult(JSON.stringify({
      status: 'changes_requested',
      blockingFindings: [{ title: '缺少验证', evidenceGap: '没有 typecheck 证据', reason: '无法确认' }],
    }));
    expect(r.blockingFindings.length).toBe(1);
  });

  it('完全空的条目被丢弃', () => {
    const r = parseReviewResult(JSON.stringify({
      status: 'changes_requested',
      blockingFindings: [null, 'garbage', {}, { title: '', reason: '' }],
    }));
    expect(r.blockingFindings.length).toBe(0);
  });
});

describe('★★ 打回判定：轮次上限与证据不足', () => {
  const passed: ReviewResult = {
    status: 'passed', blockingFindings: [], nonBlockingFindings: [], missingTests: [], evidenceGaps: [],
  };
  const withBlock: ReviewResult = {
    status: 'changes_requested',
    blockingFindings: [{ title: 'x', file: 'a.ts', reason: 'y' }],
    nonBlockingFindings: [], missingTests: [], evidenceGaps: [],
  };

  it('审查通过 ⇒ 不打回', () => {
    const d = decideReject({ result: passed, rejectCount: 0 });
    expect(d.shouldReject).toBe(false);
    expect(d.needsHuman).toBe(false);
  });

  it('有阻断项 ⇒ 打回，轮次 +1', () => {
    const d = decideReject({ result: withBlock, rejectCount: 0 });
    expect(d.shouldReject).toBe(true);
    expect(d.nextRound).toBe(1);
    expect(d.reason).toContain('阻断项');
  });

  it('★ 第 2 次仍可自动打回（上限是 2 次）', () => {
    const d = decideReject({ result: withBlock, rejectCount: 1 });
    expect(d.shouldReject).toBe(true);
    expect(d.nextRound).toBe(2);
  });

  it('★ 超过上限 ⇒ 转人工，不再自动打回', () => {
    const d = decideReject({ result: withBlock, rejectCount: 2 });
    expect(d.shouldReject).toBe(false);
    expect(d.needsHuman).toBe(true);
    expect(d.reason).toContain('上限');
  });

  it('★ 证据不足（解析不出结论）⇒ 也要打回，不能放行', () => {
    const d = decideReject({ result: parseReviewResult('看起來還行'), rejectCount: 0 });
    expect(d.shouldReject).toBe(true);
    expect(d.reason).toContain('证据不足');
  });

  it('blocked 状态且已到上限 ⇒ 转人工', () => {
    const d = decideReject({ result: { ...passed, status: 'blocked' }, rejectCount: 5 });
    expect(d.needsHuman).toBe(true);
  });
});

describe('★★ 审查上下文包：不得塞入整仓库', () => {
  it('包含需求、基线、变更文件与 diff', () => {
    const ctx = buildReviewContext({
      requirement: '实现登录页',
      baseRevision: 'abc123',
      branch: 'codex/task-1',
      changedFiles: ['src/login.vue'],
      diff: '@@ -1 +1 @@\n-old\n+new',
      verificationSummary: 'typecheck passed',
    });
    expect(ctx).toContain('实现登录页');
    expect(ctx).toContain('abc123');
    expect(ctx).toContain('src/login.vue');
    expect(ctx).toContain('typecheck passed');
  });

  it('★ diff 被截断（防止整仓库塞进上下文）', () => {
    const huge = 'x'.repeat(500_000);
    const ctx = buildReviewContext({
      requirement: 'r', baseRevision: 'a', branch: 'b', diff: huge,
    });
    expect(ctx.length).toBeLessThan(200_000);
    expect(ctx.length).toBeGreaterThan(100_000);  // 确实截断了但不是清空
  });

  it('变更文件数量有上限', () => {
    const many = Array.from({ length: 1000 }, (_, i) => `f${i}.ts`);
    const ctx = buildReviewContext({
      requirement: 'r', baseRevision: 'a', branch: 'b', changedFiles: many,
    });
    expect(ctx).toContain('f0.ts');
    expect(ctx).not.toContain('f999.ts');
  });

  it('输出结构说明里包含硬性要求（位置要求、只读要求）', () => {
    const ctx = buildReviewContext({ requirement: 'r', baseRevision: 'a', branch: 'b' });
    expect(ctx).toContain('file');
    expect(ctx).toContain('不能修改任何代码');
  });
});

describe('审查员模型配置（2026-12-05 用户拍板：默认跟主智能体一样）', () => {
  const save = { p: process.env.YANZHI_REVIEWER_PLATFORM_ID, m: process.env.YANZHI_REVIEWER_MODEL_ID };
  afterEach(() => {
    if (save.p === undefined) delete process.env.YANZHI_REVIEWER_PLATFORM_ID;
    else process.env.YANZHI_REVIEWER_PLATFORM_ID = save.p;
    if (save.m === undefined) delete process.env.YANZHI_REVIEWER_MODEL_ID;
    else process.env.YANZHI_REVIEWER_MODEL_ID = save.m;
  });

  it('★ 什么都不配 ⇒ 返回空 ⇒ runSubAgent 缺省沿用主智能体模型', () => {
    const r = resolveReviewerModel();
    expect(r).toEqual({});
  });

  it('环境变量可全局指定平台/模型', () => {
    process.env.YANZHI_REVIEWER_PLATFORM_ID = 'platform_lite';
    process.env.YANZHI_REVIEWER_MODEL_ID = 'model_fast';
    expect(resolveReviewerModel()).toEqual({ platformId: 'platform_lite', modelId: 'model_fast' });
  });

  it('显式传参优先于环境变量', () => {
    process.env.YANZHI_REVIEWER_PLATFORM_ID = 'from_env';
    expect(resolveReviewerModel({ platformId: 'explicit' }).platformId).toBe('explicit');
  });

  it('空白字符串视同未配置（不传脏值）', () => {
    process.env.YANZHI_REVIEWER_PLATFORM_ID = '   ';
    expect(resolveReviewerModel()).toEqual({});
    expect(resolveReviewerModel({ platformId: '  ' }).platformId).toBeUndefined();
  });
});
