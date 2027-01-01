/**
 * 网关管理 API 解包口径测试（2027-01-01）。
 *
 * 根因：后端 /api/admin/gateway/* 一律只包一层 `{ data: payload }`，
 * `apiFetch<T>` 返回 `{ data: T } | ApiError`，故 `T` 应是 payload 本身。
 * 原先泛型写成 `<{ data: X }>` 并读 `res.data.data`，多解了一层
 * ⇒ 运行时账户/密钥/模型/价格列表恒为空，分包节省估算恒返回 null，
 * 价格同步弹窗直接 TypeError。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('./client', () => ({ api: hoisted }));

import { gatewayAdminApi } from './gateway-admin';

describe('gatewayAdminApi · 单层 { data } 响应只解包一次', () => {
  beforeEach(() => {
    hoisted.get.mockReset();
    hoisted.post.mockReset();
    hoisted.patch.mockReset();
    hoisted.put.mockReset();
    hoisted.delete.mockReset();
  });

  it('accounts / keys / models / prices / entries 取 api.get 的 .data 一次', async () => {
    const accounts = [{ id: 'a1', name: '主账户' }];
    const keys = [{ id: 'k1', name: '令牌' }];
    const models = [{ id: 'm1', modelId: 'qwen' }];
    const prices = [{ id: 'p1' }];
    const entries = [{ id: 'e1' }];
    hoisted.get
      .mockResolvedValueOnce({ data: accounts })
      .mockResolvedValueOnce({ data: keys })
      .mockResolvedValueOnce({ data: models })
      .mockResolvedValueOnce({ data: prices })
      .mockResolvedValueOnce({ data: entries });

    expect(await gatewayAdminApi.accounts()).toEqual(accounts);
    expect(await gatewayAdminApi.keys('a1')).toEqual(keys);
    expect(await gatewayAdminApi.models()).toEqual(models);
    expect(await gatewayAdminApi.prices()).toEqual(prices);
    expect(await gatewayAdminApi.entries('a1')).toEqual(entries);
  });

  it('contractorSavings 返回 .data 估算对象；null 保持 null', async () => {
    const savings = { savedCny: 12.5, mainModels: ['m1'] };
    hoisted.get.mockResolvedValueOnce({ data: savings }).mockResolvedValueOnce({ data: null });
    expect(await gatewayAdminApi.contractorSavings()).toEqual(savings);
    expect(await gatewayAdminApi.contractorSavings()).toBeNull();
  });

  it('api.get 返回 { data: null } 或 ApiError 时列表方法退回空数组，不产生伪对象', async () => {
    hoisted.get.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ error: '拒绝访问' });
    expect(await gatewayAdminApi.accounts()).toEqual([]);
    expect(await gatewayAdminApi.keys()).toEqual([]);
  });

  it('createKey / previewPriceSync / applyPriceSync 仍保留 apiFetch 的 { data: payload } 外壳', async () => {
    hoisted.post
      .mockResolvedValueOnce({ data: { id: 'k1', key: 'secret' } })
      .mockResolvedValueOnce({ data: { entries: [{ key: 'm1' }] } })
      .mockResolvedValueOnce({ data: { applied: 3 } });

    expect(await gatewayAdminApi.createKey({ name: 'k' })).toEqual({ data: { id: 'k1', key: 'secret' } });
    expect(await gatewayAdminApi.previewPriceSync({})).toEqual({ data: { entries: [{ key: 'm1' }] } });
    expect(await gatewayAdminApi.applyPriceSync({})).toEqual({ data: { applied: 3 } });
  });
});
