import { spawn } from 'node:child_process';

export type BuildRunner = (
  cmd: string,
  args: string[],
  cwd?: string,
) => Promise<{ exitCode: number; output: string }>;

function quoteCmdArg(value: string): string {
  return `"${String(value).replace(/%/g, '%%').replace(/"/g, '""')}"`;
}

/**
 * 官方 CLI 进程执行器。
 * Windows 的 .bat/.cmd（微信开发者工具、Unreal Build.bat 等）必须经 cmd.exe 启动；
 * 其它可执行文件直接 spawn，不经过 shell，避免参数注入。
 */
export function runGameProcess(
  cmd: string,
  args: string[],
  cwd?: string,
  opts: { timeoutMs?: number } = {},
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const isWindowsBatch = process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(cmd);
    const actualCmd = isWindowsBatch ? (process.env.ComSpec || 'cmd.exe') : cmd;
    const actualArgs = isWindowsBatch
      ? ['/d', '/s', '/c', [quoteCmdArg(cmd), ...args.map(quoteCmdArg)].join(' ')]
      : args;
    let child;
    try {
      child = spawn(actualCmd, actualArgs, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ exitCode: -1, output: `[言智] 进程启动失败：${(error as Error)?.message ?? String(error)}` });
      return;
    }
    let output = '';
    let settled = false;
    const finish = (exitCode: number, extra = '') => {
      if (settled) return;
      settled = true;
      if (extra) output += extra;
      resolve({ exitCode, output });
    };
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 30 * 60 * 1000);
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(-1, `\n[言智] 进程超时被终止（${Math.round(timeoutMs / 60000)} 分钟上限）`);
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      finish(code ?? -1);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(-1, `\n[言智] 进程启动失败：${error.message}`);
    });
  });
}
