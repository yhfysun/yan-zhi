// 智造设计 · 素材面板 · Openverse 免鉴权检索代理。
// 浏览器永远访问本服务（避免 CSP / 跨域）；这里转发到 api.openverse.org 并归一化返回。
// Openverse 图片检索免鉴权（all-cc），仅用于浏览与取缩略图；商用请以每项返回的 license 为准。
import { fetchOutbound, readResponseBytesLimited } from './outbound-url.js';

const OPENVERSE_ENDPOINT = 'https://api.openverse.org/v1/images/';
const REQUEST_TIMEOUT_MS = 12_000;
const USER_AGENT = 'Mozilla/5.0 YanZhiDesignAssetProxy';

export interface OpenverseAsset {
  id: string;
  title: string;
  /** 原图地址（可能是 http/https） */
  url: string;
  /** 缩略图地址，供 UI 直接 <img> */
  thumbnail: string;
  /** 来源页面（署名/详情） */
  landingUrl: string;
  license: string;
  creator: string;
  source: string;
}

export type OpenverseSearchResult =
  | { ok: true; results: OpenverseAsset[] }
  | { ok: false; message: string };

interface RawOpenverseItem {
  id?: string;
  title?: string;
  url?: string;
  thumbnail?: string;
  foreign_landing_url?: string;
  license?: string;
  license_version?: string;
  creator?: string;
  source?: string;
}

function normalize(item: RawOpenverseItem): OpenverseAsset | null {
  const url = item.url ?? '';
  if (!item.id || !url) return null;
  const license = item.license ? `${item.license}${item.license_version ? ' ' + item.license_version : ''}` : 'CC';
  return {
    id: String(item.id),
    title: String(item.title ?? ''),
    url,
    thumbnail: item.thumbnail ?? url,
    landingUrl: item.foreign_landing_url ?? url,
    license,
    creator: String(item.creator ?? ''),
    source: String(item.source ?? ''),
  };
}

export async function searchOpenverseAssets(query: string, limit = 20): Promise<OpenverseSearchResult> {
  const q = query.trim();
  if (!q) return { ok: false, message: '请输入检索关键词（建议英文，命中更全）' };
  const size = Math.max(1, Math.min(30, Math.round(limit)));
  const endpoint = `${OPENVERSE_ENDPOINT}?q=${encodeURIComponent(q)}&license_type=all-cc&page_size=${size}`;
  try {
    const response = await fetchOutbound(
      endpoint,
      {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      { label: 'Openverse 地址' },
    );
    if (!response.ok) return { ok: false, message: `素材检索暂不可用（HTTP ${response.status}）` };
    const payload = JSON.parse(
      (await readResponseBytesLimited(response, 8 * 1024 * 1024)).toString('utf8'),
    ) as { results?: RawOpenverseItem[] };
    const results = (payload.results ?? [])
      .map(normalize)
      .filter((item): item is OpenverseAsset => item !== null);
    return { ok: true, results };
  } catch (error) {
    return { ok: false, message: `素材检索失败：${(error as Error).message}` };
  }
}
