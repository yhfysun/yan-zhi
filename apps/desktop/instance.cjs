// 实例配置（单一真相源）—— 开发实例与安装版共享正式数据库，但端口和 UI 状态隔离。
//
// ★★★ 为什么需要（2026-09-27 用户报障：「我都安装好了这个软件了，但是你在修改代码的时候
//   这个软件还会变化？」）：
//   安装包本体是静态的（app.asar + resources/server/web-dist，实测 0 软链接），源码改不动它。
//   但两个实例在运行期有三处共用，导致开发版一启动就把安装版顶替：
//     ① **端口**：dev 曾与正式版共用 3001，导致两套前端可能打到同一个后端。
//     ② **userData**：localStorage / 密钥 / 单实例锁互相污染，开发窗口会被正式版顶掉。
//     ③ **数据库**：dev 曾落到 apps/server/data.db，看不到用户真实数据。
//
// 现行口径（2026-12-22）：开发版默认使用独立 userData 与独立 data.db，可与安装版同时运行。
// 确需在开发版直连正式数据时显式设置 YANZHI_DEV_SHARE_DB=1（此时同一 data.db 仍只允许一个后端）。
// 凡是「按实例而异」的东西只能从这里取，
// 各处（main.cjs / preload.cjs / dev.mjs）一律引用，不再各自硬编码。
//
// ⚠️ 这是 CommonJS 主进程模块。渲染进程拿不到 process.env，端口经 preload 的
//    `electronAPI.apiPort` 下发（见 preload.cjs），UI 侧不要再自己写端口常量。

const path = require('path');

/** 生产默认端口（与 server/src/index.ts 的 PORT 默认值一致） */
const DEFAULT_API_PORT = 3001;
/**
 * 开发实例默认端口。
 *
 * dev 默认使用独立 data.db，显式设置 YANZHI_DEV_SHARE_DB=1 时共享正式库；
 * 无论哪种模式，**端口必须错开**：正式版 3001 / 开发版 3002。
 * 这样 dev 前端永远只连 dev 后端，不会因为同端口串到安装版后端。
 * `resolveApiPort` 还会拒绝 dev 通过 `YANZHI_API_PORT=3001` 占回正式端口。
 */
const DEV_API_PORT = 3002;
/** 默认生产 userData 目录名（历史数据都在这里，不能改名） */
const DEFAULT_USERDATA_NAME = 'yan-zhi';
/**
 * 开发实例的 Electron userData 目录名。
 *
 * 默认数据库与 UI 状态都留在独立的 `yan-zhi-dev`，可与安装版并行。
 * 只有显式设置 YANZHI_DEV_SHARE_DB=1 时，dev 的 DATA_DIR 才指向正式目录
 * `%APPDATA%/yan-zhi/server-data`；该模式支持单库多节点并行。
 */
const DEV_USERDATA_NAME = 'yan-zhi-dev';

/** 历史全模式包身份（也用于 dev）。模式专包由 edition.json.identity 覆盖。 */
const LEGACY_APP_IDENTITY = Object.freeze({
  target: 'all',
  mode: null,
  label: '全模式',
  displayName: '言智',
  productName: 'yan-zhi',
  appId: 'com.yanzhi.desktop',
  guid: null,
  executableName: 'yan-zhi',
  userDataName: DEFAULT_USERDATA_NAME,
  sharedDataName: DEFAULT_USERDATA_NAME,
  apiPort: DEFAULT_API_PORT,
  shortcutName: '言智',
  firewallRuleName: 'yan-zhi-backend',
  modePackage: false,
  allowLegacyMigration: true,
  skipPluginFrontend: false,
});

function safeIdentityToken(value, fallback) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/.test(raw) ? raw : fallback;
}

function safeDataDirName(value, fallback) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^[a-zA-Z0-9][a-zA-Z0-9-]{1,63}$/.test(raw) ? raw : fallback;
}

/**
 * 解析当前包的应用身份。
 *
 * 只有打包版读取 edition.json.identity；dev 恒用历史身份 yan-zhi，与开发数据共用口径。
 * 对损坏的身份做白名单回落，避免坏 JSON 把 userData 路径带到任意目录。
 */
