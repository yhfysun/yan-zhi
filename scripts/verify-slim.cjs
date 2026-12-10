#!/usr/bin/env node
/**
 * slim 打包的产物断言（fail-fast）。
 *
 * 「裁剪有没有真的生效」只有产物能回答 —— 生成表写对了、env 传对了，
 * 都不等于包里真的没有未选代码。本脚本在 electron-builder / gradle 之前跑，
 * 命中任一条即非零退出，避免打出「名字精简、内容全量」的包。
 *
 * 断言四类：
 *   ① 前端：未选模式的 markers / 视图文件名不出现在前端产物（与 verify-mode-prune 同源）
 *   ② 后端路由：未选路由的编译模块不在裁剪后的 server dist
 *   ③ 后端插件：未选插件的编译入口与 builtin 目录不在产物
 *   ④ 资源：按选择集移出的资源目录确实不在原位（stage 生效）
 *
 * 另外打印各目录体积，让「到底省了多少」可核对而不是靠感觉。
 *
 * 用法：
 *   node scripts/verify-slim.cjs --modes=design-studio --plugins=office-core,design-studio \
 *        --server-dist=apps/desktop/runtime/pruned-server-dist --frontend=apps/desktop/dist
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_CATALOG = path.join(ROOT, 'build', 'plugins.catalog.json');
const MODES_CATALOG = path.join(ROOT, 'build', 'modes.catalog.json');
const BACKEND_MANIFEST = path.join(ROOT, 'build', 'build-backend-manifest.json');
const MODE_MANIFEST = path.join(ROOT, 'build', 'build-manifest.json');

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.css', '.html', '.json']);

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function parseArgs(argv) {
  const opts = {
    modes: null,
    plugins: null,
    serverDist: null,
    frontend: [],
    allowStaged: false,
    strictPlugins: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--allow-staged') opts.allowStaged = true;
    else if (a === '--strict-plugins') opts.strictPlugins = true;
    else if (a.startsWith('--modes=')) opts.modes = a.slice('--modes='.length);
    else if (a === '--modes') opts.modes = argv[++i];
    else if (a.startsWith('--plugins=')) opts.plugins = a.slice('--plugins='.length);
    else if (a === '--plugins') opts.plugins = argv[++i];
    else if (a.startsWith('--server-dist=')) opts.serverDist = a.slice('--server-dist='.length);
    else if (a === '--server-dist') opts.serverDist = argv[++i];
    else if (a.startsWith('--frontend=')) opts.frontend = a.slice('--frontend='.length).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--frontend') opts.frontend = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--help' || a === '-h') {
      console.log('用法: node scripts/verify-slim.cjs --modes=a,b [--plugins=a,b] --server-dist=<dir> [--frontend=<dir,dir>] [--allow-staged] [--strict-plugins]');
      process.exit(0);
    } else {
      console.error(`[verify-slim] 未知参数: ${a}`);
      process.exit(1);
    }
  }
  return opts;
}

function listCsv(raw) {
  return String(raw || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

function dirStats(dir) {
  const files = walk(dir);
  const bytes = files.reduce((s, f) => {
    try {
      return s + fs.statSync(f).size;
    } catch {
      return s;
    }
  }, 0);
  return { files: files.length, bytes };
}

function mb(bytes) {
  return (bytes / 1048576).toFixed(1);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const modes = listCsv(opts.modes);
  const pluginsCsv = listCsv(opts.plugins);
  if (!modes.length) {
    console.error('[verify-slim] 必须给 --modes（不裁剪就别调本脚本）');
    return 1;
  }
  const pluginCatalog = readJson(PLUGIN_CATALOG);
  const modesCatalog = readJson(MODES_CATALOG);
  const backendManifest = readJson(BACKEND_MANIFEST, {});
  const modeManifest = readJson(MODE_MANIFEST, {});

  const problems = [];
  const notes = [];

  // ── ① 前端：未选模式 markers ──
  const excludedModes = Object.keys(modesCatalog.modes || {}).filter((m) => !modes.includes(m));
  const markers = [...new Set(
    excludedModes.flatMap((m) => modesCatalog.modes[m]?.markers || []),
  )];
  for (const rel of opts.frontend) {
    const dir = path.resolve(ROOT, rel);
    if (!fs.existsSync(dir)) {
      notes.push(`前端产物不存在，跳过: ${rel}`);
      continue;
    }
    for (const file of walk(dir)) {
      if (!TEXT_EXT.has(path.extname(file).toLowerCase())) continue;
      let text = '';
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const m of markers) {
        if (text.includes(m)) {
          problems.push(`[前端] 未选模式标记泄漏: ${path.relative(ROOT, file)} ← ${m}`);
        }
      }
    }
  }
  if (markers.length && opts.frontend.length) {
    notes.push(`前端已扫 ${opts.frontend.join(', ')}；未选模式 ${excludedModes.length} 个 / ${markers.length} 个标记`);
  }

  // ── ② 后端路由：未选路由模块 ──
  const serverDist = opts.serverDist ? path.resolve(ROOT, opts.serverDist) : null;
  if (serverDist) {
    const serverSrc = path.join(serverDist, 'apps', 'server', 'src');
    if (!fs.existsSync(serverSrc)) {
      problems.push(`[后端] 找不到 ${path.relative(ROOT, serverSrc)}（裁剪副本没生成？）`);
    } else {
      const excludedModules = backendManifest.excludedModules || [];
      for (const mod of excludedModules) {
        const file = path.join(serverSrc, ...mod.split('/'));
        if (fs.existsSync(file)) {
          problems.push(`[后端] 未选路由模块仍在产物: ${path.relative(ROOT, file)}`);
        }
      }
      notes.push(`后端路由：生成表裁掉 ${excludedModules.length} 个模块，已逐个核对`);

      // ── ③ 后端插件入口 ──
      // ★ 区分两类：未选插件入口**仍被基座静态引用**（prune-report.json 的 leftoverEntries）
      //   属待解耦项，只告警；不在该名单里的才是真泄漏（硬失败）。
      //   --strict-plugins 可把待解耦项也升级为硬失败（给「必须彻底裁干净」的场合）。
      const pruneReportFile = path.join(serverDist, 'prune-report.json');
      const baseReachable = new Set();
      if (fs.existsSync(pruneReportFile)) {
        try {
          const rep = JSON.parse(fs.readFileSync(pruneReportFile, 'utf8'));
          for (const rel of rep.leftoverEntries || []) baseReachable.add(rel.replace(/\\/g, '/'));
        } catch {
          notes.push('prune-report.json 不可读 → 插件入口断言退回严格模式');
        }
      } else {
        notes.push('未找到 prune-report.json → 插件入口断言退回严格模式');
      }
      const keepSet = new Set(pluginsCsv);
      const keptByBase = [];
      if (pluginsCsv.length) {
        for (const [id, plugin] of Object.entries(pluginCatalog.plugins || {})) {
          if (!plugin.backendEntry) continue;
          if (keepSet.has(id)) continue;
          const file = path.join(serverDist, ...plugin.backendEntry.replace(/\.ts$/, '.js').split('/'));
          // ★ leftoverEntries 是相对 **serverSrc** 的（与 prune 报告同源），必须同口径比较
          const rel = path.relative(serverSrc, file).replace(/\\/g, '/');
          const sideDir = file.replace(/\.js$/, '');
          if (baseReachable.has(rel)) {
            keptByBase.push(rel);
            continue;
          }
          if (fs.existsSync(file)) problems.push(`[后端] 未选插件入口仍在产物: ${path.relative(ROOT, file)}`);
          if (fs.existsSync(sideDir)) problems.push(`[后端] 未选插件专属目录仍在产物: ${path.relative(ROOT, sideDir)}`);
        }
      }
      if (keptByBase.length) {
        const msg = `${keptByBase.join(', ')} 仍被基座静态引用而保留（待解耦，见计划 Phase 4）`;
        if (opts.strictPlugins) problems.push(`[后端] ${msg}`);
        else notes.push(`后端：${msg}`);
      }

      // 入口必须还在（防裁过头）
      const entry = path.join(serverSrc, 'index.js');
      if (!fs.existsSync(entry)) problems.push(`[后端] 入口被误删: ${path.relative(ROOT, entry)}`);
    }
  } else {
    notes.push('未给 --server-dist，跳过后端断言');
  }

  // ── ④ 资源：两条通道分别断言 ──
  //   · distPrune（publicDir 静态资源）→ 断言不在**前端产物**里（源码永远在，不能拿它判失败）
  //   · stage（python / server 资产）→ 断言不在**原位**（move-to-hold 已生效）
  if (!opts.allowStaged) {
    const { loadAssetCatalog, resolveAssetPlan, verifyStaged, verifyDistPruned } = require('./lib/slim-assets.cjs');
    const catalog = loadAssetCatalog();
    const plan = resolveAssetPlan({
      catalog,
      modes,
      plugins: pluginsCsv,
      flags: { 'with-python': process.env.YZ_SLIM_WITH_PYTHON === '1' },
      // ★ stage 类资源已被移走 → 必须 assumePresent，否则「不存在就跳过」会让断言变永真。
      assumePresent: true,
    });

    const leftover = verifyStaged({ stage: plan.stage });
    for (const rel of leftover) problems.push(`[资源] 应移出但仍在原位: ${rel}`);

    const distDirs = opts.frontend.map((d) => path.resolve(ROOT, d)).filter((d) => fs.existsSync(d));
    const inDist = verifyDistPruned({ distDirs, assets: plan.distPrune });
    for (const rel of inDist) problems.push(`[资源] 未选 publicDir 资源仍在前端产物: ${rel}`);

    notes.push(
      `资源：move-to-hold ${plan.stage.length} 个（断言原位已空）；`
      + `dist 剪除 ${plan.distPrune.length} 个（断言产物里没有）；`
      + `保留 ${plan.keep.length} 个`,
    );
  }

  // ── 体积报告 ──
  const reportDirs = [
    ...(serverDist ? [serverDist] : []),
    ...opts.frontend.map((d) => path.resolve(ROOT, d)),
  ];
  const sizes = reportDirs
    .filter((d) => fs.existsSync(d))
    .map((d) => ({ dir: path.relative(ROOT, d), ...dirStats(d) }));

  console.log('[verify-slim] ── 体积报告 ──');
  for (const s of sizes) {
    console.log(`  ${s.dir.padEnd(48)} ${mb(s.bytes).padStart(9)} MB  ${String(s.files).padStart(6)} files`);
  }
  for (const n of notes) console.log(`[verify-slim] · ${n}`);
  if (modeManifest?.buildId) console.log(`[verify-slim] · 模式清单 buildId: ${modeManifest.buildId}`);

  if (problems.length) {
    console.error(`[verify-slim] ✗ 发现 ${problems.length} 处裁剪未生效：`);
    for (const p of problems) console.error(`  · ${p}`);
    return 1;
  }
  console.log('[verify-slim] ✓ 通过：未选模式/路由/插件/资源均未进入产物');
  return 0;
}

process.exit(main());
