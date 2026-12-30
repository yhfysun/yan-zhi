// 历史图片注入字节预算守门单测（B1-2，2026-12-30）。
import { describe, expect, it } from 'vitest';
import {
  selectImagesWithinBudget,
  IMAGE_INJECT_MAX_SINGLE_BYTES,
  IMAGE_INJECT_TOTAL_BYTES,
  type ImagePartCandidate,
} from '../src/services/image-inject-budget.js';

const img = (path: string, bytes: number): ImagePartCandidate => ({
  path, mime: 'image/png', base64: 'A'.repeat(bytes),
});

describe('selectImagesWithinBudget（历史图片内联预算）', () => {
  it('单张超预算跳过，后续小图仍可内联', () => {
    const big = img('big.png', IMAGE_INJECT_MAX_SINGLE_BYTES + 1);
    const small = img('small.png', 1000);
    const r = selectImagesWithinBudget([big, small]);
    expect(r.kept.map((x) => x.path)).toEqual(['small.png']);
    expect(r.skipped).toEqual([{ path: 'big.png', reason: 'single', bytes: big.base64.length }]);
  });

  it('总量超预算时跳过超限图，后续仍能容纳的小图继续内联', () => {
    const opts = { maxSingleBytes: 1000, maxTotalBytes: 1500 };
    const r = selectImagesWithinBudget([img('a.png', 900), img('b.png', 700), img('c.png', 200)], opts);
    expect(r.kept.map((x) => x.path)).toEqual(['a.png', 'c.png']);
    expect(r.skipped.map((x) => [x.path, x.reason])).toEqual([['b.png', 'total']]);
  });

  it('恰好等于上限时全保留', () => {
    const opts = { maxSingleBytes: 1000, maxTotalBytes: 1000 };
    const r = selectImagesWithinBudget([img('a.png', 1000)], opts);
    expect(r.kept.length).toBe(1);
    expect(r.skipped.length).toBe(0);
  });

  it('空输入与默认预算常量 sane', () => {
    expect(selectImagesWithinBudget([])).toEqual({ kept: [], skipped: [] });
    expect(IMAGE_INJECT_MAX_SINGLE_BYTES).toBeLessThan(IMAGE_INJECT_TOTAL_BYTES);
    expect(IMAGE_INJECT_TOTAL_BYTES).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
});
