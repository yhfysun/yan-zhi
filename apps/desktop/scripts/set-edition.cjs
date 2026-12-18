#!/usr/bin/env node
/**
 * 版本档落地脚本（打包前置步骤）。
 *
 * 把「这个包是什么档」写成 `apps/desktop/edition.json`，供两条链路读取：
 *   1. `main.cjs` 拉起后端时注入 env（YZ_EDITION / YZ_DEFAULT_EDITION）→ 后端据此
 *      算 allowedModes，前端只消费接口返回的 modes；
 *   2. `electron-builder` 读同一份文件决定产物名后缀。
 *
 * 为什么不直接把 env 写进 yml：electron-builder 的 `env` 段只影响构建进程，不影响
 * **运行时** Electron 主进程拉起的后端 —— 后者由 main.cjs 自己 spawn，必须显式传。
 *
 * 用法：
 *   node scripts/set-edition.cjs lite
 *   node scripts/set-edition.cjs basic
 *   node scripts/set-edition.cjs pro
 *   YZ_ARTIFACT_SUFFIX=-v2 node scripts/set-edition.cjs pro   # 自定义产物名后缀
 */
const fs = require('fs');
const path = require('path');
const { readCatalog, parseModesArg, resolveModes } = require('../../../scripts/lib/mode-build.cjs');
const { resolveModePackagePlan, uuidV5 } = require('../../../scripts/lib/mode-package.cjs');
const { artifactSuffixFor, resolvePresetLicenseEdition } = require('./lib/pack-helpers.cjs');
const {
  loadCatalog: loadPluginCatalog,
  loadModesCatalog,
  loadOptionalPlugins,
  resolveSelection,
  resolveBuildModes,
  selectionFromEnv,
} = require('./lib/plugin-build-selection.cjs');
const { loadPetCatalog, resolvePetSelection } = require('../../../scripts/lib/pet-selection.cjs');

const EDITIONS = ['lite', 'basic', 'pro'];

const LABEL = {
  lite: '阉割版',
  basic: '基础版',
  pro: '高级版',
};

const AUTH_MODE = String(process.env.YZ_DEFAULT_AUTH_MODE || 'multi').trim().toLowerCase();
if (AUTH_MODE !== 'guest' && AUTH_MODE !== 'multi') {
  console.error(`[set-edition] YZ_DEFAULT_AUTH_MODE 非法: ${AUTH_MODE}（可选 guest / multi）`);
  process.exit(1);
}
const PRODUCT_MODE = String(process.env.YZ_PRODUCT_MODE || 'enterprise').trim().toLowerCase() === 'personal'
  ? 'personal'
  : 'enterprise';
const DESKTOP_FLAVOR = String(process.env.YZ_DESKTOP_FLAVOR || '').trim().toLowerCase();
const LOCAL_ENTERPRISE_SUFFIX = String(process.env.YZ_ARTIFACT_SUFFIX || '').trim() === '-local-enterprise';

const edition = process.argv[2];
if (!EDITIONS.includes(edition)) {
  console.error(`[set-edition] 用法: node scripts/set-edition.cjs <${EDITIONS.join('|')}>`);
  console.error(`[set-edition] 收到: ${edition === undefined ? '(空)' : edition}`);
  process.exit(1);
}

let defaultEdition;
try {
  defaultEdition = resolvePresetLicenseEdition(edition, process.env.YZ_DEFAULT_LICENSE_EDITION);
} catch (e) {
  console.error(`[set-edition] ${e.message}`);
  process.exit(1);
}

