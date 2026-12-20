const { spawn } = require('child_process');
const path = require('path');

const DEFAULT_ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
const DEFAULT_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';

const env = { ...process.env };
// CI 环境（GitHub Actions 等）直连 GitHub CDN 更快，不覆盖镜像；
// 本地开发环境默认用国内镜像加速（用户可通过 ELECTRON_MIRROR 覆盖）
const isCI = !!env.CI;
if (!env.ELECTRON_MIRROR && !isCI) {
  env.ELECTRON_MIRROR = DEFAULT_ELECTRON_MIRROR;
  console.log(`[electron-build] ELECTRON_MIRROR 未设置，使用默认: ${DEFAULT_ELECTRON_MIRROR}`);
}
if (!env.ELECTRON_BUILDER_BINARIES_MIRROR && !isCI) {
  env.ELECTRON_BUILDER_BINARIES_MIRROR = DEFAULT_BINARIES_MIRROR;
}

const { resolveArtifactSuffix, resolvePkgVersion, editionDirName, clearAppOutDirs } = require('./lib/pack-helpers.cjs');

env.YZ_ARTIFACT_SUFFIX = resolveArtifactSuffix({
  fromEnv: process.env.YZ_ARTIFACT_SUFFIX,
  editionJsonPath: path.join(__dirname, '..', 'edition.json'),
});
console.log(`[electron-build] 产物后缀: ${env.YZ_ARTIFACT_SUFFIX}`);

/**
 * 清理上一次构建残留的 appOutDir（win-unpacked 等）并打印处置提示。
 *
 * 清理逻辑本身在 lib/pack-helpers.cjs（可单测）；这里只负责呈现与退出码。
 * ★ 为什么是「报错退出」而不是「换个目录」：产物路径必须可预测。
 *   自动改到 dist-release-<时间戳> 会让产物散落多处（旧版行为），正是要避免的结果。
 */
function clearStaleAppOutDir(outputDir) {
  const { removed, failed } = clearAppOutDirs(outputDir);
  for (const p of removed) {
    console.log(`[electron-build] 已清理旧产物目录: ${path.basename(p)}`);
  }
  if (!failed.length) return;

  const first = failed[0];
  console.error('');
  console.error('========================================================');
  console.error(`  ✗ 无法清理旧产物目录（${first.code}）`);
  console.error(`    ${first.dir}`);
  console.error('--------------------------------------------------------');
  console.error('  常见原因：');
  console.error('    · 言智应用仍在运行（请彻底退出，含托盘图标）');
  console.error('    · 杀毒软件正在扫描上一轮产物（实时防护持有 app.asar 句柄）');
  console.error('    · 另有构建进程在跑（同一输出目录不能并发构建）');
  console.error('  处置（任选其一）：');
  console.error('    1) 彻底退出言智与其它构建终端后重跑');
  console.error('    2) 换输出目录：YZ_OUTPUT_DIR=dist-release-new node scripts/electron-build.cjs <config.yml>');
  console.error('    3) 给项目目录加杀软排除项，避免反复发生');
  console.error('========================================================');
  console.error('');
  process.exit(1);
}

if (!env.YZ_OUTPUT_DIR) {
  // 默认落到统一产物树（与 build-all-editions.cjs / package.cjs 同源，见 lib/pack-helpers.cjs）：
  //   dist-release/desktop/<档>/<版本>/，档取自产物后缀，版本取自 apps/desktop/package.json。
  const desktopVersion = resolvePkgVersion({ pkgPath: path.join(__dirname, '..', 'package.json') });
  env.YZ_OUTPUT_DIR = path.resolve(
    __dirname, '..', '..', '..',
    'dist-release', 'desktop', editionDirName(env.YZ_ARTIFACT_SUFFIX), desktopVersion,
  );
}

// 旧产物先清干净：清不掉就明确报错退出，**不静默改输出到 dist-release-<时间戳>**。
// 静默换目录 = 产物散落多处、用户找不到包（旧版行为）。
// 需要换目录请显式指定 YZ_OUTPUT_DIR，或用 build-all-editions.cjs 的 YZ_ALL_OUT_DIR 换产物根。
clearStaleAppOutDir(env.YZ_OUTPUT_DIR);
console.log(`[electron-build] 输出目录: ${env.YZ_OUTPUT_DIR}`);

const config = process.argv[2];
if (!config) {
  console.error('[electron-build] 用法: node scripts/electron-build.cjs <config.yml> [electron-builder 额外参数...]');
  process.exit(1);
}

