/**
 * 插件后端去重守门。
 *
 * ops-shell 与 cicd-pipeline 存在互相引用；打包时必须分别指向对方**唯一一份**
 * 运行期插件包，不能在两个 backend/index.js 里各内联一份完整实现。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SERVER_SRC = path.join(ROOT, 'apps', 'server', 'src', 'plugins');
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'plugins.catalog.json'), 'utf8'));

test('跨插件相对 import 在双方均选中时改走运行期唯一插件包', async () => {
  const { crossPluginRuntimeTarget } = await import('../scripts/build-plugins.mjs');
  const selectedIds = new Set(['office-core', 'ops-shell', 'cicd-pipeline', 'java-suite']);

  assert.equal(
    crossPluginRuntimeTarget({
      importer: path.join(SERVER_SRC, 'cicd-pipeline.ts'),
      specifier: './ops-shell.js',
      catalog: CATALOG,
      currentId: 'cicd-pipeline',
      selectedIds,
    }),
    'ops-shell',
  );
  assert.equal(
    crossPluginRuntimeTarget({
      importer: path.join(SERVER_SRC, 'ops-shell.ts'),
      specifier: './cicd-pipeline.js',
      catalog: CATALOG,
      currentId: 'ops-shell',
      selectedIds,
    }),
    'cicd-pipeline',
  );
});

test('对方未选中时不做跨插件运行期外置（保留单插件可独立构建）', async () => {
  const { crossPluginRuntimeTarget } = await import('../scripts/build-plugins.mjs');
  assert.equal(
    crossPluginRuntimeTarget({
      importer: path.join(SERVER_SRC, 'cicd-pipeline.ts'),
      specifier: './ops-shell.js',
      catalog: CATALOG,
      currentId: 'cicd-pipeline',
      selectedIds: new Set(['office-core', 'cicd-pipeline']),
    }),
    null,
  );
});
