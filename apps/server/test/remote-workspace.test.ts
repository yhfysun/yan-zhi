import { describe, expect, it } from 'vitest';
import type { RemoteWorkspaceConfig } from '@yan-zhi/shared';
import {
  buildRemoteCommand,
  type RemoteDirEntry,
  type RemoteExecResult,
  type RemoteStat,
  type RemoteWorkspaceBackend,
} from '../src/services/remote-workspace-backend.js';
import {
  isRemotePathInside,
  normalizeWindowsRemotePath,
  resolveRemoteWorkspacePath,
  toSftpPath,
  toNativeRemotePath,
} from '../src/services/remote-workspace-path.js';
import { executeRemoteWorkspaceToolWithBackend } from '../src/services/remote-workspace-tools.js';
import { normalizeRemoteWorkspaceInput } from '../src/services/remote-workspace.js';
import {
  buildPosixJobScript,
  buildWindowsJobScript,
  cancelRemoteBackgroundJob,
  readRemoteBackgroundJob,
  startRemoteBackgroundJob,
} from '../src/services/remote-workspace-jobs.js';

class MemoryBackend implements RemoteWorkspaceBackend {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  readonly execCalls: Array<{ command: string; args: string[]; cwd: string }> = [];
  readonly config: RemoteWorkspaceConfig;

  constructor(config?: RemoteWorkspaceConfig) {
    this.config = config || {
      connectionId: 'conn-1',
      rootPath: '/srv/app',
      protocol: 'ssh',
      platform: 'linux',
    };
    this.dirs.add(this.config.rootPath);
  }

  resolve(input?: unknown): string {
    return resolveRemoteWorkspacePath(this.config.platform, this.config.rootPath, input);
  }

  async stat(path: string): Promise<RemoteStat> {
    if (this.dirs.has(path)) return { size: 0, mtime: 1, isDir: true, isLink: false };
    if (this.files.has(path)) {
      return { size: Buffer.byteLength(this.files.get(path)!), mtime: 1, isDir: false, isLink: false };
    }
    throw Object.assign(new Error(`no such file: ${path}`), { code: 2 });
  }

  async lstat(path: string): Promise<RemoteStat> {
    return this.stat(path);
  }

  async list(path: string): Promise<RemoteDirEntry[]> {
    await this.stat(path);
    const prefix = `${path.replace(/\/+$/, '')}/`;
    const names = new Map<string, RemoteDirEntry>();
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      if (rest.includes('/')) continue;
      names.set(rest, { name: rest, size: Buffer.byteLength(this.files.get(file)!), mtime: 1, isDir: false, isLink: false });
    }
    for (const dir of this.dirs) {
      if (!dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (!rest || rest.includes('/')) continue;
      names.set(rest, { name: rest, size: 0, mtime: 1, isDir: true, isLink: false });
    }
    return [...names.values()];
  }

  async readFile(path: string): Promise<Buffer> {
    const text = this.files.get(path);
    if (text === undefined) throw Object.assign(new Error('no such file'), { code: 2 });
    return Buffer.from(text, 'utf8');
  }

  async readFileTail(path: string, maxBytes: number): Promise<Buffer> {
    const buf = await this.readFile(path);
    return buf.subarray(Math.max(0, buf.length - Math.max(1, maxBytes)));
  }

  async writeFile(path: string, content: string): Promise<void> {
    for (let parent = path.slice(0, path.lastIndexOf('/')); parent.length > '/srv/app'.length; parent = parent.slice(0, parent.lastIndexOf('/'))) {
      this.dirs.add(parent);
    }
    this.files.set(path, content);
  }

  async mkdirp(path: string): Promise<void> {
    this.dirs.add(path);
  }

  async unlink(path: string): Promise<void> {
    if (!this.files.delete(path)) throw Object.assign(new Error('no such file'), { code: 2 });
  }

  async exec(command: string, args: string[], opts: { cwd: string }): Promise<RemoteExecResult> {
    this.execCalls.push({ command, args, cwd: opts.cwd });
    if (command === 'sh' && args[0] === '-c' && String(args[1] || '').includes('echo $! >')) {
      const jobDir = [...this.dirs].find((dir) => dir.includes('/.yan-zhi/jobs/'));
      if (jobDir) this.files.set(`${jobDir}/pid.txt`, '4242');
    }
    return { stdout: `ran ${command}`, stderr: '', code: 0 };
  }