const extraArgs = process.argv.slice(3);
const isMacBuild = config.includes('mac') || extraArgs.includes('--mac');
const isShellBuild = path.basename(config) === 'electron-builder.shell.yml';

if (isMacBuild && process.platform !== 'darwin') {
  console.error('');
  console.error('========================================================');
  console.error('  Mac 包必须在 macOS 上构建');
  console.error('--------------------------------------------------------');
  console.error('  原因:');
  console.error('    1. dmg 打包需要 macOS 原生工具 hdiutil');
  console.error('    2. better-sqlite3 原生模块需编译为 Mac Electron ABI');
  console.error('  解决方案:');
  console.error('    A. 在 Mac 机器上运行: pnpm electron:build:mac');
  console.error('    B. 用 GitHub Actions macOS runner（见 .github/workflows/）');
  console.error('    C. Windows 上跑 macOS 虚拟机（VMware/VirtualBox）');
  console.error('========================================================');
  console.error('');
  process.exit(1);
}

// electron-builder 的启动方式（★★ 2026-09-29 加固）：
//
// 原来直接 `spawn('pnpm', ['exec','electron-builder', ...])`，依赖 pnpm 生成的
// `node_modules/.bin/electron-builder` 链接。但**本机 pnpm 的 .bin 链接可能未生成**
// （实测 `apps/*/node_modules/.bin/` 全为空、root 只有 6 项 —— 与 tsc 同一类装包不完整），
// 于是报 `'electron-builder' 不是内部或外部命令` —— 看起来像"没装依赖"，
// 实际**包是完整的**（`.pnpm/electron-builder@x/node_modules/electron-builder/cli.js` 在）。
//
// → 改为：**优先 .bin**（正常环境走这条），**缺失时直接 node 调 cli.js**。
//   这条兜底比原来更稳：不依赖 shell PATH、也不依赖 pnpm 的 bin 链接。
const fs = require('fs');

/** 解析 electron-builder 的启动方式：{ cmd, argv } —— 找不到任何入口时返回 null */
function resolveElectronBuilder(desktopDir) {
  // ① 首选 .bin 直调（★ 2026-10-18 改）：本机没有独立 pnpm（只有 corepack 托管，
  //    `where pnpm` 为空），裸 spawn 'pnpm' 报「不是内部或外部命令」。
  //    .bin/electron-builder.cmd 是 pnpm install 生成的启动壳，直调它完全不需要 pnpm。
  //    注意：Node ≥18 spawn .cmd 必须 shell:true，否则 EINVAL（见下方 spawn 处）。
  const binCmd = path.join(desktopDir, 'node_modules', '.bin', 'electron-builder.cmd');
  if (process.platform === 'win32' && fs.existsSync(binCmd)) {
    return { cmd: binCmd, argv: [], via: '.bin/electron-builder.cmd 直调（不依赖 pnpm）' };
  }
  // ①' 非 Windows 且 .bin 存在 → 走 pnpm exec（原行为）
  const binLink = path.join(desktopDir, 'node_modules', '.bin', 'electron-builder');
  if (fs.existsSync(binLink)) {
    return { cmd: 'pnpm', argv: ['exec', 'electron-builder'], via: 'pnpm exec' };
  }
  // ② 兜底：直接把 cli.js 交给 node 跑。
  //    在 `.pnpm/` 里按名字找 —— 注意目录名带 peer 后缀（electron-builder@25.1.8_...），
  //    所以用前缀匹配而不是精确名。
  const pnpmDir = path.resolve(desktopDir, '..', '..', 'node_modules', '.pnpm');
  let cli = null;
  try {
    const hit = fs.readdirSync(pnpmDir).find((n) => n.startsWith('electron-builder@'));
    if (hit) {
      const p = path.join(pnpmDir, hit, 'node_modules', 'electron-builder', 'cli.js');
      if (fs.existsSync(p)) cli = p;
    }
  } catch { /* 目录不可读：交给下面报错 */ }
  if (cli) {
    return { cmd: process.execPath, argv: [cli], via: '直接 cli.js（.bin 链接缺失兜底）' };
  }
  return null;
}

