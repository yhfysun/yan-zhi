/**
 * 离线渲染 · 分块计划（纯函数，无 three.js 依赖，可单测）。
 *
 * 4K/2K 直渲会撞 GPU 纹理尺寸上限，按 TILE 尺寸切 tile，
 * 用 camera.setViewOffset 逐块渲染后拼合。
 */

export interface OfflineRenderOptions {
  /** 目标输出宽（像素） */
  width: number;
  /** 目标输出高（像素） */
  height: number;
  /** 超采样倍数（1 或 2）：内部按 width*ss 渲染再输出同尺寸画布 */
  supersampling: number;
  /** 视角：当前视口 / 建筑外观（大门正面）/ 室内透视 */
  viewpoint: 'current' | 'exterior' | 'interior';
  /** 每块抖动累积采样数（1/4/8）：抗锯齿 + SSAO 多帧平均，越大越慢越真实 */
  samples: number;
}

/** 抖动偏移模式（像素，±0.5 内）：多采样亚像素累积抗锯齿 */
export const JITTER_PATTERN: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-0.28, 0.36],
  [0.4, -0.18],
  [-0.42, -0.34],
  [0.3, 0.44],
  [-0.12, -0.48],
  [0.46, 0.24],
  [-0.36, 0.12],
];

export interface RenderTile {
  /** 在整幅画布上的落点 */
  x: number;
  y: number;
  /** 本块尺寸 */
  w: number;
  h: number;
}

export const OFFLINE_RENDER_TILE = 1024;

export const RESOLUTION_PRESETS = {
  '2k': { width: 2560, height: 1440, label: '2K' },
  '4k': { width: 3840, height: 2160, label: '4K' },
} as const;

/** 按整幅尺寸与 tile 上限生成分块计划（含边缘余块），并校验拼合无缝 */
export function planTiles(fullWidth: number, fullHeight: number, tile = OFFLINE_RENDER_TILE): RenderTile[] {
  if (!Number.isFinite(fullWidth) || !Number.isFinite(fullHeight) || fullWidth <= 0 || fullHeight <= 0) {
    throw new Error(`非法的离线渲染尺寸: ${fullWidth}×${fullHeight}`);
  }
  if (tile <= 0) throw new Error(`非法的 tile 尺寸: ${tile}`);
  const tiles: RenderTile[] = [];
  for (let y = 0; y < fullHeight; y += tile) {
    for (let x = 0; x < fullWidth; x += tile) {
      tiles.push({
        x,
        y,
        w: Math.min(tile, fullWidth - x),
        h: Math.min(tile, fullHeight - y),
      });
    }
  }
  const covered = tiles.reduce((sum, t) => sum + t.w * t.h, 0);
  if (covered !== fullWidth * fullHeight) {
    throw new Error('分块计划未完整覆盖画布');
  }
  return tiles;
}

/** 超采样后的内部渲染尺寸（上限保护：单边不超过 8192） */
export function internalSize(options: OfflineRenderOptions): { width: number; height: number } {
  const ss = Math.max(1, Math.min(2, Math.round(options.supersampling || 1)));
  return {
    width: Math.min(8192, Math.round(options.width * ss)),
    height: Math.min(8192, Math.round(options.height * ss)),
  };
}
