// 贴图（钉屏）窗的纯几何/状态计算（2026-12-14）。
// 单独成模块只为了能脱离 Electron 被 node --test / vitest 覆盖：缩放步长、
// 透明度步进、以中心为锚点重设尺寸并钳制到工作区，这些都是贴图「手感」的核心，
// 一旦算错就会出现「越缩越偏出屏幕」「透明度一下就没了」这类很难在真机逐个试的问题。
'use strict';

// 缩放：以视觉尺寸为锚，逐步 ±10%，避免一步跳太大。范围给足，既能让小图放大看清，
// 也能把大截图缩到角落当参照。
const MIN_SCALE = 0.2;
const MAX_SCALE = 6;
const SCALE_STEP = 1.1;

// 透明度：Shift+滚轮调，给一个下限防止整窗隐形到「找不回来」。
const MIN_OPACITY = 0.25;
const MAX_OPACITY = 1;
const OPACITY_STEP = 0.08;

// 逻辑像素上下限：贴图窗最小留一点可点的边，最大不超过常见单屏。
const MIN_LOGICAL = 16;
const MAX_LOGICAL = 6000;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** 选区（逻辑像素）→ 贴图窗初始逻辑尺寸。直接沿用用户框到的大小，钳到合理区间。 */
function initialLogicalSize(rect) {
  const r = rect || {};
  const w = Math.round(Number(r.width) || 0);
  const h = Math.round(Number(r.height) || 0);
  return {
    width: clamp(w || MIN_LOGICAL, MIN_LOGICAL, MAX_LOGICAL),
    height: clamp(h || MIN_LOGICAL, MIN_LOGICAL, MAX_LOGICAL),
  };
}

/**
 * 按方向推进一步缩放比例。dir>0 放大、dir<0 缩小。
 * 到边界时返回原值并标记 applied=false，页面/主进程可据此不再重设 bounds。
 */
function nextScale(currentScale, dir) {
  const cur = Number.isFinite(currentScale) && currentScale > 0 ? currentScale : 1;
  const factor = dir > 0 ? SCALE_STEP : dir < 0 ? 1 / SCALE_STEP : 1;
  const next = clamp(cur * factor, MIN_SCALE, MAX_SCALE);
  const applied = Math.abs(next - cur) > 1e-6;
  return { scale: applied ? next : cur, applied };
}

/** 推进一步透明度。delta>0 更实、delta<0 更透；round 到 2 位避免浮点长尾。 */
function nextOpacity(current, delta) {
  const cur = Number.isFinite(current) ? current : MAX_OPACITY;
  const step = delta > 0 ? OPACITY_STEP : delta < 0 ? -OPACITY_STEP : 0;
  return Math.round(clamp(cur + step, MIN_OPACITY, MAX_OPACITY) * 100) / 100;
}

/**
 * 以「中心点不动」为原则算新窗口边界（缩放时视觉锚点稳定），再钳制进工作区：
 *  - 窗体小于工作区时：保证至少可见，越界就往回推；
 *  - 窗体不小于工作区时：左上角贴工作区原点，避免负坐标彻底看不到。
 * @param baseCenter {x,y} 逻辑屏幕坐标（缩放前窗口中心）
 * @param size       {width,height} 新逻辑尺寸
 * @param workArea   {x,y,width,height} 目标显示器工作区（逻辑坐标）
 */
function boundsFromCenter(baseCenter, size, workArea) {
  const wa = workArea || { x: 0, y: 0, width: size.width, height: size.height };
  const cx = Number.isFinite(baseCenter && baseCenter.x) ? baseCenter.x : wa.x + wa.width / 2;
  const cy = Number.isFinite(baseCenter && baseCenter.y) ? baseCenter.y : wa.y + wa.height / 2;
  if (size.width >= wa.width || size.height >= wa.height) {
    return { x: Math.round(wa.x), y: Math.round(wa.y), width: Math.round(size.width), height: Math.round(size.height) };
  }
  const x = clamp(Math.round(cx - size.width / 2), wa.x, Math.round(wa.x + wa.width - size.width));
  const y = clamp(Math.round(cy - size.height / 2), wa.y, Math.round(wa.y + wa.height - size.height));
  return { x, y, width: Math.round(size.width), height: Math.round(size.height) };
}

/** 当前逻辑尺寸 → 某缩放比例下的尺寸（用于按 base 尺寸 × scale 重设窗口）。 */
function sizeAtScale(baseSize, scale) {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    width: clamp(Math.round(baseSize.width * s), MIN_LOGICAL, MAX_LOGICAL),
    height: clamp(Math.round(baseSize.height * s), MIN_LOGICAL, MAX_LOGICAL),
  };
}

module.exports = {
  MIN_SCALE, MAX_SCALE, SCALE_STEP,
  MIN_OPACITY, MAX_OPACITY, OPACITY_STEP,
  MIN_LOGICAL, MAX_LOGICAL,
  clamp,
  initialLogicalSize,
  nextScale,
  nextOpacity,
  boundsFromCenter,
  sizeAtScale,
};
