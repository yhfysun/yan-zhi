// 智造设计 · 户型资源库前端客户端。
// 失败返回可读 message，不抛异常，不静默降级。

import { api } from '../../api/client';
import { API_BASE, buildRequestHeaders, withMediaAuthQuery } from '../../api/client';
import type {
  DesignFloorplanQuery,
  DesignFloorplanRecord,
  DesignRasterVectorizeResult,
  DesignTemplateFloorplan,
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
  const res = await api.get<DesignFloorplanListResult>(`/design/floorplans${suffix}`);
  return unwrap<DesignFloorplanListResult>(res, '读取户型资源库失败');
}

export interface DesignLocalTemplateQuery {
  widthMm: number;
  depthMm: number;
  floors?: number;
  bedrooms?: number;
  hasTerrace?: boolean;
}

export interface DesignLocalTemplateListResult {
  records: DesignTemplateFloorplan[];
  total: number;
  warnings: string[];
  cached: boolean;
}

export interface DesignLocalTemplateEditableResult {
  sourceKey: string;
  floorCount: number;
  floors: string[];
  override?: {
    plan: unknown;
    furniture: unknown;
    updatedAt: number;
    updatedBy: string;
  };
}

export async function listLocalDesignTemplates(
  query: DesignLocalTemplateQuery,
): Promise<{ ok: true; data: DesignLocalTemplateListResult } | { ok: false; message: string }> {
  const params = new URLSearchParams({
    widthMm: String(query.widthMm),
    depthMm: String(query.depthMm),
  });
  if (Number.isInteger(query.floors) && query.floors! > 0) params.set('floors', String(query.floors));
  if (Number.isInteger(query.bedrooms) && query.bedrooms! >= 0) params.set('bedrooms', String(query.bedrooms));
  if (query.hasTerrace != null) params.set('hasTerrace', query.hasTerrace ? '1' : '0');
  const res = await api.get<DesignLocalTemplateListResult>(`/design/local-floorplans?${params}`);
  return unwrap<DesignLocalTemplateListResult>(res, '读取本地模板失败');
}

export async function getLocalTemplateEditable(query: {
  sourceKey: string;
}): Promise<
  { ok: true; data: DesignLocalTemplateEditableResult }
  | { ok: false; message: string; status?: number }
> {
  const params = new URLSearchParams({ sourceKey: query.sourceKey });
  const res = await api.get<DesignLocalTemplateEditableResult>(`/design/local-floorplans/editable?${params}`);
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: DesignLocalTemplateEditableResult }).data };
  }
  const error = res as { error?: string; status?: number };
  return {
    ok: false,
    message: error?.error || '读取模板可编辑数据失败',
    ...(typeof error?.status === 'number' ? { status: error.status } : {}),
  };
}

export async function saveLocalTemplateOverride(payload: {
  sourceKey: string;
  floorCount: number;
  widthMm: number;
  depthMm: number;
  plan: unknown;
  furniture: unknown;
}): Promise<
  { ok: true; data: NonNullable<DesignLocalTemplateEditableResult['override']> }
  | { ok: false; message: string }
> {
  const res = await api.put<NonNullable<DesignLocalTemplateEditableResult['override']>>(
    '/design/local-floorplans/override',
    payload,
  );
  return unwrap<NonNullable<DesignLocalTemplateEditableResult['override']>>(
    res,
    '保存模板修订失败',
  );
}

export async function resetLocalTemplateOverride(
  sourceKey: string,
): Promise<{ ok: true; removed: boolean } | { ok: false; message: string }> {
  const params = new URLSearchParams({ sourceKey });
  const res = await api.delete<{ removed: boolean }>(`/design/local-floorplans/override?${params}`);
  const result = unwrap<{ removed: boolean }>(res, '还原源模板失败');
  return result.ok ? { ok: true, removed: result.data.removed } : result;
}

export function localTemplateImageUrl(assetPath: string): string {
  if (/^https?:\/\//i.test(assetPath)) return withMediaAuthQuery(assetPath);
  if (assetPath.startsWith('/api/')) {
    const absolute = /^https?:\/\//i.test(API_BASE)
      ? new URL(assetPath, API_BASE).toString()
      : assetPath;
    return withMediaAuthQuery(absolute);
  }
  return withMediaAuthQuery(`${API_BASE}/design/local-floorplans/image?path=${encodeURIComponent(assetPath)}`);
}

export async function fetchLocalTemplateImage(
  assetPath: string,
): Promise<{ ok: true; dataUrl: string; mimeType: string } | { ok: false; message: string }> {
  try {
    const res = await fetch(localTemplateImageUrl(assetPath), {
      headers: buildRequestHeaders(),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => null) as { error?: string } | null;
      return { ok: false, message: error?.error || `读取本地模板图片失败（${res.status}）` };
    }
    const blob = await res.blob();
    if (!blob.size) return { ok: false, message: '模板图片为空' };
    const mimeType = blob.type || 'image/jpeg';
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('模板图片读取失败'));
      reader.readAsDataURL(blob);
    });
    return { ok: true, dataUrl, mimeType };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '读取本地模板图片失败' };
  }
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
  const res = await api.post<ImportRasterFloorplanResult>('/design/floorplans/import-raster', payload);
  return unwrap<ImportRasterFloorplanResult>(res, '栅格户型图结构化失败');
}

export async function vectorizeRasterFloorplan(payload: {
  imageBase64: string;
  imageMime: string;
  scaleMmPerUnit?: number;
}): Promise<{ ok: true; data: DesignRasterVectorizeResult } | { ok: false; message: string }> {
  const res = await api.post<DesignRasterVectorizeResult>('/design/floorplans/vectorize-raster', payload);
  return unwrap<DesignRasterVectorizeResult>(res, '图片转 2D 线稿失败');
}

/**
 * 服务端直出 PDF：把"打印就绪 HTML"交给后端 Chromium 渲染成真 PDF 字节。
 * 成功返回 Blob，失败返回可读 message（不抛异常、不静默出空文件）。
 * 走与 apiFetch 同口径的 BASE_URL + path 与鉴权头；二进制不能用 api.post（会按 JSON 解包）。
 */
export async function exportDesignDrawingPdf(
  html: string,
  filename = 'design-drawings',
  options: { format?: 'A3' | 'A4' | 'Letter'; landscape?: boolean } = {},
): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  if (!html.trim()) return { ok: false, message: '图集内容为空，无法出图' };
  try {
    const res = await fetch(`${API_BASE}/design/floorplans/export-pdf`, {
      method: 'POST',
      headers: buildRequestHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ html, filename, format: options.format ?? 'A3', landscape: options.landscape ?? true }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      return { ok: false, message: (json as { error?: string } | null)?.error || `服务端出图失败（${res.status}）` };
    }
    const blob = await res.blob();
    if (!blob.size) return { ok: false, message: '服务端返回空 PDF，请重试' };
    return { ok: true, blob };
  } catch {
    return { ok: false, message: '无法连接服务端出图接口，请确认后端已启动并安装浏览器内核' };
  }
}
