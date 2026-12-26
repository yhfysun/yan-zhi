// 智造设计 · 路径 B 合成：把模型生成的材质图按原始房间区域裁切，再叠回原始墙/门窗/家具几何线。
// 所有输入图（模型输出、房间 mask、几何叠加层）必须为同一方形导出尺寸。

import {
  DESIGN_GEOMETRY_SCHEMA,
  DESIGN_GEOMETRY_SCHEMA_VERSION,
  type DesignGeometryPayload,
} from '@yan-zhi/shared';
import type { DesignGeometryConditions } from './designStudioGeometryExport';

export const DESIGN_GEOMETRY_RASTER_SIZE = 1024;

export interface RasterizedPlanGeometryAssets {
  /** 无文字标注的纯墙线/门窗 SVG（同一 1024×1024 方形坐标系）。 */
  lineworkSvg: string;
  /** 干净户型线稿 SVG：保留房间名、房间底色、家具与墙门窗，去掉轴号/尺寸/门窗编号/面积/图签。 */
  cleanPlanSvg: string;
  /** 发给模型的参考图：由干净户型线稿 SVG 栅格化的 PNG。 */
  cleanLineArtDataUrl: string;
  overlayDataUrl: string;
  roomMaskDataUrl: string;
  wallMaskDataUrl: string;
  openingMaskDataUrl: string;
  contourMaskDataUrl: string;
  furnitureMaskDataUrl: string;
  roomMaskPalette: Record<string, string>;
  conditions: DesignGeometryConditions;
}

/**
 * 组装发给网关的结构化几何资产：纯墙线/门窗 SVG + 类别 mask PNG + 确定性条件 JSON。
 * 网关不再需要从参考位图颜色阈值里猜房间/墙体/门窗。
 */
export function buildDesignGeometryPayload(assets: RasterizedPlanGeometryAssets): DesignGeometryPayload {
  return {
    schema: DESIGN_GEOMETRY_SCHEMA,
    schemaVersion: DESIGN_GEOMETRY_SCHEMA_VERSION,
    conditions: assets.conditions,
    assets: {
      linework_svg: assets.lineworkSvg,
      plan_svg: assets.cleanPlanSvg,
      wall_mask_png: assets.wallMaskDataUrl,
      opening_mask_png: assets.openingMaskDataUrl,
      room_mask_png: assets.roomMaskDataUrl,
      contour_mask_png: assets.contourMaskDataUrl,
      furniture_mask_png: assets.furnitureMaskDataUrl,
      overlay_png: assets.overlayDataUrl,
      room_mask_palette: assets.roomMaskPalette,
    },
  };
}

export interface GeometryLockMetrics {
  /** 模型原始输出中墙体掩膜附近存在图像边缘的比例，用于粗筛空白/跑偏结果。 */
  wallEdgeCoverage: number;
  openingEdgeCoverage: number;
  /** 非纯白像素占比，用于拦截空图。 */
  nonWhiteRatio: number;
}

export interface GeometryLockResult {
  dataUrl: string;
  metrics: GeometryLockMetrics;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('几何合成图片解码失败'));
    image.src = src;
  });
}

/**
 * 纯像素合成：房间 mask 为白色（>=128）的区域保留模型材质，黑色/边缘外区域回填白色纸张。
 * 导出为纯函数，便于 Node 测试直接验证 mask 裁切行为。
 */
export function maskGeneratedPlanPixels(
  generated: Uint8ClampedArray,
  roomMask: Uint8ClampedArray,
  size: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(generated.length);
  const pixelCount = Math.min(Math.floor(generated.length / 4), Math.floor(roomMask.length / 4), size * size);
  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4;
    const maskOffset = offset;
    // 房间 mask 使用红/绿/蓝等独立彩色；按最大通道判定，避免彩色房间被当成半透明而整体发白。
    const maskValue = Math.max(
      roomMask[maskOffset] || 0,
      roomMask[maskOffset + 1] || 0,
      roomMask[maskOffset + 2] || 0,
    ) / 255;
    const keep = Math.max(0, Math.min(1, maskValue));
    out[offset] = Math.round(generated[offset] * keep + 255 * (1 - keep));
    out[offset + 1] = Math.round(generated[offset + 1] * keep + 255 * (1 - keep));
    out[offset + 2] = Math.round(generated[offset + 2] * keep + 255 * (1 - keep));
    out[offset + 3] = 255;
  }
  return out;
}