  async dispose(): Promise<void> {}
}

function resultText(result: any): string {
  return result.content?.map((part: any) => part.text || '').join('') || '';
}

describe('远程工作区路径', () => {
  it('POSIX 相对路径落在根内，越界绝对路径与 .. 被拒绝', () => {
    expect(resolveRemoteWorkspacePath('linux', '/srv/app', 'src/a.ts')).toBe('/srv/app/src/a.ts');
    expect(resolveRemoteWorkspacePath('linux', '/srv/app', '/srv/app/tests/a.ts')).toBe('/srv/app/tests/a.ts');
    expect(() => resolveRemoteWorkspacePath('linux', '/srv/app', '/etc/passwd')).toThrow(/越出/);
    expect(() => resolveRemoteWorkspacePath('linux', '/srv/app', '../other/a.ts')).toThrow(/越出/);
  });

  it('Windows 支持盘符、斜杠归一和大小写不敏感边界', () => {
    expect(normalizeWindowsRemotePath('D:\\Work\\App\\')).toBe('D:/Work/App');
    expect(resolveRemoteWorkspacePath('windows', 'D:\\Work\\App', 'src\\a.ts')).toBe('D:/Work/App/src/a.ts');
    expect(resolveRemoteWorkspacePath('windows', 'D:\\Work\\App', 'D:/work/app/src/b.ts')).toBe('D:/work/app/src/b.ts');
    expect(isRemotePathInside('windows', 'd:\\work\\app', 'D:/Work/App/src')).toBe(true);
    expect(() => resolveRemoteWorkspacePath('windows', 'D:\\Work\\App', 'D:\\Work\\Other')).toThrow(/越出/);
    expect(toSftpPath('windows', 'D:/Work/App')).toBe('/D:/Work/App');
    expect(toNativeRemotePath('windows', 'D:/Work/App')).toBe('D:\\Work\\App');
  });

  it('规范化远程目录输入，并拒绝整个磁盘根', () => {
    expect(normalizeRemoteWorkspaceInput({
      connectionId: ' c1 ',
      rootPath: 'D:\\work\\app',
      platform: 'windows',
      protocol: 'ssh',
    })).toEqual({ connectionId: 'c1', rootPath: 'D:/work/app', platform: 'windows' });
    expect(normalizeRemoteWorkspaceInput({
      connectionId: 'c1',
      rootPath: '/srv/app',
      platform: 'auto',
    }).platform).toBe('auto');
    expect(() => normalizeRemoteWorkspaceInput({
      connectionId: 'c1',
      rootPath: '/',
      platform: 'linux',
    })).toThrow(/根目录/);
  });
});

describe('远程命令构造', () => {
  it('POSIX 参数逐项单引号转义', () => {
    const line = buildRemoteCommand('linux', 'pnpm', ['test', "a'b"], '/srv/app', { CI: '1' });
    expect(line).toContain("cd '/srv/app'");
    expect(line).toContain("env CI='1'");
    expect(line).toContain("'a'\\''b'");
  });

  it('Windows 生成 UTF-16 PowerShell 脚本并设置工作目录', () => {
    const line = buildRemoteCommand('windows', 'pnpm', ['test'], 'D:/work/app');
    const encoded = line.match(/-EncodedCommand\s+([A-Za-z0-9+/=]+)/)?.[1];
    expect(encoded).toBeTruthy();
    const script = Buffer.from(encoded!, 'base64').toString('utf16le');
    expect(script).toContain("Set-Location -LiteralPath 'D:\\work\\app'");
    expect(script).toContain("& 'pnpm' 'test'");
  });

  it('后台作业脚本在 Linux/Windows 都写完成状态和退出码', () => {
    const linux = buildPosixJobScript("cd '/srv/app' && 'pnpm' 'test'", '/srv/app/output.log', '/srv/app/status.json');
    expect(linux).toContain('state=completed');
    expect(linux).toContain('"exitCode"');
    expect(linux).toContain('/srv/app/status.json');

    const windowsCommand = buildRemoteCommand('windows', 'pnpm', ['test'], 'D:/work/app');
    const windows = buildWindowsJobScript('windows', windowsCommand, 'D:/work/app/output.log', 'D:/work/app/status.json');
    expect(windows).toContain('ConvertTo-Json');
    expect(windows).toContain("'D:\\work\\app\\status.json'");
    expect(windows).toContain('exit [int]$yzExit');
  });
});

