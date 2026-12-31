/**
 * 资源按选择集裁剪（slim packaging）。
 *
 * 体积收益最大、风险最低的一环：apps/desktop/resources/python（567MB）、
 * apps/web/public/design-studio（184MB）、apps/server/assets/plugin-assets 等大目录
 * 目前被 electron-builder / Vite **整目录**拷进包，与选没选该模式无关。
 *
 * 机制：move-to-hold + restore（复用 apps/desktop/scripts/lib/plugin-stage.cjs 的思路）——
 * **绝不删除**，只把未选资源改名进 tmp/slim-assets-hold/<相对路径>，构建结束后移回。
 * 误配的代价因此从「资源永久丢失」降级为「构建期 404，构建完自动恢复」。
 *
 * 判定规则（每条资源按顺序取第一个命中的）：
 *   1) `always: true`                → 保留
 *   2) `requireFlag`（如 with-python）→ 仅当开关打开才保留
 *   3) `modes`                        → 选中模式与之有交集才保留
 *   4) `plugins`                      → 选中插件与之有交集才保留
 *   5) 都没声明                       → 保留（安全默认：归属不明不裁）
 *
 * baseAssets（catalog 里）刻意不进选择集：它们被基座代码使用，裁掉会打断未选模式之外的功能。
 */
const fsDefault = require('node:fs');
const path = require('node:path');
const { assertSafeRemoveTarget, safeRmSync } = require('./safe-remove.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CATALOG_PATH = path.join(REPO_ROOT, 'build', 'slim-assets.json');
const DEFAULT_HOLD_ROOT = path.join(REPO_ROOT, 'tmp', 'slim-assets-hold');
const MANIFEST_NAME = 'hold-manifest.json';

/**
 * 带安全护栏的删除（2027-01-01）：先过 assertSafeRemoveTarget（拒绝空路径/未展开变量/
 * 磁盘根/主目录/临时目录/工作区根或其祖先/.git），再删。
 * 测试注入的 fake fs 也要先过同一份校验；默认 fs 直接走 safeRmSync。
 */
function guardedRm(target, rmOpts, fs) {
  if (fs && fs !== fsDefault) {
    const abs = assertSafeRemoveTarget(target, { label: 'slim-assets' });
    return fs.rmSync(abs, rmOpts);
  }
  return safeRmSync(target, { ...rmOpts, label: 'slim-assets' });
}

function loadAssetCatalog({ catalogPath = CATALOG_PATH, fs = fsDefault } = {}) {
  return JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
}

/**
 * 解析本次的资源计划。
 *
 * @param {object} opts
 * @param {object} opts.catalog  build/slim-assets.json
 * @param {string[]} opts.modes  选中模式
 * @param {string[]} opts.plugins 选中插件
 * @param {object} [opts.flags]  开关，如 { 'with-python': true }
 * @param {boolean} [opts.assumePresent]  不查存在性（verify 阶段用：资源已被 stage 移走，
 *                                       若再按「不存在就跳过」算，断言会变成永真）
 * @param {object} [opts.fs]
 * @param {string} [opts.root]
 * @returns {{keep: object[], stage: object[], distPrune: object[], missing: object[]}}
 */
function resolveAssetPlan({
  catalog,
  modes = [],
  plugins = [],
  flags = {},
  assumePresent = false,
  fs = fsDefault,
  root = REPO_ROOT,
}) {
  const modeSet = new Set(modes);
  const pluginSet = new Set(plugins);
  const keep = [];
  const stage = [];
  const distPrune = [];
  const missing = [];

  for (const asset of catalog.assets || []) {
    // 带 `public` 字段 = 前端 publicDir 里的静态资源 → 走「构建后剪 dist」通道。
    // 它的存在性以 **dist** 为准（源码永远在），所以不做源码存在性检查。
    const isPublic = typeof asset.public === 'string' && asset.public.length > 0;
    const abs = path.join(root, asset.path);
    const exists = assumePresent || isPublic ? true : fs.existsSync(abs);
    if (!exists) {
      missing.push(asset);
      continue;
    }
    let keepIt;
    if (asset.always === true) keepIt = true;
    else if (asset.requireFlag) keepIt = !!flags[asset.requireFlag];
    else if (Array.isArray(asset.modes) && asset.modes.length) keepIt = asset.modes.some((m) => modeSet.has(m));
    else if (Array.isArray(asset.plugins) && asset.plugins.length) keepIt = asset.plugins.some((p) => pluginSet.has(p));
    else keepIt = true;

    if (keepIt) keep.push(asset);
    else if (isPublic) distPrune.push(asset);
    else stage.push(asset);
  }
  return { keep, stage, distPrune, missing };
}

/**
 * 构建后从**前端产物**里剪除未选的 publicDir 资源。
 *
 * ★ 为什么这是 public 资源的首选通道（而不是 move-to-hold）：
 *   实测 dev Vite / vite preview 持有 apps/web/public/* 的句柄，rename 持续 EPERM
 *   （2026-12-08 复现），而打包机经常同时跑着 dev。剪 dist 不受句柄影响，
 *   且**不可能损坏工作区**（dist 是构建产物，下一次构建会重建）。
 *
 * @param {object} opts
 * @param {string[]} opts.distDirs  前端产物目录（绝对路径）
 * @param {object[]} opts.assets    resolveAssetPlan().distPrune
 * @param {object} [opts.fs]
 * @param {(msg:string)=>void} [opts.log]
 * @returns {{removed: string[], bytes: number}}
 */
function pruneDistAssets({ distDirs, assets, fs = fsDefault, log = () => {} }) {
  const removed = [];
  let bytes = 0;
  for (const dir of distDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const asset of assets) {
      const target = path.join(dir, ...asset.public.split('/'));
      if (!fs.existsSync(target)) continue;
      bytes += dirBytes(target, fs);
      guardedRm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, fs);
      removed.push(path.relative(dir, target).replace(/\\/g, '/'));
      log(`[slim-assets] 已从产物剪除 ${path.relative(REPO_ROOT, target)}`);
    }
  }
  return { removed, bytes };
}

