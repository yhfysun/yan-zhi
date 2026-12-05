/**
 * package-matrix.test.cjs — 钉住 GitHub Actions 桌面发行矩阵。
 *
 * 发行口径（2026-12-05 确认）：lite / basic / pro 三档 × Windows + macOS 两平台
 * = 6 个包，全部 authMode=multi，不产 guest 包。三档安装包文件名相同
 * （artifactName 固定），所以产物目录与 artifact 名都必须带档位，不能用一个通配
 * 上传把三档混在一起。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-desktop.yml'), 'utf8');
const desktopPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8'));
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function jobBlock(name) {
  const at = workflow.indexOf(`  ${name}:`);
  assert.notEqual(at, -1, `缺少 job ${name}`);
  const next = workflow.indexOf('\n  build-', at + 4);
  return next === -1 ? workflow.slice(at) : workflow.slice(at, next);
}

test('发行矩阵是 lite / basic / pro 三档 × Windows + macOS 两平台', () => {
  for (const job of ['build-macos', 'build-windows']) {
    const block = jobBlock(job);
    assert.match(block, /matrix:/, `${job} 必须用 matrix 展开三档`);
    assert.match(block, /edition: \[lite, basic, pro\]/, `${job} 的档位矩阵不完整`);
    assert.match(block, /fail-fast: false/, `${job} 单档失败不能挡住其它档位`);
  }
});

test('六个包全部多租户：两 job 固定 multi，命令不带 guest', () => {
  for (const job of ['build-macos', 'build-windows']) {
    assert.match(jobBlock(job), /YZ_DEFAULT_AUTH_MODE: multi/, `${job} 必须固定多租户`);
  }
  assert.match(jobBlock('build-windows'), /--auth-mode=multi --yes/);
  assert.doesNotMatch(workflow, /--auth-mode=guest/);
  assert.doesNotMatch(workflow, /authMode[\s:=]+['"]?guest/);
});

test('构建命令引用的脚本必须真实存在（否则 CI 只会报 command not found）', () => {
  const mac = jobBlock('build-macos');
  assert.match(mac, /electron:build:\$\{\{ matrix\.edition \}\}/);
  for (const edition of ['lite', 'basic', 'pro']) {
    assert.ok(desktopPkg.scripts?.[`electron:build:${edition}`], `缺 electron:build:${edition}`);
    assert.ok(rootPkg.scripts?.[`package:desktop:${edition}`], `缺 package:desktop:${edition}`);
  }
  assert.match(jobBlock('build-windows'), /pnpm package:desktop:\$\{\{ matrix\.edition \}\}/);
});

test('CodeSidebar 插件弹窗不得静态 import 未选插件视图（P5 裁剪）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'packages', 'ui', 'src', 'components', 'code', 'CodeSidebar.vue'), 'utf8');
  assert.doesNotMatch(src, /from ['"][^'"]*CicdConsole\.vue['"]/);
  assert.doesNotMatch(src, /from ['"][^'"]*JavaSuite\.vue['"]/);
  assert.match(src, /resolvePluginComponent\(componentPath\)/, '必须走构建期生成表解析');
  assert.match(src, /<component :is="activePluginView"/);
});

test('每档独立 artifact：名字与产物路径都带档位，避免三档同名安装包互相覆盖', () => {
  const mac = jobBlock('build-macos');
  const win = jobBlock('build-windows');
  assert.match(mac, /name: macOS-\$\{\{ matrix\.edition \}\}-DMG/);
  assert.match(mac, /path: dist-release\/desktop\/\$\{\{ matrix\.edition \}\}\/\*\/\*\.dmg/);
  assert.match(win, /name: Windows-\$\{\{ matrix\.edition \}\}-Installer/);
  assert.match(win, /path: dist-release\/desktop\/\$\{\{ matrix\.edition \}\}\/\*\/\*\.exe/);
  // 旧的整树通配会把三档同名 exe/dmg 混进一个 artifact
  assert.doesNotMatch(workflow, /path: dist-release\/desktop\/\*\/\*\/\*\.(exe|dmg)/);
});
