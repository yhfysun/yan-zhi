#!/usr/bin/env node
/**
 * 后端编译产物物理裁剪 CLI（slim packaging）。
 *
 * 桌面 / 移动 / 基线报告共用同一套逻辑（scripts/lib/backend-prune.cjs），
 * 本文件只负责「选择集 → keepRoots / excludedRoots」的解析与参数处理。
 *
 * 用法：
 *   # 基线度量（Phase 0）：只算闭包与泄漏清单，不删任何东西
 *   node scripts/prune-backend.cjs --dist=apps/server/dist --modes=design-studio --report
 *
 *   # 真实裁剪（必须指向**副本**，绝不能是 apps/server/dist）
 *   node scripts/prune-backend.cjs --dist=apps/desktop/runtime/pruned-server-dist \
 *        --modes=design-studio --plugins=office-core,design-studio
 *
 *   # 桌面精简包（从 apps/server/dist 拷一份再裁）
 *   node scripts/prune-backend.cjs --from=apps/server/dist \
 *        --to=apps/desktop/runtime/pruned-server-dist --modes=design-studio
 *
 * 参数：
 *   --dist=<dir>      已在位的编译产物根（其下含 apps/server/src）
 *   --from/--to       先整树拷贝再裁剪（推荐：源目录永不被污染）
 *   --modes=a,b       模式选择集（与 select-modes.cjs 同源）
 *   --plugins=a,b     插件选择集（给出时优先于 --modes；office-core 恒在）
 *   --edition=<档>    模式按档位预设
 *   --report          只报告（等价 --dry-run），输出 JSON 到 --out 或 build/backend-prune-report.json
 *   --dry-run         只算不删
 *   --out=<file>      报告 JSON 落盘路径
 *   --fail-on-leak    未选插件入口没裁干净时非零退出
 */
const fs = require('node:fs');
const { safeRmSync } = require('./lib/safe-remove.cjs');
const path = require('node:path');
const {
  pruneServerDist,
  analyzeBackendClosure,
  dirStats,
  mb,
} = require('./lib/backend-prune.cjs');
const { isProtectedPath, scanOnlyGuard } = require('./lib/prune-safety.cjs');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_CATALOG = path.join(ROOT, 'build', 'plugins.catalog.json');
const MODES_CATALOG = path.join(ROOT, 'build', 'modes.catalog.json');
const DEFAULT_REPORT = path.join(ROOT, 'build', 'backend-prune-report.json');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function parseArgs(argv) {
  const opts = {
    dist: null,
    from: null,
    to: null,
    modes: null,
    plugins: null,
    edition: null,
    report: false,
    dryRun: false,
    out: null,
    failOnLeak: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--report') opts.report = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--fail-on-leak') opts.failOnLeak = true;
    else if (a.startsWith('--dist=')) opts.dist = a.slice('--dist='.length);
    else if (a === '--dist') opts.dist = argv[++i];
    else if (a.startsWith('--from=')) opts.from = a.slice('--from='.length);
    else if (a === '--from') opts.from = argv[++i];
    else if (a.startsWith('--to=')) opts.to = a.slice('--to='.length);
    else if (a === '--to') opts.to = argv[++i];
    else if (a.startsWith('--modes=')) opts.modes = a.slice('--modes='.length);
    else if (a === '--modes') opts.modes = argv[++i];
    else if (a.startsWith('--plugins=')) opts.plugins = a.slice('--plugins='.length);
    else if (a === '--plugins') opts.plugins = argv[++i];
    else if (a.startsWith('--edition=')) opts.edition = a.slice('--edition='.length);
    else if (a === '--edition') opts.edition = argv[++i];
    else if (a.startsWith('--out=')) opts.out = a.slice('--out='.length);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else {
      console.error(`[prune-backend] 未知参数: ${a}`);
      printHelp();
      process.exit(1);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`用法:
  node scripts/prune-backend.cjs --dist=<产物根> --modes=design-studio [--report]
  node scripts/prune-backend.cjs --from=apps/server/dist --to=<副本目录> --modes=design-studio
  选项: --plugins=a,b  --edition=lite|basic|pro  --dry-run  --out=<json>  --fail-on-leak`);
}

