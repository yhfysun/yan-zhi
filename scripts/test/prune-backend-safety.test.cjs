/**
 * 裁剪安全链守门测试（2026-12-11 · shrink-anything 机制融合）。
 *
 * 钉住五件事：
 *   ① 测试数低于基线 → 拒绝保留（防"删掉测试后全绿"的假象）
 *   ② 检查命令非 0 → 拒绝
 *   ③ 失败批次二分定位到具体项，其余保留
 *   ④ undo 逐字节恢复（含 CRLF / 二进制）
 *   ⑤ 测试文件 / .claude/skills / docs / .git 永不作为裁剪候选；无检查命令只 scan
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  isProtectedPath,
  parseTestCount,
  evaluateCut,
  bisectBatch,
  snapshotFiles,
  restoreSnapshot,
  scanOnlyGuard,
} = require('../lib/prune-safety.cjs');

test('parseTestCount 识别 vitest / jest / node:test 格式，解析不到返回 null', () => {
  assert.equal(parseTestCount('Tests  17 passed (17)'), 17);
  assert.equal(parseTestCount('Tests: 3 passed, 1 failed'), 3);
  assert.equal(parseTestCount('42 passing (1s)'), 42);
  assert.equal(parseTestCount('# pass 5'), 5);
  assert.equal(parseTestCount('一切正常'), null);
});

test('★★ 测试数下降即拒绝保留（即使检查命令退出码为 0）', () => {
  const r = evaluateCut({ checkExitCode: 0, checkOutput: 'Tests 8 passed', baselineTestCount: 12 });
  assert.equal(r.keep, false);
  assert.match(r.reason, /测试数从 12 降到 8/);
  assert.equal(r.parsedTestCount, 8);
});

test('★ 检查命令失败 / 解析不到 / 基线无效，全部拒绝', () => {
  assert.equal(evaluateCut({ checkExitCode: 1, checkOutput: 'Tests 20 passed', baselineTestCount: 10 }).keep, false);
  assert.equal(evaluateCut({ checkExitCode: 0, checkOutput: 'ok', baselineTestCount: 10 }).keep, false);
  assert.equal(evaluateCut({ checkExitCode: 0, checkOutput: 'Tests 20 passed', baselineTestCount: 0 }).keep, false);
});

test('检查通过且测试数不少于基线 → 保留', () => {
  const r = evaluateCut({ checkExitCode: 0, checkOutput: 'Tests 12 passed', baselineTestCount: 10 });
  assert.equal(r.keep, true);
  assert.match(r.reason, /12 ≥ 基线 10/);
});

test('★★ 受保护路径不进入裁剪候选', () => {
  for (const p of [
    'foo.test.ts', 'src/a.spec.js', 'test/x.test.cjs', 'tests/a.ts',
    '.claude/skills/novel-tuiwen/SKILL.md', 'docs/GitHub新神器融合调研方案-2026-12-11.md',
    '.git/config', 'apps/server/test/novel-tuiwen-skill.test.ts',
  ]) {
    assert.equal(isProtectedPath(p), true, `应受保护: ${p}`);
  }
  for (const p of ['packages/core/src/tool/x.ts', 'apps/server/src/routes/y.js']) {
    assert.equal(isProtectedPath(p), false, `不应受保护: ${p}`);
  }
});

test('★★ 批次二分：失败项被放回，正常项保留', () => {
  const bad = new Set(['b', 'e']);
  let checks = 0;
  const result = bisectBatch(['a', 'b', 'c', 'd', 'e'], (group) => {
    checks++;
    return !group.some((x) => bad.has(x));
  });
  assert.deepEqual(result.restored.sort(), ['b', 'e']);
  assert.deepEqual(result.kept.sort(), ['a', 'c', 'd']);
  assert.ok(result.rounds > 1 && checks > 1, '应递归二分而不是整批回滚');
});

test('批次整体通过 → 一轮保留，不放回', () => {
  const result = bisectBatch(['a', 'b'], () => true);
  assert.deepEqual(result.kept, ['a', 'b']);
  assert.deepEqual(result.restored, []);
  assert.equal(result.rounds, 1);
});

test('★★ undo 逐字节恢复（CRLF 与二进制都保持）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-prune-safety-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line1\r\nline2\r\n');
    fs.writeFileSync(path.join(dir, 'b.bin'), Buffer.from([0, 255, 10, 13]));
    const snapshot = snapshotFiles(['a.txt', 'b.bin'], { root: dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'mutated');
    fs.writeFileSync(path.join(dir, 'b.bin'), Buffer.from([1, 2]));
    assert.equal(restoreSnapshot(snapshot, { root: dir }), 2);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'line1\r\nline2\r\n');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'b.bin')), Buffer.from([0, 255, 10, 13]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('★ 没给检查命令 → scan-only，明确不允许 cut', () => {
  const guard = scanOnlyGuard({});
  assert.equal(guard.mode, 'scan-only');
  assert.equal(guard.allowed, false);
  assert.match(guard.reason, /只允许 scan/);
  const withCmd = scanOnlyGuard({ checkCommand: 'npm test' });
  assert.equal(withCmd.mode, 'scan-and-cut');
  assert.equal(withCmd.allowed, true);
});
