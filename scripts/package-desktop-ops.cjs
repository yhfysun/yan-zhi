#!/usr/bin/env node
/**
 * 兼容入口：运维专包现统一走模式专包脚本，产物名 yan-zhi-ops，应用身份与其它模式完全隔离。
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const r = spawnSync(process.execPath, [
  path.join(__dirname, 'package-desktop-mode.cjs'),
  '--mode=ops',
  ...process.argv.slice(2),
], { cwd: path.resolve(__dirname, '..'), stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
