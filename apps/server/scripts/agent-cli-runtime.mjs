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
import os from 'node:os';
import path from 'node:path';
import { connect } from 'node:net';
import { buildProviderLaunch, extractAssistantTextFromEvent, extractUsageFromEvent, getProviderSpec } from './agent-cli-providers.mjs';

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_CHARS = 512 * 1024;
const running = new Map();
const runningServices = new Map();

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

async function git(repo, args, timeoutMs = 120_000, env = process.env) {
  return execFileAsync('git', ['-C', repo, ...args], { cwd: repo, timeoutMs, env });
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
  const stableKey = String(payload.workcellId || payload.workcellKey || '').trim();
  const cellKey = sanitizeSegment(stableKey || runId);
  const branch = stableKey ? `yz/job-${cellKey}` : `yz/agent-${cellKey}`;
  const workdir = safeChild(root, 'workcells', cellKey);
  if (fs.existsSync(workdir)) {
    const probe = await git(workdir, ['rev-parse', '--is-inside-work-tree'], 10_000);
    if (!probe.ok || probe.stdout.trim() !== 'true') {
      throw new Error(`任务工作区目录已存在但不是 Git worktree：${workdir}`);
    }
    const actualBranch = await git(workdir, ['rev-parse', '--abbrev-ref', 'HEAD'], 10_000);
    return {
      workdir,
      repoRoot: resolvedRepo,
      baseRevision: base,
      branch: actualBranch.stdout.trim() || branch,
      isolated: true,
      reused: true,
    };
  }
  fs.mkdirSync(path.dirname(workdir), { recursive: true });
  const add = await git(resolvedRepo, ['worktree', 'add', '-b', branch, workdir, base], 120_000);
  if (!add.ok) {
    throw new Error(`创建隔离 worktree 失败：${add.stderr || add.stdout || add.error}`);
  }
  return { workdir, repoRoot: resolvedRepo, baseRevision: base, branch, isolated: true, reused: false };
}

async function createSnapshotCheckpoint(workdir, reason) {
  const head = await git(workdir, ['rev-parse', 'HEAD'], 10_000);
  if (!head.ok || !head.stdout.trim()) throw new Error('任务工作区没有可用的 HEAD，无法创建检查点');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cli-checkpoint-'));
  const indexFile = path.join(tempDir, 'index');
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    const read = await git(workdir, ['read-tree', 'HEAD'], 30_000, env);
    if (!read.ok) throw new Error(read.stderr || read.stdout || 'read-tree 失败');
    const add = await git(workdir, ['add', '-A'], 120_000, env);
    if (!add.ok) throw new Error(add.stderr || add.stdout || 'git add 失败');
    const write = await git(workdir, ['write-tree'], 30_000, env);
    if (!write.ok || !write.stdout.trim()) throw new Error(write.stderr || write.stdout || 'write-tree 失败');
    const commit = await git(workdir, [
      '-c', 'user.name=YanZhi',
      '-c', 'user.email=yanzhi@local',
      'commit-tree', write.stdout.trim(), '-p', head.stdout.trim(),
      '-m', `YanZhi checkpoint: ${String(reason || 'run_start').slice(0, 80)}`,
    ], 30_000, env);
    if (!commit.ok || !commit.stdout.trim()) {
      throw new Error(commit.stderr || commit.stdout || 'commit-tree 失败');
    }
    return {
      commitSha: commit.stdout.trim(),
      headRevision: head.stdout.trim(),
      reason: String(reason || 'run_start').slice(0, 80),
    };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function normalizeConfigPaths(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value.slice(0, 100)) {
    const text = String(raw || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!text || text.startsWith('/') || /^[A-Za-z]:/.test(text)) continue;
    const parts = text.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || part === '.git')) continue;
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

