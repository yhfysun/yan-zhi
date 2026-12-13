// OnlyOffice Document Server 自动供给（2026-12-13）
//
// 目标（用户拍板）：前端只有「一个开关」。拨开 → 本服务自己判断有没有引擎：
//   ① 已在本机/默认端口跑着 DS → 直接复用；
//   ② 没有但装了 Docker → 自动 `docker run` 一个命名容器（首次会自动拉镜像 = 下载+安装+运行）；
//   ③ 两者都没有 → 不猜 URL、不静默提权跑 MSI，返回清晰指引（装 Docker 或手填高级项）。
// 全自动派生 serverUrl / reachableHost / jwtSecret，用户不填任何字段。
//
// ★ 不做的事：伪造官方安装包直链后 msiexec 静默安装（URL/版本无法可靠确定，且属高危系统改动）。
//   这条留给「高级模式」或后续显式确认，默认路径只用可复现的 Docker / 复用已装实例。

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { serverState } from '../state.js';

const CONTAINER = 'yz-onlyoffice-ds';
const IMAGE = 'onlyoffice/documentserver:latest';
// 本机可能已在跑的 DS 端口候选（先探这些，命中即复用，省一次安装）。
const PROBE_PORTS = [8080, 8081, 9000, 8099, 80];

function run(cmd: string, args: string[], onLine?: (s: string) => void, timeoutMs = 300_000) {
  return new Promise<{ ok: boolean; code: number | null; out: string; err: string }>((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: unknown) {
      resolve({ ok: false, code: null, out: '', err: e instanceof Error ? e.message : String(e) });
      return;
    }
    let out = '';
    let err = '';
    const t = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    child.stdout.on('data', (b) => { const s = String(b); out += s; onLine?.(s); });
    child.stderr.on('data', (b) => { const s = String(b); err += s; onLine?.(s); });
    child.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, code, out, err }); });
    child.on('error', (e) => { clearTimeout(t); resolve({ ok: false, code: null, out, err: err + e.message }); });
  });
}

/** 探某个 base 是否是活的 OnlyOffice DS（标准 /healthcheck 返回 "true"）。 */
async function isDsLive(base: string): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(`${base.replace(/\/+$/, '')}/healthcheck`, { signal: ctl.signal }).finally(() => clearTimeout(t));
    if (!r.ok) return false;
    const text = (await r.text()).trim();
    return text === 'true' || text.length === 0;
  } catch {
    return false;
  }
}

export interface DetectedDs { serverUrl: string; reachableHost: string }

/** ① 扫描本机常见端口，看有没有现成 DS。命中即复用（reachableHost 用本机回环，非容器网络）。 */
export async function detectRunningDs(): Promise<DetectedDs | null> {
  for (const p of PROBE_PORTS) {
    const http = `http://127.0.0.1:${p}`;
    if (await isDsLive(http)) return { serverUrl: `http://localhost:${p}`, reachableHost: `http://127.0.0.1:${serverState.apiPort}` };
    const https = `https://127.0.0.1:${p}`;
    if (await isDsLive(https)) return { serverUrl: `https://localhost:${p}`, reachableHost: `http://127.0.0.1:${serverState.apiPort}` };
  }
  return null;
}

/** 有没有可用的 Docker 守护进程。 */
export async function dockerAvailable(): Promise<boolean> {
  const r = await run('docker', ['info'], undefined, 12_000);
  return r.ok;
}

async function dockerInspectRunning(name: string): Promise<'running' | 'exists' | 'none'> {
  const state = await run('docker', ['inspect', '-f', '{{.State.Running}}', name], undefined, 8_000);
  if (!state.ok) return 'none';
  return String(state.out).trim().toLowerCase() === 'true' ? 'running' : 'exists';
}

/** 等待 DS 就绪（首次镜像拉取会慢）。 */
async function waitReady(base: string, timeoutMs: number, onProgress: (m: string) => void): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isDsLive(base)) return true;
    await new Promise((r) => setTimeout(r, 2000));
    onProgress('等待引擎就绪（首次启动约需 30~90 秒）…');
  }
  return await isDsLive(base);
}

export interface ProvisionOutcome {
  ok: boolean;
  method: 'reuse' | 'docker' | 'none';
  serverUrl?: string;
  reachableHost?: string;
  jwtSecret?: string;
  error?: string;
  hint?: string;
}

/**
 * 主流程：① 复用 → ② Docker 起 → ③ 失败给指引。幂等：容器已存在/运行则直接接上。
 * 全程 onProgress 回传文案，供前端进度显示。
 */
