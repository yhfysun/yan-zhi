import { describe, it, expect } from 'vitest';
import {
  maybeNoticeCost,
  formatCostNotice,
  DEFAULT_COST_BUDGET,
  type CostNoticeState,
} from './cost-notice.js';

/**
 * D4 的核心判据：**只提醒，程序不停**。
 *
 * ★ 变异验证要求：
 *   · 删掉 hardStop 分支（让它永远返回 exceeded）⇒ 「硬停」用例**必须**打红；
 *   · 去掉整倍数去重（每次都返回 exceeded）⇒ 「同档位不重复提醒」用例**必须**打红；
 *   · 把 `!cfg.enabled` 的短路删掉 ⇒ 「关闭后不提醒」用例**必须**打红。
 */

const cfg = { ...DEFAULT_COST_BUDGET }; // enabled:true, limit:5, warnRatio:0.8, hardStop:0
const fresh = (): CostNoticeState => ({ noticedUnits: 0, warned: false });

describe('默认配置：只提醒，绝不停', () => {
  it('¥1 → 不提醒（离阈值还远）', () => {
    expect(maybeNoticeCost(1, cfg, fresh()).kind).toBeNull();
  });

  it('★ ¥4（80%）→ 预警一次', () => {
    const r = maybeNoticeCost(4, cfg, fresh());
    expect(r.kind).toBe('warn');
    expect(r.next.warned).toBe(true);
  });

  it('★ ¥4.5 且已预警过 → 不再提醒（否则每轮都弹）', () => {
    const r = maybeNoticeCost(4.5, cfg, { noticedUnits: 0, warned: true });
    expect(r.kind).toBeNull();
  });

  it('★ ¥5 → 跨第 1 个档位，提醒 exceeded', () => {
    const r = maybeNoticeCost(5, cfg, fresh());
    expect(r.kind).toBe('exceeded');
    expect(r.units).toBe(1);
    expect(r.next.noticedUnits).toBe(1);
  });

  it('★ ¥9 且已提醒过档位 1 → 不重复提醒（整倍数去重）', () => {
    const r = maybeNoticeCost(9, cfg, { noticedUnits: 1, warned: true });
    expect(r.kind).toBeNull();
  });

  it('★ ¥10 → 跨第 2 个档位，再提醒一次', () => {
    const r = maybeNoticeCost(10, cfg, { noticedUnits: 1, warned: true });
    expect(r.kind).toBe('exceeded');
    expect(r.units).toBe(2);
  });

  it('★★ 出厂配置下永远不返回 hard_stop（D4 的保证）', () => {
    for (const used of [5, 50, 500, 5000]) {
      expect(maybeNoticeCost(used, cfg, fresh()).kind).not.toBe('hard_stop');
    }
  });
});

describe('hardStopCny：D4 的唯一例外（默认 0 = 永不启用）', () => {
  const hard = { ...cfg, hardStopCny: 8 };

  it('未达硬停线 → 正常走提醒，不停', () => {
    expect(maybeNoticeCost(7, hard, fresh()).kind).toBe('exceeded');
  });

  it('★ 达到硬停线 → hard_stop', () => {
    const r = maybeNoticeCost(8, hard, fresh());
    expect(r.kind).toBe('hard_stop');
  });

  it('硬停线为 0（默认）⇒ 花到天上去也不停', () => {
    expect(maybeNoticeCost(9_999_999, cfg, fresh()).kind).toBe('exceeded');
  });
});

