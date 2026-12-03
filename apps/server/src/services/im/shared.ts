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
    return { name, buffer, kind: inferImFileKind(file, name) };
  }
  if (file.data) {
    const data = file.data.includes(',') ? file.data.slice(file.data.indexOf(',') + 1) : file.data;
    const normalized = String(data).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
      throw new Error('附件内容不是有效的 base64');
    }
    const buffer = Buffer.from(normalized, 'base64');
    if (buffer.length > IM_OUTBOUND_FILE_MAX_BYTES) throw new Error('附件超过 20MB 限制');
    return { name, buffer, kind: inferImFileKind(file, name) };
  }
  throw new Error('文件需要 path 或 base64 data');
}
