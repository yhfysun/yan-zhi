#!/usr/bin/env node
/**
 * 桌面单个模式专包入口。
 *
 *   pnpm package:desktop:mode --mode=ops
 *   pnpm package:desktop:mode --mode=all
 *
 * 每个模式专包只含该模式与它的插件 requires 闭包，并使用独立应用身份
 * （yan-zhi-<mode> / com.yanzhi.desktop.mode.<mode> / 独立 GUID、userData、端口）。
 * `all` 是全模式包，沿用历史 yan-zhi 身份，可升级现有安装版且不覆盖任何模式专包。
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  ALL_TARGET,
  resolveModePackagePlan,
  modePackageOutDir,
} = require('./lib/mode-package.cjs');
const {
  loadCatalog: loadPluginCatalog,
  loadModesCatalog,
  loadOptionalPlugins,
  resolveSelection,
} = require('../apps/desktop/scripts/lib/plugin-build-selection.cjs');
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_VERSION = (() => {
  try {
    return JSON.parse(require('node:fs').readFileSync(path.join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const BOOL_FLAGS = new Set([
  '--yes', '-y', '--fast', '--dir', '--no-compress', '--dry-run', '--dry',
  '--keep-tmp', '--no-fresh-output', '--no-verify',
]);

function usage() {
  console.log(`用法:
  pnpm package:desktop:mode --mode=<mode|all> [--auth-mode=multi|guest]
  pnpm package:desktop:modes                    # 顺序产出全部模式专包 + 全模式包

模式: ${Object.keys(loadModesCatalog().modes).join(' / ')} / ${ALL_TARGET}
透传: --fast / --dir / --no-compress / --dry-run / --no-verify / --pets=<...>`);
}

function parseArgs(argv) {
  const opts = { mode: null, authMode: null, forwarded: [], dryRun: false, noVerify: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--mode=')) opts.mode = a.slice('--mode='.length);
    else if (a === '--mode') opts.mode = argv[++i];
    else if (a.startsWith('--auth-mode=')) {
      opts.authMode = a.slice('--auth-mode='.length);
      opts.forwarded.push(a);
    } else if (a === '--auth-mode') {
      const v = argv[++i];
      if (!v || v.startsWith('-')) throw new Error('--auth-mode 需要 multi 或 guest');
      opts.authMode = v;
      opts.forwarded.push('--auth-mode=' + v);
    } else if (a.startsWith('--pets=')) {
      opts.forwarded.push(a);
    } else if (a === '--pets') {
      const v = argv[++i];
      if (!v || v.startsWith('-')) throw new Error('--pets 需要 all / none / 逗号分隔的 id');
      opts.forwarded.push('--pets=' + v);
    } else if (BOOL_FLAGS.has(a)) {
      opts.forwarded.push(a);
      if (a === '--dry-run' || a === '--dry') opts.dryRun = true;
      if (a === '--no-verify') opts.noVerify = true;
    } else {
      throw new Error(
        `透传参数 ${a} 不允许：模式专包由 --mode 自动决定 --modes/--plugins/--visible-modes/--name，` +
          '避免包名、内容与应用身份不一致',
      );
    }
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`[mode-package] ${e.message}`);
    usage();
    process.exit(1);
  }
  if (opts.help) {
    usage();
    return;
  }
  if (!opts.mode) {
    console.error('[mode-package] 缺少 --mode=<mode|all>');
    usage();
    process.exit(1);
  }

  const modesCatalog = loadModesCatalog();
  const pluginCatalog = loadPluginCatalog();
  let plan;
  try {
    plan = resolveModePackagePlan({
      target: opts.mode,
      modesCatalog,
      pluginCatalog,
      optionalPlugins: loadOptionalPlugins(),
      resolveSelection,
    });
  } catch (e) {
    console.error(`[mode-package] ${e.message}`);
    process.exit(1);
  }

  const authMode = String(opts.authMode || process.env.YZ_DEFAULT_AUTH_MODE || 'multi').trim().toLowerCase();
  if (authMode !== 'multi' && authMode !== 'guest') {
    console.error(`[mode-package] --auth-mode 非法: ${authMode}（可选 multi / guest）`);
    process.exit(1);
  }

  const outRoot = process.env.YZ_ALL_OUT_DIR || 'dist-release';
  const outDir = modePackageOutDir(plan.target, { repoRoot: ROOT, version: DESKTOP_VERSION, outRoot });
  console.log(`\n===== 桌面模式专包：${plan.target} =====`);
  console.log(`  应用: ${plan.identity.displayName}（${plan.identity.productName}）`);
  console.log(
    `  身份: appId=${plan.identity.appId} · GUID=${plan.identity.guid || '(electron-builder 默认，保持历史升级键)'}`,
  );
  console.log(`  隔离: userData=${plan.identity.userDataName} · 端口=${plan.identity.apiPort} · 防火墙规则=${plan.identity.firewallRuleName}`);
  console.log(`  模式: ${plan.modes.join(', ')}`);
  console.log(`  插件: ${plan.plugins.join(', ')}（无重复）`);
  console.log(`  插件前端副本: 不构建（主 web-dist 已含视图）`);
  console.log(`  输出: ${path.relative(ROOT, outDir)}`);

  const pkgArgs = [
    path.join(ROOT, 'scripts', 'package.cjs'),
    'desktop:pro',
    `--plugins=${plan.plugins.join(',')}`,
    `--visible-modes=${plan.modes.join(',')}`,
    ...opts.forwarded,
  ];
  if (!opts.forwarded.includes('--yes') && !opts.forwarded.includes('-y')) pkgArgs.push('--yes');

  const env = {
    ...process.env,
    YZ_PACKAGE_MODE: plan.target,
    YZ_BUILD_PLUGINS: plan.plugins.join(','),
    YZ_BUILD_MODES: plan.modes.join(','),
    YZ_DEFAULT_LICENSE_EDITION: 'pro',
    YZ_DEFAULT_AUTH_MODE: authMode,
    YZ_SKIP_PLUGIN_FRONTEND: '1',
  };
  delete env.YZ_ARTIFACT_NAME;
  if (!plan.hasComputerUse) env.YZ_BUNDLE_PYTHON = '0';
  else if (env.YZ_BUNDLE_PYTHON === undefined) env.YZ_BUNDLE_PYTHON = '1';
  if (!/--max-old-space-size=/.test(String(env.NODE_OPTIONS || ''))) {
    env.NODE_OPTIONS = [env.NODE_OPTIONS, '--max-old-space-size=8192'].filter(Boolean).join(' ');
  }

  const r = spawnSync(process.execPath, pkgArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    env,
  });
  if (r.error) {
    console.error(`[mode-package] 启动打包失败: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) process.exit(r.status ?? 1);

  if (!opts.dryRun && !opts.noVerify) {
    const packagedDir = path.join(ROOT, outRoot, 'desktop', plan.target, DESKTOP_VERSION);
    const localEntries = require('node:fs').existsSync(packagedDir)
      ? require('node:fs').readdirSync(packagedDir, { withFileTypes: true })
      : [];
    const hasLocalPackage = localEntries.some((e) => (
      e.isDirectory() && (
        e.name === 'win-unpacked'
        || e.name === 'linux-unpacked'
        || (e.name.startsWith('mac') && require('node:fs').readdirSync(path.join(packagedDir, e.name))
          .some((n) => String(n).endsWith('.app')))
      )
    ));
    if (!hasLocalPackage) {
      console.warn('[mode-package] 产物已由 package.cjs 校验并回收到标准树；跳过二次目录扫描');
      return;
    }
    const verified = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'verify-edition-contents.cjs'),
      `--root=${path.join(ROOT, outRoot, 'desktop')}`,
      `--editions=${plan.target}`,
      `--plugins=${plan.plugins.join(',')}`,
    ], { cwd: ROOT, stdio: 'inherit' });
    if (verified.status !== 0) {
      console.error('[mode-package] 安装包插件内容校验失败');
      process.exit(verified.status ?? 1);
    }
  }
}

main();
