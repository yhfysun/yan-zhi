#!/usr/bin/env node
/**
 * 本地顺序产出全部模式专包 + 全模式包。
 *
 * CI 用矩阵把每个 target 拆到独立 runner；本入口用于本机一次跑完整套产物。
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ALL_TARGET } = require('./lib/mode-package.cjs');
const { loadModesCatalog } = require('../apps/desktop/scripts/lib/plugin-build-selection.cjs');

const ROOT = path.resolve(__dirname, '..');
const forwarded = process.argv.slice(2);
if (forwarded.includes('--help') || forwarded.includes('-h')) {
  console.log(`用法: pnpm package:desktop:modes [--auth-mode=multi] [--fast] [--dry-run]
顺序产出 ${Object.keys(loadModesCatalog().modes).join(', ')}, ${ALL_TARGET}`);
  process.exit(0);
}
if (forwarded.some((a) => a === '--mode' || a.startsWith('--mode='))) {
  console.error('[mode-packages] package:desktop:modes 会依次产出全部 target，不接受 --mode；单模式请用 package:desktop:mode');
  process.exit(1);
}

const targets = [...Object.keys(loadModesCatalog().modes), ALL_TARGET];
for (const target of targets) {
  console.log(`\n########## 模式包 ${target} (${targets.indexOf(target) + 1}/${targets.length}) ##########`);
  const r = spawnSync(process.execPath, [
    path.join(__dirname, 'package-desktop-mode.cjs'),
    `--mode=${target}`,
    ...forwarded,
  ], { cwd: ROOT, stdio: 'inherit' });
  if (r.error) {
    console.error(`[mode-packages] 启动 ${target} 失败: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log(`\n=== 全部 ${targets.length} 个模式包已产出 ===`);
