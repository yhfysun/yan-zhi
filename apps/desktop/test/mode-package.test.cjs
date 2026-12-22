/**
 * 模式专包：每模式独立应用身份 + 精确插件闭包 + 产物内不重复插件/前端。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const {
  ALL_TARGET,
  resolveModePackagePlan,
  buildIdentityArgs,
  frontendPluginSelectionForPackage,
  modePackageOutDir,
} = require(path.join(ROOT, 'scripts', 'lib', 'mode-package.cjs'));
const {
  loadCatalog,
  loadModesCatalog,
  loadOptionalPlugins,
  resolveSelection,
} = require('../scripts/lib/plugin-build-selection.cjs');
const { verifyPackagedPlugins } = require('../scripts/lib/plugin-artifact-check.cjs');
const {
  collectPluginViewFiles,
  renderGenerated,
  UI_SRC,
} = require(path.join(ROOT, 'scripts', 'lib', 'mode-build.cjs'));

const modesCatalog = loadModesCatalog();
const pluginCatalog = loadCatalog();
const optionalPlugins = loadOptionalPlugins();
const modeKeys = Object.keys(modesCatalog.modes);

function plan(target) {
  return resolveModePackagePlan({
    target,
    modesCatalog,
    pluginCatalog,
    optionalPlugins,
    resolveSelection,
  });
}

describe('模式专包计划：内容与插件闭包', () => {
  test('每个模式只编译自己，不携带其它模式', () => {
    for (const key of modeKeys) {
      const p = plan(key);
      assert.deepEqual(p.modes, [key]);
      assert.equal(p.isAll, false);
      assert.ok(p.plugins.includes('office-core'));
      assert.equal(new Set(p.plugins).size, p.plugins.length, `${key} 插件列表出现重复`);
    }
  });

  test('只选进该模式的插件 requires 闭包，不把无关功能插件复制进每个包', () => {
    assert.deepEqual(plan('office').plugins, ['office-core']);
    assert.deepEqual(plan('live').plugins, ['office-core']);
    assert.deepEqual(plan('dev').plugins, ['office-core', 'dev-mode']);
    assert.deepEqual(plan('ops').plugins, [
      'office-core', 'ops-shell', 'cicd-pipeline', 'java-suite',
    ]);
    assert.deepEqual(plan('sec').plugins, [
      'office-core', 'ops-shell', 'sec-lab', 'cicd-pipeline', 'java-suite',
    ]);
    // 无关资源/工具插件不应无脑进专包
    for (const id of ['skins', 'git-explorer', 'computer-use', 'remote-control', 'android-mirror']) {
      assert.equal(plan('ops').plugins.includes(id), false, `ops 专包不应带 ${id}`);
      assert.equal(plan('dev').plugins.includes(id), false, `dev 专包不应带 ${id}`);
    }
  });

  test('all 包 = 全部模式 + 全部内置插件；不混入可后装插件', () => {
    const p = plan(ALL_TARGET);
    assert.equal(p.isAll, true);
    assert.deepEqual(p.modes, modeKeys);
    assert.deepEqual(p.plugins, Object.keys(pluginCatalog.plugins));
    for (const opt of optionalPlugins) assert.equal(p.plugins.includes(opt.id), false);
  });
});

describe('模式专包身份：productName / appId / GUID / userData / 端口全部独立', () => {
  const plans = modeKeys.map(plan);
  const identities = plans.map((p) => p.identity);

  test('productName 为 yan-zhi-<mode>，可执行文件同名', () => {
    for (let i = 0; i < modeKeys.length; i++) {
      assert.equal(identities[i].productName, `yan-zhi-${modeKeys[i]}`);
      assert.equal(identities[i].executableName, identities[i].productName);
      assert.equal(identities[i].appId, `com.yanzhi.desktop.mode.${modeKeys[i]}`);
      assert.equal(identities[i].userDataName, `yan-zhi-${modeKeys[i]}`);
    }
  });

  test('任意两个模式专包的 appId / GUID / 端口 / userData 都不相同', () => {
    for (const field of ['productName', 'appId', 'guid', 'userDataName', 'apiPort', 'firewallRuleName']) {
      const values = identities.map((x) => x[field]);
      assert.equal(new Set(values).size, values.length, `${field} 出现重复`);
    }
    assert.equal(identities.some((x) => x.apiPort === 3001), false, '模式专包不能与全模式包抢 3001');
    for (const x of identities) {
      assert.ok(Number.isInteger(x.apiPort) && x.apiPort >= 3101 && x.apiPort <= 65535);
      assert.match(x.guid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(x.modePackage, true);
      assert.equal(x.skipPluginFrontend, true);
      assert.equal(x.allowLegacyMigration, false);
    }
  });

  test('全模式包沿用 yan-zhi 身份，不与任何模式专包重合', () => {
    const all = plan(ALL_TARGET).identity;
    assert.equal(all.productName, 'yan-zhi');
    assert.equal(all.appId, 'com.yanzhi.desktop');
    assert.equal(all.apiPort, 3001);
    assert.equal(all.userDataName, 'yan-zhi');
    assert.equal(all.guid, null, '全模式包不覆盖 GUID，保持与历史 yan-zhi 安装版同一升级键');
    assert.equal(
      buildIdentityArgs(all).some((a) => a.startsWith('--config.nsis.guid=')),
      false,
      '全模式包必须走 electron-builder 默认 GUID',
    );
    for (const x of identities) {
      assert.notEqual(all.appId, x.appId);
      assert.notEqual(all.guid, x.guid);
      assert.notEqual(all.apiPort, x.apiPort);
      assert.notEqual(all.productName, x.productName);
    }
  });

  test('electron-builder 身份参数完整且无空格（Windows shell spawn 安全）', () => {
    for (const identity of identities) {
      const args = buildIdentityArgs(identity);
      for (const key of ['appId', 'productName', 'executableName', 'guid', 'shortcutName']) {
        assert.ok(args.some((a) => a.startsWith(`--config.`) && a.includes(`=${identity[key]}`)), `${key} 未传给 builder`);
      }
      for (const arg of args) assert.equal(/\s/.test(arg), false, `身份参数含空格: ${arg}`);
    }
  });

  test('产物目录按 target 隔离：dist-release/desktop/<target>/<version>', () => {
    const a = modePackageOutDir('ops', { repoRoot: ROOT, version: '1.2.3' });
    const b = modePackageOutDir('dev', { repoRoot: ROOT, version: '1.2.3' });
    assert.notEqual(a, b);
    assert.equal(a, path.join(ROOT, 'dist-release', 'desktop', 'ops', '1.2.3'));
  });

  test('前端视图只编当前模式插件，不把后端依赖插件的另一套模式界面带进包', () => {
    const front = (target) => {
      const p = plan(target);
      return frontendPluginSelectionForPackage({
        target,
        modes: p.modes,
        plugins: p.plugins,
        modesCatalog,
        pluginCatalog,
      });
    };
    assert.deepEqual(front('office'), { ids: ['office-core'], exact: true });
    assert.deepEqual(front('live'), { ids: ['office-core'], exact: true });
    assert.deepEqual(front('sec'), { ids: ['office-core', 'sec-lab'], exact: true });
    assert.deepEqual(front('game-studio'), { ids: ['office-core', 'game-studio'], exact: true });
    const all = front(ALL_TARGET);
    assert.equal(all.exact, false);
    assert.deepEqual(all.ids, plan(ALL_TARGET).plugins);
  });

  test('sec 专包的生成表含 SecConsole，不含作为后端依赖的 OpsConsole', () => {
    const front = frontendPluginSelectionForPackage({
      target: 'sec',
      modes: ['sec'],
      plugins: plan('sec').plugins,
      modesCatalog,
      pluginCatalog,
    });
    const excludedPluginViews = Object.entries(pluginCatalog.plugins)
      .filter(([id]) => !front.ids.includes(id))
      .flatMap(([, entry]) => entry.frontendViews || []);
    const pluginViews = collectPluginViewFiles(fs, UI_SRC, {
      catalog: modesCatalog,
      modes: ['sec'],
      excludedPluginViews,
    });
    const generated = renderGenerated({
      catalog: modesCatalog,
      modes: ['sec'],
      pluginViews,
      pluginSelectionIds: front.ids,
    });
    assert.match(generated, /SecConsole\.vue/);
    assert.doesNotMatch(generated, /OpsConsole\.vue/);
    assert.doesNotMatch(generated, /JavaSuite\.vue/);
  });
});

describe('打包后插件产物硬闸', () => {
  const testCatalog = {
    plugins: {
      'office-core': { backendEntry: null },
      'ops-shell': { backendEntry: 'ops.ts', manifestExport: 'opsShellManifest' },
      'cicd-pipeline': { backendEntry: 'cicd.ts', manifestExport: 'cicdManifest' },
    },
  };

  function fixture(actual = ['ops-shell', 'cicd-pipeline'], mutate = () => {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-plugin-artifact-'));
    const resourcesDir = path.join(root, 'resources');
    const builtin = path.join(resourcesDir, 'server', 'dist', 'plugins', 'builtin');
    fs.mkdirSync(builtin, { recursive: true });
    for (const id of actual) {
      fs.mkdirSync(path.join(builtin, id, 'backend'), { recursive: true });
      fs.writeFileSync(path.join(builtin, id, 'manifest.json'), JSON.stringify({ id }));
      fs.writeFileSync(
        path.join(builtin, id, 'backend', 'index.js'),
        id === 'ops-shell' ? 'export const opsShellManifest = {}' : 'export const cicdManifest = {}',
      );
    }
    mutate({ root, resourcesDir, builtin });
    return root;
  }

  test('目录与选择集一致、无重复前端、无跨插件内联时通过', () => {
    const root = fixture();
    try {
      const result = verifyPackagedPlugins({
        resourcesDir: path.join(root, 'resources'),
        editionConfig: {
          plugins: ['office-core', 'ops-shell', 'cicd-pipeline'],
          identity: { modePackage: true, skipPluginFrontend: true },
        },
        pluginCatalog: testCatalog,
      });
      assert.deepEqual(result.problems, []);
      assert.deepEqual(result.actual, ['cicd-pipeline', 'ops-shell']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('未选插件被当前模式源码引用并内联时不算重复插件', () => {
    const root = fixture(['cicd-pipeline'], ({ builtin }) => {
      fs.writeFileSync(
        path.join(builtin, 'cicd-pipeline', 'backend', 'index.js'),
        'export const cicdManifest = {}; export const opsShellManifest = {};',
      );
    });
    try {
      const result = verifyPackagedPlugins({
        resourcesDir: path.join(root, 'resources'),
        editionConfig: {
          plugins: ['office-core', 'cicd-pipeline'],
          identity: { modePackage: true, skipPluginFrontend: true },
        },
        pluginCatalog: testCatalog,
      });
      assert.deepEqual(result.problems, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('未选插件、缺清单、重复前端、跨插件内联都会报错', () => {
    const root = fixture(['ops-shell', 'cicd-pipeline', 'dev-mode'], ({ builtin }) => {
      fs.rmSync(path.join(builtin, 'cicd-pipeline', 'manifest.json'));
      fs.mkdirSync(path.join(builtin, 'ops-shell', 'frontend'), { recursive: true });
      fs.writeFileSync(path.join(builtin, 'ops-shell', 'frontend', 'index.mjs'), 'export default {}');
      fs.writeFileSync(
        path.join(builtin, 'ops-shell', 'backend', 'index.js'),
        'export const opsShellManifest = {}; export const cicdManifest = {};',
      );
    });
    try {
      const result = verifyPackagedPlugins({
        resourcesDir: path.join(root, 'resources'),
        editionConfig: {
          plugins: ['office-core', 'ops-shell', 'cicd-pipeline'],
          identity: { modePackage: true, skipPluginFrontend: true },
        },
        pluginCatalog: testCatalog,
      });
      const text = result.problems.join('\n');
      assert.match(text, /未选插件目录/);
      assert.match(text, /缺 manifest\.json/);
      assert.match(text, /前端被重复打进插件目录/);
      assert.match(text, /内联了其它插件/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
