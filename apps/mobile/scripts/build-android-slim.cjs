/**
 * Android 正式发行构建（办公 + 店铺 + 运维 + 安全 + 学习）。
 *
 * 目标（2026-11-16 用户诉求）：
 *   移动端 APK 约 500MB，用户要求只保留移动端实际开放的六个模式，
 *   移除开发/工作流/自动化/剪辑等桌面重工作台，减小体积且不影响现有功能。
 *
 * ★ 为什么用「物理裁剪」而不是运行时开关：
 *   仓库已有成熟的两级裁剪机制（桌面打包链在用）：
 *     ① 前端：scripts/select-modes.cjs 重写 packages/ui/src/generated/build-modes.ts，
 *        未选模式的 **动态 import 表达式在源码层就不存在** ⇒ Rollup 根本不产出
 *        对应 chunk（不是「打进去再隐藏」，是真的不进包）。
 *     ② 后端：YZ_BUILD_PLUGINS_EXCLUDED 环境变量 ⇒ 内嵌后端跳过未选插件的注册
 *        （含「源码兜底注册」那条路径，否则目录没了、插件却还在）。
 *   移动端此前没接这两条 ⇒ 全量 16 个插件包 + 全模式前端 chunk 都进了 APK。
 *
 * ★ 体积账（实测本仓）：
 *   apps/server/plugins/builtin 共 107MB —— 其中与移动端无关的
 *   clip-mode 12.2 + shop-ops 11.6 + dev-mode 9.3 + ops-shell 6.8 + rpa-mode 6.7
 *   + wf-mode 6.2 + cicd-pipeline 5.4 + sec-lab 1.9 + git-explorer 1.3 ≈ 61MB；
 *   前端 dist/assets 34.3MB 里也有各模式的独立 chunk。
 *
 * ★ 配置与约束：
 *   - 唯一真相源是 build/mobile.catalog.json；本脚本不再维护第二份模式/插件/ABI 清单。
 *   - 手机固定六模式，保留离线 TTS、皮肤库、远程控制控制端。
 *   - Git、CICD、Java 套件、桌宠和第三方插件安装均不属于手机正式能力。
 *   - 每个 ABI 单独 Gradle assembleRelease 出包，copy-apk 只复制本次声明的
 *     app-release.apk 并重命名。
 *   - 移动 Vite 构建结束后立即 --restore，finally 再兜底，避免污染桌面开发。
 *
 * 用法：
 *   node scripts/build-android-slim.cjs            # 构建正式双 ABI 发行包（default profile）
 *   node scripts/build-android-slim.cjs --profile=design-studio   # slim 专版
 *   node scripts/build-android-slim.cjs --modes=office,dev --plugins=office-core,dev-mode,remote-control,skins
 *   node scripts/build-android-slim.cjs --list-profiles
 *   YZ_SLIM_SKIP_GRADLE=1 node scripts/build-android-slim.cjs   # 只出 dist 不打 APK（排障用）
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  loadMobileProfile,
  listProfiles,
  resolveMobilePlugins,
  assertMobileProfile,
  androidArtifactName,
} = require('../../../scripts/lib/mobile-build-profile.cjs');

const MOBILE_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(MOBILE_DIR, '..', '..');
const {
  loadAssetCatalog,
  resolveAssetPlan,
  pruneDistAssets,
} = require('../../../scripts/lib/slim-assets.cjs');

// ── slim 打包参数（slim packaging）──
function parseArgs(argv) {
  const opts = { profile: null, modes: null, plugins: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list-profiles') opts.list = true;
    else if (a.startsWith('--profile=')) opts.profile = a.slice('--profile='.length);
    else if (a === '--profile') opts.profile = argv[++i];
    else if (a.startsWith('--modes=')) opts.modes = a.slice('--modes='.length).split(/[,\s]+/).filter(Boolean);
    else if (a === '--modes') opts.modes = String(argv[++i] || '').split(/[,\s]+/).filter(Boolean);
    else if (a.startsWith('--plugins=')) opts.plugins = a.slice('--plugins='.length).split(/[,\s]+/).filter(Boolean);
    else if (a === '--plugins') opts.plugins = String(argv[++i] || '').split(/[,\s]+/).filter(Boolean);
  }
  return opts;
}
const ARGS = parseArgs(process.argv.slice(2));

if (ARGS.list) {
  console.log('可用 mobile profile（build/mobile.catalog.json）：');
  for (const p of listProfiles()) {
    console.log(`  ${p.name.padEnd(16)} ${p.label}`);
    console.log(`    模式: ${p.modes.join(', ')}`);
    console.log(`    插件: ${p.plugins.join(', ')}`);
  }
  process.exit(0);
}

const MOBILE_PROFILE = loadMobileProfile({
  profile: ARGS.profile || undefined,
  modes: ARGS.modes,
  plugins: ARGS.plugins,
});
const PLUGIN_CATALOG = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'build', 'plugins.catalog.json'), 'utf8'));
const MODES_CATALOG = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'build', 'modes.catalog.json'), 'utf8'));
assertMobileProfile({ profile: MOBILE_PROFILE, catalog: PLUGIN_CATALOG, modesCatalog: MODES_CATALOG });
const MOBILE_PLUGINS = resolveMobilePlugins(MOBILE_PROFILE, PLUGIN_CATALOG);
const MOBILE_VERSION = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'package.json'), 'utf8')).version;

function log(msg) { console.log('[build-android-slim]', msg); }

function run(cmd, args, opts = {}) {
  // ★ shell:false：node.exe 的路径含空格（"C:\Program Files\nodejs\node.exe"），
  //   走 shell 会被 cmd 拆成两段 → "'C:\Program' 不是内部或外部命令"。
  //   直接 spawn 绝对路径即可，不需要 shell。
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd || REPO_ROOT,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (r.error) {
    throw new Error(`启动失败: ${cmd} (${r.error.message})`);
  }
  if (r.status !== 0) {
    throw new Error(`命令失败(exit=${r.status}): ${cmd} ${args.join(' ')}`);
  }
}

const SELECT_MODES = path.join(REPO_ROOT, 'scripts', 'select-modes.cjs');
const SELECT_BACKEND_ROUTES = path.join(REPO_ROOT, 'scripts', 'select-backend-routes.cjs');
const VERIFY_MODE_PRUNE = path.join(REPO_ROOT, 'scripts', 'verify-mode-prune.cjs');
let slimModesSelected = false;
// ★ 后端路由生成表的生命周期与前端**不同**：前端 vite build 完就还原（gradle 期间不能让
//   桌面 dev 的 Vite 监听到裁剪表），但后端在 build-mobile-server.cjs 里才**从零重编**
//   server —— 那时路由表必须仍是裁剪态，否则未选路由会被编回产物。
let backendRoutesSelected = false;

/** 生成只含本次 profile 模式的前端模式表（物理裁剪前端 chunk）。 */
function selectSlimModes() {
  log(`profile=${MOBILE_PROFILE.name} 模式: ${MOBILE_PROFILE.modes.join(', ')}（前端 chunk 物理裁剪）`);
  run(process.execPath, [
    SELECT_MODES,
    `--modes=${MOBILE_PROFILE.modes.join(',')}`,
    `--plugins=${MOBILE_PLUGINS.join(',')}`,
    '--exact-plugins',
  ]);
  // ★ 后端路由生成表必须同步（与前端同源）：未选路由的 loader 表达式不存在 → 可物理删除
  run(process.execPath, [
    SELECT_BACKEND_ROUTES,
    `--modes=${MOBILE_PROFILE.modes.join(',')}`,
  ]);
  backendRoutesSelected = true;
  slimModesSelected = true;
}

