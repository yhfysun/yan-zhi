/**
 * 轻量壳设备执行能力运行时。
 *
 * 远程后端只能在这个进程声明的 workspaceRoots 内读写文件/启动项目进程。
 * 能力由壳主进程按用户选择的工作区显式授予；远程请求不能自行扩大根目录。
 */
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MAX_CAPTURE_BYTES = 512 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const SAFE_BASE_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'USERNAME',
  'USERDOMAIN',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'TZ',
];
const SAFE_INHERITED_ENV = new Set([
  'YZ_PY_ARGS',
  'PYTHONIOENCODING',
  'PYTHONUTF8',
  'PYTHONUNBUFFERED',
  'LANG',
  'LC_ALL',
  'TZ',
  'TERM',
  'NO_COLOR',
  'FORCE_COLOR',
]);

function canonicalPath(p) {
  const abs = path.resolve(String(p || ''));
  let probe = abs;
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  try {
    const real = fs.existsSync(probe) ? fs.realpathSync.native(probe) : probe;
    return tail.length ? path.join(real, ...tail) : real;
  } catch {
    return abs;
  }
}

function isWithin(child, root) {
  const rel = path.relative(root, child);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizeWorkspaceRoots(raw) {
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const value = String(item || '').trim();
    if (!value || !path.isAbsolute(value)) continue;
    let real;
    try {
      if (!fs.statSync(value).isDirectory()) continue;
      real = fs.realpathSync.native(value);
    } catch {
      continue;
    }
    const key = process.platform === 'win32' ? real.toLowerCase() : real;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(real);
    if (out.length >= 32) break;
  }
  return out;
}

function sanitizeEnv(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string') continue;
    if (!SAFE_INHERITED_ENV.has(key)) continue;
    if (key === 'PYTHONPYCACHEPREFIX' || key === 'PYTHONPATH') continue;
    out[key] = value;
  }
  return out;
}

function safeBaseEnv() {
  const out = {};
  for (const key of SAFE_BASE_ENV_KEYS) {
    const value = process.env[key];
    if (typeof value === 'string' && value.length <= 32_768) out[key] = value;
  }
  // Windows 的环境变量名不区分大小写，但 spawn 仍会把不同拼写原样带入。
  // 统一补齐常用大小写，防止子进程找不到系统命令。
  if (process.platform === 'win32') {
    for (const key of ['SystemRoot', 'ComSpec', 'Path', 'PATHEXT']) {
      const lower = key.toLowerCase();
      const found = Object.keys(process.env).find((name) => name.toLowerCase() === lower);
      if (found && !(key in out)) out[key] = String(process.env[found] || '');
    }
  }
  return out;
}

/** Windows cmd.exe quoting: spaces/metacharacters are wrapped, quotes/backslashes escaped. */
function quoteCmdArg(value) {
  const s = String(value ?? '');
  if (!s) return '""';
  if (!/[\s"&|<>^(),;=]/.test(s)) return s;
  const escaped = s
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      return;
    } catch { /* fall through */ }
  }
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 500).unref?.();
}

function toB64(value) {
  return Buffer.isBuffer(value) ? value.toString('base64') : Buffer.from(String(value || ''), 'utf8').toString('base64');
}

