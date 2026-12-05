#!/usr/bin/env node
/**
 * install-git-hooks.cjs — 安装仓库自带的 git hooks（当前只有 pre-push 门禁）。
 *
 * 为什么放脚本而不是让每个人手抄：pre-push 门禁（scripts/verify-pre-push.cjs）
 * 是「改点功能提交就不行」的解药 —— 漏提交文件 / Node-only 模块进浏览器图 /
 * 前端裁剪被静态 import 破坏，这三类问题本地 1~2 分钟就能拦住，不必等 CI 十几分钟。
 * 手抄容易忘，所以提供一条命令安装（幂等，重复执行只更新内容）。
 *
 * 用法：node scripts/install-git-hooks.cjs
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MARKER = '# yan-zhi pre-push gate (scripts/verify-pre-push.cjs)';

function gitPath(rel) {
  const r = spawnSync('git', ['rev-parse', '--git-path', rel], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return path.isAbsolute(r.stdout.trim()) ? r.stdout.trim() : path.join(ROOT, r.stdout.trim());
}

function hookBody() {
  return `#!/bin/sh
${MARKER}
# 提交前跑本地构建门禁；不通过则拒绝 push（跳过：YZ_SKIP_PREPUSH=1）
set -e
ROOT="$(git rev-parse --show-toplevel)"
exec node "$ROOT/scripts/verify-pre-push.cjs" "$@"
`;
}

function main() {
  const hooksDir = gitPath('hooks');
  if (!hooksDir) {
    console.error('[hooks] 不是 git 仓库，跳过');
    process.exit(1);
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  const target = path.join(hooksDir, 'pre-push');

  if (fs.existsSync(target)) {
    const current = fs.readFileSync(target, 'utf8');
    if (!current.includes(MARKER)) {
      const backup = `${target}.bak-${Date.now()}`;
      fs.copyFileSync(target, backup);
      console.log(`[hooks] 已备份原有 pre-push → ${path.basename(backup)}`);
    }
  }

  fs.writeFileSync(target, hookBody(), 'utf8');
  try {
    fs.chmodSync(target, 0o755);
  } catch {
    /* Windows 上无所谓 */
  }
  console.log('[hooks] ✓ 已安装 pre-push 门禁 →', target);
  console.log('[hooks]   门禁内容：scripts/verify-pre-push.cjs（按改动范围跑构建/单测）');
  console.log('[hooks]   临时跳过：YZ_SKIP_PREPUSH=1 git push');
}

main();
