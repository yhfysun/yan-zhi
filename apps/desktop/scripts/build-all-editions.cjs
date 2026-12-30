#!/usr/bin/env node
/**
 * 一次构建三档包（lite / basic / pro），三档**统一输出到同一个目录**。
 *
 * 为什么要单独一个脚本：三档共用同一份源码与同一份 yml，差异只在
 * `edition.json`（构建档 + 预置码档）与产物名后缀。逐个手跑三条命令不仅繁琐，
 * 还容易漏跑某一步导致「edition.json 还停在上一次的档位」——
 * 那会打出产物名与实际档位不一致的包（后缀写 -lite、里面却是 basic），
 * 是最难查的一类错。这里串行跑完整链路，每档之间强制重写 edition.json。
 *
 * ★★ 为什么必须「逐档重编」—— 这是本脚本存在的根本原因，也是最反直觉的一点：
 *   `edition.json` 被登记在 yml 的 `files:` 段里，会被**打进 app.asar 内部**；
 *   main.cjs 用 `path.join(__dirname, 'edition.json')` 读它（__dirname 即 asar 内路径）。
 *   因此档位是**编译期固化的**，不是运行时外壳读配置。
 *   想「编一次源码 → 复用作三个档位壳」在当前架构下**做不到**：
 *   逐个拷贝改 app.asar 需要重写 asar 打包/校验/签名，比直接重跑一遍
 *   electron-builder（约 3 分钟/档）更慢也更脆。
 *   ⇒ 结论：三档 = 三次完整 electron-builder 调用，别无捷径。
 *
 * 为什么串行而不是并行：三档都写同一个 `edition.json` 与同一个输出目录，
 * 并行会互相覆盖。加锁不如串行简单可靠。
 *
 * ★ 三档各自独立目录（dist-release/desktop/<档>/<版本>/）：安装包名带档位后缀
 *   （-lite / -basic / -pro），目录与目录之间互不复用任何文件；
 *   同档重跑时会被复用/需清空的只有 electron-builder 的 appOutDir（`win-unpacked/`），
 *   所以每档构建前显式清掉它。
 *
 * ★ 清理失败怎么办（残留进程 / 杀软扫描持有 app.asar → EBUSY）：**明确报错并给出处置步骤**，
 *   不静默改用时间戳目录 —— 静默换目录会把产物散到多个目录，正是本脚本要避免的结果。
 *   每档天生写独立目录（dist-release/desktop/<档>/<版本>/），档与档互不干扰；
 *   同档重跑被旧产物锁住时，用 YZ_ALL_OUT_DIR 换产物根目录绕开。
 *
 * 用法：
 *   node scripts/build-all-editions.cjs              # 三档全出
 *   node scripts/build-all-editions.cjs pro          # 只出指定档（最常用）
 *   node scripts/build-all-editions.cjs lite pro     # 只出指定多档
 *   YZ_ALL_OUT_DIR=out-x node scripts/build-all-editions.cjs   # 换产物根目录（绕 EBUSY 锁）
 *
 * 产物目录（统一树，路径定义在 lib/pack-helpers.cjs，单一真相源）：
 *   dist-release/desktop/<档>/<版本>/    ← 每档独立目录，安装包与 win-unpacked/ 并列
 *   （版本取自 apps/desktop/package.json）
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
  ALL_EDITIONS,
  EDITION_CONFIG,
  EDITION_LABEL,
  DEFAULT_RELEASE_ROOT,
  artifactSuffixFor,
  checkOutputDirReady,
  clearAppOutDirs,
  parseEditionsArgv,
  outDirForEdition,
  outDirForPackageTarget,
  resolvePkgVersion,
  resolvePnpm,
} = require('./lib/pack-helpers.cjs');

const { editions, separate, invalid } = parseEditionsArgv(process.argv.slice(2));

if (invalid.length) {
  console.error(`[build-all] 未知档位: ${invalid.join(', ')}（可选: ${ALL_EDITIONS.join(' / ')}）`);
  process.exit(1);
}

// ★ --separate 曾表示「每档写独立目录」；现在每档天生独立目录，该旗标只是向后兼容的 no-op。
if (separate) {
  console.log('[build-all] --separate 已是默认行为（每档写 dist-release/desktop/<档>/<版本>/），忽略。');
}

const desktopDir = path.join(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'sync-yanzhi-icons.cjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
});
const {
  parseModesArg,
} = require(path.join(repoRoot, 'scripts', 'lib', 'mode-build.cjs'));
// ★ P5：插件选择集（唯一解析口，office 锁定 / requires 闭包 / 非法报错）
const {
  loadCatalog: loadPluginCatalog,
  loadModesCatalog,
  loadOptionalPlugins,
  selectionFromEnv,
  unionPresets,
  resolveBuildModes,
} = require(path.join(desktopDir, 'scripts', 'lib', 'plugin-build-selection.cjs'));
const { stageOptionalPlugins, removeStagedOptional } = require(path.join(desktopDir, 'scripts', 'lib', 'optional-plugin-stage.cjs'));
const { stagePythonRuntime, restorePythonRuntime } = require(path.join(desktopDir, 'scripts', 'lib', 'python-runtime-stage.cjs'));
const { pruneDistAssets, verifyDistPruned } = require(path.join(repoRoot, 'scripts', 'lib', 'slim-assets.cjs'));
const { frontendPluginSelectionForPackage } = require(path.join(repoRoot, 'scripts', 'lib', 'mode-package.cjs'));
// ★ 宠物资源选择集（--pets）：与插件/模式正交，环境变量原样透传给 vite（apps/desktop/vite.config.ts
//   按它替换 pet-assets 模块并删 dist/vrm 未选项）。这里只做**早失败**校验 + 打印。
const { loadPetCatalog, resolvePetSelection } = require(path.join(repoRoot, 'scripts', 'lib', 'pet-selection.cjs'));
const PET_SELECTION = (() => {
  try {
    return resolvePetSelection({ catalog: loadPetCatalog(), pets: process.env.YZ_BUILD_PETS ?? null });
  } catch (e) {
    console.error(`[build-all] --pets 非法: ${e.message}`);
    process.exit(1);
  }
})();
if (process.env.YZ_BUILD_PETS !== undefined) {
  console.log(
    `[build-all] 宠物资源: ${PET_SELECTION.ids.length ? PET_SELECTION.ids.join(', ') : '(无 —— 入口降级隐藏)'}`,
  );
}

const CONFIG = EDITION_CONFIG;
const LABEL = EDITION_LABEL;

/**
 * 产物根目录（默认 dist-release/），可用 YZ_ALL_OUT_DIR 覆盖 ——
 * 用途：旧产物被句柄持有（EBUSY）清不掉时，换个根目录绕开，无需等锁释放。
 */