function createRuntime(initialRoots = []) {
  let roots = normalizeWorkspaceRoots(initialRoots);

  function setWorkspaceRoots(next) {
    roots = normalizeWorkspaceRoots(next);
    return roots.slice();
  }

  function getWorkspaceRoots() {
    return roots.slice();
  }

  function resolveAllowed(rawPath, context, opts = {}) {
    if (!roots.length) throw new Error('尚未在本机壳授权任何工作区目录');
    const raw = String(rawPath || '').trim();
    const baseRaw = String(context?.workspaceDir || '').trim();
    const base = baseRaw && path.isAbsolute(baseRaw) ? canonicalPath(baseRaw) : roots[0];
    const abs = raw ? (path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw)) : base;
    const real = canonicalPath(abs);
    if (!roots.some((root) => isWithin(real, root))) {
      throw new Error(`路径不在本机壳授权的工作区内: ${rawPath || real}`);
    }
    if (opts.rejectRoot && roots.some((root) => real === root)) {
      throw new Error('拒绝直接操作工作区根目录');
    }
    return real;
  }

  function defaultCwd(context) {
    const requested = String(context?.workspaceDir || '').trim();
    if (requested) {
      try { return resolveAllowed(requested, context); } catch { /* fall back to first root */ }
    }
    if (!roots.length) throw new Error('尚未在本机壳授权任何工作区目录');
    return roots[0];
  }

  async function runProcess(command, args, options = {}) {
    const cmd = String(command || '').trim();
    if (!cmd) throw new Error('command 不能为空');
    const argv = Array.isArray(args) ? args.map(String) : [];
    const cwd = options.cwd ? resolveAllowed(options.cwd, options.context) : defaultCwd(options.context);
    const timeout = Math.max(1000, Math.min(Number(options.timeout) || 30000, 10 * 60_000));
    const useShell = process.platform === 'win32';
    // Node 的 shell:true 会直接拼接 args，不转义带空格/元字符的参数。先自行按
    // cmd.exe/CRT 规则引用，再以单条命令行交给 shell，既避免参数注入也消除 DEP0190。
    const spawnCommand = useShell
      ? [quoteCmdArg(cmd), ...argv.map(quoteCmdArg)].join(' ')
      : cmd;
    const spawnArgs = useShell ? [] : argv;
    return await new Promise((resolve, reject) => {
      const child = spawn(spawnCommand, spawnArgs, {
        cwd,
        env: {
          ...safeBaseEnv(),
          ...sanitizeEnv(options.env),
          ...(options.python ? { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } : {}),
        },
        shell: useShell,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const outChunks = [];
      const errChunks = [];
      let outBytes = 0;
      let errBytes = 0;
      let outTruncated = false;
      let errTruncated = false;
      let settled = false;
      const finish = (exitCode, stderrOverride) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          stdoutB64: toB64(Buffer.concat(outChunks)),
          stderrB64: toB64(stderrOverride != null ? stderrOverride : Buffer.concat(errChunks)),
          exitCode,
          stdoutTruncated: outTruncated,
          stderrTruncated: errTruncated,
        });
      };
      const timer = setTimeout(() => {
        killTree(child);
        finish(124, Buffer.from('命令在本机壳执行超时', 'utf8'));
      }, timeout);
      child.stdout.on('data', (chunk) => {
        if (outBytes >= MAX_CAPTURE_BYTES) return;
        outChunks.push(chunk);
        outBytes += chunk.length;
        if (outBytes >= MAX_CAPTURE_BYTES) outTruncated = true;
      });
      child.stderr.on('data', (chunk) => {
        if (errBytes >= MAX_CAPTURE_BYTES) return;
        errChunks.push(chunk);
        errBytes += chunk.length;
        if (errBytes >= MAX_CAPTURE_BYTES) errTruncated = true;
      });
      child.on('error', (err) => finish(1, Buffer.from(err.message || String(err), 'utf8')));
      child.on('close', (code) => finish(code == null ? 1 : code));
    });
  }

  async function runPython(args, context) {
    const code = String(args?.code || '');
    if (!code) throw new Error('Python 代码不能为空');
    const timeout = Math.max(1000, Math.min(Number(args?.timeout) || 30000, 300000));
    const cwd = args?.cwd ? resolveAllowed(args.cwd, context) : defaultCwd(context);
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'yz-device-py-'));
    const script = path.join(tempDir, 'run.py');
    await fsp.writeFile(script, code, 'utf8');
    const candidates = process.platform === 'win32'
      ? [['python', []], ['python3', []], ['py', ['-3']]]
      : [['python3', []], ['python', []]];
    let last = null;
    try {
      for (const [cmd, prefix] of candidates) {
        try {
          const result = await runProcess(cmd, [...prefix, script], {
            cwd,
            context,
            timeout,
            env: args?.env,
            python: true,
          });
          if (result.exitCode === 0 || !/ENOENT|not recognized|找不到/i.test(Buffer.from(result.stderrB64 || '', 'base64').toString('utf8'))) {
            return result;
          }
          last = result;
        } catch (err) {
          last = { error: err };
        }
      }
      throw new Error(`本机壳未找到可用 Python${last?.error ? `：${last.error.message || last.error}` : ''}`);
    } finally {
      try { await fsp.rm(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  async function executeFilesystem(method, args, context) {
    switch (method) {
      case 'readFileBase64': {
        const p = resolveAllowed(args?.path, context);
        const st = await fsp.stat(p);
        if (!st.isFile()) throw new Error('目标不是文件');
        if (st.size > MAX_FILE_BYTES) throw new Error(`文件超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限`);
        return (await fsp.readFile(p)).toString('base64');
      }
      case 'readFileRangeBase64': {
        const p = resolveAllowed(args?.path, context);
        const st = await fsp.stat(p);
        if (!st.isFile()) throw new Error('目标不是文件');
        const start = Math.max(0, Math.floor(Number(args?.start) || 0));
        const requestedEnd = args?.end == null ? st.size - 1 : Math.floor(Number(args.end));
        const end = Math.min(st.size - 1, Math.max(start, requestedEnd));
        if (start > end || start >= st.size) {
          return { base64: '', size: st.size, mtimeMs: st.mtimeMs };
        }
        if (end - start + 1 > MAX_FILE_BYTES) throw new Error('单次读取范围超过上限');
        const handle = await fsp.open(p, 'r');
        try {
          const length = end - start + 1;
          const buf = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buf, 0, length, start);
          return { base64: buf.subarray(0, bytesRead).toString('base64'), size: st.size, mtimeMs: st.mtimeMs };
        } finally {
          await handle.close();
        }
      }
      case 'writeFileBase64': {
        const p = resolveAllowed(args?.path, context);
        const encoded = String(args?.base64 || '');
        if (encoded.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 16) {
          throw new Error(`写入内容超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限`);
        }
        const raw = Buffer.from(encoded, 'base64');
        if (raw.length > MAX_FILE_BYTES) throw new Error(`写入内容超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限`);
        await fsp.mkdir(path.dirname(p), { recursive: true });
        await fsp.writeFile(p, raw);
        return { ok: true };
      }
      case 'exists': {
        try {
          const p = resolveAllowed(args?.path, context);
          await fsp.stat(p);
          return true;
        } catch {
          return false;
        }
      }
      case 'stat': {
        const p = resolveAllowed(args?.path, context);
        const st = await fsp.stat(p);
        return { size: st.size, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
      }
      case 'mkdir': {
        const p = resolveAllowed(args?.path, context);
        await fsp.mkdir(p, { recursive: true });
        return { ok: true };
      }
      case 'remove': {
        const p = resolveAllowed(args?.path, context, { rejectRoot: true });
        await fsp.rm(p, { recursive: true, force: true });
        return { ok: true };
      }
      case 'rename': {
        const from = resolveAllowed(args?.from, context, { rejectRoot: true });
        const to = resolveAllowed(args?.to, context, { rejectRoot: true });
        if (from === to) return { ok: true, path: to };
        if (await fsp.stat(to).then(() => true).catch(() => false)) throw new Error('目标已存在');
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.rename(from, to);
        return { ok: true, path: to };
      }
      case 'copy': {
        const from = resolveAllowed(args?.from, context, { rejectRoot: true });
        const to = resolveAllowed(args?.to, context, { rejectRoot: true });
        if (from === to) throw new Error('源与目标相同');
        await fsp.access(from);
        if (await fsp.stat(to).then(() => true).catch(() => false)) throw new Error('目标已存在');
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false });
        return { ok: true, path: to };
      }
      case 'readDir': {
        const p = resolveAllowed(args?.path, context);
        return await fsp.readdir(p);
      }
      case 'listDirEntries': {
        const p = resolveAllowed(args?.path, context);
        const entries = await fsp.readdir(p, { withFileTypes: true });
        return await Promise.all(entries.map(async (entry) => {
          const full = path.join(p, entry.name);
          const isSymlink = entry.isSymbolicLink();
          const isDir = entry.isDirectory();
          let size = 0;
          if (!isDir) {
            try { size = (await fsp.lstat(full)).size; } catch { /* 无权限或断链 */ }
          }
          return { name: entry.name, path: full, isDir, isSymlink, size };
        }));
      }
      case 'reveal': {
        const target = resolveAllowed(args?.path, context);
        const command = process.platform === 'win32'
          ? 'explorer.exe'
          : process.platform === 'darwin' ? 'open' : 'xdg-open';
        const argv = process.platform === 'win32'
          ? ['/select,', target]
          : process.platform === 'darwin' ? ['-R', target] : [path.dirname(target)];
        const child = spawn(command, argv, {
          cwd: path.dirname(target),
          env: safeBaseEnv(),
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        });
        child.unref();
        return { ok: true };
      }
      default:
        throw new Error(`不支持的本机文件能力: ${method}`);
    }
  }

  async function executeShell(method, args, context) {
    if (method === 'exec') {
      return await runProcess(args?.command, args?.args || [], {
        cwd: args?.cwd,
        timeout: args?.timeout,
        env: args?.env,
        context,
      });
    }
    if (method === 'python') return await runPython(args || {}, context);
    throw new Error(`不支持的本机命令能力: ${method}`);
  }

  async function executeGit(method, args, context) {
    if (method !== 'run') throw new Error(`不支持的本机 Git 能力: ${method}`);
    const cwd = resolveAllowed(args?.cwd || args?.repo, context);
    return await runProcess('git', Array.isArray(args?.args) ? args.args : [], {
      cwd,
      timeout: args?.timeout,
      context,
    });
  }

  async function execute(capability, method, args = {}, context = {}) {
    switch (capability) {
      case 'filesystem': return await executeFilesystem(method, args, context);
      case 'shell': return await executeShell(method, args, context);
      case 'git': return await executeGit(method, args, context);
      default: throw new Error(`不支持的本机能力: ${capability}`);
    }
  }

  return {
    setWorkspaceRoots,
    getWorkspaceRoots,
    execute,
  };
}

module.exports = {
  createRuntime,
  normalizeWorkspaceRoots,
  sanitizeEnv,
  safeBaseEnv,
  isWithin,
  quoteCmdArg,
};
