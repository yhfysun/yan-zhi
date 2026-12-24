import type { Client, SFTPWrapper } from 'ssh2';
import type { RemoteWorkspaceConfig } from '@yan-zhi/shared';
import { withUserSsh } from '../plugins/ops-shell.js';
import {
  fromSftpPath,
  isRemotePathInside,
  normalizeRemoteAbsolutePath,
  remoteParent,
  resolveRemoteWorkspacePath,
  toNativeRemotePath,
  toSftpPath,
  type RemotePlatform,
} from './remote-workspace-path.js';

const MAX_STREAM_CHARS = 2 * 1024 * 1024;
const MAX_READ_BYTES = 8 * 1024 * 1024;

export interface RemoteStat {
  size: number;
  mtime: number;
  isDir: boolean;
  isLink: boolean;
}

export interface RemoteDirEntry extends RemoteStat {
  name: string;
}

export interface RemoteExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** 远程工作区驱动的文件与执行能力；工具层只依赖此接口，便于用本地假实现做定向测试。 */
export interface RemoteWorkspaceBackend {
  readonly config: RemoteWorkspaceConfig;
  resolve(input?: unknown): string;
  stat(path: string): Promise<RemoteStat>;
  lstat(path: string): Promise<RemoteStat>;
  list(path: string): Promise<RemoteDirEntry[]>;
  readFile(path: string): Promise<Buffer>;
  readFileTail(path: string, maxBytes: number): Promise<Buffer>;
  writeFile(path: string, content: string): Promise<void>;
  mkdirp(path: string): Promise<void>;
  unlink(path: string): Promise<void>;
  exec(
    command: string,
    args: string[],
    opts: { cwd: string; timeoutMs: number; env?: Record<string, string>; signal?: AbortSignal },
  ): Promise<RemoteExecResult>;
  dispose(): Promise<void>;
}

function statsFromSftp(st: any): RemoteStat {
  const mode = Number(st?.mode || 0);
  const kind = (mode >> 12) & 0xf;
  return {
    size: Number(st?.size || 0),
    mtime: Number(st?.mtime || 0) * 1000,
    isDir: kind === 0x4,
    isLink: kind === 0xa,
  };
}

function isMissingError(error: unknown): boolean {
  const code = Number((error as any)?.code);
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return code === 2 || msg.includes('no such file');
}

function shQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function psQuote(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 生成 SSH exec 命令；POSIX 用单引号参数数组，Windows 用 UTF-16 PowerShell 脚本。 */
export function buildRemoteCommand(
  platform: RemotePlatform,
  command: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
): string {
  if (!command) throw new Error('命令不能为空');
  if (platform === 'windows') {
    const nativeCwd = toNativeRemotePath(platform, cwd);
    const lines = [
      "$ErrorActionPreference='Continue'",
      '[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)',
      '$OutputEncoding=New-Object System.Text.UTF8Encoding($false)',
    ];
    for (const [key, value] of Object.entries(env)) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) lines.push(`$env:${key}=${psQuote(String(value))}`);
    }
    lines.push(
      `Set-Location -LiteralPath ${psQuote(nativeCwd)}`,
      '$global:LASTEXITCODE=$null',
      `& ${psQuote(command)}${args.length ? ` ${args.map((a) => psQuote(String(a))).join(' ')}` : ''}`,
      '$yzExit=$LASTEXITCODE',
      'if($null -eq $yzExit){$yzExit=0}',
      'exit [int]$yzExit',
    );
    const encoded = Buffer.from(lines.join('\r\n'), 'utf16le').toString('base64');
    return `powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
  }

  const envEntries = Object.entries(env).filter(([key]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key));
  const envPrefix = envEntries.length
    ? `env ${envEntries.map(([key, value]) => `${key}=${shQuote(String(value))}`).join(' ')} `
    : '';
  const argv = [command, ...args].map((part) => shQuote(String(part))).join(' ');
  return `cd ${shQuote(toNativeRemotePath(platform, cwd))} && ${envPrefix}${argv}`;
}

function appendCapped(current: string, chunk: Buffer): { text: string; truncated: boolean } {
  if (current.length >= MAX_STREAM_CHARS) return { text: current, truncated: true };
  const next = chunk.toString('utf8');
  if (current.length + next.length <= MAX_STREAM_CHARS) return { text: current + next, truncated: false };
  return { text: current + next.slice(0, MAX_STREAM_CHARS - current.length), truncated: true };
}

function execOnClient(
  client: Client,
  commandLine: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<RemoteExecResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stream: any;
    let stdout = '';
    let stderr = '';
    let outTruncated = false;
    let errTruncated = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      try { stream?.close(); } catch { /* ignore */ }
      const err = new Error('远程命令已取消');
      err.name = 'AbortError';
      finish(() => reject(err));
    };
    const timer = setTimeout(() => {
      try { stream?.close(); } catch { /* ignore */ }
      finish(() => reject(new Error(`远程命令执行超时（${timeoutMs}ms）`)));
    }, timeoutMs);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    client.exec(commandLine, (err, channel) => {
      if (err) { finish(() => reject(err)); return; }
      stream = channel;
      channel.on('data', (chunk: Buffer) => {
        const r = appendCapped(stdout, chunk);
        stdout = r.text;
        outTruncated ||= r.truncated;
      });
      channel.stderr.on('data', (chunk: Buffer) => {
        const r = appendCapped(stderr, chunk);
        stderr = r.text;
        errTruncated ||= r.truncated;
      });
      channel.once('close', (code: number | null) => {
        finish(() => resolve({
          stdout: outTruncated ? `${stdout}\n[stdout truncated]` : stdout,
          stderr: errTruncated ? `${stderr}\n[stderr truncated]` : stderr,
          code,
        }));
      });
      channel.once('error', (e: Error) => finish(() => reject(e)));
    });
  });
}

class SshRemoteWorkspaceBackend implements RemoteWorkspaceBackend {
  private sftpPromise: Promise<SFTPWrapper> | null = null;

  constructor(private readonly userId: string, readonly config: RemoteWorkspaceConfig) {}

  resolve(input?: unknown): string {
    return resolveRemoteWorkspacePath(this.config.platform, this.config.rootPath, input);
  }

  private getSftp(): Promise<SFTPWrapper> {
    if (!this.sftpPromise) {
      this.sftpPromise = withUserSsh(this.userId, this.config.connectionId, (_conn, client) =>
        new Promise<SFTPWrapper>((resolve, reject) => {
          client.sftp((err, sftp) => (err ? reject(err) : resolve(sftp)));
        }));
    }
    return this.sftpPromise;
  }

  private async sftpCall<T>(fn: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
    const sftp = await this.getSftp();
    return fn(sftp);
  }

  private async canonicalExisting(logicalPath: string): Promise<string> {
    const lexical = normalizeRemoteAbsolutePath(this.config.platform, logicalPath);
    if (!isRemotePathInside(this.config.platform, this.config.rootPath, lexical)) {
      throw new Error(`远程路径越出任务目录：${logicalPath}`);
    }
    const sftp = await this.getSftp();
    const real = await new Promise<string>((resolve, reject) =>
      sftp.realpath(toSftpPath(this.config.platform, lexical), (err, p) => (err ? reject(err) : resolve(p))));
    const logical = fromSftpPath(this.config.platform, real);
    if (!isRemotePathInside(this.config.platform, this.config.rootPath, logical)) {
      throw new Error(`远程路径经符号链接解析后越出任务目录：${logicalPath}`);
    }
    return logical;
  }

  async stat(path: string): Promise<RemoteStat> {
    const canonical = await this.canonicalExisting(path);
    return this.sftpCall((sftp) => new Promise<RemoteStat>((resolve, reject) =>
      sftp.stat(toSftpPath(this.config.platform, canonical), (err, st) =>
        (err ? reject(err) : resolve(statsFromSftp(st))))));
  }

  async lstat(path: string): Promise<RemoteStat> {
    const lexical = this.resolve(path);
    return this.sftpCall((sftp) => new Promise<RemoteStat>((resolve, reject) =>
      sftp.lstat(toSftpPath(this.config.platform, lexical), (err, st) =>
        (err ? reject(err) : resolve(statsFromSftp(st))))));
  }

  async list(path: string): Promise<RemoteDirEntry[]> {
    const canonical = await this.canonicalExisting(path);
    const rows = await this.sftpCall((sftp) => new Promise<any[]>((resolve, reject) =>
      sftp.readdir(toSftpPath(this.config.platform, canonical), (err, list) =>
        (err ? reject(err) : resolve(list || [])))));
    return rows
      .filter((row) => row?.filename && row.filename !== '.' && row.filename !== '..')
      .map((row) => ({ name: String(row.filename), ...statsFromSftp(row.attrs) }));
  }

  async readFile(path: string): Promise<Buffer> {
    const canonical = await this.canonicalExisting(path);
    const stat = await this.stat(canonical);
    if (stat.isDir) throw new Error(`目标是目录，不能读取文件：${canonical}`);
    if (stat.size > MAX_READ_BYTES) throw new Error(`远程文件过大（${stat.size} bytes），最大支持 ${MAX_READ_BYTES} bytes`);
    return this.sftpCall((sftp) => new Promise<Buffer>((resolve, reject) =>
      sftp.readFile(toSftpPath(this.config.platform, canonical), (err, data) =>
        (err ? reject(err) : resolve(Buffer.isBuffer(data) ? data : Buffer.from(data))))));
  }

  async readFileTail(path: string, maxBytes: number): Promise<Buffer> {
    const canonical = await this.canonicalExisting(path);
    const st = await this.stat(canonical);
    if (st.isDir) throw new Error(`目标是目录，不能读取文件：${canonical}`);
    const limit = Math.max(1, Math.min(2 * 1024 * 1024, Math.floor(maxBytes || 128 * 1024)));
    const start = Math.max(0, st.size - limit);
    const length = Math.max(0, st.size - start);
    if (length === 0) return Buffer.alloc(0);
    return this.sftpCall((sftp) => new Promise<Buffer>((resolve, reject) => {
      sftp.open(toSftpPath(this.config.platform, canonical), 'r', (openErr, handle) => {
        if (openErr) { reject(openErr); return; }
        const finish = (fn: () => void) => {
          sftp.close(handle, () => fn());
        };
        const buf = Buffer.alloc(length);
        sftp.read(handle, buf, 0, length, start, (readErr, bytesRead) => {
          if (readErr) {
            finish(() => reject(readErr));
            return;
          }
          finish(() => resolve(buf.subarray(0, bytesRead)));
        });
      });
    }));
  }

  async mkdirp(path: string): Promise<void> {
    const target = normalizeRemoteAbsolutePath(this.config.platform, path);
    if (!isRemotePathInside(this.config.platform, this.config.rootPath, target)) {
      throw new Error(`远程路径越出任务目录：${path}`);
    }
    try {
      const st = await this.sftpCall((sftp) => new Promise<any>((resolve, reject) =>
        sftp.stat(toSftpPath(this.config.platform, target), (err, attrs) => (err ? reject(err) : resolve(attrs)))));
      if (!statsFromSftp(st).isDir) throw new Error(`远程路径不是目录：${target}`);
      await this.canonicalExisting(target);
      return;
    } catch (error) {
      if (!isMissingError(error)) throw error;
    }
    const parent = remoteParent(this.config.platform, target);
    if (!parent) throw new Error(`无法创建远程目录：${target}`);
    await this.mkdirp(parent);
    try {
      await this.sftpCall((sftp) => new Promise<void>((resolve, reject) =>
        sftp.mkdir(toSftpPath(this.config.platform, target), (err) => (err ? reject(err) : resolve()))));
    } catch (error) {
      const exists = await this.sftpCall((sftp) => new Promise<boolean>((resolve) =>
        sftp.stat(toSftpPath(this.config.platform, target), (err, st) => resolve(!err && statsFromSftp(st).isDir))));
      if (exists) return;
      throw error;
    }
    await this.canonicalExisting(target);
  }

  async writeFile(path: string, content: string): Promise<void> {
    const target = normalizeRemoteAbsolutePath(this.config.platform, path);
    if (!isRemotePathInside(this.config.platform, this.config.rootPath, target)) {
      throw new Error(`远程路径越出任务目录：${path}`);
    }
    const parent = remoteParent(this.config.platform, target);
    if (!parent) throw new Error(`无法写入根目录自身：${target}`);
    await this.mkdirp(parent);
    try {
      const targetStat = await this.lstat(target);
      if (targetStat.isLink) throw new Error(`拒绝通过符号链接写入远程文件：${target}`);
      await this.canonicalExisting(target);
    } catch (error) {
      if (!isMissingError(error)) throw error;
    }
    await this.sftpCall((sftp) => new Promise<void>((resolve, reject) =>
      sftp.writeFile(toSftpPath(this.config.platform, target), Buffer.from(String(content), 'utf8'), (err) =>
        (err ? reject(err) : resolve()))));
  }

  async unlink(path: string): Promise<void> {
    const target = this.resolve(path);
    const st = await this.lstat(target);
    if (st.isLink) throw new Error(`拒绝通过符号链接删除远程文件：${target}`);
    await this.canonicalExisting(target);
    if (st.isDir) throw new Error(`目标是目录，当前补丁仅支持删除文件：${target}`);
    await this.sftpCall((sftp) => new Promise<void>((resolve, reject) =>
      sftp.unlink(toSftpPath(this.config.platform, target), (err) => (err ? reject(err) : resolve()))));
  }

  async exec(
    command: string,
    args: string[],
    opts: { cwd: string; timeoutMs: number; env?: Record<string, string>; signal?: AbortSignal },
  ): Promise<RemoteExecResult> {
    const cwd = this.resolve(opts.cwd);
    const canonicalCwd = await this.canonicalExisting(cwd);
    const commandLine = buildRemoteCommand(this.config.platform, command, args, canonicalCwd, opts.env || {});
    return withUserSsh(this.userId, this.config.connectionId, (_conn, client) =>
      execOnClient(client, commandLine, opts.timeoutMs, opts.signal));
  }

  async dispose(): Promise<void> {
    const pending = this.sftpPromise;
    this.sftpPromise = null;
    if (!pending) return;
    try {
      const sftp = await pending;
      try { sftp.end(); } catch { /* ignore */ }
    } catch { /* 打开失败时无通道可关 */ }
  }
}

export function createRemoteWorkspaceBackend(
  userId: string,
  config: RemoteWorkspaceConfig,
): RemoteWorkspaceBackend {
  return new SshRemoteWorkspaceBackend(userId, config);
}
