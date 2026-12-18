// 智造设计 · 在线图纸目录代理。
// 浏览器永远访问本服务；这里按面宽/进深等条件请求远端分类目录，并统一返回结构化数据。

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { db, dataDir } from '../db.js';
import { parseDesignRemoteCatalog, type DesignRemoteFloorplan } from '@yan-zhi/shared';
import { fetchOutbound, readResponseBytesLimited } from './outbound-url.js';

const REMOTE_BASE = 'https://xiao.zhu-ai.cn';
const REMOTE_PAGE = `${REMOTE_BASE}/Deginer.aspx?username=gcg&projectName=test&floor=1`;
const REMOTE_POST = `${REMOTE_BASE}/Deginer?username=gcg&projectName=test&floor=1`;
const REQUEST_TIMEOUT_MS = 12_000;
const USER_AGENT = 'Mozilla/5.0 YanZhiDesignCatalogProxy';

export interface DesignRemoteFloorplanQuery {
  widthMm: number;
  depthMm: number;
  floors?: number;
  bedrooms?: number;
  stairDirection?: 'up' | 'down' | 'left' | 'right';
  hasTerrace?: boolean;
}

export type DesignRemoteCatalogResult =
  | { ok: true; records: DesignRemoteFloorplan[]; warnings: string[]; cached: boolean }
  | { ok: false; message: string };

const IMAGE_CACHE_DIR = path.join(dataDir, 'design-remote-cache', 'images');
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
mkdirSync(IMAGE_CACHE_DIR, { recursive: true });

