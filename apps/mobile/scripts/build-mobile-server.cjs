/**
 * 移动端内嵌 Node.js 后端构建脚本
 *
 * 功能：
 * 1. **从零重建** apps/server 的 tsc 编译产物（rootDir=../..，已包含 core/shared）
 *    —— 此前是「复用现有 dist」：apps/server/src 变了但没重编 server 时，
 *    构建链会静默把过期 dist 打进 APK（2026-11-20 实报：资讯/学习服务端路由
 *    404，手机上资讯空白）。现在每次打包强制重编，不再依赖打包机自觉。
 * 2. 复制到 apps/mobile/nodejs/dist/（保持 monorepo 目录结构以解析 workspace import）
 * 3. 为 @yan-zhi/core 与 @yan-zhi/shared 生成 node_modules stub（ESM 解析需要）
 * 4. 生成启动入口 apps/mobile/nodejs/index.js
 * 5. 把整个 nodejs/ 同步到 dist/nodejs/（Capacitor webDir=dist，插件按 nodeDir 加载）
 *
 * 用法：node scripts/build-mobile-server.cjs
 *
 * 注意：
 * - 本脚本只做编译产物的搬运与拼装，不负责 Android 原生集成
 * - better-sqlite3 / sqlite-vec 为原生模块，需匹配内嵌 Node 运行时的 ABI
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { collectRuntimeSpecifiers } = require('./lib/runtime-imports.cjs');
// ★ slim packaging：静态闭包与删除逻辑收口到共享库（桌面/APK/报告共用同一份实现）。
const { pruneServerDist } = require('../../../scripts/lib/backend-prune.cjs');
const {
  loadMobileProfile,
  resolveMobilePlugins,
  assertMobileProfile,
} = require('../../../scripts/lib/mobile-build-profile.cjs');

// __dirname = <root>/apps/mobile/scripts
// ROOT 需要回到仓库根：scripts -> mobile -> apps -> root
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SERVER_DIR = path.join(ROOT, 'apps', 'server');
const SERVER_DIST = path.join(SERVER_DIR, 'dist');
const MOBILE_DIR = path.join(ROOT, 'apps', 'mobile');
const NODEJS_DIR = path.join(MOBILE_DIR, 'nodejs');
const NODEJS_DIST = path.join(NODEJS_DIR, 'dist');
const WEB_DIST = path.join(MOBILE_DIR, 'dist');
const PLUGIN_CATALOG = path.join(ROOT, 'build', 'plugins.catalog.json');
const MODES_CATALOG = path.join(ROOT, 'build', 'modes.catalog.json');
const SELECT_BACKEND_ROUTES = path.join(ROOT, 'scripts', 'select-backend-routes.cjs');

function log(msg) { console.log('[build-mobile-server]', msg); }
function error(msg) { console.error('[build-mobile-server][ERROR]', msg); }

function parseCsv(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const list = String(raw).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  return list.length ? list : null;
}

const pluginCatalogData = JSON.parse(fs.readFileSync(PLUGIN_CATALOG, 'utf8'));
const modesCatalogData = JSON.parse(fs.readFileSync(MODES_CATALOG, 'utf8'));

const BUILD_SELECTION = (() => {
  const rawKeep = parseCsv(process.env.YZ_BUILD_PLUGIN_KEEP);
  if (rawKeep) {
    const unknown = rawKeep.filter((id) => !pluginCatalogData.plugins?.[id]);
    if (unknown.length) throw new Error(`YZ_BUILD_PLUGIN_KEEP 含未知插件: ${unknown.join(', ')}`);
    const modes = parseCsv(process.env.YZ_BUILD_MODES) || Object.keys(modesCatalogData.modes || {}).filter((mode) => (
      mode === 'office'
      || rawKeep.some((id) => pluginCatalogData.plugins?.[id]?.modeKey === mode)
    ));
    return { profileName: process.env.YZ_MOBILE_PROFILE || 'custom', modes, pluginIds: rawKeep };
  }

  const profile = loadMobileProfile({
    profile: process.env.YZ_MOBILE_PROFILE || undefined,
    modes: parseCsv(process.env.YZ_MOBILE_MODES),
    plugins: parseCsv(process.env.YZ_MOBILE_PLUGINS),
  });
  assertMobileProfile({
    profile,
    catalog: pluginCatalogData,
    modesCatalog: modesCatalogData,
  });
  return {
    profileName: profile.name,
    modes: profile.modes,
    pluginIds: resolveMobilePlugins(profile, pluginCatalogData),
  };
})();

const PLUGIN_KEEP = new Set(BUILD_SELECTION.pluginIds);
const EXCLUDED_PLUGIN_IDS = Object.keys(pluginCatalogData.plugins || {})
  .filter((id) => !PLUGIN_KEEP.has(id));
process.env.YZ_BUILD_MODES = BUILD_SELECTION.modes.join(',');
process.env.YZ_BUILD_PLUGINS = BUILD_SELECTION.pluginIds.join(',');

function runNode(script, args = [], opts = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: opts.cwd || ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

/**
 * 按选择集物理裁剪未选插件/模式的编译产物。
 *
 * ★ 实现已整体搬到 scripts/lib/backend-prune.cjs（与桌面 slim 链同源）。
 *   相比本文件的历史实现，共享库多了三件事：
 *     ① 跟随**字面量动态 import**（旧实现一律不跟 → 插件间的动态依赖会被误删）；
 *     ② dynamicSkipFiles 例外：index.js 与 generated/build-routes.js **不跟**动态 import
 *        —— 路由 gate 与插件注册全靠这条边不可见才能裁得动；
 *     ③ prunePatterns 只作用于基座不可达的文件（实测 api-tool-executor.ts 静态 import 了
 *        整组 clip services，旧实现无条件删它们 = 启动即崩）。
 *
 * ★ 旧实现里「routes/git.js / env.js / debug.js / plugins/desktop-capability.js」四条
 *   硬编码删除已不需要：它们在 index.js 里就是动态 import，共享库算不到 → 自动被删。
 */