/** 只还原**前端**模式表（vite build 结束后立即调）。 */
function restoreFrontendModes() {
  if (!slimModesSelected) return;
  log('还原全量前端模式表（--restore）');
  run(process.execPath, [SELECT_MODES, '--restore']);
  slimModesSelected = false;
}

/** 还原后端路由生成表（只在整条链结束/异常时调）。 */
function restoreBackendRoutes() {
  if (!backendRoutesSelected) return;
  log('还原全量后端路由表（--restore）');
  run(process.execPath, [SELECT_BACKEND_ROUTES, '--restore']);
  backendRoutesSelected = false;
}

/**
 * 还原全量生成表（整条链结束/异常兜底）。
 *
 * ★ 前端 Vite 构建结束后立即调 restoreFrontendModes（不能在整条 APK 链跑完才恢复：
 *   Gradle/原生构建可能持续几分钟，期间桌面 dev 的 Vite 会监听到生成表变化并热更新，
 *   dev/wf/rpa/clip 路由会当场消失）。
 *   后端路由表则必须保持裁剪态直到 build-mobile-server 重编完 server（见 backendRoutesSelected）。
 */
function restoreModes() {
  restoreFrontendModes();
  restoreBackendRoutes();
}

/**
 * 幂等铺设 android/app/build.gradle 的 ABI 过滤块。
 *
 * ★ android/ 是 gitignore 生成目录（cap add 产物 + apply-native-*.cjs 幂等铺设）：
 *   build.gradle 的 `if (project.hasProperty('yanZhiAbiFilters'))` 块属于「手工改动」，
 *   换机器 / 重 cap add 后不存在 ⇒ gradle 收到 -PyanZhiAbiFilters 也无人消费 ⇒
 *   精简包静默打回全 ABI（+57.7MB 而不自知）。所以精简构建前必须确保这段在。
 */
