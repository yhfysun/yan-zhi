// 独立隔离执行 worker（2026-12-27 立项 + 最小可用实现）。
// 与 Web/API 主进程分离：任务级容器，默认无网络、无宿主挂载、非 root、只读根文件系统、
// 仅挂载当前用户专属作业目录，并限制 CPU/内存/PID/临时盘与超时。
// 模型只能提交 { runtime, script, timeoutMs } 结构化作业描述，不能控制镜像/挂载/Docker 参数。
// 默认关闭（YZ_ISOLATED_WORKER=1 且宿主 Docker 可用才启用）；未启用/不可用时 fail-closed。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dataDir } from '../db.js';
import { isHostedNetworkProfile } from '../execution-profile.js';

export type IsolatedRuntime = 'node' | 'python';

export const ISOLATED_WORKER_LIMITS = {
  maxScriptBytes: 64 * 1024,
  timeoutMs: 60_000,
  maxTimeoutMs: 300_000,
  memoryMb: 256,
  cpus: 1,
  pidsLimit: 64,
  tmpfsMb: 64,
  maxOutputBytes: 64 * 1024,
};

export interface IsolatedWorkerJobInput {
  userId: string;
  runtime: string;
  script: string;
  timeoutMs?: number;
}

export interface IsolatedWorkerJobResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  jobId?: string;
  error?: string;
}

export interface IsolatedWorkerStatus {
  enabled: boolean;
  dockerAvailable: boolean;
  image: string;
  reason: string;
}

export function isolatedWorkerImage(): string {
  return String(process.env.YZ_ISOLATED_WORKER_IMAGE || 'node:22-bookworm-slim').trim() || 'node:22-bookworm-slim';
}

export function isolatedWorkerEnabled(): boolean {
  return String(process.env.YZ_ISOLATED_WORKER || '').trim() === '1';
}

function findDocker(): string | null {
  const candidates = [
    process.env.YZ_DOCKER_PATH,
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
    '/usr/bin/docker',
    '/usr/local/bin/docker',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
  }
  return null;
}

export function isolatedWorkerStatus(): IsolatedWorkerStatus {
  const enabled = isolatedWorkerEnabled();
  const dockerPath = findDocker();
  const image = isolatedWorkerImage();
  if (!enabled) return { enabled: false, dockerAvailable: !!dockerPath, image, reason: '隔离执行 worker 未启用（需设置 YZ_ISOLATED_WORKER=1）' };
  if (!dockerPath) return { enabled: false, dockerAvailable: false, image, reason: '宿主未找到 Docker，隔离执行 worker 保持关闭（不会退回宿主进程执行）' };
  return { enabled: true, dockerAvailable: true, image, reason: '已启用：独立容器执行（无网络/非 root/资源配额）' };
}

