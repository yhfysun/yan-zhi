/**
 * 后台子智能体回传「总量预算」单测（2026-12-31 P1-3）。
 *
 * 钉住：① 预算内放行且记账；② 超预算走落盘占位（含路径与首尾节选）；
 * ③ 记账只记内联预估（不因全文落盘而饿死后续小回传）；④ 每任务独立记账；
 * ⑤ 纯判定函数边界。落盘用假实现注入，不碰真实文件系统。
 */
import { describe, it, expect } from 'vitest';
import {
  decideDeliveryOverBudget,
  backgroundDeliveryOverBudgetText,
  takeBackgroundDeliveryQuota,
  resetBackgroundDeliveryQuotaForTest,
  BACKGROUND_DELIVERY_TOTAL_CAP_CHARS,
  BG_INLINE_ESTIMATE_CHARS,
} from '../src/services/subagent-delivery-budget.js';

const K = 1024;
/** 假落盘：记下调用并返回固定路径 */
function fakeSpill() {
  const calls: Array<{ conversationId: string; textLen: number }> = [];
  const fn = (opts: { conversationId: string; toolName: string; text: string }) => {
    calls.push({ conversationId: opts.conversationId, textLen: opts.text.length });
    return { text: opts.text, path: 'C:/fake/spill.txt', spilled: true };
  };
  return { fn: fn as any, calls };
}

describe('decideDeliveryOverBudget（纯判定）', () => {
  it('★ 预算内放行', () => {
    expect(decideDeliveryOverBudget(0, 48 * K, 96 * K).allowed).toBe(true);
    expect(decideDeliveryOverBudget(48 * K, 48 * K, 96 * K).allowed).toBe(true); // 恰好打满
  });
  it('★ 超预算拒绝', () => {
    expect(decideDeliveryOverBudget(48 * K, 48 * K + 1, 96 * K).allowed).toBe(false);
    expect(decideDeliveryOverBudget(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS, 1).allowed).toBe(false);
  });
});

describe('backgroundDeliveryOverBudgetText（占位行）', () => {
  it('★ 含落盘路径与首尾节选，中段省略', () => {
    const text = 'HEAD_MARKER' + '-'.repeat(8 * K) + 'TAIL_MARKER';
    const out = backgroundDeliveryOverBudgetText(text, 'C:/fake/spill.txt');
    expect(out).toContain('C:/fake/spill.txt');
    expect(out).toContain('file_read');
    expect(out).toContain('HEAD_MARKER');
    expect(out).toContain('TAIL_MARKER');
    expect(out.length, '★ 占位行应远小于原文').toBeLessThan(text.length / 2);
  });
  it('★ 落盘不可用时仍有节选（不丢信息量下限）', () => {
    const text = 'HEAD' + '-'.repeat(5 * K) + 'TAIL';
    const out = backgroundDeliveryOverBudgetText(text, undefined);
    expect(out).toContain('落盘不可用');
    expect(out).toContain('HEAD');
    expect(out).toContain('TAIL');
  });
});

describe('takeBackgroundDeliveryQuota（按任务记账）', () => {
  it('★★ 预算内逐条放行；打满后超预算回传走落盘占位', () => {
    const task = { conversationId: 'conv_p1x' };
    const { fn, calls } = fakeSpill();
    // 两条 48K 打满 96K 预算
    const r1 = takeBackgroundDeliveryQuota(task, 'a'.repeat(48 * K), { spill: fn });
    expect(r1.allowed).toBe(true);
    const r2 = takeBackgroundDeliveryQuota(task, 'b'.repeat(48 * K), { spill: fn });
    expect(r2.allowed).toBe(true);
    expect(calls.length).toBe(0); // 预算内不落盘
    // 第三条 48K：超预算 → 落盘 + 占位
    const r3 = takeBackgroundDeliveryQuota(task, 'c'.repeat(48 * K), { spill: fn });
    expect(r3.allowed).toBe(false);
    expect(r3.overBudgetText).toContain('C:/fake/spill.txt');
    expect(r3.overBudgetText).toContain('file_read');
    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual({ conversationId: 'conv_p1x', textLen: 48 * K });
  });

  it('★★ 超预算后小额回传不再被饿死（记账只记内联预估）', () => {
    const task = { conversationId: 'conv_p1y' };
    const { fn } = fakeSpill();
    // 首条就超预算（> 96K）：被拒、全文落盘、记账只推进 ~3KB 内联预估
    const huge = takeBackgroundDeliveryQuota(task, 'x'.repeat(96 * K + 1), { spill: fn });
    expect(huge.allowed).toBe(false);
    const small = takeBackgroundDeliveryQuota(task, 'hello', { spill: fn });
    // 记账推进 ~3KB（BG_INLINE_ESTIMATE_CHARS），远小于 96K 预算 → 小回传放行
    expect(small.allowed).toBe(true);
  });

  it('★★ 每任务独立记账（WeakMap 按对象键）', () => {
    const t1 = { conversationId: 'c1' };
    const t2 = { conversationId: 'c2' };
    const { fn } = fakeSpill();
    const full = 'y'.repeat(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS);
    expect(takeBackgroundDeliveryQuota(t1, full, { spill: fn }).allowed).toBe(true);
    // t2 是另一个任务：预算独立，同体积第一条仍放行
    expect(takeBackgroundDeliveryQuota(t2, full, { spill: fn }).allowed).toBe(true);
    // t1 已打满：再小也超
    expect(takeBackgroundDeliveryQuota(t1, 'z', { spill: fn }).allowed).toBe(false);
  });

  it('★★ 落盘失败（spilled=false）时占位行退化为无路径节选，仍拒绝内联全文', () => {
    const task = { conversationId: 'c1' };
    const failingSpill = (() => ({ text: 'x', spilled: false })) as any;
    takeBackgroundDeliveryQuota(task, 'q'.repeat(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS), { spill: failingSpill });
    const r = takeBackgroundDeliveryQuota(task, 'w'.repeat(10 * K), { spill: failingSpill });
    expect(r.allowed).toBe(false);
    expect(r.overBudgetText).toContain('落盘不可用');
    expect(r.overBudgetText).toContain('w'.repeat(100)); // 头部节选仍在
  });

  it('★★ conversationId 缺失时不尝试落盘，直接给无路径占位', () => {
    const task = {};
    const { fn, calls } = fakeSpill();
    takeBackgroundDeliveryQuota(task, 'q'.repeat(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS), { spill: fn });
    const r = takeBackgroundDeliveryQuota(task, 'w'.repeat(10 * K), { spill: fn });
    expect(r.allowed).toBe(false);
    expect(calls.length).toBe(0);
    expect(r.overBudgetText).toContain('落盘不可用');
  });

  it('★ 测试钩子可清空记账', () => {
    const task = { conversationId: 'c1' };
    const { fn } = fakeSpill();
    takeBackgroundDeliveryQuota(task, 'q'.repeat(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS), { spill: fn });
    resetBackgroundDeliveryQuotaForTest(task);
    expect(takeBackgroundDeliveryQuota(task, 'q'.repeat(BACKGROUND_DELIVERY_TOTAL_CAP_CHARS), { spill: fn }).allowed).toBe(true);
  });

  it('★ 记账推进量 = 内联预估常量（锚点，防误改饿死后续回传）', () => {
    expect(BG_INLINE_ESTIMATE_CHARS).toBe(2 * 1024 + 800 + 256);
  });
});