function readProjectWorktreeConfig(workdir) {
  const file = path.join(workdir, '.yan-zhi.worktree.json');
  if (!fs.existsSync(file)) return { copy: [], share: [], setup: [], verify: [], services: [] };
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('.yan-zhi.worktree.json 文件过大或不是普通文件');
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('.yan-zhi.worktree.json 不是合法 JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('.yan-zhi.worktree.json 根必须是对象');
  if (parsed.version != null && Number(parsed.version) !== 1) throw new Error('.yan-zhi.worktree.json 仅支持 version=1');
  const parseCommands = (value) => Array.isArray(value)
    ? value.slice(0, 25).flatMap((item) => {
      if (!Array.isArray(item) || !item.length || item.length > 64) return [];
      const argv = item.map((part) => String(part ?? '').trim());
      return argv[0] && argv.every((part) => part.length <= 4096) ? [argv] : [];
    })
    : [];
  const services = Array.isArray(parsed.services)
    ? parsed.services.slice(0, 20).flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const name = String(item.name || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
      const command = Array.isArray(item.command)
        ? item.command.slice(0, 64).map((part) => String(part ?? '').trim())
        : [];
      if (!name || !command[0] || command.some((part) => !part || part.length > 4096)) return [];
      const rawCwd = String(item.cwd || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
      const cwd = rawCwd && !rawCwd.startsWith('/') && !rawCwd.split('/').some((part) => part === '..' || part === '.git')
        ? rawCwd
        : '';
      const requestedEnv = String(item.portEnv || '').trim().toUpperCase();
      const portEnv = /^[A-Z_][A-Z0-9_]*$/.test(requestedEnv) ? requestedEnv : `YZ_WORKSPACE_PORT_${name.toUpperCase()}`;
      const healthPath = String(item.healthPath || '/').trim() || '/';
      return [{ name, command, cwd, portEnv, healthPath: healthPath.startsWith('/') ? healthPath : `/${healthPath}` }];
    })
    : [];
  return {
    copy: normalizeConfigPaths(parsed.copy),
    share: normalizeConfigPaths(parsed.share),
    setup: parseCommands(parsed.setup),
    verify: parseCommands(parsed.verify),
    services,
  };
}

function safeProjectSource(repoRoot, rel) {
  const root = path.resolve(repoRoot);
  const source = path.resolve(root, rel);
  if (source !== root && !source.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(source)) return null;
  try {
    const realRoot = fs.realpathSync.native(root);
    const realSource = fs.realpathSync.native(source);
    if (realSource !== realRoot && !realSource.startsWith(realRoot + path.sep)) return null;
    return { source, real: realSource };
  } catch {
    return null;
  }
}

async function prepareProjectFiles(workdir, repoRoot, config) {
  if (!repoRoot) return;
  for (const rel of config.copy) {
    const ignored = await git(repoRoot, ['check-ignore', '--quiet', '--', rel], 10_000);
    if (!ignored.ok) continue;
    const source = safeProjectSource(repoRoot, rel);
    if (!source) continue;
    const dest = path.resolve(workdir, rel);
    if (!dest.startsWith(path.resolve(workdir) + path.sep) || fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(source.real, dest, { recursive: true, force: false, errorOnExist: false });
  }
  for (const rel of config.share) {
    const ignored = await git(repoRoot, ['check-ignore', '--quiet', '--', rel], 10_000);
    if (!ignored.ok) continue;
    const source = safeProjectSource(repoRoot, rel);
    if (!source || !fs.statSync(source.real).isDirectory()) continue;
    const dest = path.resolve(workdir, rel);
    if (!dest.startsWith(path.resolve(workdir) + path.sep) || fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try { fs.symlinkSync(source.real, dest, process.platform === 'win32' ? 'junction' : 'dir'); } catch { /* ignore */ }
  }
}

async function runProjectSetup(workdir, commands, extraEnv) {
  if (!commands.length) return;
  const gitDirResult = await git(workdir, ['rev-parse', '--absolute-git-dir'], 10_000);
  const marker = gitDirResult.ok && gitDirResult.stdout.trim()
    ? path.join(gitDirResult.stdout.trim(), 'yanzhi-setup-complete')
    : '';
  if (marker && fs.existsSync(marker)) return;
  const env = sanitizedEnv(extraEnv);
  for (const argv of commands) {
    const [command, ...args] = argv;
    const label = argv.join(' ').slice(0, 160);
    const result = await execFileAsync(command, args, {
      cwd: workdir,
      env,
      timeoutMs: 10 * 60_000,
      timeoutKill: true,
    });
    if (!result.ok) {
      const tail = (result.stderr || result.stdout || result.error).trim().slice(-1600);
      throw new Error(`任务工作区 setup 失败：${label}${tail ? `\n${tail}` : ''}`);
    }
  }
  if (marker) fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
}

export async function restoreCliWorktreeCheckpoint({ workdir, root, commitSha }) {
  const cellRoot = safeChild(root, 'workcells');
  const targetDir = path.resolve(String(workdir || ''));
  if (targetDir === cellRoot || !targetDir.startsWith(cellRoot + path.sep)) {
    throw new Error('拒绝恢复任务工作区根目录之外的路径');
  }
  if (!fs.existsSync(targetDir)) throw new Error('任务工作区目录不存在');
  if (!/^[0-9a-f]{40}$/i.test(String(commitSha || ''))) throw new Error('检查点提交无效');
  const safetyCheckpoint = await createSnapshotCheckpoint(targetDir, 'before_restore');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cli-restore-'));
  const patchFile = path.join(tempDir, 'restore.patch');
  try {
    const diff = await git(targetDir, [
      'diff', '--binary', '--full-index', 'HEAD', String(commitSha),
    ], 120_000);
    if (!diff.ok) throw new Error(diff.stderr || diff.stdout || '生成恢复补丁失败');
    fs.writeFileSync(patchFile, diff.stdout, 'utf8');
    const reset = await git(targetDir, ['reset', '--hard', 'HEAD'], 120_000);
    if (!reset.ok) throw new Error(reset.stderr || reset.stdout || '重置工作区失败');
    const clean = await git(targetDir, ['clean', '-fd'], 120_000);
    if (!clean.ok) throw new Error(clean.stderr || clean.stdout || '清理工作区失败');
    if (diff.stdout.trim()) {
      const apply = await git(targetDir, ['apply', '--binary', patchFile], 120_000);
      if (!apply.ok) throw new Error(apply.stderr || apply.stdout || '应用恢复补丁失败');
    }
    return { restored: true, safetyCheckpoint, commitSha: String(commitSha) };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function assertRuntimeWorkdir(workdir, root) {
  const cellRoot = safeChild(root, 'workcells');
  const targetDir = path.resolve(String(workdir || ''));
  if (targetDir === cellRoot || !targetDir.startsWith(cellRoot + path.sep)) {
    throw new Error('拒绝操作任务工作区根目录之外的路径');
  }
  if (!fs.existsSync(targetDir)) throw new Error('任务工作区目录不存在');
  return targetDir;
}

export async function runWorktreeVerifyOnNode({ workdir, root, env }) {
  const targetDir = assertRuntimeWorkdir(workdir, root);
  const commands = readProjectWorktreeConfig(targetDir).verify;
  const results = [];
  for (const argv of commands) {
    const [command, ...args] = argv;
    const result = await execFileAsync(command, args, {
      cwd: targetDir,
      env: sanitizedEnv(env),
      timeoutMs: 15 * 60_000,
    });
    const output = `${result.stdout}\n${result.stderr}\n${result.error}`.trim().slice(-12_000);
    results.push({
      command: argv,
      passed: result.ok,
      exitCode: result.exitCode,
      output,
    });
  }
  return {
    ran: results.length,
    passed: results.filter((item) => item.passed).length,
    failed: results.filter((item) => !item.passed).length,
    results,
  };
}

function waitForPort(port, timeoutMs = 15_000) {
  const started = Date.now();
  return new Promise((resolveReady, rejectReady) => {
    const attempt = () => {
      const socket = connect({ port, host: '127.0.0.1' });
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        socket.destroy();
        if (ok) { resolveReady(); return; }
        if (Date.now() - started >= timeoutMs) {
          rejectReady(new Error(`服务端口 ${port} 在 ${timeoutMs}ms 内未就绪`));
          return;
        }
        setTimeout(attempt, 200);
      };
      socket.setTimeout(500);
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
    };
    attempt();
  });
}

export async function controlWorktreeServiceOnNode({ workdir, root, name, action, port, env }) {
  const targetDir = assertRuntimeWorkdir(workdir, root);
  const key = `${targetDir}:${name}`;
  if (action === 'stop') {
    const entry = runningServices.get(key);
    if (!entry) return { name, status: 'stopped', pid: null };
    try { killChildTree(entry.child); } catch { /* ignore */ }
    runningServices.delete(key);
    return { name, status: 'stopped', pid: entry.child.pid || null };
  }
  const existing = runningServices.get(key);
  if (existing && existing.child.exitCode == null) {
    return { name, status: 'running', pid: existing.child.pid, reused: true };
  }
  const service = readProjectWorktreeConfig(targetDir).services.find((item) => item.name === name);
  if (!service) throw new Error(`未找到服务：${name}`);
  const serviceDir = service.cwd ? safeChild(targetDir, service.cwd) : targetDir;
  if (!fs.existsSync(serviceDir)) throw new Error(`服务目录不存在：${serviceDir}`);
  const child = spawn(service.command[0], service.command.slice(1), {
    cwd: serviceDir,
    env: sanitizedEnv(env),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const entry = { child, output: '' };
  const capture = (buf) => {
    if (entry.output.length < 32_000) entry.output += buf.toString('utf8').slice(0, 32_000 - entry.output.length);
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);
  child.once('exit', () => {
    if (runningServices.get(key) === entry) runningServices.delete(key);
  });
  runningServices.set(key, entry);
  try {
    await waitForPort(Number(port) || 0);
  } catch (error) {
    try { killChildTree(child); } catch { /* ignore */ }
    runningServices.delete(key);
    throw new Error(`${error.message}${entry.output.trim() ? `\n${entry.output.trim().slice(-1200)}` : ''}`);
  }
  return { name, status: 'running', pid: child.pid, reused: false };
}

export async function cleanupCliWorktreeOnNode({ workdir, repoRoot, root, branch, keepBranch }) {
  const targetDir = assertRuntimeWorkdir(workdir, root);
  const remove = await git(String(repoRoot || ''), ['worktree', 'remove', targetDir], 120_000);
  if (!remove.ok) {
    throw new Error(remove.stderr || remove.stdout || '清理远程任务工作区失败');
  }
  if (branch && keepBranch !== true) {
    await git(String(repoRoot || ''), ['branch', '-D', String(branch)], 30_000);
  }
  return { removed: true, keepBranch: keepBranch === true };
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
      if (/^YANZHI_|SECRET|TOKEN_PLAIN/i.test(key)) continue;
      if (/^YZ_/i.test(key) && !/^YZ_WORKSPACE_/i.test(key)) continue;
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
  const revision = baseRevision || 'HEAD';
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cli-diff-'));
  const tempEnv = { ...process.env, GIT_INDEX_FILE: path.join(tempDir, 'index') };
  let diffResult = { ok: false, stdout: '', stderr: '' };
  try {
    await git(workdir, ['read-tree', revision], 30_000, tempEnv);
    await git(workdir, ['add', '-A'], 60_000, tempEnv);
    diffResult = await git(
      workdir,
      ['diff', '--cached', '--no-ext-diff', '--binary', '--full-index', revision],
      60_000,
      tempEnv,
    );
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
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
  const projectConfig = readProjectWorktreeConfig(runInfo.workdir);
  await prepareProjectFiles(runInfo.workdir, runInfo.repoRoot, projectConfig);
  if (payload.runSetup === true) {
    emit('setup.started', { count: projectConfig.setup.length });
    await runProjectSetup(runInfo.workdir, projectConfig.setup, payload.env);
    emit('setup.completed', { count: projectConfig.setup.length });
  }
  const checkpoint = await createSnapshotCheckpoint(
    runInfo.workdir,
    `run_${Number(payload.attempt) || 1}_start`,
  );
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
      if (gitInfo) {
        gitInfo.checkpoint = checkpoint;
        gitInfo.reused = runInfo.reused === true;
      }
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