function pruneExcludedModeSources() {
  const catalog = pluginCatalogData;
  const serverSrc = path.join(NODEJS_DIST, 'apps', 'server', 'src');
  const indexEntry = path.join(serverSrc, 'index.js');
  const keepRoots = [indexEntry];
  const excludedRoots = [];

  for (const [id, plugin] of Object.entries(catalog.plugins || {})) {
    // 模式与功能插件统一按选择集计算可达性。CICD/Java/Git 等桌面功能不是 mode，
    // 但同样不能因为静态 import 被带进手机包。
    if (!plugin.backendEntry) continue;
    const compiled = path.join(
      NODEJS_DIST,
      plugin.backendEntry.replace(/\.ts$/, '.js').replace(/\//g, path.sep),
    );
    if (PLUGIN_KEEP.has(id)) keepRoots.push(compiled);
    else excludedRoots.push({ id, root: compiled });
  }

  const extraRemovePatterns = [];
  for (const { id } of excludedRoots) {
    for (const p of catalog.plugins?.[id]?.prunePatterns || []) extraRemovePatterns.push(new RegExp(p));
  }

  const report = pruneServerDist({
    distRoot: NODEJS_DIST,
    keepRoots,
    excludedRoots,
    // ★ 2026-12-27 真机实测：generated/build-routes.js 必须跟随动态 import！
    //   它已由 select-backend-routes 按当前构建模式裁剪过（移动端只剩 learning-* 等选中路由），
    //   把它列入 dynamicSkipFiles 会把选中的路由模块当不可达删掉 → 运行时
    //   ERR_MODULE_NOT_FOUND（routes/learning-culture.js），整个内嵌后端起不来。
    //   只有 index.js 的插件注册动态边需要跳过（未选插件由 YZ_BUILD_PLUGINS_EXCLUDED 在运行时跳过）。
    dynamicSkipFiles: new Set([indexEntry]),
    extraRemovePatterns,
    // ★ 不设 failOnLeak：基座静态引用未选插件时会保留它（运行时需要），只告警。
    //   硬闸在 apps/mobile/scripts/build-android-slim.cjs 的 verifySlimBackend。
    failOnLeak: false,
    log,
    holdDir: path.join(NODEJS_DIST, '.prune-hold'),
  });

  // 插件入口的同名**目录**（plugins/<id>/）不在 .js 扫描范围内，单独删。
  // ★ 2026-12-27 真机实测：入口 .js 若因基座静态引用被保留（leftoverEntries，如 ops-shell.js），
  //   它的同名目录绝不能删 —— ops-shell.js 静态 import './ops-shell/seed.js'，
  //   删了目录 = 内嵌后端起不来（ERR_MODULE_NOT_FOUND），表现为真机「尚未配置模型平台」。
  //   只有入口本身确实被裁掉时才删专属目录。
  for (const { root } of excludedRoots) {
    if (fs.existsSync(root)) continue;
    const sideDir = root.replace(/\.js$/, '');
    if (fs.existsSync(sideDir)) fs.rmSync(sideDir, { recursive: true, force: true });
  }

  // ★ 报告落盘：build-android-slim.cjs 的 verifySlimBackend 靠它区分
  //   「真泄漏」与「基座仍引用而保留」（后者是可解释的待解耦项，不该判构建失败）。
  fs.writeFileSync(
    path.join(NODEJS_DIR, 'prune-report.json'),
    `${JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );

  log(`后端模式物理裁剪完成：移出 ${report.removedCount} 个编译文件（含 sourcemap / .d.ts）`);
}

function copyRecursive(src, dest, skip = null) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      // skip：按目录名排除（运行期数据目录，绝不打包 —— 打进去 = 设备升级后拿到打包机上的陈旧库）
      if (skip && skip.has(name)) continue;
      copyRecursive(path.join(src, name), path.join(dest, name), skip);
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function copyDirIfExists(src, dest, label) {
  if (!fs.existsSync(src)) {
    error('未找到 ' + label + '，期望路径: ' + src);
    return false;
  }
  copyRecursive(src, dest);
  log('已复制 ' + label + ' -> ' + path.relative(ROOT, dest));
  return true;
}

/**
 * 移动端内嵌后端物理去掉浏览器自动化实现。
 *
 * 前端已通过 frontend.mobile.ts 不注册 BrowserToolClasses；后端 core 仍会被 tsc
 * 整包编译，且在 registerBuiltInTools 里静态 import './browser'。这里把编译产物里
 * 的 browser/index.js 换成最小空壳（保留少量跨包符号，防止 ESM 链接失败），并删掉
 * recipes.js / page-state.js，避免整份浏览器自动化代码继续进入 APK。
 */
function stubDesktopOnlyBrowserTools() {
  const browserDir = path.join(
    NODEJS_DIST,
    'packages', 'core', 'src', 'tool', 'builtin', 'browser',
  );
  if (!fs.existsSync(browserDir)) return;
  const stub = `// [build-mobile-server] 移动端无桌面浏览器面板：浏览器自动化实现已物理裁掉。
export const BROWSER_TOOL_NAMES = [];
export const BrowserToolClasses = [];

const UNAVAILABLE = '浏览器自动化在移动端不可用';
const unavailableResult = () => ({ content: [{ type: 'text', text: UNAVAILABLE }], isError: true });

export class BrowserRunRecipeTool {
  name = 'browser_run_recipe';
  description = UNAVAILABLE;
  inputSchema = { type: 'object', properties: {} };
  async execute() { return unavailableResult(); }
  static async run() { throw new Error(UNAVAILABLE); }
}

export class BrowserRunPageOperationTool {
  name = 'browser_run_page_operation';
  description = UNAVAILABLE;
  inputSchema = { type: 'object', properties: {} };
  async execute() { return unavailableResult(); }
}

export function computePageStateSignature(data) {
  const src = \`\${data?.url || ''}|\${data?.title || ''}|\${(data?.interactive || []).map((e) => \`\${e.index}:\${e.tag}\`).join(',')}\`;
  let sig = 5381;
  for (let i = 0; i < src.length; i++) sig = ((sig << 5) + sig + src.charCodeAt(i)) >>> 0;
  return \`sig\${sig.toString(16)}#\${data?.interactiveCount ?? (data?.interactive || []).length}\`;
}

let conversationId = null;
let workspaceDir = '';
let jobContext = null;
export function setBrowserToolConversationId(value) { conversationId = value ?? null; }
export function getBrowserToolConversationId() { return conversationId; }
export function setBrowserToolWorkspaceDir(value) { workspaceDir = value || ''; }
export function getBrowserToolWorkspaceDir() { return workspaceDir; }
export function setBrowserToolJobContext(value) { jobContext = value || null; }
export function getBrowserToolJobContext() { return jobContext; }
`;
  fs.rmSync(browserDir, { recursive: true, force: true });
  fs.mkdirSync(browserDir, { recursive: true });
  fs.writeFileSync(path.join(browserDir, 'index.js'), stub, 'utf8');
  log('已裁掉浏览器自动化实现（packages/core/.../browser -> 空壳）');
}

// ── 步骤 0：从零重建 apps/server 编译产物 ──
// 不复用任何旧 dist：apps/server 的 build 脚本自带 rmSync(dist) + tsc +
// fix-esm-extensions + copy-plugin-assets，全程干净输出。编译失败直接中断打包，
// 绝不带病把旧产物打进 APK。
log('=== 步骤 0: 从零重建 apps/server ===');
{
  log(`生成移动端后端路由表：${BUILD_SELECTION.modes.join(', ')}`);
  const selectStatus = runNode(SELECT_BACKEND_ROUTES, [
    `--modes=${BUILD_SELECTION.modes.join(',')}`,
  ]);
  if (selectStatus !== 0) {
    error('生成移动端后端路由表失败，中止打包');
    process.exit(1);
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  // shell:true 必须：新版 Node 对 .cmd/.bat 直接 spawn 一律 EINVAL（同步骤 3.5）
  let buildStatus = 1;
  let buildError = '';
  let restoreStatus = 0;
  try {
    const r = spawnSync(npmCmd, ['run', 'build'], {
      cwd: SERVER_DIR,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    buildStatus = r.status ?? 1;
    buildError = r.error ? r.error.message : '';
  } finally {
    restoreStatus = runNode(SELECT_BACKEND_ROUTES, ['--restore']);
  }
  if (buildStatus !== 0) {
    error('apps/server 从零重建失败（exit=' + buildStatus + (buildError ? ', ' + buildError : '') + '），中止打包');
    process.exit(1);
  }
  if (restoreStatus !== 0) {
    error('恢复全量后端路由表失败，中止打包');
    process.exit(1);
  }
  if (!fs.existsSync(path.join(SERVER_DIST, 'apps', 'server', 'src', 'index.js'))) {
    error('apps/server 重编完成但 dist 缺少入口 index.js，中止打包');
    process.exit(1);
  }
}

// ── 步骤 1：清理旧产物 ──
log('=== 步骤 1: 清理旧产物 ===');
if (fs.existsSync(NODEJS_DIST)) {
  fs.rmSync(NODEJS_DIST, { recursive: true, force: true });
}
fs.mkdirSync(NODEJS_DIST, { recursive: true });
log('已重建 ' + path.relative(ROOT, NODEJS_DIST));

// ── 步骤 2：复用 apps/server 编译产物 ──
// server 的 tsconfig rootDir 为 ../..，故 dist 下同时包含：
//   apps/server/src        -> server 自身
//   packages/core/src      -> @yan-zhi/core
//   packages/shared/src    -> @yan-zhi/shared
log('=== 步骤 2: 复制 server 编译产物 ===');
const okServer = copyDirIfExists(
  path.join(SERVER_DIST, 'apps', 'server', 'src'),
  path.join(NODEJS_DIST, 'apps', 'server', 'src'),
  'server 产物',
);
const okCore = copyDirIfExists(
  path.join(SERVER_DIST, 'packages', 'core', 'src'),
  path.join(NODEJS_DIST, 'packages', 'core', 'src'),
  '@yan-zhi/core 产物',
);
const okShared = copyDirIfExists(
  path.join(SERVER_DIST, 'packages', 'shared', 'src'),
  path.join(NODEJS_DIST, 'packages', 'shared', 'src'),
  '@yan-zhi/shared 产物',
);

if (!okServer) {
  error('server 产物缺失。请先运行: pnpm --filter @yan-zhi/server build');
  process.exit(1);
}
if (!okCore || !okShared) {
  log('提示: core/shared 产物不完整，workspace import 可能解析失败');
}
stubDesktopOnlyBrowserTools();
pruneExcludedModeSources();

// ── 步骤 2.5：内置插件包（mode-pluginization P1）──
// apps/server/plugins/builtin/<id>/ 由 apps/desktop/scripts/build-plugins.mjs 生成
// （桌面打包链经 electron-build/build-all-editions 幂等补建）。服务端 builtin-packages.ts
// 的扫描候选含 <server>/plugins/builtin —— 拷到 nodejs/dist/plugins/builtin 即被扫到。
// ★ 移动端不能直接拷现成目录：builtin 是桌面链的产物，插件源码 manifest 变了它不会
//   自动刷新（2026-11-20 实报：builtin 里的 learning-mode manifest 还是旧的 /learning，
//   手机上学习模式整个「没有这个页面」）。这里从零重建 —— 先清空再全量重生成。
{
  const builtinSrc = path.join(SERVER_DIST, '..', 'plugins', 'builtin');
  log('=== 步骤 2.5-pre: 从零重建 plugins/builtin ===');
  const reuseBuiltin = process.env.YZ_SKIP_PLUGIN_BUILD === '1' && fs.existsSync(builtinSrc);
  if (reuseBuiltin) {
    log('YZ_SKIP_PLUGIN_BUILD=1，复用现有 plugins/builtin（增量调试）');
  } else {
    if (fs.existsSync(builtinSrc)) {
      fs.rmSync(builtinSrc, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    }
    fs.mkdirSync(builtinSrc, { recursive: true });
    const buildPlugins = path.join(ROOT, 'apps', 'desktop', 'scripts', 'build-plugins.mjs');
    // 手机主包已经包含选中模式的静态视图；插件包只需要后端入口。
    // 只构建 profile 选中的插件；--no-assets 避免资源再复制一份（全局 assets 目录已单点提供）。
    const buildArgs = [
      buildPlugins,
      `--plugins=${BUILD_SELECTION.pluginIds.join(',')}`,
      `--out=${builtinSrc}`,
      '--no-assets',
    ];
    const r = spawnSync(process.execPath, buildArgs, {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (r.status !== 0) {
      error('builtin 插件包从零重建失败（exit=' + r.status + (r.error ? ', ' + r.error.message : '') + '），中止打包');
      process.exit(1);
    }
  }
  for (const id of ['learning-mode', 'visual-learning-mode']) {
    if (!PLUGIN_KEEP.has(id)) continue;
    if (!fs.existsSync(path.join(builtinSrc, id, 'manifest.json'))) {
      error(`builtin 重建后缺少 ${id}/manifest.json，中止打包`);
      process.exit(1);
    }
  }
}
{
  const builtinSrc = path.join(SERVER_DIST, '..', 'plugins', 'builtin');
  if (fs.existsSync(builtinSrc)) {
    const destDir = path.join(NODEJS_DIST, 'plugins', 'builtin');
    // 精简包：只拷保留项，其余包目录**不进包**（省体积）
    fs.mkdirSync(destDir, { recursive: true });
    for (const name of fs.readdirSync(builtinSrc)) {
      const src = path.join(builtinSrc, name);
      if (!fs.statSync(src).isDirectory()) continue;
      if (PLUGIN_KEEP.has(name)) copyRecursive(src, path.join(destDir, name));
    }
    log(`已复制 内置插件包（精简） -> ${path.relative(ROOT, destDir)}：保留 ${[...PLUGIN_KEEP].join(', ')}`);
    log(`已裁掉（不进包）: ${EXCLUDED_PLUGIN_IDS.join(', ') || '无'}`);
    // 交给内嵌后端：未选插件**连源码兜底注册也跳过**（否则目录没了、插件却还在）
    process.env.YZ_BUILD_PLUGINS_EXCLUDED = EXCLUDED_PLUGIN_IDS.join(',');
  } else {
    log('提示: apps/server/plugins/builtin 不存在（未跑 build-plugins.mjs），内置插件走源码兜底注册');
  }
}

// ── 步骤 2.6：内置插件静态资源（皮肤壁纸/预览图）──
// routes/plugins.ts 的 resolveBuiltinAssetsDir 从 routes/ 逐级向上找首个 assets/plugin-assets
// —— 桌面由 electron-builder extraResources 拷到 resources/server/assets/plugin-assets，
// 移动端此前没人拷 ⇒ 真机 404「资源不存在」⇒ 皮肤缩略图全裂、壁纸应用后空白（2026-11-15 实报）。
// 拷到 nodejs/dist/assets/plugin-assets：routes → src → server → apps → dist 向上第 4 级命中。
{
  const assetsSrc = path.join(SERVER_DIR, 'assets', 'plugin-assets');
  if (fs.existsSync(assetsSrc)) {
    copyRecursive(assetsSrc, path.join(NODEJS_DIST, 'assets', 'plugin-assets'));
    log('已复制 插件静态资源(皮肤) -> ' + path.relative(ROOT, path.join(NODEJS_DIST, 'assets', 'plugin-assets')));
  } else {
    log('提示: ' + assetsSrc + ' 不存在，皮肤壁纸/预览图将 404（先跑构建或检查仓库完整性）');
  }
}

// ── 步骤 3：为 workspace 包生成薄代理（不复制第二份编译产物）──
// 以前把 packages/core|shared/src 整树复制到 node_modules/@yan-zhi/*，导致同一份
// 23MB 学习内容在 APK 内存在两份。这里只生成小型 re-export 代理，运行期指向
// dist/packages/<pkg>/src，Node ESM 从同一物理文件加载，行为不变而体积减半。
log('=== 步骤 3: 生成 workspace 薄代理 ===');
{
  const referenced = { core: new Set(), shared: new Set() };
  const walkJs = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walkJs(full);
      } else if (entry.name.endsWith('.js')) {
        const code = fs.readFileSync(full, 'utf8');
        for (const spec of collectRuntimeSpecifiers(code, full)) {
          if (spec === '@yan-zhi/core') referenced.core.add('');
          else if (spec.startsWith('@yan-zhi/core/')) referenced.core.add(spec.slice('@yan-zhi/core/'.length));
          else if (spec === '@yan-zhi/shared') referenced.shared.add('');
          else if (spec.startsWith('@yan-zhi/shared/')) referenced.shared.add(spec.slice('@yan-zhi/shared/'.length));
        }
      }
    }
  };
  walkJs(NODEJS_DIST);

  let proxyCount = 0;
  for (const pkg of ['core', 'shared']) {
    const srcDir = path.join(NODEJS_DIST, 'packages', pkg, 'src');
    if (!fs.existsSync(srcDir)) continue;
    const target = path.join(NODEJS_DIST, 'node_modules', '@yan-zhi', pkg);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });

    const specifiers = referenced[pkg].size ? [...referenced[pkg]] : [''];
    for (const rawSpec of specifiers) {
      let rel = rawSpec || 'index.js';
      rel = rel.replace(/\.ts$/, '.js');
      if (!rel.endsWith('.js')) rel += '.js';
      const sourceFile = path.join(srcDir, ...rel.split('/'));
      if (!fs.existsSync(sourceFile)) {
        throw new Error(`找不到 @yan-zhi/${pkg}/${rawSpec || ''} 对应编译产物: ${sourceFile}`);
      }
      const proxyFile = path.join(target, ...rel.split('/'));
      fs.mkdirSync(path.dirname(proxyFile), { recursive: true });
      const relativeTarget = path.relative(path.dirname(proxyFile), sourceFile).replace(/\\/g, '/');
      const specifier = relativeTarget.startsWith('.') ? relativeTarget : `./${relativeTarget}`;
      fs.writeFileSync(proxyFile, `export * from ${JSON.stringify(specifier)};\n`, 'utf8');
      proxyCount += 1;
    }

    fs.writeFileSync(
      path.join(target, 'package.json'),
      JSON.stringify(
        {
          name: '@yan-zhi/' + pkg,
          version: '0.1.0',
          type: 'module',
          main: './index.js',
          exports: {
            '.': './index.js',
            './*.js': './*.js',
            './*': './*.js',
          },
        },
        null,
        2,
      ),
    );
    log(`薄代理已生成: @yan-zhi/${pkg}（${specifiers.length} 个入口）`);
  }
  log(`workspace 代理合计 ${proxyCount} 个，未复制第二份源码`);
}

// ── 步骤 3.5：安装内嵌后端运行依赖 ──
// 此前缺这一步：nodejs/node_modules 从未生成，内嵌后端在手机上 import express 直接
// MODULE_NOT_FOUND。依赖清单在 nodejs/package.json —— **刻意不含 better-sqlite3**
//（nodejs-mobile 是 Node 18 ABI 108，原生二进制装不到；db.ts 驱动自适配回退 sql.js）。
// 插件会把整个 nodejs/ 目录（含 node_modules）打进 APK assets。
log('=== 步骤 3.5: 安装内嵌后端依赖 (npm install) ===');
if (process.env.YZ_SKIP_MOBILE_NPM === '1' && fs.existsSync(path.join(NODEJS_DIR, 'node_modules'))) {
  log('YZ_SKIP_MOBILE_NPM=1 且 node_modules 已存在，跳过');
} else {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  // shell:true 必须：新版 Node 出于 CVE-2024-27980 对 .cmd/.bat 直接 spawn 一律 EINVAL
  const r = spawnSync(npmCmd, ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], {
    cwd: NODEJS_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    error('npm install 失败（exit=' + r.status + (r.error ? ', ' + r.error.message : '') + '），内嵌后端将缺依赖无法启动');
    process.exit(1);
  }
  // npm 包自带的 *.gz 预压缩文件（如 bcryptjs/dist/bcrypt.min.js.gz）会和
  // nodejs-mobile 插件构建期的 gzip 任务撞出「Duplicate resources」，
  // Gradle mergeDebugAssets 直接失败 —— 运行时不需要它们，统一剥掉。
  let gzRemoved = 0;
  const stripGz = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) stripGz(full);
      else if (name.endsWith('.gz')) { fs.rmSync(full); gzRemoved++; }
    }
  };
  stripGz(path.join(NODEJS_DIR, 'node_modules'));
  log('已剥离依赖内 *.gz 预压缩文件 ' + gzRemoved + ' 个');
  log('依赖安装完成');
}

// ── 步骤 3.52：为「静态 import 但移动端不随包」的可选依赖写最小 stub ──
// ★ 2026-12-27 真机实报：career-mode 后端 / design-drawing-pdf / career/resume-export 在模块顶层
//   静态 import 'playwright'，而 playwright 在 OPTIONAL 清单里不随包 → ESM 链接期直接
//   ERR_MODULE_NOT_FOUND，整个内嵌后端起不来（真机表现：数据全空、「尚未配置模型平台」）。
//   OPTIONAL 的语义是「缺失只降级该功能」，静态 import 必须能链接 → 写最小 stub，
//   真正调用 chromium.launch 时抛可读中文错误（上层 catch 转成提示）。
{
  const pwDir = path.join(NODEJS_DIR, 'node_modules', 'playwright');
  fs.mkdirSync(pwDir, { recursive: true });
  fs.writeFileSync(
    path.join(pwDir, 'package.json'),
    `${JSON.stringify({
      name: 'playwright',
      version: '0.0.0-mobile-stub',
      type: 'module',
      main: 'index.js',
      exports: './index.js',
    }, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(pwDir, 'index.js'),
    `// [build-mobile-server] 移动端内嵌后端无 Playwright 浏览器内核：静态 import 可链接，调用时明确报错。\n`
    + `function unsupported() {\n`
    + `  throw new Error('移动端内嵌后端不支持 Playwright 浏览器渲染（缺少 Playwright 浏览器内核）');\n`
    + `}\n`
    + `export const chromium = { launch: unsupported, launchPersistentContext: unsupported };\n`
    + `export const firefox = { launch: unsupported, launchPersistentContext: unsupported };\n`
    + `export const webkit = { launch: unsupported, launchPersistentContext: unsupported };\n`
    + `export default { chromium, firefox, webkit };\n`,
    'utf8',
  );
  log('已写入 playwright 移动端 stub（静态链接可过，调用时明确报错）');
}

// ── 步骤 3.55：剔除 sql.js 的非必需产物（省 ~20MB，零行为影响）──
// sql.js 实际只用 dist/sql-wasm.js + dist/sql-wasm.wasm（0.67MB，services/sqlite-driver.ts
// 的 locateFile 只找这两个）。包里另外还躺着：
//   sql-asm-debug.js 5.36MB + worker.sql-asm-debug.js 5.36MB（未压缩调试版）
//   sql-asm.js 1.29MB + worker.sql-asm.js 1.29MB（asm 变体，WASM 路径不用）
//   sql-wasm-debug.js/.wasm、sql-wasm-browser*（浏览器变体，Node 不用）
//   sqljs-all.zip 4.21MB 等（分发用 zip）
// 全是**静态冗余**（不是代码逻辑），删掉不影响任何运行路径 —— 移动端后端只 import('sql.js')
// 且 Node 分支只解析 sql-wasm.js。
{
  const sqlDist = path.join(NODEJS_DIR, 'node_modules', 'sql.js', 'dist');
  if (fs.existsSync(sqlDist)) {
    // 保留清单：Node 运行时真正会加载的文件
    const KEEP = new Set([
      'sql-wasm.js', 'sql-wasm.wasm',
      'sql-wasm-browser.js', 'sql-wasm-browser.wasm',
      'worker-sql-wasm.js', 'worker.sql-wasm.js',
      'package.json',
    ]);
    let removed = 0;
    let freed = 0;
    for (const name of fs.readdirSync(sqlDist)) {
      if (KEEP.has(name)) continue;
      const full = path.join(sqlDist, name);
      if (!fs.statSync(full).isFile()) continue;
      freed += fs.statSync(full).size;
      fs.rmSync(full);
      removed += 1;
    }
    if (removed) {
      log(`已剔除 sql.js 非必需产物 ${removed} 个（省 ${(freed / 1024 / 1024).toFixed(1)} MB）：只保留 sql-wasm.js/.wasm`);
    }
  } else {
    log('提示: 未找到 sql.js/dist（本次没装该依赖），跳过剔除');
  }
}

// ── 步骤 3.6：裸包导入硬闸（防依赖漂移静默进包）──
// ★ 2026-11-15 实报：pinyin-pro 只在 packages/shared 的 package.json 里，nodejs/package.json
//   没跟着补 ⇒ 内嵌后端 import index.js 直接 ERR_MODULE_NOT_FOUND ⇒ 手机上后端整体起不来
//   （WebView 降级壳：数据全空 + 插件快照拿不到 + 模式全部「未启用」），且构建期零报错。
//   同族事故：同日桌面版 splash 卡死（缺同一个包）。⇒ 判据：package.json 有依赖 ≠ 实物有，
//   构建期必须扫 dist 裸包 specifier 逐个核对 node_modules 实物，缺一个 fail-fast。
log('=== 步骤 3.6: 裸包导入核对（硬闸） ===');
{
  // 受控可选依赖：全部是动态 import + try/catch 降级路径（缺失只降级该功能，不影响启动）
  const OPTIONAL = new Set([
    'playwright',       // 浏览器自动化：移动端 DISABLE_PLAYWRIGHT，可用性探测失败即降级
    'better-sqlite3',   // 原生模块：nodejs-mobile ABI 装不到，sqlite-driver 回退 sql.js
    'tesseract.js',     // OCR 兜底：RapidOCR 优先，失败才 import
    'mongodb',          // 文档连接器：try/catch 动态 import
    'xlsx',             // 表格预览：调用方降级「暂不支持预览」
    'mammoth',          // Word 预览：同上
    'unpdf',            // PDF 预览：同上
    'jszip',            // 压缩包预览：同上
    '@larksuiteoapi/node-sdk', // 飞书长连接：loadLarkSdk try/catch，未装仅 warn
    'openclaw',         // 仅存在于模板字符串（openclaw-manager 生成桥接代码用），非运行时 import
    'imapflow',         // 邮件收件：Node >=20；内嵌 Node 18 不随包，同步调用由路由 try/catch 降级
    'mailparser',       // 邮件解析：同上，仅在同步邮件时动态加载
    'nodemailer',       // SMTP 发信：Node >=20；发送/验证码入口均捕获失败并返回明确错误
  ]);
  const nodeBuiltins = new Set(require('node:module').builtinModules);
  // 合法 npm 包名/子路径字符集（scope/版本子路径）：含 ${ 插值、< > 占位、空白的必然是
  // 解析器/生成器源码里的字符串模板，不是真实 import（首版误报实锤：code-outline 的
  // `require('${im[1]}')`、code-symbols 的 `from('<path>')`）。
  const SPEC_RE = /^@?[a-zA-Z0-9][a-zA-Z0-9@/._-]*$/;
  const isBare = (s) =>
    s && SPEC_RE.test(s) && !s.startsWith('.') && !s.startsWith('/') && !s.startsWith('node:')
    && !s.startsWith('@yan-zhi/') && !/^[A-Za-z]:[\\/]/.test(s) && !s.startsWith('file:');
  const rootOf = (s) => (s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]);
  const found = new Map(); // pkg -> 首个引用文件（报错定位用）
  const scanDirs = ['apps', 'packages', 'plugins'].map((d) => path.join(NODEJS_DIST, d));
  const scanOne = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) { scanOne(full); continue; }
      if (!name.endsWith('.js') || name.endsWith('.map')) continue;
      const code = fs.readFileSync(full, 'utf8');
      // AST 只收真实 import/export/dynamic import/require；课程里的示例源码只是字符串内容。
      for (const spec of collectRuntimeSpecifiers(code, full)) {
        if (!isBare(spec)) continue;
        const pkg = rootOf(spec);
        if (nodeBuiltins.has(pkg) || nodeBuiltins.has(spec) || OPTIONAL.has(pkg)) continue;
        if (!found.has(pkg)) found.set(pkg, path.relative(NODEJS_DIST, full));
      }
    }
  };
  scanDirs.forEach(scanOne);
  const missing = [...found.keys()].filter((pkg) => !fs.existsSync(path.join(NODEJS_DIR, 'node_modules', pkg)));
  if (missing.length) {
    for (const pkg of missing) {
      error('内嵌后端引用了未随包的依赖: ' + pkg + '  (首见于 ' + found.get(pkg) + ')');
    }
    error('请在 apps/mobile/nodejs/package.json 的 dependencies 补齐上述包后重跑（若是受控可选依赖，加入本脚本 OPTIONAL 清单并确认其 import 有 try/catch 降级）');
    process.exit(1);
  }
  log('裸包核对通过: ' + found.size + ' 个静态依赖全部在 node_modules 实物中');

  // ── 3.6a：nodejs-mobile Node 18 引擎兼容硬闸 ──
  // ★ 2026-11-19 真机实跑：cheerio 1.2.0 声明 Node >=20.18.1，并带入 undici 7；
  //   undici 在模块初始化时引用全局 File，Node 18 直接抛 ReferenceError，后端进程随后崩溃。
  //   依赖「存在」不等于「能在内嵌运行时启动」，所以按直接依赖的 engines.node 最低主版本拦截。
  const MOBILE_NODE_MAJOR = 18;
  const tooNewEngines = [];
  for (const pkg of found.keys()) {
    const pkgFile = path.join(NODEJS_DIR, 'node_modules', pkg, 'package.json');
    if (!fs.existsSync(pkgFile)) continue;
    let pkgJson;
    try {
      pkgJson = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    } catch {
      continue;
    }
    const engine = String(pkgJson.engines?.node || '').trim();
    const minMajorMatch = engine.match(/^\s*(?:>=|\^|~)?\s*v?(\d+)/);
    const minMajor = minMajorMatch ? Number(minMajorMatch[1]) : 0;
    if (minMajor > MOBILE_NODE_MAJOR) {
      tooNewEngines.push(`${pkg}${pkgJson.version ? '@' + pkgJson.version : ''} (${engine})`);
    }
  }
  if (tooNewEngines.length) {
    for (const item of tooNewEngines) {
      error('内嵌后端依赖声明了高于 Node ' + MOBILE_NODE_MAJOR + ' 的运行时: ' + item);
    }
    error('请固定到支持 Node ' + MOBILE_NODE_MAJOR + ' 的依赖版本；不要只在宿主 Node 上验证启动');
    process.exit(1);
  }
  log('Node ' + MOBILE_NODE_MAJOR + ' 引擎兼容核对通过: ' + found.size + ' 个直接依赖');

  // ── 3.6b：Unicode 属性转义硬闸（2026-11-15 真机实报）──
  // nodejs-mobile 的老 V8 不支持 `\p{...}`：**正则字面量**在模块解析期直接 SyntaxError
  // ⇒ 后端整个起不来（与缺依赖同族：桌面绿、移动端死）。运行时构造形式
  // `new RegExp('...\\p{...}')`（源码里是字符串转义 \\p）配合 try/catch 可降级，放行；
  // dist 编译产物里字面量保持单反斜杠 `\p{` —— 出现即 fail-fast。
  const punctReFiles = [];
  const scanPunct = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) { scanPunct(full); continue; }
      if (!name.endsWith('.js') || name.endsWith('.map')) continue;
      const code = fs.readFileSync(full, 'utf8');
      // 先剥块注释/行注释（dist 注释里常带 `\p{P}` 示例文案，2026-11-15 实报误报源）——
      // 粗粒度剥离对本闸够用：字符串里含 /* */ 的形态本仓 dist 无。
      const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      if (/(?<!\\)\\p\{/.test(stripped)) punctReFiles.push(path.relative(NODEJS_DIST, full));
    }
  };
  scanDirs.forEach(scanPunct);
  if (punctReFiles.length) {
    for (const f of punctReFiles) {
      error('内嵌后端存在 Unicode 属性转义正则字面量（\\p{...}，nodejs-mobile 老解析期必炸）: ' + f);
    }
    error('请改为运行时构造 new RegExp + try/catch 降级（参照 experience.ts PUNCT_RE / ontology-example.ts QUESTION_STRIP_RE）');
    process.exit(1);
  }
  log('Unicode 属性转义核对通过: 无字面量 \\p{...}');
}

