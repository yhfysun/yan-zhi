/**
 * 安全删除护栏（2027-01-01）—— 打包 / 发布 / 清理脚本的 rmSync 统一入口。
 *
 * ★ 事故背景（2026-12-31）：并发打包任务的工作区被「清理目标目录」逻辑整目录删空
 *   （工作区源码、.git、docs 全灭，只剩 dist-release/ 与一个展开失败的 %SystemDrive% 空目录）。
 *   根因是清理目标路径可能为空/环境变量未展开/指到了工作区根或用户目录，而 rmSync 照删不误。
 *
 * 规则（宁拒绝不误删）：
 *   · 目标必须是绝对路径，且不能包含未展开的环境变量占位（%VAR% / $VAR / ${VAR}）；
 *   · 目标不能是盘符根（C:\、/）或用户主目录 / 临时目录本身，也不能是它们的祖先；
 *   · 目标不能等于或是「工作区根（仓库根）」的祖先 —— 只能删工作区**里面**的东西；
 *   · 不能删 `.git` 目录（或其内部）；
 *   · 通过后再拼到 fs.rmSync。
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function norm(p) {
  return path.resolve(String(p)).replace(/[\\/]+$/, '') || path.parse(path.resolve(String(p))).root;
}

function isSameOrAncestor(target, ref) {
  const t = norm(target).toLowerCase();
  const r = norm(ref).toLowerCase();
  if (t === r) return true;
  const sep = path.sep.toLowerCase();
  return r.startsWith(t.endsWith(sep) ? t : t + sep);
}

/**
 * 校验删除目标是否安全；不安全直接抛错（带明确原因），安全返回规范化后的绝对路径。
 * @param {string} target 待删除路径
 * @param {{ label?: string, repoRoot?: string, home?: string }} [opts]
 */
function assertSafeRemoveTarget(target, opts = {}) {
  const label = opts.label || 'safe-remove';
  const repoRoot = opts.repoRoot || REPO_ROOT;
  const home = opts.home || os.homedir();
  const tmp = os.tmpdir();
  const raw = String(target == null ? '' : target).trim();
  if (!raw) throw new Error(`[${label}] 拒绝删除：目标为空`);
  if (/%[^%]+%/.test(raw) || /\$(\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)/.test(raw)) {
    throw new Error(`[${label}] 拒绝删除：路径含未展开的环境变量 → ${raw}`);
  }
  if (!path.isAbsolute(raw)) throw new Error(`[${label}] 拒绝删除：目标不是绝对路径 → ${raw}`);
  const abs = path.resolve(raw);
  const parsed = path.parse(abs);
  // 盘符根 / 文件系统根：abs === root
  if (norm(abs) === norm(parsed.root)) throw new Error(`[${label}] 拒绝删除：目标是磁盘根 → ${abs}`);
  // 受保护目录本身或其祖先（删除它们 = 删掉整个主目录/临时目录/工作区）
  for (const [name, ref] of [['工作区根', repoRoot], ['用户主目录', home], ['临时目录', tmp]]) {
    if (isSameOrAncestor(abs, ref)) {
      throw new Error(`[${label}] 拒绝删除：目标是${name}或其祖先 → ${abs}`);
    }
  }
  // .git 不可删（删了 = 历史全灭）
  const segs = abs.split(/[\\/]+/).map((s) => s.toLowerCase());
  if (segs.includes('.git')) throw new Error(`[${label}] 拒绝删除：目标包含 .git → ${abs}`);
  return abs;
}

/** 带护栏的 rmSync：先 assertSafeRemoveTarget，再删。 */
function safeRmSync(target, opts = {}) {
  const abs = assertSafeRemoveTarget(target, opts);
  return fs.rmSync(abs, opts);
}

module.exports = { assertSafeRemoveTarget, safeRmSync, REPO_ROOT };
