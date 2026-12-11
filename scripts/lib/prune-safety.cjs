/**
 * 裁剪安全链（2026-12-11 · shrink-anything 机制融合）。
 *
 * 只借三条机制，不引入 Rust 二进制 / MCP / 自动删除：
 *   ① 每批删减后跑用户检查命令：退出码 0 **且测试数不少于基线**才保留；
 *   ② 失败批次递归二分定位并放回（put-back），不整批回滚；
 *   ③ undo 逐字节恢复（先快照，失败按快照写回）。
 *
 * 硬边界：
 *   - 无测试 / 无检查命令 → 只允许 scan，不允许 cut；
 *   - 测试文件、`.claude/skills/**`、docs 受保护，永不作为裁剪候选；
 *   - 本模块是**纯判定 + 快照工具**，不执行任何删除（由调用方决定是否 cut）。
 */
'use strict';

const nodeFs = require('node:fs');
const nodePath = require('node:path');

/** 受保护路径片段：命中即拒绝裁剪（相对仓库根，统一 / 分隔） */
const PROTECTED_PREFIXES = ['docs/', '.claude/skills/', '.git/', 'scripts/test/', 'apps/server/test/'];
const TEST_FILE_RE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$|\.test\.cjs$/;

function normalizeRel(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/** 路径是否受保护（测试文件 / Skill 真相源 / docs / .git） */
function isProtectedPath(rel) {
  const p = normalizeRel(rel);
  if (!p) return true;
  if (PROTECTED_PREFIXES.some((prefix) => p === prefix.slice(0, -1) || p.startsWith(prefix))) return true;
  return TEST_FILE_RE.test(p);
}

/**
 * 从检查命令 stdout/stderr 解析测试数（支持 vitest / jest / node:test 常见格式）。
 * 解析不到返回 null —— 调用方必须据此拒绝裁剪（"无法证明"不等于"通过"）。
 */
function parseTestCount(output) {
  const text = String(output ?? '');
  const patterns = [
    /Tests:?\s*(\d+)\s+passed/i,                // vitest / jest: "Tests  17 passed (17)" / "Tests: 3 passed"
    /(\d+)\s+passing(?:\s|\()/i,               // mocha
    /#\s*pass\s+(\d+)/i,                       // node:test TAP
    /^ok\s+(\d+)\s*-/m,                        // TAP 计数兜底
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * 判定单批删减是否可保留。
 * @returns {{ keep: boolean, reason: string, parsedTestCount: number|null }}
 */
function evaluateCut({ checkExitCode, checkOutput, baselineTestCount, cutoffFiles = [] }) {
  const protectedFiles = cutoffFiles.filter(isProtectedPath);
  if (protectedFiles.length) {
    return { keep: false, reason: `受保护路径不可裁剪：${protectedFiles.slice(0, 3).join(', ')}`, parsedTestCount: null };
  }
  if (Number(checkExitCode) !== 0) {
    return { keep: false, reason: `检查命令退出码 ${checkExitCode}（非 0）`, parsedTestCount: null };
  }
  const after = parseTestCount(checkOutput);
  if (after === null) {
    return { keep: false, reason: '无法从检查输出解析测试数，不能证明测试未减少', parsedTestCount: null };
  }
  const baseline = Number(baselineTestCount);
  if (!Number.isFinite(baseline) || baseline <= 0) {
    return { keep: false, reason: '基线测试数无效（≤0 或非数字），只允许 scan', parsedTestCount: after };
  }
  if (after < baseline) {
    return { keep: false, reason: `测试数从 ${baseline} 降到 ${after}，疑似删掉测试`, parsedTestCount: after };
  }
  return { keep: true, reason: `检查通过且测试数 ${after} ≥ 基线 ${baseline}`, parsedTestCount: after };
}

/**
 * 批次二分定位：找出导致检查失败的具体删减项，其余保留。
 * @param {Array} batch   本批候选（任意可 JSON 序列化项）
 * @param {(items: Array) => boolean} checkPass 判定函数（跑检查命令）
 * @returns {{ kept: Array, restored: Array, rounds: number }}
 */
function bisectBatch(batch, checkPass) {
  const items = Array.isArray(batch) ? batch : [];
  const restored = [];
  const kept = [];
  let rounds = 0;

  function visit(group) {
    if (!group.length) return;
    rounds++;
    if (checkPass(group)) {
      kept.push(...group);
      return;
    }
    if (group.length === 1) {
      restored.push(group[0]);
      return;
    }
    const mid = Math.floor(group.length / 2);
    visit(group.slice(0, mid));
    visit(group.slice(mid));
  }
  visit(items);
  return { kept, restored, rounds };
}

/** 逐字节快照（Buffer → base64），用于 undo */
function snapshotFiles(files, { fs = nodeFs, root = process.cwd() } = {}) {
  const out = {};
  for (const rel of files) {
    const p = nodePath.resolve(root, String(rel));
    if (!fs.existsSync(p)) continue;
    out[normalizeRel(rel)] = fs.readFileSync(p).toString('base64');
  }
  return out;
}

/** 按快照逐字节恢复（undo）。返回恢复条数。 */
function restoreSnapshot(snapshot, { fs = nodeFs, root = process.cwd() } = {}) {
  let restored = 0;
  for (const [rel, base64] of Object.entries(snapshot || {})) {
    const p = nodePath.resolve(root, rel);
    fs.mkdirSync(nodePath.dirname(p), { recursive: true });
    fs.writeFileSync(p, Buffer.from(base64, 'base64'));
    restored++;
  }
  return restored;
}

/** 没有检查命令时只给 scan 报告，明确拒绝 cut */
function scanOnlyGuard({ checkCommand } = {}) {
  const cmd = String(checkCommand ?? '').trim();
  return {
    allowed: cmd.length > 0,
    mode: cmd.length > 0 ? 'scan-and-cut' : 'scan-only',
    reason: cmd.length > 0 ? '已提供检查命令，可进入裁剪判定' : '未提供检查命令，只允许 scan，不执行 cut',
  };
}

module.exports = {
  PROTECTED_PREFIXES,
  normalizeRel,
  isProtectedPath,
  parseTestCount,
  evaluateCut,
  bisectBatch,
  snapshotFiles,
  restoreSnapshot,
  scanOnlyGuard,
};
