import type { Request, Response } from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import * as hostFsp from 'node:fs/promises';
import type { FsAdapter } from '@yan-zhi/core';
import { getPlatformAdapter } from '@yan-zhi/core';
import * as dbModule from '../db.js';
import { serverState } from '../state.js';
import { currentDeviceExecution } from './device-execution.js';
import {
  resolveArtifactDirFor,
  resolveArtifactRoot,
  type ArtifactDirResult,
} from './artifact-dir.js';
import { currentRequestExecutionProfile } from './request-provenance.js';
import {
  getExecutionProfile,
  isHostedNetworkProfile,
  type ExecutionProfile,
} from '../execution-profile.js';
import {
  basenameAnyPath,
  dirnameAnyPath,
  isAnyAbsolutePath,
  isWindowsAbsolutePath,
  joinAnyPath,
  resolveAnyPath,
} from './path-any.js';

const hereDir = path.dirname(fileURLToPath(import.meta.url));
const MAX_RANGE_BYTES = 16 * 1024 * 1024;

const localFallbackFs: FsAdapter = {
  async readFile(filePath) { return await hostFsp.readFile(filePath, 'utf8'); },
  async readFileBase64(filePath) { return (await hostFsp.readFile(filePath)).toString('base64'); },
  async readFileRangeBase64(filePath, start, end) {
    const st = await hostFsp.stat(filePath);
    const safeStart = Math.max(0, Math.floor(start));
    const safeEnd = Math.min(Math.max(0, st.size - 1), Math.max(safeStart, Math.floor(end)));
    if (!st.isFile() || safeStart > safeEnd || safeStart >= st.size) {
      return { base64: '', size: st.size, mtimeMs: st.mtimeMs };
    }
    const handle = await hostFsp.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(safeEnd - safeStart + 1);
      const { bytesRead } = await handle.read(buf, 0, buf.length, safeStart);
      return { base64: buf.subarray(0, bytesRead).toString('base64'), size: st.size, mtimeMs: st.mtimeMs };
    } finally {
      await handle.close();
    }
  },
  async writeFile(filePath, content) {
    await hostFsp.mkdir(path.dirname(filePath), { recursive: true });
    await hostFsp.writeFile(filePath, content, 'utf8');
  },
  async writeFileBase64(filePath, base64) {
    await hostFsp.mkdir(path.dirname(filePath), { recursive: true });
    await hostFsp.writeFile(filePath, Buffer.from(base64, 'base64'));
  },
  async exists(filePath) { return await hostFsp.stat(filePath).then(() => true).catch(() => false); },
  async stat(filePath) {
    const st = await hostFsp.stat(filePath);
    return { size: st.size, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
  },
  async mkdir(dirPath) { await hostFsp.mkdir(dirPath, { recursive: true }); },
  async remove(filePath) { await hostFsp.rm(filePath, { recursive: true, force: true }); },
  async rename(from, to) {
    await hostFsp.mkdir(path.dirname(to), { recursive: true });
    await hostFsp.rename(from, to);
  },
  async copy(from, to) {
    await hostFsp.mkdir(path.dirname(to), { recursive: true });
    await hostFsp.cp(from, to, { recursive: true, errorOnExist: true, force: false });
  },
  async readDir(dirPath) { return await hostFsp.readdir(dirPath); },
};

export function adapterFs(): FsAdapter {
  try {
    return getPlatformAdapter().fs;
  } catch {
    if (currentDeviceExecution() || isHostedNetworkProfile(effectiveProfile())) {
      throw new Error('PlatformAdapter 未初始化，无法执行远程执行面文件操作');
    }
    return localFallbackFs;
  }
}

function dataDirOf(): string {
  try {
    const value = (dbModule as { dataDir?: string }).dataDir;
    if (typeof value === 'string' && value.trim()) return value.trim();
  } catch { /* test mocks may omit dataDir */ }
  return (process.env.DATA_DIR || '').trim() || path.resolve(hereDir, '..', '..');
}

export async function adapterFileExists(filePath: string): Promise<boolean> {
  return await adapterFs().exists(filePath).catch(() => false);
}

export async function adapterFileStat(
  filePath: string,
): Promise<{ size: number; mtimeMs: number; isDir: boolean } | null> {
  const fs = adapterFs();
  if (fs.stat) return await fs.stat(filePath).catch(() => null);
  if (!(await fs.exists(filePath).catch(() => false))) return null;
  try {
    await fs.readDir(filePath);
    return { size: 0, mtimeMs: 0, isDir: true };
  } catch {
    return { size: 0, mtimeMs: 0, isDir: false };
  }
}

