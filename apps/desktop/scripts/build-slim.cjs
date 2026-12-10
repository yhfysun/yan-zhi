#!/usr/bin/env node
/**
 * 桌面 slim 打包（自选模式精简打包）。
 *
 * 一条链把「选中的模式」变成一个真正只含这些模式的 exe：
 *
 *   ① 落地选择集      select-modes.cjs（前端生成表）+ select-backend-routes.cjs（后端路由表）
 *   ② 移出未选资源    scripts/lib/slim-assets.cjs（move-to-hold，绝不删）
 *   ③ 真编译后端      pnpm --filter @yan-zhi/server build（必须晚于 ①：路由表参与编译）
 *   ④ 编译前端        vite build
 *   ⑤ 前端泄漏断言    verify-mode-prune.cjs
 *   ⑥ **后端物理裁剪** scripts/prune-backend.cjs —— 拷副本再删，绝不碰 apps/server/dist
 *   ⑦ 产物断言        scripts/verify-slim.cjs（fail-fast）
 *   ⑧ 档位与运行时    set-edition.cjs（写 edition.json → main.cjs 注入 YZ_BUILD_MODES 等）
 *   ⑨ 运行时依赖      pre-sign-license / prepare-server-runtime / clean-broken-symlinks
 *   ⑩ electron-builder electron-builder.slim.yml（extraResources 指向裁剪副本）
 *   ⑪ finally 还原    资源 / 前端生成表 / 后端路由表全部 --restore
 *
 * ★ 与 build-all-editions.cjs 的关系：那条链是「三档全量」，本条是「按选择集物理裁剪」。
 *   两者共享 yml 语义与 stage 机制，但 slim 走独立 yml + 独立裁剪副本，全量档不受影响。
 *
 * 用法：
 *   node scripts/build-slim.cjs --modes=design-studio --plugins=office-core,design-studio
 *   node scripts/build-slim.cjs --modes=office,dev                  # 非模式插件照旧全带
 *   node scripts/build-slim.cjs --modes=design-studio --with-python # 带内置 Python 运行时
 *   选项：--edition=lite|basic|pro（授权档，默认 basic，与内容选择集正交）
 *         --name=<名>  --fast（只出 win-unpacked）  --no-compress  --auth-mode=guest|multi
 *         --dry-run（只打印计划，不动工作区）
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const {
  loadCatalog: loadPluginCatalog,
  loadModesCatalog,
  resolveSelection,
  modeKeysForSelection,
} = require('./lib/plugin-build-selection.cjs');
const { resolvePnpm, artifactSuffixFor, resolvePkgVersion, outDirForEdition } = require('./lib/pack-helpers.cjs');
const {
  loadAssetCatalog,
  resolveAssetPlan,
  pruneDistAssets,
  stageAssets,
  restoreAssets,
  verifyRestored,
} = require(path.join(repoRoot, 'scripts', 'lib', 'slim-assets.cjs'));

const PRUNED_DIST = path.join(desktopDir, 'runtime', 'pruned-server-dist');
const SLIM_YML = 'electron-builder.slim.yml';
const SLIM_PYTHON_YML = 'electron-builder.slim.python.yml';

function parseArgs(argv) {
  const opts = {
    modes: null,
    plugins: null,
    edition: 'basic',
    name: null,
    withPython: false,
    fast: false,
    noCompress: false,
    authMode: null,
    dryRun: false,
    pets: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--with-python') opts.withPython = true;
    else if (a === '--fast' || a === '--dir') opts.fast = true;
    else if (a === '--no-compress') opts.noCompress = true;
    else if (a === '--dry-run' || a === '--dry') opts.dryRun = true;
    else if (a.startsWith('--modes=')) opts.modes = a.slice('--modes='.length);
    else if (a === '--modes') opts.modes = argv[++i];
    else if (a.startsWith('--plugins=')) opts.plugins = a.slice('--plugins='.length);
    else if (a === '--plugins') opts.plugins = argv[++i];
    else if (a.startsWith('--edition=')) opts.edition = a.slice('--edition='.length);
    else if (a === '--edition') opts.edition = argv[++i];
    else if (a.startsWith('--name=')) opts.name = a.slice('--name='.length);
    else if (a === '--name') opts.name = argv[++i];
    else if (a.startsWith('--auth-mode=')) opts.authMode = a.slice('--auth-mode='.length);
    else if (a.startsWith('--pets=')) opts.pets = a.slice('--pets='.length);
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else {
      console.error(`[build-slim] 未知参数: ${a}`);
      printHelp();
      process.exit(1);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`用法:
  node scripts/build-slim.cjs --modes=design-studio [--plugins=office-core,design-studio]
  选项: --edition=lite|basic|pro  --with-python  --name=<名>  --fast  --no-compress
        --auth-mode=guest|multi  --pets=all|none|<id,...>  --dry-run`);
}

function rel(p) {
  return path.relative(repoRoot, p) || p;
}

function run(cmd, args, extraEnv = {}, cwd = desktopDir) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const useShell = process.platform === 'win32';
  const q = (s) => (useShell && /\s/.test(s) ? `"${s}"` : s);
  execFileSync(q(cmd), args.map(q), {
    cwd,
    stdio: 'inherit',
    shell: useShell,
    env: { ...process.env, ...extraEnv },
  });
}

function runNode(scriptAbs, args, extraEnv = {}, cwd = desktopDir) {
  run(process.execPath, [scriptAbs, ...args], extraEnv, cwd);
}

/** 生成带 python 的 slim yml（仅 --with-python 时用）。 */
function writePythonYml() {
  const base = fs.readFileSync(path.join(desktopDir, SLIM_YML), 'utf8');
  const anchor = "  - from: ../../assets/icons/icon.ico";
  if (!base.includes(anchor)) throw new Error(`${SLIM_YML} 找不到图标锚点，无法生成 python 变体`);
  const block = [
    '  # ── --with-python：加回内置 Python 运行时与随包脚本 ──',
    '  - from: resources/python',
    '    to: python',
    '  - from: resources/python-tools',
    '    to: python-tools',
    '',
  ].join('\n');
  const out = base.replace(anchor, `${block}${anchor}`);
  fs.writeFileSync(path.join(desktopDir, SLIM_PYTHON_YML), out, 'utf8');
  return SLIM_PYTHON_YML;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.modes) {
    console.error('[build-slim] 必须给 --modes（slim 打包的意义就是按模式裁剪）');
    printHelp();
    process.exit(1);
  }
  const EDITIONS = ['lite', 'basic', 'pro'];
  if (!EDITIONS.includes(opts.edition)) {
    console.error(`[build-slim] --edition 非法: ${opts.edition}（可选 ${EDITIONS.join(' / ')}）`);
    process.exit(1);
  }

  const pluginCatalog = loadPluginCatalog();
  const modesCatalog = loadModesCatalog();
  const { readCatalog, parseModesArg, resolveModes } = require(path.join(repoRoot, 'scripts', 'lib', 'mode-build.cjs'));

  let modes;
  try {
    modes = resolveModes({ catalog: readCatalog(), modes: parseModesArg(opts.modes), edition: null });
  } catch (e) {
    console.error(`[build-slim] --modes 非法: ${e.message}`);
    process.exit(1);
  }

  // 插件选择集：显式 --plugins 优先；否则按模式映射（非模式插件照旧全带，与 package.cjs 同口径）
  let pluginIds;
  if (opts.plugins) {
    try {
      pluginIds = resolveSelection({ catalog: pluginCatalog, plugins: opts.plugins }).ids;
    } catch (e) {
      console.error(`[build-slim] --plugins 非法: ${e.message}`);
      process.exit(1);
    }
  } else {
    const modeSel = resolveSelection({ catalog: pluginCatalog, modes });
    const keep = new Set([
      ...modeSel.ids,
      ...Object.keys(pluginCatalog.plugins).filter((id) => pluginCatalog.plugins[id].kind !== 'mode'),
    ]);
    pluginIds = Object.keys(pluginCatalog.plugins).filter((id) => keep.has(id));
  }
  const pluginsCsv = pluginIds.join(',');
  const modesCsv = modes.join(',');

  // 资源计划
  const assetCatalog = loadAssetCatalog();
  const assetPlan = resolveAssetPlan({
    catalog: assetCatalog,
    modes,
    plugins: pluginIds,
    flags: { 'with-python': opts.withPython },
  });

  const suffix = artifactSuffixFor({
    edition: opts.edition,
    modes,
    override: opts.name || null,
  });
  const version = resolvePkgVersion({ pkgPath: path.join(desktopDir, 'package.json') });
  const outDir = outDirForEdition(opts.edition, { repoRoot, version });

  console.log('===== 桌面 slim 打包 =====');
  console.log(`  模式（${modes.length}）: ${modesCsv}`);
  console.log(`  插件（${pluginIds.length}）: ${pluginsCsv}`);
  console.log(`  授权档: ${opts.edition}（与内容选择集正交）`);
  console.log(`  产物后缀: ${suffix} → ${rel(outDir)}`);
  console.log(`  资源: move-to-hold ${assetPlan.stage.length} 个 / dist 剪除 ${assetPlan.distPrune.length} 个 / 保留 ${assetPlan.keep.length} 个 / 不存在跳过 ${assetPlan.missing.length} 个`);
  for (const a of assetPlan.stage) console.log(`    − [hold] ${a.path}（${a.label || ''}）`);
  for (const a of assetPlan.distPrune) console.log(`    − [dist] ${a.public}（${a.label || ''}）`);
  console.log(`  内置 Python: ${opts.withPython ? '随包' : '不带（--with-python 才带）'}`);

  if (opts.dryRun) {
    console.log('\n[dry-run] 未做任何改动。去掉 --dry-run 即为真实构建。');
    return;
  }

  // ── 状态与 finally 还原 ──
  let assetsStaged = false;
  let backendRoutesSelected = false;
  let modeTableSelected = false;

  const restoreAll = () => {
    if (assetsStaged) {
      assetsStaged = false;
      const r = restoreAssets({ log: (m) => console.log(m) });
      if (r.failed.length) {
        console.error('[build-slim] ✗ 资源恢复失败（hold 保留在 tmp/slim-assets-hold）：');
        for (const f of r.failed) console.error(`    ${f.path}: ${f.error}`);
      }
    }
    if (backendRoutesSelected) {
      backendRoutesSelected = false;
      try {
        runNode(path.join(repoRoot, 'scripts', 'select-backend-routes.cjs'), ['--restore'], {}, repoRoot);
      } catch {
        console.warn('[build-slim] 警告：恢复后端路由表失败，请手动 node scripts/select-backend-routes.cjs --restore');
      }
    }
    if (modeTableSelected) {
      modeTableSelected = false;
      try {
        runNode(path.join(repoRoot, 'scripts', 'select-modes.cjs'), ['--restore'], {}, repoRoot);
      } catch {
        console.warn('[build-slim] 警告：恢复前端模式表失败，请手动 node scripts/select-modes.cjs --restore');
      }
    }
  };
  process.on('exit', restoreAll);

  // ① 图标
  runNode(path.join(repoRoot, 'scripts', 'sync-yanzhi-icons.cjs'), [], {}, repoRoot);

  // ① 选择集落地（前端生成表 + 后端路由表）
  runNode(path.join(repoRoot, 'scripts', 'select-modes.cjs'), [
    `--modes=${modesCsv}`,
    `--plugins=${pluginsCsv}`,
  ], {}, repoRoot);
  modeTableSelected = true;
  runNode(path.join(repoRoot, 'scripts', 'select-backend-routes.cjs'), [`--modes=${modesCsv}`], {}, repoRoot);
  backendRoutesSelected = true;

  // ② 资源移出
  if (assetPlan.stage.length) {
    stageAssets({ stage: assetPlan.stage, log: (m) => console.log(m) });
    assetsStaged = true;
  }

  // ③ 真编译后端（必须晚于 ①：generated/build-routes.ts 参与编译）
  const pnpm = resolvePnpm(['--filter', '@yan-zhi/server', 'build']);
  console.log(`[build-slim] pnpm 启动方式: ${pnpm.via}`);
  run(pnpm.cmd, pnpm.argv, pnpm.extraEnv);

  // ④ 前端
  run(process.execPath, [path.join(desktopDir, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);

  // ④.5 publicDir 资源：构建后从 dist 剪除（**不动源码** —— dev Vite 持有 public 句柄时
  //     move-to-hold 会持续 EPERM，而剪 dist 既不受句柄影响也不可能损坏工作区）
  const FRONTEND_DIST = path.join(desktopDir, 'dist');
  if (assetPlan.distPrune.length) {
    const pruned = pruneDistAssets({
      distDirs: [FRONTEND_DIST],
      assets: assetPlan.distPrune,
      log: (m) => console.log(m),
    });
    console.log(`[build-slim] 已从 ${rel(FRONTEND_DIST)} 剪除 ${pruned.removed.length} 个未选 public 资源（${(pruned.bytes / 1048576).toFixed(1)} MB）`);
  }

  // ⑤ 前端泄漏断言
  runNode(path.join(repoRoot, 'scripts', 'verify-mode-prune.cjs'), [], {}, repoRoot);

  // ⑥ 后端物理裁剪（副本）
  //   ★ 不传 --fail-on-leak：基座静态引用未选插件时会保留它（运行时需要），
  //     那属于「待解耦」而非构建失败；硬闸由下一步 verify-slim 按选择集断言产物。
  runNode(path.join(repoRoot, 'scripts', 'prune-backend.cjs'), [
    '--from=apps/server/dist',
    `--to=${rel(PRUNED_DIST)}`,
    `--modes=${modesCsv}`,
    `--plugins=${pluginsCsv}`,
  ], {}, repoRoot);

  // ⑦ 产物断言（fail-fast）
  runNode(path.join(repoRoot, 'scripts', 'verify-slim.cjs'), [
    `--modes=${modesCsv}`,
    `--plugins=${pluginsCsv}`,
    `--server-dist=${rel(PRUNED_DIST)}`,
    '--frontend=apps/desktop/dist',
  ], { YZ_SLIM_WITH_PYTHON: opts.withPython ? '1' : '0' }, repoRoot);

  // ⑧ 档位落地（写 edition.json → main.cjs 注入 YZ_BUILD_MODES / YZ_BUILD_PLUGINS_EXCLUDED）
  runNode(path.join(desktopDir, 'scripts', 'set-edition.cjs'), [opts.edition], {
    YZ_ARTIFACT_SUFFIX: suffix,
    YZ_BUILD_MODES: modesCsv,
    YZ_BUILD_PLUGINS: pluginsCsv,
    YZ_DEFAULT_AUTH_MODE: opts.authMode || 'multi',
    ...(opts.pets ? { YZ_BUILD_PETS: opts.pets } : {}),
  });

  // ⑨ 运行时依赖
  runNode(path.join(desktopDir, 'scripts', 'pre-sign-license.cjs'), []);
  runNode(path.join(desktopDir, 'scripts', 'prepare-server-runtime.cjs'), []);
  runNode(path.join(desktopDir, 'scripts', 'clean-broken-symlinks.cjs'), []);

  // ⑩ electron-builder
  //   ★ YZ_SKIP_PLUGIN_BUILD=1：插件包由本脚本自己构建且**不带 --with-frontend**
  //     （桌面主包已含选中视图，插件包里的 frontend 是重复副本）。
  //   ★ YZ_SKIP_PYTHON_STAGE=1：python 由 slim-assets 按 --with-python 决定，
  //     不能再让 electron-build 按 computer-use 插件二次 stage（两套机制会互相覆盖）。
  //   ★ 这里**不**调 scripts/verify-plugin-prune.cjs：它要求 builtin 目录已处于 prune 状态，
  //     而本链把 prune/verify 交给 electron-build（它自己跑 stage-plugins prune + verify，
  //     并在退出时 restore）—— 两处各 prune 一次会在退出顺序上互相覆盖。
  const builtinDir = path.join(repoRoot, 'apps', 'server', 'plugins', 'builtin');
  runNode(path.join(desktopDir, 'scripts', 'build-plugins.mjs'), [
    `--plugins=${pluginsCsv}`,
    `--out=${builtinDir}`,
  ]);

  const config = opts.withPython ? writePythonYml() : SLIM_YML;
  const packExtra = [];
  if (opts.fast) packExtra.push('--dir');
  if (opts.noCompress) packExtra.push('--config.compression=store');

  runNode(path.join(desktopDir, 'scripts', 'electron-build.cjs'), [config, ...packExtra], {
    YZ_OUTPUT_DIR: outDir,
    YZ_ARTIFACT_SUFFIX: suffix,
    YZ_BUILD_PLUGINS: pluginsCsv,
    YZ_BUILD_MODES: modesCsv,
    YZ_SKIP_PLUGIN_BUILD: '1',
    YZ_SKIP_PYTHON_STAGE: '1',
    ...(opts.pets ? { YZ_BUILD_PETS: opts.pets } : {}),
  });

  // ⑪ 还原（正常路径提前做，process.on('exit') 兜底异常）
  restoreAll();
  const leftover = verifyRestored();
  if (leftover.length) {
    console.error(`[build-slim] ✗ 资源未完全恢复: ${leftover.join(', ')}（hold: tmp/slim-assets-hold）`);
    process.exitCode = 1;
  }

  console.log(`\n=== slim 打包完成 ===\n  产物: ${rel(outDir)}`);
}

try {
  main();
} catch (e) {
  console.error(`[build-slim][ERROR] ${e && e.message ? e.message : e}`);
  process.exit(1);
}
