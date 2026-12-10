/**
 * scripts/lib/backend-prune.cjs 的守门测试。
 *
 * 用临时目录 + 真实 fs 构造一个「迷你 dist」，验证四件最容易出错的事：
 *   ① 静态闭包只跟随相对 specifier（裸包/绝对路径不算边）
 *   ② **动态 import 跟随**（旧移动端实现不跟 → 插件间动态依赖会被误删）
 *   ③ dynamicSkipFiles 例外（index.js / 生成路由表里的动态 import 必须看不见，否则路由 gate 失效）
 *   ④ prunePatterns 只作用于基座不可达的文件（否则会删掉 base 静态引用的模块 = 启动即崩）
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  staticRelativeSpecifiers,
  dynamicRelativeSpecifiers,
  resolveCompiledImport,
  computeReachable,
  analyzeBackendClosure,
  pruneServerDist,
} = require('../lib/backend-prune.cjs');

function makeDist(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-prune-'));
  const serverSrc = path.join(root, 'apps', 'server', 'src');
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(serverSrc, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return { root, serverSrc };
}

test('staticRelativeSpecifiers / dynamicRelativeSpecifiers 只收相对字面量', () => {
  const code = [
    "import a from './a.js';",
    "export { b } from '../b.js';",
    "import fs from 'node:fs';",
    "import core from '@yan-zhi/core';",
    "const c = await import('./c.js');",
    "const d = await import(someVar);",
    "const e = await import(`./${name}.js`);",
  ].join('\n');
  const statics = staticRelativeSpecifiers(code, 'x.js').sort();
  const dynamics = dynamicRelativeSpecifiers(code, 'x.js').sort();
  assert.deepEqual(statics, ['../b.js', './a.js']);
  // ★ 变量与模板字符串在静态图里不可见 —— 只能靠 catalog 的 prunePatterns 兜
  assert.deepEqual(dynamics, ['./c.js']);
});

test('resolveCompiledImport 试 base / base.js / base/index.js', () => {
  const { serverSrc } = makeDist({
    'routes/x.js': '',
    'routes/dir/index.js': '',
  });
  assert.equal(
    resolveCompiledImport(path.join(serverSrc, 'index.js'), './routes/x.js'),
    path.join(serverSrc, 'routes', 'x.js'),
  );
  assert.equal(
    resolveCompiledImport(path.join(serverSrc, 'index.js'), './routes/dir'),
    path.join(serverSrc, 'routes', 'dir', 'index.js'),
  );
  assert.equal(resolveCompiledImport(path.join(serverSrc, 'index.js'), './nope.js'), null);
  assert.equal(resolveCompiledImport(path.join(serverSrc, 'index.js'), 'node:fs'), null);
});

test('computeReachable 跟随动态 import，但对 dynamicSkipFiles 例外', () => {
  const { serverSrc } = makeDist({
    // index.js：静态引 base；动态引插件（gate 靠这条边看不见）
    'index.js': [
      "import base from './services/base.js';",
      "const p = await import('./plugins/kept.js');",
      "const r = await import('./routes/gated.js');",
    ].join('\n'),
    'services/base.js': "import helper from './helper.js';",
    'services/helper.js': 'export default 1;',
    'plugins/kept.js': "import dep from './kept-dep.js';",
    'plugins/kept-dep.js': 'export default 1;',
    'routes/gated.js': 'export default 1;',
    'generated/build-routes.js': "export const L = { gated: () => import('../routes/gated.js') };",
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const routesTable = path.join(serverSrc, 'generated', 'build-routes.js');

  // 不设例外：动态边可见 → 插件与 gate 路由都可达
  const all = computeReachable({ roots: [indexEntry, routesTable] });
  assert.ok(all.has(path.join(serverSrc, 'plugins', 'kept.js')));
  assert.ok(all.has(path.join(serverSrc, 'routes', 'gated.js')));

  // 设例外：index.js 与路由表的动态边不可见 → 插件/gate 路由不可达，基座仍可达
  const gated = computeReachable({
    roots: [indexEntry, routesTable],
    dynamicSkipFiles: new Set([indexEntry, routesTable]),
  });
  assert.ok(gated.has(path.join(serverSrc, 'services', 'base.js')));
  assert.ok(gated.has(path.join(serverSrc, 'services', 'helper.js')));
  assert.ok(!gated.has(path.join(serverSrc, 'plugins', 'kept.js')));
  assert.ok(!gated.has(path.join(serverSrc, 'routes', 'gated.js')));
});

test('computeReachable 的 stopFiles 会截断闭包（仅用于显式场景，裁剪基座集时不用）', () => {
  const { serverSrc } = makeDist({
    'index.js': "import shared from './shared.js';\nconst p = await import('./plugins/x.js');",
    'shared.js': 'export default 1;',
    'plugins/x.js': "import only from './x-only.js';",
    'plugins/x-only.js': 'export default 1;',
  });
  const xEntry = path.join(serverSrc, 'plugins', 'x.js');
  const reach = computeReachable({
    roots: [path.join(serverSrc, 'index.js'), xEntry],
    stopFiles: new Set([xEntry]),
  });
  assert.ok(reach.has(path.join(serverSrc, 'shared.js')));
  assert.ok(!reach.has(xEntry));
  assert.ok(!reach.has(path.join(serverSrc, 'plugins', 'x-only.js')));
});

test('pruneServerDist 删除不可达文件与附属产物，保留可达文件', () => {
  const { root, serverSrc } = makeDist({
    'index.js': "import base from './services/base.js';\nconst r = await import('./routes/gated.js');",
    'services/base.js': "import h from './helper.js';\nexport default h;",
    'services/helper.js': 'export default 1;',
    'services/helper.js.map': '{}',
    'services/helper.d.ts': 'export {};',
    'routes/gated.js': 'export default 1;',
    'routes/gated.js.map': '{}',
    'plugins/unused.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');

  const report = pruneServerDist({
    distRoot: root,
    keepRoots: [indexEntry],
    dynamicSkipFiles: new Set([indexEntry]),
    log: () => {},
  });

  assert.equal(fs.existsSync(path.join(serverSrc, 'services', 'base.js')), true);
  assert.equal(fs.existsSync(path.join(serverSrc, 'services', 'helper.js')), true);
  assert.equal(fs.existsSync(path.join(serverSrc, 'services', 'helper.js.map')), true);
  assert.equal(fs.existsSync(path.join(serverSrc, 'services', 'helper.d.ts')), true);
  // gate 掉的路由与未用插件被物理删除（含 .map）
  assert.equal(fs.existsSync(path.join(serverSrc, 'routes', 'gated.js')), false);
  assert.equal(fs.existsSync(path.join(serverSrc, 'routes', 'gated.js.map')), false);
  assert.equal(fs.existsSync(path.join(serverSrc, 'plugins', 'unused.js')), false);
  assert.ok(report.removedCount >= 3);
});

test('prunePatterns 只删基座不可达的文件 —— 基座静态引用的绝不删', () => {
  const { root, serverSrc } = makeDist({
    'index.js': "import base from './services/base.js';",
    // base 静态引用了 clip 服务 → 属基座可达，pattern 命中也不许删
    'services/base.js': "import clip from './clip-render.js';\nexport default clip;",
    'services/clip-render.js': 'export default 1;',
    'services/clip-orphan.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const report = pruneServerDist({
    distRoot: root,
    keepRoots: [indexEntry],
    dynamicSkipFiles: new Set([indexEntry]),
    extraRemovePatterns: [/^services\/clip-[^/]+\.js$/],
    log: () => {},
  });

  assert.equal(
    fs.existsSync(path.join(serverSrc, 'services', 'clip-render.js')),
    true,
    '基座静态引用的 clip 模块被误删 = 启动即崩',
  );
  assert.equal(fs.existsSync(path.join(serverSrc, 'services', 'clip-orphan.js')), false);
  assert.ok(report.patternLeaks.includes('services/clip-render.js'));
});

test('dryRun 不删任何文件但给出完整清单', () => {
  const { root, serverSrc } = makeDist({
    'index.js': 'export default 1;',
    'routes/gated.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const report = pruneServerDist({
    distRoot: root,
    keepRoots: [indexEntry],
    dynamicSkipFiles: new Set([indexEntry]),
    dryRun: true,
    log: () => {},
  });
  assert.equal(fs.existsSync(path.join(serverSrc, 'routes', 'gated.js')), true);
  assert.ok(report.removed.includes('routes/gated.js'));
});

test('analyzeBackendClosure 报告「未选模块但仍被基座引用」的泄漏', () => {
  const { root, serverSrc } = makeDist({
    'index.js': "import base from './services/base.js';\nconst p = await import('./plugins/x.js');",
    // 基座静态引用了本属于插件 x 闭包的模块 → 解耦前闭包压不下去
    'services/base.js': "import leak from '../x-only.js';\nexport default leak;",
    'plugins/x.js': "import only from '../x-only.js';",
    'x-only.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const xEntry = path.join(serverSrc, 'plugins', 'x.js');
  const analysis = analyzeBackendClosure({
    distRoot: root,
    keepRoots: [indexEntry],
    excludedRoots: [{ id: 'x', root: xEntry }],
    dynamicSkipFiles: new Set([indexEntry]),
  });
  const leaked = analysis.leaks.map((l) => l.file);
  assert.ok(leaked.includes('x-only.js'), `期望报告泄漏，实际: ${JSON.stringify(leaked)}`);
});

test('failOnLeak：基座仍引用未选插件入口时抛错（防「假裁剪」）', () => {
  const { root, serverSrc } = makeDist({
    // 基座**静态**引用了未选插件入口 → 裁剪必须保留它（否则运行时崩），
    // failOnLeak 把「没裁干净」这件事变成硬失败，避免打出「名字精简、内容还在」的包。
    'index.js': "import x from './plugins/x.js';",
    'plugins/x.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const xEntry = path.join(serverSrc, 'plugins', 'x.js');
  assert.throws(
    () => pruneServerDist({
      distRoot: root,
      keepRoots: [indexEntry],
      excludedRoots: [{ id: 'x', root: xEntry }],
      dynamicSkipFiles: new Set([indexEntry]),
      failOnLeak: true,
      log: () => {},
    }),
    /未选插件入口仍被基座引用/,
  );
  // ★ 关键：它**没被删**（删了就是运行时 ERR_MODULE_NOT_FOUND）
  assert.equal(fs.existsSync(xEntry), true);
});

test('默认不传 failOnLeak：只告警不中断，且不误删基座可达文件', () => {
  const { root, serverSrc } = makeDist({
    'index.js': "import x from './plugins/x.js';",
    'plugins/x.js': "import only from '../x-only.js';",
    'x-only.js': 'export default 1;',
    'routes/unused.js': 'export default 1;',
  });
  const indexEntry = path.join(serverSrc, 'index.js');
  const xEntry = path.join(serverSrc, 'plugins', 'x.js');
  const report = pruneServerDist({
    distRoot: root,
    keepRoots: [indexEntry],
    excludedRoots: [{ id: 'x', root: xEntry }],
    dynamicSkipFiles: new Set([indexEntry]),
    log: () => {},
  });
  assert.equal(fs.existsSync(xEntry), true);
  assert.equal(fs.existsSync(path.join(serverSrc, 'x-only.js')), true);
  assert.equal(fs.existsSync(path.join(serverSrc, 'routes', 'unused.js')), false);
  assert.ok(report.leaks.some((l) => l.pluginId === 'x'));
});
