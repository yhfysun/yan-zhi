import { describe, expect, it } from 'vitest';
import {
  designAssetUrl,
  filterDesignAssets,
  formatDesignAssetBytes,
  parseDesignAssetManifest,
} from './design-asset-manifest';

describe('智造设计资产清单', () => {
  const asset = {
    id: 'model:polyhaven:sofa_03',
    kind: 'model' as const,
    pack: 'core',
    name: 'Sofa 03',
    category: ['furniture', 'seating'],
    tags: ['sofa', 'leather'],
    description: 'sofa',
    source: { site: 'Poly Haven', url: 'https://polyhaven.com/a/sofa_03', author: 'A', license: 'CC0 1.0' },
    files: [{ path: 'models/a.gltf', variant: 'realtime', bytes: 1024, sha256: 'x' }],
  };

  it('解析合法清单并重新计算 totals，过滤坏条目', () => {
    const manifest = parseDesignAssetManifest({
      schema: 'yanzhi.design.asset-manifest.v1',
      generatedAt: '2026-12-19T00:00:00.000Z',
      resolution: '1k',
      packs: [{ id: 'core', name: '核心', required: true }],
      totals: { models: 999, materials: 0, hdris: 0, files: 0, bytes: 0 },
      assets: [asset, { id: 'bad' }],
    });
    expect(manifest).not.toBeNull();
    expect(manifest?.assets).toHaveLength(1);
    expect(manifest?.totals.models).toBe(1);
    expect(manifest?.totals.files).toBe(1);
    expect(manifest?.totals.bytes).toBe(1024);
  });

  it('按类型和关键词筛选，大小可读', () => {
    expect(filterDesignAssets([asset], { kind: 'model', query: 'leather' })).toHaveLength(1);
    expect(filterDesignAssets([asset], { kind: 'material', query: 'leather' })).toHaveLength(0);
    expect(formatDesignAssetBytes(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(designAssetUrl('/app/', '/models/a.gltf')).toBe('/app/design-studio/models/a.gltf');
  });
});
