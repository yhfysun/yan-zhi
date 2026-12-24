import fs from 'node:fs';
import path from 'node:path';
import { resolveHostedDataRoot } from '../execution-profile.js';

/**
 * Web 成员的数据分析 Python 沙箱。
 *
 * 只允许 Python 解释器进入 bubblewrap：
 * - 网络命名空间隔离，禁止访问外网与内网；
 * - 系统目录只读，Web 数据目录/其他用户工作区完全不挂载；
 * - 只把当前用户的工作区同时挂到 /workspace 和原绝对路径，保证相对/绝对路径都可用；
 * - 临时用户代码只读挂载到 /tmp/yz_user_code.py；
 * - 清空宿主环境变量，只透传 JSON 入参 YZ_PY_ARGS。
 */
export interface HostedPythonSandboxInput {
  command: string;
  args: string[];
  workspaceDir: string;
  env?: Record<string, string>;
  platform?: NodeJS.Platform;
  existsSync?: (p: string) => boolean;
  realpathSync?: (p: string) => string;
  mkdirSync?: (p: string, opts: { recursive: true }) => unknown;
  bwrapCandidates?: string[];
}

export type HostedPythonSandboxResult =
  | {
      ok: true;
      command: string;
      args: string[];
      env: Record<string, string>;
      cwd: string;
    }
  | { ok: false; error: string };

function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function basenameLooksLikePython(file: string): boolean {
  return /^(?:python|python3|python\d+(?:\.\d+)?)(?:\.exe)?$/i.test(path.basename(file));
}

function isSystemPythonPath(file: string): boolean {
  return file === '/usr' || file.startsWith('/usr/')
    || file === '/bin' || file.startsWith('/bin/');
}

