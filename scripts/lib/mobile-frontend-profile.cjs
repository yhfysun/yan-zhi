/**
 * 移动端前端构建配置解析（唯一真相源 = build/mobile.catalog.json）。
 *
 * 所有移动端 Vite 构建都通过这里生成 `generated/build-modes.ts`：
 *   - 未选模式的动态 import 在源码层就不存在，Rollup 不会产出对应 chunk；
 *   - 未选插件的视图同样不进装载表；
 *   - 不依赖磁盘上的全量生成文件，避免某条构建入口绕过 profile 裁剪。
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  REPO_ROOT,
  loadMobileProfile,
  resolveMobilePlugins,
  assertMobileProfile,
} = require('./mobile-build-profile.cjs');
const {
  UI_SRC,
  readCatalog,
  matchViewPattern,
  collectPluginViewFiles,
  renderGenerated,
} = require('./mode-build.cjs');

const PLUGIN_CATALOG_PATH = path.join(REPO_ROOT, 'build', 'plugins.catalog.json');

function parseCsv(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parsed = String(value).split(/[,\s]+/).map((item) => item.trim()).filter(Boolean);
  return parsed.length ? parsed : null;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function excludedPluginViews(pluginCatalog, selectedPluginIds) {
  const selected = new Set(selectedPluginIds);
  return Object.entries(pluginCatalog.plugins || {})
    .filter(([id]) => !selected.has(id))
    .flatMap(([, entry]) => entry.frontendViews || []);
}

/**
 * 解析本次移动端构建选择集，并生成可直接交给 Vite 的 build-modes 模块源码。
 *
 * 环境变量由 build-mobile-web.cjs / build-android-slim.cjs 注入，方便自定义
 * profile / modes / plugins；直接运行 vite build 时默认使用 catalog 的 default profile。
 */
function resolveMobileFrontendPlan({
  profile = process.env.YZ_MOBILE_PROFILE || undefined,
  modes = parseCsv(process.env.YZ_MOBILE_MODES),
  plugins = parseCsv(process.env.YZ_MOBILE_PLUGINS),
  pluginCatalogPath = PLUGIN_CATALOG_PATH,
  modesCatalogPath = undefined,
} = {}) {
  const profileConfig = loadMobileProfile({ profile, modes, plugins });
  const pluginCatalog = readJson(pluginCatalogPath);
  const modesCatalog = readCatalog(fs, modesCatalogPath);
  assertMobileProfile({
    profile: profileConfig,
    catalog: pluginCatalog,
    modesCatalog,
  });

  const pluginIds = resolveMobilePlugins(profileConfig, pluginCatalog);
  const excludedViews = excludedPluginViews(pluginCatalog, pluginIds);
  const pluginViews = collectPluginViewFiles(fs, UI_SRC, {
    catalog: modesCatalog,
    modes: profileConfig.modes,
    excludedPluginViews: excludedViews,
  }).filter((rel) => !excludedViews.some((pattern) => matchViewPattern(pattern, rel)));

  const source = renderGenerated({
    catalog: modesCatalog,
    modes: profileConfig.modes,
    pluginViews,
    pluginSelectionIds: pluginIds,
  });

  return {
    profile: profileConfig,
    pluginIds,
    excludedPluginViews: excludedViews,
    source,
  };
}

module.exports = {
  parseCsv,
  resolveMobileFrontendPlan,
};
