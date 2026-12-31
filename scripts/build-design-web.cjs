#!/usr/bin/env node
/**
 * 智造设计独立 Web 构建。
 *
 * 产物部署到 /design/：
 *   apps/web/dist-design/index.html
 *   apps/web/dist-design/assets/*
 *   apps/web/dist-design/design-studio/*
 *
 * 不经过主应用路由、登录页和授权壳，只挂 DesignStudioWorkbench。
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { safeRmSync } = require('./lib/safe-remove.cjs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'apps', 'web');
const OUT_DIR = path.join(WEB_DIR, 'dist-design');
const { loadAssetCatalog, resolveAssetPlan, pruneDistAssets } = require('./lib/slim-assets.cjs');

function run(cmd, args, extraEnv = {}, cwd = ROOT) {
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

function removeUnneededPublicOutput() {
  const keepTopLevel = new Set(['index.html', 'logo.png', 'assets', 'design-studio']);
  for (const entry of fs.readdirSync(OUT_DIR)) {
    if (keepTopLevel.has(entry)) continue;
    safeRmSync(path.join(OUT_DIR, entry), { recursive: true, force: true });
  }
}

function main() {
  safeRmSync(OUT_DIR, { recursive: true, force: true });
  const nodeOptions = process.env.NODE_OPTIONS || '--max-old-space-size=8192';
  run(
    process.execPath,
    [path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'vite.design.config.ts'],
    { NODE_OPTIONS: nodeOptions },
    WEB_DIR,
  );

  const sourceHtml = path.join(OUT_DIR, 'design-studio.html');
  const indexHtml = path.join(OUT_DIR, 'index.html');
  if (!fs.existsSync(sourceHtml)) throw new Error(`构建产物缺少 design-studio.html: ${sourceHtml}`);
  fs.renameSync(sourceHtml, indexHtml);
  removeUnneededPublicOutput();
  const logoSource = path.join(WEB_DIR, 'public', 'promo', 'assets', 'logo.png');
  const logoTarget = path.join(OUT_DIR, 'logo.png');
  if (fs.existsSync(logoSource)) fs.copyFileSync(logoSource, logoTarget);

  const assetPlan = resolveAssetPlan({
    catalog: loadAssetCatalog(),
    modes: ['design-studio'],
    plugins: ['office-core', 'design-studio', 'skins'],
    flags: {},
  });
  pruneDistAssets({
    distDirs: [OUT_DIR],
    assets: assetPlan.distPrune,
    log: (message) => console.log(message),
  });

  const required = [
    indexHtml,
    path.join(OUT_DIR, 'design-studio', 'asset-manifest.json'),
    path.join(OUT_DIR, 'design-studio', 'prompt-studio'),
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) throw new Error(`智造设计产物缺少: ${path.relative(ROOT, file)}`);
  }
  const html = fs.readFileSync(indexHtml, 'utf8');
  if (!html.includes('/design/assets/')) throw new Error('独立入口未使用 /design/assets/ 基址');

  let bytes = 0;
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else bytes += fs.statSync(full).size;
    }
  };
  walk(OUT_DIR);
  console.log(`\n=== 智造设计独立前端构建完成 ===`);
  console.log(`  产物: ${path.relative(ROOT, OUT_DIR)}（${(bytes / 1048576).toFixed(1)} MB）`);
  console.log('  入口: /design/');
}

try {
  main();
} catch (error) {
  console.error(`[build-design-web][ERROR] ${error && error.message ? error.message : error}`);
  process.exit(1);
}