const OUT_ROOT = process.env.YZ_ALL_OUT_DIR || DEFAULT_RELEASE_ROOT;
/** 桌面版本号（apps/desktop/package.json），目录路径的 <版本> 段。 */
const DESKTOP_VERSION = resolvePkgVersion({ pkgPath: path.join(desktopDir, 'package.json') });

const rel = (p) => path.relative(repoRoot, p) || p;

function run(cmd, args, extraEnv) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const useShell = process.platform === 'win32';
  // shell:true 时 node 只是空格拼接命令行，不做引号转义
  // → execPath 含空格（C:\Program Files\nodejs）会被 cmd 截断成 'C:\Program'
  const q = (s) => (useShell && /\s/.test(s) ? `"${s}"` : s);
  execFileSync(q(cmd), args.map(q), {
    cwd: desktopDir,
    stdio: 'inherit',
    shell: useShell,
    env: { ...process.env, ...(extraEnv || {}) },
  });
}

/** 清理上一档留下的 appOutDir；失败时明确报错并给出处置步骤（不静默换目录）。 */
function clearOutputDir(outDir) {
  const { removed, failed } = clearAppOutDirs(outDir);
  for (const p of removed) {
    console.log(`[build-all] 已清理 ${rel(p)}`);
  }
  if (!failed.length) return;

  const first = failed[0];
  console.error('');
  console.error('========================================================');
  console.error(`  ✗ 无法清理 ${rel(first.dir)}  （${first.code}）`);
  console.error('--------------------------------------------------------');
  console.error('  常见原因：');
  console.error('    · 言智应用仍在运行（请彻底退出，含托盘图标）');
  console.error('    · 杀毒软件正在扫描上一轮产物（实时防护持有 app.asar 句柄）');
  console.error('    · 另有构建进程在跑（同一输出目录不能并发构建）');
  console.error('  处置（任选其一）：');
  console.error('    1) 彻底退出言智与其它构建终端后重跑本脚本');
  console.error(`    2) 换产物根目录：YZ_ALL_OUT_DIR=${OUT_ROOT}-new node scripts/build-all-editions.cjs`);
  console.error('========================================================');
  console.error('');
  throw new Error(`清理失败: ${first.dir}`);
}

