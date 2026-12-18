// execFile 统一出口（P6 遗留收口，2026-10-04）。
//
// ★ 背景：此前 server 内有 9+ 份手写 execFile 包装，返回形状各异
//   （{ok,out} / {ok,stderr} / {code,out,err} / {stdout,stderr,code} / Promise<void>），
//   语义大同小异（timeout + windowsHide + maxBuffer + 永不 reject），只差返回映射。
//   本模块提供**唯一底层实现** runCmd（永不 reject，完整带回 stdout/stderr/code/
//   超时标记），各调用方的差异只保留为**薄适配**（一两行映射），不再各自 new Promise。
//
// ★ 设计约束：
// - 零重依赖（不 import db 等），可被 ffmpeg-runtime 这类"纯路径解析器"安全引用；
// - 永不 reject：进程级错误（spawn 失败/超时）落在 result.error / result.ok 上；
// - 超时由本模块**自行计时并杀整棵进程树**（2026-10-19）：execFile 内置 timeout
//   只 SIGTERM 直接子进程，`shell:true` 下的孙进程（ffmpeg/yt-dlp 的辅助进程）会成孤儿。
//   Windows 用 `taskkill /T /F`，POSIX 用 SIGKILL；timedOut=true 语义不变。

import path from 'node:path';
import { getPlatformAdapter } from '@yan-zhi/core';
import { isHostedNetworkProfile } from '../execution-profile.js';
import { currentDeviceExecution } from './device-execution.js';
import { currentRequestExecutionProfile } from './request-provenance.js';

export interface RunCmdOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** 毫秒；到点 SIGTERM 杀进程 → timedOut=true。不传 = 不限时 */
  timeoutMs?: number;
  maxBuffer?: number;
  shell?: boolean;
  windowsVerbatimArguments?: boolean;
}

export interface RunCmdResult {
  /** 退出码 === 0 且无进程级错误 */
  ok: boolean;
  /** 退出码；spawn 失败（如 ENOENT）时为 null */
  code: number | null;
  stdout: string;
  stderr: string;
  /** 进程级错误消息（spawn 失败 / 超时被杀），正常退出时为空串 */
  error: string;
  /** 是否因 timeout 被杀 */
  timedOut: boolean;
}

/** execFile 唯一出口：永不 reject，行为与此前各手写包装一致（windowsHide 默认开）。 */
export function runCmd(
  file: string,
  args: string[],
  opts: RunCmdOptions = {},
): Promise<RunCmdResult> {
  const device = currentDeviceExecution();
  if (device?.capabilities.shell) {
    return getPlatformAdapter().shell!.exec(file, args, {
      cwd: opts.cwd,
      env: opts.env as Record<string, string> | undefined,
      timeout: opts.timeoutMs,
    }).then((r) => ({
      ok: r.exitCode === 0,
      code: r.exitCode,
      stdout: r.stdout,
      stderr: r.stderr,
      error: r.exitCode === 0 ? '' : (r.stderr || `exit=${r.exitCode}`),
      timedOut: r.exitCode === 124,
    })).catch((error: unknown) => ({
      ok: false,
      code: null,
      stdout: '',
      stderr: '',
      error: error instanceof Error ? error.message : String(error),
      timedOut: false,
    }));
  }
  if (isHostedNetworkProfile() || currentRequestExecutionProfile() === 'hosted_network') {
    return Promise.resolve({
      ok: false,
      code: null,
      stdout: '',
      stderr: '',
      error: '网络版禁止在 Web 后端宿主机执行命令；请连接具备 shell 能力的本机壳或使用隔离执行 worker。',
      timedOut: false,
    });
  }
  return new Promise((resolve) => {
    // 延迟 require：让纯路径解析类模块（ffmpeg-runtime 等）在不起子进程的场景零开销
    void import('node:child_process').then(({ execFile }) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let killedByTimeout = false;
      // ★ 不用 execFile 内置 timeout：它只 SIGTERM 直接子进程（孙进程成孤儿）。
      //   Windows 用 taskkill /T /F 按进程树清；POSIX 直接 SIGKILL。
      const killTree = (child: import('node:child_process').ChildProcess) => {
        if (!child || child.exitCode !== null) return;
        if (process.platform === 'win32' && child.pid) {
          try {
            execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
            return;
          } catch { /* taskkill 不可用 → 走兜底 */ }
        }
        try { child.kill('SIGKILL'); } catch {}
      };
      const child = execFile(
        file,
        args,
        {
          cwd: opts.cwd,
          env: opts.env,
          maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
          shell: opts.shell,
          windowsHide: true,
          windowsVerbatimArguments: opts.windowsVerbatimArguments,
        },
        (err, stdout, stderr) => {
          if (timer) { clearTimeout(timer); timer = null; }
          const out = String(stdout || '');
          const errOut = String(stderr || '');
          if (!err) {
            resolve({ ok: true, code: 0, stdout: out, stderr: errOut, error: '', timedOut: false });
            return;
          }
          const code = typeof (err as { code?: unknown }).code === 'number'
            ? ((err as { code: number }).code)
            : null;
          resolve({
            ok: false,
            code,
            stdout: out,
            stderr: errOut,
            error: err.message || String(err),
            timedOut: killedByTimeout || err.killed === true,
          });
        },
      );
      if (opts.timeoutMs && opts.timeoutMs > 0) {
        timer = setTimeout(() => { killedByTimeout = true; killTree(child); }, opts.timeoutMs);
      }
    });
  });
}

const WHERE_CMD = process.platform === 'win32' ? 'where' : 'which';

/**
 * 在 PATH 上查命令（where / which），返回第一个真实存在的绝对路径，查不到返回 null。
 * 此前在 ffmpeg-runtime / ytdlp-runtime 各有一份逐字复刻 + runtime-installer 一份变体，现收口。
 */
export async function lookupOnPath(file: string): Promise<string | null> {
  const r = await runCmd(WHERE_CMD, [file], { timeoutMs: 5000, maxBuffer: 1024 * 1024 });
  if (!r.ok) return null;
  const first = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  if (currentDeviceExecution()?.capabilities.shell) return first || null;
  // 延迟 import 保持本模块零静态重依赖
  const { existsSync } = await import('node:fs');
  return first && existsSync(first) ? first : null;
}

/**
 * 传给外部 `tar` 的路径参数（解压时用）。
 *
 * ★ 实测踩坑（2026-10-30）：从 Git Bash 启动的服务里 `tar` 解析到 MSYS 的 **GNU tar**，
 *   它把 `C:\Users\...` 当成 `host:path` 形式的**远程地址** →
 *   `tar: C\:\\Users\\...: Cannot open: No such file or directory`；
 *   而 Windows 自带的 bsdtar 完全正常。于是同一个「安装语音引擎」操作，
 *   从终端起就失败、从桌面图标起就成功，极易被当成玄学。
 * 规避：一律给正斜杠；能取到相对路径时优先相对路径（没有冒号就不会触发远程解析）。
 *   ★ `..` 开头的相对路径同样可用，别当成「不可用」跳回绝对路径 —— 数据目录常在仓库外。
 */
export function tarPathArg(p: string): string {
  if (process.platform !== 'win32') return p;
  const rel = path.relative(process.cwd(), p);
  // 跨盘时 path.relative 会返回绝对路径（此时无处可躲，只能原样传）
  const usable = !!rel && !path.isAbsolute(rel);
  return (usable ? rel : p).replace(/\\/g, '/');
}
