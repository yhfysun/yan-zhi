#!/usr/bin/env node
/**
 * 自选模式精简打包（slim packaging）统一入口。
 *
 * 一条命令把「选中的模式」打成三端产物：
 *
 *   node scripts/package-slim.cjs --modes=design-studio,dev --targets=exe,apk,web,mp
 *   node scripts/package-slim.cjs --profile=design-studio --targets=exe
 *   node scripts/package-slim.cjs --list-profiles
 *
 * 目标（--targets，逗号分隔）：
 *   exe  → apps/desktop/scripts/build-slim.cjs（electron-builder.slim.yml + 后端物理裁剪）
 *   apk  → apps/mobile/scripts/build-android-slim.cjs --profile=<p>（移动 profile 参数化）
 *   web  → scripts/build-web-slim.cjs（H5 slim）
 *   mp   → 同 web，另外把 --mp-url 写进 apps/miniprogram/config.js（web-view 壳）
 *
 * 选择集（唯一真相源不新建第二份）：
 *   --profile=<名>   取 build/slim-profiles.json 的预设（modes / plugins）
 *   --modes=a,b      覆盖模式（build/modes.catalog.json）
 *   --plugins=a,b    覆盖插件（build/plugins.catalog.json，office-core 恒在 + requires 闭包）
 *
 * ★ office（办公基座）恒被并入：第一阶段不裁对话/智能体/文件/授权基座
 *   （工作台内置 AI 助手硬依赖 useChat / ChatInputArea / /api/llm/chat/completions）。
 *
 * 其余开关：--with-python  --name=<名>  --edition=lite|basic|pro  --auth-mode=guest|multi
 *           --mp-url=<https://已备案域名>  --mp-route=/design-studio  --pets=all|none|<id,...>
 *           --dry-run（只打印计划）
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PROFILES_PATH = path.join(ROOT, 'build', 'slim-profiles.json');
const MODES_CATALOG_PATH = path.join(ROOT, 'build', 'modes.catalog.json');
const ALL_TARGETS = ['exe', 'apk', 'web', 'mp'];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function parseArgs(argv) {
  const opts = {
    profile: null,
    modes: null,
    plugins: null,
    targets: null,
    withPython: false,
    name: null,
    edition: null,
    authMode: null,
    mpUrl: null,
    mpRoute: null,
    pets: null,
    dryRun: false,
    listProfiles: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--with-python') opts.withPython = true;
    else if (a === '--dry-run' || a === '--dry') opts.dryRun = true;
    else if (a === '--list-profiles') opts.listProfiles = true;
    else if (a.startsWith('--profile=')) opts.profile = a.slice('--profile='.length);
    else if (a === '--profile') opts.profile = argv[++i];
    else if (a.startsWith('--modes=')) opts.modes = a.slice('--modes='.length);
    else if (a === '--modes') opts.modes = argv[++i];
    else if (a.startsWith('--plugins=')) opts.plugins = a.slice('--plugins='.length);
    else if (a === '--plugins') opts.plugins = argv[++i];
    else if (a.startsWith('--targets=')) opts.targets = a.slice('--targets='.length);
    else if (a === '--targets') opts.targets = argv[++i];
    else if (a.startsWith('--name=')) opts.name = a.slice('--name='.length);
    else if (a === '--name') opts.name = argv[++i];
    else if (a.startsWith('--edition=')) opts.edition = a.slice('--edition='.length);
    else if (a === '--edition') opts.edition = argv[++i];
    else if (a.startsWith('--auth-mode=')) opts.authMode = a.slice('--auth-mode='.length);
    else if (a === '--auth-mode') opts.authMode = argv[++i];
    else if (a.startsWith('--mp-url=')) opts.mpUrl = a.slice('--mp-url='.length);
    else if (a === '--mp-url') opts.mpUrl = argv[++i];
    else if (a.startsWith('--mp-route=')) opts.mpRoute = a.slice('--mp-route='.length);
    else if (a === '--mp-route') opts.mpRoute = argv[++i];
    else if (a.startsWith('--pets=')) opts.pets = a.slice('--pets='.length);
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else {
      console.error(`[package-slim] 未知参数: ${a}`);
      printHelp();
      process.exit(1);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`用法:
  node scripts/package-slim.cjs --modes=design-studio,dev --targets=exe,apk,web,mp
  node scripts/package-slim.cjs --profile=design-studio --targets=exe
  node scripts/package-slim.cjs --list-profiles
目标: exe / apk / web / mp（逗号分隔）
选项: --plugins=a,b  --with-python  --name=<名>  --edition=lite|basic|pro
      --auth-mode=guest|multi  --pets=all|none|<id,...>
      --mp-url=https://<已备案域名>  --mp-route=/design-studio  --dry-run`);
}

function csv(raw) {
  return String(raw || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

function run(scriptAbs, args, extraEnv = {}) {
  console.log(`\n$ node ${path.relative(ROOT, scriptAbs)} ${args.join(' ')}`);
  execFileSync(process.execPath, [scriptAbs, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const profilesFile = readJson(PROFILES_PATH);
  const profiles = profilesFile.profiles || {};

  if (opts.listProfiles) {
    console.log('\nslim 预设（--profile=<名>）:');
    for (const [name, p] of Object.entries(profiles)) {
      console.log(`  ${name.padEnd(16)} ${p.label}`);
      if (p.desc) console.log(`    ${p.desc}`);
      console.log(`    模式: ${(p.modes || []).join(', ')}`);
      console.log(`    插件: ${(p.plugins || []).join(', ')}`);
    }
    console.log('\n示例:');
    console.log('  node scripts/package-slim.cjs --profile=design-studio --targets=exe,apk');
    console.log('  node scripts/package-slim.cjs --modes=office,dev --targets=web,mp --mp-url=https://your.domain.com\n');
    return;
  }

  // ── 选择集 ──
  let modes = opts.modes ? csv(opts.modes) : null;
  let plugins = opts.plugins ? csv(opts.plugins) : null;
  let withPython = opts.withPython;
  let targets = opts.targets ? csv(opts.targets) : null;

  if (opts.profile) {
    const p = profiles[opts.profile];
    if (!p) {
      console.error(`[package-slim] 未知 profile: ${opts.profile}（可选 ${Object.keys(profiles).join(' / ')}）`);
      process.exit(1);
    }
    if (!modes) modes = p.modes || [];
    if (!plugins) plugins = p.plugins || [];
  }
  if (!modes || !modes.length) {
    console.error('[package-slim] 必须给 --modes 或 --profile');
    printHelp();
    process.exit(1);
  }
  if (!targets || !targets.length) targets = profilesFile.defaults?.targets || ['exe'];
  const badTargets = targets.filter((t) => !ALL_TARGETS.includes(t));
  if (badTargets.length) {
    console.error(`[package-slim] 未知目标: ${badTargets.join(', ')}（可选 ${ALL_TARGETS.join(' / ')}）`);
    process.exit(1);
  }

  // ★ office 基座恒在（第一阶段不裁对话/智能体/文件/授权）
  const modesCatalog = readJson(MODES_CATALOG_PATH);
  const allModes = Object.keys(modesCatalog.modes || {});
  const unknownModes = modes.filter((m) => !allModes.includes(m));
  if (unknownModes.length) {
    console.error(`[package-slim] 未知模式: ${unknownModes.join(', ')}（可选 ${allModes.join(' / ')}）`);
    process.exit(1);
  }
  if (!modes.includes('office')) {
    modes = ['office', ...modes];
    console.log('[package-slim] 已自动并入 office（办公基座：授权/模型/文件/对话，第一阶段不裁）');
  }
  const modesCsv = allModes.filter((m) => modes.includes(m)).join(',');

  // mp 目标必须带 web（壳的内容源就是 H5）
  const needWeb = targets.includes('web') || targets.includes('mp');
  if (targets.includes('mp') && !targets.includes('web')) targets = [...targets, 'web'];
  if (targets.includes('mp') && !opts.mpUrl) {
    console.error('[package-slim] --targets=mp 必须给 --mp-url=https://<已备案域名>（小程序 web-view 不接受本地地址）');
    process.exit(1);
  }

  console.log('===== 自选模式精简打包 =====');
  console.log(`  profile: ${opts.profile || '(无，直接给参数)'}`);
  console.log(`  模式: ${modesCsv}`);
  console.log(`  插件: ${plugins ? plugins.join(', ') : '(按模式推导：非模式插件照旧全带)'}`);
  console.log(`  目标: ${targets.join(', ')}`);
  if (opts.mpUrl) console.log(`  小程序地址: ${opts.mpUrl}${opts.mpRoute || ''}`);

  if (opts.dryRun) {
    console.log('\n[dry-run] 未做任何改动。去掉 --dry-run 即为真实构建。');
    return;
  }

  const common = [`--modes=${modesCsv}`];
  if (plugins) common.push(`--plugins=${plugins.join(',')}`);

  // ── exe ──
  if (targets.includes('exe')) {
    const args = [...common];
    if (withPython) args.push('--with-python');
    if (opts.name) args.push(`--name=${opts.name}`);
    if (opts.edition) args.push(`--edition=${opts.edition}`);
    if (opts.authMode) args.push(`--auth-mode=${opts.authMode}`);
    if (opts.pets) args.push(`--pets=${opts.pets}`);
    run(path.join(ROOT, 'apps', 'desktop', 'scripts', 'build-slim.cjs'), args);
  }

  // ── apk ──
  if (targets.includes('apk')) {
    // 移动端从 build/mobile.catalog.json 的 profiles 取；显式 --modes/--plugins 直接覆盖
    const args = [];
    if (opts.profile && profiles[opts.profile]) args.push(`--profile=${opts.profile}`);
    else args.push(...common);
    run(path.join(ROOT, 'apps', 'mobile', 'scripts', 'build-android-slim.cjs'), args);
  }

  // ── web / mp ──
  if (needWeb) {
    const args = [...common];
    if (opts.mpUrl) args.push(`--mp-url=${opts.mpUrl}`);
    if (opts.mpRoute) args.push(`--mp-route=${opts.mpRoute}`);
    run(path.join(ROOT, 'scripts', 'build-web-slim.cjs'), args);
  }

  console.log('\n=== slim 打包完成 ===');
  if (targets.includes('exe')) console.log('  exe → dist-release/desktop/<档>/<版本>/');
  if (targets.includes('apk')) console.log('  apk → apps/mobile/android/app/build/outputs/apk/release/');
  if (needWeb) console.log('  web → apps/web/dist/（需部署到公网 HTTPS 域名）');
  if (targets.includes('mp')) console.log('  mp  → apps/miniprogram/（用微信开发者工具打开，appid 需改成自己的）');
}

try {
  main();
} catch (e) {
  console.error(`[package-slim][ERROR] ${e && e.message ? e.message : e}`);
  process.exit(1);
}
