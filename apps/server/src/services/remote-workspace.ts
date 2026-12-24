import type { RemoteWorkspaceConfig } from '@yan-zhi/shared';
import { db } from '../db.js';
import { sshExec, withUserSsh } from '../plugins/ops-shell.js';
import {
  createRemoteWorkspaceBackend,
  type RemoteWorkspaceBackend,
} from './remote-workspace-backend.js';
import {
  fromSftpPath,
  inferRemotePlatform,
  isRemoteFilesystemRoot,
  normalizeRemoteAbsolutePath,
  toSftpPath,
  type RemotePlatform,
} from './remote-workspace-path.js';

const PLATFORMS = new Set<RemotePlatform>(['linux', 'windows', 'macos']);

export interface RemoteWorkspaceInput {
  connectionId?: unknown;
  rootPath?: unknown;
  protocol?: unknown;
  platform?: unknown;
}

export interface NormalizedRemoteWorkspaceInput {
  connectionId: string;
  rootPath: string;
  platform: RemotePlatform | 'auto';
}

export function parseStoredRemoteWorkspace(raw: unknown): RemoteWorkspaceConfig | undefined {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return undefined;
    try { value = JSON.parse(text); } catch { throw new Error('远程目录配置损坏（JSON 无法解析）'); }
  }
  if (!value || typeof value !== 'object') return undefined;
  const input = value as RemoteWorkspaceInput;
  const connectionId = typeof input.connectionId === 'string' ? input.connectionId.trim() : '';
  const rootPath = typeof input.rootPath === 'string' ? input.rootPath.trim() : '';
  const platform = typeof input.platform === 'string' ? input.platform : '';
  if (!connectionId || !rootPath || !PLATFORMS.has(platform as RemotePlatform)) {
    throw new Error('远程目录配置不完整');
  }
  if (input.protocol !== undefined && input.protocol !== 'ssh') {
    throw new Error('首期远程目录仅支持 SSH 协议');
  }
  return {
    connectionId,
    rootPath,
    protocol: 'ssh',
    platform: platform as RemotePlatform,
  };
}

export function normalizeRemoteWorkspaceInput(input: RemoteWorkspaceInput): NormalizedRemoteWorkspaceInput {
  if (!input || typeof input !== 'object') throw new Error('远程目录配置无效');
  const connectionId = typeof input.connectionId === 'string' ? input.connectionId.trim() : '';
  const rawRoot = typeof input.rootPath === 'string' ? input.rootPath.trim() : '';
  if (!connectionId) throw new Error('请选择 SSH 连接');
  if (!rawRoot) throw new Error('请填写远程目录');
  if (input.protocol !== undefined && input.protocol !== 'ssh') throw new Error('首期远程目录仅支持 SSH 协议');
  const requested = typeof input.platform === 'string' ? input.platform : 'auto';
  if (requested !== 'auto' && !PLATFORMS.has(requested as RemotePlatform)) {
    throw new Error('不支持的远程系统类型');
  }
  const platform = requested === 'auto'
    ? (inferRemotePlatform(rawRoot) || 'auto')
    : requested as RemotePlatform;
  const concrete = platform === 'auto' ? 'linux' : platform;
  const rootPath = normalizeRemoteAbsolutePath(concrete, rawRoot);
  if (isRemoteFilesystemRoot(concrete, rootPath)) {
    throw new Error('不能把整个磁盘根目录或共享根目录设为任务目录');
  }
  return { connectionId, rootPath, platform };
}

async function detectPlatform(
  userId: string,
  connectionId: string,
  requested: RemotePlatform | 'auto',
): Promise<RemotePlatform> {
  if (requested !== 'auto') return requested;
  return withUserSsh(userId, connectionId, async (_conn, client) => {
    try {
      const res = await sshExec(client, 'uname -s', 5000);
      if (res.code === 0) {
        const name = res.stdout.trim().toLowerCase();
        if (name.includes('darwin')) return 'macos';
        if (name.includes('linux')) return 'linux';
      }
    } catch { /* 继续尝试 Windows 探针 */ }
    try {
      const res = await sshExec(
        client,
        'powershell.exe -NoLogo -NoProfile -NonInteractive -Command "[Console]::Write(\'YZ_WINDOWS\')"',
        8000,
      );
      if (res.stdout.includes('YZ_WINDOWS')) return 'windows';
    } catch { /* 默认按 POSIX */ }
    return 'linux';
  });
}