const desktopDir = path.resolve(__dirname, '..');
const eb = resolveElectronBuilder(desktopDir);
if (!eb) {
  console.error('');
  console.error('========================================================');
  console.error('  ✗ 找不到 electron-builder（.bin 链接与 .pnpm 包内 cli.js 都不存在）');
  console.error('--------------------------------------------------------');
  console.error('  处置：在仓库根执行 pnpm install（确保 electron-builder 装上）');
  console.error('========================================================');
  console.error('');
  process.exit(1);
}
console.log(`[electron-build] 启动方式: ${eb.via}`);

// ★ 内置插件包（mode-pluginization P1/P5）：yml 的 extraResources 整体拷 apps/server/plugins/builtin，
//   目录缺失 = 打包直接失败。单档命令链（electron:build:*）不经 build-all-editions，
//   这里幂等补一次构建（build-plugins.mjs 自身增量：未变文件不重写）。YZ_SKIP_PLUGIN_BUILD=1 跳过。
//
//   ★ P5 选择集：只构建**选中**插件（build-plugins --plugins=），随后把未选目录移入
//     `<plugins>/.prune-hold/` 再交给 electron-builder —— build-plugins 刻意不删未选目录，
//     不 prune 就会把旧目录一起拷进"精简包"。打完（含失败/中断）在 finally 里移回来。
const repoRoot = path.resolve(desktopDir, '..', '..');
const BUILTIN_PLUGINS_DIR = path.join(repoRoot, 'apps', 'server', 'plugins', 'builtin');
const { loadCatalog, loadOptionalPlugins } = require('./lib/plugin-build-selection.cjs');
const { stageOptionalPlugins, removeStagedOptional } = require('./lib/optional-plugin-stage.cjs');
const { stagePythonRuntime, restorePythonRuntime } = require('./lib/python-runtime-stage.cjs');
const { stageAssets: stageSlimAssets, restoreAssets: restoreSlimAssets } = require(path.join(repoRoot, 'scripts', 'lib', 'slim-assets.cjs'));
const { buildIdentityArgs } = require(path.join(repoRoot, 'scripts', 'lib', 'mode-package.cjs'));

let EDITION_CONFIG = null;
if (!isShellBuild) {
  try {
    EDITION_CONFIG = JSON.parse(fs.readFileSync(path.join(desktopDir, 'edition.json'), 'utf8'));
  } catch { /* 未跑 set-edition 的旧链路按历史身份构建 */ }
}
const IDENTITY_ARGS = isShellBuild ? [] : buildIdentityArgs(EDITION_CONFIG?.identity);

// ★ 2026-12-20 单一客户端：本地个人版 / 本地企业版共用同一安装身份（com.yanzhi.desktop / yan-zhi /
//   %APPDATA%\yan-zhi，装企业版覆盖个人版、共享数据），不再用 productName 拆安装目录。
//   仅在 YZ_LOCAL_FLAVOR 下给「下载文件名」追加用途后缀以区分安装包，不动 full.yml 的默认名
//   （pro/lite 仍走 `${productName}-Setup-${version}-${arch}`，见 multi-user-package.test 的「无后缀」守门）。
const LOCAL_FLAVOR = String(process.env.YZ_LOCAL_FLAVOR || '').trim().toLowerCase();
const ARTIFACT_NAME_ARGS = [];
if (!isShellBuild && (LOCAL_FLAVOR === 'personal' || LOCAL_FLAVOR === 'enterprise')) {
  const localSuffix = LOCAL_FLAVOR === 'personal' ? 'local-personal' : 'local-enterprise';
  const artifactName = `yan-zhi-Setup-\${version}-\${arch}-${localSuffix}.\${ext}`;
  ARTIFACT_NAME_ARGS.push(
    `--config.artifactName=${artifactName}`,
    // full.yml 在 nsis 段也有 artifactName，会覆盖顶层配置；两处一起传才能生效。
    `--config.nsis.artifactName=${artifactName}`,
  );
}

/** 本次打包的插件选择集（逗号分隔 id）；null = 全量（不裁剪）。
 *
 * 优先级：YZ_BUILD_PLUGINS（build-all-editions / package.cjs 下发）> edition.json.plugins
 * （单档链路：set-edition 已按档位预设写入）。都没有 = 全量，行为与 P5 之前一致。 */
function resolvePluginsCsv() {
  if (isShellBuild) return null;
  const env = String(process.env.YZ_BUILD_PLUGINS || '').trim();
  if (env) return env.split(/[,\s]+/).filter(Boolean).join(',');
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'edition.json'), 'utf8'));
    if (Array.isArray(cfg.plugins) && cfg.plugins.length) return cfg.plugins.join(',');
  } catch { /* 未跑 set-edition → 全量 */ }
  return null;
}

