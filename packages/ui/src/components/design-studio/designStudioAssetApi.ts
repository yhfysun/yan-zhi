// 智造设计 · 素材面板前端客户端。
// 失败返回可读 message，不抛异常（与 designStudioFloorplanApi 同风格）。
import { api } from '../../api/client';
import type { DesignAssetSite } from '@yan-zhi/shared';

export interface OpenverseAsset {
  id: string;
  title: string;
  url: string;
  thumbnail: string;
  landingUrl: string;
  license: string;
  creator: string;
  source: string;
}

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

function unwrap<T>(res: unknown, fallbackMessage: string): Result<T> {
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: T }).data };
  }
  const error = res as { error?: string };
  return { ok: false, message: error?.error || fallbackMessage };
}

export async function listDesignAssetSites(
  kind?: string,
): Promise<Result<{ sites: DesignAssetSite[] }>> {
  const suffix = kind && kind !== '全部' ? `?kind=${encodeURIComponent(kind)}` : '';
  const res = await api.get<{ sites: DesignAssetSite[] }>(`/api/design/assets/sites${suffix}`);
  return unwrap<{ sites: DesignAssetSite[] }>(res, '读取素材站点清单失败');
}

export async function searchOpenverseAssets(
  query: string,
  limit = 20,
): Promise<Result<{ results: OpenverseAsset[] }>> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const res = await api.get<{ results: OpenverseAsset[] }>(`/api/design/assets/openverse?${params.toString()}`);
  return unwrap<{ results: OpenverseAsset[] }>(res, 'Openverse 素材检索失败');
}
