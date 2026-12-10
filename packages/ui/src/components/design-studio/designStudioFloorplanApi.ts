// 智造设计 · 户型资源库前端客户端。
// 失败返回可读 message，不抛异常，不静默降级。

import { api } from '../../api/client';
import { API_BASE } from '../../api/client';
import type {
  DesignFloorplanQuery,
  DesignFloorplanRecord,
  DesignRemoteFloorplan,
} from '@yan-zhi/shared';

export interface DesignFloorplanListResult {
  records: DesignFloorplanRecord[];
  total: number;
}

function unwrap<T>(res: unknown, fallbackMessage: string): { ok: true; data: T } | { ok: false; message: string } {
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: T }).data };
  }
  const error = res as { error?: string };
  return { ok: false, message: error?.error || fallbackMessage };
}

function numberParam(value: number | undefined): string | null {
  return Number.isFinite(value) ? String(value) : null;
}

export async function listDesignFloorplans(
  query: DesignFloorplanQuery = {},
): Promise<{ ok: true; data: DesignFloorplanListResult } | { ok: false; message: string }> {
  const params = new URLSearchParams();
  if (query.keyword?.trim()) params.set('keyword', query.keyword.trim());
  for (const [key, value] of [
    ['minWidthMm', query.minWidthMm],
    ['maxWidthMm', query.maxWidthMm],
    ['minDepthMm', query.minDepthMm],
    ['maxDepthMm', query.maxDepthMm],
    ['floors', query.floors],
  ] as const) {
    const parsed = numberParam(value);
    if (parsed) params.set(key, parsed);
  }
  if (query.tags?.length) params.set('tags', query.tags.filter(Boolean).join(','));

  const suffix = params.toString() ? `?${params.toString()}` : '';
  const res = await api.get<DesignFloorplanListResult>(`/api/design/floorplans${suffix}`);
  return unwrap<DesignFloorplanListResult>(res, '读取户型资源库失败');
}

export interface DesignRemoteFloorplanQuery {
  widthMm: number;
  depthMm: number;
  floors?: number;
  bedrooms?: number;
  stairDirection?: 'up' | 'down' | 'left' | 'right';
  hasTerrace?: boolean;
}

export interface DesignRemoteFloorplanListResult {
  records: DesignRemoteFloorplan[];
  total: number;
  warnings: string[];
  cached: boolean;
}

export async function listRemoteDesignFloorplans(
  query: DesignRemoteFloorplanQuery,
): Promise<{ ok: true; data: DesignRemoteFloorplanListResult } | { ok: false; message: string }> {
  const params = new URLSearchParams({
    widthMm: String(query.widthMm),
    depthMm: String(query.depthMm),
  });
  if (Number.isInteger(query.floors) && query.floors! > 0) params.set('floors', String(query.floors));
  if (Number.isInteger(query.bedrooms) && query.bedrooms! >= 0) params.set('bedrooms', String(query.bedrooms));
  if (query.stairDirection) params.set('stairDirection', query.stairDirection);
  if (query.hasTerrace != null) params.set('hasTerrace', query.hasTerrace ? '1' : '0');
  const res = await api.get<DesignRemoteFloorplanListResult>(`/api/design/remote-floorplans?${params}`);
  return unwrap<DesignRemoteFloorplanListResult>(res, '读取在线图库失败');
}

export function remoteFloorplanImageUrl(url: string): string {
  return `${API_BASE}/design/remote-floorplans/image?url=${encodeURIComponent(url)}`;
}

export interface ImportRasterFloorplanResult {
  record: DesignFloorplanRecord;
  warnings: string[];
}

export async function importRasterFloorplan(payload: {
  name: string;
  license: string;
  imageBase64: string;
  imageMime: string;
  scaleMmPerUnit?: number;
}): Promise<{ ok: true; data: ImportRasterFloorplanResult } | { ok: false; message: string }> {
  const res = await api.post<ImportRasterFloorplanResult>('/api/design/floorplans/import-raster', payload);
  return unwrap<ImportRasterFloorplanResult>(res, '栅格户型图结构化失败');
}
