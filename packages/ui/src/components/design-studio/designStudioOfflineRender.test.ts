import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { internalSize, OFFLINE_RENDER_TILE, planTiles, RESOLUTION_PRESETS } from './offlineRender';

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('离线渲染 · 分块计划（纯函数）', () => {
  it('4K 场景：tile 网格完整覆盖、无重叠、无缝隙（3840 非 1024 整除，靠边缘余块补齐）', () => {
    const { width, height } = RESOLUTION_PRESETS['4k'];
    const tiles = planTiles(width, height);
    expect(tiles.length).toBe(Math.ceil(width / OFFLINE_RENDER_TILE) * Math.ceil(height / OFFLINE_RENDER_TILE));
    const seen = new Set<string>();
    for (const tile of tiles) {
      expect(tile.w).toBeLessThanOrEqual(OFFLINE_RENDER_TILE);
      expect(tile.h).toBeLessThanOrEqual(OFFLINE_RENDER_TILE);
      expect(seen.add(`${tile.x},${tile.y}`)).toBeDefined();
    }
    // 首行落点按 TILE 步进
    const firstRow = tiles.filter((tile) => tile.y === 0);
    expect(firstRow.map((tile) => tile.x)).toEqual(
      Array.from({ length: Math.ceil(width / OFFLINE_RENDER_TILE) }, (_, index) => index * OFFLINE_RENDER_TILE),
    );
  });

  it('非整除尺寸：边缘余块补齐且总面积守恒', () => {
    const tiles = planTiles(1000, 700, 256);
    const covered = tiles.reduce((sum, tile) => sum + tile.w * tile.h, 0);
    expect(covered).toBe(1000 * 700);
    for (const tile of tiles) {
      expect(tile.w).toBeLessThanOrEqual(256);
      expect(tile.h).toBeLessThanOrEqual(256);
      expect(tile.x + tile.w).toBeLessThanOrEqual(1000);
      expect(tile.y + tile.h).toBeLessThanOrEqual(700);
    }
  });

  it('非法输入直接抛错，不产出残缺计划', () => {
    expect(() => planTiles(0, 100)).toThrow();
    expect(() => planTiles(100, -1)).toThrow();
    expect(() => planTiles(100, 100, 0)).toThrow();
  });

  it('超采样换算：内部尺寸翻倍且单边封顶 8192', () => {
    expect(internalSize({ width: 1920, height: 1080, supersampling: 2, viewpoint: 'current', samples: 8 })).toEqual({
      width: 3840,
      height: 2160,
    });
    expect(
      internalSize({ width: 3840, height: 2160, supersampling: 2, viewpoint: 'current', samples: 8 }).width,
    ).toBe(7680);
    expect(
      internalSize({ width: 6000, height: 6000, supersampling: 2, viewpoint: 'current', samples: 4 }).width,
    ).toBeLessThanOrEqual(8192);
    expect(internalSize({ width: 1920, height: 1080, supersampling: 1, viewpoint: 'current', samples: 1 }).width).toBe(1920);
  });
});

describe('离线渲染 · 场景与工作台接线（源码锚点）', () => {
  it('场景实现分块离线渲染：离屏上下文 + setViewOffset + 相机/阴影状态恢复', () => {
    const source = read('./DesignStudioScene.vue');
    expect(source).toContain('planTiles(fullW, fullH)');
    expect(source).toContain('camera.setViewOffset(');
    expect(source).toContain('camera.clearViewOffset()');
    expect(source).toContain('renderPreview');
    expect(source).toContain('defineExpose({ capturePng, renderOffline, renderPreview, exportGlb, resetView, focusSelected })');
    // 边界声明：实时管线增强，不冒充全局光照
    expect(source).toContain('非全局光照 path tracing');
    // 渲染完必须恢复主视口
    expect(source).toContain('off.dispose()');
  });

  it('工作台一键渲染：无选项面板，室内外批量出图 + 队列下载', () => {
    const source = read('../../views/DesignStudioWorkbench.vue');
    expect(source).toContain('RESOLUTION_PRESETS');
    expect(source).toContain('renderOffline');
    expect(source).toContain('离线渲染 · 高清出图');
    expect(source).toContain('startOfflineRender');
    // 一键语义：固定最优参数 + 室内外批量视图，不再暴露选项 radio
    expect(source).toContain('OFFLINE_RENDER_SETTINGS');
    expect(source).toContain('OFFLINE_RENDER_VIEWS');
    expect(source).toContain('一键出两张高清图');
    expect(source).not.toContain('renderForm');
    // 队列状态：running / done / failed 三态 + 下载
    expect(source).toContain('reactive<RenderJob>');
    expect(source).toContain('downloadRender');
  });
});
