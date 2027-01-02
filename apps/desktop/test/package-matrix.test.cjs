/**
 * package-matrix.test.cjs — 钉住 GitHub Actions 桌面发行矩阵。
 *
 * 发行口径：21 个模式专包 + 1 个全模式包 × Windows + macOS 两平台。
 * 每个 matrix job 只打一个 target，全部 authMode=multi，不产 guest 包。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-desktop.yml'), 'utf8');
const ciWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
const mobileWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-mobile.yml'), 'utf8');
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const modesCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'modes.catalog.json'), 'utf8'));
const MODE_TARGETS = [...Object.keys(modesCatalog.modes), 'all'];

function jobBlock(name) {
  const at = workflow.indexOf(`  ${name}:`);
  assert.notEqual(at, -1, `缺少 job ${name}`);
  const next = workflow.indexOf('\n  build-', at + 4);
  return next === -1 ? workflow.slice(at) : workflow.slice(at, next);
}

test('桌面 workflow 手动可选单模式/全模式/全部，v* 标签才自动发全套', () => {
  const beforeJobs = workflow.slice(0, workflow.indexOf('\njobs:'));
  assert.match(beforeJobs, /workflow_dispatch:/);
  assert.match(beforeJobs, /tags:\s*\n\s*-\s*['"]?v\*/);
  assert.doesNotMatch(beforeJobs, /push:\s*\n\s*branches:/, '开发分支普通 push 不应自动触发桌面构建');
  for (const target of ['full', 'all-packages', ...Object.keys(modesCatalog.modes)]) {
    assert.match(beforeJobs, new RegExp(`\\n\\s*-\\s+${target.replace(/[-]/g, '\\-')}(?:\\n|$)`), `手动选项缺 ${target}`);
  }
});

test('普通开发分支 push 不再触发三套重型 workflow', () => {
  const stripComments = (s) => s.replace(/^\s*#.*$/gm, '');
  const ciOn = stripComments(ciWorkflow.slice(0, ciWorkflow.indexOf('\njobs:')));
  const mobileOn = stripComments(mobileWorkflow.slice(0, mobileWorkflow.indexOf('\njobs:')));
  assert.match(ciOn, /push:\s*\n\s*branches:\s*\[master\]/);
  assert.doesNotMatch(ciOn, /push:\s*\n\s*branches:\s*\[[^\]]*dev0\.1-mobile/, 'CI 不应在 dev0.1-mobile 每次 push 自动跑');
  assert.match(ciOn, /pull_request:/);
  assert.match(ciOn, /workflow_dispatch:/);
  assert.doesNotMatch(mobileOn, /push:\s*\n\s*branches:/, '移动端不应在普通分支 push 自动跑');
  assert.match(mobileOn, /workflow_dispatch:/);
  assert.match(mobileOn, /tags:\s*\n\s*-\s*['"]?v\*/);
});

test('发行矩阵由 prepare 输出：21 个模式专包 + all × Windows + macOS 两平台', () => {
  const prepare = jobBlock('prepare');
  const allLine = /ALL_TARGETS="([^"]+)"/.exec(prepare);
  assert.ok(allLine, 'prepare 必须声明 ALL_TARGETS');
  assert.deepEqual(allLine[1].split(/\s+/), MODE_TARGETS);
  assert.match(prepare, /all-packages\) TARGETS="\$ALL_TARGETS"/);
  assert.match(prepare, /full\) TARGETS="all"/);
  for (const job of ['build-macos', 'build-windows']) {
    const block = jobBlock(job);
    assert.match(block, /needs: prepare/);
    assert.match(block, /matrix:/, `${job} 必须用 matrix 展开每个模式`);
    assert.match(block, /matrix:\s*\$\{\{\s*fromJSON\(needs\.prepare\.outputs\.matrix\)\s*\}\}/);
    assert.match(block, /fail-fast: false/, `${job} 单模式失败不能挡住其它模式`);
  }
});

test('全部包多租户：两 job 固定 multi，命令不带 guest', () => {
  for (const job of ['build-macos', 'build-windows']) {
    assert.match(jobBlock(job), /YZ_DEFAULT_AUTH_MODE: multi/, `${job} 必须固定多租户`);
  }
  assert.match(jobBlock('build-windows'), /--auth-mode=multi --yes/);
  assert.doesNotMatch(workflow, /--auth-mode=guest/);
  assert.doesNotMatch(workflow, /authMode[\s:=]+['"]?guest/);
});

test('构建命令引用的脚本必须真实存在（否则 CI 只会报 command not found）', () => {
  const mac = jobBlock('build-macos');
  const win = jobBlock('build-windows');
  assert.match(mac, /pnpm package:desktop:mode --mode=\$\{\{ matrix\.target \}\} --auth-mode=multi --yes/);
  assert.match(win, /pnpm package:desktop:mode --mode=\$\{\{ matrix\.target \}\} --auth-mode=multi --yes/);
  assert.equal(rootPkg.scripts?.['package:desktop:mode'], 'node scripts/package-desktop-mode.cjs');
  assert.equal(rootPkg.scripts?.['package:desktop:modes'], 'node scripts/package-desktop-modes.cjs');
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'package-desktop-mode.cjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'package-desktop-modes.cjs')));
});

test('CodeSidebar 插件弹窗不得静态 import 未选插件视图（P5 裁剪）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'packages', 'ui', 'src', 'components', 'code', 'CodeSidebar.vue'), 'utf8');
  assert.doesNotMatch(src, /from ['"][^'"]*CicdConsole\.vue['"]/);
  assert.doesNotMatch(src, /from ['"][^'"]*JavaSuite\.vue['"]/);
  assert.match(src, /resolvePluginComponent\(componentPath\)/, '必须走构建期生成表解析');
  assert.match(src, /<component :is="activePluginView"/);
});

test('每个 target 独立 artifact：名字与产物路径都带 target，避免互相覆盖', () => {
  const mac = jobBlock('build-macos');
  const win = jobBlock('build-windows');
  assert.match(mac, /name: macOS-\$\{\{ matrix\.target \}\}-DMG/);
  assert.match(mac, /path:(?: \|\s*\n\s*| )dist-release\/desktop\/\$\{\{ matrix\.target \}\}\/\*\/\*\.dmg/);
  assert.match(win, /name: Windows-\$\{\{ matrix\.target \}\}-Installer/);
  assert.match(win, /path: dist-release\/desktop\/\$\{\{ matrix\.target \}\}\/\*\/\*\.exe/);
  // 旧的按 edition 的矩阵或整树通配会把多个包混进一个 artifact
  assert.doesNotMatch(workflow, /matrix\.edition/);
  assert.doesNotMatch(workflow, /path: dist-release\/desktop\/\*\/\*\/\*\.(exe|dmg)/);
});