/**
 * 断言：未选的 publicDir 资源确实不在前端产物里。
 * @returns {string[]} 仍在产物里的路径（应为空）
 */
function verifyDistPruned({ distDirs, assets, fs = fsDefault }) {
  const leftover = [];
  for (const dir of distDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const asset of assets) {
      const target = path.join(dir, ...asset.public.split('/'));
      if (fs.existsSync(target)) leftover.push(path.relative(REPO_ROOT, target));
    }
  }
  return leftover;
}

function dirBytes(dir, fs = fsDefault) {
  let bytes = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        try {
          bytes += fs.statSync(full).size;
        } catch {
          /* 忽略 */
        }
      }
    }
  };
  try {
    if (fs.statSync(dir).isDirectory()) walk(dir);
    else bytes = fs.statSync(dir).size;
  } catch {
    /* 不存在 */
  }
  return bytes;
}

const LOCK_CODES = /^(EPERM|EBUSY|EACCES)$/;

/**
 * rename 带锁重试。
 *
 * ★ 实测必要：dev Vite / 杀软实时扫描 / 索引器会短暂持有 public 大目录的句柄，
 *   单次 rename 直接 EPERM（2026-12-08 在本仓 apps/web/public/visual-learning 上复现）。
 *   忙等而非 setTimeout：本模块处在同步构建链里，回调会割裂主流程。
 */
function renameWithRetry(src, dest, { fs = fsDefault, retries = 6, delayMs = 1000, log = () => {} } = {}) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      if (!LOCK_CODES.test(err.code) || i >= retries) throw err;
      log(`[slim-assets] ${path.basename(src)} 被占用（${err.code}），${delayMs}ms 后重试 ${i + 1}/${retries}`);
      const end = Date.now() + delayMs;
      while (Date.now() < end) { /* busy-wait */ }
    }
  }
}

/** 写 hold 清单（每个条目移完就重写一次，保证中途崩溃也能完整回滚）。 */
function writeHoldManifest(holdRoot, moved, fs) {
  fs.mkdirSync(holdRoot, { recursive: true });
  fs.writeFileSync(
    path.join(holdRoot, MANIFEST_NAME),
    `${JSON.stringify({ createdAt: new Date().toISOString(), moved }, null, 2)}\n`,
    'utf8',
  );
}

/**
 * 把未选资源移入 hold。
 *
 * ★ manifest 在**第一个**条目移动**之前**就写入完整计划：中途任何失败（EPERM / 断电 /
 *   Ctrl+C）都能用 restoreAssets 完整回滚，不会出现「移了一半、清单里没有」的不可恢复态。
 *
 * @param {object} opts
 * @param {object[]} opts.stage
 * @param {string} [opts.holdRoot]
 * @param {boolean} [opts.dryRun]
 * @param {object} [opts.fs]
 * @param {(msg:string)=>void} [opts.log]
 * @param {string} [opts.root]
 * @returns {{moved: Array<{id:string,path:string,bytes:number}>, holdRoot: string}}
 */
