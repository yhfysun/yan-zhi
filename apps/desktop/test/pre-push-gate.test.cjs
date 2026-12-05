/**
 * pre-push-gate.test.cjs — 钉住提交前门禁的行为。
 *
 * 背景（2026-12-05）：dev0.1-mobile 直推，CI 一轮 6 个 job 十几分钟，
 * 连续 4 轮全红，根因都是提交里带进来的三类问题（漏提交文件 / Node-only 模块
 * 进浏览器模块图 / 前端裁剪被静态 import 破坏）。门禁把这三类挪到本地 1~2 分钟拦。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const { GATES, planChecks } = require(path.join(ROOT, 'scripts', 'verify-pre-push.cjs'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('门禁按改动范围挑检查：纯文档不跑构建', () => {
  const ids = planChecks(['docs/方案.md', 'README.md']).map((g) => g.id);
  assert.deepEqual(ids, [], '文档改动不该触发构建');
});

test('门禁覆盖三类 CI 才暴露的问题', () => {
  const server = planChecks(['apps/server/src/services/x.ts']).map((g) => g.id);
  assert.ok(server.includes('server-build'), '漏提交文件/类型错 → 服务端 tsc');

  const ui = planChecks(['packages/ui/src/components/x.vue']).map((g) => g.id);
  assert.ok(ui.includes('desktop-build'), 'Node-only 模块进浏览器图 → vite build');
  assert.ok(ui.includes('desktop-test'));

  const core = planChecks(['packages/core/src/db/schema.ts']).map((g) => g.id);
  assert.ok(core.includes('server-build') && core.includes('desktop-build'), 'core 改动两端都要编');
});

test('门禁开关：--all 全跑、--skip-tests 不跑单测', () => {
  assert.deepEqual(planChecks([], { all: true }).map((g) => g.id), GATES.map((g) => g.id));
  const ids = planChecks(['packages/ui/src/x.vue'], { skipTests: true }).map((g) => g.id);
  assert.ok(!ids.includes('desktop-test'));
});

test('门禁脚本与安装脚本就位，package.json 暴露命令', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'verify-pre-push.cjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'install-git-hooks.cjs')));
  assert.equal(pkg.scripts['verify:prepush'], 'node scripts/verify-pre-push.cjs');
  assert.equal(pkg.scripts['hooks:install'], 'node scripts/install-git-hooks.cjs');
});

test('安装脚本写的 pre-push 只调门禁脚本，不夹带别的动作', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'install-git-hooks.cjs'), 'utf8');
  assert.match(src, /pre-push/);
  assert.match(src, /verify-pre-push\.cjs/);
  // 只允许这一个 hook：不要顺手加 commit-msg 之类会挡住正常提交的东西
  assert.doesNotMatch(src, /commit-msg/);
});
