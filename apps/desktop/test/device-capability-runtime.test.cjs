const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createRuntime,
  normalizeWorkspaceRoots,
  sanitizeEnv,
  safeBaseEnv,
  quoteCmdArg,
} = require('../device-capability-runtime.cjs');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('workspace roots ignore relative and missing directories', () => {
  const root = tempDir('yz-root-');
  try {
    const roots = normalizeWorkspaceRoots([root, '.', path.join(root, 'missing'), root]);
    assert.deepEqual(roots, [fs.realpathSync.native(root)]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('filesystem bridge stays inside authorized roots and supports file operations', async () => {
  const parent = tempDir('yz-bridge-');
  const root = path.join(parent, 'workspace');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET');
  const runtime = createRuntime([root]);
  try {
    await runtime.execute('filesystem', 'writeFileBase64', {
      path: path.join(root, 'a.txt'),
      base64: Buffer.from('hello-runtime').toString('base64'),
    }, { workspaceDir: root });
    const got = await runtime.execute('filesystem', 'readFileBase64', {
      path: path.join(root, 'a.txt'),
    }, { workspaceDir: root });
    assert.equal(Buffer.from(got, 'base64').toString('utf8'), 'hello-runtime');

    const range = await runtime.execute('filesystem', 'readFileRangeBase64', {
      path: path.join(root, 'a.txt'),
      start: 6,
      end: 12,
    }, { workspaceDir: root });
    assert.equal(Buffer.from(range.base64, 'base64').toString('utf8'), 'runtime');

    await runtime.execute('filesystem', 'copy', {
      from: path.join(root, 'a.txt'),
      to: path.join(root, 'b.txt'),
    }, { workspaceDir: root });
    await runtime.execute('filesystem', 'rename', {
      from: path.join(root, 'b.txt'),
      to: path.join(root, 'c.txt'),
    }, { workspaceDir: root });
    assert.equal(fs.readFileSync(path.join(root, 'c.txt'), 'utf8'), 'hello-runtime');

    await assert.rejects(
      runtime.execute('filesystem', 'readFileBase64', {
        path: path.join(outside, 'secret.txt'),
      }, { workspaceDir: root }),
      /不在本机壳授权的工作区内/,
    );
    await assert.rejects(
      runtime.execute('filesystem', 'readFileBase64', {
        path: path.join(root, '..', 'outside', 'secret.txt'),
      }, { workspaceDir: root }),
      /不在本机壳授权的工作区内/,
    );
    await assert.rejects(
      runtime.execute('shell', 'exec', {
        command: process.execPath,
        args: ['-e', 'console.log(1)'],
        cwd: outside,
      }, { workspaceDir: root }),
      /不在本机壳授权的工作区内/,
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('symlink cannot escape the authorized workspace', async (t) => {
  const parent = tempDir('yz-link-');
  const root = path.join(parent, 'workspace');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET');
  try {
    fs.symlinkSync(outside, path.join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    t.skip('当前环境不允许创建符号链接');
    fs.rmSync(parent, { recursive: true, force: true });
    return;
  }
  const runtime = createRuntime([root]);
  try {
    await assert.rejects(
      runtime.execute('filesystem', 'readFileBase64', {
        path: path.join(root, 'escape', 'secret.txt'),
      }, { workspaceDir: root }),
      /不在本机壳授权的工作区内/,
    );
    const entries = await runtime.execute('filesystem', 'listDirEntries', {
      path: root,
    }, { workspaceDir: root });
    const link = entries.find((entry) => entry.name === 'escape');
    assert.equal(link?.isSymlink, true);
    assert.equal(link?.isDir, false);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('shell processes receive only safe environment variables', async () => {
  const root = tempDir('yz-env-');
  const previousSecret = process.env.YZ_RUNTIME_TEST_SECRET;
  process.env.YZ_RUNTIME_TEST_SECRET = 'must-not-leak';
  const runtime = createRuntime([root]);
  try {
    const result = await runtime.execute('shell', 'exec', {
      command: process.execPath,
      args: ['-e', 'process.stdout.write(JSON.stringify(process.env))'],
      env: {
        YZ_PY_ARGS: 'safe',
        YZ_RUNTIME_TEST_SECRET: 'must-not-leak',
        OPENAI_API_KEY: 'must-not-leak',
      },
    }, { workspaceDir: root });
    const text = Buffer.from(result.stdoutB64, 'base64').toString('utf8');
    const parsed = JSON.parse(text);
    assert.equal(parsed.YZ_PY_ARGS, 'safe');
    assert.equal(parsed.YZ_RUNTIME_TEST_SECRET, undefined);
    assert.equal(parsed.OPENAI_API_KEY, undefined);
    assert.ok(parsed.PATH || parsed.Path);
  } finally {
    if (previousSecret === undefined) delete process.env.YZ_RUNTIME_TEST_SECRET;
    else process.env.YZ_RUNTIME_TEST_SECRET = previousSecret;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sanitizeEnv and safeBaseEnv never pass through arbitrary host secrets', () => {
  const sanitized = sanitizeEnv({
    PATH: '/usr/bin',
    LANG: 'C.UTF-8',
    OPENAI_API_KEY: 'secret',
    YZ_PY_ARGS: 'args',
  });
  assert.deepEqual(sanitized, { LANG: 'C.UTF-8', YZ_PY_ARGS: 'args' });
  const base = safeBaseEnv();
  assert.equal(base.OPENAI_API_KEY, undefined);
  assert.equal(base.YZ_RUNTIME_TEST_SECRET, undefined);
});

test('shell arguments with cmd metacharacters are quoted instead of injected', async () => {
  const root = tempDir('yz-shell-quote-');
  const runtime = createRuntime([root]);
  try {
    const marker = path.join(root, 'injected.txt');
    const payload = `safe & echo pwn > "${marker}"`;
    const result = await runtime.execute('shell', 'exec', {
      command: process.execPath,
      args: ['-e', 'process.stdout.write(process.argv[1])', payload],
    }, { workspaceDir: root });
    assert.equal(result.exitCode, 0);
    assert.equal(Buffer.from(result.stdoutB64, 'base64').toString('utf8'), payload);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('quoteCmdArg wraps spaces and escapes embedded quotes', () => {
  assert.equal(quoteCmdArg('plain'), 'plain');
  assert.equal(quoteCmdArg('a b'), '"a b"');
  assert.match(quoteCmdArg('a"b'), /^".*\\".*"$/);
});