function resolveAppIdentity({ isDev = false, editionConfig = null } = {}) {
  if (isDev || !editionConfig || !editionConfig.identity || typeof editionConfig.identity !== 'object') {
    return { ...LEGACY_APP_IDENTITY };
  }
  const raw = editionConfig.identity;
  const explicitPort = Number(raw.apiPort);
  const modePackage = raw.modePackage === true;
  const userDataNameSafe = safeDataDirName(raw.userDataName, LEGACY_APP_IDENTITY.userDataName);
  const sharedDataNameSafe = safeDataDirName(raw.sharedDataName, userDataNameSafe);
  return {
    target: safeIdentityToken(raw.target, 'all'),
    mode: typeof raw.mode === 'string' && raw.mode.trim() ? safeIdentityToken(raw.mode, null) : null,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : LEGACY_APP_IDENTITY.label,
    displayName: typeof raw.displayName === 'string' && raw.displayName.trim()
      ? raw.displayName.trim()
      : LEGACY_APP_IDENTITY.displayName,
    productName: safeIdentityToken(raw.productName, LEGACY_APP_IDENTITY.productName),
    appId: safeIdentityToken(raw.appId, LEGACY_APP_IDENTITY.appId),
    guid: safeIdentityToken(raw.guid, LEGACY_APP_IDENTITY.guid),
    executableName: safeIdentityToken(raw.executableName, LEGACY_APP_IDENTITY.executableName),
    userDataName: userDataNameSafe,
    sharedDataName: sharedDataNameSafe,
    apiPort: Number.isInteger(explicitPort) && explicitPort >= 1 && explicitPort <= 65535
      ? explicitPort
      : LEGACY_APP_IDENTITY.apiPort,
    shortcutName: typeof raw.shortcutName === 'string' && raw.shortcutName.trim()
      ? raw.shortcutName.trim()
      : LEGACY_APP_IDENTITY.shortcutName,
    firewallRuleName: safeIdentityToken(raw.firewallRuleName, LEGACY_APP_IDENTITY.firewallRuleName),
    modePackage,
    allowLegacyMigration: modePackage ? raw.allowLegacyMigration !== false : true,
    skipPluginFrontend: raw.skipPluginFrontend === true,
  };
}

/**
 * 解析 API 端口。
 *
 * 优先级：**显式环境变量 > 实例默认**。
 * 为什么先读 env：dev 编排器（bin/dev.mjs）需要把端口下发给 Electron 主进程，
 * 让它拉起的内嵌后端监听同一个端口；将来若要多开几个实例，也只改环境变量。
 *
 * 非法值（非数字 / 越界）一律**回落默认**而非透传 —— 写错端口不能变成"监听随机端口"
 * 这种更难查的故障（与 YZ_INSTALL_SILENT_MAX_MB 的处理口径一致）。
 */
function resolveApiPort(env, opts = {}) {
  const e = env || {};
  const explicitDefault = Number(opts.defaultPort);
  const productionDefault = Number.isInteger(explicitDefault) && explicitDefault >= 1 && explicitDefault <= 65535
    ? explicitDefault
    : DEFAULT_API_PORT;
  const isDev = String(e.YANZHI_DEV_INSTANCE || '') === '1';
  const fallback = isDev ? DEV_API_PORT : productionDefault;
  const raw = e.YANZHI_API_PORT;
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  // 规则是硬约束：开发实例不得使用正式后端端口，即使外部显式传了也不行。
  if (isDev && n === productionDefault) return fallback;
  return n;
}

/** 解析 dev 后端端口；非法值或正式端口 3001 一律回落到 3002。 */
function resolveDevApiPort(env) {
  return resolveApiPort({ ...(env || {}), YANZHI_DEV_INSTANCE: '1' });
}

/**
 * 是否开发实例。
 *
 * ★ 判据是**显式环境变量**，不是 `app.isPackaged`：
 *   `app.isPackaged` 判定的是「是否从 asar 启动」，它区分的是**打包与否**；
 *   而我们要区分的是**哪个实例的数据与端口**。两者不能混用 ——
 *   若用 isPackaged 判，一旦有人跑打包版 dev（`electron --dev`）就会拿到生产的 userData。
 *   dev 编排器在拉起 Electron 时注入 `YANZHI_DEV_INSTANCE=1`。
 */
function isDevInstance(env) {
  const e = env || {};
  return String(e.YANZHI_DEV_INSTANCE || '') === '1';
}

/** 本实例的 userData 目录名 */
function userDataName(isDev) {
  return isDev ? DEV_USERDATA_NAME : DEFAULT_USERDATA_NAME;
}

/**
 * 共享数据目录名 —— **始终是生产目录**，与实例无关。
 *
 * ★★ 为什么 models / bin 必须共享而不是各存一份：
 *   本地 LLM 模型是 1.1GB 的 gguf、下载的运行时二进制也是几十上百 MB。
 *   若开发实例在 `yan-zhi-dev/models` 找不到模型，用户会遇到
 *   「升级/切换实例后模型突然不可用、要重新下载 1.1GB」——
 *   这是把一个数据隔离问题变成了一个明显的功能回归。
 *   → 隔离的是**状态**（数据库 / 密钥 / 浏览器存储），不是**大文件缓存**。
 */
function sharedDataName() {
  return DEFAULT_USERDATA_NAME;
}