// ── 步骤 4：生成启动入口 ──
log('=== 步骤 4: 生成启动入口 ===');
const indexJs = [
  '/**',
  ' * 言智移动端内嵌 Node.js 后端启动入口（由 build-mobile-server.cjs 生成，请勿手改）',
  ' * 运行于 Capawesome Capacitor-NodeJS 插件提供的 Node 运行时内。',
  ' */',
  "import path from 'node:path';",
  "import fs from 'node:fs';",
  "import { fileURLToPath, pathToFileURL } from 'node:url';",
  '',
  'const __dirname = path.dirname(fileURLToPath(import.meta.url));',
  '',
  '// 数据目录：优先用插件提供的可写目录；否则放到 nodejs-project 的**上一级**。',
  '// ★ 绝不能落在 __dirname（nodejs-project）内部：capacitor-nodejs 检测到 APK 更新',
  '//   （lastUpdateTime 变化）会 deleteRecursively(projectDir) 整树重拷（Nodejs.java:163），',
  '//   数据放里面 = 每次升级 APK 全部清零（2026-11-15 实报「内置数据都没了」的根因）。',
  "//   __dirname 的上级 = 插件 baseDir，不在删除树内，升级幸存；且该目录绝不打进 APK",
  '//   （见步骤 5 同步排除清单），否则升级后会拿到打包机上的陈旧库。',
  'const dataDir = process.env.NODEJS_MOBILE_DATA_DIR',
  '  || process.env.ANDROID_DATA_DIR',
  "  || path.join(path.resolve(__dirname, '..'), 'yan-zhi-data');",
  'fs.mkdirSync(dataDir, { recursive: true });',
  'process.env.DATA_DIR = dataDir;',
  '',
  '// 仅监听本机回环，供 WebView 访问',
  "process.env.PORT = process.env.PORT || '3001';",
  "process.env.HOST = '127.0.0.1';",
  '',
  '// 移动端模式标记：server 据此禁用桌面专属能力',
  "process.env.MOBILE_MODE = '1';",
  "process.env.YZ_PRODUCT_MODE = 'personal';",
  "process.env.DISABLE_PLAYWRIGHT = '1';",
  "process.env.DISABLE_COMPUTER_USE = '1';",
  '',
  '// ★ 移动端个人版：无需登录、无需激活码，使用独立的 personal.db。',
  '// 旧版内嵌后端漏设 YZ_PRODUCT_MODE 时把数据写进了 data.db；首次升级时迁移到 personal.db，避免用户数据丢失。',
  'try {',
  "  const legacyDb = path.join(dataDir, 'data.db');",
  "  const personalDb = path.join(dataDir, 'personal.db');",
  '  if (!fs.existsSync(personalDb) && fs.existsSync(legacyDb)) {',
  "    for (const suffix of ['', '-wal', '-shm']) {",
  '      const from = legacyDb + suffix;',
  '      if (fs.existsSync(from)) fs.renameSync(from, personalDb + suffix);',
  '    }',
  '  }',
  '} catch (err) {',
  "  console.warn('[mobile-server] 迁移旧数据库失败:', err);",
  '}',
  ...(process.env.YZ_BUILD_MODES
    ? [`process.env.YZ_BUILD_MODES = '${String(process.env.YZ_BUILD_MODES).replace(/'/g, "\\'")}';`]
    : []),
  // ★ 精简包（2026-11-16）：未选插件**连源码兜底注册也跳过**。
  //   必须写进 index.js（设备上跑的是这个文件，构建机的 env 传不过去）——
  //   否则目录裁掉了、插件却还在注册：包里「看起来有」、实际只有后端没界面。
  ...(process.env.YZ_BUILD_PLUGINS_EXCLUDED
    ? [`process.env.YZ_BUILD_PLUGINS_EXCLUDED = '${String(process.env.YZ_BUILD_PLUGINS_EXCLUDED).replace(/'/g, "\\'")}';`]
    : []),
  '',
  "console.log('[mobile-server] 数据目录:', dataDir);",
  "console.log('[mobile-server] 监听: http://127.0.0.1:' + process.env.PORT);",
  '',
  '// 启动 server（路径与 tsc rootDir=../.. 的输出结构一致）',
  'try {',
  "  await import(pathToFileURL(path.join(__dirname, 'dist', 'apps', 'server', 'src', 'index.js')).href);",
  '} catch (err) {',
  '  console.error(\'[mobile-server] 启动失败:\', err);',
  '  // ★ 绝不能 process.exit：capacitor-nodejs 的 Node 运行时与 Android App 同进程，',
  '  //   exit 会把整个 App 杀死（表现为安装后一启动就闪退）。',
  '  //   后端起不来时保持进程存活，WebView 壳照常打开并显示后端不可达的降级界面。',
  '  console.error(\'[mobile-server] 保持进程存活（不 exit），App 壳继续运行\');',
  '}',
  '',
].join('\n');
fs.writeFileSync(path.join(NODEJS_DIR, 'index.js'), indexJs);
log('已生成: ' + path.relative(ROOT, path.join(NODEJS_DIR, 'index.js')));