/**
 * 前置体检 + **内置 Python 运行时自动生成**。
 *
 * ★★ 2026-09-30 用户拍板「自动生成」：此前 `resources/python` / `python-tools` 缺失时
 *   只打警告、构建照常成功 → 成品静默少能力（`python_*` 工具回退系统 python，
 *   用户机器没装就直接不可用）。现在改为**缺失即自动生成**，不再静默降级：
 *     · `python-tools`（随包脚本，轻量）缺失 → 必生成；
 *     · `python`（解释器，~400MB）缺失 → 默认生成；
 *       网络不可达等无法生成时**明确报错**（而不是继续打出一个能力残缺的包）；
 *       确需跳过（如离线环境已有系统 Python）用 `YZ_SKIP_PYTHON_RUNTIME=1` 显式声明。
 *   ★ 生成失败**不静默**：这正对应 issues/打包前置资源缺失静默降级-20260919.md 的核心诉求。
 */
/**
 * 目录内容哈希：所有文件的相对路径 + 内容（与 python-runtime.ts 的版本戳同思路）。
 * 仅用于随包脚本体积（KB 级），全量读文件成本可忽略。
 */
function dirHash(dir) {
  const h = crypto.createHash('sha1');
  const walk = (d, pre) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp, `${pre}${e.name}/`);
      else {
        h.update(`${pre}${e.name}\0`);
        h.update(fs.readFileSync(fp));
      }
    }
  };
  walk(dir, '');
  return h.digest('hex');
}

/**
 * @param {boolean} [keepPython] 本次选择集是否带 computer-use（它的 extraResources 拥有 python 运行时）。
 *   false 时**不生成也不要求**这两个目录：打包前会把内容裁到暂存区（留空壳给 extraResources），
 *   成品里的 python 类工具回退系统 python —— 这是选择集语义，不是静默降级。
 */
function preflight(keepPython = true) {
  if (!keepPython) {
    console.log('');
    console.log('  内置 Python 运行时：本次未选 computer-use → **不随包**（工具回退系统 python）');
  }
  const pyDir = path.join(desktopDir, 'resources', 'python');
  const toolsDir = path.join(desktopDir, 'resources', 'python-tools');
  const hasPython = fs.existsSync(pyDir);
  // ★ 随包脚本不能只查目录存在（2026-10-09 实测踩坑）：本地 resources/python-tools 是
  //   上次 build 的**陈旧快照**，新加的 novel_tuiwen 不在里面，而目录存在 → 旧判据放行
  //   → 静默打出缺工具的包。改为**内容哈希比对**：与源头
  //   packages/core/src/tool/builtin/python-scripts 逐文件（相对路径+内容）算哈希，
  //   不一致即视为缺失 → 触发 build-python-runtime 重同步（python 已存在时走快路径，
  //   只 copyScripts，秒级）。这同时覆盖两类问题：目录缺 / 文件内容旧。
  const srcScriptsDir = path.join(repoRoot, 'packages', 'core', 'src', 'tool', 'builtin', 'python-scripts');
  const toolsStale = fs.existsSync(toolsDir)
    && fs.existsSync(srcScriptsDir)
    && dirHash(srcScriptsDir) !== dirHash(toolsDir);
  const hasTools = fs.existsSync(toolsDir) && !toolsStale;

  if (keepPython && (!hasPython || !hasTools)) {
    const skip = process.env.YZ_SKIP_PYTHON_RUNTIME === '1';
    if (skip) {
      console.warn('');
      console.warn('==================================================================');
      console.warn('  ⚠ 已按 YZ_SKIP_PYTHON_RUNTIME=1 **显式跳过**内置 Python 运行时');
      console.warn('    → 本次成品不含内置 Python，python 类工具将回退系统 python');
      console.warn('    （这是显式声明，非静默降级）');
      console.warn('==================================================================');
    } else {
      console.log('');
      console.log('==================================================================');
      console.log('  内置 Python 运行时缺失/过期 → **自动同步**（解释器已存在时仅同步脚本，秒级）');
      console.log(`    · ${hasPython ? '✓ 解释器已存在' : '✗ 解释器缺失'}`);
      console.log(`    · ${fs.existsSync(toolsDir) ? (toolsStale ? '✗ 随包脚本与源不一致（陈旧快照）' : '✓ 随包脚本一致') : '✗ 随包脚本缺失'}`);
      console.log('  如需跳过（离线/自带系统 Python）: YZ_SKIP_PYTHON_RUNTIME=1 重新运行');
      console.log('==================================================================');
      // ★ 生成失败必须中断：否则会打出"看着成功、实则缺能力"的包（本 issue 的原始病灶）
      run(process.execPath, [path.join(repoRoot, 'scripts', 'build-python-runtime.mjs')]);
      console.log('  ✓ 内置 Python 运行时已生成');
    }
  }

  const warn = [];
  if (!fs.existsSync(path.join(repoRoot, 'assets', 'icons', 'icon.ico'))) {
    warn.push('assets/icons/icon.ico 不存在 → 安装包图标将退化为 Electron 默认图标。');
  }
  if (warn.length) {
    console.warn('');
    console.warn('========================================================');
    console.warn('  ⚠ 前置检查提示（不影响出包，但成品会缺相应能力）');
    console.warn('--------------------------------------------------------');
    for (const w of warn) console.warn('  · ' + w);
    console.warn('========================================================');
  }
}