function ensureAbiFilterBlock() {
  const gradleFile = path.join(MOBILE_DIR, 'android', 'app', 'build.gradle');
  if (!fs.existsSync(gradleFile)) {
    throw new Error('未找到 ' + gradleFile + '（先跑一次普通 build:android 生成 android 工程）');
  }
  const src = fs.readFileSync(gradleFile, 'utf8');
  if (src.includes("hasProperty('yanZhiAbiFilters')")) return; // 已铺设，幂等退出
  const block = [
    '        // ★★ ABI 裁剪（由 build-android-slim.cjs 幂等铺设）：',
    '        //     普通构建不传 -PyanZhiAbiFilters ⇒ 不裁（保留 x86_64 供模拟器调试）；',
    '        //     精简包传 -PyanZhiAbiFilters=arm64-v8a,armeabi-v7a 只留真机 ABI',
    '        //     （x86_64 的 libnode.so 单份 55.6MB，模拟器专用，真机用不到）。',
    "        if (project.hasProperty('yanZhiAbiFilters') && yanZhiAbiFilters) {",
    '            ndk {',
    "                abiFilters.addAll(yanZhiAbiFilters.split(',').collect { it.trim() }.findAll { it })",
    '            }',
    '        }',
  ].join('\n');
  // 插在 defaultConfig 内 testInstrumentationRunner 之后（Capacitor 工程该行恒存在）
  const anchor = /testInstrumentationRunner "[^"]+"\r?\n/;
  if (!anchor.test(src)) {
    throw new Error('build.gradle 未找到 testInstrumentationRunner 锚点，无法铺设 ABI 块');
  }
  fs.writeFileSync(gradleFile, src.replace(anchor, (m0) => m0 + block + '\n'), 'utf8');
  log('已在 android/app/build.gradle 铺设 ABI 过滤块（幂等）');
}