describe('开关与边界', () => {
  it('★ enabled:false ⇒ 不提醒（但调用方仍要记账）', () => {
    expect(maybeNoticeCost(100, { ...cfg, enabled: false }, fresh()).kind).toBeNull();
  });

  it('limitCny=0 ⇒ 关闭提醒', () => {
    expect(maybeNoticeCost(100, { ...cfg, limitCny: 0 }, fresh()).kind).toBeNull();
  });

  it('★★ 硬停独立于 enabled / limitCny：关掉提醒也照样硬停（方案 A 唯一自动停）', () => {
    expect(maybeNoticeCost(8, { ...cfg, enabled: false, hardStopCny: 8 }, fresh()).kind).toBe('hard_stop');
    expect(maybeNoticeCost(8, { ...cfg, limitCny: 0, hardStopCny: 8 }, fresh()).kind).toBe('hard_stop');
  });

  it('★ 硬停线低于预警线 ⇒ 直接 hard_stop，不会先发提醒', () => {
    expect(maybeNoticeCost(3, { ...cfg, hardStopCny: 3 }, fresh()).kind).toBe('hard_stop');
  });

  it('负数 / NaN / 脏输入不炸，且不当成已超阈值', () => {
    expect(maybeNoticeCost(-5, cfg, fresh()).kind).toBeNull();
    expect(maybeNoticeCost(Number.NaN, cfg, fresh()).kind).toBeNull();
    expect(maybeNoticeCost(5, undefined, fresh()).kind).toBeNull();
  });

  it('档位状态异常（负数）被钳到 0，不会导致漏提醒', () => {
    expect(maybeNoticeCost(5, cfg, { noticedUnits: -3, warned: false }).kind).toBe('exceeded');
  });
});

describe('文案：模板生成，零模型调用', () => {
  it('含金额与「不会自动停止」', () => {
    const t = formatCostNotice(5.03, 5);
    expect(t).toContain('¥5.03'); // ≥1 元显示 2 位（方案 §3.5 的金额格式）
    expect(t).toContain('不会自动停止');
  });

  it('★ 有未计价调用时必须提示（否则用户以为没花钱）', () => {
    expect(formatCostNotice(5, 5, { unpricedCalls: 2 })).toContain('另有 2 次调用未配置价格');
  });

  it('★ 未真写进度时不能谎称"进度已写入"', () => {
    const t = formatCostNotice(5, 5, { didWriteProgress: false });
    expect(t).toContain('进度尚未写入');
    // 写了就不该出现这句
    expect(formatCostNotice(5, 5, { didWriteProgress: true })).not.toContain('进度尚未写入');
  });

  it('按模型给出花费构成与占比', () => {
    const t = formatCostNotice(1.87, 5, {
      byModel: [{ label: 'deepseek-v4-pro', cny: 1.62 }, { label: 'doubao-flash', cny: 0.25 }],
    });
    expect(t).toContain('deepseek-v4-pro');
    expect(t).toContain('87%');
  });

  it('小额 4 位、≥1 元 2 位（否则 ¥0.0032 显示成 ¥0.00）', () => {
    expect(formatCostNotice(0.0032, 5)).toContain('¥0.0032');
    expect(formatCostNotice(12.345, 5)).toContain('¥12.35');
  });

  it('★★★ warn 档没过阈值不得说「已超过」（2026-12-31 用户实报：¥4.03 触发 80% 预警却喊超了 ¥5）', () => {
    const t = formatCostNotice(4.03, 5, { kind: 'warn' });
    expect(t).toContain('¥4.03');
    expect(t, '★ 没过阈值就说超过 —— 文案说谎').not.toContain('已超过');
    expect(t).toContain('¥5.00');
    expect(t).toContain('不会自动停止');
    // exceeded 档保持原口径
    expect(formatCostNotice(5.03, 5, { kind: 'exceeded' })).toContain('已超过');
    // 不传 kind 兼容旧调用（默认 exceeded 口径）
    expect(formatCostNotice(5.03, 5)).toContain('已超过');
  });

  it('★ hard_stop 文案说「任务已停止」，不得再说「不会自动停止」', () => {
    const t = formatCostNotice(8, 5, { kind: 'hard_stop', hardStopCny: 8 });
    expect(t).toContain('任务已停止');
    expect(t).toContain('¥8.00');
    expect(t).not.toContain('不会自动停止');
  });
});
