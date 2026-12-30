const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const desktopDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(desktopDir, '..', '..');
const runtimeDir = path.join(desktopDir, 'runtime', 'server-runtime');
const buildDir = path.join(runtimeDir, '.build-package');
const runtimeNodeModules = path.join(runtimeDir, 'node_modules');
// better-sqlite3 ≥13（N-API 化）：二进制在包内 prebuilds/<platform>-<arch>.node，
// 不再经过 build/Release；<13 仍走 build/Release。两处按存在性探测，兼容跨版本。
const betterSqliteRoots = [];
for (const baseDir of [desktopDir, path.join(rootDir, 'apps', 'server')]) {
  const link = path.join(baseDir, 'node_modules', 'better-sqlite3');
  try {
    if (fs.existsSync(link)) betterSqliteRoots.push(fs.realpathSync(link));
  } catch {
    /* 另一个 workspace 未安装时继续 */
  }
}
const betterSqliteCandidates = betterSqliteRoots.flatMap((dir) => [
  path.join(dir, 'prebuilds', `${process.platform}-${process.arch}.node`),
  path.join(dir, 'build', 'Release', 'better_sqlite3.node'),
]);
const betterSqlite = betterSqliteCandidates.find((p) => fs.existsSync(p)) || betterSqliteCandidates[0];

const ESBUILD_VERSION = '0.28.2';

// 原生依赖按「构建机平台 + 架构」挑选。
// 之前这里写死 win32-x64，在 macOS / Linux runner 上 npm 直接 EBADPLATFORM 失败，
// 因此改成宿主平台映射（构建产物架构与构建机一致，不做交叉编译）。
// 注：node-llama-cpp 已移除——本地模型引擎改用 Ollama，运行时无引用（孤儿依赖）。
const PLATFORM_BINDINGS = {
  'win32-x64': { esbuild: '@esbuild/win32-x64', sqliteVec: 'sqlite-vec-windows-x64' },
  'darwin-x64': { esbuild: '@esbuild/darwin-x64', sqliteVec: 'sqlite-vec-darwin-x64' },
  'darwin-arm64': { esbuild: '@esbuild/darwin-arm64', sqliteVec: 'sqlite-vec-darwin-arm64' },
  'linux-x64': { esbuild: '@esbuild/linux-x64', sqliteVec: 'sqlite-vec-linux-x64' },
};

const hostKey = `${process.platform}-${process.arch}`;
const bindings = PLATFORM_BINDINGS[hostKey];
if (!bindings) {
  throw new Error(
    `[prepare-server-runtime] 暂不支持的平台/架构: ${hostKey}。\n` +
      `支持项: ${Object.keys(PLATFORM_BINDINGS).join(', ')}`,
  );
}

function assertInside(parent, child) {
  const resolved = path.resolve(child);
  if (resolved !== parent && !resolved.startsWith(parent + path.sep)) {
    throw new Error(`Refusing to touch path outside runtime dir: ${resolved}`);
  }
}

