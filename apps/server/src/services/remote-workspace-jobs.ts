import type { RemoteWorkspaceConfig } from '@yan-zhi/shared';
import { buildRemoteCommand, type RemoteWorkspaceBackend } from './remote-workspace-backend.js';
import { toNativeRemotePath } from './remote-workspace-path.js';

export interface StartedRemoteJob {
  nativeJobId: string;
  jobDir: string;
  logPath: string;
  pidPath: string;
  statusPath: string;
}

export interface RemoteJobSnapshot {
  state: 'starting' | 'running' | 'completed' | 'failed' | 'cancelled' | 'stalled' | 'missing';
  pid?: number;
  exitCode?: number | null;
  finishedAt?: number | null;
  logTail?: string;
  error?: string;
}

export interface RemoteJobSpecLike {
  nativeJobId?: unknown;
  remoteWorkspace?: unknown;
}

function shQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function psQuote(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function jobPaths(backend: RemoteWorkspaceBackend, nativeJobId: string): StartedRemoteJob {
  const jobDir = backend.resolve(`.yan-zhi/jobs/${nativeJobId}`);
  return {
    nativeJobId,
    jobDir,
    logPath: `${jobDir}/output.log`,
    pidPath: `${jobDir}/pid.txt`,
    statusPath: `${jobDir}/status.json`,
  };
}

function newNativeJobId(): string {
  return `rjob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function buildPosixJobScript(commandLine: string, logPath: string, statusPath: string): string {
  return [
    '#!/bin/sh',
    `${commandLine} >> ${shQuote(logPath)} 2>&1`,
    'code=$?',
    'if [ "$code" -eq 0 ]; then state=completed; else state=failed; fi',
    'now=$(date +%s)',
    `printf '{"state":"%s","exitCode":%s,"finishedAt":%s}\\n' "$state" "$code" "$((now * 1000))" > ${shQuote(statusPath)}`,
    'exit "$code"',
    '',
  ].join('\n');
}

export function buildWindowsJobScript(
  platform: 'windows',
  commandLine: string,
  logPath: string,
  statusPath: string,
): string {
  const nativeLog = toNativeRemotePath(platform, logPath);
  const nativeStatus = toNativeRemotePath(platform, statusPath);
  return [
    "$ErrorActionPreference='Continue'",
    '[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)',
    '$OutputEncoding=New-Object System.Text.UTF8Encoding($false)',
    `& ${commandLine} *>> ${psQuote(nativeLog)}`,
    '$yzExit=$LASTEXITCODE',
    'if($null -eq $yzExit){$yzExit=1}',
    "$yzState=if($yzExit -eq 0){'completed'}else{'failed'}",
    "$yzStatus=[ordered]@{state=$yzState;exitCode=[int]$yzExit;finishedAt=[int64](([DateTime]::UtcNow - [DateTime]'1970-01-01').TotalMilliseconds)}",
    '$yzJson=$yzStatus|ConvertTo-Json -Compress',
    `[IO.File]::WriteAllText(${psQuote(nativeStatus)},$yzJson,(New-Object System.Text.UTF8Encoding($false)))`,
    'exit [int]$yzExit',
    '',
  ].join('\r\n');
}

/** 在远端工作区启动 detach 作业；脚本与状态文件都留在服务器项目中。 */
export async function startRemoteBackgroundJob(
  backend: RemoteWorkspaceBackend,
  input: {
    command: string;
    args: string[];
    cwd: string;
    env?: Record<string, string>;
    kind: 'command_process' | 'python_process' | 'package_build';
  },
): Promise<StartedRemoteJob> {
  const paths = jobPaths(backend, newNativeJobId());
  await backend.mkdirp(paths.jobDir);
  const commandLine = buildRemoteCommand(
    backend.config.platform,
    input.command,
    input.args,
    input.cwd,
    input.env || {},
  );
  const starting = JSON.stringify({ state: 'starting', startedAt: Date.now() });
  await backend.writeFile(paths.statusPath, starting);

  if (backend.config.platform === 'windows') {
    const scriptPath = `${paths.jobDir}/run.ps1`;
    await backend.writeFile(scriptPath, buildWindowsJobScript('windows', commandLine, paths.logPath, paths.statusPath));
    const nativeScript = toNativeRemotePath('windows', scriptPath).replace(/'/g, "''");
    const nativePid = toNativeRemotePath('windows', paths.pidPath).replace(/'/g, "''");
    const launch = [
      "$ErrorActionPreference='Stop'",
      `$yzArgs='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${nativeScript}"'`,
      "$p=Start-Process -FilePath 'powershell.exe' -ArgumentList $yzArgs -WindowStyle Hidden -PassThru",
      `[IO.File]::WriteAllText('${nativePid}',[string]$p.Id,(New-Object System.Text.UTF8Encoding($false)))`,
    ].join('; ');
    const launched = await backend.exec('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', launch,
    ], { cwd: backend.config.rootPath, timeoutMs: 15_000 });
    if (launched.code !== 0) {
      await backend.writeFile(paths.statusPath, JSON.stringify({
        state: 'failed', error: launched.stderr || launched.stdout || '无法启动远程后台作业', finishedAt: Date.now(),
      }));
      throw new Error(launched.stderr || launched.stdout || '无法启动远程后台作业');
    }
    return paths;
  }

  const scriptPath = `${paths.jobDir}/run.sh`;
  await backend.writeFile(scriptPath, buildPosixJobScript(commandLine, paths.logPath, paths.statusPath));
  const run = `nohup sh ${shQuote(scriptPath)} >> ${shQuote(paths.logPath)} 2>&1 < /dev/null &`;
  const launch = [
    `if command -v setsid >/dev/null 2>&1; then nohup setsid sh ${shQuote(scriptPath)} >> ${shQuote(paths.logPath)} 2>&1 < /dev/null &`,
    `else ${run} fi;`,
    `echo $! > ${shQuote(paths.pidPath)}`,
  ].join(' ');
  const launched = await backend.exec('sh', ['-c', launch], {
    cwd: backend.config.rootPath,
    timeoutMs: 15_000,
  });
  if (launched.code !== 0) {
    await backend.writeFile(paths.statusPath, JSON.stringify({
      state: 'failed', error: launched.stderr || launched.stdout || '无法启动远程后台作业', finishedAt: Date.now(),
    }));
    throw new Error(launched.stderr || launched.stdout || '无法启动远程后台作业');
  }
  return paths;
}

async function readPid(backend: RemoteWorkspaceBackend, paths: StartedRemoteJob): Promise<number | null> {
  try {
    const text = (await backend.readFile(paths.pidPath)).toString('utf8').trim();
    const pid = Number(text);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function isPidAlive(backend: RemoteWorkspaceBackend, pid: number): Promise<boolean> {
  if (!pid) return false;
  try {
    if (backend.config.platform === 'windows') {
      const result = await backend.exec('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], {
        cwd: backend.config.rootPath,
        timeoutMs: 10_000,
      });
      return result.code === 0 && new RegExp(`\\b${pid}\\b`).test(result.stdout);
    }
    const result = await backend.exec('sh', ['-c', `kill -0 ${pid} 2>/dev/null`], {
      cwd: backend.config.rootPath,
      timeoutMs: 10_000,
    });
    return result.code === 0;
  } catch {
    return false;
  }
}

export async function readRemoteBackgroundJob(
  backend: RemoteWorkspaceBackend,
  nativeJobId: string,
  opts: { tailBytes?: number } = {},
): Promise<RemoteJobSnapshot> {
  const paths = jobPaths(backend, nativeJobId);
  let status: Record<string, unknown> | null = null;
  try {
    const text = (await backend.readFile(paths.statusPath)).toString('utf8').replace(/^\uFEFF/, '');
    status = JSON.parse(text);
  } catch {
    status = null;
  }
  const pid = await readPid(backend, paths) || undefined;
  let logTail = '';
  try {
    logTail = (await backend.readFileTail(paths.logPath, opts.tailBytes || 128 * 1024)).toString('utf8');
  } catch { /* 日志尚未创建 */ }
  const rawState = String(status?.state || '').toLowerCase();
  if (rawState === 'completed' || rawState === 'failed' || rawState === 'cancelled') {
    return {
      state: rawState,
      pid,
      exitCode: status?.exitCode == null ? null : Number(status.exitCode),
      finishedAt: status?.finishedAt == null ? null : Number(status.finishedAt),
      logTail,
      error: typeof status?.error === 'string' ? status.error : undefined,
    };
  }
  if (!status && !pid) return { state: 'missing', logTail };
  const alive = await isPidAlive(backend, pid || 0);
  const startedAt = Number(status?.startedAt || 0);
  return {
    state: alive
      ? (rawState === 'starting' && (!startedAt || Date.now() - startedAt < 1500) ? 'starting' : 'running')
      : 'stalled',
    pid,
    logTail: logTail.slice(-120_000),
    error: alive ? undefined : '远程后台进程已退出，但没有写入完整终态',
  };
}

export async function cancelRemoteBackgroundJob(
  backend: RemoteWorkspaceBackend,
  nativeJobId: string,
): Promise<{ ok: boolean; error?: string; pid?: number }> {
  const paths = jobPaths(backend, nativeJobId);
  const pid = await readPid(backend, paths);
  if (!pid) return { ok: false, error: '远程后台进程没有可用 pid' };
  const result = backend.config.platform === 'windows'
    ? await backend.exec('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        cwd: backend.config.rootPath,
        timeoutMs: 20_000,
      })
    : await backend.exec('sh', ['-c', `kill -TERM -${pid} 2>/dev/null || kill -TERM ${pid}`], {
        cwd: backend.config.rootPath,
        timeoutMs: 15_000,
      });
  if (result.code !== 0) {
    return { ok: false, pid, error: result.stderr || result.stdout || `终止远程进程失败（exit=${result.code}）` };
  }
  try {
    await backend.writeFile(paths.statusPath, JSON.stringify({
      state: 'cancelled', exitCode: null, finishedAt: Date.now(),
    }));
  } catch { /* 进程已终止，状态由本地统一任务记录兜底 */ }
  return { ok: true, pid };
}

export function parseRemoteWorkspaceFromJob(spec: RemoteJobSpecLike | Record<string, unknown> | null | undefined): RemoteWorkspaceConfig | null {
  const raw = spec && typeof spec === 'object' ? (spec as RemoteJobSpecLike).remoteWorkspace : null;
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.connectionId !== 'string'
    || typeof item.rootPath !== 'string'
    || item.protocol !== 'ssh'
    || (item.platform !== 'linux' && item.platform !== 'windows' && item.platform !== 'macos')
  ) return null;
  return {
    connectionId: item.connectionId,
    rootPath: item.rootPath,
    protocol: 'ssh',
    platform: item.platform,
  };
}