// ① 开工前先探输出目录：被占用的 appOutDir 能提前几十秒发现，
//    不必等到 electron-builder 删文件时才炸（那时错误信息看不出是锁）。

/**
 * 本次构建的产物后缀 —— 目录名与安装包名都由它派生，**必须在打包前就定下来**
 * （预检、清目录、set-edition、electron-build 四处用同一个值，不能各算各的）。
 *
 * 优先级：YZ_ARTIFACT_NAME（package.cjs --name）> YZ_ARTIFACT_SUFFIX > 模式短码 > 纯档位。
 * 一次构建多档时 `--name` 追加档位名，否则三档会抢同一个文件名。
 */
function assertProductModeMatchesSuffix(suffix) {
  const mode = String(process.env.YZ_PRODUCT_MODE || 'enterprise').trim().toLowerCase();
  if (suffix.includes('local-enterprise') && mode !== 'enterprise') {
    throw new Error(`产物后缀 ${suffix} 要求 YZ_PRODUCT_MODE=enterprise，当前为 ${mode}（企业版包会连错库）`);
  }
  if (suffix.includes('local-personal') && mode !== 'personal') {
    throw new Error(`产物后缀 ${suffix} 要求 YZ_PRODUCT_MODE=personal，当前为 ${mode}`);
  }
}

function suffixFor(edition) {
  const packageMode = String(process.env.YZ_PACKAGE_MODE || '').trim();
  if (packageMode) return `-${packageMode}`;
  const customName = process.env.YZ_ARTIFACT_NAME
    ? (editions.length > 1 ? `${process.env.YZ_ARTIFACT_NAME}-${edition}` : process.env.YZ_ARTIFACT_NAME)
    : null;
  const suffix = artifactSuffixFor({
    edition,
    modes: parseModesArg(process.env.YZ_BUILD_MODES),
    override: customName || process.env.YZ_ARTIFACT_SUFFIX,
  });
  assertProductModeMatchesSuffix(suffix);
  return suffix;
}

function outDirFor(edition) {
  const packageMode = String(process.env.YZ_PACKAGE_MODE || '').trim();
  if (packageMode) {
    return outDirForPackageTarget(packageMode, {
      repoRoot,
      version: DESKTOP_VERSION,
      outRoot: OUT_ROOT,
    });
  }
  // 目录只按档位分（dist-release/desktop/<档>/<版本>/），不同模式/命名的区分靠**安装包名**，
  // 不再为每个后缀建一个目录 —— 产物集中在一处，用户找包更省事。
  return outDirForEdition(edition, { repoRoot, version: DESKTOP_VERSION, outRoot: OUT_ROOT });
}

