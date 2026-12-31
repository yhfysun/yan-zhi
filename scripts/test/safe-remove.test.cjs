// 安全删除护栏守门测试（2027-01-01）—— 防「清理逻辑把工作区/主目录/环境变量未展开路径删空」事故重演。
// 运行：node --test scripts/test/safe-remove.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertSafeRemoveTarget, safeRmSync, REPO_ROOT } = require('../lib/safe-remove.cjs');

test('拒绝删除：空 / 相对路径 / 未展开环境变量', () => {
  assert.throws(() => assertSafeRemoveTarget(''), /目标为空/);
  assert.throws(() => assertSafeRemoveTarget('dist'), /不是绝对路径/);
  assert.throws(() => assertSafeRemoveTarget('C:\\%SystemDrive%\\dist'), /未展开的环境变量/);
  assert.throws(() => assertSafeRemoveTarget('C:\\x\\$HOME\\dist'), /未展开的环境变量/);
  assert.throws(() => assertSafeRemoveTarget('C:\\x\\${TMP}\\dist'), /未展开的环境变量/);
});

test('拒绝删除：磁盘根 / 工作区根及其祖先 / 主目录 / 临时目录', () => {
  const root = path.parse(REPO_ROOT).root;
  assert.throws(() => assertSafeRemoveTarget(root), /磁盘根/);
  assert.throws(() => assertSafeRemoveTarget(REPO_ROOT), /工作区根/);
  assert.throws(() => assertSafeRemoveTarget(path.dirname(REPO_ROOT)), /工作区根/);
  assert.throws(() => assertSafeRemoveTarget(os.homedir()), /工作区根|用户主目录/);
  assert.throws(() => assertSafeRemoveTarget(path.dirname(os.homedir())), /工作区根|用户主目录/);
  assert.throws(() => assertSafeRemoveTarget(os.tmpdir()), /临时目录/);
});

test('拒绝删除：.git 及其内部', () => {
  assert.throws(() => assertSafeRemoveTarget(path.join(REPO_ROOT, '.git')), /\.git/);
  assert.throws(() => assertSafeRemoveTarget(path.join(REPO_ROOT, '.git', 'refs')), /\.git/);
  assert.throws(() => assertSafeRemoveTarget(path.join(os.tmpdir(), 'x', '.git', 'objects')), /\.git/);
});

test('允许并执行：工作区内子目录与临时子目录', () => {
  const inside = path.join(REPO_ROOT, 'dist', '__safe_remove_test__');
  fs.mkdirSync(inside, { recursive: true });
  fs.writeFileSync(path.join(inside, 'a.txt'), 'x');
  safeRmSync(inside, { recursive: true, force: true });
  assert.equal(fs.existsSync(inside), false);

  const tmpSub = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-safe-rm-'));
  fs.writeFileSync(path.join(tmpSub, 'b.txt'), 'y');
  safeRmSync(tmpSub, { recursive: true, force: true });
  assert.equal(fs.existsSync(tmpSub), false);
});
