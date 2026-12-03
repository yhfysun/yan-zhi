import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { ImFilePayload } from './types.js';

export const IM_OUTBOUND_FILE_MAX_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

function safeName(value: unknown): string {
  const normalized = String(value || '').replace(/\\/g, '/');
  const raw = basename(normalized)
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .trim()
    .slice(0, 160);
  return raw && raw !== '.' && raw !== '..' ? raw : 'file';
}

export function inferImFileKind(file: ImFilePayload, name?: string): 'image' | 'file' {
  if (file.kind === 'image' || file.kind === 'file') return file.kind;
  if (String(file.mimeType || '').toLowerCase().startsWith('image/')) return 'image';
  return IMAGE_EXTENSIONS.has(extname(name || file.name || '').toLowerCase()) ? 'image' : 'file';
}

function hasImageSignature(buffer: Buffer): boolean {
  if (buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) return true;
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return true;
  if (buffer.length >= 2 && buffer.subarray(0, 2).toString('ascii') === 'BM') return true;
  const head = buffer.subarray(0, 512).toString('utf8').trim().toLowerCase();
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'));
}

export function assertImFileSignature(buffer: Buffer, kind: 'image' | 'file'): void {
  if (kind === 'image' && !hasImageSignature(buffer)) {
    throw new Error('图片内容与文件类型不匹配');
  }
}

function resolvedFile(name: string, buffer: Buffer, kind: 'image' | 'file') {
  assertImFileSignature(buffer, kind);
  return { name, buffer, kind };
}

/** 读取待发送文件：优先本地路径，其次 base64 data。 */
export async function resolveFile(file: ImFilePayload): Promise<{
  name: string;
  buffer: Buffer;
  kind: 'image' | 'file';
}> {
  const name = safeName(file.name || (file.path ? basename(file.path) : 'file'));
  if (file.path) {
    const info = await stat(file.path);
    if (!info.isFile()) throw new Error('附件路径不是文件');
    if (info.size > IM_OUTBOUND_FILE_MAX_BYTES) throw new Error('附件超过 20MB 限制');
    const buffer = await readFile(file.path);
    return resolvedFile(name, buffer, inferImFileKind(file, name));
  }
  if (file.data) {
    const data = file.data.includes(',') ? file.data.slice(file.data.indexOf(',') + 1) : file.data;
    const normalized = String(data).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
      throw new Error('附件内容不是有效的 base64');
    }
    const buffer = Buffer.from(normalized, 'base64');
    if (buffer.length > IM_OUTBOUND_FILE_MAX_BYTES) throw new Error('附件超过 20MB 限制');
    return resolvedFile(name, buffer, inferImFileKind(file, name));
  }
  throw new Error('文件需要 path 或 base64 data');
}