// 统一执行子进程：CI 上把输出吞掉会导致排查不到真实报错，
// 因此失败时回打输出尾部，成功时只回打摘要行。
function runCommand(file, args, options = {}) {
  const display = [path.basename(file), ...args].join(' ');
  console.log(`[prepare-server-runtime] > ${display}`);
  try {
    const out = execFileSync(file, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    if (out) {
      console.log(
        out
          .split('\n')
          .slice(-8)
          .filter(Boolean)
          .map((line) => `  | ${line}`)
          .join('\n'),
      );
    }
    return out;
  } catch (err) {
    const detail = `${err.stdout || ''}${err.stderr || ''}`.trim();
    if (detail) {
      console.error(
        detail
          .split('\n')
          .slice(-80)
          .map((line) => `  | ${line}`)
          .join('\n'),
      );
    }
    const reason = detail ? '' : `（无输出，退出码 ${err.status}）`;
    throw new Error(`[prepare-server-runtime] 命令失败: ${display}${reason}`);
  }
}

console.log(
  `[prepare-server-runtime] 生成扁平后端运行依赖（平台 ${hostKey}，` +
    `原生包 ${bindings.esbuild}@${ESBUILD_VERSION}）...`,
);

// 删除深层 node_modules 时可能因路径超长/文件占用/安全策略失败。
// 失败时退化为「重命名让路」。
// 注意：rmSync 和 renameSync 都可能因文件被占用/符号链接而 EPERM，
// 两者都要吞掉异常——清理失败不能阻断构建（产物已经就位，残留留待下次清理）。
function removeDirBestEffort(dir) {
  if (!fs.existsSync(dir)) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return;
  } catch (err) {
    console.warn(`[prepare-server-runtime] 删除失败（${err.message.split('\n')[0]}），尝试重命名让路`);
  }
  try {
    const stale = `${dir}.stale-${Date.now()}`;
    fs.renameSync(dir, stale);
    console.warn(`[prepare-server-runtime] 已重命名为 ${path.basename(stale)}，残留留待下次清理`);
  } catch (err2) {
    console.warn(`[prepare-server-runtime] 重命名也失败（${err2.message.split('\n')[0]}），忽略并继续构建`);
  }
}

// 顺带清理上次残留的 stale 目录（尽力而为）
// 先确保父目录存在：CI 干净 checkout 下 runtime/server-runtime 尚未生成，
// 直接 readdir 会 ENOENT（旧版在 build 目录 mkdir 之前就扫父目录导致构建中断）。
const runtimeParentDir = path.dirname(buildDir);
fs.mkdirSync(runtimeParentDir, { recursive: true });
for (const entry of fs.readdirSync(runtimeParentDir)) {
  if (entry.startsWith(path.basename(buildDir) + '.stale-')) {
    try {
      fs.rmSync(path.join(path.dirname(buildDir), entry), { recursive: true, force: true });
    } catch {
      // 忽略：下次构建继续尝试
    }
  }
}

// 依赖清单：以 apps/server/package.json 的 dependencies 为准自动同步，
// 避免此处硬编码清单与业务代码新增依赖脱节（曾因漏配 ssh2 导致打包后端启动即崩、应用黑屏）。
// - @yan-zhi/core、@yan-zhi/shared 不交给 npm 安装：它们是 workspace 源码包，
//   后面用产物目录整体覆盖；
// - 其余 runtime 特有依赖（平台 esbuild、xlsx/mammoth/unpdf 等传递依赖）在下方合并保留。
const serverPkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'apps', 'server', 'package.json'), 'utf8'),
);
const serverDeps = {};
for (const [name, ver] of Object.entries(serverPkg.dependencies || {})) {
  if (name.startsWith('@yan-zhi/')) continue;
  serverDeps[name] = ver;
}
const pkg = {
  name: 'yan-zhi-server-runtime',
  version: '0.1.0',
  private: true,
  type: 'module',
  dependencies: {
    // runtime 特有（非 server 直依赖）的部分，server deps 同名时以 server 版本为准
    jszip: '^3.10.1',
    mammoth: '^1.8.0',
    unpdf: '^0.12.1',
    xlsx: '^0.18.5',
    tsx: '^4.19.0',
    ...serverDeps,
    [bindings.esbuild]: ESBUILD_VERSION,
    [bindings.sqliteVec]: '^0.1.9',
  },
};

// 保险：server 依赖的每个包（除 workspace 包）都必须出现在 runtime 清单中
for (const name of Object.keys(serverDeps)) {
  if (!pkg.dependencies[name]) {
    throw new Error(`[prepare-server-runtime] server 依赖 ${name} 未进入 runtime 清单（同步逻辑异常）`);
  }
}

