// 笔记媒体上传（业务唯一实现）—— docs/音乐双方向重构方案-2026-11-15.md §3.5。
// routes/notes.ts 只做 HTTP 编排。图片与录音分别落 mediaTarget 的 images / audios
// 规范目录（笔记无 conversationId，走两段式 /api/generated/...）。
// ★ 安全收口：扩展名 + 魔数双白名单、分类型大小上限、文件名安全化、重名加序号不覆盖。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mediaTarget } from '../mcp/api-tool-executor.js';

export const NOTE_MEDIA_MAX = 10 * 1024 * 1024;
export const NOTE_AUDIO_MAX = 512 * 1024 * 1024;

const NOTE_MEDIA_TYPES: Record<string, {
  mime: string;
  kind: 'images' | 'audios';
  max: number;
  magic: (b: Buffer) => boolean;
}> = {
  '.png': { mime: 'image/png', kind: 'images', max: NOTE_MEDIA_MAX, magic: (b) => b[0] === 0x89 && b[1] === 0x50 },
  '.jpg': { mime: 'image/jpeg', kind: 'images', max: NOTE_MEDIA_MAX, magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
  '.jpeg': { mime: 'image/jpeg', kind: 'images', max: NOTE_MEDIA_MAX, magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
  '.webp': { mime: 'image/webp', kind: 'images', max: NOTE_MEDIA_MAX, magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  '.svg': { mime: 'image/svg+xml', kind: 'images', max: NOTE_MEDIA_MAX, magic: (b) => b.subarray(0, 300).toString('utf8').includes('<svg') || b.subarray(0, 300).toString('utf8').includes('<?xml') },
  '.webm': { mime: 'audio/webm', kind: 'audios', max: NOTE_AUDIO_MAX, magic: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
  '.ogg': { mime: 'audio/ogg', kind: 'audios', max: NOTE_AUDIO_MAX, magic: (b) => b.subarray(0, 4).toString('latin1') === 'OggS' },
  '.m4a': { mime: 'audio/mp4', kind: 'audios', max: NOTE_AUDIO_MAX, magic: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
};

/** 文件名清洗 + 扩展名白名单（测试钉：路径穿越 / 非白名单扩展都拒） */
export function sanitizeNoteMediaName(name: string): { stem: string; ext: string } | null {
  const safe = String(name).replace(/[\\/]/g, '_').replace(/\.\./g, '_').slice(0, 180);
  const dot = safe.lastIndexOf('.');
  const ext = (dot > 0 ? safe.slice(dot).toLowerCase() : '');
  if (!NOTE_MEDIA_TYPES[ext] || !safe.slice(0, dot).trim()) return null;
  return { stem: safe.slice(0, dot), ext };
}

export type NoteMediaSaved = { url: string; file: string; bytes: number; mime: string };

function saveParsedMedia(
  parsed: { stem: string; ext: string },
  type: (typeof NOTE_MEDIA_TYPES)[string],
  buf: Buffer,
): NoteMediaSaved {
  const target = mediaTarget({ kind: type.kind });
  mkdirSync(target.dir, { recursive: true });
  let finalName = `${parsed.stem}${parsed.ext}`;
  let file = path.join(target.dir, finalName);
  for (let i = 2; existsSync(file) && i < 1000; i++) {
    finalName = `${parsed.stem} (${i})${parsed.ext}`;
    file = path.join(target.dir, finalName);
  }
  writeFileSync(file, buf);
  return { url: `${target.urlBase}/${encodeURIComponent(finalName)}`, file, bytes: buf.length, mime: type.mime };
}

function validateMediaBuffer(
  parsed: { stem: string; ext: string },
  type: (typeof NOTE_MEDIA_TYPES)[string],
  buf: Buffer,
): void {
  if (!buf.length) throw new Error('媒体文件为空');
  if (buf.length > type.max) {
    throw new Error(type.kind === 'audios' ? '录音超过 512MB 上限' : '图片超过 10MB 上限');
  }
  if (!type.magic(buf)) throw new Error('文件内容与扩展名不符（魔数校验未过）');
}

/** 保存笔记图片或录音（base64 兼容旧接口）；返回可访问 URL。 */
export function saveNoteMedia(name: string, base64: string): NoteMediaSaved {
  const parsed = sanitizeNoteMediaName(name);
  if (!parsed) throw new Error('只允许 png / jpg / webp / svg 图片或 webm / ogg / m4a 录音');
  const type = NOTE_MEDIA_TYPES[parsed.ext];
  let buf: Buffer;
  try { buf = Buffer.from(base64, 'base64'); } catch { throw new Error('base64 解码失败'); }
  validateMediaBuffer(parsed, type, buf);
  return saveParsedMedia(parsed, type, buf);
}

/** 会议长录音直接走二进制落盘，避免 base64 膨胀与 10MB JSON 请求体上限。 */
export function saveNoteAudioBuffer(name: string, _mime: string, buffer: Buffer): NoteMediaSaved {
  const parsed = sanitizeNoteMediaName(name);
  const type = parsed ? NOTE_MEDIA_TYPES[parsed.ext] : undefined;
  if (!parsed || !type || type.kind !== 'audios') {
    throw new Error('录音格式只支持 webm / ogg / m4a');
  }
  validateMediaBuffer(parsed, type, buffer);
  return saveParsedMedia(parsed, type, buffer);
}

/** 将音频 URL 安全映射回本地文件；拒绝跨目录与任意路径读取。 */
export function resolveNoteAudioFile(url: string): string {
  const target = mediaTarget({ kind: 'audios' });
  const raw = String(url || '').split('?')[0];
  const prefix = `${target.urlBase}/`;
  if (!raw.startsWith(prefix)) throw new Error('不是笔记录音地址');
  const encoded = raw.slice(prefix.length);
  if (!encoded || encoded.includes('/') || encoded.includes('\\')) throw new Error('非法录音地址');
  let name = '';
  try { name = decodeURIComponent(encoded); } catch { throw new Error('非法录音地址'); }
  if (!name || name !== path.basename(name) || name.includes('..')) throw new Error('非法录音地址');
  const file = path.resolve(target.dir, name);
  if (path.dirname(file) !== path.resolve(target.dir)) throw new Error('非法录音地址');
  return file;
}