console.log('=== [1/3] 检查输出目录可写性 ===');
for (const edition of editions) {
  const outDir = outDirFor(edition);
  const { ok, blockers } = checkOutputDirReady(outDir);
  if (!ok) {
    console.error('');
    console.error('========================================================');
    console.error(`  ✗ 输出目录里的旧产物无法清理（${blockers[0].code}）`);
    console.error(`    ${rel(blockers[0].dir)}`);
    console.error('--------------------------------------------------------');
    console.error('  常见原因：');
    console.error('    · 言智应用仍在运行（请彻底退出，含托盘图标）');
    console.error('    · 杀毒软件正在扫描上一轮产物（实时防护持有 app.asar 句柄）');
    console.error('    · 另有构建进程在跑（同一输出目录不能并发构建）');
    console.error('  处置（任选其一）：');
    console.error('    1) 彻底退出言智与其它构建终端后重跑本脚本');
    console.error(`    2) 换产物根目录：YZ_ALL_OUT_DIR=${OUT_ROOT}-new node scripts/build-all-editions.cjs`);
    console.error('========================================================');
    console.error('');
    process.exit(1);
  }
  console.log(`  ✓ ${rel(outDir)} 就绪`);
}

/**
 * 本次编译的插件选择集与模式集合。
 *
 * 插件：YZ_BUILD_PLUGINS（package.cjs --plugins 下发）> 本次各档 catalog.editionPresets 的并集。
 * 模式：YZ_BUILD_MODES（--modes 或 package 派生）> 由插件选择集推导（modeKey），
 *       保证「前端裁到哪 → 后端只注册哪些」同源。
 * ★ 多档同跑取并集：vite 只编一次、插件包也只构建一次，一份产物服务本次所有档；
 *   逐档真正的内容裁剪在 electron-build 里做（按该档预设 prune，打完 restore）。
 */
const PLUGIN_CATALOG = loadPluginCatalog();
const MODES_CATALOG = loadModesCatalog();
const OPTIONAL_PLUGINS = loadOptionalPlugins();
const EXPLICIT_PLUGINS = selectionFromEnv().plugins;
const BUILD_PLUGINS_UNION = EXPLICIT_PLUGINS || unionPresets(PLUGIN_CATALOG, editions);
/** Python 运行时（~400MB）归 computer-use 插件所有：未选它就不生成、不随包。 */
const KEEP_PYTHON = BUILD_PLUGINS_UNION.includes('computer-use');
// 游戏工作室（game-studio）插件模式保留在 Pro 选择集，但其第三方 OpenGame 运行时
// 已停止随包（自研改造，见 tasks/game-studio-self-developed/plan.md）。

function resolveBuildModesCsv() {
  const explicit = parseModesArg(process.env.YZ_BUILD_MODES);
  return resolveBuildModes({
    pluginsCatalog: PLUGIN_CATALOG,
    pluginIds: BUILD_PLUGINS_UNION,
    editions,
    modesCatalog: MODES_CATALOG,
    explicitModes: explicit,
  }).join(',');
}

const BUILD_MODES_CSV = resolveBuildModesCsv();
const SELECTED_BUILD_MODES = new Set(BUILD_MODES_CSV.split(',').map((s) => s.trim()).filter(Boolean));
const FRONTEND_PLUGIN_SELECTION = frontendPluginSelectionForPackage({
  target: String(process.env.YZ_PACKAGE_MODE || '').trim() || null,
  modes: BUILD_MODES_CSV.split(','),
  plugins: BUILD_PLUGINS_UNION,
  modesCatalog: MODES_CATALOG,
  pluginCatalog: PLUGIN_CATALOG,
});

/** 只属于单一模式的大体积 publicDir 资源；未选对应模式时从 dist 剪除。 */
const MODE_PUBLIC_ASSETS = [
  { id: 'design-studio', public: 'design-studio', modes: ['design-studio'] },
  { id: 'visual-learning', public: 'visual-learning', modes: ['visual-learning'] },
  { id: 'phonics-audio', public: 'phonics-audio', modes: ['learning'] },
];

