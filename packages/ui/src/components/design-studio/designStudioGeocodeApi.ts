// 智造设计 · 地址地理编码前端客户端。
// 只调服务端代理（/api/design/geocode/*），前端不持有任何第三方 Key。
// 失败一律返回可读 message，由调用方保留用户输入并展示提示。

import { api } from '../../api/client';
import type { DesignGeocodeResult } from '@yan-zhi/shared';

export interface DesignGeocodeProviderStatus {
  provider: string;
  configured: boolean;
  note?: string;
}

export type DesignGeocodeResolveOutcome =
  | { ok: true; result: DesignGeocodeResult; fromCache: boolean }
  | { ok: false; message: string; code?: string };

export async function fetchGeocodeProviders(): Promise<DesignGeocodeProviderStatus[]> {
  const res = await api.get<{ providers: DesignGeocodeProviderStatus[] }>('/api/design/geocode/providers');
  if ('data' in res && res.data?.providers) return res.data.providers;
  return [];
}

export async function resolveAddressGeocode(address: string): Promise<DesignGeocodeResolveOutcome> {
  const res = await api.post<{ result: DesignGeocodeResult; fromCache: boolean }>(
    '/api/design/geocode/resolve',
    { address },
  );
  if ('data' in res && res.data?.result) {
    return { ok: true, result: res.data.result, fromCache: !!res.data.fromCache };
  }
  const error = res as { error?: string; status?: number };
  if (error.status === 404) {
    return { ok: false, message: '没有解析到这个地址，请补充省市区或直接输入经纬度', code: 'GEOCODE_NOT_FOUND' };
  }
  if (error.status === 503) {
    return {
      ok: false,
      message: '地理编码服务未配置或不可用，请直接输入经纬度，或在服务端配置 Key',
      code: 'GEOCODE_UNAVAILABLE',
    };
  }
  return { ok: false, message: error.error || '地址解析失败，请直接输入经纬度' };
}
