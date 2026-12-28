#!/usr/bin/env node
/**
 * verify-pre-push.cjs — 提交前门禁（pre-push）。
 *
 * 为什么需要：dev0.1-mobile 是直推分支，CI 只在 push 之后才跑。而桌面发行 CI
 * 一轮 6 个 job、十几分钟，等红灯再回头修，代价是「改点功能提交就不能用」。
 * 2026-12-05 一连 4 轮 CI 全红，根因全是提交里带进来的三类问题：
 *   ① 新文件漏提交（引用它的文件已提交 ⇒ CI tsc TS2307）
 *   ② Node-only 模块进了浏览器模块图（CI vite build 报 __vite-browser-external）
 *   ③ 前端视图裁剪被静态 import 破坏（CI verify-plugin-prune 抓泄漏）
 * 这三类在本地 1~2 分钟就能拦住，不必等 CI。
 *
 * 只跑与「本次推送改动」相关的检查：纯文档/脚本提交秒过；动了 ui/core/server 才跑对应构建。
 *
 * 用法：
 *   node scripts/verify-pre-push.cjs            # 按改动范围跑门禁
 *   node scripts/verify-pre-push.cjs --dry-run  # 只打印计划
 *   node scripts/verify-pre-push.cjs --all      # 忽略范围，全跑
 *   node scripts/verify-pre-push.cjs --skip-tests
 * 跳过门禁：YZ_SKIP_PREPUSH=1 git push ...
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** 门禁项：match 命中「本次推送改动路径」才跑。 */
const GATES = [
  {
    id: 'server-build',
    label: '服务端编译（tsc）',
    args: ['--filter', '@yan-zhi/server', 'build'],
    // 漏提交新文件、类型错 —— CI 里表现为 TS2307/TS2305
    match: (p) => p.startsWith('apps/server/') || p.startsWith('packages/core/src/') || p.startsWith('packages/shared/src/'),
  },
  {
    id: 'desktop-build',
    label: '桌面端 vite 构建（浏览器模块图）',
    args: ['--filter', '@yan-zhi/desktop', 'build'],
    // Node-only 模块被前端 import ⇒ CI 里报 "xxx is not exported by __vite-browser-external"
    match: (p) => p.startsWith('packages/ui/') || p.startsWith('packages/core/src/') || p.startsWith('apps/desktop/') || p.startsWith('packages/shared/src/'),
  },
  {
    id: 'desktop-test',
    label: '桌面端单测（node --test）',
    args: ['--filter', '@yan-zhi/desktop', 'test'],
    match: (p) => p.startsWith('packages/ui/') || p.startsWith('apps/desktop/') || p.startsWith('packages/core/src/'),
  },
];

function git(args, cwd = ROOT) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', shell: false });
}

/** 推送基线：优先上游分支，其次 origin/当前分支，最后 HEAD~1。 */
function resolveBase(cwd = ROOT) {
  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd);
  if (upstream.status === 0 && upstream.stdout.trim()) return upstream.stdout.trim();
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const name = branch.status === 0 ? branch.stdout.trim() : '';
  if (name) {
    const remote = git(['rev-parse', '--verify', `origin/${name}`], cwd);
    if (remote.status === 0) return `origin/${name}`;
  }
  return 'HEAD~1';
}

/** 本次将要推送的改动路径（已提交 diff + 未提交改动）。 */
function changedPaths(cwd = ROOT) {
  const out = new Set();
  const base = resolveBase(cwd);
  const diff = git(['diff', '--name-only', `${base}..HEAD`], cwd);
  if (diff.status === 0) {
    for (const line of diff.stdout.split(/\r?\n/)) if (line.trim()) out.add(line.trim());
  }
  const status = git(['status', '--porcelain'], cwd);
  if (status.status === 0) {
    for (const line of status.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const p = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
      if (p) out.add(p.split(' -> ').pop());
    }
  }
  return [...out];
}

/** 按改动路径选出要跑的门禁项。 */
function planChecks(paths, { all = false, skipTests = false } = {}) {
  return GATES.filter((g) => {
    if (skipTests && g.id === 'desktop-test') return false;
    if (all) return true;
    return paths.some((p) => g.match(p));
  });
}

function runGate(gate) {
  console.log(`\n[pre-push] ▶ ${gate.label}`);
  // 桌面端完整模块图会接近 Node 默认 4GB 堆上限；门禁自己兜底到 8GB，
  // 避免每次都要调用方临时补 NODE_OPTIONS 后才在 vite build 阶段 OOM。
  const inheritedNodeOptions = String(process.env.NODE_OPTIONS || '')
    .replace(/--max-old-space-size(?:=|\s+)\d+/g, '')
    .trim();
  const nodeOptions = [inheritedNodeOptions, '--max-old-space-size=8192'].filter(Boolean).join(' ');
  const r = spawnSync('pnpm', gate.args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true, // Windows 下 pnpm 是 .cmd，必须走 shell
    env: { ...process.env, YZ_SKIP_PREPUSH: '1', NODE_OPTIONS: nodeOptions },
  });
  return r.status === 0;
}

function main(argv) {
  if (process.env.YZ_SKIP_PREPUSH === '1') {
    console.log('[pre-push] YZ_SKIP_PREPUSH=1 → 跳过门禁');
    return 0;
  }
  const all = argv.includes('--all');
  const skipTests = argv.includes('--skip-tests');
  const dryRun = argv.includes('--dry-run');

  const paths = changedPaths();
  const gates = planChecks(paths, { all, skipTests });

  console.log(`[pre-push] 改动文件 ${paths.length} 个`);
  if (paths.length && paths.length <= 20) {
    for (const p of paths.slice(0, 20)) console.log(`  · ${p}`);
  }
  if (!gates.length) {
    console.log('[pre-push] 本次改动不涉及 ui/core/server → 无需构建校验，放行');
    return 0;
  }
  console.log(`[pre-push] 将执行 ${gates.length} 项校验：${gates.map((g) => g.id).join(', ')}`);
  if (dryRun) return 0;

  for (const gate of gates) {
    if (!runGate(gate)) {
      console.error(`\n[pre-push] ✗ ${gate.label} 未通过 —— push 已拦下。`);
      console.error('  这类问题在 CI 上要等十几分钟才暴露；先修掉再推。');
      console.error('  若日志里是 safe-delete / SAFE_DELETE_BULK（WorkBuddy 沙箱删除守卫），那是环境限制不是代码问题：');
      console.error('    YZ_SKIP_PREPUSH=1 git push   # 本地手动跑过门禁后再放行');
      return 1;
    }
  }
  console.log('\n[pre-push] ✓ 校验通过');
  return 0;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = { GATES, resolveBase, changedPaths, planChecks };
