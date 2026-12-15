import { describe, expect, it } from 'vitest';
import {
  DESIGN_ASSET_SITES,
  DESIGN_ASSET_KIND_FILTERS,
  filterDesignAssetSites,
} from './design-asset-sites';

describe('design-asset-sites 素材站点清单（单一数据源）', () => {
  it('至少含 Openverse 且标记为可 API 检索', () => {
    const openverse = DESIGN_ASSET_SITES.find((s) => s.name === 'Openverse');
    expect(openverse?.apiSearchable).toBe(true);
  });

  it('"全部" / 空 → 返回完整清单', () => {
    expect(filterDesignAssetSites('全部').length).toBe(DESIGN_ASSET_SITES.length);
    expect(filterDesignAssetSites(undefined).length).toBe(DESIGN_ASSET_SITES.length);
    expect(filterDesignAssetSites('').length).toBe(DESIGN_ASSET_SITES.length);
  });

  it('按类型过滤命中且不含其它类型', () => {
    const icons = filterDesignAssetSites('图标');
    expect(icons.length).toBeGreaterThan(0);
    expect(icons.every((s) => s.kind.includes('图标') || '图标'.includes(s.kind))).toBe(true);
    expect(icons.some((s) => s.kind === '照片')).toBe(false);
  });

  it('每条记录字段完整（无空 url/license/how）', () => {
    for (const site of DESIGN_ASSET_SITES) {
      expect(site.url).toMatch(/^https?:\/\//);
      expect(site.license.length).toBeGreaterThan(0);
      expect(site.how.length).toBeGreaterThan(0);
      expect(site.bestFor.length).toBeGreaterThan(0);
    }
  });

  it('过滤按钮集合首项为"全部"', () => {
    expect(DESIGN_ASSET_KIND_FILTERS[0]).toBe('全部');
  });
});