// ★ 构建内容插件（P5）：YZ_BUILD_PLUGINS（package --plugins / --modes 映射、build-all 逐档下发）
//   优先；否则三维解读 catalog.editionPresets[档位]。写进 edition.json 后两条链路消费：
//     · main.cjs → YZ_BUILD_PLUGINS / YZ_BUILD_PLUGINS_EXCLUDED 传给后端（未选插件不注册）；
//     · 打包脚本据此 prune 内置插件目录（未选不进包）。
const pluginCatalog = loadPluginCatalog();
const modesCatalog = loadModesCatalog();
const optionalPlugins = loadOptionalPlugins();
const packageModeTarget = String(process.env.YZ_PACKAGE_MODE || '').trim();
let modePackagePlan = null;
if (packageModeTarget) {
  try {
    modePackagePlan = resolveModePackagePlan({
      target: packageModeTarget,
      modesCatalog: { modes: modesCatalog.modes || {} },
      pluginCatalog,
      optionalPlugins,
      resolveSelection,
    });
  } catch (e) {
    console.error(`[set-edition] 模式包身份非法: ${e.message}`);
    process.exit(1);
  }
  const envSelection = selectionFromEnv();
  const sameSet = (a, b) => a.length === b.length && a.every((v) => b.includes(v));
  if (envSelection.plugins && !sameSet(envSelection.plugins, modePackagePlan.plugins)) {
    console.error(
      `[set-edition] YZ_BUILD_PLUGINS 与模式包计划不一致：` +
        `收到 ${envSelection.plugins.join(',')}，期望 ${modePackagePlan.plugins.join(',')}`,
    );
    process.exit(1);
  }
  if (envSelection.modes && !sameSet(envSelection.modes, modePackagePlan.modes)) {
    console.error(
      `[set-edition] YZ_BUILD_MODES 与模式包计划不一致：` +
        `收到 ${envSelection.modes.join(',')}，期望 ${modePackagePlan.modes.join(',')}`,
    );
    process.exit(1);
  }
}
let pluginSelection;
if (modePackagePlan) {
  pluginSelection = modePackagePlan.pluginSelection;
} else {
  try {
    pluginSelection = process.env.YZ_BUILD_PLUGINS
      ? resolveSelection({ catalog: pluginCatalog, plugins: process.env.YZ_BUILD_PLUGINS })
      : resolveSelection({ catalog: pluginCatalog, editions: [edition] });
  } catch (e) {
    console.error(`[set-edition] 插件选择集非法: ${e.message}`);
    process.exit(1);
  }
}

// ★ 构建内容模式：插件贡献模式 ∪ 档位预设模式。
//   · 显式 YZ_BUILD_MODES（package --modes）最高优先；
//   · 否则 learning 这类无插件内置模式必须从档位预设补齐，不能只按插件推导。
//   写进 edition.json 后，main.cjs 通过 YZ_BUILD_MODES 传给后端，
//   license.ts 用它算「物理编译进来的模式 ∩ 授权档」。
const modesCatalogForResolve = readCatalog();
let buildModes;
const explicitModes = parseModesArg(process.env.YZ_BUILD_MODES);
if (modePackagePlan) {
  buildModes = modePackagePlan.modes;
} else if (explicitModes) {
  try {
    resolveModes({ catalog: modesCatalogForResolve, modes: explicitModes });
  } catch (e) {
    console.error(`[set-edition] 模式参数非法: ${e.message}`);
    process.exit(1);
  }
}
if (!buildModes) {
  buildModes = resolveBuildModes({
    pluginsCatalog: pluginCatalog,
    pluginIds: pluginSelection.ids,
    editions: [edition],
    modesCatalog,
    explicitModes,
  });
}
if (!buildModes.length) {
  console.error('[set-edition] 构建模式为空：选中插件里没有任何模式插件（至少要有 office-core）');
  process.exit(1);
}
// 自定义模式时后缀带模式短码，避免同一档位不同模式组合的安装包互相覆盖；
// YZ_ARTIFACT_SUFFIX（package.cjs --name 透传）优先级最高，原样作为后缀。
const customSuffix = modePackagePlan
  ? `-${modePackagePlan.target}`
  : artifactSuffixFor({
  edition,
  modes: process.env.YZ_BUILD_MODES || process.env.YZ_BUILD_PLUGINS ? buildModes : null,
  override: process.env.YZ_ARTIFACT_SUFFIX,
  });

// ★ 宠物资源选择集（--pets，与插件维度正交）：YZ_BUILD_PETS（package.cjs / build-all 下发）
//   原样留痕；不传 = 全量（与历史包一致）。main.cjs 读 edition.json.pets 决定宠物入口是否可用，
//   前端构建也会按同一选择集排除未选精灵图/VRM（apps/desktop/vite.config.ts）。
let petSelection;
try {
  petSelection = resolvePetSelection({
    catalog: loadPetCatalog(),
    pets: process.env.YZ_BUILD_PETS ?? null,
  });
} catch (e) {
  console.error(`[set-edition] --pets 非法: ${e.message}`);
  process.exit(1);
}