export async function provisionDs(onProgress: (m: string, p?: number) => void): Promise<ProvisionOutcome> {
  onProgress('检测是否已有运行中的引擎…', 5);
  const found = await detectRunningDs();
  if (found) {
    onProgress('已发现现成引擎，直接复用', 100);
    return { ok: true, method: 'reuse', serverUrl: found.serverUrl, reachableHost: found.reachableHost, jwtSecret: genSecret() };
  }

  onProgress('未检测到引擎，检查 Docker…', 12);
  const hasDocker = await dockerAvailable();
  if (!hasDocker) {
    return {
      ok: false, method: 'none',
      error: '本机既没有运行中的 OnlyOffice，也没有 Docker',
      hint: '装好 Docker Desktop 后重试即可自动拉取并启动；或到「高级」里手填已部署的引擎地址。',
    };
  }

  // 选一个未被占用的宿主端口（映射容器 80）
  const hp = await pickFreePort(8099);
  const secret = genSecret();
  const runState = await dockerInspectRunning(CONTAINER);
  if (runState === 'running') {
    onProgress('引擎容器已在运行，接上它…', 60);
  } else if (runState === 'exists') {
    onProgress('启动已存在的引擎容器…', 40);
    await run('docker', ['start', CONTAINER], undefined, 60_000);
  } else {
    onProgress('拉取并启动引擎容器（首次会下载镜像，请稍候）…', 30);
    const isWin = process.platform === 'win32';
    const args = [
      'run', '-d', '--name', CONTAINER, '--restart', 'unless-stopped',
      '-p', `${hp}:80`,
      '-e', 'JWT_ENABLED=true', '-e', `JWT_SECRET=${secret}`,
      '-e', 'JWT_HEADER=Authorization',
    ];
    // Linux 引擎需显式把 host.docker.internal 指到宿主；Windows/macOS 的 Docker Desktop 自带
    if (!isWin) args.push('--add-host=host.docker.internal:host-gateway');
    args.push(IMAGE);
    const r = await run('docker', args, (line) => onProgress('下载/启动中：' + line.trim().slice(0, 120), 45), 30 * 60_000);
    if (!r.ok) {
      return { ok: false, method: 'docker', error: `Docker 启动失败：${(r.err || r.out).slice(0, 300)}`, hint: '可手动执行 docker run 后到「高级」填地址' };
    }
  }

  const serverUrl = `http://localhost:${hp}`;
  onProgress('等待引擎初始化…', 70);
  const ok = await waitReady(`http://127.0.0.1:${hp}`, 240_000, (m) => onProgress(m, 80));
  if (!ok) return { ok: false, method: 'docker', error: '引擎已启动但健康检查超时（可能仍在初始化，稍后点重试）', hint: serverUrl };
  onProgress('引擎就绪', 100);
  // DS 容器反向访问本应用走 host.docker.internal
  return { ok: true, method: 'docker', serverUrl, reachableHost: `http://host.docker.internal:${serverState.apiPort}`, jwtSecret: secret };
}

function genSecret(): string {
  return crypto.randomBytes(24).toString('hex');
}

/** 从 start 起往后找一个能绑定的空闲 TCP 端口（本机探测，够桌面场景用）。 */
function pickFreePort(start: number): Promise<number> {
  return new Promise((resolve) => {
    const tryPort = (p: number) => {
      const srv = require('node:net').createServer();
      srv.once('error', () => { if (p < start + 20) tryPort(p + 1); else resolve(p); });
      srv.once('listening', () => srv.close(() => resolve(p)));
      srv.listen(p, '127.0.0.1');
    };
    tryPort(start);
  });
}

// ===== 供给任务状态（内存，供前端轮询进度）=====
export interface ProvisionState {
  running: boolean;
  progress: number;
  message: string;
  done: boolean;
  outcome?: ProvisionOutcome;
}
let job: ProvisionState = { running: false, progress: 0, message: '', done: false };

export function getProvisionState(): ProvisionState {
  return { ...job };
}

/** 异步启动一次供给（立即返回；前端轮询 getProvisionState）。并发安全：已在跑则忽略。 */
export function startProvision(): void {
  if (job.running) return;
  job = { running: true, progress: 0, message: '开始…', done: false };
  provisionDs((message, progress) => {
    job.message = message;
    if (typeof progress === 'number') job.progress = progress;
  }).then((outcome) => {
    job = { running: false, progress: outcome.ok ? 100 : job.progress, message: outcome.ok ? '引擎就绪' : (outcome.error || '失败'), done: true, outcome };
  }).catch((e: unknown) => {
    job = { running: false, progress: job.progress, message: e instanceof Error ? e.message : String(e), done: true, outcome: { ok: false, method: 'none', error: String(e) } };
  });
}
