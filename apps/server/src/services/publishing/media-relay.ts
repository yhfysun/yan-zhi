// media_relay 图片转存泛化（2026-12-27，对标 Wechatsync）：
// 源 URL / 本地路径 → 下载（SSRF 白名单校验）→ 目标平台上传 → URL 替换 → 内容哈希回写。
import fs from 'node:fs';
import path from 'node:path';
import { fetchOutbound, readResponseBytesLimited } from '../outbound-url.js';

export const MEDIA_RELAY_MAX_IMAGES = 20;
export const MEDIA_RELAY_MAX_BYTES = 10 * 1024 * 1024;

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|svg)$/i;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
};

export interface RelayMediaSource {
  src: string;
  buffer: Buffer;
  mime: string;
  filename: string;
}

export interface MediaRelayResult {
  content: string;
  relayed: Array<{ from: string; to: string }>;
  skipped: Array<{ src: string; reason: string }>;
}

/** 从正文提取图片地址（Markdown 图片 + HTML img） */
export function extractImageSources(content: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const src = String(raw || '').trim();
    if (!src || seen.has(src)) return;
    if (/^(data:|blob:|javascript:)/i.test(src)) return;
    seen.add(src);
    found.push(src);
  };
  const md = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = md.exec(content))) add(m[1]);
  const img = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  while ((m = img.exec(content))) add(m[1]);
  return found;
}

async function defaultLoadSource(src: string): Promise<RelayMediaSource> {
  if (/^https?:\/\//i.test(src)) {
    const response = await fetchOutbound(src, {}, { label: '发布图片转存' });
    if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`);
    const buffer = await readResponseBytesLimited(response, MEDIA_RELAY_MAX_BYTES);
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType && !contentType.startsWith('image/')) throw new Error(`不是图片类型：${contentType}`);
    const urlPath = new URL(src).pathname;
    const filename = path.basename(urlPath) || `image-${Date.now()}`;
    const mime = contentType || MIME_BY_EXT[path.extname(filename).toLowerCase()] || 'image/png';
    return { src, buffer, mime, filename };
  }
  if (/^file:\/\//i.test(src)) {
    const filePath = decodeURIComponent(new URL(src).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    return loadLocal(filePath, src);
  }
  return loadLocal(src, src);
}

function loadLocal(filePath: string, src: string): RelayMediaSource {
  const ext = path.extname(filePath).toLowerCase();
  if (!IMAGE_EXT.test(ext)) throw new Error('本地文件不是支持的图片格式');
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error('本地图片不存在');
  const stat = fs.statSync(filePath);
  if (stat.size > MEDIA_RELAY_MAX_BYTES) throw new Error('图片超过 10MB 上限');
  const buffer = fs.readFileSync(filePath);
  return { src, buffer, mime: MIME_BY_EXT[ext] || 'image/png', filename: path.basename(filePath) };
}

/**
 * 转存正文图片：upload 由各平台适配器提供（返回平台图片 URL）。
 * 单个图片失败只跳过并记录原因，不阻塞整篇发布。
 */
export async function relayContentMedia(input: {
  content: string;
  upload: (media: RelayMediaSource) => Promise<string>;
  loadSource?: (src: string) => Promise<RelayMediaSource>;
  maxImages?: number;
}): Promise<MediaRelayResult> {
  const sources = extractImageSources(input.content).slice(0, input.maxImages || MEDIA_RELAY_MAX_IMAGES);
  const load = input.loadSource || defaultLoadSource;
  let content = input.content;
  const relayed: MediaRelayResult['relayed'] = [];
  const skipped: MediaRelayResult['skipped'] = [];
  for (const src of sources) {
    try {
      const media = await load(src);
      if (!media.buffer?.length) throw new Error('图片内容为空');
      if (media.buffer.length > MEDIA_RELAY_MAX_BYTES) throw new Error('图片超过 10MB 上限');
      const next = String((await input.upload(media)) || '').trim();
      if (!next) throw new Error('平台未返回图片地址');
      if (next === src) continue;
      content = content.split(src).join(next);
      relayed.push({ from: src, to: next });
    } catch (error) {
      skipped.push({ src, reason: String((error as Error)?.message || error) });
    }
  }
  return { content, relayed, skipped };
}
