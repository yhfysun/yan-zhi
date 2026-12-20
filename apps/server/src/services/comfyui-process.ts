// ComfyUI 进程托管（2026-12-20，V3-2 最小实现）。
//
// ★ 用户诉求：应用自己要有启停，不能让 ComfyUI 一直常驻占显存/内存。
//   形态事实：ComfyUI 是 HTTP 服务，必须先启动才能调（知道路径≠能用）；
//   模型加载进显存后即使空闲也占着 —— 所以「用完自动回收」比「常驻」更合理。
//
// ★ 设计：
//   · ensureComfyuiRunning()：probe 不通且便携包已装 → 自动拉起 → 轮询就绪（默认 90s）。
//   · stopComfyui()：优先杀「言智拉起的 pid」；server 重启后 pid 丢失，则按 8188 端口找 pid，
//     且**校验进程命令行属于我们安装目录**才杀（用户自开的 ComfyUI 不动）。
//   · 空闲自动回收：busy 计数归零后起 idle timer（默认 10 分钟，YZ_COMFYUI_IDLE_STOP_MIN 覆盖，
//     0=禁用）；新任务重置。生成期间绝不杀。
//   · 拉起用 portable 自带 python_embeded\python.exe 直接跑 main.py（比 .bat 干净，无 pause 弹窗），
//     detached + unref，pid 记内存；kill 用 taskkill /T /F 杀整树。
//
// ★ 依赖：runCmd 唯一出口（exec-cmd）、probeComfyui（comfyui-client）、comfyuiTargetDir（comfyui-install）。

import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createLogger } from './logger.js';
import { runCmd } from './exec-cmd.js';
import { probeComfyui, resolveComfyuiBaseUrl } from './comfyui-client.js';
import { comfyuiTargetDir } from './comfyui-install.js';

const logger = createLogger('comfyui-process');

export interface ComfyuiServiceStatus {
  /** 8188 是否有可用的 ComfyUI 服务（不管是谁拉的） */
  reachable: boolean;
  /** 该进程是否由言智托管（本 server 生命周期内拉起） */
  managed: boolean;
  pid?: number;
  startedAt?: number;
  /** 空闲自动回收的秒数（0=禁用） */
  idleStopSec: number;
  /** 当前是否在忙（有生成任务在跑） */
  busy: boolean;
}

interface ManagedState {
  pid: number | null;
  startedAt: number | null;
  busyCount: number;
  idleTimer: NodeJS.Timeout | null;
  starting: boolean;
}

const state: ManagedState = { pid: null, startedAt: null, busyCount: 0, idleTimer: null, starting: false };

function idleStopSec(): number {
  const n = Number(process.env.YZ_COMFYUI_IDLE_STOP_MIN);
  if (Number.isFinite(n) && n >= 0) return Math.round(n * 60);
  return 10 * 60; // 默认空闲 10 分钟自动回收，不常驻占显存
}

/** 任务活动上报：开始生成 busy / 结束 idle。busy 归零后启动空闲回收倒计时。 */
export function noteComfyuiActivity(kind: 'busy' | 'idle'): void {
  if (kind === 'busy') {
    state.busyCount += 1;
    disarmIdleTimer();
    return;
  }
  state.busyCount = Math.max(0, state.busyCount - 1);
  if (state.busyCount === 0 && state.pid && idleStopSec() > 0) {
    disarmIdleTimer();
    state.idleTimer = setTimeout(() => {
      if (state.busyCount === 0 && state.pid) {
        logger.info(`[comfyui-process] 空闲 ${Math.round(idleStopSec() / 60)} 分钟，自动回收 ComfyUI 进程（pid=${state.pid}）`);
        void stopComfyui('idle-timeout');
      }
    }, idleStopSec() * 1000);
    state.idleTimer.unref?.();
  }
}

