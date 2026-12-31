/**
 * 后端编译产物的物理裁剪（slim packaging 共享库）。
 *
 * 背景：桌面/APK 都内嵌一份 `apps/server/dist` 的编译产物。前端早已能按模式物理裁剪
 * （scripts/select-modes.cjs 让未选模式的动态 import 表达式在源码层不存在），后端此前
 * 只有移动端有一份实现（apps/mobile/scripts/build-mobile-server.cjs 的
 * staticDependencyClosure / pruneExcludedModeSources）。本模块把那份实现抽出来，
 * 桌面与移动共用，并补上三件移动端旧实现没有的能力：
 *
 *   ① **跟随字面量动态 import**（旧实现一律不跟）。插件之间存在真实的字面量动态依赖
 *      （cicd-pipeline → ops-shell、ops-shell → cicd-pipeline / llm-task-manager），
 *      一律不跟会把「被保留插件才用得到的模块」误删 ⇒ 运行时 ERR_MODULE_NOT_FOUND。
 *   ② **dynamicSkipFiles 例外**：路由 gate 依赖「index.js 里的动态 import 不可见」，
 *      否则被 gate 掉的模式路由仍会被算成可达、裁不动。所以 index.js 与生成的路由表
 *      默认不跟随动态 import，其余文件照跟。
 *   ③ **--report / dryRun**：先算闭包与「未选模块但仍被基座引用」清单，再决定删不删。
 *
 * ★ 裁剪目标永远是**编译产物的副本**（桌面 apps/desktop/runtime/pruned-server-dist、
 *   移动 apps/mobile/nodejs/dist），绝不直接动 apps/server/dist —— 全量档与 dev 都靠它。
 *
 * 删除策略：优先 rmSync 单文件；被沙箱安全删除策略拦住时自动降级为 move-to-hold
 * （改名进 .prune-hold，可恢复），保证「误删」永远可回滚。
 */
const nodeFs = require('node:fs');
const nodePath = require('node:path');
const { assertSafeRemoveTarget } = require('./safe-remove.cjs');

const REPO_ROOT = nodePath.resolve(__dirname, '..', '..');

/** typescript 可能只在仓库根 / 某个 workspace 的 node_modules 里，逐个试。 */
function loadTypeScript() {
  const candidates = [
    'typescript',
    nodePath.join(REPO_ROOT, 'node_modules', 'typescript'),
    nodePath.join(REPO_ROOT, 'apps', 'server', 'node_modules', 'typescript'),
    nodePath.join(REPO_ROOT, 'apps', 'mobile', 'node_modules', 'typescript'),
  ];
  for (const c of candidates) {
    try {
      return require(c);
    } catch {
      /* 下一个候选 */
    }
  }
  throw new Error(
    '[backend-prune] 找不到 typescript（解析 AST 需要它）。请先 pnpm install。',
  );
}

let cachedTs = null;
function ts() {
  if (!cachedTs) cachedTs = loadTypeScript();
  return cachedTs;
}