const PLUGINS_CSV = resolvePluginsCsv();
const { spawnSync } = require('child_process');

/**
 * 单档打包结束后恢复全量模式表。
 *
 * prepare-edition-build 会把 build-modes.ts 裁成当前档位；不恢复会让后续开发/其他档位
 * 误用上一档的裁剪表。恢复发生在 electron-builder 进程退出后，不影响已经生成的安装包。
 */
let modeTableRestored = false;
function restoreModeTable() {
  if (modeTableRestored) return;
  modeTableRestored = true;
  const r = spawnSync(process.execPath, [
    path.join(repoRoot, 'scripts', 'select-modes.cjs'),
    '--restore',
  ], { cwd: desktopDir, stdio: 'ignore' });
  if (r.status !== 0) {
    console.warn('[electron-build] 警告：恢复全量模式表失败，请执行 node scripts/select-modes.cjs --restore');
  }
}
process.on('exit', restoreModeTable);

function runPluginStage(action, extraArgs = []) {
  const script = path.join(desktopDir, 'scripts', 'stage-plugins.mjs');
  const args = [script, action, `--root=${BUILTIN_PLUGINS_DIR}`, ...(PLUGINS_CSV ? [`--plugins=${PLUGINS_CSV}`] : []), ...extraArgs];
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  return r.status === 0;
}