/**
 * 一次性迁移：开发实例首次启动时，若自己的目录不存在而生产目录存在，
 * 就把生产目录**复制**一份作为起点（不移动 —— 生产实例还要继续用）。
 *
 * 目的：用户不用在开发实例里重新配模型/授权码才能调试。
 * 复制而非移动，且仅首次（目标已存在就跳过）→ 不会反复覆盖用户在 dev 里的改动。
 *
 * ★★★ 2026-10-10：dev 与生产共用同一 userData 后，**seedFrom 恒为 null**
 *   —— 两侧本就是同一个目录，若还返回"生产目录"就会变成**自己复制到自己**
 *   （cpSync 递归自我拷贝，轻则报错重则撑爆磁盘）。判据用「路径是否相同」而非 isDev，
 *   避免将来再有人改名时重新踩坑。
 */
function resolveUserDataDirs(appDataPath, isDev, identity = null) {
  const effectiveIdentity = !isDev && identity && typeof identity === 'object' ? identity : null;
  const name = effectiveIdentity?.userDataName || userDataName(isDev);
  const userData = path.join(appDataPath, name);
  const shared = path.join(appDataPath, effectiveIdentity?.sharedDataName || sharedDataName());
  const seedCandidate = path.join(appDataPath, DEFAULT_USERDATA_NAME);
  const allowSeed = !effectiveIdentity || effectiveIdentity.allowLegacyMigration !== false;
  return {
    userData,
    /** 大文件缓存目录（models/bin）：dev 与全模式包共用 yan-zhi；模式专包按身份隔离 */
    shared,
    /** 是否需要从生产目录引导复制 —— 仅当自身目录与生产目录**不同**时才有意义 */
    seedFrom: allowSeed && userData !== seedCandidate ? seedCandidate : null,
  };
}

/**
 * 后端数据库所在目录。
 *
 * 生产：<实例 userData>/server-data。
 * 开发：默认 <yan-zhi-dev>/server-data（独立库，可与安装版并行）；
 *       设置 YANZHI_DEV_SHARE_DB=1 时改用正式 <yan-zhi>/server-data。
 * 模式专包不参与 dev 口径。
 */
function resolveServerDataDir(appDataPath, isDev, identity = null, env = process.env) {
  const dirs = resolveUserDataDirs(appDataPath, isDev, identity);
  const shareDevDb = String(env?.YANZHI_DEV_SHARE_DB || '') === '1';
  const base = isDev ? (shareDevDb ? dirs.shared : dirs.userData) : dirs.userData;
  return path.join(base, 'server-data');
}

/** 安装包构建标识：内容相同的 asar 在不同机器上保持同一 ID，升级后必然变化。 */
function makeServerBuildId(version, size, mtimeMs) {
  return `yan-zhi-server:${String(version || '0.0.0')}:${Number(size) || 0}:${Math.trunc(Number(mtimeMs) || 0)}`;
}

/**
 * 已有 3001 后端是否与本安装包来自同一次构建。
 * 旧版健康接口没有 buildId，必须判为不兼容，不能让新前端静默接旧后端。
 */
function isCompatibleServerHealth(health, expectedBuildId) {
  return !!health
    && health.ok === true
    && health.app === 'yan-zhi-server'
    && !!expectedBuildId
    && health.buildId === expectedBuildId;
}

/**
 * 端口占用进程是否确实是言智后端。
 * 只允许清理言智安装目录里的 yan-zhi.exe，或本仓 dev 的 node/electron 后端；
 * 不认识的进程绝不杀，避免误伤用户其它服务。
 */
function looksLikeYanzhiServerProcess(info, options = {}) {
  const name = String(info && info.name || '').toLowerCase();
  const cmd = String(info && info.commandLine || '');
  const expectedNames = new Set();
  const configuredExeNames = Array.isArray(options.executableNames) && options.executableNames.length
    ? options.executableNames
    : ['yan-zhi'];
  for (const exe of configuredExeNames) {
    const base = String(exe || '').trim().toLowerCase().replace(/\.exe$/, '');
    if (base) {
      expectedNames.add(base);
      expectedNames.add(`${base}.exe`);
    }
  }
  if (expectedNames.has(name)) {
    return /resources[\\/]+server[\\/]+dist[\\/]+apps[\\/]+server[\\/]+src[\\/]+index\.js/i.test(cmd)
      || /yan-zhi/i.test(cmd);
  }
  if (name === 'node.exe' || name === 'electron.exe') {
    return /(?:ai-assistant|yan-zhi)/i.test(cmd)
      && /(?:(?:^|[\\/\s])src[\\/]index\.ts|resources[\\/]+server[\\/]+dist[\\/]+apps[\\/]+server[\\/]+src[\\/]+index\.js)/i.test(cmd);
  }
  return false;
}

module.exports = {
  DEFAULT_API_PORT,
  DEV_API_PORT,
  DEFAULT_USERDATA_NAME,
  DEV_USERDATA_NAME,
  LEGACY_APP_IDENTITY,
  resolveAppIdentity,
  resolveApiPort,
  resolveDevApiPort,
  isDevInstance,
  userDataName,
  sharedDataName,
  resolveUserDataDirs,
  resolveServerDataDir,
  makeServerBuildId,
  isCompatibleServerHealth,
  looksLikeYanzhiServerProcess,
};