export function buildHostedPythonSandboxInvocation(
  input: HostedPythonSandboxInput,
): HostedPythonSandboxResult {
  const platform = input.platform || process.platform;
  const exists = input.existsSync || fs.existsSync;
  const realpath = input.realpathSync || fs.realpathSync;
  const mkdir = input.mkdirSync || ((p: string, opts: { recursive: true }) => fs.mkdirSync(p, opts));
  if (platform !== 'linux') {
    return { ok: false, error: 'Web Python 沙箱当前仅支持 Linux 服务端' };
  }

  const bwrap = (input.bwrapCandidates || ['/usr/bin/bwrap', '/bin/bwrap']).find((candidate) => exists(candidate));
  if (!bwrap) {
    return { ok: false, error: 'Web Python 沙箱缺少 bubblewrap（bwrap），请先在服务器安装 bubblewrap' };
  }
  const prlimit = ['/usr/bin/prlimit', '/bin/prlimit'].find((candidate) => exists(candidate));

  const workspaceRaw = String(input.workspaceDir || '').trim();
  if (!workspaceRaw || !path.isAbsolute(workspaceRaw)) {
    return { ok: false, error: 'Web Python 沙箱缺少当前用户的受管工作区' };
  }
  const hostedRoot = path.resolve(resolveHostedDataRoot(), 'hosted-workspaces');
  const workspaceAbs = path.resolve(workspaceRaw);
  if (!isWithin(hostedRoot, workspaceAbs)) {
    return { ok: false, error: 'Web Python 沙箱拒绝挂载受管工作区之外的目录' };
  }
  try {
    mkdir(workspaceAbs, { recursive: true });
  } catch {
    return { ok: false, error: `无法创建 Web 工作区：${workspaceAbs}` };
  }
  let workspaceReal = workspaceAbs;
  try {
    workspaceReal = realpath(workspaceAbs);
  } catch {
    return { ok: false, error: `Web 工作区不存在或不可访问：${workspaceAbs}` };
  }
  const hostedRootReal = realpath(hostedRoot);
  if (!isWithin(hostedRootReal, workspaceReal)) {
    return { ok: false, error: 'Web 工作区解析后越出受管根目录' };
  }

  const scriptArg = Array.isArray(input.args) && input.args.length === 1 ? input.args[0] : '';
  if (!scriptArg || !/\.py$/i.test(scriptArg) || !exists(scriptArg)) {
    return { ok: false, error: 'Web Python 沙箱只接受单个已落盘的 Python 脚本文件' };
  }
  let scriptReal = '';
  try {
    scriptReal = realpath(scriptArg);
  } catch {
    return { ok: false, error: 'Web Python 沙箱无法读取临时脚本' };
  }

  let commandReal = '';
  let runtimeRootForCommand = '';
  const rawCommand = String(input.command || '').trim();
  const absoluteCommand = path.isAbsolute(rawCommand) ? path.resolve(rawCommand) : '';
  if (absoluteCommand && exists(absoluteCommand)) {
    // venv 的 bin/python 通常是指向系统解释器的符号链接。必须保留 venv 入口路径，
    // 否则 realpath 后会变成系统 Python，丢失 pyvenv.cfg 和 venv site-packages。
    commandReal = absoluteCommand;
    const candidateRoot = path.dirname(path.dirname(absoluteCommand));
    if (!isSystemPythonPath(candidateRoot)) runtimeRootForCommand = candidateRoot;
  } else try {
    commandReal = realpath(rawCommand);
  } catch {
    if (!basenameLooksLikePython(input.command)) {
      return { ok: false, error: `Web Python 沙箱只允许 Python 解释器，收到：${input.command}` };
    }
    const systemCandidate = ['/usr/bin/python3', '/usr/local/bin/python3', '/bin/python3']
      .find((candidate) => exists(candidate));
    if (!systemCandidate) return { ok: false, error: 'Web 服务端未找到可用的 Python 解释器' };
    try {
      commandReal = realpath(systemCandidate);
    } catch {
      return { ok: false, error: 'Web 服务端无法解析 Python 解释器路径' };
    }
  }
  if (!basenameLooksLikePython(commandReal)) {
    return { ok: false, error: `Web Python 沙箱只允许 Python 解释器，收到：${path.basename(commandReal)}` };
  }

  const args: string[] = [
    '--die-with-parent',
    '--new-session',
    '--unshare-net',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--cap-drop', 'ALL',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
  ];
  for (const readonlyRoot of ['/usr', '/bin', '/lib', '/lib64']) {
    if (exists(readonlyRoot)) args.push('--ro-bind', readonlyRoot, readonlyRoot);
  }
  for (const readonlyFile of [
    '/etc/ld.so.cache',
    '/etc/localtime',
    '/etc/passwd',
    '/etc/group',
    '/etc/nsswitch.conf',
  ]) {
    if (exists(readonlyFile)) args.push('--ro-bind', readonlyFile, readonlyFile);
  }

  if (!isSystemPythonPath(commandReal)) {
    const runtimeRoot = runtimeRootForCommand || path.dirname(path.dirname(commandReal));
    args.push('--ro-bind', runtimeRoot, runtimeRoot);
  }

  args.push(
    '--bind', workspaceReal, '/workspace',
    '--bind', workspaceReal, workspaceReal,
    '--chdir', '/workspace',
    '--ro-bind', scriptReal, '/tmp/yz_user_code.py',
    '--clearenv',
    '--setenv', 'PATH', '/usr/bin:/bin',
    '--setenv', 'HOME', '/workspace',
    '--setenv', 'TMPDIR', '/tmp',
    '--setenv', 'LANG', 'C.UTF-8',
    '--setenv', 'PYTHONIOENCODING', 'utf-8',
    '--setenv', 'PYTHONUTF8', '1',
  );
  const pyArgs = String(input.env?.YZ_PY_ARGS || '');
  if (pyArgs) args.push('--setenv', 'YZ_PY_ARGS', pyArgs);
  args.push(commandReal, '/tmp/yz_user_code.py');

  const bwrapArgs = [
    ...(prlimit
      ? [
          '--as=2147483648',
          '--fsize=268435456',
          '--nofile=256',
          '--',
        ]
      : []),
    bwrap,
    ...args,
  ];

  return {
    ok: true,
    command: prlimit || bwrap,
    args: bwrapArgs,
    cwd: workspaceReal,
    env: {
      PATH: '/usr/bin:/bin',
      HOME: '/workspace',
      TMPDIR: '/tmp',
      LANG: 'C.UTF-8',
    },
  };
}