export async function ensureArtifactDirOnExecutionSurface(
  opts: Parameters<typeof resolveArtifactDirFor>[0],
): Promise<ArtifactDirResult> {
  const info = resolveArtifactDirFor(opts);
  // 本地桌面创建真实目录；设备上下文经壳 RPC 创建；托管无壳写入受管目录。
  await adapterFs().mkdir(info.dir);
  return info;
}

function effectiveProfile(): ExecutionProfile {
  return currentRequestExecutionProfile() || getExecutionProfile();
}

/**
 * 异步查找产物目录候选。服务器侧绝对路径与设备侧路径都由同一适配器判断，
 * 所以 Linux 后端代理 Windows 壳时不会再用服务器 fs 去探测壳路径。
 */
export async function findArtifactFileInDirsOnSurface(
  relDirs: string[],
  root: string,
  fileName: string,
): Promise<string | null> {
  for (const rel of relDirs) {
    const file = joinAnyPath(root, `${rel.replace(/^[\\/]+/, '')}/${fileName}`);
    const st = await adapterFileStat(file);
    if (st && !st.isDir) return file;
  }
  return null;
}

function localArtifactRootCandidates(): string[] {
  const candidates: string[] = [];
  const push = (value?: string | null) => {
    const v = String(value || '').trim();
    if (v && !candidates.some((item) => item === v)) candidates.push(v);
  };
  push(serverState.workspaceDir);
  push(dataDirOf());
  push(path.resolve(hereDir, '..', '..'));
  push(path.resolve(hereDir, '..', '..', '..'));
  return candidates;
}

/**
 * 跨根查找历史产物。device 上下文只认壳授权工作区（根由壳约束），
 * 托管但无壳时只认用户托管工作区，绝不扫描服务器仓库/数据根。
 */
export async function findArtifactFileAcrossRootsOnSurface(
  relDirs: string[],
  fileName: string,
  opts: { userId?: string; conversationId?: string } = {},
): Promise<string | null> {
  const device = currentDeviceExecution();
  let roots: string[];
  if (device?.workspaceDir) {
    roots = [device.workspaceDir];
  } else {
    const profile = effectiveProfile();
    if (isHostedNetworkProfile(profile)) {
      roots = [resolveArtifactRoot(null, { executionProfile: profile, userId: opts.userId || 'guest' })];
    } else {
      roots = localArtifactRootCandidates();
    }
  }
  for (const root of roots) {
    const hit = await findArtifactFileInDirsOnSurface(relDirs, root, fileName);
    if (hit) return hit;
  }
  return null;
}

export async function resolveRegisteredArtifactFileOnSurface(
  conversationId: string,
  fileName: string,
  userId?: string,
): Promise<string | null> {
  if (!conversationId || !fileName) return null;
  let row: { path?: string } | undefined;
  try {
    const db = (dbModule as { db?: { prepare: (sql: string) => { get: (...args: unknown[]) => unknown } } }).db;
    if (!db) return null;
    row = (userId
      ? db.prepare(
          'SELECT path FROM conversation_file WHERE conversation_id = ? AND user_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1',
        ).get(conversationId, userId, fileName)
      : db.prepare(
          'SELECT path FROM conversation_file WHERE conversation_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1',
        ).get(conversationId, fileName)) as { path?: string } | undefined;
  } catch {
    return null;
  }
  const raw = String(row?.path || '').trim();
  if (!raw) return null;
  if (isAnyAbsolutePath(raw)) {
    return (await adapterFileExists(raw)) ? raw : null;
  }
  const info = resolveArtifactDirFor({ conversationId, category: 'intermediate' });
  const candidates = [
    resolveAnyPath(raw, info.root),
    ...localArtifactRootCandidates().map((root) => resolveAnyPath(raw, root)),
  ];
  for (const candidate of candidates) {
    if (await adapterFileExists(candidate)) return candidate;
  }
  return null;
}

