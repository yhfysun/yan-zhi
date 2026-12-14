/**
 * 桌面模式专包的单一真相源（纯逻辑，无副作用）。
 *
 * 一个模式专包 = 一个独立应用：
 *   · 只编译该模式页面与该模式插件的 requires 闭包；
 *   · productName / appId / NSIS GUID / 用户数据目录 / 端口 / 防火墙规则均与其它包不同；
 *   · 不重复构建插件前端副本（主 web-dist 已带选中视图），插件后端在外置链上只保留一份。
 *
 * `all` 是全模式包：沿用历史 `yan-zhi` 身份、3001 端口和 `%APPDATA%/yan-zhi`，
 * 因此全模式包仍是现有安装版的直接升级；各模式专包则用 `yan-zhi-<mode>`，可与全模式包
 * 及其它模式专包并排安装、并排运行。
 */
const crypto = require('node:crypto');

const ALL_TARGET = 'all';
const LEGACY_ALL_IDENTITY = Object.freeze({
  target: ALL_TARGET,
  mode: null,
  label: '全模式',
  displayName: '言智',
  productName: 'yan-zhi',
  appId: 'com.yanzhi.desktop',
  // null = 不覆盖 electron-builder 的默认 GUID，保持与历史 yan-zhi 安装版同一卸载键。
  guid: null,
  executableName: 'yan-zhi',
  userDataName: 'yan-zhi',
  sharedDataName: 'yan-zhi',
  apiPort: 3001,
  shortcutName: '言智',
  firewallRuleName: 'yan-zhi-backend',
  modePackage: true,
  allowLegacyMigration: true,
  skipPluginFrontend: true,
});

function normalizeTarget(raw) {
  return String(raw ?? '').trim();
}

function shortModeLabel(key, label) {
  if (key === 'live') return '直播模式';
  return String(label || key || '').replace(/模式$/, '');
}

