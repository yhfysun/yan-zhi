import type { FsAdapter, ShellAdapter } from '@yan-zhi/core';
import type { RemoteWorkspaceBackend } from './remote-workspace-backend.js';

function missing(error: unknown): boolean {
  const code = Number((error as any)?.code);
  const message = String((error as any)?.message || error || '').toLowerCase();
  return code === 2 || message.includes('no such file') || message.includes('不存在');
}

/** 把远端 backend 包装成 core 现有工具认识的 FsAdapter，不落本地镜像。 */
export function createRemoteFsAdapter(backend: RemoteWorkspaceBackend): FsAdapter {
  return {
    async readFile(path: string): Promise<string> {
      return (await backend.readFile(path)).toString('utf8');
    },
    async readFileBase64(path: string): Promise<string> {
      return (await backend.readFile(path)).toString('base64');
    },
    async writeFile(path: string, content: string): Promise<void> {
      await backend.writeFile(path, content);
    },
    async writeFileBase64(path: string, b64: string): Promise<void> {
      await backend.writeFile(path, Buffer.from(b64, 'base64').toString('utf8'));
    },
    async exists(path: string): Promise<boolean> {
      try {
        await backend.stat(path);
        return true;
      } catch (error) {
        if (missing(error)) return false;
        throw error;
      }
    },
    async stat(path: string): Promise<{ size: number; mtimeMs: number; isDir: boolean }> {
      const st = await backend.stat(path);
      return { size: st.size, mtimeMs: st.mtime, isDir: st.isDir };
    },
    async mkdir(path: string): Promise<void> {
      await backend.mkdirp(path);
    },
    async remove(path: string): Promise<void> {
      await backend.unlink(path);
    },
    async readDir(path: string): Promise<string[]> {
      return (await backend.list(path)).map((entry) => entry.name);
    },
    async listDirEntries(path: string): Promise<Array<{ name: string; path: string; isDir: boolean; isSymlink?: boolean; size?: number }>> {
      const base = backend.resolve(path).replace(/[/\\]+$/, '');
      return (await backend.list(path)).map((entry) => ({
        name: entry.name,
        path: `${base}/${entry.name}`,
        isDir: entry.isDir,
        isSymlink: entry.isLink,
        size: entry.size,
      }));
    },
  };
}

/** 把远端 backend 包装成 core 现有代码验证工具认识的 ShellAdapter。 */
export function createRemoteShellAdapter(backend: RemoteWorkspaceBackend): ShellAdapter {
  return {
    async exec(command, args, options = {}) {
      const cwd = backend.resolve(options.cwd || '.');
      const result = await backend.exec(command, args, {
        cwd,
        timeoutMs: Math.max(1000, Number(options.timeout) || 30_000),
        env: options.env,
        signal: options.signal,
      });
      return {
        stdout: result.stdout || '',
        stderr: result.stderr || '',
        exitCode: result.code === null ? 1 : result.code,
      };
    },
    isRemote: () => true,
    remoteWorkspaceRoot: () => backend.config.rootPath,
  };
}