/** 遍历 AST 节点（含嵌套），收集满足 predicate 的节点给出的相对字面量 specifier。 */
function collectSpecifiers(code, fileName, pickSpecifier) {
  const t = ts();
  const source = t.createSourceFile(fileName, code, t.ScriptTarget.Latest, true, t.ScriptKind.JS);
  const out = [];
  const visit = (node) => {
    const spec = pickSpecifier(node, t);
    if (spec && t.isStringLiteral(spec) && spec.text.startsWith('.')) out.push(spec.text);
    t.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** 静态相对依赖（import / export ... from）。 */
function staticRelativeSpecifiers(code, fileName) {
  return collectSpecifiers(code, fileName, (node, t) =>
    ((t.isImportDeclaration(node) || t.isExportDeclaration(node)) && node.moduleSpecifier) || null,
  );
}

/**
 * 字面量动态 import（`import('./x.js')`）。
 *
 * ★ 只收**字符串字面量**。`import(someVar)` / 模板字符串拼接在静态图里不可见，
 *   只能靠 catalog 的 prunePatterns 兜（见 pruneServerDist 的 extraRemovePatterns）。
 */
function dynamicRelativeSpecifiers(code, fileName) {
  return collectSpecifiers(code, fileName, (node, t) =>
    (t.isCallExpression(node)
      && node.expression.kind === t.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
      && node.arguments[0]) || null,
  );
}

/** 把编译产物里的相对 specifier 解析成真实文件（试 base / base.js / base/index.js）。 */
function resolveCompiledImport(fromFile, specifier, fs = nodeFs) {
  if (!specifier || !specifier.startsWith('.')) return null;
  const base = nodePath.resolve(nodePath.dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.js`, nodePath.join(base, 'index.js')]) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* 不可读 → 视为不存在 */
    }
  }
  return null;
}

/**
 * 从 roots 出发的依赖闭包。
 *
 * @param {object} opts
 * @param {string[]} opts.roots                起点（绝对路径）
 * @param {Set<string>} [opts.stopFiles]       闭包**不穿越**的文件。
 *   ★ 裁剪**基座可达集**时绝不要传：把未选插件入口当停止点，会让「基座静态引用了它」
 *     的情况被静默判成不可达 → 删掉 → 运行时 ERR_MODULE_NOT_FOUND。基座可达集必须
 *     无条件走完整闭包（宁可多留，不可误删），未删干净的部分由 leaks 报告出来。
 * @param {Set<string>} [opts.dynamicSkipFiles] 这些文件里的动态 import **不跟随**
 * @param {object} [opts.fs]
 * @param {boolean} [opts.followDynamic=true]
 * @returns {Set<string>} 归一化后的绝对路径集合
 */
function computeReachable({
  roots,
  stopFiles = new Set(),
  dynamicSkipFiles = new Set(),
  fs = nodeFs,
  followDynamic = true,
}) {
  const seen = new Set();
  const stack = roots.filter(Boolean).map((f) => nodePath.resolve(f));
  while (stack.length) {
    const file = nodePath.resolve(stack.pop());
    if (seen.has(file) || stopFiles.has(file)) continue;
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    seen.add(file);

    let code;
    try {
      code = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }

    const specs = staticRelativeSpecifiers(code, file);
    if (followDynamic && !dynamicSkipFiles.has(file)) {
      for (const s of dynamicRelativeSpecifiers(code, file)) specs.push(s);
    }
    for (const specifier of specs) {
      const dep = resolveCompiledImport(file, specifier, fs);
      if (dep && !seen.has(dep)) stack.push(dep);
    }
  }
  return seen;
}

/** 递归列出目录下的全部 .js（不含 .map / .d.ts）。 */
function listCompiledFiles(dir, fs = nodeFs, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = nodePath.join(dir, e.name);
    if (e.isDirectory()) listCompiledFiles(full, fs, out);
    else if (e.isFile() && full.endsWith('.js')) out.push(nodePath.resolve(full));
  }
  return out;
}

/** 目录体积（字节）+ 文件数。 */
function dirStats(dir, fs = nodeFs) {
  let bytes = 0;
  let files = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = nodePath.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {
          /* 忽略 */
        }
      }
    }
  };
  walk(dir);
  return { bytes, files };
}

function mb(bytes) {
  return (bytes / 1024 / 1024).toFixed(2);
}

/** 同名附属产物：.js.map / .d.ts / .d.ts.map。 */
function siblingArtifacts(file) {
  if (!file.endsWith('.js')) return [file];
  return [file, `${file}.map`, file.replace(/\.js$/, '.d.ts'), file.replace(/\.js$/, '.d.ts.map')];
}

/**
 * 删除一个文件；rmSync 被拦（沙箱安全删除策略）时降级为 move-to-hold。
 * @returns {'deleted'|'held'|'missing'}
 */
function removeFile(file, { fs = nodeFs, holdDir = null, root = REPO_ROOT } = {}) {
  if (!fs.existsSync(file)) return 'missing';
  try {
    // 安全删除护栏（2027-01-01）：空路径/相对路径/未展开变量/工作区根/.git 直接抛错 → 走 hold
    assertSafeRemoveTarget(file, { label: 'backend-prune' });
    fs.rmSync(file, { force: true });
    return 'deleted';
  } catch (err) {
    if (!holdDir) throw err;
    const rel = nodePath.relative(root, file).replace(/[:*?"<>|]/g, '_');
    const dest = nodePath.join(holdDir, rel);
    fs.mkdirSync(nodePath.dirname(dest), { recursive: true });
    fs.renameSync(file, dest);
    return 'held';
  }
}

/** 自底向上删空目录（只删空目录，失败即忽略）。 */
function pruneEmptyDirs(dir, fs = nodeFs, stopAt = null) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = nodePath.join(dir, name);
    try {
      if (fs.statSync(full).isDirectory()) pruneEmptyDirs(full, fs, stopAt);
    } catch {
      /* 忽略 */
    }
  }
  if (stopAt && nodePath.resolve(dir) === nodePath.resolve(stopAt)) return;
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    /* 忽略 */
  }
}

/**
 * 闭包分析（Phase 0 基线度量 / --report 用，不删任何东西）。
 *
 * @param {object} opts
 * @param {string} opts.distRoot            编译产物根（其下有 apps/server/src）
 * @param {string[]} opts.keepRoots         保留根（index.js + 选中插件入口）
 * @param {Array<{id:string,root:string}>} [opts.excludedRoots] 未选插件入口
 * @param {Set<string>} [opts.dynamicSkipFiles]
 * @param {object} [opts.fs]
 */
function analyzeBackendClosure({
  distRoot,
  keepRoots,
  excludedRoots = [],
  dynamicSkipFiles = new Set(),
  fs = nodeFs,
}) {
  const serverSrc = nodePath.join(distRoot, 'apps', 'server', 'src');
  // ★ 基座可达集**不传 stopFiles**：宁多留不误删（详见 computeReachable 的 stopFiles 注释）。
  const reachable = computeReachable({
    roots: keepRoots,
    dynamicSkipFiles,
    fs,
  });

  const all = listCompiledFiles(serverSrc, fs);
  const unreachable = all.filter((f) => !reachable.has(f));

  // 「未选模块但仍被基座引用」：属于未选插件闭包、却仍从基座可达的文件。
  // 这些是 Phase 4 的解耦指引 —— 静态 import 没改干净时闭包压不下去。
  const leaks = [];
  const leakSeen = new Set();
  for (const { id, root } of excludedRoots) {
    const closure = computeReachable({ roots: [root], fs });
    for (const file of closure) {
      if (!reachable.has(file) || leakSeen.has(file)) continue;
      leakSeen.add(file);
      leaks.push({ pluginId: id, file: nodePath.relative(serverSrc, file).replace(/\\/g, '/') });
    }
  }

  const bytesOf = (files) => files.reduce((sum, f) => {
    try {
      return sum + fs.statSync(f).size;
    } catch {
      return sum;
    }
  }, 0);

  return {
    serverSrc,
    reachable,
    all,
    unreachable,
    leaks,
    totals: {
      allFiles: all.length,
      allBytes: bytesOf(all),
      reachableFiles: reachable.size,
      reachableBytes: bytesOf([...reachable]),
      unreachableFiles: unreachable.length,
      unreachableBytes: bytesOf(unreachable),
    },
  };
}

/**
 * 物理裁剪编译产物副本。
 *
 * @param {object} opts
 * @param {string} opts.distRoot
 * @param {string[]} opts.keepRoots
 * @param {Array<{id:string,root:string}>} [opts.excludedRoots]
 * @param {Set<string>} [opts.dynamicSkipFiles]
 * @param {Array<RegExp>} [opts.extraRemovePatterns] 相对 serverSrc 的模式（运行时拼接加载的模块）
 * @param {Set<string>} [opts.alwaysKeep]            相对 serverSrc 的白名单（永不删）
 * @param {boolean} [opts.dryRun=false]
 * @param {boolean} [opts.failOnLeak=false]          未选入口没裁干净时抛错
 * @param {object} [opts.fs]
 * @param {(msg:string)=>void} [opts.log]
 * @param {string} [opts.holdDir]
 */
function pruneServerDist({
  distRoot,
  keepRoots,
  excludedRoots = [],
  dynamicSkipFiles = new Set(),
  extraRemovePatterns = [],
  alwaysKeep = new Set(),
  dryRun = false,
  failOnLeak = false,
  fs = nodeFs,
  log = () => {},
  holdDir = null,
}) {
  const serverSrc = nodePath.join(distRoot, 'apps', 'server', 'src');
  if (!fs.existsSync(serverSrc)) {
    throw new Error(`[backend-prune] 找不到 ${serverSrc}（先编译 apps/server）`);
  }

  const analysis = analyzeBackendClosure({
    distRoot,
    keepRoots,
    excludedRoots,
    dynamicSkipFiles,
    fs,
  });
  const { reachable, all } = analysis;

  const relOf = (f) => nodePath.relative(serverSrc, f).replace(/\\/g, '/');
  const candidates = new Set(all.filter((f) => !reachable.has(f) && !alwaysKeep.has(relOf(f))));

  // 运行时拼接加载、静态图看不到的模块（catalog 的 prunePatterns）。
  // ★ 只对**基座不可达**的文件生效：pattern 命中但仍从基座可达的文件绝不能删
  //   （实测 apps/server/src/mcp/api-tool-executor.ts 静态 import 了整组 clip services /
  //   ffmpeg-runtime / whisper-runtime / subtitle-style / sfx-library，未解耦前删掉 = 启动即崩）。
  //   这些会被记进 patternLeaks，作为 Phase 4 的解耦指引。
  const patternLeaks = [];
  for (const file of all) {
    const rel = relOf(file);
    if (!extraRemovePatterns.some((re) => re.test(rel)) || alwaysKeep.has(rel)) continue;
    if (reachable.has(file)) {
      patternLeaks.push(rel);
      continue;
    }
    candidates.add(file);
  }

  const removed = [];
  let removedBytes = 0;
  const outcome = { deleted: 0, held: 0 };
  for (const file of candidates) {
    for (const artifact of siblingArtifacts(file)) {
      let size = 0;
      try {
        size = fs.statSync(artifact).size;
      } catch {
        continue;
      }
      if (dryRun) {
        removed.push(relOf(artifact));
        removedBytes += size;
        continue;
      }
      const how = removeFile(artifact, { fs, holdDir, root: distRoot });
      if (how === 'deleted' || how === 'held') {
        outcome[how] += 1;
        removed.push(relOf(artifact));
        removedBytes += size;
      }
    }
  }

  if (!dryRun) pruneEmptyDirs(serverSrc, fs, serverSrc);

  // 未选插件入口必须真的没了（否则「包里有入口、运行时被 env 跳过」= 假裁剪）。
  // ★ 默认只告警不中断：基座静态引用未选插件时会留它（运行时需要），这是**待解耦**信号，
  //   不是构建失败。真正的硬闸在 scripts/verify-slim.cjs（按选择集断言产物）。
  const leftovers = excludedRoots
    .map((p) => nodePath.resolve(p.root))
    .filter((f) => !dryRun && fs.existsSync(f));
  if (leftovers.length) {
    const msg = `未选插件入口仍被基座引用（未删，需先解耦）: ${leftovers.map((f) => relOf(f)).join(', ')}`;
    if (failOnLeak) throw new Error(`[backend-prune] ${msg}`);
    log(`[backend-prune][WARN] ${msg}`);
  }

  const report = {
    dryRun,
    serverSrc,
    totals: analysis.totals,
    removedCount: removed.length,
    removedBytes,
    removed,
    leaks: analysis.leaks,
    patternLeaks,
    /**
     * 未选插件入口里**因基座仍引用而保留**的那些（相对 serverSrc）。
     * ★ 这是「待解耦」信号而非裁剪失败：删了运行时就会 ERR_MODULE_NOT_FOUND。
     *   校验脚本据此区分「真泄漏」与「基座可达」，避免把可解释的保留判成构建失败。
     */
    leftoverEntries: leftovers.map((f) => relOf(f)),
    outcome,
  };

  log(
    `[backend-prune] ${dryRun ? '（dry-run）' : ''}可达 ${analysis.totals.reachableFiles} 个 .js / ${mb(analysis.totals.reachableBytes)} MB；`
    + `不可达 ${analysis.totals.unreachableFiles} 个 / ${mb(analysis.totals.unreachableBytes)} MB；`
    + `本次移除 ${removed.length} 个文件 / ${mb(removedBytes)} MB`,
  );
  if (analysis.leaks.length) {
    const byPlugin = new Map();
    for (const l of analysis.leaks) byPlugin.set(l.pluginId, (byPlugin.get(l.pluginId) || 0) + 1);
    log(
      `[backend-prune] 未选模块但仍被基座静态引用 ${analysis.leaks.length} 个文件：`
      + [...byPlugin].map(([id, n]) => `${id}(${n})`).join(', ')
      + ' —— 需按 mode gate 或改动态 import 才能继续压缩',
    );
  }

  if (patternLeaks.length) {
    log(
      `[backend-prune] prunePatterns 命中但仍被基座引用 ${patternLeaks.length} 个文件（不可删，需先解耦）：`
      + `${patternLeaks.slice(0, 8).join(', ')}${patternLeaks.length > 8 ? ' …' : ''}`,
    );
  }

  return report;
}

module.exports = {
  REPO_ROOT,
  loadTypeScript,
  staticRelativeSpecifiers,
  dynamicRelativeSpecifiers,
  resolveCompiledImport,
  computeReachable,
  listCompiledFiles,
  dirStats,
  siblingArtifacts,
  removeFile,
  pruneEmptyDirs,
  analyzeBackendClosure,
  pruneServerDist,
  mb,
};