describe('远程工具路由', () => {
  it('读取、补丁编辑、写入与搜索都改写同一远程文件系统', async () => {
    const backend = new MemoryBackend();
    backend.files.set('/srv/app/src/a.ts', 'export const a = 1;\nexport const b = 1;\n');

    const read = await executeRemoteWorkspaceToolWithBackend(backend, 'file_read', { path: 'src/a.ts' });
    expect(read.isError).not.toBe(true);
    expect(resultText(read)).toContain('export const a = 1');

    const patch = [
      '*** Begin Patch',
      '*** Update File: src/a.ts',
      ' export const a = 1;',
      '-export const b = 1;',
      '+export const b = 2;',
      '*** Add File: src/new.ts',
      '+export const n = 3;',
      '*** End Patch',
    ].join('\n');
    const edited = await executeRemoteWorkspaceToolWithBackend(backend, 'file_edit', { patch });
    expect(edited.isError).not.toBe(true);
    expect(backend.files.get('/srv/app/src/a.ts')).toContain('export const b = 2;');
    expect(backend.files.get('/srv/app/src/new.ts')).toBe('export const n = 3;\n');

    const written = await executeRemoteWorkspaceToolWithBackend(backend, 'file_write', {
      path: 'src/created.ts',
      content: 'export const created = true;\n',
    });
    expect(written.isError).not.toBe(true);
    expect(backend.files.get('/srv/app/src/created.ts')).toContain('created = true');

    const search = await executeRemoteWorkspaceToolWithBackend(backend, 'code_search', { query: 'created', path: '.' });
    expect(resultText(search)).toContain('/srv/app/src/created.ts');
  });

  it('Windows 远端目录使用盘符路径完成列表、读取和命令路由', async () => {
    const backend = new MemoryBackend({
      connectionId: 'win-1',
      rootPath: 'D:/Work/App',
      protocol: 'ssh',
      platform: 'windows',
    });
    backend.dirs.add('D:/Work/App/src');
    backend.files.set('D:/Work/App/src/a.ts', 'export const windows = true;\n');

    const listed = await executeRemoteWorkspaceToolWithBackend(backend, 'file_list', { path: '.', depth: 2 });
    expect(listed.isError).not.toBe(true);
    expect(resultText(listed)).toContain('src/');
    expect(resultText(listed)).toContain('a.ts');

    const outline = await executeRemoteWorkspaceToolWithBackend(backend, 'code_outline', { path: 'src/a.ts' });
    expect(outline.isError).not.toBe(true);
    expect(resultText(outline)).toContain('D:/Work/App/src/a.ts');

    const cmd = await executeRemoteWorkspaceToolWithBackend(backend, 'cmd_exec', {
      command: 'pnpm',
      args: ['test'],
      cwd: 'src',
    });
    expect(cmd.isError).not.toBe(true);
    expect(backend.execCalls.at(-1)).toMatchObject({ command: 'pnpm', cwd: 'D:/Work/App/src' });
  });

  it('越界写文件失败且不创建任何本机/远端文件', async () => {
    const backend = new MemoryBackend();
    const res = await executeRemoteWorkspaceToolWithBackend(backend, 'file_write', {
      path: '../outside.ts',
      content: 'bad',
    });
    expect(res.isError).toBe(true);
    expect(resultText(res)).toMatch(/越出/);
    expect(backend.files.size).toBe(0);
  });

  it('cmd_exec 在远程根目录执行；本机专属工具明确拒绝', async () => {
    const backend = new MemoryBackend();
    const cmd = await executeRemoteWorkspaceToolWithBackend(backend, 'cmd_exec', {
      command: 'pnpm',
      args: ['test'],
      cwd: '.',
    });
    expect(cmd.isError).not.toBe(true);
    expect(resultText(cmd)).toContain('ran pnpm');
    expect(backend.execCalls).toEqual([{ command: 'pnpm', args: ['test'], cwd: '/srv/app' }]);

    const blocked = await executeRemoteWorkspaceToolWithBackend(backend, 'plugin_java-suite__maven_exec', {});
    expect(blocked.isError).toBe(true);
    expect(resultText(blocked)).toMatch(/依赖本机执行/);
    expect(resultText(await executeRemoteWorkspaceToolWithBackend(backend, 'file_delete', { path: 'x' }))).toMatch(/依赖本机执行/);
    expect(backend.execCalls).toHaveLength(1);
  });

  it('代码大纲、引用、依赖图、诊断、验证和 git worktree 都走远程适配器', async () => {
    const backend = new MemoryBackend();
    backend.dirs.add('/srv/app/src');
    backend.files.set('/srv/app/src/a.ts', [
      "import { helper } from './b';",
      'export function main() { return helper(); }',
    ].join('\n'));
    backend.files.set('/srv/app/src/b.ts', 'export function helper() { return 1; }\n');

    const outline = await executeRemoteWorkspaceToolWithBackend(backend, 'code_outline', { path: 'src/a.ts' });
    expect(outline.isError).not.toBe(true);
    expect(resultText(outline)).toContain('/srv/app/src/a.ts');
    expect(resultText(outline)).toContain('main');

    const refs = await executeRemoteWorkspaceToolWithBackend(backend, 'code_refs', { symbol: 'helper', path: '.' });
    expect(refs.isError).not.toBe(true);
    expect(resultText(refs)).toContain('/srv/app/src/b.ts');
    expect(resultText(refs)).toContain('/srv/app/src/a.ts');

    const graph = await executeRemoteWorkspaceToolWithBackend(backend, 'code_graph', { symbol: 'helper', path: '.' });
    expect(graph.isError).not.toBe(true);
    expect(resultText(graph)).toContain('上游 callers');

    backend.files.set('/srv/app/package.json', JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }));
    backend.files.set('/srv/app/pnpm-lock.yaml', 'lockfileVersion: 9\n');
    const verify = await executeRemoteWorkspaceToolWithBackend(backend, 'code_verify', { mode: 'quick' });
    const verifyText = resultText(verify);
    expect(verify.isError, verifyText).not.toBe(true);
    expect(verifyText).toContain('code_verify 通过');
    expect(backend.execCalls.at(-1)).toMatchObject({ command: 'pnpm', args: ['run', 'typecheck'] });

    backend.files.set('/srv/app/tsconfig.json', '{}');
    backend.files.set('/srv/app/node_modules/typescript/lib/tsc.js', '');
    const diagnostics = await executeRemoteWorkspaceToolWithBackend(backend, 'code_diagnostics', { path: 'src/a.ts' });
    expect(diagnostics.isError).not.toBe(true);
    expect(resultText(diagnostics)).toContain('[诊断] /srv/app');
    expect(backend.execCalls.at(-1)).toMatchObject({ command: 'node' });

    const worktree = await executeRemoteWorkspaceToolWithBackend(backend, 'git_worktree', {
      action: 'list',
      repo: '.',
    });
    expect(worktree.isError).not.toBe(true);
    expect(backend.execCalls.at(-1)).toMatchObject({ command: 'git' });

    const sandbox = await executeRemoteWorkspaceToolWithBackend(backend, 'sandbox_exec', {
      command: ['node', '--version'],
    });
    expect(sandbox.isError).not.toBe(true);
    expect(backend.execCalls.some((call) => call.command === 'docker')).toBe(true);
  });

  it('远程后台作业写入服务器状态文件，可查询并可取消', async () => {
    const backend = new MemoryBackend();
    const started = await startRemoteBackgroundJob(backend, {
      command: 'pnpm',
      args: ['run', 'build'],
      cwd: '/srv/app',
      kind: 'package_build',
    });
    expect(started.jobDir).toContain('/.yan-zhi/jobs/');
    expect(backend.files.get(`${started.jobDir}/run.sh`)).toContain("'pnpm'");
    expect(backend.files.get(started.statusPath)).toContain('starting');

    const running = await readRemoteBackgroundJob(backend, started.nativeJobId);
    expect(running.state).toBe('starting');
    expect(running.pid).toBe(4242);

    const cancelled = await cancelRemoteBackgroundJob(backend, started.nativeJobId);
    expect(cancelled.ok).toBe(true);
    const final = await readRemoteBackgroundJob(backend, started.nativeJobId);
    expect(final.state).toBe('cancelled');
  });
});
