/**
 * 运行时节点侧的 Agent CLI 执行器。
 *
 * 一次 agent_run：
 *   1. 在节点本机创建独立 worktree（给了 repoRoot）或独立运行目录；
 *   2. 写入任务说明；
 *   3. 拉起 Codex / Claude / OpenCode 非交互进程并流式回传事件；
 *   4. 汇总真实退出码、diff、产物和用量，交回服务端；不自动合并、不 push。
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildProviderLaunch, extractAssistantTextFromEvent, extractUsageFromEvent, getProviderSpec } from './agent-cli-providers.mjs';

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_CHARS = 512 * 1024;
const running = new Map();

function sanitizeSegment(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'run';
}

function safeChild(root, ...parts) {
  const base = path.resolve(root);
  const target = path.resolve(base, ...parts);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`运行目录越界：${target}`);
  }
  return target;
}

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(command, args, {
      cwd: options.cwd,
      timeout: options.timeoutMs || 120_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
      env: options.env || process.env,
    }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : (error ? 1 : 0);
      resolve({
        ok: !error,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        exitCode: code,
        error: error ? String(error.message || error) : '',
      });
    });
  });
}

async function git(repo, args, timeoutMs = 120_000) {
  return execFileAsync('git', ['-C', repo, ...args], { cwd: repo, timeoutMs });
}

async function prepareRunDirectory(payload, runId, root) {
  const repoRoot = String(payload.repoRoot || '').trim();
  if (!repoRoot) {
    const runDir = safeChild(root, 'agent-runs', sanitizeSegment(runId));
    fs.mkdirSync(runDir, { recursive: true });
    return { workdir: runDir, repoRoot: null, baseRevision: null, branch: null, isolated: true };
  }

  const resolvedRepo = path.resolve(repoRoot);
  if (!fs.existsSync(resolvedRepo)) throw new Error(`仓库目录不存在：${resolvedRepo}`);
  const probe = await git(resolvedRepo, ['rev-parse', '--is-inside-work-tree'], 10_000);
  if (!probe.ok || probe.stdout.trim() !== 'true') {
    throw new Error(`repoRoot 不是 Git 仓库：${resolvedRepo}`);
  }
  const base = String(payload.baseRevision || '').trim()
    || (await git(resolvedRepo, ['rev-parse', 'HEAD'], 10_000)).stdout.trim();
  if (!base) throw new Error('无法解析仓库基线 commit');
  const branch = `yz/agent-${sanitizeSegment(runId)}`;
  const workdir = safeChild(root, 'workcells', sanitizeSegment(runId));
  fs.mkdirSync(path.dirname(workdir), { recursive: true });
  const add = await git(resolvedRepo, ['worktree', 'add', '-b', branch, workdir, base], 120_000);
  if (!add.ok) {
    throw new Error(`创建隔离 worktree 失败：${add.stderr || add.stdout || add.error}`);
  }
  return { workdir, repoRoot: resolvedRepo, baseRevision: base, branch, isolated: true };
}

function writeTaskBrief(workdir, payload) {
  const briefDir = path.join(workdir, '.yan-zhi');
  fs.mkdirSync(briefDir, { recursive: true });
  const briefPath = path.join(briefDir, 'agent-task.md');
  const acceptance = Array.isArray(payload.acceptance)
    ? payload.acceptance.map((item) => `- ${String(item)}`).join('\n')
    : '';
  const body = [
    '# AI 工作单',
    '',
    `任务：${String(payload.title || '未命名任务')}`,
    '',
    '## 目标与约束',
    String(payload.instruction || '').trim(),
    '',
    acceptance ? '## 验收标准\n' + acceptance : '',
    '',
    '## 执行边界',
    '- 只修改当前隔离工作目录内的文件。',
    '- 不执行 push、发布、上线、付款或其他不可逆外部动作。',
    '- 完成后请给出简洁总结、验证命令与真实结果；不要虚报未执行的检查。',
    '',
  ].filter((line, index, arr) => !(line === '' && arr[index - 1] === '')).join('\n');
  fs.writeFileSync(briefPath, body, 'utf8');
  return briefPath;
}

function sanitizedEnv(extra) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key === 'YZ_RUNTIME_TOKEN' || key === 'YZ_LICENSE' || key === 'JWT_SECRET' || key === 'DATABASE_URL') {
      delete env[key];
    }
    // 不要把宿主 Codex Desktop 的 App Runtime 管道/线程变量传给子 CLI；
    // 子进程必须按独立 CLI 启动，否则会尝试连回不存在的宿主工具管道。
    if (/^CODEX_/i.test(key) && key !== 'CODEX_HOME') delete env[key];
    if (/^YANZHI_/i.test(key)) delete env[key];
  }
  if (extra && typeof extra === 'object') {
    for (const [key, value] of Object.entries(extra)) {
      if (/^YZ_|^YANZHI_|SECRET|TOKEN_PLAIN/i.test(key)) continue;
      if (typeof value === 'string' || typeof value === 'number') env[key] = String(value);
    }
  }
  return env;
}

function capAppend(current, text, maxBytes = MAX_CAPTURE_BYTES) {
  if (current.length >= maxBytes) return current;
  const next = current + String(text || '');
  return next.length > maxBytes ? next.slice(0, maxBytes) : next;
}

function killChildTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.unref?.();
    } else {
      child.kill('SIGTERM');
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, 2500).unref?.();
    }
  } catch {
    try { child.kill(); } catch { /* ignore */ }
  }
}