/** 纯函数：生成 Docker 隔离参数，便于审计与单测。 */
export function buildIsolatedWorkerDockerArgs(input: {
  workspaceDir: string;
  runtime: IsolatedRuntime;
  image: string;
  scriptName: string;
  timeoutSec: number;
}): string[] {
  const command = input.runtime === 'python'
    ? ['python3', '-I', input.scriptName]
    : ['node', '--disable-proto=throw', input.scriptName];
  return [
    'run', '--rm', '-i',
    '--network', 'none',
    '--read-only',
    '--user', '65534:65534',
    '--security-opt', 'no-new-privileges',
    '--cap-drop', 'ALL',
    '--memory', `${ISOLATED_WORKER_LIMITS.memoryMb}m`,
    '--memory-swap', `${ISOLATED_WORKER_LIMITS.memoryMb}m`,
    '--cpus', String(ISOLATED_WORKER_LIMITS.cpus),
    '--pids-limit', String(ISOLATED_WORKER_LIMITS.pidsLimit),
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${ISOLATED_WORKER_LIMITS.tmpfsMb}m`,
    '-v', `${input.workspaceDir}:/workspace:rw`,
    '-w', '/workspace',
    '--stop-timeout', String(Math.max(1, Math.ceil(input.timeoutSec))),
    input.image,
    ...command,
  ];
}

export function validateIsolatedWorkerJob(input: IsolatedWorkerJobInput): { ok: true; runtime: IsolatedRuntime; script: string; timeoutMs: number } | { ok: false; error: string } {
  const runtime = String(input.runtime || '').trim().toLowerCase();
  if (runtime !== 'node' && runtime !== 'python') return { ok: false, error: 'runtime 只能是 node 或 python' };
  const script = String(input.script || '');
  if (!script.trim()) return { ok: false, error: 'script 不能为空' };
  if (Buffer.byteLength(script, 'utf8') > ISOLATED_WORKER_LIMITS.maxScriptBytes) {
    return { ok: false, error: `script 超过 ${ISOLATED_WORKER_LIMITS.maxScriptBytes / 1024}KB 上限` };
  }
  const rawTimeout = Number(input.timeoutMs) || ISOLATED_WORKER_LIMITS.timeoutMs;
  const timeoutMs = Math.max(1000, Math.min(ISOLATED_WORKER_LIMITS.maxTimeoutMs, Math.floor(rawTimeout)));
  return { ok: true, runtime: runtime as IsolatedRuntime, script, timeoutMs };
}

function capOutput(text: string): string {
  const buf = Buffer.from(String(text || ''), 'utf8');
  if (buf.length <= ISOLATED_WORKER_LIMITS.maxOutputBytes) return String(text || '');
  return buf.subarray(0, ISOLATED_WORKER_LIMITS.maxOutputBytes).toString('utf8') + '\n…（输出已截断）';
}

function safeUserSegment(userId: string): string {
  return String(userId || 'guest').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'guest';
}

export async function runIsolatedWorkerJob(
  input: IsolatedWorkerJobInput,
  deps?: {
    spawnImpl?: typeof spawn;
    dockerPath?: string;
    status?: IsolatedWorkerStatus;
  },
): Promise<IsolatedWorkerJobResult> {
  const startedAt = Date.now();
  const status = deps?.status || isolatedWorkerStatus();
  if (!status.enabled) {
    return { ok: false, exitCode: null, stdout: '', stderr: '', durationMs: 0, error: status.reason };
  }
  const validated = validateIsolatedWorkerJob(input);
  if (!validated.ok) {
    return { ok: false, exitCode: null, stdout: '', stderr: '', durationMs: 0, error: validated.error };
  }
  const dockerPath = deps?.dockerPath || findDocker();
  if (!dockerPath) {
    return { ok: false, exitCode: null, stdout: '', stderr: '', durationMs: 0, error: '宿主未找到 Docker，拒绝无隔离执行' };
  }
  const jobId = `iso_${randomUUID().replace(/-/g, '')}`;
  const workspaceDir = path.join(dataDir, 'isolated-jobs', safeUserSegment(input.userId), jobId);
  fs.mkdirSync(workspaceDir, { recursive: true });
  const scriptName = validated.runtime === 'python' ? 'job.py' : 'job.mjs';
  fs.writeFileSync(path.join(workspaceDir, scriptName), validated.script, 'utf8');

  const timeoutSec = Math.max(1, Math.ceil(validated.timeoutMs / 1000));
  const args = buildIsolatedWorkerDockerArgs({
    workspaceDir,
    runtime: validated.runtime,
    image: status.image,
    scriptName,
    timeoutSec,
  });
  const spawnImpl = deps?.spawnImpl || spawn;

  return await new Promise<IsolatedWorkerJobResult>((resolve) => {
    const child = spawnImpl(dockerPath, args, {
      cwd: workspaceDir,
      // 清空宿主环境，只透传最小变量；不把后端密钥/路径带给容器
      env: { PATH: process.env.PATH || '', SYSTEMROOT: process.env.SYSTEMROOT || '' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: !error && exitCode === 0,
        exitCode,
        stdout: capOutput(stdout),
        stderr: capOutput(stderr),
        durationMs: Date.now() - startedAt,
        jobId,
        ...(error ? { error } : {}),
      });
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish(null, `隔离执行超时（${timeoutSec}s），容器已终止`);
    }, validated.timeoutMs + 2000);
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', (err) => finish(null, `启动隔离容器失败：${err.message}`));
    child.on('close', (code) => finish(code));
  });
}

/** 是否允许在托管网络版提供 sandbox_worker（仅在启用隔离 worker 时）。 */
export function isolatedWorkerHostedAllowed(): boolean {
  return isHostedNetworkProfile() && isolatedWorkerEnabled();
}