/** 删除手机内嵌后端中不会被执行、只增加安装包体积的产物。 */
function pruneMobileArtifacts(root) {
  let removedFiles = 0;
  let removedDirs = 0;
  let removedBytes = 0;
  const removeDir = (dir) => {
    const size = (() => {
      let total = 0;
      const walk = (current) => {
        if (!fs.existsSync(current)) return;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else total += fs.statSync(full).size;
        }
      };
      walk(dir);
      return total;
    })();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    removedDirs += 1;
    removedBytes += size;
  };
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    const builtinFrontend = /[\\/]plugins[\\/]builtin[\\/][^\\/]+[\\/]frontend$/i.test(dir);
    const builtinAssets = /[\\/]plugins[\\/]builtin[\\/][^\\/]+[\\/]assets$/i.test(dir);
    const typesDir = /[\\/]node_modules[\\/]@types$/i.test(dir);
    if (builtinFrontend || builtinAssets || typesDir) {
      removeDir(dir);
      return;
    }
    if (/[\\/]node_modules[\\/]sqlite-vec-[^\\/]+$/i.test(dir)) {
      removeDir(dir);
      return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(?:map|d\.ts)$/i.test(entry.name)) {
        removedBytes += fs.statSync(full).size;
        fs.rmSync(full, { force: true });
        removedFiles += 1;
      }
    }
  };
  walk(root);
  return { removedFiles, removedDirs, removedBytes };
}