function decodeHtml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function hiddenInput(html: string, name: string): string {
  const match = new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`).exec(html);
  return match ? decodeHtml(match[1]) : '';
}

function cookiesFrom(response: Response): string {
  return [...(response.headers.getSetCookie?.() ?? [])]
    .map((cookie) => cookie.split(';')[0])
    .filter(Boolean)
    .join('; ');
}

function meters(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function responseValue(html: string): string {
  const match = /id="txtTwo"[^>]*>([\s\S]*?)<\/textarea/i.exec(html);
  if (!match) throw new Error('远端目录响应缺少数据区');
  return decodeHtml(match[1]).trim();
}

function stairCode(direction?: DesignRemoteFloorplanQuery['stairDirection']): string {
  switch (direction) {
    case 'up': return '4';
    case 'down': return '8';
    case 'left': return '1';
    case 'right': return '2';
    default: return '';
  }
}

function catalogCacheKey(query: DesignRemoteFloorplanQuery): string {
  const normalized = {
    widthMm: Math.round(query.widthMm),
    depthMm: Math.round(query.depthMm),
    floors: Number.isInteger(query.floors) && query.floors! > 0 ? query.floors : undefined,
    bedrooms: Number.isInteger(query.bedrooms) && query.bedrooms! >= 0 ? query.bedrooms : undefined,
    stairDirection: query.stairDirection || undefined,
    hasTerrace: query.hasTerrace == null ? undefined : query.hasTerrace,
  };
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function readCachedCatalog(key: string): DesignRemoteCatalogResult | null {
  try {
    const row = db
      .prepare('SELECT records_json, warnings_json FROM design_remote_catalog_cache WHERE cache_key = ?')
      .get(key) as { records_json: string; warnings_json: string } | undefined;
    if (!row) return null;
    const records = JSON.parse(row.records_json) as DesignRemoteFloorplan[];
    const warnings = JSON.parse(row.warnings_json) as string[];
    if (!Array.isArray(records)) return null;
    return { ok: true, records, warnings: Array.isArray(warnings) ? warnings : [], cached: true };
  } catch {
    return null;
  }
}

function writeCachedCatalog(key: string, records: DesignRemoteFloorplan[], warnings: string[]): void {
  try {
    db.prepare(
      `INSERT INTO design_remote_catalog_cache (cache_key, records_json, warnings_json, cached_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         records_json = excluded.records_json,
         warnings_json = excluded.warnings_json,
         cached_at = excluded.cached_at`,
    ).run(key, JSON.stringify(records), JSON.stringify(warnings), Date.now());
  } catch { /* 缓存失败不阻断首次查询 */ }
}

export function clearRemoteDesignFloorplanCache(): void {
  db.prepare('DELETE FROM design_remote_catalog_cache').run();
}

function remoteImageCacheKey(rawUrl: string): string {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  if (!['xiao.zhu-ai.cn', 'bs.9gf.cn'].includes(host)) {
    throw new Error('图片来源不在白名单内');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('图片来源协议非法');
  // 外立面 URL 的 e/token 只影响访问授权；图库不变的假设下用稳定路径做缓存键。
  return createHash('sha256').update(`${host}${url.pathname}`).digest('hex');
}

function imageExtension(contentType: string): string {
  const kind = contentType.split(';')[0].trim().toLowerCase();
  if (kind === 'image/svg+xml') return '.svg';
  if (kind === 'image/png') return '.png';
  if (kind === 'image/webp') return '.webp';
  if (kind === 'image/gif') return '.gif';
  return '.jpg';
}

function readCachedImage(key: string): {
  ok: true;
  bytes: Buffer;
  contentType: string;
  filePath: string;
  cached: boolean;
} | null {
  try {
    const row = db
      .prepare('SELECT content_type, file_path, size FROM design_remote_image_cache WHERE cache_key = ?')
      .get(key) as { content_type: string; file_path: string; size: number } | undefined;
    if (!row || !existsSync(row.file_path)) return null;
    const bytes = readFileSync(row.file_path);
    if (bytes.byteLength !== row.size) return null;
    return { ok: true, bytes, contentType: row.content_type, filePath: row.file_path, cached: true };
  } catch {
    return null;
  }
}

function writeCachedImage(
  key: string,
  url: string,
  bytes: Buffer,
  contentType: string,
): string {
  const filePath = path.join(IMAGE_CACHE_DIR, `${key}${imageExtension(contentType)}`);
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporaryPath, bytes);
  renameSync(temporaryPath, filePath);
  try {
    db.prepare(
      `INSERT INTO design_remote_image_cache (cache_key, url, content_type, file_path, size, cached_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         url = excluded.url,
         content_type = excluded.content_type,
         file_path = excluded.file_path,
         size = excluded.size,
         cached_at = excluded.cached_at`,
    ).run(key, url, contentType, filePath, bytes.byteLength, Date.now());
  } catch { /* 图片已下载，元数据失败不影响本次响应 */ }
  return filePath;
}

export function clearRemoteImageCache(): void {
  db.prepare('DELETE FROM design_remote_image_cache').run();
}

export async function getRemoteDesignFloorplanImage(rawUrl: string): Promise<{
  ok: true;
  bytes: Buffer;
  contentType: string;
  filePath: string;
  cached: boolean;
} | {
  ok: false;
  message: string;
}> {
  let cacheKey: string;
  try {
    cacheKey = remoteImageCacheKey(rawUrl);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '图片来源非法' };
  }
  const cached = readCachedImage(cacheKey);
  if (cached) return cached;

  try {
    const response = await fetchOutbound(
      new URL(rawUrl),
      {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      { label: '在线图纸地址' },
    );
    if (!response.ok) return { ok: false, message: `在线图纸预览读取失败（HTTP ${response.status}）` };
    const contentType = (response.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
    if (!contentType.startsWith('image/')) return { ok: false, message: '远端返回的不是图片' };
    const bytes = await readResponseBytesLimited(response, MAX_IMAGE_BYTES);
    const filePath = writeCachedImage(cacheKey, rawUrl, bytes, contentType);
    return { ok: true, bytes, contentType, filePath, cached: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    return { ok: false, message: `在线图纸预览读取失败：${message}` };
  }
}

export async function listRemoteDesignFloorplans(
  query: DesignRemoteFloorplanQuery,
): Promise<DesignRemoteCatalogResult> {
  const widthMeters = meters(query.widthMm / 1000);
  const depthMeters = meters(query.depthMm / 1000);
  const commandParts = [
    'selectdesign',
    widthMeters,
    depthMeters,
    Number.isInteger(query.floors) && query.floors! > 0 ? String(query.floors) : '',
    Number.isInteger(query.bedrooms) && query.bedrooms! >= 0 ? String(query.bedrooms) : '',
    stairCode(query.stairDirection),
    query.hasTerrace == null ? '' : query.hasTerrace ? '1' : '0',
    '',
  ];

  try {
    const cacheKey = catalogCacheKey(query);
    const cached = readCachedCatalog(cacheKey);
    if (cached) return cached;

    const page = await fetchOutbound(
      REMOTE_PAGE,
      {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      { label: '在线图纸目录' },
    );
    if (!page.ok) return { ok: false, message: `在线目录暂不可用（HTTP ${page.status}）` };
    const html = (await readResponseBytesLimited(page, 4 * 1024 * 1024)).toString('utf8');
    const cookie = cookiesFrom(page);
    const body = new URLSearchParams({
      __EVENTTARGET: 'btnPost',
      __EVENTARGUMENT: '',
      __VIEWSTATE: hiddenInput(html, '__VIEWSTATE'),
      __VIEWSTATEGENERATOR: hiddenInput(html, '__VIEWSTATEGENERATOR'),
      __EVENTVALIDATION: hiddenInput(html, '__EVENTVALIDATION'),
      txtOne: commandParts.join(','),
      txtTwo: '',
      btnPost: '',
      currFloor: '1',
    });

    const result = await fetchOutbound(
      REMOTE_POST,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': USER_AGENT,
          Referer: REMOTE_PAGE,
          Origin: REMOTE_BASE,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      { label: '在线图纸目录' },
    );
    if (!result.ok) return { ok: false, message: `在线目录查询失败（HTTP ${result.status}）` };
    const resultHtml = (await readResponseBytesLimited(result, 4 * 1024 * 1024)).toString('utf8');
    const value = responseValue(resultHtml);
    const parts = value.split('[INTER]');
    if (parts.length < 5) return { ok: false, message: '在线目录响应格式不完整' };

    const parsed = parseDesignRemoteCatalog({
      baseUrl: REMOTE_BASE,
      baseDir: parts[0],
      webBaseDir: parts[1],
      smallDir: parts[2],
      exactDir: parts[3],
      records: parts[4].split('[INV]'),
    });
    writeCachedCatalog(cacheKey, parsed.records, parsed.issues);
    return { ok: true, records: parsed.records, warnings: parsed.issues, cached: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    return { ok: false, message: `在线目录查询失败：${message}` };
  }
}
