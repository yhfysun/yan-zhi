// 动态实测窗口 —— 正式测试类（2026-12-13）。
//
// ★ 用户诉求：「根据任务执行情况动态探测模型最适配的 Token 大小，而不是盲目用用户选的 1M」。
//   标称 1M 但真实端点只有几十 K 时，固定 ×25% 策略预算（256K）仍远超真实上限 →
//   上游在输入远未到 256K 时就 400 code:10005。实测窗口是对"标称可信"假设的修正。
//
// ★ 本测试钉死的判据（每条都对应一个真实误区）：
//   ① 无实测 → 完全兼容既有行为（finalBudget = 策略预算），不能一上线就改变所有模型。
//   ② 只收紧不放宽：实测值再大也不超过策略预算、不超过标称。
//   ③ 溢出样本带安全系数 0.7，且不卡临界点反复 400。
//   ④ 成功样本与溢出样本夹逼：不能把"已成功过的量"判成超窗口。
//   ⑤ isTokenOverflowError 必须拒绝纯 code:10005（上一轮误判工具协议的教训），
//      只有 context/length/token 字样才算溢出证据。
import { describe, expect, it } from 'vitest';
import {
  RUNTIME_WINDOW_FLOOR,
  RUNTIME_WINDOW_SAFETY,
  effectiveContextLimit,
  isTokenOverflowError,
  resolveWindowBudget,
  resolveWindowBudgetFromPolicy,
} from '@yan-zhi/shared';

const DECLARED_1M = 1048576;

describe('① 无实测样本：完全兼容既有策略预算', () => {
  it('sample 缺省 / null / 空对象 → finalBudget = 策略预算，source=policy', () => {
    const policy = effectiveContextLimit(DECLARED_1M);
    for (const s of [undefined, null, {}, { overflowAt: 0, maxSuccessTokens: 0 }]) {
      const r = resolveWindowBudget(DECLARED_1M, s);
      expect(r.finalBudget).toBe(policy);
      expect(r.source).toBe('policy');
    }
  });
});

describe('② 只收紧不放宽', () => {
  it('实测成功样本 > 策略预算 → finalBudget 仍 = 策略预算（不被放大）', () => {
    const r = resolveWindowBudget(DECLARED_1M, { maxSuccessTokens: 500_000 });
    expect(r.finalBudget).toBe(effectiveContextLimit(DECLARED_1M));
    expect(r.runtimeBudget).toBe(500_000);
  });

  it('实测值永不超过标称预算', () => {
    for (const declared of [32768, 131072, DECLARED_1M]) {
      const r = resolveWindowBudget(declared, { maxSuccessTokens: 10 ** 9 });
      expect(r.finalBudget).toBeLessThanOrEqual(effectiveContextLimit(declared));
    }
  });

  it('极小溢出样本也不低于 RUNTIME_WINDOW_FLOOR，且大于 0', () => {
    const r = resolveWindowBudget(DECLARED_1M, { overflowAt: 100 });
    expect(r.finalBudget).toBeGreaterThanOrEqual(RUNTIME_WINDOW_FLOOR);
    expect(r.finalBudget).toBeGreaterThan(0);
  });
});

describe('③ 溢出样本：安全系数 + 不卡临界', () => {
  it('只有溢出样本 → overflowAt × 0.7', () => {
    const r = resolveWindowBudget(DECLARED_1M, { overflowAt: 60_000 });
    expect(r.finalBudget).toBe(Math.round(60_000 * RUNTIME_WINDOW_SAFETY));
    expect(r.source).toBe('runtime-overflow');
  });

  it('安全系数 < 1（留余量，避免卡在边界反复 400）', () => {
    expect(RUNTIME_WINDOW_SAFETY).toBeGreaterThan(0);
    expect(RUNTIME_WINDOW_SAFETY).toBeLessThan(1);
  });

  it('spark 场景：标称 1M、真实 60K 溢出 → 预算落到 ~42K，而非 256K', () => {
    const r = resolveWindowBudget(DECLARED_1M, { overflowAt: 60_000 });
    expect(r.finalBudget).toBeLessThan(50_000);
    expect(r.finalBudget).toBeLessThan(r.policyBudget);
  });
});

describe('④ 成功与溢出夹逼', () => {
  it('成功样本高于溢出×系数 → 取成功样本（不能把已成功的量判成超）', () => {
    const r = resolveWindowBudget(DECLARED_1M, { maxSuccessTokens: 50_000, overflowAt: 60_000 });
    // 60K × 0.7 = 42K < 50K → 夹逼取 50K
    expect(r.finalBudget).toBe(50_000);
    expect(r.source).toBe('runtime-success');
  });

  it('溢出×系数高于成功样本 → 取安全溢出值', () => {
    const r = resolveWindowBudget(DECLARED_1M, { maxSuccessTokens: 20_000, overflowAt: 100_000 });
    expect(r.finalBudget).toBe(70_000);
    expect(r.source).toBe('runtime-overflow');
  });

  it('主动探针与 usage 取大者', () => {
    const r = resolveWindowBudget(DECLARED_1M, { maxSuccessTokens: 30_000, probedWindow: 80_000 });
    expect(r.runtimeBudget).toBe(80_000);
    expect(r.source).toBe('runtime-probe');
  });
});

describe('⑤b context-view 专用：从策略预算出发，不做二次 ×25%', () => {
  it('无实测 → finalBudget = 传入的策略预算原值（不二次折扣）', () => {
    const policy = 262144; // 已是 1M×25% 的策略预算
    const r = resolveWindowBudgetFromPolicy(policy, null);
    expect(r.finalBudget).toBe(policy);
    expect(r.policyBudget).toBe(policy);
  });

  it('实测溢出 → 从策略预算收紧到 overflow×0.7（不会变成 ×0.25×0.7）', () => {
    const r = resolveWindowBudgetFromPolicy(262144, { overflowAt: 60_000 });
    expect(r.finalBudget).toBe(42_000); // 60K × 0.7，不是 262144×0.25×0.7
    expect(r.finalBudget).toBeLessThan(262144);
  });

  it('真实小端点：策略 256K、overflow 60K → 实测层决定预算', () => {
    const r = resolveWindowBudgetFromPolicy(262144, { overflowAt: 60_000 });
    expect(r.source).toBe('runtime-overflow');
    expect(r.finalBudget).toBeLessThan(60_000);
  });
});

describe('⑤ isTokenOverflowError：拒绝误判 code:10005', () => {
  it('纯 code:10005 invalid request（上一轮实际报错）→ 不算溢出（防误判）', () => {
    const body = '{"error":{"code":10005,"message":"invalid request","type":"invalid_request_error"}}';
    expect(isTokenOverflowError(400, '10005', body)).toBe(false);
  });

  it('10005 + context length 字样 → 算溢出', () => {
    const body = '{"error":{"code":10005,"message":"maximum context length exceeded: 128000"}}';
    expect(isTokenOverflowError(400, '10005', body)).toBe(true);
  });

  it('标准 context_length_exceeded → 算溢出', () => {
    expect(isTokenOverflowError(400, 'context_length_exceeded', 'context length exceeded')).toBe(true);
  });

  it('非 400（如 429/500）一律不算', () => {
    expect(isTokenOverflowError(429, 'rate_limit', 'context length')).toBe(false);
    expect(isTokenOverflowError(500, '', 'maximum context')).toBe(false);
  });

  it('工具协议报错（does not support tools）不算溢出', () => {
    expect(isTokenOverflowError(400, 'invalid_request_error', 'model does not support tools')).toBe(false);
  });
});