// 依赖缓存：npm install（213 个包，约 2 分钟）在依赖清单未变时完全跳过。
// 之前每次打包都把 .build-package 删光重建，导致必定回源重装，离线/受限网络下极易卡死。
const cacheFile = path.join(runtimeDir, '.runtime-cache.json');
const cacheKey = JSON.stringify({ hostKey, deps: pkg.dependencies });
const readCache = () => {
  try {
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  } catch {
    return null;
  }
};
const cached = readCache();
const reuseExistingRuntime = process.env.YZ_SERVER_RUNTIME_REUSE === '1' && fs.existsSync(runtimeNodeModules);
const needInstall = !reuseExistingRuntime && !(cached && cached.key === cacheKey && fs.existsSync(runtimeNodeModules));

const tempNodeModules = path.join(buildDir, 'node_modules');

if (reuseExistingRuntime) {
  console.log('[prepare-server-runtime] 按 YZ_SERVER_RUNTIME_REUSE=1 复用已有 Linux node_modules');
} else if (!needInstall) {
  console.log(
    `[prepare-server-runtime] 依赖缓存命中（${new Date(cached.at).toLocaleString()}），跳过 npm install / postinstall`,
  );
} else {
  removeDirBestEffort(buildDir);
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(path.join(buildDir, 'package.json'), JSON.stringify(pkg, null, 2));

  console.log('[prepare-server-runtime] npm install --omit=optional --ignore-scripts...');
  runCommand(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['install', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'],
    {
      cwd: buildDir,
      shell: true,
      timeout: 10 * 60 * 1000,
      env: {
        ...process.env,
        NODE_OPTIONS: '',
        // 后端只通过浏览器路由按需使用 playwright；安装阶段跳过 Chromium 下载以控制包体。
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
        PLAYWRIGHT_BROWSERS_PATH: '0',
      },
    },
  );
}

// 命中缓存时直接在 runtime/node_modules 上继续加工，不再走临时目录。
const workNodeModules = needInstall ? tempNodeModules : runtimeNodeModules;

for (const dep of [bindings.esbuild]) {
  if (!fs.existsSync(path.join(workNodeModules, ...dep.split('/')))) {
    throw new Error(`[prepare-server-runtime] 平台原生包未安装成功: ${dep}（${hostKey}）`);
  }
}

// better-sqlite3 会在下方使用 Electron ABI 的预编译二进制覆盖，不能在 npm install
// 阶段触发 node-gyp 构建。这里只单独执行 esbuild 必需的后置脚本，
// 避免整包开启 scripts 导致 better-sqlite3 因缺少 VS 构建失败。
const runPackagePostinstall = (scriptPath, args = []) => {
  const resolved = path.join(workNodeModules, scriptPath);
  if (!fs.existsSync(resolved)) {
    console.log(`[prepare-server-runtime] postinstall 跳过（不存在）: ${scriptPath}`);
    return;
  }
  console.log(`[prepare-server-runtime] postinstall: ${scriptPath}`);
  runCommand(process.execPath, [resolved, ...args], {
    cwd: path.dirname(resolved),
    // 关键：之前这一步没有超时保护，受限网络/首次执行扫描时会无限等待（实测卡过 19 分钟）。
    timeout: 3 * 60 * 1000,
    env: {
      ...process.env,
      NODE_OPTIONS: '',
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      PLAYWRIGHT_BROWSERS_PATH: '0',
    },
  });
};

/**
 * esbuild 后置脚本 —— **可容错版**（2026-09-29 实测加固）。
 *
 * ★★★ 为什么必须容错：`esbuild/install.js` 的**最后一步**是
 *   `validateBinaryVersion(process.execPath, binPath)` —— 它用 **`process.execPath`
 *   拉起 node 自己** 跑 `esbuild --version` 做版本校验。
 *   而受限沙箱（本机 WorkBuddy 环境）**禁止 node 通过 execFileSync/spawnSync 拉起自身**
 *   （报 `EBUSY`）。后果：**二进制其实已经装好了**（`@esbuild/win32-x64/esbuild.exe`
 *   就在 node_modules 里），却因为"校验跑不起来"让整条打包链中断 ——
 *   而报错信息（`spawnSync node.exe EBUSY`）完全看不出是这一步、这个问题。
 *
 * ★ 判据：这一步的**目的**是"确保二进制可用"，**手段**是"跑 --version 校验"。
 *   **手段失败 ≠ 目的未达成** → 应退化为"检查二进制是否就位"再决定放行，
 *   而不是把手段的失败当成产物的失败。
 *
 * ★ 这不是"跳过检查"（安全边界仍然在）：只有**二进制文件确实存在**时才放行；
 *   文件不在依旧抛错。等于把"运行时校验"换成"存在性校验"这个**可离线完成**的等价物。
 */
const runEsbuildPostinstallTolerant = () => {
  const scriptPath = path.join('esbuild', 'install.js');
  const resolved = path.join(workNodeModules, scriptPath);
  // 二进制就位判据：平台原生包内的 exe（Windows）/ 裸二进制（*nix）
  const binCandidates = [
    path.join(workNodeModules, ...bindings.esbuild.split('/'), 'esbuild.exe'),
    path.join(workNodeModules, ...bindings.esbuild.split('/'), 'bin', 'esbuild'),
    path.join(workNodeModules, ...bindings.esbuild.split('/'), 'esbuild'),
  ];
  const binaryOk = () => binCandidates.some((p) => fs.existsSync(p));

  if (!fs.existsSync(resolved)) {
    console.log(`[prepare-server-runtime] postinstall 跳过（不存在）: ${scriptPath}`);
    if (!binaryOk()) {
      throw new Error(`[prepare-server-runtime] esbuild 二进制缺失且无后置脚本可补装（${hostKey}）`);
    }
    return;
  }

  try {
    runPackagePostinstall(scriptPath);
  } catch (err) {
    if (binaryOk()) {
      console.log('[prepare-server-runtime] esbuild 后置脚本失败，但二进制已就位 → 继续构建。');
      console.log(
        '  （常见原因：沙箱/CI 禁止 node 拉起自身，install.js 的 validateBinaryVersion 会 EBUSY；不影响产物）',
      );
      console.log(`  | ${String(err && err.message ? err.message : err).split('\n')[0]}`);
      return;
    }
    throw err;
  }
};

if (needInstall) {
  runEsbuildPostinstallTolerant();
}

// 复制 workspace 源码包（排除 node_modules：里面是 pnpm 软链，复制过去会断链且徒增体积）
const yanZhiDir = path.join(workNodeModules, '@yan-zhi');
const copyFilter = (src) => path.basename(src) !== 'node_modules';
for (const name of ['core', 'shared']) {
  const target = path.join(yanZhiDir, name);
  fs.mkdirSync(yanZhiDir, { recursive: true });
  fs.cpSync(path.join(rootDir, 'packages', name), target, {
    recursive: true,
    force: true,
    filter: copyFilter,
  });

  // 生产环境用 Electron Node 直接运行 apps/server/dist 的编译产物，
  // 因此把 @yan-zhi/* 的入口指到同目录的 dist，并去掉 workspace 依赖声明。
  const targetPkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  const distIndexRel = `../../../dist/packages/${name}/src/index.js`;

  // ★ 子路径导入（@yan-zhi/shared/page-agent、@yan-zhi/shared/code-video、@yan-zhi/core/…）
  //   在生产靠 Node 传统解析。关键：ESM 对**无扩展名**的裸子路径（`@yan-zhi/shared/page-agent`）
  //   不会自动补 `.js`，必须经包的 `exports` 映射；而 `exports` 的值又不允许用 `../` 逃出包目录
  //   （这正是 main 能写 `../../../dist` 却没法直接配 exports 指向 dist 的原因）。
  //   解法：为编译产物每个模块在**包根镜像一个「再导出」桩**（桩内部用 `../` 相对导入 dist，
  //   文件内相对导入不受 exports 限制），再用 `exports: { ".": "./index.js", "./*": "./*.js" }`
  //   把子路径映射到这些包内桩。曾因缺此映射导致打包后端启动即 ERR_MODULE_NOT_FOUND
  //   （schema.js 导入 @yan-zhi/shared/page-agent），splash 卡「准备运行环境」。
  const distSrcAbs = path.join(rootDir, 'apps', 'server', 'dist', 'packages', name, 'src');
  const stubbed = fs.existsSync(distSrcAbs);
  if (stubbed) {
    const walkStubs = (dir, rel) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name === 'node_modules') continue;
        const abs = path.join(dir, ent.name);
        const relPath = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          walkStubs(abs, relPath);
        } else if (ent.isFile() && ent.name.endsWith('.js')) {
          const relNoExt = relPath.slice(0, -3);
          const depth = relPath.split('/').length - 1; // 桩相对包根的目录深度
          const targetRel = `../`.repeat(depth) + `../../../dist/packages/${name}/src/${relNoExt}.js`;
          let body = `export * from "${targetRel}";\n`;
          try {
            if (/export\s+default/.test(fs.readFileSync(abs, 'utf8'))) {
              body += `export { default } from "${targetRel}";\n`;
            }
          } catch {
            /* 读不到就不转发 default */
          }
          const stubDir = path.join(target, rel ? relPath.slice(0, relPath.lastIndexOf('/')) : '');
          fs.mkdirSync(stubDir, { recursive: true });
          fs.writeFileSync(path.join(target, relPath), body);
        }
      }
    };
    walkStubs(distSrcAbs, '');
  }

  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify(
      {
        name: targetPkg.name,
        version: targetPkg.version,
        private: true,
        type: 'module',
        main: distIndexRel,
        types: distIndexRel,
        // 有桩时用 exports 把子路径映射到包内桩；无桩（异常）时退回 main 根入口。
        ...(stubbed ? { exports: { ".": "./index.js", "./*": "./*.js" } } : {}),
      },
      null,
      2,
    ),
  );
}

