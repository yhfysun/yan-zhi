#!/usr/bin/env node
/**
 * 移动端 Web 资源统一构建入口。
 *
 * 任何移动端入口（本地 build、Android 预构建、iOS、CI）都走这里：
 *   1. 解析 build/mobile.catalog.json 的 profile；
 *   2. 生成只含选中模式/插件的 build-modes 表；
 *   3. 执行 Vite，校验未选模式没有泄漏进 dist；
 *   4. 按 profile 剪除 dist 中未选 public 资源；
 *   5. finally 恢复磁盘上的全量生成表，避免污染桌面/Web 开发。
 *
 * 直接执行 `vite build` 时，vite.config.ts 也会用同一 profile 生成虚拟
 * build-modes 模块，因此即使绕过本脚本也不会打回全量模式。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  resolveMobileFrontendPlan,
  parseCsv,
} = require('../../../scripts/lib/mobile-frontend-profile.cjs');
const {
  loadAssetCatalog,
  resolveAssetPlan,
  pruneDistAssets,
} = require('../../../scripts/lib/slim-assets.cjs');
const {
  readCatalog,
  buildManifest,
  writeManifest,
} = require('../../../scripts/lib/mode-build.cjs');

const MOBILE_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(MOBILE_DIR, '..', '..');
const VERIFY_MODE_PRUNE = path.join(REPO_ROOT, 'scripts', 'verify-mode-prune.cjs');
const VITE_BIN = path.join(MOBILE_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
const MANIFEST_PATH = path.join(REPO_ROOT, 'tmp', 'mobile-build-manifest.json');

function parseArgs(argv) {
  const opts = { profile: null, modes: null, plugins: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--profile=')) opts.profile = arg.slice('--profile='.length);
    else if (arg === '--profile') opts.profile = argv[++i];
    else if (arg.startsWith('--modes=')) opts.modes = parseCsv(arg.slice('--modes='.length));
    else if (arg === '--modes') opts.modes = parseCsv(argv[++i]);
    else if (arg.startsWith('--plugins=')) opts.plugins = parseCsv(arg.slice('--plugins='.length));
    else if (arg === '--plugins') opts.plugins = parseCsv(argv[++i]);
    else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return opts;
}

function log(message) {
  console.log('[build-mobile-web]', message);
}

function run(args, opts = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: opts.cwd || MOBILE_DIR,
    stdio: 'inherit',
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (result.error) throw new Error(`启动失败: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`命令失败(exit=${result.status}): ${args.join(' ')}`);
}

function verifyDesktopCapabilityPrune() {
  const assetsDir = path.join(MOBILE_DIR, 'dist', 'assets');
  const markers = [
    'BrowserPanel',
    'BrowserExtensionsPanel',
    'ComputerUsePanel',
    'ComputerUseStatusPanel',
    'AndroidMirrorStage',
    'browser_run_recipe',
  ];
  const hits = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(?:js|css|html)$/i.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        for (const marker of markers) {
          if (text.includes(marker)) hits.push({ file: path.relative(MOBILE_DIR, full), marker });
        }
      }
    }
  };
  walk(assetsDir);
  if (hits.length) {
    throw new Error(
      `移动端仍包含桌面专属能力组件：\n${hits.map((hit) => `  ${hit.file} ← ${hit.marker}`).join('\n')}`,
    );
  }
  log('桌面能力裁剪校验通过：浏览器/电脑操控/安卓镜像/浏览器扩展组件均未进入移动产物');
}

const ARGS = parseArgs(process.argv.slice(2));
const plan = resolveMobileFrontendPlan({
  profile: ARGS.profile || process.env.YZ_MOBILE_PROFILE || undefined,
  modes: ARGS.modes,
  plugins: ARGS.plugins,
});
const buildEnv = {
  YZ_MOBILE_PROFILE: plan.profile.name,
  YZ_MOBILE_MODES: plan.profile.modes.join(','),
  YZ_MOBILE_PLUGINS: plan.pluginIds.join(','),
};
if (!/--max-old-space-size=/.test(String(process.env.NODE_OPTIONS || ''))) {
  buildEnv.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --max-old-space-size=6144`.trim();
}

log(`profile=${plan.profile.name} 模式=${plan.profile.modes.join(', ')} 插件=${plan.pluginIds.join(', ')}`);
const manifest = buildManifest({
  catalog: readCatalog(),
  modes: plan.profile.modes,
  edition: null,
});
writeManifest(manifest, { outPath: MANIFEST_PATH });
log('生成裁剪校验清单（不修改源码生成表；Vite 插件直接提供内存模块）');

try {
  log('执行 Vite 移动端构建（物理裁剪未选模式/插件）');
  run([VITE_BIN, 'build'], { cwd: MOBILE_DIR, env: buildEnv });

  log('校验未选模式未进入移动端产物');
  run([
    VERIFY_MODE_PRUNE,
    `--manifest=${path.relative(REPO_ROOT, MANIFEST_PATH)}`,
    '--dirs=apps/mobile/dist',
  ], { cwd: REPO_ROOT, env: buildEnv });
  verifyDesktopCapabilityPrune();

  const assetPlan = resolveAssetPlan({
    catalog: loadAssetCatalog(),
    modes: plan.profile.modes,
    plugins: plan.pluginIds,
    flags: {},
  });
  if (assetPlan.distPrune.length) {
    const pruned = pruneDistAssets({
      distDirs: [path.join(MOBILE_DIR, 'dist')],
      assets: assetPlan.distPrune,
      log: (message) => log(message),
    });
    log(`已剪除 ${pruned.removed.length} 个未选资源（${(pruned.bytes / 1048576).toFixed(1)} MB）`);
  }
} finally {
  try {
    fs.rmSync(MANIFEST_PATH, { force: true });
  } catch { /* 临时清单清理失败不影响产物 */ }
}

log('完成');
