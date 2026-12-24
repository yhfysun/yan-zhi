import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_LOCAL_IMAGE_BYTES = 32 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function hasImageMagic(buffer: Buffer): boolean {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return true;
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }
  if (
    buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') return true;
  }
  return false;
}

/** Read a file:// image only for an explicitly local model gateway; validate type, size and magic bytes. */
export function readLocalImageFileUrl(value: string): Buffer | null {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'file:') return null;
    const filePath = fileURLToPath(url);
    if (!IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return null;
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_LOCAL_IMAGE_BYTES) return null;
    const buffer = readFileSync(filePath);
    return buffer.length > 0 && hasImageMagic(buffer) ? buffer : null;
  } catch {
    return null;
  }
}
