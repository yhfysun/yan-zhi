import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dataDir } from '../db.js';
import { resolveFile } from './im/shared.js';
import type { ImFilePayload } from './im/types.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_ROOTS = ['im-attachments', 'im-outbound'] as const;

function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const IM_STORAGE_RETENTION_DAYS = numberFromEnv('IM_ATTACHMENT_RETENTION_DAYS', 30);
export const IM_STORAGE_USER_QUOTA_BYTES = numberFromEnv(
  'IM_ATTACHMENT_USER_QUOTA_BYTES',
  512 * 1024 * 1024,
);

interface StorageFile {
  path: string;
  size: number;
  mtimeMs: number;
}

async function collectFiles(root: string): Promise<StorageFile[]> {
  const files: StorageFile[] = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(path));
    } else if (entry.isFile()) {
      try {
        const info = await stat(path);
        files.push({ path, size: info.size, mtimeMs: info.mtimeMs });
      } catch {
        // 文件在扫描期间被删除时跳过。
      }
    }
  }
  return files;
}

async function userStorageFiles(userId: string): Promise<StorageFile[]> {
  const files: StorageFile[] = [];
  for (const root of STORAGE_ROOTS) {
    files.push(...await collectFiles(join(dataDir, root, userId)));
  }
  return files;
}

export async function assertImStorageQuota(userId: string, additionalBytes: number): Promise<void> {
  if (additionalBytes <= 0) return;
  const files = await userStorageFiles(userId);
  const used = files.reduce((sum, file) => sum + file.size, 0);
  if (used + additionalBytes > IM_STORAGE_USER_QUOTA_BYTES) {
    throw new Error('IM 附件空间已满，请等待自动清理或提高附件配额');
  }
}

async function removeEmptyParents(path: string, stopAt: string): Promise<void> {
  let current = path;
  while (current.startsWith(stopAt) && current !== stopAt) {
    try {
      await rm(current, { recursive: false });
    } catch {
      return;
    }
    current = dirname(current);
  }
}

export async function cleanupImAttachmentStorage(now = Date.now()): Promise<{
  removed: number;
  freedBytes: number;
}> {
  const cutoff = now - IM_STORAGE_RETENTION_DAYS * DAY_MS;
  let removed = 0;
  let freedBytes = 0;
  const userFiles = new Map<string, StorageFile[]>();
  for (const rootName of STORAGE_ROOTS) {
    const root = join(dataDir, rootName);
    let users;
    try {
      users = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const user of users) {
      if (!user.isDirectory()) continue;
      const existing = userFiles.get(user.name) || [];
      existing.push(...await collectFiles(join(root, user.name)));
      userFiles.set(user.name, existing);
    }
  }
  for (const [userId, files] of userFiles) {
    let used = files.reduce((sum, file) => sum + file.size, 0);
    const sorted = [...files].sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const file of sorted) {
      const expired = file.mtimeMs < cutoff;
      const overQuota = used > IM_STORAGE_USER_QUOTA_BYTES;
      if (!expired && !overQuota) continue;
      try {
        await unlink(file.path);
        removed += 1;
        used -= file.size;
        freedBytes += file.size;
        const directory = dirname(file.path);
        const userRoot = STORAGE_ROOTS
          .map((name) => join(dataDir, name, userId))
          .find((root) => file.path.startsWith(root));
        if (userRoot) await removeEmptyParents(directory, userRoot);
      } catch {
        // 单个文件删除失败不影响其他用户清理。
      }
    }
  }
  return { removed, freedBytes };
}

export async function stageImOutboundFile(input: {
  userId: string;
  connectorId: string;
  file: ImFilePayload;
}): Promise<ImFilePayload> {
  const resolved = await resolveFile(input.file);
  await assertImStorageQuota(input.userId, resolved.buffer.length);
  const directory = join(
    dataDir,
    'im-outbound',
    String(input.userId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'user',
    String(input.connectorId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'connector',
  );
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${Date.now()}-${randomUUID()}-${resolved.name}`);
  await writeFile(path, resolved.buffer, { flag: 'wx' });
  return {
    name: resolved.name,
    path,
    kind: resolved.kind,
    mimeType: input.file.mimeType,
  };
}

let storageTimer: NodeJS.Timeout | null = null;

export function startImStorageMaintenance(intervalMs = 60 * 60 * 1000): void {
  if (storageTimer) return;
  const run = () => {
    void cleanupImAttachmentStorage().catch(() => {});
  };
  run();
  storageTimer = setInterval(run, Math.max(intervalMs, 10 * 60 * 1000));
  storageTimer.unref?.();
}

export function stopImStorageMaintenance(): void {
  if (storageTimer) clearInterval(storageTimer);
  storageTimer = null;
}