if (!isShellBuild && !process.env.YZ_SKIP_PLUGIN_BUILD) {
  const buildArgs = [
    path.join(desktopDir, 'scripts', 'build-plugins.mjs'),
    PLUGINS_CSV ? `--plugins=${PLUGINS_CSV}` : '--all',
    '--out=' + BUILTIN_PLUGINS_DIR,
  ];
  if (process.env.YZ_SKIP_PLUGIN_FRONTEND !== '1') buildArgs.push('--with-frontend');
  const r = spawnSync(process.execPath, buildArgs, { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('[electron-build] 内置插件包构建失败（build-plugins.mjs）');
    process.exit(1);
  }
}

// ★ Python 运行时随 computer-use 插件裁剪（~400MB）：未选它时把 resources/python 与
//   python-tools 的内容移到 resources/.prune-hold/（留空壳给 extraResources），退出时移回。
//   build-all 已在循环前统一 stage/restore → 它下发 YZ_SKIP_PYTHON_STAGE=1 表示"父进程管"，这里不重复动。
const PYTHON_STAGE_MANAGED_BY_PARENT = process.env.YZ_SKIP_PYTHON_STAGE === '1';
if (!isShellBuild && !PYTHON_STAGE_MANAGED_BY_PARENT) {
  const keepPython = !PLUGINS_CSV || PLUGINS_CSV.split(',').includes('computer-use');
  stagePythonRuntime({
    resourcesDir: path.join(desktopDir, 'resources'),
    keep: keepPython,
    log: (m) => console.log(`[electron-build] ${m}`),
  });
  process.on('exit', () => {
    try {
      restorePythonRuntime({ resourcesDir: path.join(desktopDir, 'resources') });
    } catch (e) {
      console.error(`[electron-build] ✗ 恢复 Python 运行时失败（${e.message}），见 resources/.prune-hold/`);
    }
  });
}

// ★ 皮肤壁纸资源只属于 skins 插件。显式插件选择集不含 skins 时把 20MB 的
//   apps/server/assets/plugin-assets move-to-hold，避免 extraResources 整目录随包；
//   打包退出时恢复，开发工作区不受影响。
let pluginAssetsStaged = false;
function restorePluginAssets() {
  if (!pluginAssetsStaged) return;
  pluginAssetsStaged = false;
  const r = restoreSlimAssets({ log: (m) => console.log(`[electron-build] ${m}`) });
  if (r.failed.length) {
    console.error(`[electron-build] ✗ 恢复 plugin-assets 失败（${r.failed.length} 项）；请检查 tmp/slim-assets-hold`);
  }
}
process.on('exit', restorePluginAssets);
if (!isShellBuild && process.env.YZ_SKIP_PLUGIN_ASSETS_STAGE !== '1') {
  const pluginIds = PLUGINS_CSV ? PLUGINS_CSV.split(',') : null;
  const keepPluginAssets = !pluginIds || pluginIds.includes('skins');
  if (!keepPluginAssets) {
    try {
      stageSlimAssets({
        stage: [{ id: 'plugin-assets', path: 'apps/server/assets/plugin-assets' }],
        log: (m) => console.log(`[electron-build] ${m}`),
      });
      pluginAssetsStaged = true;
    } catch (e) {
      console.error(`[electron-build] 插件皮肤资源暂存失败: ${e.message}`);
      process.exit(1);
    }
  }
}

// 游戏工作室运行时已停止随包（自研改造，见 tasks/game-studio-self-developed/plan.md），
// 原第三方 OpenGame runtime 的 stage/restore 逻辑随之移除。

/** 暂存状态：prune 成功后置 true，退出前必须 restore（崩溃/中断也走 process.on('exit')）。 */
let pluginsStaged = false;
function restorePlugins() {
  if (!pluginsStaged) return;
  pluginsStaged = false;
  if (!runPluginStage('restore')) {
    console.error('[electron-build] ✗ 恢复被暂存的内置插件目录失败');
    console.error(`  手动恢复: node apps/desktop/scripts/stage-plugins.mjs restore --root=${BUILTIN_PLUGINS_DIR}`);
  }
}
process.on('exit', restorePlugins);

/** 可选插件（plugins/optional/*）临时副本：打包前拷进 builtin，退出前删掉。 */
let optionalStagedIds = [];
function cleanupOptionalPlugins() {
  if (!optionalStagedIds.length) return;
  const ids = optionalStagedIds;
  optionalStagedIds = [];
  try {
    removeStagedOptional({ root: BUILTIN_PLUGINS_DIR, ids, log: (m) => console.log(`[electron-build] ${m}`) });
  } catch (e) {
    console.error(`[electron-build] ✗ 清理可选插件临时副本失败（${e.message}）：${ids.join(', ')}`);
  }
}
process.on('exit', cleanupOptionalPlugins);

/** 把选中的可选插件原样拷进 builtin（全量构建不碰：那边根本没有可选插件 id）。 */
function stageOptionalForBuild() {
  if (!PLUGINS_CSV) return;
  const optional = loadOptionalPlugins();
  if (!optional.length) return;
  const r = stageOptionalPlugins({
    root: BUILTIN_PLUGINS_DIR,
    optional,
    selected: PLUGINS_CSV.split(','),
    log: (m) => console.log(`[electron-build] ${m}`),
  });
  optionalStagedIds = r.copied;
}

// ★ 可选插件先就位再 prune：它们不在 catalog 里，build-plugins 不会构建它们；
//   只有先拷进 builtin，prune/verify 才会把它们当"选中"保留，extraResources 才会拷进包。
if (!isShellBuild) stageOptionalForBuild();

if (!isShellBuild && !process.env.YZ_SKIP_PLUGIN_PRUNE) {
  if (!runPluginStage('prune')) {
    console.error('[electron-build] 内置插件目录暂存（prune）失败');
    process.exit(1);
  }
  pluginsStaged = true;
  // 目录状态断言（不含产物文本扫：多档构建的前端产物是各档并集，逐档扫会误报 ——
  // 文本泄漏断言由 build-all-editions 在并集选择集上做一次，见 verify-plugin-prune）。
  if (!runPluginStage('verify')) {
    console.error('[electron-build] 内置插件目录与选择集不一致（prune 后仍缺件/残留）');
    process.exit(1);
  }
  const catalog = loadCatalog();
  console.log(
    `[electron-build] 内置插件选择集: ${PLUGINS_CSV || '全量'}（catalog 共 ${Object.keys(catalog.plugins).length} 个，` +
      `未选已移入 ${path.basename(path.dirname(BUILTIN_PLUGINS_DIR))}/.prune-hold/）`,
  );
}

const args = [...eb.argv, '--config', config, ...IDENTITY_ARGS, ...ARTIFACT_NAME_ARGS, ...extraArgs, '--publish', 'never'];
const child = spawn(eb.cmd, args, {
  stdio: 'inherit',
  env,
  // pnpm / .cmd 需要 shell（.cmd 直调在 Node ≥18 无 shell 会 EINVAL）；直调 node + cli.js 则不需要。
  shell: eb.cmd === 'pnpm' || eb.cmd.endsWith('.cmd'),
});

child.on('exit', (code) => {
  restorePlugins();
  process.exit(code ?? 1);
});
child.on('error', (e) => {
  console.error('[electron-build] 启动 electron-builder 失败:', e && e.message);
  restorePlugins();
  process.exit(1);
});