function resolveModes({ modesRaw, edition, modesCatalog }) {
  const all = Object.keys(modesCatalog.modes || {});
  if (modesRaw) {
    const picked = new Set(String(modesRaw).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean));
    const unknown = [...picked].filter((m) => !modesCatalog.modes?.[m]);
    if (unknown.length) throw new Error(`--modes 含未知模式: ${unknown.join(', ')}`);
    const out = all.filter((m) => picked.has(m));
    if (!out.length) throw new Error('--modes 解析后为空');
    return out;
  }
  if (edition) {
    const preset = modesCatalog.editionPresets?.[edition];
    if (!preset) throw new Error(`未知档位: ${edition}`);
    return all.filter((m) => preset.includes(m));
  }
  throw new Error('必须给 --modes 或 --edition（不裁剪就别调本脚本）');
}

function copyTree(src, dest) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dest, name));
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pluginCatalog = readJson(PLUGIN_CATALOG);
  const modesCatalog = readJson(MODES_CATALOG);
  const log = (m) => console.log(m);

  // ── 选择集 ──
  const modes = resolveModes({ modesRaw: opts.modes, edition: opts.edition, modesCatalog });
  const { resolveSelection } = require(path.join(
    ROOT, 'apps', 'desktop', 'scripts', 'lib', 'plugin-build-selection.cjs',
  ));
  const selection = resolveSelection({
    catalog: pluginCatalog,
    plugins: opts.plugins ?? null,
    modes: opts.plugins ? null : modes,
  });
  // 非模式插件（skins / git-explorer / computer-use / remote-control …）与模式不是一一对应：
  // 显式 --plugins 时按它走；只给 --modes 时沿用 package.cjs 的口径（非模式插件照旧全带）。
  let keepIds = selection.ids;
  if (!opts.plugins) {
    const modeSel = resolveSelection({ catalog: pluginCatalog, modes });
    const keep = new Set([
      ...modeSel.ids,
      ...Object.keys(pluginCatalog.plugins).filter((id) => pluginCatalog.plugins[id].kind !== 'mode'),
    ]);
    keepIds = Object.keys(pluginCatalog.plugins).filter((id) => keep.has(id));
  }
  const keepSet = new Set(keepIds);
  log(`[prune-backend] 模式: ${modes.join(', ')}`);
  log(`[prune-backend] 保留插件 ${keepIds.length} 个: ${keepIds.join(', ')}`);

  // ── 目标目录（必要时先拷副本）──
  let distRoot;
  if (opts.from) {
    if (!opts.to) throw new Error('--from 必须配 --to（裁剪必须落在副本上）');
    const from = path.resolve(ROOT, opts.from);
    const to = path.resolve(ROOT, opts.to);
    if (!fs.existsSync(from)) throw new Error(`--from 不存在: ${from}`);
    if (path.resolve(from) === path.resolve(path.join(ROOT, 'apps', 'server', 'dist'))) {
      // 源是共享 dist —— 允许，但必须落到不同的 --to
      if (path.resolve(to) === path.resolve(from)) {
        throw new Error('--to 不能等于 apps/server/dist（会污染共享产物）');
      }
    }
    if (fs.existsSync(to)) safeRmSync(to, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    copyTree(from, to);
    distRoot = to;
    log(`[prune-backend] 已拷贝副本: ${path.relative(ROOT, from)} → ${path.relative(ROOT, to)}`);
  } else if (opts.dist) {
    distRoot = path.resolve(ROOT, opts.dist);
  } else {
    throw new Error('必须给 --dist 或 --from/--to');
  }

  const serverSrc = path.join(distRoot, 'apps', 'server', 'src');
  const indexEntry = path.join(serverSrc, 'index.js');
  if (!fs.existsSync(indexEntry)) throw new Error(`找不到入口 ${indexEntry}`);

  // ── 根与停止点 ──
  const compiled = (rel) => path.join(distRoot, rel.replace(/\.ts$/, '.js').replace(/\//g, path.sep));
  const keepRoots = [indexEntry];
  const excludedRoots = [];
  for (const [id, plugin] of Object.entries(pluginCatalog.plugins || {})) {
    if (!plugin.backendEntry) continue;
    const root = compiled(plugin.backendEntry);
    if (keepSet.has(id)) keepRoots.push(root);
    else excludedRoots.push({ id, root });
  }

  // ★ 路由 gate 依赖「index.js / 生成路由表里的动态 import 不可见」—— 其余文件照跟，
  //   否则插件之间的字面量动态依赖（cicd ↔ ops-shell、ops-shell → llm-task-manager）会被误删。
  const dynamicSkipFiles = new Set([
    indexEntry,
    path.join(serverSrc, 'generated', 'build-routes.js'),
  ]);

  const extraRemovePatterns = [];
  for (const { id } of excludedRoots) {
    for (const p of pluginCatalog.plugins?.[id]?.prunePatterns || []) {
      extraRemovePatterns.push(new RegExp(p));
    }
  }

  const dryRun = opts.report || opts.dryRun;

  if (opts.report) {
    const analysis = analyzeBackendClosure({
      distRoot,
      keepRoots,
      excludedRoots,
      dynamicSkipFiles,
    });
    const before = dirStats(distRoot);
    // ★ 安全链报告字段（2026-12-11）：报告模式下只展示「哪些候选受保护 / 只允许 scan」，
    //   不做任何删除，也不改变既有裁剪主流程。真实 cut 需由调用方显式提供检查命令并走安全判定。
    const safetyGuard = scanOnlyGuard({ checkCommand: opts.checkCommand });
    const protectedCandidates = analysis.unreachable
      .map((f) => path.relative(distRoot, f).replace(/\\/g, '/'))
      .filter(isProtectedPath);
    const report = {
      generatedAt: new Date().toISOString(),
      distRoot: path.relative(ROOT, distRoot),
      modes,
      keepPlugins: keepIds,
      excludedPlugins: excludedRoots.map((p) => p.id),
      safety: {
        mode: safetyGuard.mode,
        allowedToCut: safetyGuard.allowed,
        reason: safetyGuard.reason,
        protectedCandidates: protectedCandidates.slice(0, 50),
        protectedCount: protectedCandidates.length,
        note: '本轮只出 scan 报告；cut 需在副本上提供检查命令并通过测试数基线判定',
      },
      totals: analysis.totals,
      distBytes: before.bytes,
      distFiles: before.files,
      unreachable: analysis.unreachable
        .map((f) => path.relative(serverSrc, f).replace(/\\/g, '/'))
        .sort(),
      leaks: analysis.leaks,
    };
    const out = path.resolve(ROOT, opts.out || DEFAULT_REPORT);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    log(`[prune-backend] 报告: ${path.relative(ROOT, out)}`);
    log(
      `[prune-backend] 全量 ${analysis.totals.allFiles} 个 .js / ${mb(analysis.totals.allBytes)} MB；`
      + `基座可达 ${analysis.totals.reachableFiles} 个 / ${mb(analysis.totals.reachableBytes)} MB；`
      + `可裁 ${analysis.totals.unreachableFiles} 个 / ${mb(analysis.totals.unreachableBytes)} MB`,
    );
    const byPlugin = new Map();
    for (const l of analysis.leaks) byPlugin.set(l.pluginId, (byPlugin.get(l.pluginId) || 0) + 1);
    if (byPlugin.size) {
      log(
        `[prune-backend] 未选模块但仍被基座静态引用: ${[...byPlugin].map(([id, n]) => `${id}(${n})`).join(', ')}`,
      );
    }
    return;
  }

  const report = pruneServerDist({
    distRoot,
    keepRoots,
    excludedRoots,
    dynamicSkipFiles,
    extraRemovePatterns,
    // 浏览器路由在 index.ts 中改为动态按需加载（让移动端可物理删除）；
    // 桌面精简包仍必须保留基座浏览器能力。
    alwaysKeep: new Set(['routes/browser.js']),
    dryRun,
    failOnLeak: opts.failOnLeak,
    log,
    holdDir: path.join(distRoot, '.prune-hold'),
  });

  if (opts.out || true) {
    const out = path.resolve(ROOT, opts.out || path.join(path.relative(ROOT, distRoot), 'prune-report.json'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(
      out,
      `${JSON.stringify({ ...report, generatedAt: new Date().toISOString(), modes, keepPlugins: keepIds }, null, 2)}\n`,
      'utf8',
    );
    log(`[prune-backend] 报告: ${path.relative(ROOT, out)}`);
  }
}

try {
  main();
} catch (e) {
  console.error(`[prune-backend][ERROR] ${e && e.message ? e.message : e}`);
  process.exit(1);
}