function pruneUnselectedModePublicAssets() {
  const assets = MODE_PUBLIC_ASSETS.filter((a) => !a.modes.some((m) => SELECTED_BUILD_MODES.has(m)));
  if (!assets.length) return;
  const distDir = path.join(desktopDir, 'dist');
  const pruned = pruneDistAssets({
    distDirs: [distDir],
    assets,
    log: (m) => console.log(`[build-all] ${m}`),
  });
  const leftover = verifyDistPruned({ distDirs: [distDir], assets });
  if (leftover.length) {
    throw new Error(`未选模式静态资源仍在前端产物: ${leftover.join(', ')}`);
  }
  console.log(
    `[build-all] 已剪除未选模式静态资源 ${pruned.removed.length} 项（${(pruned.bytes / 1048576).toFixed(1)} MB）`,
  );
}

/** 某档的插件选择集：显式选择（本次所有档同一份）> 该档预设。 */
function pluginsCsvFor(edition) {
  return (EXPLICIT_PLUGINS || unionPresets(PLUGIN_CATALOG, [edition])).join(',');
}

const BUILTIN_PLUGINS_DIR = path.join(repoRoot, 'apps', 'server', 'plugins', 'builtin');
const STAGE_PLUGINS_SCRIPT = path.join(desktopDir, 'scripts', 'stage-plugins.mjs');

/** 把内置插件目录裁到本次选择集（未选移入 .prune-hold/），并在结束时恢复。 */
function stagePlugins(action) {
  run(process.execPath, [STAGE_PLUGINS_SCRIPT, action, `--root=${BUILTIN_PLUGINS_DIR}`, `--plugins=${BUILD_PLUGINS_UNION.join(',')}`]);
}
let pluginsStaged = false;
function restoreStagedPlugins() {
  if (!pluginsStaged) return;
  pluginsStaged = false;
  try {
    stagePlugins('restore');
  } catch {
    console.warn('[build-all] 警告：恢复被暂存的内置插件目录失败，请手动执行 node apps/desktop/scripts/stage-plugins.mjs restore');
  }
}
process.on('exit', restoreStagedPlugins);

/** 本次拷进 builtin 的可选插件 id（打完必须删 —— 它们是拷贝出来的构建输入，不是产物）。 */
let optionalStagedIds = [];
function restoreOptionalPlugins() {
  if (!optionalStagedIds.length) return;
  const ids = optionalStagedIds;
  optionalStagedIds = [];
  try {
    removeStagedOptional({ root: BUILTIN_PLUGINS_DIR, ids, log: (m) => console.log(`[build-all] ${m}`) });
  } catch (e) {
    console.warn(`[build-all] 警告：清理可选插件临时副本失败（${e.message}），请手动删除 apps/server/plugins/builtin 下的 ${ids.join(', ')}`);
  }
}
process.on('exit', restoreOptionalPlugins);

/** Python 运行时裁剪的恢复（未选 computer-use 时内容在 resources/.prune-hold/）。 */
function restorePython() {
  try {
    restorePythonRuntime({ resourcesDir: path.join(desktopDir, 'resources'), log: (m) => console.log(`[build-all] ${m}`) });
  } catch (e) {
    console.warn(`[build-all] 警告：恢复 Python 运行时失败（${e.message}），请手动执行 restore（resources/.prune-hold/）`);
  }
}
process.on('exit', restorePython);

/** 打包结束（含异常退出）恢复全量生成表，避免把裁剪后的表留在工作区。 */
let modeTableRestored = false;
function restoreModeTable() {
  if (modeTableRestored) return;
  modeTableRestored = true;
  try {
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'select-modes.cjs'), '--restore'], {
      cwd: desktopDir,
      stdio: 'ignore',
    });
  } catch {
    console.warn('[build-all] 警告：恢复全量模式表失败，请手动执行 node scripts/select-modes.cjs --restore');
  }
}
process.on('exit', restoreModeTable);