function parseJsonLine(line) {
  const text = String(line || '').trim();
  if (!text.startsWith('{') && !text.startsWith('[')) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function collectGitResult(repoRoot, workdir, baseRevision, branch) {
  const branchResult = await git(workdir, ['rev-parse', '--abbrev-ref', 'HEAD'], 10_000);
  const headResult = await git(workdir, ['rev-parse', 'HEAD'], 10_000);
  const diffResult = await git(workdir, ['diff', '--no-ext-diff', '--binary', baseRevision || 'HEAD'], 60_000);
  const namesResult = await git(workdir, ['diff', '--name-only', baseRevision || 'HEAD'], 30_000);
  const untrackedResult = await git(workdir, ['ls-files', '--others', '--exclude-standard'], 30_000);
  const nameList = [...new Set([
    ...namesResult.stdout.split(/\r?\n/),
    ...untrackedResult.stdout.split(/\r?\n/),
  ].map((item) => item.trim()).filter(Boolean))].slice(0, 200);
  const diff = diffResult.stdout || '';
  return {
    repoRoot,
    workdir,
    branch: branch || branchResult.stdout.trim() || null,
    baseRevision: baseRevision || null,
    headRevision: headResult.stdout.trim() || null,
    changedFiles: nameList,
    diff: diff.length > MAX_DIFF_CHARS ? diff.slice(0, MAX_DIFF_CHARS) : diff,
    diffTruncated: diff.length > MAX_DIFF_CHARS,
  };
}

export async function executeCliAgentTask(task, hooks = {}) {
  const payload = task?.payload || {};
  const runId = String(payload.agentRunId || task.id || 'run');
  const provider = getProviderSpec(payload.provider, payload.commandName);
  if (!provider) throw new Error(`不支持的 Agent CLI provider：${payload.provider || '(空)'}`);
  const root = path.resolve(String(hooks.root || process.env.YZ_RUNTIME_WORKSPACE_ROOT || path.join(process.cwd(), '.yan-zhi-runtime')));
  fs.mkdirSync(root, { recursive: true });
  const emit = typeof hooks.emit === 'function' ? hooks.emit : () => {};
  const timeoutMs = Math.max(30_000, Math.min(Number(payload.timeoutMs) || 30 * 60_000, 4 * 60 * 60_000));
  let runInfo = null;
  let briefPath = '';
  let settled = false;

  emit('run.started', { provider: provider.id, command: provider.command, runId });
  runInfo = await prepareRunDirectory(payload, runId, root);
  briefPath = writeTaskBrief(runInfo.workdir, payload);

  const prompt = provider.id === 'codex'
    ? 'Read .yan-zhi/agent-task.md in the current working directory and complete the task. Follow repository instructions and verify your work.'
    : 'Read .yan-zhi/agent-task.md in the current working directory and complete the task. Follow repository instructions and verify your work.';
  const launch = buildProviderLaunch(provider.id, {
    prompt,
    cwd: runInfo.workdir,
    commandName: payload.commandName,
    model: payload.model,
    permissionMode: payload.permissionMode,
    fixedArgs: payload.fixedArgs,
  });

  const startedAt = Date.now();
  let stdout = '';
  let stderr = '';
  let summary = '';
  let usage = null;
  let buffer = '';
  let timedOut = false;
  let aborted = false;

  const result = await new Promise((resolve) => {
    let child;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(String(task.id));
      resolve(value);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      emit('runtime.timeout', { timeoutMs });
      killChildTree(child);
    }, timeoutMs);
    try {
      child = spawn(launch.command, launch.args, {
        cwd: runInfo.workdir,
        env: sanitizedEnv(payload.env),
        windowsHide: true,
        // 当前首批 provider 都是非交互执行；stdin 必须显式关闭，否则 Codex CLI 会提示
        // “Reading additional input from stdin” 并等待 EOF，表现为永远不开始任务。
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish({ exitCode: null, error: String(error?.message || error), signal: null });
      return;
    }
    running.set(String(task.id), {
      abort() {
        aborted = true;
        emit('run.canceling', { reason: '用户取消' });
        killChildTree(child);
      },
    });
    const handleLine = (line) => {
      const parsed = parseJsonLine(line);
      if (!parsed) {
        if (line.trim()) emit('runtime.stdout', { text: line });
        return;
      }
      const extractedUsage = extractUsageFromEvent(parsed);
      if (extractedUsage) {
        usage = extractedUsage;
        emit('usage.updated', extractedUsage);
      }
      const assistant = extractAssistantTextFromEvent(parsed);
      if (assistant) summary = assistant;
      emit('provider.json', { provider: provider.id, event: parsed });
    };
    child.stdout?.on('data', (chunk) => {
      const text = String(chunk);
      stdout = capAppend(stdout, text);
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    });
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk);
      stderr = capAppend(stderr, text);
      emit('runtime.stderr', { text });
    });
    child.on('error', (error) => {
      finish({ exitCode: null, error: String(error?.message || error), signal: null });
    });
    child.on('close', (code, signal) => {
      if (buffer.trim()) handleLine(buffer);
      finish({
        exitCode: Number.isFinite(code) ? code : null,
        error: timedOut
          ? `执行超时（${timeoutMs}ms）`
          : aborted
            ? '用户取消'
            : code === 0 ? '' : `CLI 退出码 ${code ?? 'null'}${signal ? ` signal=${signal}` : ''}`,
        signal: signal || null,
      });
    });
  });

  try { fs.rmSync(briefPath, { force: true }); } catch { /* ignore */ }

  let gitInfo = null;
  if (runInfo.repoRoot) {
    try {
      gitInfo = await collectGitResult(runInfo.repoRoot, runInfo.workdir, runInfo.baseRevision, runInfo.branch);
    } catch { /* best effort */ }
  } else {
    gitInfo = {
      repoRoot: null,
      workdir: runInfo.workdir,
      branch: null,
      baseRevision: null,
      headRevision: null,
      changedFiles: [],
      diff: '',
      diffTruncated: false,
    };
  }

  const ok = result.exitCode === 0 && !result.error;
  const fallbackSummary = stdout.trim().split(/\r?\n/).filter(Boolean).slice(-8).join('\n').slice(0, 4000);
  const finalSummary = String(summary || fallbackSummary || '').trim().slice(0, 12_000);
  const artifacts = (gitInfo?.changedFiles || []).slice(0, 100).map((rel) => ({
    name: path.basename(rel),
    path: runInfo.repoRoot ? path.join(runInfo.workdir, rel) : path.join(runInfo.workdir, rel),
  }));

  emit(ok ? 'run.completed' : (aborted ? 'run.canceled' : 'run.failed'), {
    provider: provider.id,
    exitCode: result.exitCode,
    error: result.error || null,
    durationMs: Date.now() - startedAt,
  });

  return {
    state: ok ? 'completed' : (aborted ? 'cancelled' : 'failed'),
    exitCode: result.exitCode,
    error: result.error || null,
    result: {
      provider: provider.id,
      model: String(payload.model || '') || null,
      summary: finalSummary,
      stdoutTail: stdout.slice(-20_000),
      stderrTail: stderr.slice(-20_000),
      usage: usage || null,
      worktree: gitInfo,
      durationMs: Date.now() - startedAt,
    },
    artifacts,
  };
}

export function cancelCliAgentTask(taskId, reason = '用户取消') {
  const handle = running.get(String(taskId));
  if (!handle) return false;
  handle.abort(reason);
  return true;
}

export function hasRunningCliTask(taskId) {
  return running.has(String(taskId));
}
