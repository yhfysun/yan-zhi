import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../api/client', () => ({
  api: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

import { api } from '../../../api/client';
import {
  addBrandContentAsset,
  addBrandExperimentReview,
  deleteBrandContentAsset,
  deleteBrandExperimentReview,
  importBrandPerformanceCsv,
} from './useBrandKitApi';

describe('BrandKit 经营闭环 API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('内容资产与实验复盘走项目级新接口', async () => {
    (api.post as any).mockResolvedValue({ data: { revision: 4 } });
    (api.delete as any).mockResolvedValue({ data: { revision: 5 } });

    await addBrandContentAsset('p1', { title: '成片 A' });
    await deleteBrandContentAsset('p1', 'ca 1');
    await addBrandExperimentReview('p1', { verdict: 'validated' });
    await deleteBrandExperimentReview('p1', 'rv 1');

    expect(api.post).toHaveBeenNthCalledWith(1, '/plugin/shop-ops/brand-kits/p1/content-assets', { title: '成片 A' });
    expect(api.delete).toHaveBeenNthCalledWith(1, '/plugin/shop-ops/brand-kits/p1/content-assets/ca%201');
    expect(api.post).toHaveBeenNthCalledWith(2, '/plugin/shop-ops/brand-kits/p1/experiment-reviews', { verdict: 'validated' });
    expect(api.delete).toHaveBeenNthCalledWith(2, '/plugin/shop-ops/brand-kits/p1/experiment-reviews/rv%201');
  });

  it('CSV 导入保留服务端逐行结果', async () => {
    (api.post as any).mockResolvedValue({
      data: { imported: 2, skipped: 1, errors: ['第 4 行缺少平台'], warnings: [], kit: { id: 'bk1' } },
    });
    const result = await importBrandPerformanceCsv('p1', {
      csv: '平台,播放\n抖音,100',
      timeWindowHours: 48,
    });
    expect(api.post).toHaveBeenCalledWith(
      '/plugin/shop-ops/brand-kits/p1/performance/import',
      { csv: '平台,播放\n抖音,100', timeWindowHours: 48 },
    );
    expect(result.imported).toBe(2);
    expect(result.errors[0]).toContain('缺少平台');
  });
});