// ② 后端与前端只编一次：本次所有档共用同一份源码产物（模式集合见 BUILD_MODES_CSV）。
//    注意：这里「只编一次」省的是 tsc + vite（源码产物），
//    electron-builder 仍需**逐档各跑一次**（edition.json 打进 asar，档位是编译期固化的）。
console.log('\n=== [2/3] 编译后端与前端（源码产物共用，只跑一次）===');
console.log(`[build-all] 编译模式: ${BUILD_MODES_CSV}`);
console.log(`[build-all] 内置插件: ${BUILD_PLUGINS_UNION.join(', ')}（未选 ${Object.keys(PLUGIN_CATALOG.plugins).length - BUILD_PLUGINS_UNION.filter((id) => PLUGIN_CATALOG.plugins[id]).length} 个）`);
if (OPTIONAL_PLUGINS.length) {
  const picked = OPTIONAL_PLUGINS.filter((p) => BUILD_PLUGINS_UNION.includes(p.id)).map((p) => `${p.id}（${p.label}）`);
  console.log(`[build-all] 可后装插件: ${picked.length ? picked.join(', ') : '未选'}`);
}
preflight(KEEP_PYTHON);
// ★ 先写前端生成表：路由/插件视图表只包含选中模式与选中插件，vite 才不会产出未选部分的 chunk。
const selectModeArgs = [
  path.join(repoRoot, 'scripts', 'select-modes.cjs'),
  `--modes=${BUILD_MODES_CSV}`,
  `--plugins=${(FRONTEND_PLUGIN_SELECTION.ids || BUILD_PLUGINS_UNION).join(',')}`,
];
if (FRONTEND_PLUGIN_SELECTION.exact) selectModeArgs.push('--exact-plugins');
run(process.execPath, selectModeArgs);
// ★ 不裸 spawn 'pnpm'：本机三套 node 都只有 corepack、没有独立 pnpm（where pnpm 为空），
//   裸调报「'pnpm' 不是内部或外部命令」。解析逻辑收口在 pack-helpers.resolvePnpm。
const pnpm = resolvePnpm(['--filter', '@yan-zhi/server', 'build']);
console.log(`[build-all] pnpm 启动方式: ${pnpm.via}`);
run(pnpm.cmd, pnpm.argv, pnpm.extraEnv);
// 直接用包内 vite 可执行文件：不依赖 shell PATH，也不会像 npx 那样在受限网络下回源探测。
run(process.execPath, [path.join(desktopDir, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);
pruneUnselectedModePublicAssets();
// ★ 泄漏断言必须在 electron-builder 之前：裁剪被破坏时立刻失败，
//   而不是打出一个「名字精简、内容全量」的包。
run(process.execPath, [path.join(repoRoot, 'scripts', 'verify-mode-prune.cjs')]);
// ★ 内置插件包（mode-pluginization P1/P5）：把选择集里的插件构建成 plugins/builtin/<id>/
//   （只构建选中；未选目录**不删**，下面 prune 移到 .prune-hold/ 再交给 electron-builder）。
const pluginBuildArgs = [
  path.join(desktopDir, 'scripts', 'build-plugins.mjs'),
  `--plugins=${BUILD_PLUGINS_UNION.join(',')}`,
];
if (process.env.YZ_SKIP_PLUGIN_FRONTEND !== '1') pluginBuildArgs.push('--with-frontend');
pluginBuildArgs.push('--out=' + BUILTIN_PLUGINS_DIR);
run(process.execPath, pluginBuildArgs);
// ★ 可选插件（plugins/optional/*，点名才带）：打包前原样拷进 builtin，与内置插件同一条裁剪/拷贝链路。
//   未选的旧副本在这里被清掉；本次拷进去的 id 记下来，打完（含崩溃）删掉。
const optionalStage = stageOptionalPlugins({
  root: BUILTIN_PLUGINS_DIR,
  optional: OPTIONAL_PLUGINS,
  selected: BUILD_PLUGINS_UNION,
  log: (m) => console.log(`[build-all] ${m}`),
});
optionalStagedIds = optionalStage.copied;
// ★ 裁剪泄漏断言必须在 electron-builder 之前、且用**本次构建的并集选择集**：
//   前端产物一份服务所有档，逐档扫描会误报（低档包里当然有高档的 chunk）。
stagePlugins('prune');
pluginsStaged = true;
run(process.execPath, [
  path.join(repoRoot, 'scripts', 'verify-plugin-prune.cjs'),
  `--plugins=${BUILD_PLUGINS_UNION.join(',')}`,
]);
stagePlugins('restore');
pluginsStaged = false;
run(process.execPath, ['./scripts/prepare-server-runtime.cjs']);
run(process.execPath, ['./scripts/clean-broken-symlinks.cjs']);

// ★ Python 运行时随 computer-use 插件裁剪：未选它时把内容移到 resources/.prune-hold/，
//   留空壳目录给 extraResources（缺失 from 会让 electron-builder 报错）。打完恢复。
//   keep=true 时这一步只负责恢复上次崩溃残留，是 no-op。
const pythonStage = stagePythonRuntime({
  resourcesDir: path.join(desktopDir, 'resources'),
  keep: KEEP_PYTHON,
  log: (m) => console.log(`[build-all] ${m}`),
});
if (!pythonStage.skipped) {
  console.log(`[build-all] Python 运行时：未选 computer-use → 不随包（裁剪 ${pythonStage.moved.join(', ') || '无'}）`);
}

// ② 逐档打包：每档先重写 edition.json、清掉复用的 appOutDir，再交给 electron-builder
console.log(`\n=== [3/3] 逐档打包：${editions.join(' → ')} ===`);
console.log(`输出目录：${rel(path.resolve(repoRoot, OUT_ROOT, 'desktop'))}/<档>/${DESKTOP_VERSION}/（每档独立）`);

/** 透传给 electron-builder 的额外参数（package.cjs 的 --fast / --no-compress 经此下发） */
const PACK_EXTRA = String(process.env.YZ_PACK_EXTRA || '').split(/\s+/).filter(Boolean);
if (PACK_EXTRA.length) console.log(`[build-all] 快速打包参数：${PACK_EXTRA.join(' ')}（不出安装包/不压缩时产物仍在 <档>/<版本>/ 下）`);

for (const edition of editions) {
  console.log(`\n──────── ${edition}（${LABEL[edition]}）────────`);  // 后缀先算好：目录名、edition.json、安装包名三处必须同一个值。
  const suffix = suffixFor(edition);
  const outDir = outDirFor(edition);
  // ★ 必须先写 edition.json：electron-build.cjs 读它注入 YZ_ARTIFACT_SUFFIX 与档位 env，
  //   顺序颠倒会打出「产物名与内容档位不一致」的包。
  //   YZ_BUILD_PLUGINS 逐档下发：edition.json.plugins 决定该档插件内容与 mode 交集。
  const pluginsCsv = pluginsCsvFor(edition);
  run(process.execPath, ['./scripts/set-edition.cjs', edition], {
    YZ_ARTIFACT_SUFFIX: suffix,
    YZ_BUILD_PLUGINS: pluginsCsv,
    YZ_DEFAULT_AUTH_MODE: process.env.YZ_DEFAULT_AUTH_MODE || 'multi',
  });
  clearOutputDir(outDir);

  // 显式传 YZ_OUTPUT_DIR + YZ_ARTIFACT_SUFFIX：
  //   · 输出目录严格落在期望位置，不会散落；
  //   · 后缀与目录名同源，避免读不到时回落到 -basic（档位与文件名不一致）。
  // YZ_BUILD_PLUGINS：electron-build 据此只暂存该档选中的插件（打完自动 restore）。
  // YZ_SKIP_PLUGIN_BUILD：并集插件包上面已经构建过（每档都是并集的子集），不再逐档重建。
  // YZ_SKIP_PYTHON_STAGE：Python 运行时由本脚本在循环前统一 stage、结束统一 restore。
  // YZ_PACK_EXTRA：快打包开关（--fast → --dir，--no-compress → compression=store），透传给 electron-builder。
  run(process.execPath, ['./scripts/electron-build.cjs', CONFIG[edition], ...PACK_EXTRA], {
    YZ_OUTPUT_DIR: outDir,
    YZ_ARTIFACT_SUFFIX: suffix,
    YZ_BUILD_PLUGINS: pluginsCsv,
    YZ_SKIP_PLUGIN_BUILD: '1',
    YZ_SKIP_PYTHON_STAGE: '1',
  });
}

// 可选插件副本用完即清（build-all 在循环前拷入，逐档 electron-build 还会各自 stage/清理一次）
restoreOptionalPlugins();
// Python 运行时内容从暂存区移回（未选 computer-use 时才有实际动作）
restorePython();

console.log(`\n=== 完成：已产出 ${editions.length} 个包 ===`);
for (const e of editions) {
  console.log(`  · ${LABEL[e]}（${e}）→ ${rel(outDirFor(e))}/  （产物名后缀 ${suffixFor(e)}）`);
}
console.log(
  '\n提示：最后写入的 edition.json 是 ' +
    editions[editions.length - 1] +
    ' 档；若要接着跑单档构建，请先执行 pnpm --filter @yan-zhi/desktop electron:build:<档>。',
);
