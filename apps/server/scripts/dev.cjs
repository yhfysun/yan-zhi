#!/usr/bin/env node
/**
 * 开发模式启动后端（带高级版档位）。
 *
 * 为什么要包一层而不用 `YZ_EDITION=pro tsx watch ...`：
 *   `VAR=x cmd` 是 POSIX 语法，在 Windows 的 cmd/PowerShell 下不生效，
 *   而本项目开发机是 Windows。为此装 cross-env 只为设两个变量不值当，
 *   用 node 写个 10 行的启动器更稳、也不引入依赖。
 *
 * ★ 必须用 Electron 内置的 Node 跑（ELECTRON_RUN_AS_NODE=1），不能用系统 Node：
 *   better-sqlite3 是按 Electron 的 ABI 编译的（postinstall 的 fix-sqlite-binding），
 *   系统 Node 加载会直接 `ERR_DLOPEN_FAILED`（NODE_MODULE_VERSION 130 vs 127）。
 *   找不到 Electron 时回退系统 Node —— 少数环境（如纯后端开发、没装 electron）
 *   需要这个退路；此时 better-sqlite3 需自行按系统 Node 重编。
 *
 * ★ 开发模式恒为 pro（全量）：开发者要能见到所有模式与入口 —— 否则调 dev/ops/sec
 *   相关代码时界面上根本没入口，得先弄一张 pro 码才能开工。
 *   打包版不受影响：那条路径走 apps/desktop/main.cjs（按 app.isPackaged 判定），
 *   本脚本只在 dev 下使用。
 *
 * ★★★ 必须注入 DATA_DIR（2026-10-08 修，血泪教训）：
 *   `db.ts` 的 dataDir 是 `process.env.DATA_DIR || path.join(__dirname, '..')`。
 *   安装版由 main.cjs 注入 DATA_DIR（userData/server-data），而**本脚本此前没注入**
 *   → dev 的库落到 `apps/server/data.db`（**源码目录里**）。后果：
 *     ① dev 与安装版各写一份库，数据互相看不见（用户以为"会话丢了"）；
 *     ② 源码目录里混进一个 80MB 数据库，git status 常年脏、打包可能被扫进去；
 *     ③ 实测该库发生过 B 树损坏（conversation/message 两棵树）→ 会话接口全 500。
 *   → 现行口径由 apps/desktop/instance.cjs 统一解析：dev 与安装版共用
 *     `%APPDATA%/yan-zhi/server-data/data.db`，端口错开为 dev 3002 / 正式 3001。
 *   ★ 为什么目录名要与 instance.cjs 一致而不是自己起一个：实例配置是「端口 / userData /
 *     共享目录」的单一真相源（instance.cjs 注释里写明"各处一律引用，不再各自硬编码"），
 *     再硬编码一份必然漂移。
 *
 * 用法：node scripts/dev.cjs [tsx 额外参数...]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const inst = require('../../desktop/instance.cjs');

const serverDir = path.join(__dirname, '..');
const tsxCli = path.join(serverDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');

/**
 * 解析 dev 实例应使用的 DATA_DIR —— 与 bin/dev.mjs 共用同一判据。
 *
 * ★ 优先级：
 *   1. 显式 DATA_DIR（由 bin/dev.mjs / main.cjs 或用户/CI 下发，最高优先）
 *   2. `%APPDATA%/yan-zhi/server-data`（本脚本被**单独**调用时的兜底，
 *      与 bin/dev.mjs 的目录口径一致 —— 两处不一致会让同一个 dev 实例
 *      因启动方式不同而用两个库）
 * 判据只有一条：库**不许再落在 apps/server/ 根**（源码目录）。
 *
 * ★★★ 2026-12-22：dev 默认使用 `%APPDATA%/yan-zhi-dev/server-data` 独立库，
 *   端口 3002、Electron userData 独立，可与安装版同时运行；
 *   设置 YANZHI_DEV_SHARE_DB=1 时才共享正式库（此时仍受后端实例锁单写保护）。
 */
const DEV_API_PORT = inst.resolveDevApiPort(process.env);
function resolveDevDataDir() {
  const explicit = (process.env.DATA_DIR || '').trim();
  if (explicit) return explicit;
  const home = os.homedir();
  const appData =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return inst.resolveServerDataDir(appData, true);
}

/** 找 Electron 可执行文件（用它作为 Node 运行时，保证原生模块 ABI 一致）。
 *
 *  为什么不能直接 require('electron')：apps/server 不依赖 electron（那是 apps/desktop 的依赖），
 *  在 server 目录下 require 会 MODULE_NOT_FOUND。而 pnpm 把 electron 放在
 *  `<root>/node_modules/.pnpm/electron@<版本>/node_modules/electron/dist/` —— 版本号在路径里，
 *  只能扫目录，所以这里逐个候选探测（含 .pnpm 兜底）。 */