function verifySlimBackend() {
  const serverSrc = path.join(MOBILE_DIR, 'dist', 'nodejs', 'dist', 'apps', 'server', 'src');
  const builtin = path.join(MOBILE_DIR, 'dist', 'nodejs', 'dist', 'plugins', 'builtin');
  // ★ 基座仍引用而保留的未选插件入口（来自 build-mobile-server 落盘的 prune-report.json）。
  //   这些是**待解耦**信号（删了运行时崩），不能当泄漏判失败。
  const pruneReportFile = path.join(MOBILE_DIR, 'dist', 'nodejs', 'prune-report.json');
  const baseReachableEntries = new Set();
  if (fs.existsSync(pruneReportFile)) {
    try {
      const rep = JSON.parse(fs.readFileSync(pruneReportFile, 'utf8'));
      for (const rel of rep.leftoverEntries || []) baseReachableEntries.add(rel.replace(/\\/g, '/'));
    } catch {
      /* 报告不可读 → 退回严格模式（按泄漏判） */
    }
  }
  const keptByBase = [];
  const excludedModes = Object.keys(MODES_CATALOG.modes || {})
    .filter((mode) => !MOBILE_PROFILE.modes.includes(mode))
    .map((mode) => MODES_CATALOG.modes[mode].pluginId)
    .filter(Boolean);
  const leaked = [];

  for (const id of excludedModes) {
    for (const rel of [`plugins/${id}.js`, `plugins/${id}.js.map`]) {
      const file = path.join(serverSrc, ...rel.split('/'));
      if (!fs.existsSync(file)) continue;
      if (baseReachableEntries.has(rel.replace(/\.map$/, ''))) {
        if (!keptByBase.includes(rel)) keptByBase.push(rel);
        continue;
      }
      leaked.push(path.relative(MOBILE_DIR, file));
    }
    const builtinDir = path.join(builtin, id);
    if (fs.existsSync(builtinDir)) leaked.push(path.relative(MOBILE_DIR, builtinDir));
  }

  const forbidden = [
    /[\\/]routes[\\/]clip\.js(?:\.map)?$/i,
  ];
  // ★ 后端路由 gate：未选路由的编译模块也必须不在产物（select-backend-routes 生成表）
  const backendManifestFile = path.join(REPO_ROOT, 'build', 'build-backend-manifest.json');
  if (fs.existsSync(backendManifestFile)) {
    try {
      const bm = JSON.parse(fs.readFileSync(backendManifestFile, 'utf8'));
      for (const mod of bm.excludedModules || []) {
        forbidden.push(new RegExp(`[\\\\/]${mod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
      }
    } catch {
      /* 清单不可读 → 跳过这条断言（其余断言仍生效） */
    }
  }
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (forbidden.some((re) => re.test(full))) leaked.push(path.relative(MOBILE_DIR, full));
    }
  };
  walk(serverSrc);

  if (fs.existsSync(builtin)) {
    for (const name of fs.readdirSync(builtin)) {
      if (!MOBILE_PLUGINS.includes(name)) leaked.push(path.relative(MOBILE_DIR, path.join(builtin, name)));
      const frontend = path.join(builtin, name, 'frontend');
      if (fs.existsSync(frontend)) leaked.push(path.relative(MOBILE_DIR, frontend));
    }
  }

  const nodeRoot = path.join(MOBILE_DIR, 'dist', 'nodejs');
  const mobileArtifacts = [];
  const walkArtifacts = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkArtifacts(full);
      else if (/\.map$/i.test(entry.name)) mobileArtifacts.push(path.relative(MOBILE_DIR, full));
    }
  };
  walkArtifacts(nodeRoot);
  if (mobileArtifacts.length) {
    throw new Error(`手机内嵌后端仍含 sourcemap:\n  ${mobileArtifacts.slice(0, 20).join('\n  ')}`);
  }

  if (leaked.length) {
    throw new Error(`手机内嵌后端仍含未选模式/插件或重复前端:\n  ${leaked.join('\n  ')}`);
  }
  if (keptByBase.length) {
    log(`注意：${keptByBase.join(', ')} 仍被基座静态引用而保留（待解耦，见计划 Phase 4）`);
  }
  log('后端裁剪校验通过：未选模式/插件、重复插件前端与 sourcemap 均未进入移动产物');
}

/** 移动端各构建步骤（顺序照搬 package.json 的 build:android，只在需要处插入裁剪）。 */
function buildAll() {
  const pkg = path.join(MOBILE_DIR, 'package.json');
  const scripts = JSON.parse(fs.readFileSync(pkg, 'utf8')).scripts;
  const chain = scripts['build:android'];
  // build:android 是一条以 && 串起来的长命令，这里按 && 拆开逐步执行，
  // 以便在 vite build 之前插入 select-modes、在最后插入 --restore。
  const steps = chain.split('&&').map((s) => s.trim()).filter(Boolean);
  for (const step of steps) {
    if (/^vite build/.test(step)) {
      // 前端裁剪必须发生在 vite build 之前（生成表是 Rollup 的输入）
      selectSlimModes();
      try {
        log('执行:', step);
        run(process.execPath, [path.join(MOBILE_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: MOBILE_DIR });
        log('校验未选模式未进入移动端产物');
        run(process.execPath, [VERIFY_MODE_PRUNE, '--dirs=apps/mobile/dist']);
        // ★ publicDir 资源：构建后从 dist 剪除（不动源码 —— dev Vite 持有 public 句柄时
        //   move-to-hold 会持续 EPERM；剪 dist 既不受句柄影响也不可能损坏工作区）
        const plan = resolveAssetPlan({
          catalog: loadAssetCatalog(),
          modes: MOBILE_PROFILE.modes,
          plugins: MOBILE_PLUGINS,
          flags: {},
        });
        if (plan.distPrune.length) {
          const pruned = pruneDistAssets({
            distDirs: [path.join(MOBILE_DIR, 'dist')],
            assets: plan.distPrune,
            log: (m) => log(m),
          });
          log(`已从 apps/mobile/dist 剪除 ${pruned.removed.length} 个未选 public 资源（${(pruned.bytes / 1048576).toFixed(1)} MB）`);
        }
      } finally {
        // 后续后端/原生/APK 步骤不再读取**前端**模式表，立即恢复，避免污染桌面 dev。
        // ★ 后端路由表**不**在这里还原：build-mobile-server 会从零重编 server，那时必须仍是裁剪态。
        restoreFrontendModes();
      }
      continue;
    }
    if (/^node scripts\/build-mobile-server\.cjs/.test(step)) {
      log('执行:', step);
      run(process.execPath, [path.join(__dirname, 'build-mobile-server.cjs')], {
        cwd: MOBILE_DIR,
        // 后端裁剪：未选插件不随包 + 内嵌后端跳过注册
        env: {
          YZ_BUILD_PLUGIN_KEEP: MOBILE_PLUGINS.join(','),
          YZ_BUILD_MODES: MOBILE_PROFILE.modes.join(','),
          YZ_MOBILE_STRIP_BUILTIN_FRONTENDS: '1',
        },
      });
      verifySlimBackend();
      continue;
    }
    const assembleMatch = step.match(/^node scripts\/(assemble-(?:debug|release)\.cjs)/);
    if (assembleMatch) {
      if (process.env.YZ_SLIM_SKIP_GRADLE === '1') {
        log('跳过 gradle 打包（YZ_SLIM_SKIP_GRADLE=1）');
        continue;
      }
      // ★ 幂等铺设 ABI 过滤块（android/ 是 gitignore 生成目录，换机器重建后
      //   build.gradle 没有这段 ⇒ -PyanZhiAbiFilters 传了也无人消费 ⇒ 静默打回全 ABI）。
      ensureAbiFilterBlock();
      for (const abi of MOBILE_PROFILE.abis) {
        const index = MOBILE_PROFILE.abis.indexOf(abi);
        log(`执行: ${step}（ABI=${abi}）`);
        const assembleScript = path.join(__dirname, assembleMatch[1]);
        const androidBuildType = assembleMatch[1] === 'assemble-release.cjs' ? 'release' : 'debug';
        if (androidBuildType !== 'release') {
          throw new Error('正式精简发行链必须使用 assemble-release.cjs');
        }
        run(process.execPath, [assembleScript], {
          cwd: MOBILE_DIR,
          env: {
            YZ_GRADLE_PROPS: `yanZhiAbiFilters=${abi}`,
            YZ_ANDROID_BUILD_TYPE: androidBuildType,
          },
        });
        run(process.execPath, [path.join(__dirname, 'copy-apk.cjs')], {
          cwd: MOBILE_DIR,
          env: {
            YZ_ANDROID_BUILD_TYPE: androidBuildType,
            YZ_ANDROID_PACKAGE_PROFILE: 'slim',
            YZ_EXPECTED_ABIS: abi,
            YZ_ANDROID_ARTIFACT_NAME: androidArtifactName(MOBILE_VERSION, abi, MOBILE_PROFILE),
            YZ_CLEAN_ANDROID_OUT: index === 0 ? '1' : '0',
          },
        });
      }
      continue;
    }
    if (/^node\s+(?:\.\/)?scripts\/copy-apk\.cjs/.test(step)) {
      log('跳过链尾 copy-apk：ABI 循环内已按单架构分别复制');
      continue;
    }
    // 其余步骤（icons / apply-native-* / cap sync / shortpath）原样执行
    const m = step.match(/^node\s+(.+)$/);
    if (m) {
      const scriptPath = path.resolve(MOBILE_DIR, m[1].trim());
      if (!fs.existsSync(scriptPath)) {
        throw new Error('步骤脚本不存在: ' + scriptPath);
      }
      log('执行:', step);
      run(process.execPath, [scriptPath], { cwd: MOBILE_DIR });
      continue;
    }
    log('执行(外部命令):', step);
    // 外部命令（cap sync）：走 shell（.cmd 包装器需要）。
    // ★ 两个要点：
    //   ① cap 不在全局 PATH ⇒ 用本地 node_modules/.bin 下的可执行文件；
    //   ② shell:true 时**参数必须拼进命令字符串**（spawnSync(cmd, [], shell) 会丢参数，
    //      cap 会只打印帮助文本、什么都不做 —— 表现为「同步静默跳过」）。
    const parts = step.split(/\s+/).filter(Boolean);
    const binName = parts[0];
    const args = parts.slice(1);
    const localBin = path.join(MOBILE_DIR, 'node_modules', '.bin', binName + (process.platform === 'win32' ? '.cmd' : ''));
    const useLocal = fs.existsSync(localBin);
    const commandLine = [useLocal ? localBin : binName, ...args].join(' ');
    const r = spawnSync(commandLine, [], {
      cwd: MOBILE_DIR,
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, PATH: `${path.join(MOBILE_DIR, 'node_modules', '.bin')};${process.env.PATH || ''}` },
    });
    if (r.status !== 0) {
      throw new Error(`外部命令失败(exit=${r.status}): ${step} ${useLocal ? '(本地 .bin)' : '(PATH)'}`);
    }
  }
}

function reportSize() {
  const dist = path.join(MOBILE_DIR, 'dist');
  if (!fs.existsSync(dist)) return;
  let total = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else total += fs.statSync(full).size;
    }
  };
  walk(dist);
  log(`dist 合计: ${(total / 1024 / 1024).toFixed(1)} MB`);
}

log(`===== 移动端发行包构建（profile=${MOBILE_PROFILE.name}：${MOBILE_PROFILE.modes.join(' + ')}）=====`);
try {
  buildAll();
  reportSize();
  log('完成。正式 APK 见 android/app/build/outputs/apk/release/');
} catch (e) {
  console.error('[build-android-slim][ERROR]', e && e.message ? e.message : e);
  process.exitCode = 1;
} finally {
  // 无论成败都必须还原生成文件；正常情况下前端表已提前恢复，这里对两张表都做兜底。
  try { restoreModes(); } catch (e) {
    console.error('[build-android-slim] 还原模式表失败:', e);
    process.exitCode = 1;
  }
}