function grayAt(data: Uint8ClampedArray, offset: number): number {
  return (data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114);
}

/**
 * 在合成前对模型原始输出做轻量校验：
 * - 非白像素占比拦截空图；
 * - 墙体/门窗掩膜处是否有足够图像边缘，拦截完全没有照线稿渲染的跑偏结果。
 */
export function measureGeometryLockMetrics(
  generated: Uint8ClampedArray,
  wallMask: Uint8ClampedArray,
  openingMask: Uint8ClampedArray,
  size: number,
): GeometryLockMetrics {
  const count = Math.min(size * size, Math.floor(generated.length / 4));
  let nonWhite = 0;
  let wallPixels = 0;
  let wallEdges = 0;
  let openingPixels = 0;
  let openingEdges = 0;
  for (let index = 0; index < count; index += 1) {
    const offset = index * 4;
    const gray = grayAt(generated, offset);
    if (gray < 248) nonWhite += 1;
    const x = index % size;
    const y = Math.floor(index / size);
    const hasRight = x + 1 < size;
    const hasDown = y + 1 < size;
    let gradient = 0;
    if (hasRight) gradient = Math.max(gradient, Math.abs(gray - grayAt(generated, offset + 4)));
    if (hasDown) gradient = Math.max(gradient, Math.abs(gray - grayAt(generated, offset + size * 4)));
    const wallValue = (wallMask[offset] + wallMask[offset + 1] + wallMask[offset + 2]) / 3;
    if (wallValue > 128) {
      wallPixels += 1;
      if (gradient >= 10) wallEdges += 1;
    }
    const openingValue = (openingMask[offset] + openingMask[offset + 1] + openingMask[offset + 2]) / 3;
    if (openingValue > 128) {
      openingPixels += 1;
      if (gradient >= 10) openingEdges += 1;
    }
  }
  return {
    wallEdgeCoverage: wallPixels ? wallEdges / wallPixels : 0,
    openingEdgeCoverage: openingPixels ? openingEdges / openingPixels : 0,
    nonWhiteRatio: count ? nonWhite / count : 0,
  };
}

/**
 * 生成后处理：
 * 1) 将模型图缩放到统一 1024×1024；
 * 2) 按房间 union mask 裁掉模型在轮廓外的乱画和标注；
 * 3) 叠回原始墙/门窗/家具线条。
 */
export async function composeGeometryLockedPlan(
  generatedDataUrl: string,
  assets: RasterizedPlanGeometryAssets,
  size = DESIGN_GEOMETRY_RASTER_SIZE,
): Promise<GeometryLockResult> {
  const [generatedImage, roomMaskImage, overlayImage, wallMaskImage, openingMaskImage] = await Promise.all([
    loadImage(generatedDataUrl),
    loadImage(assets.roomMaskDataUrl),
    loadImage(assets.overlayDataUrl),
    loadImage(assets.wallMaskDataUrl),
    loadImage(assets.openingMaskDataUrl),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建几何合成画布');
  context.drawImage(generatedImage, 0, 0, size, size);
  const generatedPixels = context.getImageData(0, 0, size, size);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const maskContext = maskCanvas.getContext('2d');
  if (!maskContext) throw new Error('无法创建 mask 画布');
  const maskPixelsOf = (image: HTMLImageElement): ImageData => {
    maskContext.clearRect(0, 0, size, size);
    maskContext.fillStyle = '#000000';
    maskContext.fillRect(0, 0, size, size);
    maskContext.drawImage(image, 0, 0, size, size);
    return maskContext.getImageData(0, 0, size, size);
  };
  const roomMaskPixels = maskPixelsOf(roomMaskImage);
  const wallMaskPixels = maskPixelsOf(wallMaskImage);
  const openingMaskPixels = maskPixelsOf(openingMaskImage);
  const metrics = measureGeometryLockMetrics(
    generatedPixels.data,
    wallMaskPixels.data,
    openingMaskPixels.data,
    size,
  );

  const masked = maskGeneratedPlanPixels(generatedPixels.data, roomMaskPixels.data, size);
  generatedPixels.data.set(masked);
  context.putImageData(generatedPixels, 0, 0);

  // 叠回原始几何线（透明背景）。
  context.drawImage(overlayImage, 0, 0, size, size);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    metrics,
  };
}
