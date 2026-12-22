/**
 * 模式专包内的插件产物硬闸（afterPack 调用，Windows/macOS/Linux 同一口径）。
 *
 * 防的是构建成功但内容错了的三类静默问题：
 *   1) 选择集之外的插件目录混进包；
 *   2) 选中插件缺目录/清单；
 *   3) 一个插件的 backend/index.js 又内联了另一个插件的清单或前端副本。
 */
const fsDefault = require('node:fs');
const path = require('node:path');

function listDirs(dir, fs = fsDefault) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function verifyPackagedPlugins({
  resourcesDir,
  editionConfig,
  pluginCatalog,
  fs = fsDefault,
}) {
  const identity = editionConfig?.identity;
  if (!identity?.modePackage) return { skipped: true, problems: [], actual: [], expected: [] };

  const problems = [];
  const selected = Array.isArray(editionConfig.plugins) ? editionConfig.plugins : [];
  const entries = pluginCatalog?.plugins || {};
  const expected = selected
    .filter((id) => id !== 'office-core' && entries[id]?.backendEntry)
    .sort();
  const builtinDir = path.join(resourcesDir, 'server', 'dist', 'plugins', 'builtin');
  const rawEntries = fs.existsSync(builtinDir)
    ? fs.readdirSync(builtinDir, { withFileTypes: true })
    : [];
  const actual = rawEntries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const strayFiles = rawEntries.filter((e) => !e.isDirectory()).map((e) => e.name).sort();

  for (const f of strayFiles) problems.push(`builtin 根下有多余文件: ${f}`);
  for (const id of actual) {
    if (!expected.includes(id)) problems.push(`未选插件目录出现在包内: ${id}`);
  }
  for (const id of expected) {
    if (!actual.includes(id)) {
      problems.push(`选中插件缺目录: ${id}`);
      continue;
    }
    if (!fs.existsSync(path.join(builtinDir, id, 'manifest.json'))) {
      problems.push(`插件缺 manifest.json: ${id}`);
    }
    if (identity.skipPluginFrontend && fs.existsSync(path.join(builtinDir, id, 'frontend', 'index.mjs'))) {
      problems.push(`插件前端被重复打进插件目录: ${id}/frontend/index.mjs`);
    }
  }

  // 与 build-plugins 的构建期断言同口径：每个 backend 只能带自己的清单，
  // 不得把另一个**选中**插件入口整份内联进来（跨插件引用必须走运行期唯一包）。
  // 未选插件不在安装包里，若单模式源码依赖它的一小段能力，只能随该模式内联。
  const exports = Object.entries(entries)
    .filter(([id, e]) => (
      id !== 'office-core'
      && expected.includes(id)
      && typeof e?.manifestExport === 'string'
      && e.manifestExport
    ))
    .map(([id, e]) => ({ id, symbol: e.manifestExport }));
  for (const id of actual) {
    const file = path.join(builtinDir, id, 'backend', 'index.js');
    if (!fs.existsSync(file)) continue;
    let src;
    try { src = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const other of exports) {
      if (other.id === id) continue;
      if (src.includes(other.symbol)) {
        problems.push(`插件 ${id} 的 backend 内联了其它插件 ${other.id}（${other.symbol}）`);
      }
    }
  }

  return { skipped: false, problems, actual, expected };
}

module.exports = { verifyPackagedPlugins };