async function canonicalizeRoot(
  userId: string,
  platform: RemotePlatform,
  connectionId: string,
  rootPath: string,
): Promise<{ rootPath: string; isDir: boolean }> {
  return withUserSsh(userId, connectionId, (_conn, client) =>
    new Promise<{ rootPath: string; isDir: boolean }>((resolve, reject) => {
      client.sftp((sftpErr, sftp) => {
        if (sftpErr) { reject(sftpErr); return; }
        const finish = (fn: () => void) => {
          try { sftp.end(); } catch { /* ignore */ }
          fn();
        };
        sftp.realpath(toSftpPath(platform, rootPath), (realErr, realPath) => {
          if (realErr || !realPath) {
            finish(() => reject(new Error(`远程目录不存在或无权访问：${rootPath}`)));
            return;
          }
          let canonical: string;
          try {
            canonical = fromSftpPath(platform, realPath);
          } catch (error) {
            finish(() => reject(error));
            return;
          }
          sftp.stat(toSftpPath(platform, canonical), (statErr, st: any) => {
            if (statErr || !st) {
              finish(() => reject(new Error(`无法读取远程目录：${rootPath}`)));
              return;
            }
            const kind = (Number(st.mode || 0) >> 12) & 0xf;
            finish(() => resolve({ rootPath: canonical, isDir: kind === 0x4 }));
          });
        });
      });
    }));
}

/** 验证连接归属、目录存在、平台匹配，并返回可持久化的规范化配置。 */
export async function prepareRemoteWorkspace(
  userId: string,
  input: RemoteWorkspaceInput,
): Promise<RemoteWorkspaceConfig> {
  const normalized = normalizeRemoteWorkspaceInput(input);
  const platform = await detectPlatform(userId, normalized.connectionId, normalized.platform);
  const rootPath = normalizeRemoteAbsolutePath(platform, normalized.rootPath);
  if (isRemoteFilesystemRoot(platform, rootPath)) {
    throw new Error('不能把整个磁盘根目录或共享根目录设为任务目录');
  }
  const canonical = await canonicalizeRoot(userId, platform, normalized.connectionId, rootPath);
  if (!canonical.isDir) throw new Error(`远程路径不是目录：${rootPath}`);
  return {
    connectionId: normalized.connectionId,
    rootPath: canonical.rootPath,
    protocol: 'ssh',
    platform,
  };
}

/** 读取会话所属目录的远程绑定；没有绑定返回 null，配置损坏则显式报错，不退回本地。 */
export function resolveConversationRemoteWorkspace(
  userId: string,
  conversationId: string | null | undefined,
): RemoteWorkspaceConfig | null {
  if (!conversationId) return null;
  const row = db.prepare(`
    SELECT s.remote_json AS remote_json
    FROM conversation c
    JOIN space s ON s.id = c.space_id AND s.user_id = c.user_id
    WHERE c.id = ? AND c.user_id = ?
  `).get(conversationId, userId) as { remote_json?: string | null } | undefined;
  if (!row?.remote_json) return null;
  return parseStoredRemoteWorkspace(row.remote_json) || null;
}

export async function probeRemoteWorkspace(
  userId: string,
  config: RemoteWorkspaceConfig,
): Promise<{ platform: RemotePlatform; rootPath: string; connectionName: string }> {
  const connection = await withUserSsh(userId, config.connectionId, async (conn) => conn.name);
  const backend: RemoteWorkspaceBackend = createRemoteWorkspaceBackend(userId, config);
  try {
    const st = await backend.stat(config.rootPath);
    if (!st.isDir) throw new Error(`远程路径不是目录：${config.rootPath}`);
    return { platform: config.platform, rootPath: config.rootPath, connectionName: connection };
  } finally {
    await backend.dispose();
  }
}
