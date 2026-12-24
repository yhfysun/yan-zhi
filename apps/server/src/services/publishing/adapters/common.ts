import fs from 'node:fs/promises';
import path from 'node:path';

export class PublishAdapterError extends Error {
  readonly code: string;
  readonly outcomeUnknown: boolean;
  readonly platformCode: string | null;
  readonly raw: Record<string, unknown>;

  constructor(
    message: string,
    opts: {
      code?: string;
      outcomeUnknown?: boolean;
      platformCode?: string | number | null;
      raw?: Record<string, unknown>;
    } = {},
  ) {
    super(message);
    this.name = 'PublishAdapterError';
    this.code = opts.code || 'PUBLISH_ADAPTER_ERROR';
    this.outcomeUnknown = opts.outcomeUnknown === true;
    this.platformCode = opts.platformCode == null ? null : String(opts.platformCode);
    this.raw = opts.raw || {};
  }
}

export function credentialValue(
  credentials: Record<string, string>,
  key: string,
  label: string,
): string {
  const value = String(credentials[key] || '').trim();
  if (!value) throw new PublishAdapterError(`账号缺少 ${label}（${key}）`, { code: 'CREDENTIAL_MISSING' });
  return value;
}

export async function fileStat(filePath: string): Promise<{ size: number; name: string } | null> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return null;
    return { size: stat.size, name: path.basename(filePath) };
  } catch {
    return null;
  }
}

export async function readWholeFile(filePath: string): Promise<Buffer> {
  return fs.readFile(filePath);
}

export async function forEachFileChunk(
  filePath: string,
  chunkSize: number,
  onChunk: (chunk: Buffer, partNumber: number) => Promise<void>,
): Promise<number> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(Math.max(1, chunkSize));
    let partNumber = 1;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      await onChunk(Buffer.from(buffer.subarray(0, bytesRead)), partNumber);
      partNumber++;
      if (bytesRead < chunkSize) break;
    }
    return partNumber - 1;
  } finally {
    await handle.close();
  }
}

export function normalizeCommaTags(raw: string): string {
  return String(raw || '')
    .replace(/[#＃]/g, ' ')
    .split(/[\s,，]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(',');
}

export function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
}

export function positiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function normalizeMime(filePath: string, fallback = 'application/octet-stream'): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  return fallback;
}