export async function streamAdapterFile(
  req: Request,
  res: Response,
  filePath: string,
  opts: { contentType?: string; cacheControl?: string } = {},
): Promise<void> {
  const fs = adapterFs();
  const st = await adapterFileStat(filePath);
  if (!st || st.isDir) {
    res.status(404).json({ error: '文件不存在' });
    return;
  }
  const size = Math.max(0, Number(st.size) || 0);
  const rangeHeader = String(req.headers.range || '').trim();
  let start = 0;
  let end = Math.max(0, size - 1);
  let partial = false;
  if (rangeHeader && size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    partial = true;
    if (match[1] === '' && match[2] !== '') {
      const suffix = Math.max(1, Number(match[2]) || 0);
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Math.max(0, Number(match[1]) || 0);
      end = match[2] === '' ? size - 1 : Math.min(size - 1, Number(match[2]) || start);
    }
    if (start >= size || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
      return;
    }
    end = Math.min(end, start + MAX_RANGE_BYTES - 1);
  } else if (size > MAX_RANGE_BYTES) {
    // 无 Range 的大文件也限制单次响应，避免把整段媒体经 base64 RPC 拉回服务器。
    end = MAX_RANGE_BYTES - 1;
    partial = true;
  }

  const result = fs.readFileRangeBase64
    ? await fs.readFileRangeBase64(filePath, start, end)
    : { base64: await fs.readFileBase64(filePath), size, mtimeMs: st.mtimeMs };
  const bytes = Buffer.from(result.base64 || '', 'base64');
  if (opts.contentType) res.type(opts.contentType);
  else res.type(basenameAnyPath(filePath));
  if (opts.cacheControl) res.setHeader('Cache-Control', opts.cacheControl);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(bytes.length));
  if (partial) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${start + bytes.length - 1}/${Number(result.size) || size}`);
  }
  res.end(bytes);
}

export async function writeAdapterText(filePath: string, content: string): Promise<void> {
  await adapterFs().writeFile(filePath, content);
}

export async function writeAdapterBase64(filePath: string, base64: string): Promise<void> {
  await adapterFs().writeFileBase64(filePath, base64);
}

export async function readAdapterText(filePath: string): Promise<string> {
  return await adapterFs().readFile(filePath);
}

export async function readAdapterBase64(filePath: string): Promise<string> {
  return await adapterFs().readFileBase64(filePath);
}

export async function readAdapterBuffer(filePath: string): Promise<Buffer> {
  return Buffer.from(await readAdapterBase64(filePath), 'base64');
}

export async function mkdirAdapter(dirPath: string): Promise<void> {
  await adapterFs().mkdir(dirPath);
}

export async function removeAdapterPath(filePath: string): Promise<void> {
  await adapterFs().remove(filePath);
}

export async function renameAdapterPath(from: string, to: string): Promise<void> {
  if (!adapterFs().rename) throw new Error('当前执行端不支持重命名');
  await adapterFs().rename!(from, to);
}

export async function copyAdapterPath(from: string, to: string): Promise<void> {
  if (!adapterFs().copy) throw new Error('当前执行端不支持复制');
  await adapterFs().copy!(from, to);
}

/**
 * 临时工作目录必须跟随后端当前执行面：远程壳模式落在壳授权工作区，
 * 本地桌面才使用操作系统临时目录。这样 ffmpeg 的输入/输出路径不会出现
 * “服务器 /tmp 路径被发给壳”的跨机失效。
 */
export async function makeTempWorkDir(prefix: string): Promise<string> {
  const safe = String(prefix || 'work').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48) || 'work';
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const device = currentDeviceExecution();
  if (device?.capabilities.filesystem) {
    const base = device.workspaceDir;
    if (!base) throw new Error('本机壳未提供授权工作区，无法创建临时工作目录');
    const dir = joinAnyPath(base, '.yan-zhi', 'tmp', `${safe}-${suffix}`);
    await adapterFs().mkdir(dir);
    return dir;
  }
  if (isHostedNetworkProfile(effectiveProfile())) {
    throw new Error('网络版禁止在 Web 后端宿主机创建临时工作目录；请连接已授权的本机壳');
  }
  const dir = path.join(os.tmpdir(), `yz-${safe}-${suffix}`);
  await hostFsp.mkdir(dir, { recursive: true });
  return dir;
}

export async function cleanupTempWorkDir(dirPath: string): Promise<void> {
  const value = String(dirPath || '').trim();
  if (!value) return;
  if (currentDeviceExecution()?.capabilities.filesystem) {
    await adapterFs().remove(value).catch(() => undefined);
    return;
  }
  await hostFsp.rm(value, { recursive: true, force: true }).catch(() => undefined);
}

export function fileNameOfPath(filePath: string): string {
  return basenameAnyPath(filePath);
}

export function dirNameOfPath(filePath: string): string {
  return dirnameAnyPath(filePath);
}

export function isDeviceFileSurface(): boolean {
  return currentDeviceExecution()?.capabilities.filesystem === true;
}

export function isWindowsPath(filePath: string): boolean {
  return isWindowsAbsolutePath(filePath);
}