function findElectron() {
  const pnpmRoot = path.join(serverDir, '..', '..', 'node_modules', '.pnpm');
  const direct = [
    path.join(serverDir, '..', 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe'),
    path.join(serverDir, '..', 'desktop', 'node_modules', 'electron', 'dist', 'electron'),
  ];
  const fromPnpm = () => {
    try {
      for (const d of fs.readdirSync(pnpmRoot)) {
        if (!d.startsWith('electron@')) continue;
        for (const rel of ['electron.exe', 'electron']) {
          const p = path.join(pnpmRoot, d, 'node_modules', 'electron', 'dist', rel);
          if (fs.existsSync(p)) return p;
        }
      }
    } catch { /* .pnpm 不存在 */ }
    return null;
  };
  for (const p of direct) {
    try { if (fs.existsSync(p)) return p; } catch { /* 继续 */ }
  }
  return fromPnpm();
}

const electronBin = findElectron();
const isElectron = !!electronBin;
const bin = electronBin || process.execPath;
// ★★★ 默认 **不** 开热重载（2026-10-26 用户决定）：`tsx watch` 会在改任意一个 server
//   源码时重启进程，而重启那一下正在发送的消息恰好落在 create_task 往返中间 ⇒
//   「连接已断开，这条消息未发出」。跑任务时改代码是开发常态 ⇒ 默认静态运行、
//   改完手动重启；需要热重载时显式 `YZ_WATCH=1`。三处启动器（本文件 / bin/dev.mjs /
//   apps/desktop/main.cjs 的 dev 分支）口径必须一致。
const watch = process.env.YZ_WATCH === '1';
const args = watch
  ? [tsxCli, 'watch', 'src/index.ts', ...process.argv.slice(2)]
  : [tsxCli, 'src/index.ts', ...process.argv.slice(2)];
const devDataDir = resolveDevDataDir();
fs.mkdirSync(devDataDir, { recursive: true });

console.log('[dev] 版本档: pro（开发模式全量）');
console.log(`[dev] 后端端口: ${DEV_API_PORT}（正式版固定 ${inst.DEFAULT_API_PORT}）`);
console.log(isElectron ? '[dev] 运行时: Electron 内置 Node（原生模块 ABI 一致）'
  : '[dev] 运行时: 系统 Node（未找到 Electron；better-sqlite3 需为系统 Node 重编，否则会 ERR_DLOPEN_FAILED）');
console.log(`[dev] DATA_DIR: ${devDataDir}`);
console.log(watch
  ? '[dev] 热重载: 开（YZ_WATCH=1 —— 改源码自动重启，会打断正在运行的发送/任务）'
  : '[dev] 热重载: 关（改源码需手动重启；需要热重载请设 YZ_WATCH=1）');

const child = spawn(bin, args, {
  cwd: serverDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    // Electron 作为纯 Node 运行的必需开关
    ...(isElectron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    YZ_EDITION: 'pro',
    YZ_DEFAULT_EDITION: 'pro',
    // ★★★ 热重载标记（2026-10-09）：仅 `tsx watch` 下注入 —— 每改一次源码就重启进程，
    //   不标记的话，下次启动的孤儿任务回收会把上一批 running 任务一律标成
    //   「服务重启，任务被中断」→ 用户体感"任务老跑不起来"（实测 16 次中断里 13 次源于此）。
    //   注入后回收改为标 `resumable` + 提示"计划与进度已保留，可直接继续"（见 llm-task-manager）。
    //   ★ 2026-10-26 起跟随 watch 开关：默认不 watch ⇒ 不注入（手动重启该按"真中断"处理）。
    //   ★ 只在本启动器注入：生产路径（dist / main.cjs）不设 → 行为完全不变。
    ...(watch ? { YZ_HOT_RELOAD: '1' } : {}),
    // ★ 开发便利（2026-10-29）：把已拷入 plugins/installed 的可选插件自动注册并启用。
    //   默认只列 desktop-manager；目录不存在时服务端只打一行「跳过」，无副作用。
    //   安装版不经过本脚本，生产行为不变；要停用设为空字符串。
    YZ_DEV_AUTOLOAD_PLUGINS: process.env.YZ_DEV_AUTOLOAD_PLUGINS ?? 'desktop-manager',
    // ★ 数据目录：不注入的话 db.ts 会退回 apps/server/（源码目录）—— 见文件头注释
    DATA_DIR: devDataDir,
    PORT: String(DEV_API_PORT),
    YANZHI_API_PORT: String(DEV_API_PORT),
    YANZHI_DEV_INSTANCE: '1',
    // 完整后端开发环境：computer-use 允许在后端本机执行；轻量壳远程后端不设此标记。
    YZ_DESKTOP_LOCAL_EXECUTION: '1',
    // ★ 2026-12-12：单机(guest)鉴权模式已停用，dev 一律 multi（多用户登录）。本机库数据挂在
    //   yanZhiPower 账号名下，guest 会"看不到数据"。rbac.getAuthMode 默认也已翻成 multi。
    YZ_AUTH_MODE: process.env.YZ_AUTH_MODE || 'multi',
  },
});
child.on('exit', (code) => process.exit(code ?? 0));
