import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { buildHostedPythonSandboxInvocation } from '../src/services/hosted-python-sandbox.js';

const OLD_DATA_DIR = process.env.DATA_DIR;
const DATA_DIR = path.resolve('/tmp/yz-hosted-data');
const WORKSPACE = path.join(DATA_DIR, 'hosted-workspaces', 'member-a', 'conv-1');
const SCRIPT = '/tmp/yz_py_123.py';
const PYTHON = '/opt/yan-zhi-server/current/runtime/python/bin/python3.12';

beforeEach(() => {
  process.env.DATA_DIR = DATA_DIR;
});

afterEach(() => {
  if (OLD_DATA_DIR === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = OLD_DATA_DIR;
});

function existing(paths: string[]) {
  const present = new Set(paths);
  return (p: string) => present.has(p);
}

function build(overrides: Partial<Parameters<typeof buildHostedPythonSandboxInvocation>[0]> = {}) {
  const present = [
    '/usr/bin/bwrap',
    '/usr',
    '/bin',
    '/lib',
    '/lib64',
    '/etc/ld.so.cache',
    '/etc/localtime',
    PYTHON,
    SCRIPT,
    WORKSPACE,
    DATA_DIR,
    path.join(DATA_DIR, 'hosted-workspaces'),
    path.dirname(path.dirname(PYTHON)),
  ];
  return buildHostedPythonSandboxInvocation({
    command: PYTHON,
    args: [SCRIPT],
    workspaceDir: WORKSPACE,
    env: { YZ_PY_ARGS: 'c2VjcmV0', DATABASE_PASSWORD: 'must-not-leak' },
    platform: 'linux',
    existsSync: existing(present),
    realpathSync: (p) => p,
    mkdirSync: () => undefined,
    ...overrides,
  });
}

describe('Web Python 数据沙箱', () => {
  it('用 bwrap 无网络执行，仅挂载当前用户工作区和 Python 运行时', () => {
    const r = build();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.command).toBe('/usr/bin/bwrap');
    expect(r.args).toEqual(expect.arrayContaining([
      '--unshare-net',
      '--clearenv',
      '--bind', WORKSPACE, '/workspace',
      '--bind', WORKSPACE, WORKSPACE,
      '--ro-bind', path.dirname(path.dirname(PYTHON)), path.dirname(path.dirname(PYTHON)),
      '--ro-bind', SCRIPT, '/tmp/yz_user_code.py',
      '--setenv', 'YZ_PY_ARGS', 'c2VjcmV0',
    ]));
    expect(r.args).not.toContain('/');
    expect(r.args).not.toContain(DATA_DIR);
    expect(r.args.join(' ')).not.toContain('must-not-leak');
    expect(r.env).toEqual({
      PATH: '/usr/bin:/bin',
      HOME: '/workspace',
      TMPDIR: '/tmp',
      LANG: 'C.UTF-8',
    });
  });

  it('拒绝把其他目录挂进沙箱', () => {
    const r = build({ workspaceDir: '/opt/yan-zhi-server/shared/data' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('受管工作区之外');
  });

  it('只允许 Python 解释器和单个脚本文件', () => {
    const shell = build({ command: '/bin/sh', args: [SCRIPT] });
    expect(shell.ok).toBe(false);
    if (!shell.ok) expect(shell.error).toContain('只允许 Python');
    const manyArgs = build({ args: [SCRIPT, '--help'] });
    expect(manyArgs.ok).toBe(false);
  });

  it('venv Python 保留原始入口并挂载整个 venv，不能 realpath 退回系统 Python', () => {
    const venvRoot = path.join(DATA_DIR, 'python-venv');
    const venvPython = path.join(venvRoot, 'bin', 'python');
    const r = buildHostedPythonSandboxInvocation({
      command: venvPython,
      args: [SCRIPT],
      workspaceDir: WORKSPACE,
      platform: 'linux',
      existsSync: (p) => (
        p === venvPython
        || p === venvRoot
        || p === '/usr/bin/bwrap'
        || p === '/usr'
        || p === '/bin'
        || p === '/lib'
        || p === '/lib64'
        || p === SCRIPT
        || p === WORKSPACE
        || p === DATA_DIR
        || p === path.join(DATA_DIR, 'hosted-workspaces')
      ),
      realpathSync: (p) => p === venvPython ? '/usr/bin/python3.10' : p,
      mkdirSync: () => undefined,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.args).toEqual(expect.arrayContaining(['--ro-bind', venvRoot, venvRoot]));
    expect(r.args.at(-2)).toBe(venvPython);
  });
});
