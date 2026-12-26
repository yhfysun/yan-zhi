import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dataDir } from '../../host-bridge.js';

export const CNC_JOB_MAX_BYTES = 32 * 1024 * 1024;
const ALLOWED_JOB_EXTENSIONS = new Set(['.gcode', '.gco', '.g', '.nc', '.3mf', '.stl']);

export interface CncJob {
  id: string;
  userId: string;
  filename: string;
  extension: string;
  size: number;
  sha256: string;
  source: 'upload' | 'sliced' | 'processed';
  createdAt: number;
  filePath: string;
  metaPath: string;
}

function userRoot(userId: string): string {
  const key = createHash('sha256').update(String(userId || 'guest')).digest('hex').slice(0, 16);
  return path.join(dataDir, 'cnc-studio', 'jobs', key);
}

export function sanitizeJobFilename(input: unknown): { ok: true; filename: string; extension: string } | { ok: false; message: string } {
  const base = path.basename(String(input ?? '').replace(/\\/g, '/')).trim();
  if (!base || base.length > 160 || /[\u0000-\u001f\u007f]/.test(base)) {
    return { ok: false, message: '文件名非法或过长' };
  }
  const extension = path.extname(base).toLowerCase();
  if (!ALLOWED_JOB_EXTENSIONS.has(extension)) {
    return { ok: false, message: '仅支持 .gcode / .gco / .g / .nc / .3mf / .stl 制造文件' };
  }
  const stem = path.basename(base, path.extname(base))
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'cnc-job';
  return { ok: true, filename: `${stem}${extension}`, extension };
}

export async function createCncJob(
  userId: string,
  rawFilename: unknown,
  content: Buffer,
  source: CncJob['source'],
): Promise<{ ok: true; job: CncJob } | { ok: false; message: string }> {
  if (!Buffer.isBuffer(content) || !content.length) {
    return { ok: false, message: '制造文件为空' };
  }
  if (content.length > CNC_JOB_MAX_BYTES) {
    return { ok: false, message: `制造文件超过 ${Math.round(CNC_JOB_MAX_BYTES / 1024 / 1024)}MB 上限` };
  }
  const name = sanitizeJobFilename(rawFilename);
  if (!name.ok) return name;
  const id = `job_${randomUUID().replace(/-/g, '')}`;
  const dir = path.join(userRoot(userId), id);
  await fsp.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, name.filename);
  const metaPath = path.join(dir, 'job.json');
  await fsp.writeFile(filePath, content);
  const job: CncJob = {
    id,
    userId,
    filename: name.filename,
    extension: name.extension,
    size: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
    source,
    createdAt: Date.now(),
    filePath,
    metaPath,
  };
  await fsp.writeFile(metaPath, JSON.stringify(job, null, 2), 'utf8');
  return { ok: true, job };
}

export async function loadCncJob(userId: string, jobId: string): Promise<CncJob | null> {
  if (!/^job_[a-f0-9]{20,40}$/i.test(jobId)) return null;
  const dir = path.join(userRoot(userId), jobId);
  const metaPath = path.join(dir, 'job.json');
  try {
    const parsed = JSON.parse(await fsp.readFile(metaPath, 'utf8')) as CncJob;
    if (parsed.userId !== userId || parsed.id !== jobId) return null;
    const expectedDir = path.resolve(dir);
    const expectedFile = path.resolve(expectedDir, path.basename(parsed.filename));
    const actualFile = path.resolve(String(parsed.filePath || ''));
    if (actualFile !== expectedFile || !actualFile.startsWith(expectedDir + path.sep)) return null;
    if (!fs.existsSync(actualFile)) return null;
    return { ...parsed, filePath: actualFile, metaPath };
  } catch {
    return null;
  }
}

export async function readCncJobBuffer(job: CncJob): Promise<Buffer> {
  return fsp.readFile(job.filePath);
}

export function buildBambuConnectUrl(job: CncJob): string {
  return `bambu-connect://import-file?path=${encodeURIComponent(job.filePath)}&name=${encodeURIComponent(job.filename)}&version=1.0.0`;
}