function disarmIdleTimer(): void {
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

/** portable 根目录（含 python_embeded 与 ComfyUI 子目录）。 */
function portableRoot(): string {
  return path.join(comfyuiTargetDir(), 'ComfyUI_windows_portable');
}

function pythonExe(): string {
  return path.join(portableRoot(), 'python_embeded', 'python.exe');
}

export function isPortablePresent(): boolean {
  return existsSync(pythonExe()) && existsSync(path.join(portableRoot(), 'ComfyUI', 'main.py'));
}

/** 探测服务状态（只读，不拉起）。 */
export async function comfyuiServiceStatus(): Promise<ComfyuiServiceStatus> {
  const probe = await probeComfyui();
  return {
    reachable: probe.status === 'ready',
    managed: Boolean(state.pid),
    ...(state.pid ? { pid: state.pid } : {}),
    ...(state.startedAt ? { startedAt: state.startedAt } : {}),
    idleStopSec: idleStopSec(),
    busy: state.busyCount > 0,
  };
}

/**
 * 确保服务可用：通了直接返回；没通且便携包在 → 拉起并等就绪。
 * 返回 {ok, error?, waitedMs?, started?}。绝不抛错。
 */
export async function ensureComfyuiRunning(
  opts: { maxWaitMs?: number } = {},
): Promise<{ ok: boolean; error?: string; started?: boolean; waitedMs?: number }> {
  const probe = await probeComfyui();
  if (probe.status === 'ready') return { ok: true };
  if (!isPortablePresent()) {
    return {
      ok: false,
      error: `本机 ComfyUI 未启动且言智目录里没有便携包（${portableRoot()}）。可一键安装：install_resource({resource:"comfyui", action:"install"})，或启动你自己的 ComfyUI 后重试。`,
    };
  }
  if (state.starting) {
    return { ok: false, error: 'ComfyUI 正在启动中，请稍候几秒再试' };
  }
  const maxWait = opts.maxWaitMs ?? 90_000;
  const t0 = Date.now();
  state.starting = true;
  try {
    // 重复拉起保险：可能有外部 ComfyUI 在启动但还没监听 —— 先等一小段再决定 spawn
    const child = spawn(pythonExe(), ['-s', path.join('ComfyUI', 'main.py'), '--windows-standalone-build'], {
      cwd: portableRoot(),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    state.pid = child.pid ?? null;
    state.startedAt = Date.now();
    logger.info(`[comfyui-process] 已拉起 ComfyUI pid=${state.pid}（${portableRoot()}）`);

    while (Date.now() - t0 < maxWait) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await probeComfyui();
      if (p.status === 'ready') {
        return { ok: true, started: true, waitedMs: Date.now() - t0 };
      }
    }
    return { ok: false, error: `ComfyUI 已拉起（pid=${state.pid}）但 ${Math.round(maxWait / 1000)} 秒内未就绪（首次启动加载模型可能较慢），稍后重试。` };
  } catch (e) {
    return { ok: false, error: `拉起 ComfyUI 失败：${e instanceof Error ? e.message : String(e)}` };
  } finally {
    state.starting = false;
  }
}

/** 读取 8188 端口监听进程的 pid（netstat -ano）。找不到返回 null。 */
export async function findListenerPid(port = 8188): Promise<number | null> {
  const r = await runCmd('netstat', ['-ano', '-p', 'tcp'], { timeoutMs: 10_000, maxBuffer: 4 * 1024 * 1024 });
  if (!r.ok && !r.stdout) return null;
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    if (!line.includes(`:${port} `) || !/LISTENING/i.test(line)) continue;
    const pid = Number(line.trim().split(/\s+/).pop());
    if (Number.isFinite(pid) && pid > 0) return pid;
  }
  return null;
}

/** 校验 pid 的命令行属于言智安装目录（防误杀用户自开的 ComfyUI）。 */
async function commandLineContains(pid: number, needle: string): Promise<boolean> {
  const r = await runCmd('powershell', [
    '-NoProfile', '-Command',
    `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
  ], { timeoutMs: 15_000, maxBuffer: 1 * 1024 * 1024 });
  const cmd = String(r.stdout || '');
  // 统一小写与斜杠方向再比对（路径分隔符差异）
  return cmd.toLowerCase().replace(/\//g, '\\').includes(needle.toLowerCase().replace(/\//g, '\\'));
}

/**
 * 停止 ComfyUI（释放显存/内存）。
 * 优先杀言智托管的 pid；没有则按端口找 pid，但**命令行必须包含安装目录**才杀。
 * 返回 {ok, stopped?, error?, reason?}。reason='external' 表示 8188 上是用户自开的进程，不代杀。
 */
export async function stopComfyui(
  reason: 'manual' | 'idle-timeout' = 'manual',
): Promise<{ ok: boolean; stopped?: boolean; error?: string; reason?: string; pid?: number }> {
  disarmIdleTimer();
  let pid = state.pid;
  let verified = pid !== null; // 我们自己拉起的直接可信
  if (!pid) {
    pid = await findListenerPid();
    if (!pid) return { ok: true, stopped: false, reason: 'not-running' };
    verified = await commandLineContains(pid, portableRoot());
    if (!verified) {
      return {
        ok: true,
        stopped: false,
        reason: 'external',
        pid,
        error: `端口 8188 上的 ComfyUI（pid=${pid}）不是言智拉起的，不自动停止。请自行关闭，或改用 YZ_COMFYUI_URL 指向它。`,
      };
    }
  }
  try {
    const kill = await runCmd('taskkill', ['/F', '/T', '/PID', String(pid)], { timeoutMs: 15_000, maxBuffer: 1024 * 1024 });
    if (!kill.ok && !/not found|找不到/i.test(String(kill.stderr || kill.stdout))) {
      return { ok: false, error: `停止失败：${String(kill.stderr || kill.error || 'taskkill 返回非零').slice(0, 200)}` };
    }
    logger.info(`[comfyui-process] 已停止 ComfyUI pid=${pid}（${reason}）`);
    return { ok: true, stopped: true, pid, reason };
  } finally {
    state.pid = null;
    state.startedAt = null;
  }
}