function uuidV5(name, namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8') {
  const nsBytes = Buffer.from(String(namespace).replace(/-/g, ''), 'hex');
  if (nsBytes.length !== 16) throw new Error(`uuidV5 namespace 非法: ${namespace}`);
  const hash = crypto.createHash('sha1')
    .update(nsBytes)
    .update(Buffer.from(String(name), 'utf8'))
    .digest()
    .subarray(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function packagePortForMode(modeDef, index) {
  const explicit = Number(modeDef?.packagePort);
  if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 65535) return explicit;
  return 3101 + index;
}

function singleModeIdentity({ key, def, index }) {
  const productName = `yan-zhi-${key}`;
  const appId = `com.yanzhi.desktop.mode.${key}`;
  const short = shortModeLabel(key, def.label);
  const shortcutMode = short.replace(/\s+/g, '');
  return {
    target: key,
    mode: key,
    label: def.label,
    displayName: `言智·${short}`,
    productName,
    appId,
    guid: uuidV5(appId),
    executableName: productName,
    userDataName: productName,
    sharedDataName: productName,
    apiPort: packagePortForMode(def, index),
    shortcutName: `言智·${shortcutMode}`,
    firewallRuleName: `yan-zhi-backend-${key}`,
    modePackage: true,
    allowLegacyMigration: false,
    skipPluginFrontend: true,
  };
}

function buildPackageIdentity({ target, modesCatalog }) {
  const modes = Object.keys(modesCatalog?.modes || {});
  if (target === ALL_TARGET) return { ...LEGACY_ALL_IDENTITY };
  if (!target || !modes.includes(target)) {
    throw new Error(`未知模式包: ${target || '(空)'}（可选 ${modes.join(' / ')} / ${ALL_TARGET}）`);
  }
  const index = modes.indexOf(target);
  return singleModeIdentity({ key: target, def: modesCatalog.modes[target], index });
}

function dedupe(list) {
  return [...new Set((list || []).filter(Boolean))];
}

/**
 * 解析一个模式专包/全模式包的完整计划。
 *
 * @param {object} opts
 * @param {string} opts.target             模式 key 或 `all`
 * @param {object} opts.modesCatalog        build/modes.catalog.json
 * @param {object} opts.pluginCatalog       build/plugins.catalog.json
 * @param {Function} [opts.resolveSelection] 插件选择器（默认采用桌面打包共用实现）
 * @param {Array} [opts.optionalPlugins]    可选插件列表（默认空；模式包不会自带可选插件）
 */
function resolveModePackagePlan({
  target: rawTarget,
  modesCatalog,
  pluginCatalog,
  resolveSelection,
  optionalPlugins = [],
}) {
  const target = normalizeTarget(rawTarget);
  const allModes = Object.keys(modesCatalog?.modes || {});
  if (!allModes.length) throw new Error('modes.catalog.json 缺少 modes 段');
  if (!pluginCatalog?.plugins || !Object.keys(pluginCatalog.plugins).length) {
    throw new Error('plugins.catalog.json 缺少 plugins 段');
  }

  const identity = buildPackageIdentity({ target, modesCatalog });
  const isAll = target === ALL_TARGET;
  const modes = isAll ? allModes.slice() : [target];

  const selectionFn = resolveSelection || ((opts) => require('../../apps/desktop/scripts/lib/plugin-build-selection.cjs')
    .resolveSelection(opts));

  let selection;
  if (isAll) {
    selection = selectionFn({
      catalog: pluginCatalog,
      optional: optionalPlugins,
      plugins: 'all',
    });
  } else {
    const modeDef = modesCatalog.modes[target];
    const requested = modeDef.pluginId ? [modeDef.pluginId] : ['office-core'];
    selection = selectionFn({
      catalog: pluginCatalog,
      optional: optionalPlugins,
      plugins: requested.join(','),
    });
  }

  const pluginIds = dedupe(selection.ids);
  if (pluginIds.length !== selection.ids.length) {
    throw new Error(`插件选择集出现重复 id: ${selection.ids.join(', ')}`);
  }
  const allIds = Object.keys(pluginCatalog.plugins);
  const included = new Set(pluginIds);
  const excluded = dedupe([
    ...(selection.excluded || []),
    ...allIds.filter((id) => !included.has(id)),
  ]);

  return {
    target,
    isAll,
    modes,
    plugins: pluginIds,
    pluginSelection: { ...selection, ids: pluginIds, excluded },
    identity,
    hasComputerUse: pluginIds.includes('computer-use'),
  };
}

function buildIdentityArgs(identity) {
  if (!identity || typeof identity !== 'object') return [];
  if (!identity.modePackage) return [];
  const required = ['appId', 'productName', 'executableName', 'shortcutName'];
  for (const key of required) {
    if (typeof identity[key] !== 'string' || !identity[key].trim()) {
      throw new Error(`模式包 identity 缺字段: ${key}`);
    }
  }
  const args = [
    `--config.appId=${identity.appId}`,
    `--config.productName=${identity.productName}`,
    `--config.executableName=${identity.executableName}`,
    `--config.nsis.shortcutName=${identity.shortcutName}`,
  ];
  if (typeof identity.guid === 'string' && identity.guid.trim()) {
    args.push(`--config.nsis.guid=${identity.guid}`);
  }
  return args;
}

/**
 * 模式专包的前端视图选择集。
 *
 * 后端插件需要 requires 闭包（如 sec 依赖 ops-shell 的 SSH 能力），但前端只应编入
 * 当前模式自己的插件视图，否则依赖插件的另一套模式工作台也会成为多余 chunk。
 * `exact: true` 让 select-modes 不经 requires 自动补全前端插件列表。
 */
function frontendPluginSelectionForPackage({
  target,
  modes = [],
  plugins = [],
  modesCatalog,
  pluginCatalog,
}) {
  if (!target) return { ids: null, exact: false };
  if (target === ALL_TARGET) return { ids: dedupe(plugins), exact: false };
  const keep = new Set(['office-core']);
  for (const mode of modes || []) {
    const pluginId = modesCatalog?.modes?.[mode]?.pluginId;
    if (pluginId) keep.add(pluginId);
  }
  const ids = Object.keys(pluginCatalog?.plugins || {}).filter((id) => keep.has(id));
  return { ids, exact: true };
}

function modePackageOutDir(target, { repoRoot, version, outRoot = 'dist-release' }) {
  const safe = normalizeTarget(target).replace(/[\\/:*?"<>|\s]+/g, '-');
  if (!safe || safe === '.' || safe === '..') throw new Error(`模式包输出目录名非法: ${target}`);
  return require('node:path').resolve(repoRoot, outRoot, 'desktop', safe, version || '0.0.0');
}

module.exports = {
  ALL_TARGET,
  LEGACY_ALL_IDENTITY,
  normalizeTarget,
  shortModeLabel,
  uuidV5,
  buildPackageIdentity,
  resolveModePackagePlan,
  buildIdentityArgs,
  frontendPluginSelectionForPackage,
  modePackageOutDir,
};