const outPath = path.join(__dirname, '..', 'edition.json');
const personalIdentity = PRODUCT_MODE === 'personal' && !modePackagePlan
  ? {
      target: 'personal',
      mode: null,
      label: '本地个人版',
      displayName: '言智·本地个人版',
      productName: 'yan-zhi-personal',
      appId: 'com.yanzhi.local.personal',
      guid: uuidV5('com.yanzhi.local.personal'),
      executableName: 'yan-zhi-personal',
      userDataName: 'yan-zhi-personal',
      sharedDataName: 'yan-zhi-personal',
      apiPort: 3003,
      shortcutName: '言智·本地个人版',
      firewallRuleName: 'yan-zhi-backend-personal',
      modePackage: true,
      allowLegacyMigration: false,
      skipPluginFrontend: false,
    }
  : null;
const enterpriseIdentity = PRODUCT_MODE === 'enterprise'
  && !modePackagePlan
  && (DESKTOP_FLAVOR === 'enterprise' || LOCAL_ENTERPRISE_SUFFIX)
  ? {
      target: 'local-enterprise',
      mode: null,
      label: '本地企业版',
      displayName: '言智·本地企业版',
      productName: 'yan-zhi-local-enterprise',
      appId: 'com.yanzhi.local.enterprise',
      guid: uuidV5('com.yanzhi.local.enterprise'),
      executableName: 'yan-zhi-local-enterprise',
      userDataName: 'yan-zhi-local-enterprise',
      sharedDataName: 'yan-zhi-local-enterprise',
      apiPort: 3002,
      shortcutName: '言智·本地企业版',
      firewallRuleName: 'yan-zhi-backend-local-enterprise',
      modePackage: true,
      allowLegacyMigration: false,
      skipPluginFrontend: false,
    }
  : null;
const packageIdentity = modePackagePlan
  ? modePackagePlan.identity
  : personalIdentity || enterpriseIdentity;
const payload = {
  edition,
  /** 预置授权码档位（可被 YZ_DEFAULT_LICENSE 整码覆盖，见 apps/server/src/license.ts）。 */
  defaultEdition,
  label: LABEL[edition],
  /** 本次构建物理包含的模式（决定包里有哪些代码）。 */
  modes: buildModes,
  /** 本次构建物理包含的插件（P5）；pluginsExcluded 供后端跳过注册（未装即不存在）。 */
  plugins: pluginSelection.ids,
  pluginsExcluded: pluginSelection.excluded,
  /** 本次构建随包的宠物资源（2D 包 id + 3D 模型 id）；空数组 = 宠物入口降级隐藏。 */
  pets: petSelection.ids,
  /** 产物名后缀，与 electron-builder.full.yml 的 artifactName 对应。 */
  artifactSuffix: customSuffix,
  /** 发行版默认鉴权模式；multi 发行包固定多用户，普通包可由 host-config 覆盖。 */
  authMode: AUTH_MODE,
  /** 产品形态：enterprise=企业版（多用户/租户）；personal=个人版（无登录、独立 personal.db）。 */
  productMode: PRODUCT_MODE,
  /** 模式专包的应用身份；主进程、electron-builder 与安装器都消费这一份。 */
  ...(packageIdentity ? { identity: packageIdentity } : {}),
};

fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');

console.log(`[set-edition] 已写入 ${path.relative(process.cwd(), outPath)}`);
console.log(`[set-edition] 构建档: ${edition}（${LABEL[edition]}）→ 模式: ${buildModes.join(', ')}`);
console.log(
  `[set-edition] 插件: ${pluginSelection.ids.length} 个（${pluginSelection.source}）` +
    (pluginSelection.excluded.length ? `，排除 ${pluginSelection.excluded.join(', ')}` : ''),
);
console.log(
  `[set-edition] 宠物: ${petSelection.ids.length ? petSelection.ids.join(', ') : '(无 —— 入口降级隐藏)'}` +
    (petSelection.excluded.length ? `，排除 ${petSelection.excluded.join(', ')}` : ''),
);
console.log(`[set-edition] 预置码档: ${defaultEdition}`);
console.log(`[set-edition] 默认鉴权模式: ${AUTH_MODE}`);
console.log(`[set-edition] 产品形态: ${PRODUCT_MODE}`);
console.log(`[set-edition] 产物后缀: ${customSuffix}`);
if (packageIdentity) {
  console.log(
    `[set-edition] 应用身份: ${packageIdentity.productName} / ${packageIdentity.appId}` +
      ` / 端口 ${packageIdentity.apiPort} / userData=${packageIdentity.userDataName}`,
  );
}