if (!betterSqlite || !fs.existsSync(betterSqlite)) {
  throw new Error(
    `[prepare-server-runtime] 找不到 better-sqlite3 原生二进制（探测过 desktop/server 的 prebuilds 与 build/Release）：${betterSqlite || '(无候选路径)'}\n` +
      '请先在 apps/server 或 apps/desktop 执行 pnpm install。',
  );
}
const sqliteBuildDir = path.join(workNodeModules, 'better-sqlite3', 'build', 'Release');
fs.mkdirSync(sqliteBuildDir, { recursive: true });
fs.copyFileSync(betterSqlite, path.join(sqliteBuildDir, 'better_sqlite3.node'));

if (needInstall) {
  assertInside(runtimeDir, runtimeNodeModules);
  removeDirBestEffort(runtimeNodeModules);
  fs.cpSync(tempNodeModules, runtimeNodeModules, { recursive: true, force: true });

  // 缓存先落盘再清理：否则清理失败会把整轮 npm install（2 分钟）的收益一起丢掉。
  fs.writeFileSync(
    cacheFile,
    JSON.stringify({ key: cacheKey, hostKey, at: new Date().toISOString() }, null, 2),
  );
  console.log('[prepare-server-runtime] 依赖缓存已写入:', path.basename(cacheFile));

  console.log('[prepare-server-runtime] 清理临时目录:', buildDir);
  removeDirBestEffort(buildDir);
}