// 必须从 NODEJS_DIR 根开始：npm install 后的第三方 node_modules 也在包内，
// 只扫 NODEJS_DIST 会漏掉依赖自带的 .map / .d.ts。
const prunedMobileArtifacts = pruneMobileArtifacts(NODEJS_DIR);
log(
  `已清理手机无用产物：文件 ${prunedMobileArtifacts.removedFiles} 个、`
  + `目录 ${prunedMobileArtifacts.removedDirs} 个（省 ${(prunedMobileArtifacts.removedBytes / 1048576).toFixed(1)} MB）`,
);

// ── 步骤 5：同步到 dist/nodejs/（Capacitor webDir=dist，插件按 nodeDir 加载）──
log('=== 步骤 5: 同步到 dist/nodejs ===');
const webNodejs = path.join(WEB_DIST, 'nodejs');
if (!fs.existsSync(WEB_DIST)) {
  error('未找到前端构建产物 ' + WEB_DIST + '，请先运行 vite build');
  process.exit(1);
}
if (fs.existsSync(webNodejs)) {
  fs.rmSync(webNodejs, { recursive: true, force: true });
}
// ★ 运行期数据/日志目录必须排除（2026-11-15 实报）：nodejs/yan-zhi-data 是打包机本地
//   跑 index.js 冒烟测试留下的库（10-25 版：1 平台 / 76 技能），打进去后设备升级 APK
//   会拿到这份陈旧库 ——「内置模型平台空 / 内置数据都没了」的直接来源之一。
copyRecursive(NODEJS_DIR, webNodejs, new Set(['yan-zhi-data', 'logs', '.smoke-data', '.smoke-data18', '.smoke-data18b']));
log('已同步: ' + path.relative(ROOT, webNodejs));

// ── 步骤 6：摘要 ──
log('=== 构建完成 ===');
const entry = path.join(webNodejs, 'dist', 'apps', 'server', 'src', 'index.js');
log('后端入口: ' + (fs.existsSync(entry) ? path.relative(ROOT, entry) : '缺失!'));
log('nodejs 工程: ' + path.relative(ROOT, webNodejs));
