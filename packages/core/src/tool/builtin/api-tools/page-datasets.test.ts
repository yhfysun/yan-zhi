import { describe, expect, it } from 'vitest';
import { getApiToolRegistry } from './index';
import { categoryOf } from '@yan-zhi/shared';

describe('Page Dataset tools（并入 page-asset 模块）', () => {
  it('注册 list/get/create/append/delete，且归入 page-asset 分类', () => {
    const names = (getApiToolRegistry().get('page-asset') || []).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining([
      'api_dataset_list', 'api_dataset_get', 'api_dataset_create', 'api_dataset_append', 'api_dataset_delete',
    ]));
    // 页面资产本体工具仍在（没被覆盖掉）
    expect(names).toContain('api_page_asset_list');
    expect(categoryOf('api_dataset_get')).toBe('page-asset');
  });
});