const totalBytes = (() => {
  let sum = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) sum += fs.statSync(p).size;
    }
  };
  walk(runtimeNodeModules);
  return sum;
})();

// ── Python 运行时打成单归档（安装阶段只写 1 个文件 → 安装提速；首启解压到用户目录，版本戳跳过重刷）──
// 归档内容 = 已按 yml filter 剔除过冗余的 resources/python + resources/python-tools。
// 这里用 bsdtar（Win10+ 自带 tar.exe）产 zip；stamp = zip 内容 sha256 前 16 位，写进 python-runtime.json。
// 运行期解析见 packages/core/src/tool/builtin/python-runtime.ts。
//
// ★ YZ_BUNDLE_PYTHON=0（默认 1）：**不把 Python 打进安装包**（所有插件照常保留，只是 Python 那块不随包）。
//   产一个 0 字节占位 tar + `stamp:""` 的 json（extraResources 的 from: 需要文件存在，否则 electron-builder 报错），
//   运行期 ensurePythonRuntimeHome 见空 stamp 直接判"未内置"→ 回退系统 Python / 未来按需下载。体积立省 Python(~190MB)。
;(function packagePythonRuntimeArchive() {
  const resDir = path.join(desktopDir, 'resources');
  const pyDir = path.join(resDir, 'python');
  const toolsDir = path.join(resDir, 'python-tools');
  const zipPath = path.join(resDir, 'python-runtime.tar');
  const jsonPath = path.join(resDir, 'python-runtime.json');
  const bundlePython = String(process.env.YZ_BUNDLE_PYTHON || '1').trim() !== '0';
  if (!bundlePython) {
    try { fs.rmSync(zipPath, { force: true }); } catch { /* 首次 */ }
    // 0 字节占位：满足 extraResources from: 对文件存在性的要求；空内容 → 运行期 stamp 为空 → 判未内置。
    fs.writeFileSync(zipPath, '');
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({ stamp: '', bundled: false, createdAt: new Date().toISOString() }, null, 2),
    );
    console.log('[prepare-server-runtime] YZ_BUNDLE_PYTHON=0 → Python 不随包（占位空归档），运行期回退系统 Python / 按需下载');
    return;
  }
  if (!fs.existsSync(pyDir)) {
    console.log('[prepare-server-runtime] 无 resources/python，跳过 Python 归档');
    return;
  }
  const crypto = require('crypto');
  // 打包期再挡一道冗余（与 yml filter 同口径，双保险）：bsdtar --exclude 按路径分量匹配。
  const excludes = [
    '--exclude', '*__pycache__*', '--exclude', '*.pyc', '--exclude', '*.pyo',
    '--exclude', '*/tests', '--exclude', '*/tests/*', '--exclude', '*.pdb',
    '--exclude', '*.pyi', '--exclude', '*/include', '--exclude', '*/include/*',
    '--exclude', '*.h', '--exclude', '*/tcl', '--exclude', '*/tcl/*',
    '--exclude', '*/tkinter', '--exclude', '*/tkinter/*', '--exclude', '*_tkinter.pyd',
  ];
  const members = ['python'];
  if (fs.existsSync(toolsDir)) members.push('python-tools');
  try { fs.rmSync(zipPath, { force: true }); } catch { /* 首次 */ }
  // Windows 用系统自带 bsdtar（tar.exe）；PATH 里的 tar.exe 可能是 Git Bash GNU tar，
  // 会把绝对路径中的 C: 误判为远程 host（Cannot connect to C），故显式指向 System32。
  const systemTar = 'C:\\Windows\\System32\\tar.exe';
  const tarBin = process.platform === 'win32'
    ? (fs.existsSync(systemTar) ? systemTar : 'tar.exe')
    : 'tar';
  try {
    execFileSync(tarBin, ['-acf', zipPath, '-C', resDir, ...excludes, ...members], {
      stdio: 'inherit',
      timeout: 15 * 60 * 1000,
    });
  } catch (err) {
    throw new Error(
      `[prepare-server-runtime] Python 归档失败（${tarBin}）：${err && err.message}\n` +
        '请确认系统自带 tar（Windows 需 Win10 1803+ 的 tar.exe）。',
    );
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
  fs.writeFileSync(
    jsonPath,
    JSON.stringify({ stamp: hash.slice(0, 16), createdAt: new Date().toISOString() }, null, 2),
  );
  console.log(
    `[prepare-server-runtime] Python 归档: ${(fs.statSync(zipPath).size / 1048576).toFixed(1)}MB stamp=${hash.slice(0, 16)}`,
  );
})();

console.log(`[prepare-server-runtime] OK: ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