function stageAssets({
  stage,
  holdRoot = DEFAULT_HOLD_ROOT,
  dryRun = false,
  fs = fsDefault,
  log = () => {},
  root = REPO_ROOT,
}) {
  const planned = [];
  for (const asset of stage) {
    const src = path.join(root, asset.path);
    if (!fs.existsSync(src)) continue;
    planned.push({ id: asset.id, path: asset.path, bytes: dirBytes(src, fs) });
  }
  if (dryRun) {
    for (const p of planned) {
      log(`[slim-assets][dry-run] 将移出 ${p.path}（${(p.bytes / 1048576).toFixed(1)} MB）`);
    }
    return { moved: planned, holdRoot };
  }
  if (!planned.length) return { moved: [], holdRoot };

  // ★ 先落清单再动文件：崩溃可回滚。
  writeHoldManifest(holdRoot, planned, fs);

  const moved = [];
  for (const item of planned) {
    const src = path.join(root, item.path);
    const dest = path.join(holdRoot, item.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) guardedRm(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, fs);
    try {
      renameWithRetry(src, dest, { fs, log });
    } catch (err) {
      throw new Error(
        `[slim-assets] 移出 ${item.path} 失败（${err.code || err.message}）。`
        + `已移出 ${moved.length} 项，清单在 ${path.join(holdRoot, MANIFEST_NAME)}。`
        + `请先关掉占用该目录的进程（dev Vite / 杀软实时扫描 / 索引器）再重试；`
        + `若要回滚已移出的部分：node -e "require('./scripts/lib/slim-assets.cjs').restoreAssets()"`,
      );
    }
    moved.push(item);
    log(`[slim-assets] 已移出 ${item.path}（${(item.bytes / 1048576).toFixed(1)} MB）`);
  }

  writeHoldManifest(holdRoot, moved, fs);
  return { moved, holdRoot };
}

/**
 * 把 hold 里的资源全部移回原位（幂等：没移过就什么都不做）。
 *
 * ★ 目标位置已存在时**不删不覆盖**，只跳过并告警：恢复阶段唯一比「没恢复」更糟的事
 *   是把用户当前的目录删掉换成 hold 里的旧副本。
 *
 * @returns {{restored: string[], skipped: string[], failed: Array<{path:string,error:string}>}}
 */
function restoreAssets({ holdRoot = DEFAULT_HOLD_ROOT, fs = fsDefault, log = () => {}, root = REPO_ROOT } = {}) {
  const manifestFile = path.join(holdRoot, MANIFEST_NAME);
  const restored = [];
  const skipped = [];
  const failed = [];
  if (!fs.existsSync(manifestFile)) return { restored, skipped, failed };

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (e) {
    return { restored, skipped, failed: [{ path: manifestFile, error: e.message }] };
  }

  for (const item of manifest.moved || []) {
    const src = path.join(holdRoot, item.path);
    const dest = path.join(root, item.path);
    if (!fs.existsSync(src)) continue;
    if (fs.existsSync(dest)) {
      skipped.push(item.path);
      log(`[slim-assets][WARN] 原位已存在 ${item.path}，跳过恢复（不覆盖）`);
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      renameWithRetry(src, dest, { fs, log });
      restored.push(item.path);
      log(`[slim-assets] 已恢复 ${item.path}`);
    } catch (e) {
      failed.push({ path: item.path, error: e.message });
    }
  }

  if (!failed.length && !skipped.length) {
    try {
      guardedRm(holdRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, fs);
    } catch {
      /* 留着也无害（下次 restore 再试） */
    }
  } else {
    log(`[slim-assets][WARN] 恢复未完全干净（failed ${failed.length} / skipped ${skipped.length}），hold 保留在 ${holdRoot}`);
  }
  return { restored, skipped, failed };
}

/**
 * 构建期断言：该移出的资源确实不在原位（stage 之后调用）。
 * @returns {string[]} 仍留在原位的路径（应为空）
 */
function verifyStaged({ stage, fs = fsDefault, root = REPO_ROOT }) {
  return stage
    .map((a) => a.path)
    .filter((rel) => fs.existsSync(path.join(root, rel)));
}

/**
 * 断言 hold 里没有遗留（restore 之后调用，防止工作区被污染）。
 * @returns {string[]} 仍在 hold 里的路径（应为空）
 */
function verifyRestored({ holdRoot = DEFAULT_HOLD_ROOT, fs = fsDefault }) {
  const manifestFile = path.join(holdRoot, MANIFEST_NAME);
  if (!fs.existsSync(manifestFile)) return [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch {
    return [manifestFile];
  }
  return (manifest.moved || [])
    .map((m) => m.path)
    .filter((rel) => fs.existsSync(path.join(holdRoot, rel)));
}

module.exports = {
  REPO_ROOT,
  CATALOG_PATH,
  DEFAULT_HOLD_ROOT,
  MANIFEST_NAME,
  loadAssetCatalog,
  resolveAssetPlan,
  dirBytes,
  renameWithRetry,
  pruneDistAssets,
  verifyDistPruned,
  stageAssets,
  restoreAssets,
  verifyStaged,
  verifyRestored,
};
