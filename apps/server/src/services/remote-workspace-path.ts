import { posix, win32 } from 'node:path';

export type RemotePlatform = 'linux' | 'windows' | 'macos';

function stripTrailingSlash(value: string): string {
  if (value === '/') return value;
  return value.replace(/\/+$/, '');
}

/** 将 Windows 盘符/UNC 路径统一成 C:/work/app 或 //server/share 形式。 */
export function normalizeWindowsRemotePath(input: string): string {
  let value = String(input || '').trim();
  if (!value) throw new Error('远程目录不能为空');
  if (value.includes('\0')) throw new Error('远程目录包含非法字符');
  value = value.replace(/\\/g, '/');
  // Windows OpenSSH SFTP 常以 /C:/... 暴露盘符路径；命令层需要还原成 C:/...。
  if (/^\/[A-Za-z]:\//.test(value)) value = value.slice(1);
  if (/^[A-Za-z]:/.test(value)) {
    if (!/^[A-Za-z]:\//.test(value)) throw new Error('Windows 远程目录必须是绝对盘符路径，例如 D:\\work\\app');
    value = win32.normalize(value.replace(/\//g, '\\')).replace(/\\/g, '/');
    return stripTrailingSlash(value);
  }
  if (value.startsWith('//')) {
    const normalized = win32.normalize(value.replace(/\//g, '\\')).replace(/\\/g, '/');
    if (!/^\/\/[^/]+\/[^/]+/.test(normalized)) throw new Error('UNC 远程目录格式无效');
    return stripTrailingSlash(normalized);
  }
  throw new Error('Windows 远程目录必须是绝对盘符或 UNC 路径');
}

/** 将 POSIX 路径规范化成绝对路径；.. 只允许在目录内部归一化。 */
export function normalizePosixRemotePath(input: string): string {
  const value = String(input || '').trim();
  if (!value) throw new Error('远程目录不能为空');
  if (value.includes('\0')) throw new Error('远程目录包含非法字符');
  if (!value.startsWith('/')) throw new Error('Linux/macOS 远程目录必须是绝对路径，例如 /srv/app');
  return stripTrailingSlash(posix.normalize(value));
}

export function normalizeRemoteAbsolutePath(platform: RemotePlatform, input: string): string {
  return platform === 'windows' ? normalizeWindowsRemotePath(input) : normalizePosixRemotePath(input);
}

/** 从根路径推断平台；像 /home/app 这种 POSIX 形状交由连接探测区分 Linux/macOS。 */
export function inferRemotePlatform(rootPath: string): RemotePlatform | null {
  const value = String(rootPath || '').trim();
  if (/^\/[A-Za-z]:[\\/]/.test(value)) return 'windows';
  if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')) return 'windows';
  if (value.startsWith('/')) return null;
  return null;
}

export function remotePathEquals(platform: RemotePlatform, a: string, b: string): boolean {
  const na = normalizeRemoteAbsolutePath(platform, a);
  const nb = normalizeRemoteAbsolutePath(platform, b);
  return platform === 'windows' ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

/** 根目录等值或前缀匹配；Windows 按大小写不敏感处理，POSIX 保持大小写敏感。 */
export function isRemotePathInside(platform: RemotePlatform, rootPath: string, candidatePath: string): boolean {
  const root = normalizeRemoteAbsolutePath(platform, rootPath);
  const candidate = normalizeRemoteAbsolutePath(platform, candidatePath);
  if (platform === 'windows') {
    const r = root.toLowerCase();
    const c = candidate.toLowerCase();
    return c === r || c.startsWith(`${r}/`);
  }
  return candidate === root || candidate.startsWith(root === '/' ? '/' : `${root}/`);
}

/** 解析工具传入路径：相对路径基于任务根目录，绝对路径也必须落在同一根内。 */
export function resolveRemoteWorkspacePath(platform: RemotePlatform, rootPath: string, input?: unknown): string {
  const root = normalizeRemoteAbsolutePath(platform, rootPath);
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || raw === '.') return root;
  if (raw.includes('\0')) throw new Error('远程路径包含非法字符');

  let candidate: string;
  if (platform === 'windows') {
    const slash = raw.replace(/\\/g, '/');
    const isAbs = /^[A-Za-z]:\//.test(slash) || /^\/[A-Za-z]:\//.test(slash) || slash.startsWith('//');
    candidate = isAbs
      ? normalizeWindowsRemotePath(slash)
      : normalizeWindowsRemotePath(`${root}/${slash}`);
  } else {
    candidate = raw.startsWith('/')
      ? normalizePosixRemotePath(raw)
      : normalizePosixRemotePath(`${root}/${raw}`);
  }

  if (!isRemotePathInside(platform, root, candidate)) {
    throw new Error(`远程路径越出任务目录：${raw}`);
  }
  return candidate;
}

/** SFTP 层路径。Windows OpenSSH 的 SFTP 绝对路径通常用 /C:/... 表示。 */
export function toSftpPath(platform: RemotePlatform, logicalPath: string): string {
  const normalized = normalizeRemoteAbsolutePath(platform, logicalPath);
  if (platform === 'windows' && /^[A-Za-z]:\//.test(normalized)) return `/${normalized}`;
  return normalized;
}

export function fromSftpPath(platform: RemotePlatform, sftpPath: string): string {
  const value = String(sftpPath || '').trim();
  if (platform === 'windows' && /^\/[A-Za-z]:\//.test(value)) {
    return normalizeWindowsRemotePath(value.slice(1));
  }
  return normalizeRemoteAbsolutePath(platform, value);
}

/** 供 PowerShell/cmd 的 Set-Location 使用。 */
export function toNativeRemotePath(platform: RemotePlatform, logicalPath: string): string {
  const normalized = normalizeRemoteAbsolutePath(platform, logicalPath);
  return platform === 'windows' ? normalized.replace(/\//g, '\\') : normalized;
}

export function remoteBasename(platform: RemotePlatform, logicalPath: string): string {
  const normalized = normalizeRemoteAbsolutePath(platform, logicalPath);
  const sep = platform === 'windows' ? '/' : '/';
  const parts = normalized.split(sep).filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

export function remoteParent(platform: RemotePlatform, logicalPath: string): string | null {
  const normalized = normalizeRemoteAbsolutePath(platform, logicalPath);
  if (platform === 'windows') {
    if (/^[A-Za-z]:\/?$/.test(normalized) || /^\/\/[^/]+\/[^/]+$/.test(normalized)) return null;
    const idx = normalized.lastIndexOf('/');
    if (idx < 0) return null;
    return normalizeWindowsRemotePath(normalized.slice(0, idx) || `${normalized.slice(0, 2)}/`);
  }
  if (normalized === '/') return null;
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '/' : normalized.slice(0, idx);
}

export function isRemoteFilesystemRoot(platform: RemotePlatform, rootPath: string): boolean {
  const root = normalizeRemoteAbsolutePath(platform, rootPath);
  if (platform === 'windows') return /^[A-Za-z]:\/$/.test(root) || /^\/\/[^/]+\/[^/]+$/.test(root);
  return root === '/';
}
