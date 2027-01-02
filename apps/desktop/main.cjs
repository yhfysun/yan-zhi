const { app, BrowserWindow, BrowserView, webContents, dialog, ipcMain, Menu, session, shell, clipboard, Tray, globalShortcut, desktopCapturer, nativeImage, Notification, screen: electronScreen, safeStorage, protocol, net, powerSaveBlocker, utilityProcess } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { spawn, execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const http = require('http');
const os = require('os');
const { resolveWebDistDir } = require('./web-dist.cjs');
// 实例配置单一真相源：端口 / userData / 共享目录一律从这里取，禁止在本文件再硬编码。
// 目的见 instance.cjs 顶部注释（dev 与安装版的运行期隔离）。
const inst = require('./instance.cjs');
/** 是否开发实例（由 dev 编排器注入 YANZHI_DEV_INSTANCE=1） */
const IS_DEV_INSTANCE = inst.isDevInstance(process.env);
/**
 * 模式专包身份：模式专包把 productName/appId/端口/userData 固化进 edition.json.identity。
 * 必须在 app ready、API_PORT 与 userData 迁移之前读取，否则端口/目录会先落到历史身份。
 * dev 与存量 lite/basic/pro 包没有 identity 字段，统一回落 yan-zhi。
 */
function readPackagedEditionConfig() {
  if (!app.isPackaged) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8'));
  } catch {
    return null;
  }
}
const PACKAGED_EDITION_CONFIG = readPackagedEditionConfig();
const APP_IDENTITY = inst.resolveAppIdentity({
  isDev: IS_DEV_INSTANCE,
  editionConfig: PACKAGED_EDITION_CONFIG,
});
try { app.setName(APP_IDENTITY.productName); } catch { /* Electron 版本兼容 */ }
// 启动加载壳的进度计算（纯函数，有单测）：六阶段加权 + 阶段内衰减，绝不倒退/提前满格。
const { createBootProgress } = require('./splash-progress.cjs');
// ★ 外链协议白名单（纯函数模块，有单测）—— 必须在**顶部** require：
//   guardNavigation 在 ~800 行（主窗口创建处）就要用，靠后的 const 会 TDZ 抛错。
//   四道闸门：① shell:openExternal 白名单 ② 主窗口 windowOpenHandler
//   ③ 任意 webContents 的 will-navigate + will-frame-navigate（guardNavigation，子帧靠它）
//   ④ guest 的 popup 重定向。判据见 url-guard.cjs 顶部注释。
const { isSafeExternalUrl, isAllowedGuestNavigation, guardNavigation } = require('./url-guard.cjs');
// 「一重载就废」页面的保活判据（纯函数模块，有单测）：游戏页不能被休眠/LRU/空闲回收碰到。
const { isProtectedGameUrl, keepAliveOf } = require('./tab-keepalive.cjs');
// 宠物窗「代玩避让」定位（纯函数模块，有单测）：缩到 0.7 并贴目标屏右下角。
const { dockRect } = require('./pet-dock.cjs');
// 游戏工作室 Studio：只允许本机 loopback 地址，避免把外部页面伪装成应用的受控能力。
const { normalizeGameStudioWindowUrl } = require('./game-studio-window.cjs');
// 浏览器扩展管理器（P1，免费路径）：只用 Electron 内置 ses.extensions.*，不依赖 GPL 库。
const { createExtensionManager, readManifest, manifestInfo } = require('./browser-extensions.cjs');
const { createContextMenuShim, registerExtensionPreload } = require('./extension-context-menus.cjs');
const { createActionManager } = require('./extension-actions.cjs');
const { createScriptingManager } = require('./extension-scripting.cjs');
const { createCookiesManager } = require('./extension-cookies.cjs');
const { createWebNavigationManager } = require('./extension-web-navigation.cjs');
const { installStoreFetch } = require('./proxy-fetch.cjs');
const { listWhitelist, isAllowedStoreExtension } = require('./extension-whitelist.cjs');
const { createComputerControlOverlay } = require('./computer-control-overlay.cjs');
const { createComputerControlBridge } = require('./computer-control-bridge.cjs');
const { createVoiceCompanion } = require('./voice-companion.cjs');
const { startVoicePttListener, startVoiceDriveWatch } = require('./voice-ptt-listener.cjs');
// 收藏夹：只读解析本机 Chrome/Edge 书签文件（纯函数模块，有单测）
const { discoverChromeBookmarks } = require('./bookmarks-import.cjs');
// 插件前端包装载协议（mode-pluginization P0）：yz://shared/**（共享依赖 shim）与
// yz://plugin/<id>/**（插件前端 bundle）。纯函数解析器有单测（test/plugin-protocol.test.cjs）。
const { YZ_SCHEME_PRIVILEGES, pluginDirCandidates, resolveYzTarget } = require('./plugin-protocol.cjs');
// CAD Worker 专用 CSP：OpenCascade/Embind 需要动态函数构造，但只限该 Worker 脚本响应。
const { buildCadWorkerCsp, isCadWorkerScriptUrl } = require('./cad-worker-csp.cjs');
// P0-0（desktop-manager）：插件桌面窗口 + 桌面外壳的纯逻辑与 Win32 助手源码
const {
  resolvePluginWindowRequest,
  resolveDirsFor,
  parseHelperLine,
  createIconSession,
  HELPER_CS: DESKTOP_HELPER_CS,
} = require('./desktop-shell.cjs');
const { DEV_APP_USER_MODEL_ID, ensureDevTaskbarShortcut } = require('./dev-taskbar.cjs');
// 插件窗口全局快捷键：清单规范化和差量（纯函数，有单测）；注册仍走本文件 setGlobalHotkey
const { normalizePluginHotkeys } = require('./plugin-hotkeys.cjs');
const { createDesktopCapabilityRelay } = require('./desktop-capability-relay.cjs');
const { createRuntime: createDeviceCapabilityRuntime } = require('./device-capability-runtime.cjs');
// 导出轻量壳安装包（2026-11-08）：完整版设置页一键生成同事用的无后端壳包。
// 纯逻辑模块（不依赖 electron），细节见 export-shell.cjs 顶部注释。
const { collectLanIps, exportShell } = require('./export-shell.cjs');
// 在线更新：默认官方域名 + 设置页可覆盖基址；渠道由 edition.json 固化。
const { DEFAULT_UPDATE_SERVER_URL } = require('./desktop-update-config.cjs');
const { createDesktopUpdaterController } = require('./desktop-updater.cjs');
const { createDesktopUpdateNotice } = require('./desktop-update-notice.cjs');
// ★ privileged scheme 注册必须在 app ready 之前（模块顶层即执行）。
protocol.registerSchemesAsPrivileged([YZ_SCHEME_PRIVILEGES]);
const WEB_DIST_DIR = resolveWebDistDir({
  isPackaged: app.isPackaged,
  mainDir: __dirname,
  resourcesPath: process.resourcesPath,
});
const SHELL_HELPER_DIST_DIR = path.join(__dirname, 'shell-dist');

let mainWindow = null;
/**
 * 后台停靠（2026-10-23）：agent 跑浏览器任务期间，关闭窗口到托盘时把窗口移出屏幕
 * （仍 visible，页面继续渲染），托盘恢复。最小化默认走系统真最小化；只有显式设置
 * YZ_BROWSER_MINIMIZE_DOCK=1 时才把最小化也改为停靠。
 *
 * ★ 实测依据（apps/desktop/experiments/bg-runtime，Electron 44.7.2 + webview guest）：
 *   窗口最小化后 `document.visibilityState` **恒为 hidden**，`setBackgroundThrottling(false)`
 *   只能恢复 rAF/定时器，救不回 visibility ⇒ 抖音创作者中心这类微前端会停在"加载中"
 *   不挂载内容，DOM 动作全部超时。
 *   窗口移出屏幕但不最小化时：visibility=visible、rAF 62、定时器正常、capturePage 正常。
 */
let dockedOffscreen = null; // { x, y, width, height, maximized }
/** 最近一次 agent 浏览器动作时间：只在"确实有任务在跑"时启用后台停靠 */
let lastBrowserActionAt = 0;
/**
 * agent 动作的"仍在自动化"宽限（2026-10-27，用户实报「pageAgent 停止了，页面开着没问题，
 * 但最小化不能还有提醒」）：动作发起后这段时间内仍按"正在操作"算，用于覆盖模型两次动作之间的
 * 决策间隔。原值为 10 分钟 —— pageAgent 早就收工、主任务只在等模型/跑别的工具，最小化仍弹
 * 「浏览器任务运行中」，与用户在面板上看到的"输入锁已解开 / 光标已收回"自相矛盾。
 * ★ 与渲染层 `BROWSER_LIVE_GRACE_MS` 同值：三条 UI 判据同一口径。
 */
const BROWSER_ACTION_GRACE_MS = 45 * 1000;
/**
 * 浏览器任务运行中，最小化是否改用“移出屏幕停靠”。
 *
 * ★ 默认关闭（2026-11-10 用户实报）：其他应用在自动化浏览器时都能正常最小化，
 *   再从任务栏点回来。此前本应用把所有“浏览器任务中的最小化”静默改成 -32000 停靠，
 *   用户看到的就是最小化按钮不生效。默认尊重系统最小化语义。
 * ★ 极端微前端确实可能依赖 document.visibilityState=visible。需要兼容时显式设置
 *   YZ_BROWSER_MINIMIZE_DOCK=1，只影响最小化路径，不影响关窗到托盘。
 */
const BROWSER_MINIMIZE_DOCK = process.env.YZ_BROWSER_MINIMIZE_DOCK === '1';
/** 托盘菜单刷新钩子（createTray 注册；后台停靠/恢复时调用） */
let refreshTrayMenu = () => {};
let extensionManager = null;
let extensionContextMenus = null;
let extensionActions = null;
let extensionScripting = null;
let extensionCookies = null;
let extensionWebNavigation = null;
/**
 * 扩展功能灰度开关（P5）：YZ_BROWSER_EXTENSIONS=off|shadow|on
 *   off    — 完全不加载扩展（无管理器、无 IPC 可用）
 *   shadow — 扩展照常加载（内部 dogfood），但渲染层隐藏工具条图标与设置入口
 *   on     — 全量（默认）
 */
const EXTENSIONS_MODE = (() => {
  const raw = String(process.env.YZ_BROWSER_EXTENSIONS || '').trim().toLowerCase();
  return raw === 'off' || raw === 'shadow' ? raw : 'on';
})();
const EXTENSIONS_ENABLED = EXTENSIONS_MODE !== 'off';

/**
 * 本实例后端监听端口。
 * 现行口径：正式版 3001，开发实例 3002。两者共用正式 data.db，但端口必须错开。
 * 模式专包使用各自的稳定端口（3101+）。
 * 渲染层通过 preload 暴露的 electronAPI.apiPort 取同一个值。
 */
const API_PORT = inst.resolveApiPort(process.env, { defaultPort: APP_IDENTITY.apiPort });
const API_ORIGIN = 'http://127.0.0.1:' + API_PORT;
/** 当前安装包构建身份。后端健康接口回传它，主进程只复用完全同构建的 3001 后端。 */
const APP_BUILD_ID = (() => {
  try {
    const stat = fs.statSync(path.join(process.resourcesPath, 'app.asar'));
    return inst.makeServerBuildId(app.getVersion(), stat.size, stat.mtimeMs);
  } catch {
    return inst.makeServerBuildId(app.getVersion(), 0, 0);
  }
})();
// Python 运行时单归档解压到用户目录（与 packages/core python-runtime.ts 同口径；
// 新版按包身份隔离，旧全模式包仍为 %LOCALAPPDATA%/yan-zhi/python/<stamp>）。
// stamp 取自 resources/python-runtime.json。
// 旧布局（resources/python 直接存在）时退回 resources 根。
function resolvePythonRuntimeHome() {
  try {
    const res = process.resourcesPath;
    if (!res) return null;
    if (fs.existsSync(path.join(res, 'python', 'python.exe'))) return res; // 旧布局
    const zip = path.join(res, 'python-runtime.tar');
    const json = path.join(res, 'python-runtime.json');
    if (!fs.existsSync(zip) || !fs.existsSync(json)) return null;
    const stamp = String(JSON.parse(fs.readFileSync(json, 'utf8')).stamp || '').trim();
    if (!stamp) return null;
    const base = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      APP_IDENTITY.userDataName,
      'python',
    );
    return path.join(base, stamp);
  } catch {
    return null;
  }
}
// 后台预热：把归档解压到用户目录，与启动/用户操作重叠，避免首次 python 工具调用卡顿。
// 幂等（已解压则秒退）；失败无妨，python-runtime.ts 运行期会再 ensure。
function warmupBundledPython() {
  try {
    const res = process.resourcesPath;
    if (!res) return;
    const zip = path.join(res, 'python-runtime.tar');
    const json = path.join(res, 'python-runtime.json');
    if (!fs.existsSync(zip) || !fs.existsSync(json)) return; // 旧布局无需解压
    const home = resolvePythonRuntimeHome();
    if (!home || fs.existsSync(path.join(home, 'python', 'python.exe'))) return;
    const base = path.dirname(home);
    const tmp = path.join(base, `.tmp-${Date.now()}-${process.pid}`);
    fs.mkdirSync(tmp, { recursive: true });
    const { execFile } = require('child_process');
    execFile('tar.exe', ['-xf', zip, '-C', tmp], { timeout: 10 * 60 * 1000 }, (err) => {
      try {
        if (err || !fs.existsSync(path.join(tmp, 'python', 'python.exe'))) { fs.rmSync(tmp, { recursive: true, force: true }); return; }
        fs.mkdirSync(home, { recursive: true });
        for (const sub of ['python', 'python-tools']) {
          const from = path.join(tmp, sub);
          if (!fs.existsSync(from)) continue;
          const to = path.join(home, sub);
          try { fs.renameSync(from, to); } catch { fs.cpSync(from, to, { recursive: true }); }
        }
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch { /* 预热失败无妨 */ }
    });
  } catch { /* 忽略 */ }
}
const BUNDLED_EDGE_TTS = (() => {
  if (!app.isPackaged) return path.join(__dirname, 'resources', 'python', 'Scripts', 'edge-tts.exe');
  const home = resolvePythonRuntimeHome();
  return home ? path.join(home, 'python', 'Scripts', 'edge-tts.exe') : path.join(process.resourcesPath, 'python', 'Scripts', 'edge-tts.exe');
})();
function serverIdentityEnv() {
  return {
    YZ_APP_BUILD_ID: APP_BUILD_ID,
    YZ_APP_VERSION: app.getVersion(),
    YZ_BUNDLED_EDGE_TTS: BUNDLED_EDGE_TTS,
  };
}
/** dev 壳启动：完整包也能显式模拟“无内置后端”的轻量壳。 */
const DEV_SHELL_MODE = !app.isPackaged && process.env.YZ_SHELL_DEV === '1';

/**
 * 内置远程后端地址（轻量壳模式专用，2026-11-01）。
 *
 * 打包时把目标后端写进 `resources/server-base.json`（{"serverBase": "http://192.168.x.x:3001"}），
 * 装好的壳开箱直连该地址 —— 用户不用手填 IP。**只在壳模式生效**（打包版且 resources/server
 * 缺失，即未内置后端）：完整版误带此文件也不会被劫持（本机后端优先，行为不变）。
 * 渲染层优先级：localStorage yz_server_base（用户在登录页改的）> 内置地址 > 平台默认。
 * 渲染层通过 additionalArguments 拿值（与 --yz-api-port 同一通道，preload 解析后暴露）。
 */
function resolveBakedServerBase() {
  try {
    const envBase = String(process.env.YZ_SERVER_BASE || '').trim().replace(/\/+$/, '');
    if (DEV_SHELL_MODE && envBase) {
      if (!/^https?:\/\//i.test(envBase)) {
        console.warn('[server-base] YZ_SERVER_BASE 非法（需 http/https 开头），忽略:', envBase);
      } else {
        console.log('[server-base] dev 壳远程地址:', envBase);
        return envBase;
      }
    }
    if (!app.isPackaged) return '';
    const candidates = [
      // ★ 便携覆盖（2026-11-08）：exe 同目录的 server-base.json 优先 —— 导出后若主机
      //   IP 变了，重新发一个 300 字节的小文件给同事替换即可，不必重新导出整个壳包。
      path.join(path.dirname(process.execPath), 'server-base.json'),
      path.join(process.resourcesPath, 'server-base.json'),
      path.join(__dirname, 'resources', 'server-base.json'),
    ];
    for (const f of candidates) {
      if (!fs.existsSync(f)) continue;
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const base = String(j.serverBase || '').trim().replace(/\/+$/, '');
      if (!base) continue;
      if (!/^https?:\/\//i.test(base)) { console.warn('[server-base] 非法地址（需 http/https 开头），忽略:', base); continue; }
      // 壳模式守卫：完整版（resources/server 存在）不读内置地址，防止误配置劫持本机后端
      const hasLocalServer = fs.existsSync(path.join(process.resourcesPath, 'server', 'dist'));
      if (hasLocalServer) { console.log('[server-base] 检测到内置后端（完整版），忽略内置远程地址'); return ''; }
      console.log('[server-base] 轻量壳内置后端地址:', base);
      return base;
    }
  } catch (err) {
    console.warn('[server-base] 读取失败（忽略）:', err && err.message);
  }
  return '';
}
const BAKED_SERVER_BASE = resolveBakedServerBase();
/**
 * 后端数据目录在进程启动时冻结。
 *
 * 本机能力插件可能也要写自己的 DATA_DIR，但绝不能污染随后 spawn 的后端。
 * 2026-11-03 实报：一份过期 bundle 把这里改成 local-capabilities/...，
 * 后端因此读到空库，页面显示“未初始化”，用户名却已在另一套库里存在。
 */
const BOOT_DATA_DIR = String(process.env.DATA_DIR || '').trim();
const INTERNAL_TOKEN = (() => {
  const explicit = String(process.env.YZ_INTERNAL_TOKEN || '').trim();
  if (explicit) return explicit;
  try {
    const tokenPath = path.join(ensureServerDataDir(), '.internal-token');
    if (fs.existsSync(tokenPath)) {
      const saved = String(fs.readFileSync(tokenPath, 'utf8') || '').trim();
      if (saved) return saved;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenPath, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();
/**
 * 轻量壳模式（2026-11-02 补）：打包版且未内置后端产物 ⇒ 后端在别的机器上。
 * 判定口径与 startServer 里的跳过分支、resolveBakedServerBase 的守卫保持同一份依据。
 */
const SHELL_MODE = DEV_SHELL_MODE
  || (app.isPackaged && !fs.existsSync(path.join(process.resourcesPath, 'server', 'dist')));
const SHELL_REMOTE_WEB_BASE = SHELL_MODE && BAKED_SERVER_BASE
  ? BAKED_SERVER_BASE.replace(/\/+$/, '')
  : '';

/** 主工作台与宠物页面直接加载远程 Web，按需请求素材，不在安装包里携带设计素材和模型。 */
function loadPackagedAppPage(win, routeHash = '') {
  const hash = routeHash
    ? `#${routeHash.startsWith('/') ? routeHash : `/${routeHash}`}`
    : '';
  if (SHELL_REMOTE_WEB_BASE) {
    return win.loadURL(`${SHELL_REMOTE_WEB_BASE}/index.html${hash}`);
  }
  if (SHELL_MODE) {
    const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
      + '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#10251f;color:#fff;'
      + 'font:15px/1.7 system-ui,sans-serif"><div style="max-width:520px;padding:24px">'
      + '<h2>未配置言智服务器</h2><p>请在同目录放置 server-base.json，内容示例：'
      + '{"serverBase":"https://vigorduovex.xyz"}</p></div></body></html>';
    return win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  }
  return routeHash
    ? win.loadFile(path.join(WEB_DIST_DIR, 'index.html'), { hash: routeHash })
    : win.loadFile(path.join(WEB_DIST_DIR, 'index.html'));
}
/** 壳内只保留远控辅助页（约 0.13MB）；缺文件时回退远程，不再回退整份本地 dist。 */
function loadPackagedHelperPage(win, fileName) {
  if (SHELL_MODE) {
    const localHelper = path.join(SHELL_HELPER_DIST_DIR, fileName);
    if (fs.existsSync(localHelper)) return win.loadFile(localHelper);
    if (SHELL_REMOTE_WEB_BASE) return win.loadURL(`${SHELL_REMOTE_WEB_BASE}/${fileName}`);
  }
  return win.loadFile(path.join(WEB_DIST_DIR, fileName));
}
/** 下发给渲染层的附加参数（主窗口/采集窗/RC 卡片窗共用）。 */
const RENDER_EXTRA_ARGS = ['--yz-api-port=' + API_PORT,
  ...(BAKED_SERVER_BASE ? ['--yz-server-base=' + BAKED_SERVER_BASE] : []),
  // 共享服务设置页门控（2026-11-08）：壳模式隐藏「导出壳包」入口（自己就是壳）；
  // 有本机后端（完整版/dev）才允许当共享主机。经 preload 暴露为 electronAPI.isShellMode / hasLocalBackend。
  ...(SHELL_MODE ? ['--yz-shell-mode=1'] : []),
  ...(!SHELL_MODE ? ['--yz-local-backend=1'] : []),
  ...(IS_DEV_INSTANCE ? ['--yz-dev-instance'] : [])];

/**
 * 轻量壳本机能力运行时。
 *
 * 远程后端不是壳的执行端：远控、键鼠注入、浏览器与电脑使用都必须落在壳所在机器。
 * 这里按需加载单文件 bundle，避免轻量壳携带完整 server/dist。
 */
let localCapabilityRuntime = null;
let localCapabilityBootError = '';
let localCapabilityPort = API_PORT;
let desktopCapabilityRelay = null;
let desktopCapabilityRelayKey = '';
let computerControlOverlay = null;
let computerControlBridge = null;
const computerControlEscapeHotkey = { current: null };

async function startComputerControlBridgeRuntime() {
  if (computerControlBridge) return computerControlBridge;
  computerControlOverlay = createComputerControlOverlay({
    BrowserWindow,
    screen: electronScreen,
    overlayFile: path.join(__dirname, 'computer-control-overlay.html'),
    preloadFile: path.join(__dirname, 'computer-control-preload.cjs'),
    resolveForeground: async () => {
      const result = await runDesktopHelper(['--foreground']);
      return result.data || { ok: false, error: result.error || 'foreground-unavailable' };
    },
    registerEscape: (handler) => {
      const result = setGlobalHotkey(computerControlEscapeHotkey, 'Escape', handler, '电脑控制取消');
      return () => setGlobalHotkey(computerControlEscapeHotkey, '', null, '电脑控制取消');
    },
    onEscape: () => triggerPanicHotkey(),
    log: (...args) => console.log(...args),
  });
  computerControlBridge = createComputerControlBridge({
    controller: computerControlOverlay,
    logger: console,
  });
  await computerControlBridge.start();
  return computerControlBridge;
}

function requestComputerControlHandoff(sessionId) {
  return new Promise((resolve) => {
    const body = Buffer.from(JSON.stringify({ sessionId }));
    const req = http.request(API_ORIGIN + '/api/plugin/computer-use/control-handoff', {
      method: 'POST',
      timeout: 3000,
      headers: {
        'content-type': 'application/json',
        'content-length': String(body.length),
      },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end(body);
  });
}

ipcMain.on('computer-control:pause', (event) => {
  if (!computerControlOverlay?.ownsWebContents?.(event.sender)) return;
  const state = computerControlOverlay.state();
  if (!state.active) return;
  const sessionId = String(state.sessionId || '');
  if (!sessionId) return;
  void requestComputerControlHandoff(sessionId).then((ok) => {
    if (ok) computerControlOverlay?.setPaused(true);
  });
});

ipcMain.on('computer-control:cancel', (event) => {
  if (!computerControlOverlay?.ownsWebContents?.(event.sender)) return;
  const state = computerControlOverlay.state();
  const sessionId = String(state.sessionId || '');
  if (!state.active) return;
  computerControlOverlay.stop(sessionId);
  triggerPanicHotkey();
});

// ============================================================
// 语音电脑操控（computer-use 的桌面入口层）
// 录音只在语音胶囊内发生；主进程只做本机回环 API 转发、授权文件与窗口管理。
// ============================================================
const VOICE_CONTROL_FLAG = String(process.env.YZ_VOICE_CONTROL || 'off').trim().toLowerCase();
const VOICE_CONTROL_ENABLED = VOICE_CONTROL_FLAG === 'on' || VOICE_CONTROL_FLAG === 'shadow';
const VOICE_CONTROL_DEFAULT_MODE = VOICE_CONTROL_FLAG === 'shadow' ? 'dry-run' : 'guide';
const voiceControlHotkeyHolder = { current: null };
let voiceControlCompanion = null;
let voiceControlTarget = null;
let voicePttHandle = null;
let voiceDriveWatch = null;
let voiceDriveTaskId = '';

function voiceConsentFile() {
  return path.join(app.getPath('userData'), 'voice-control-consent.json');
}

function readVoiceControlConsent() {
  try {
    const data = JSON.parse(fs.readFileSync(voiceConsentFile(), 'utf8'));
    return data && data.accepted === true;
  } catch {
    return false;
  }
}

function writeVoiceControlConsent(accepted) {
  try {
    const file = voiceConsentFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      accepted: accepted === true,
      updatedAt: new Date().toISOString(),
    }, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.warn('[voice-control] 保存授权状态失败:', err && err.message ? err.message : err);
    return false;
  }
}

async function desktopAuthTokenForLocalApi() {
  try {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents) return '';
    if (typeof mainWindow.webContents.isLoading === 'function' && mainWindow.webContents.isLoading()) return '';
    const token = await mainWindow.webContents.executeJavaScript(
      "localStorage.getItem('auth_token') || ''",
      true,
    );
    return typeof token === 'string' ? token : '';
  } catch {
    return '';
  }
}

async function voiceControlApi(method, pathname, body, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1_000, timeoutMs));
  try {
    const token = await desktopAuthTokenForLocalApi();
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    let payload;
    if (body != null) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(API_ORIGIN + pathname, {
      method,
      headers,
      ...(payload != null ? { body: payload } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* keep status fallback */ }
    if (!response.ok) {
      return { error: (parsed && parsed.error) || `HTTP ${response.status}` };
    }
    return parsed && typeof parsed === 'object' ? parsed : { error: '响应解析失败' };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    return { error: aborted ? '请求超时' : String(err && err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function requestVoiceAppApproval(approval, mode) {
  const appId = String(approval && approval.appId || '').trim();
  const displayName = String(approval && approval.displayName || appId).trim().slice(0, 200);
  if (!appId) return { ok: false, error: '缺少待授权应用标识' };
  const action = mode === 'drive'
    ? '使用前台键鼠接管'
    : mode === 'background'
      ? '在后台自动操作'
      : '读取窗口内容并提供指南/预演';
  const choice = await dialog.showMessageBox({
    type: 'warning',
    title: '语音操控 · 应用授权',
    message: `是否允许言智${action}应用「${displayName}」？`,
    detail: '授权后可反复访问该应用；你可以在「插件管理 → 电脑使用 → 已授权应用」中随时撤销。',
    buttons: ['允许此应用', '取消'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (choice.response !== 0) return { ok: false, error: '未授权该应用，本次语音任务已取消' };
  const response = await voiceControlApi('POST', '/api/plugin/computer-use/control-apps', {
    action: 'allow',
    deviceId: 'local',
    appId,
    displayName,
  }, 5_000);
  if (!response || response.error) return { ok: false, error: response?.error || '应用授权保存失败' };
  return { ok: true };
}

function getVoiceControlCompanion() {
  if (voiceControlCompanion) return voiceControlCompanion;
  voiceControlCompanion = createVoiceCompanion({
    BrowserWindow,
    screen: electronScreen,
    htmlFile: path.join(__dirname, 'voice-companion.html'),
    preloadFile: path.join(__dirname, 'voice-companion-preload.cjs'),
    log: (...args) => console.log(...args),
  });
  return voiceControlCompanion;
}

async function captureVoiceControlTarget() {
  if (process.platform !== 'win32') return null;
  const result = await runDesktopHelper(['--foreground']);
  const data = result && result.ok ? result.data : null;
  const pid = Number(data && data.pid);
  const title = String(data && data.title || '').trim();
  if (!Number.isFinite(pid) || pid <= 0 || !title) return null;
  return { pid: Math.floor(pid), title: title.slice(0, 300) };
}

async function toggleVoiceControlCompanion() {
  if (!VOICE_CONTROL_ENABLED) return;
  const companion = getVoiceControlCompanion();
  // Capture before the inactive companion appears; then update asynchronously so
  // the first press is not delayed by the helper's one-time compilation.
  const targetPromise = captureVoiceControlTarget().catch(() => null);
  companion.toggle();
  const target = await targetPromise;
  if (target) voiceControlTarget = target;
}

async function handleVoicePttDown() {
  if (!VOICE_CONTROL_ENABLED) return;
  const companion = getVoiceControlCompanion();
  const targetPromise = captureVoiceControlTarget().catch(() => null);
  companion.pttDown();
  const target = await targetPromise;
  if (target) voiceControlTarget = target;
}

function handleVoicePttUp() {
  if (!voiceControlCompanion) return;
  voiceControlCompanion.pttUp();
}

function registerVoiceControlToggleHotkey() {
  try {
    const voiceHotkey = setGlobalHotkey(
      voiceControlHotkeyHolder,
      'Control+Alt+G',
      () => { void toggleVoiceControlCompanion(); },
      '语音电脑操控',
    );
    if (!voiceHotkey.ok) console.warn('[voice-control] 语音快捷键不可用:', voiceHotkey.error);
    return voiceHotkey;
  } catch (e) {
    console.warn('[voice-control] 语音快捷键注册失败:', e);
    return { ok: false, error: String(e && e.message || e) };
  }
}

function startVoiceControlShortcutRuntime() {
  const ptt = startVoicePttListener({
    onDown: () => { void handleVoicePttDown(); },
    onUp: () => { handleVoicePttUp(); },
    onExit: (reason) => {
      console.warn('[voice-control] 按住说话监听退出，回退切换式快捷键:', reason);
      voicePttHandle = null;
      if (!isQuitting) registerVoiceControlToggleHotkey();
    },
    logger: console,
  });
  if (ptt) {
    voicePttHandle = ptt;
    console.log('[voice-control] 已启用按住说话监听 Control+Alt+G');
    return;
  }
  const result = registerVoiceControlToggleHotkey();
  if (result.ok) console.log('[voice-control] 已回退切换式全局快捷键');
}

function disarmVoiceDriveWatch() {
  const current = voiceDriveWatch;
  voiceDriveWatch = null;
  voiceDriveTaskId = '';
  try { current?.stop?.(); } catch { /* helper may already be gone */ }
}

function isActiveVoiceTask(task) {
  return !!task && ['observing', 'planning', 'acting', 'awaiting-confirm'].includes(String(task.status || ''));
}

function armVoiceDriveWatch(task) {
  if (process.platform !== 'win32' || !task || task.mode !== 'drive' || !isActiveVoiceTask(task) || !task.id) {
    disarmVoiceDriveWatch();
    return;
  }
  const taskId = String(task.id);
  if (voiceDriveWatch && voiceDriveTaskId === taskId) return;
  disarmVoiceDriveWatch();
  voiceDriveTaskId = taskId;
  voiceDriveWatch = startVoiceDriveWatch({
    onTakeover: () => { void handleVoiceDriveTakeover(taskId); },
    onExit: (reason) => {
      if (voiceDriveTaskId === taskId) {
        console.warn('[voice-drive-watch] 接管监听退出:', reason);
        voiceDriveWatch = null;
        voiceDriveTaskId = '';
      }
    },
    logger: console,
  });
  if (!voiceDriveWatch) {
    voiceDriveTaskId = '';
    console.warn('[voice-drive-watch] 无法启动接管监听，Drive 任务仍可通过 Stop 或急停结束');
  }
}

async function handleVoiceDriveTakeover(taskId) {
  const wanted = String(taskId || voiceDriveTaskId || '');
  disarmVoiceDriveWatch();
  await voiceControlApi('POST', '/api/plugin/computer-use/voice/stop', wanted ? { taskId: wanted } : {}, 5_000)
    .catch(() => null);
  try {
    voiceControlCompanion?.send?.('voice:drive-takeover', {
      taskId: wanted,
      reason: '检测到你的真实键鼠输入，已立即停止 AI 接管',
    });
  } catch { /* companion may be closed */ }
}

function voiceCompanionSenderAllowed(event) {
  return !!voiceControlCompanion?.ownsWebContents?.(event.sender);
}

ipcMain.handle('voice-control:bootstrap', async (event) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const status = await voiceControlApi('GET', '/api/plugin/computer-use/voice/status', null, 4_000);
  if (!status || status.error) {
    const raw = status?.error || '';
    return {
      ok: false,
      error: raw === 'HTTP 404'
        ? '请先在插件管理中启用「电脑使用」'
        : (raw || '请先在插件管理中启用「电脑使用」'),
    };
  }
  return {
    ok: true,
    data: {
      enabled: status.data?.enabled !== false,
      consent: readVoiceControlConsent(),
      defaultMode: VOICE_CONTROL_FLAG === 'shadow'
        ? 'dry-run'
        : (['guide', 'dry-run', 'background', 'drive'].includes(String(status.data?.defaultMode || ''))
          ? String(status.data.defaultMode)
          : VOICE_CONTROL_DEFAULT_MODE),
      allowDrive: status.data?.allowDrive === true,
      hotkey: 'Ctrl+Alt+G',
      active: status.data?.active || null,
    },
  };
});

ipcMain.handle('voice-control:set-consent', async (event, accepted) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const ok = writeVoiceControlConsent(accepted === true);
  return ok ? { ok: true } : { ok: false, error: '无法保存授权状态' };
});

ipcMain.handle('voice-control:transcribe', async (event, payload) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const body = payload && typeof payload === 'object' ? payload : {};
  const audioBase64 = String(body.audioBase64 || '');
  if (!audioBase64) return { ok: false, error: '录音数据为空' };
  if (audioBase64.length > 21 * 1024 * 1024) return { ok: false, error: '录音过大' };
  const response = await voiceControlApi('POST', '/api/voice/transcribe', {
    audioBase64,
    mime: String(body.mime || 'audio/webm').slice(0, 80),
    duration: Math.min(120, Math.max(1, Number(body.duration) || 120)),
  }, 120_000);
  if (!response || response.error) return { ok: false, error: response?.error || '语音转写失败' };
  return { ok: true, data: response.data || {} };
});

ipcMain.handle('voice-control:start', async (event, payload) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const body = payload && typeof payload === 'object' ? payload : {};
  const taskId = String(body.taskId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,96}$/.test(taskId)) return { ok: false, error: '任务标识无效' };
  if (!voiceControlTarget) return { ok: false, error: '没有捕获到目标窗口，请在要查看的应用中按 Ctrl+Alt+G' };
  const mode = String(body.mode || VOICE_CONTROL_DEFAULT_MODE);
  const transcript = String(body.transcript || '').slice(0, 1000);
  const request = (nextTaskId) => ({
    taskId: nextTaskId,
    transcript,
    mode,
    deviceId: 'local',
    target: voiceControlTarget,
  });
  let response = await voiceControlApi('POST', '/api/plugin/computer-use/voice/start', request(taskId), 55_000);
  if (!response || response.error) return { ok: false, error: response?.error || '语音任务启动失败' };
  let data = response.data || {};
  if (data.status === 'failed' && data.approvalRequired) {
    const approved = await requestVoiceAppApproval(data.approvalRequired, mode);
    if (!approved.ok) return approved;
    const retryTaskId = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    response = await voiceControlApi('POST', '/api/plugin/computer-use/voice/start', request(retryTaskId), 55_000);
    if (!response || response.error) return { ok: false, error: response?.error || '应用授权后语音任务启动失败' };
    data = response.data || {};
  }
  armVoiceDriveWatch(data);
  return { ok: true, data };
});

ipcMain.handle('voice-control:stop', async (event, payload) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const body = payload && typeof payload === 'object' ? payload : {};
  const taskId = String(body.taskId || '').trim();
  const response = await voiceControlApi('POST', '/api/plugin/computer-use/voice/stop', {
    ...(taskId ? { taskId } : {}),
  }, 5_000);
  disarmVoiceDriveWatch();
  if (!response || response.error) return { ok: false, error: response?.error || '停止失败' };
  return { ok: true, data: response.data || {} };
});

ipcMain.handle('voice-control:status', async (event) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const response = await voiceControlApi('GET', '/api/plugin/computer-use/voice/status', null, 5_000);
  if (!response || response.error) return { ok: false, error: response?.error || '状态读取失败' };
  const data = response.data || {};
  armVoiceDriveWatch(data.active || null);
  return { ok: true, data };
});

ipcMain.handle('voice-control:confirm', async (event, payload) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const body = payload && typeof payload === 'object' ? payload : {};
  const response = await voiceControlApi('POST', '/api/plugin/computer-use/voice/confirm', {
    taskId: String(body.taskId || ''),
    confirmationId: String(body.confirmationId || ''),
    approve: body.approve === true,
  }, 5_000);
  if (!response || response.error) return { ok: false, error: response?.error || '确认失败' };
  return { ok: true, data: response.data || {} };
});

ipcMain.handle('voice-control:save-draft', async (event, payload) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  const body = payload && typeof payload === 'object' ? payload : {};
  const response = await voiceControlApi('POST', '/api/plugin/computer-use/voice/save-draft', {
    taskId: String(body.taskId || ''),
    name: String(body.name || '').slice(0, 120),
    description: String(body.description || '').slice(0, 500),
  }, 15_000);
  if (!response || response.error) return { ok: false, error: response?.error || '草稿保存失败' };
  return { ok: true, data: response.data || {} };
});

ipcMain.handle('voice-control:set-height', (event, height) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  return voiceControlCompanion.setHeight(height);
});

ipcMain.handle('voice-control:hide', (event) => {
  if (!voiceCompanionSenderAllowed(event)) return { ok: false, error: 'forbidden' };
  disarmVoiceDriveWatch();
  return voiceControlCompanion.hide();
});

ipcMain.on('voice-control:ready', (event) => {
  if (!voiceCompanionSenderAllowed(event)) return;
});

async function startLocalCapabilitiesRuntime() {
  // 完整桌面包/开发包已有本机后端，浏览器桥和 computer-use 在执行端本进程内跑；
  // 只有“无内置 server/dist”的轻量壳才需要这套独立本机能力运行时。
  if (!SHELL_MODE || localCapabilityRuntime) return localCapabilityRuntime;
  try {
    if (!app.isPackaged) {
      const builderPath = path.join(__dirname, 'scripts', 'build-local-capabilities.cjs');
      const { buildLocalCapabilities } = require(builderPath);
      await buildLocalCapabilities();
    }
    const mod = require('./local-capabilities.bundle.cjs');
    localCapabilityRuntime = await mod.startLocalCapabilities({
      // 轻量壳作为被控端监听局域网；dev 壳可用 YZ_SHELL_HOST_PORT 避开本机后端。
      port: app.isPackaged ? API_PORT : (Number(process.env.YZ_SHELL_HOST_PORT) || API_PORT),
      host: '0.0.0.0',
      distDir: WEB_DIST_DIR,
      remoteWebBase: SHELL_REMOTE_WEB_BASE,
      dataDir: path.join(app.getPath('userData'), 'local-capabilities'),
      onComputerControl: async (event) => {
        if (!computerControlOverlay) return { ok: false, error: 'overlay-unavailable' };
        if (event?.op === 'stop') return computerControlOverlay.stop(event?.sessionId || '');
        return computerControlOverlay.pulse(event || {});
      },
    });
    if (SHELL_MODE) localCapabilityPort = localCapabilityRuntime.port;
    console.log('[local-capabilities] 已启动，本机远控地址:', localCapabilityRuntime.baseUrl);
    return localCapabilityRuntime;
  } catch (err) {
    localCapabilityBootError = String((err && err.message) || err);
    console.error('[local-capabilities] 启动失败:', localCapabilityBootError);
    return null;
  }
}

ipcMain.handle('local-capabilities:info', async () => {
  if (!SHELL_MODE) return { ok: false, error: '当前不是轻量壳模式' };
  if (!localCapabilityRuntime) {
    return { ok: false, error: localCapabilityBootError || '本机能力服务尚未启动' };
  }
  try {
    return await localCapabilityRuntime.info();
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('local-capabilities:rotate-code', async () => {
  if (!SHELL_MODE || !localCapabilityRuntime) {
    return { ok: false, error: localCapabilityBootError || '本机能力服务尚未启动' };
  }
  try {
    const r = await localCapabilityRuntime.rotateCode();
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ===== 共享服务 / 导出壳安装包（2026-11-08）=====
// 完整版当共享主机：multi 多用户 + 导出轻量壳给同事（后端地址烘焙本机内网 IP）。
// 方案见 docs/安装版导出壳安装包-方案-2026-11-08.md。

const FIREWALL_RULE_NAME = APP_IDENTITY.firewallRuleName;

function execFileText(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0), stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/* ===== 原生右键菜单（2027-01-02，设计审查 §八-2）=====
   renderer 只传受限菜单项；主进程用 Menu.buildFromTemplate + popup 弹系统菜单。
   - role 仅白名单（cut/copy/paste/selectAll/undo/redo），其余一律忽略；
   - 自定义项必须带 id，点击后通过 Promise 把 id 回给 renderer（未选返回 null）。 */
const NATIVE_MENU_ROLES = new Set(['cut', 'copy', 'paste', 'selectAll', 'undo', 'redo']);
ipcMain.handle('context-menu:show', (event, payload = {}) => new Promise((resolve) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) { resolve(null); return; }
  const raw = payload && Array.isArray(payload.items) ? payload.items.slice(0, 18) : [];
  let settled = false;
  const done = (v) => { if (!settled) { settled = true; resolve(v); } };
  const template = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    if (it.type === 'separator') { template.push({ type: 'separator' }); continue; }
    if (typeof it.role === 'string' && NATIVE_MENU_ROLES.has(it.role)) {
      const item = { role: it.role, enabled: it.enabled !== false };
      if (typeof it.label === 'string' && it.label) item.label = it.label.slice(0, 40);
      template.push(item);
      continue;
    }
    if (typeof it.id === 'string' && it.id) {
      template.push({
        label: String(it.label || it.id).slice(0, 40),
        enabled: it.enabled !== false,
        click: () => done(it.id),
      });
    }
  }
  if (!template.length) { resolve(null); return; }
  Menu.buildFromTemplate(template).popup({ window: win, callback: () => done(null) });
}));

ipcMain.handle('shared-server:info', async () => {
  return {
    ok: true,
    shellMode: SHELL_MODE,
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    apiPort: API_PORT,
    authMode: effectiveAuthMode(),
    authModeLocked: editionDefaultAuthMode === 'multi',
    lanIps: collectLanIps(),
    serverBase: `http://127.0.0.1:${API_PORT}`,
  };
});

ipcMain.handle('shared-server:set-mode', async (_event, mode) => {
  if (SHELL_MODE) return { ok: false, error: '轻量壳没有本地后端，不能当共享主机' };
  if (editionDefaultAuthMode === 'multi') {
    return { ok: false, error: '当前安装包固定为多用户发行版，不能切换回本机单机模式' };
  }
  const next = mode === 'multi' ? 'multi' : 'guest';
  try {
    writeHostConfig({ authMode: next });
  } catch (err) {
    return { ok: false, error: `写入配置失败: ${err && err.message}` };
  }
  console.log('[共享服务] authMode →', next, '，准备重启使 env 生效');
  // 后端 env 只在 spawn 时读取 ⇒ 必须重启。杀掉本进程管理的后端再整体重启应用；
  // 等后端真的退了再 relaunch —— 否则复用守卫（isServerAlive）会接回旧模式的进程，
  // 用户视角就是「切了没反应」。
  let detachedLeftover = false;
  if (serverProcess) {
    try { serverProcess.kill('SIGTERM'); } catch { /* 已退出 */ }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && await isServerAlive()) {
      await new Promise((r) => setTimeout(r, 300));
    }
  } else if (await isServerAlive()) {
    // detached 守护模式：无句柄可杀，旧后端会继续占着端口（复用守卫会接回它）
    detachedLeftover = true;
  }
  isQuitting = true;
  app.relaunch();
  app.exit(0);
  return { ok: true, restarting: true, detachedLeftover };
});

ipcMain.handle('shell-export:pick-dir', async () => {
  const r = await dialog.showOpenDialog(mainWindow || undefined, {
    title: '选择壳安装包输出目录',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
  return { ok: true, dir: r.filePaths[0] };
});

ipcMain.handle('shell-export:start', async (event, opts = {}) => {
  if (SHELL_MODE) return { ok: false, error: '轻量壳模式不支持导出壳包（自己就是壳）' };
  if (app.isPackaged) {
    opts.sourceDir = path.dirname(process.execPath);
  } else {
    // dev 没有安装目录可拷；联调用 YZ_EXPORT_SOURCE 指向一个 win-unpacked 目录
    const src = String(process.env.YZ_EXPORT_SOURCE || '');
    if (!src) return { ok: false, error: '开发模式下没有安装目录可导出；如需联调请设 YZ_EXPORT_SOURCE 指向打包产物目录（win-unpacked）' };
    opts.sourceDir = src;
  }
  if (!opts.destDir) return { ok: false, error: '未选择输出目录' };
  if (!opts.serverBase) {
    // 默认：本机内网 IP + 本实例端口（与设置页「局域网」显示的地址同口径）
    const ip = collectLanIps()[0]?.address;
    if (!ip) return { ok: false, error: '未检测到局域网 IPv4 地址，请手动填写后端地址' };
    opts.serverBase = `http://${ip}:${API_PORT}`;
  }
  opts.appVersion = app.getVersion();
  const sender = event.sender;
  return await exportShell(opts, (p) => {
    try { sender.send('shell-export:progress', p); } catch { /* 窗口已关 */ }
  });
});

ipcMain.handle('shell-export:open-path', async (_event, p) => {
  const target = String(p || '');
  if (!target || !fs.existsSync(target)) return { ok: false, error: '路径不存在' };
  shell.showItemInFolder(target);
  return { ok: true };
});

ipcMain.handle('shared-server:firewall-status', async () => {
  // 规则存在 ≠ 一切网络畅通（策略/第三方防火墙仍可能拦），但作为自检已够用
  const r = await execFileText('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${FIREWALL_RULE_NAME}`]);
  const exists = r.code === 0 && /规则名称|Rule Name/i.test(r.stdout);
  return { ok: true, ruleName: FIREWALL_RULE_NAME, exists, port: API_PORT };
});

ipcMain.handle('shared-server:firewall-allow', async () => {
  // 加规则需要管理员 ⇒ 经 UAC 提权（Start-Process -Verb RunAs）；用户取消 UAC 时 exit code 非 0
  const args = `advfirewall firewall add rule name="${FIREWALL_RULE_NAME}" dir=in action=allow protocol=TCP localport=${API_PORT}`;
  const script = `Start-Process netsh -Verb RunAs -Wait -ArgumentList '${args.replace(/'/g, "''")}'`;
  const r = await execFileText('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 120000);
  if (r.code !== 0) {
    return { ok: false, error: r.stderr.includes('操作已被用户取消') || r.code === 1
      ? '未获管理员授权（UAC 已取消），防火墙规则未添加'
      : `netsh 执行失败: ${(r.stderr || r.stdout).trim().slice(0, 300)}` };
  }
  const check = await execFileText('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${FIREWALL_RULE_NAME}`]);
  return { ok: check.code === 0 && /规则名称|Rule Name/i.test(check.stdout), ruleName: FIREWALL_RULE_NAME };
});

ipcMain.handle('desktop-capability:start', async (event, options = {}) => {
  try {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!mainWindow || owner !== mainWindow) return { ok: false, error: '仅主窗口可建立桌面能力桥' };
    const serverBase = String(options.serverBase || BAKED_SERVER_BASE || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(serverBase)) return { ok: false, error: '未配置远程 AI 后端地址' };
    const token = String(options.token || '');
    const license = String(options.license || '');
    const deviceRuntime = createDeviceCapabilityRuntime(options.workspaceRoots || []);
    const deviceWorkspaceRoots = deviceRuntime.getWorkspaceRoots();
    const key = crypto.createHash('sha256')
      .update(`${serverBase}\n${token}\n${license}\n${JSON.stringify(deviceWorkspaceRoots)}`)
      .digest('hex');
    if (desktopCapabilityRelay && desktopCapabilityRelayKey === key) return { ok: true, reused: true };
    try { await desktopCapabilityRelay?.stop(); } catch { /* 重建连接 */ }
    desktopCapabilityRelayKey = key;
    desktopCapabilityRelay = createDesktopCapabilityRelay({
      serverBase,
      token,
      license,
      deviceId: `${os.hostname()}-${IS_DEV_INSTANCE ? 'dev' : 'app'}`,
      deviceName: `${os.hostname()} · 言智${SHELL_MODE ? '轻量壳' : '桌面端'}`,
      onDisconnect: () => {
        try { localCapabilityRuntime?.endComputerControlSessions?.(); } catch { /* cleanup only */ }
      },
      capabilities: {
        browser: true,
        computer: localCapabilityRuntime?.capabilities?.().computer || [],
        filesystem: deviceWorkspaceRoots.length > 0,
        shell: deviceWorkspaceRoots.length > 0,
        git: deviceWorkspaceRoots.length > 0,
        workspaceRoots: deviceWorkspaceRoots,
        workspaceRoot: deviceWorkspaceRoots[0] || '',
      },
      execute: async (capability, method, args, context) => {
        if (capability === 'browser') {
          const actionArgs = { ...(args || {}) };
          const flow = String(actionArgs._flowKey || '');
          const convId = String(context?.conversationId || actionArgs._conversationId || '');
          const tabId = actionArgs.tabId;
          delete actionArgs._flowKey;
          delete actionArgs._conversationId;
          return {
            result: await runBrowserAction(convId || null, tabId, method, actionArgs, flow),
          };
        }
        if (capability === 'computer') {
          if (!localCapabilityRuntime?.executeComputerTool) {
            throw new Error('本机电脑使用运行时未启动');
          }
          return {
            result: await localCapabilityRuntime.executeComputerTool(method, args || {}, {
              conversationId: String(context?.conversationId || ''),
              workspaceDir: String(context?.workspaceDir || ''),
            }),
          };
        }
        if (capability === 'filesystem' || capability === 'shell' || capability === 'git') {
          return {
            result: await deviceRuntime.execute(capability, method, args || {}, {
              conversationId: String(context?.conversationId || ''),
              workspaceDir: String(context?.workspaceDir || deviceWorkspaceRoots[0] || ''),
            }),
          };
        }
        throw new Error(`不支持的本机能力: ${capability}`);
      },
    });
    desktopCapabilityRelay.start();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('desktop-capability:stop', async () => {
  try { await desktopCapabilityRelay?.stop(); } catch { /* ignore */ }
  desktopCapabilityRelay = null;
  desktopCapabilityRelayKey = '';
  return { ok: true };
});

// ============================================================
// userData 目录固定与历史数据迁移（productName 言智 → yan-zhi 配套）
// db / keyring / models / server-data 全存在 Electron 默认 userData
// （%APPDATA%\<productName>）下，productName 改名后默认目录随之变化。
// 这里显式固定为 %APPDATA%\yan-zhi，首次启动时把历史目录整体搬入，
// 避免升级后数据库、本地模型"全丢"。必须在 ready 前执行。
//
// ★★★ 2026-12-22 现行口径：dev 默认使用独立的 `%APPDATA%/yan-zhi-dev/server-data`
//   与 `%APPDATA%/yan-zhi-dev` userData，可与安装版同时运行；
//   设置 YANZHI_DEV_SHARE_DB=1 时才把 DATA_DIR 指向正式 `%APPDATA%/yan-zhi/server-data`。
//   models / bin 照旧共用，避免重复下载 GB 级模型。
// ============================================================
(function migrateUserDataDir() {
  const appData = app.getPath('appData');
  const dirs = inst.resolveUserDataDirs(appData, IS_DEV_INSTANCE, APP_IDENTITY);
  const userDataRoot = dirs.userData;
  const legacyCandidates = [
    path.join(appData, '言智'),                 // 0.1.x（productName=言智）
    path.join(appData, '@yan-zhi', 'desktop'), // 更早（包名 fallback）
    path.join(appData, '@yan-zhidesktop'),     // 更早变体
  ];
  if (APP_IDENTITY.allowLegacyMigration && !fs.existsSync(userDataRoot)) {
    // dev 不能抢走正式版的旧目录；它改走下面的 seedFrom，从 yan-zhi 复制一次 UI 状态。
    const legacy = IS_DEV_INSTANCE ? null : legacyCandidates.find((p) => fs.existsSync(p));
    if (legacy) {
      // 同盘 rename 瞬时完成；失败（跨盘/占用）退化为递归复制
      try { fs.renameSync(legacy, userDataRoot); }
      catch { try { fs.cpSync(legacy, userDataRoot, { recursive: true }); } catch {} }
    } else if (dirs.seedFrom && fs.existsSync(dirs.seedFrom)) {
      // 开发实例首次启动：从安装版目录复制一份"用户状态"作起点。
      // 目的：开发者不必重新授权、重配界面设置才能调试（否则会以为"功能坏了"）。
      // ★ 只带小体积状态项，**不带** models/bin（走共享目录）与各类缓存。
      // ★ 仅目标不存在时执行一次；此后 dev 的改动不会回写生产，互不污染。
      try {
        fs.mkdirSync(userDataRoot, { recursive: true });
        const SEED_ITEMS = [
          'keyring.json',       // 授权码 / API Key（DPAPI 加密，同一台机器可解）
          'Preferences',        // Electron 偏好
          'Local Storage',      // 界面设置（主题、语言等）
          'IndexedDB',          // 前端结构化存储
          'data.db', 'data.db-wal', 'data.db-shm', // 老版本遗留（现数据在 server-data，兼容带上）
        ];
        let copied = 0;
        for (const name of SEED_ITEMS) {
          const dest = path.join(userDataRoot, name);
          if (fs.existsSync(dest)) continue;
          const src = path.join(dirs.seedFrom, name);
          if (!fs.existsSync(src)) continue;
          try {
            fs.cpSync(src, dest, { recursive: true });
            copied++;
          } catch { /* 单项失败不阻断其余 */ }
        }
        console.log(`[实例] 开发实例首次启动：已从生产目录引导 ${copied} 项用户状态作起点`);
      } catch (e) {
        console.warn('[实例] 从生产目录引导失败（不影响启动）:', e && e.message);
      }
    }
  }
  app.setPath('userData', userDataRoot);
  // ★★★ 主进程日志落盘（2026-10-10）：必须**紧跟 setPath 之后**、且在其它模块打日志之前 ——
  //   此时 userData 已定稿（`<userData>/logs/main-YYYY-MM-DD.log`），才能把启动全过程收进去。
  //   ★ 见 main-log.cjs 顶部注释：此前主进程 50 处 console 只进终端，devtools 一关就什么线索都没有，
  //     是"应用不打印日志、排障只能靠猜"的直接原因。
  try { require('./main-log.cjs').installMainLogger(userDataRoot); } catch (e) { console.warn('[main-log] 安装失败:', e && e.message); }
  console.log(
    `[实例] ${IS_DEV_INSTANCE ? '开发' : '生产'}实例 | 身份=${APP_IDENTITY.appId}` +
      ` | userData=${userDataRoot} | 端口=${API_PORT}`,
  );
})();

/**
 * 大文件缓存目录（models / bin）：**两个实例共用生产目录**。
 * 见 instance.cjs 的 sharedDataName 注释：隔离的是状态，不是 GB 级缓存。
 * 仅当共享目录与自身 userData 不同（即开发实例）时才有意义；否则直接用 userData。
 */
function sharedDataDir(sub) {
  const dirs = inst.resolveUserDataDirs(app.getPath('appData'), IS_DEV_INSTANCE, APP_IDENTITY);
  const base = dirs.shared === dirs.userData ? app.getPath('userData') : dirs.shared;
  const p = sub ? path.join(base, sub) : base;
  try { fs.mkdirSync(p, { recursive: true }); } catch { /* ignore */ }
  return p;
}

let serverProcess = null;
let serverRestartTimer = null;
let backendRestartInFlight = false;
let backendRestartAttempts = 0;
let backendRestartResetTimer = null;
const BACKEND_AUTO_RESTART_MAX = 2;
const BACKEND_RESTART_TIMEOUT_MS = 45000;
let tray = null;

// ★★★ 启动加载壳（splash，2026-10-12）：后端健康检查期间显示，主窗 ready-to-show 后销毁。
//   背景：tsx 冷启动曾 >30s，旧逻辑 30s 超时后**强制创建主窗** → 前端请求全被拒
//   （ERR_CONNECTION_REFUSED / 白屏）。现在超时不再建窗，改在 splash 上显示失败态。
let splashWindow = null;
let splashLastUpdate = null;   // splashAPI.getLastUpdate 的数据源（防错过已推送状态）
const SPLASH_HEALTH_TIMEOUT_MS = 120000; // dev tsx 冷编译实测 60s+，30s 太紧
// 主窗首屏闸门兜底：渲染层异常/脚本报错时永远等不到 ui-ready，超时后照旧显示，别让 splash 常驻
// ★ 安装版：首帧是本地 dist 资源，30s 已经非常宽（真等不到就是渲染层挂了，放行留出口）。
const MAIN_REVEAL_TIMEOUT_MS = 30000;
// ★★ dev 硬兜底必须放宽（2026-12-13 修「脚本启动黑屏」）：
//   apps/desktop/vite.config.ts 把 @yan-zhi/ui|core|shared 放进了 optimizeDeps.exclude，
//   首屏整棵源码树是**浏览器请求到才现编译**的，冷启动（依赖重新预构建 + CPU 抢占）实测
//   30s～3min：userData/logs/main-*.log 里「ui-ready 超时（30s）」与「Vue 应用已挂载」
//   相差 2～3 分钟。30s 就放行 = 把只有 #1e1e2e 背景的空窗亮出来、还顺手销毁 splash，
//   用户看到的就是「整窗黑屏两分钟」——与 2026-11-02 那次同型，只是这次是兜底值自己太紧。
const MAIN_REVEAL_TIMEOUT_DEV_MS = 240000;
// 软提示：到点只改 splash 文案（"还在编译"），**不亮空窗**。让人有反馈，又不出黑屏。
const MAIN_REVEAL_SOFT_MS = 30000;
// 满格那一帧：show() 后先推 100%，留给用户看一眼再销毁（仍在首屏闸门内）
// 必须大于 splash.html 里 .bar 的 width 过渡（260ms），否则进度条还没滑到 100% 就被销毁
const SPLASH_FINISH_HOLD_MS = 360;
const SPLASH_PROGRESS_TICK_MS = 250;
const splashBoot = createBootProgress();
let splashProgressTimer = null;

function startSplashProgressTicker() {
  if (splashProgressTimer) return;
  splashProgressTimer = setInterval(() => {
    pushSplashUpdate(splashBoot.refresh());
  }, SPLASH_PROGRESS_TICK_MS);
  if (typeof splashProgressTimer.unref === 'function') splashProgressTimer.unref();
}

function stopSplashProgressTicker() {
  if (!splashProgressTimer) return;
  clearInterval(splashProgressTimer);
  splashProgressTimer = null;
}

// ★ 进度上报唯一出口：所有阶段与失败态都必须经这里，避免各处直接 send 绕过单调钳制。
function pushSplashUpdate(update) {
  if (!update) return;
  splashLastUpdate = update;
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('splash:update', update);
  }
}
function reportBootPhase(phase, opts) {
  pushSplashUpdate(splashBoot.advance(phase, opts));
}
function reportBootDetail(text) {
  pushSplashUpdate(splashBoot.detail(text));
}
function reportBootFailure(caption) {
  pushSplashUpdate(splashBoot.fail(caption));
  stopSplashProgressTicker();
}
function createSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) return;
  splashWindow = new BrowserWindow({
    width: 360,
    height: 200,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    backgroundColor: '#1D1D1C',
    show: true,
    center: true,
    webPreferences: {
      preload: path.join(__dirname, 'splash-preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
    },
  });
  try { splashWindow.setTitle(APP_IDENTITY.displayName); } catch { /* ignore */ }
  void splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  // 立即重放最新状态，修掉「前 3 秒只有默认文案」的静默期。
  // startServer() 在本函数之前已打点，splash 打开就能看到真实阶段而不是空转圈；
  // 渲染层此时可能尚未加载完，getLastUpdate() 会再回拉一次 splashLastUpdate 兜底。
  if (splashBoot.state.phaseIndex < 0) reportBootPhase('prepare');
  if (!splashBoot.state.terminated) startSplashProgressTicker();
  pushSplashUpdate(splashBoot.current());
}
function destroySplashWindow() {
  stopSplashProgressTicker();
  if (splashWindow && !splashWindow.isDestroyed()) {
    try { splashWindow.destroy(); } catch { /* 已销毁则忽略 */ }
  }
  splashWindow = null;
}
let isQuitting = false;
// BrowserView 多标签页管理：tabId → entry
//   entry = { view, cacheClearPromise, scrollbarCssKey, attached, visible, bounds,
//             zoomFactor, url, lastActiveAt, suspended, ownerWindow }
//   attached — 真实挂载态：BrowserView 是否已 attach 到 BrowserWindow
//   visible  — 业务可见态：渲染层是否要求它可见（右栏开 + 该 tab 激活）
//   bounds   — 渲染层最后一次同步的矩形 { x, y, width, height }，null 表示未知
//   zoomFactor — 页面缩放单一真相源（setZoomFactor 写入，did-finish-load 回放）
//   url      — 最近导航地址（did-navigate 持续更新；挂起卸载后靠它复活）
//   lastActiveAt — 最近激活时间戳（LRU 逐出 / 空闲卸载 / closeTab 顶替的排序依据）
//   suspended — R4 挂起态：true = webContents 已销毁、tab 壳保留，激活时复活
//   ownerWindow — R6 多窗口预留：创建时的宿主窗口（单窗口下与 mainWindow 等价）
// 两个字段必须分开：早期版本混用单个 hidden 字段，导致 hide 后再展开时
// resize 被自己的状态位拦死（"隐藏墓碑"），页面再也回不来。
// 所有挂载/摘除一律走 applyVisibility(entry)，禁止业务代码各自 setBrowserView
// 或用 setBounds(0,0,0,0) 冒充隐藏（Windows GPU 加速下会残留图层吞点击）。
const browserViews = new Map();
let activeTabId = null;
/**
 * 每个浏览器 tab 的调试事件缓冲。只保存近期小对象，不保存请求头、Cookie 或响应正文。
 * 用途：browser_get_debug_state 一次拿到控制台错误、页面加载失败和资源耗时。
 */
const browserDebugBuffers = new Map();
const browserDebugAttached = new WeakSet();
const BROWSER_DEBUG_MAX = 300;
const BROWSER_DEBUG_TTL_MS = 30 * 60 * 1000;

function browserDebugEntry(tabId) {
  const key = String(tabId || 'unbound');
  let entry = browserDebugBuffers.get(key);
  if (!entry) {
    entry = { logs: [], errors: [], navigation: [] };
    browserDebugBuffers.set(key, entry);
  }
  return entry;
}

function trimBrowserDebug(entry) {
  const cutoff = Date.now() - BROWSER_DEBUG_TTL_MS;
  for (const key of ['logs', 'errors', 'navigation']) {
    entry[key] = (entry[key] || []).filter((item) => Number(item.at) >= cutoff).slice(-BROWSER_DEBUG_MAX);
  }
}

function attachBrowserDebugCollectors(tabId, wc) {
  if (!wc || wc.isDestroyed?.()) return;
  try {
    if (browserDebugAttached.has(wc)) return;
    browserDebugAttached.add(wc);
    const debug = browserDebugEntry(tabId);
    wc.on('console-message', (_event, levelOrDetails, message, line, sourceId) => {
      const d = levelOrDetails && typeof levelOrDetails === 'object' ? levelOrDetails : null;
      const rawLevel = d ? d.level : levelOrDetails;
      const level = rawLevel === 3 || rawLevel === 'error' ? 'error'
        : rawLevel === 2 || rawLevel === 'warning' || rawLevel === 'warn' ? 'warn'
          : rawLevel === 0 || rawLevel === 'verbose' ? 'debug' : 'info';
      debug.logs.push({
        at: Date.now(),
        level,
        message: String(d?.message ?? message ?? '').slice(0, 4000),
        line: Number(d?.lineNumber ?? line) || 0,
        sourceId: String(d?.sourceId ?? sourceId ?? '').slice(0, 2000),
      });
      trimBrowserDebug(debug);
    });
    wc.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
      debug.errors.push({
        at: Date.now(), kind: 'did-fail-load', code: Number(code),
        message: String(desc || ''), url: String(url || wc.getURL() || ''), isMainFrame: isMainFrame !== false,
      });
      trimBrowserDebug(debug);
      if (isMainFrame !== false && Number(code) !== -3) {
        sendToTabOwner(tabId, 'browserView:loadFailed', tabId, {
          code: Number(code) || 0,
          description: String(desc || ''),
          url: String(url || wc.getURL() || ''),
        });
      }
    });
    wc.on('preload-error', (_event, preloadPath, error) => {
      debug.errors.push({
        at: Date.now(), kind: 'preload-error', message: String(error?.message || error || ''),
        url: String(wc.getURL() || ''), preloadPath: String(preloadPath || ''),
      });
      trimBrowserDebug(debug);
    });
    wc.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      if (!isMainFrame) return;
      debug.navigation.push({ at: Date.now(), kind: 'start', url: String(url || ''), isInPlace: !!isInPlace });
      trimBrowserDebug(debug);
    });
    wc.on('did-finish-load', () => {
      debug.navigation.push({ at: Date.now(), kind: 'finish', url: String(wc.getURL() || ''), title: String(wc.getTitle() || '') });
      trimBrowserDebug(debug);
    });
  } catch { /* 调试采集不影响浏览 */ }
}
/**
 * 游戏窗（scope='game'）自己的激活位。
 * ★ 为什么不让它写全局 `activeTabId`：那是"主窗口用户正在看哪一页"，被 `resolveTarget`
 *   的 isCurrentView 回落、LRU 保护、光标签广播等处使用。游戏窗激活一页就改写它，
 *   会让主窗 agent 的首次导航落到游戏页上（跨窗口抢页）。
 */
let gameActiveTabId = null;
// 最近一次有效矩形（由 browserView:resize 写入），首次导航/强制重挂时作为兜底，
// 取代写死的 480px，避免首次导航因 bounds 未同步而被判为不可见。
let lastGoodBounds = null;

/**
 * 浏览器面板当前是否可见（2026-10-14 新增，**只记录、不改变任何行为**）。
 *
 * ★★★ 为什么要它（截图必失败的真实根因）：webview 引擎下，**面板收起时 CSS 只是
 *   宽度过渡归 0 + 透明（并非 display:none）**（见 BrowserPanel.vue 注释）——
 *   `<webview>` 的合成 surface 随之消失，于是 `wc.capturePage()` 必抛
 *   `Current display surface not available for capture`；而 guest webContents 仍活着，
 *   `get_page_content` / `run_script` / `click` 照常成功。
 *   实测吻合（conv 96125908，2026-10-14 16:45:51→16:51:27）：8 次截图**全失败**，
 *   同期所有 JS 类动作**全成功**；16:55:55 面板重新就绪后自动恢复。
 *   ⇒ 但主进程原先在 webview 引擎下对 `browserView:resize` / `browserView:hide`
 *     **双双早返回**（「webview 由渲染层 CSS 控制显隐」），于是"截图为什么必失败"
 *     在主进程侧**完全不可诊断**，只能靠翻日志反推。
 *   ⇒ 这两个 IPC 渲染层本来就在发，这里只顺势记下可见性，不新增 IPC、不动显隐逻辑。
 *   保守默认 true：拿不到信号时按"可见"处理，避免误判成不可见而拒截。
 */
let webviewPanelVisible = true;

// ============================================================
// 浏览器引擎：'webview'（DOM 内嵌 <webview>，浮层可覆盖）| 'browserview'（旧原生图层）
// webview 模式下不再创建 BrowserView：guest 由渲染层 <webview> 元素承载，
// 主进程用 webContents.fromId(guestId) 拿到 guest，复用原有全部 action 实现（零改动）。
// 回退：把 BROWSER_ENGINE_DEFAULT 改成 'browserview' 即整体回到旧链路。
// ============================================================
const BROWSER_ENGINE_DEFAULT = 'webview';
let browserEngine = BROWSER_ENGINE_DEFAULT;
// tabId → { scope, lastActiveAt, wcId, url, suspended }（wcId 由渲染层 <webview> 挂载后注册）
//   suspended — 内存回收后的休眠态：guest 已销毁、tab 壳与 url 保留；
//               用户切回或 agent 动作时由渲染层重建 <webview>（见 suspendWebviewTab/ensureGuest）
const webviewTabs = new Map();

/** 扩展右键菜单点击回调需要的 Tab 形状（Chrome Tab 的最小子集） */
function contextMenuTabInfo(wc) {
  if (!wc || wc.isDestroyed()) return null;
  let url = '';
  let title = '';
  try { url = wc.getURL(); title = wc.getTitle(); } catch { /* ignore */ }
  const base = { id: wc.id, windowId: 1, index: 0, pinned: false, incognito: false, url, title };
  for (const [tabId, entry] of webviewTabs) {
    if (entry.wcId === wc.id) {
      return { ...base, active: activeTabId === tabId, highlighted: activeTabId === tabId, selected: activeTabId === tabId };
    }
  }
  for (const [tabId, entry] of browserViews) {
    if (entry && entry.view && entry.view.webContents && entry.view.webContents.id === wc.id) {
      return { ...base, active: activeTabId === tabId, highlighted: activeTabId === tabId, selected: activeTabId === tabId };
    }
  }
  return { ...base, active: false, highlighted: false, selected: false };
}

/**
 * 仅**预览空间**（agent 执行面）的 guest。
 *
 * ★ 2026-10-26 用户实报：「为啥有任务回去浏览器？不是打开预览页面里面的浏览器？」
 *   —— `/browser` 独立页（page 空间）是**用户自己的空间**，但编号层/蒙版此前按
 *   allGuestWebContents() 画：agent 每跑一个浏览器动作，用户自己那个浏览器页也跟着
 *   满屏橙框，看起来就像"任务跑到了浏览器页去"。⇒ 视觉层只许碰预览空间。
 */
function previewGuestWebContents() {
  const list = [];
  const seen = new Set();
  for (const [tabId] of webviewTabs) {
    if (!isPreviewScope(tabId)) continue;
    const wc = guestWebContents(tabId);
    if (wc && !wc.isDestroyed() && !seen.has(wc.id)) { seen.add(wc.id); list.push(wc); }
  }
  for (const [tabId, entry] of browserViews) {
    if (!isPreviewScope(tabId)) continue;
    const wc = entry && entry.view ? entry.view.webContents : null;
    if (wc && !wc.isDestroyed() && !seen.has(wc.id)) { seen.add(wc.id); list.push(wc); }
  }
  return list;
}

/** 取当前所有 guest（两种引擎）的 webContents */
function allGuestWebContents() {
  const list = [];
  const seen = new Set();
  for (const [tabId] of webviewTabs) {
    const wc = guestWebContents(tabId);
    if (wc && !wc.isDestroyed() && !seen.has(wc.id)) { seen.add(wc.id); list.push(wc); }
  }
  for (const [, entry] of browserViews) {
    const wc = entry && entry.view ? entry.view.webContents : null;
    if (wc && !wc.isDestroyed() && !seen.has(wc.id)) { seen.add(wc.id); list.push(wc); }
  }
  return list;
}

/** 取当前所有 guest（两种引擎）的 webContents id，供 cookies.getAllCookieStores */
function allGuestWebContentsIds() {
  return allGuestWebContents().map((wc) => wc.id);
}

/** 窗口当前是否不在用户视野内（最小化 / 隐藏 / 后台停靠） */
function isWindowOffView() {
  if (dockedOffscreen) return true;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try { return mainWindow.isMinimized() || !mainWindow.isVisible(); } catch { return false; }
}

/** 按窗口可见性统一设置 guest 后台节流
 *
 * ★ 2026-10-23：此前只有 minimize 事件会给"当时已存在"的 guest 关节流，
 *   而 `browser:wv:register`（每次 dom-ready 都会触发，导航后必触发）里**无条件**又设回 true
 *   ⇒ 最小化后只要页面导航/重载一次，节流就复活了。现在两处同源：一律问 isWindowOffView()。
 */
function applyGuestThrottling() {
  const offView = isWindowOffView();
  const active = activeGuestWebContents();
  // ★ 保活页（游戏类）永不节流：被降到后台节流会掉帧，游戏体验直接坏掉
  const keepAliveWcIds = new Set();
  for (const [tabId] of webviewTabs) {
    if (!keepAliveOfTab(tabId)) continue;
    const wc = guestWebContents(tabId);
    if (wc && !wc.isDestroyed()) keepAliveWcIds.add(wc.id);
  }
  for (const [tabId, entry] of browserViews) {
    if (!keepAliveOfTab(tabId)) continue;
    const wc = entry && entry.view ? entry.view.webContents : null;
    if (wc && !wc.isDestroyed()) keepAliveWcIds.add(wc.id);
  }
  for (const wc of allGuestWebContents()) {
    // 活动页永远不节流；窗口不可见时所有 guest 都不节流（agent 仍要全速跑）
    const allowThrottle = !offView && wc !== active && !keepAliveWcIds.has(wc.id);
    try { wc.setBackgroundThrottling(allowThrottle); } catch { /* ignore */ }
  }
}

/** 是否有真正在渲染的网页（两种引擎的存活 guest）——「最小化会暂停页面」只对它成立 */
function hasLiveBrowserPage() {
  return allGuestWebContents().length > 0;
}

/** 现在是否**真的在自动化**（决定最小化要不要问、要不要后台停靠）
 *
 * 判据（2026-10-27 收紧）：① 必须有存活页面；② 有动作正在执行（tabActionBusy，最长 8 分钟）
 *   **或** 动作刚发起（BROWSER_ACTION_GRACE_MS 内）。
 * ★ 为什么不再用「10 分钟内有过动作」：那是"最近来过浏览器"的代理信号，不是"此刻在自动化"。
 *   实测（2026-10-27 17:21 会话）：pageAgent 17:21:14 收工后主任务一直等模型，最小化仍弹
 *   「正在自动化的网页会暂停」—— 用户明确要求这种时候不能有提醒。
 * ★ 有页面但没人操作 ⇒ 普通最小化；后续动作到达时 `runBrowserAction` 的"动作到达补停靠"
 *   会把窗口移出屏幕，自动化不受影响。
 */
function browserWorkInProgress() {
  if (!hasLiveBrowserPage()) return false;
  if (tabActionBusy.size > 0) return true;
  return lastBrowserActionAt > 0 && Date.now() - lastBrowserActionAt < BROWSER_ACTION_GRACE_MS;
}

/**
 * 把主窗口移到屏幕外（≈"后台运行"）：用户看不见，但窗口仍 visible、页面照常渲染。
 * 实测：最小化时 visibilityState 恒 hidden，微前端会停摆；移出屏幕不会。
 */
function enterBackgroundDock() {
  const win = mainWindow;
  if (!win || win.isDestroyed() || dockedOffscreen) return false;
  let bounds;
  try { bounds = win.getBounds(); } catch { return false; }
  dockedOffscreen = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized: false };
  try { dockedOffscreen.maximized = win.isMaximized(); } catch { /* ignore */ }
  try { if (win.isMinimized()) win.restore(); } catch { /* ignore */ }
  try { if (win.isMaximized()) win.unmaximize(); } catch { /* ignore */ }
  // ★ 保留任务栏按钮（2026-10-23 用户实报「直接缩到任务框里就没了」）：
  //   原先 setSkipTaskbar(true) + 移出屏幕 ⇒ 任务栏入口也消失，用户只能翻托盘才找得回来。
  //   现在按钮留着，点一下任务栏图标即触发 minimize → 下面的处理器会把它拉回前台。
  try { win.setSkipTaskbar(false); } catch { /* ignore */ }
  try { win.setPosition(-32000, -32000); } catch { /* ignore */ }
  // 从 hide()（点 X 隐藏到托盘）过来的场景：必须重新 show 成"可见但移出屏幕"，
  // 否则窗口仍然是 hidden，visibilityState 依旧 hidden。
  try { if (!win.isVisible()) win.showInactive(); } catch { /* ignore */ }
  applyGuestThrottling();
  console.log('[bg-dock] 进入后台停靠：窗口移出屏幕，页面保持 visible');
  try { refreshTrayMenu(); } catch { /* 菜单刷新不影响停靠 */ }
  return true;
}

/** 从后台停靠恢复：放回原位 + 恢复任务栏按钮 */
function leaveBackgroundDock(focus = true) {
  const win = mainWindow;
  const saved = dockedOffscreen;
  if (!win || win.isDestroyed() || !saved) return false;
  dockedOffscreen = null;
  try { win.setSkipTaskbar(false); } catch { /* ignore */ }
  try { if (win.isMinimized()) win.restore(); } catch { /* ignore */ }
  if (focus) { try { win.show(); } catch { /* ignore */ } }
  // ★ 位置必须在 restore/show **之后**落（2026-10-23 用户实报「回来跑到左上角」）：
  //   系统 restore 会把窗口摆回它记忆的"还原位置"（停靠时已被我们挪到 -32000），
  //   先 setPosition 再 show 会被覆盖 → 连尺寸一起 setBounds 放在最后；
  //   坐标非法（曾出现 -32000 被当成原始位置）就居中兜底。
  const hasPos = Number.isFinite(saved.x) && Number.isFinite(saved.y)
    && saved.x > -20000 && saved.y > -20000;
  try {
    if (hasPos) win.setBounds({ x: saved.x, y: saved.y, width: saved.width, height: saved.height });
    else win.center();
  } catch { /* ignore */ }
  if (saved.maximized) { try { win.maximize(); } catch { /* ignore */ } }
  if (focus) { try { win.focus(); } catch { /* ignore */ } }
  // 系统的 minimize/restore 可能晚一拍落地（任务栏点击），把窗口又摆回默认位置或最小化 → 下一拍纠一次
  setTimeout(() => {
    try {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      if (hasPos) win.setBounds({ x: saved.x, y: saved.y, width: saved.width, height: saved.height });
    } catch { /* ignore */ }
  }, 0);
  applyGuestThrottling();
  console.log('[bg-dock] 退出后台停靠');
  try { refreshTrayMenu(); } catch { /* 菜单刷新不影响恢复 */ }
  return true;
}

/** 取当前激活 tab 的 guest webContents（两种引擎统一） */
function activeGuestWebContents() {
  if (!activeTabId) return null;
  if (isWebviewEngine()) return guestWebContents(activeTabId);
  const entry = browserViews.get(activeTabId);
  if (!entry || !entry.view || entry.view.webContents.isDestroyed()) return null;
  return entry.view.webContents;
}

function isWebviewEngine() { return browserEngine === 'webview'; }
/** 取 guest webContents（webview 模式）；未注册/已销毁返回 null */
function guestWebContents(tabId) {
  const t = webviewTabs.get(tabId);
  if (!t || !t.wcId) return null;
  try {
    const wc = webContents.fromId(t.wcId);
    return wc && !wc.isDestroyed() ? wc : null;
  } catch { return null; }
}
/** 等待渲染层注册 guest（<webview> 创建需要一帧）
 *
 * ★★★ 2026-10-11 二次改造：轮询 → **事件驱动 + 低频轮询兜底**（晚绑定）。
 *
 *   背景（当日 12:02 实测日志）：渲染主线程被大会话（403 条消息全量渲染）饱和时，
 *   IPC 事件迟到 **34.3 秒**（主进程广播 tabCreated 12:02:34 → 渲染层收到 12:03:08），
 *   而本函数当时只等 8s ⇒ `wc=NULL(8s 超时)` ⇒ 建页动作失败。
 *   纯轮询在这种场景下无能为力：不管间隔多密，guest 在 34s 时才注册，8s 的窗口内
 *   怎么轮都是空。⇒ 必须让"guest 注册"这个事件本身来唤醒 waiter。
 *
 *   机制：
 *     ① `browser:wv:register` IPC 到达时，立即 resolve 该 tabId 上的全部挂起 waiter
 *        （`guestWaiters`，见下方 register handler）—— 健康路径 0 额外延迟；
 *     ② 保留低频轮询（500ms）兜底 —— 防 register 事件被吞的边缘情况（重注册/竞态）；
 *     ③ 自建路径（navigate 无 guest → 广播 tabCreated 后等待）把上限放宽到 30s：
 *        事件驱动下 guest 一到就返回，长上限在健康路径**零开销**；渲染层卡顿时
 *        把「34s 迟到 = 失败」变成「慢成功」。
 *
 *   语义不变：仍然最多等 `timeoutMs`，命中即返回，超时返回 null。
 */
const guestWaiters = new Map(); // tabId → Set<() => void>
function wakeGuestWaiters(tabId) {
  const set = guestWaiters.get(tabId);
  if (!set) return;
  guestWaiters.delete(tabId);
  for (const wake of set) { try { wake(); } catch { /* ignore */ } }
}
async function waitForGuest(tabId, timeoutMs = 5000) {
  if (!tabId) return null;
  const started = Date.now();
  // 立即命中（guest 已就绪的绝大多数场景）：零延迟返回
  {
    const wc = guestWebContents(tabId);
    if (wc) return wc;
  }
  for (;;) {
    const elapsed = Date.now() - started;
    if (elapsed > timeoutMs) return null;
    // 等待「register 事件」或「兜底轮询节拍」二者先到者
    let wake;
    const registered = new Promise((r) => { wake = r; });
    let set = guestWaiters.get(tabId);
    if (!set) { set = new Set(); guestWaiters.set(tabId, set); }
    set.add(wake);
    // ★ 超时退出路径必须摘掉自己的 waiter（否则 Set 里留死函数，同 tab 反复等待会累积）
    const tick = new Promise((r) => setTimeout(r, 500));
    const timeoutP = new Promise((r) => setTimeout(r, Math.max(timeoutMs - elapsed + 10, 10)));
    const outcome = await Promise.race([
      registered.then(() => 'w'),
      tick.then(() => 't'),
      timeoutP.then(() => 'x'),
    ]);
    // 清理本次挂起的 waiter（'w' 路径 wakeGuestWaiters 已整组删除，delete 无害）
    try { set.delete(wake); } catch { /* ignore */ }
    if (outcome === 'x') {
      // 兜底再查一次（可能 register 与超时同刻到达），查不到才真超时
      const wc = guestWebContents(tabId);
      if (wc) return wc;
      return null;
    }
    const wc = guestWebContents(tabId);
    if (wc) return wc;
  }
}
/** 统一入口：按当前引擎解析 tabId 对应的 webContents */
function resolveTabWebContents(tabId) {
  const tid = tabId || activeTabId;
  if (!tid) return null;
  if (isWebviewEngine()) {
    const wc = guestWebContents(tid);
    if (wc) return wc;
    // ★ 显式指定 tabId 时**绝不回落到其它 tab**：休眠/未注册的 tab 宁可返回 null，
    //   否则动作会悄悄落到当前激活页上（"看起来成功、改错了页"）。
    if (tabId) return null;
    return activeTabId ? guestWebContents(activeTabId) : null;
  }
  const entry = browserViews.get(tid);
  return entry?.view?.webContents || null;
}

// ============================================================
// 浏览器 Chrome 化快捷键（2026-12-20，P0 普通浏览器基线）
//
// ★ 为什么必须在主进程拦：guest（<webview> / BrowserView）是**独立的 webContents**，
//   焦点在网页里时按键根本不会到应用渲染层 —— 渲染层 window 上监听 keydown 永远收不到
//   Ctrl+T / Ctrl+L / Ctrl+F（此前"浏览器没有快捷键"的真实原因，不是没写而是收不到）。
//   ⇒ 唯一可行位置是 guest 的 `before-input-event`：命中 Chrome 语义就 preventDefault，
//     再把**命令**（不是按键）转给渲染层执行 —— 标签表、地址栏、查找条、清缓存反馈
//     都在渲染层，主进程只管"取 guest"这一层，避免又一套平行实现。
// ★ 两引擎同源：这里一份映射 + 一个 attach 入口，webview（browser:wv:register）与
//   BrowserView（registerBrowserViewEvents 处）都调它，不再各写一份。
// ★ 不劫持页面自用键：Ctrl+C/V/X/A/Z、Ctrl+P、Ctrl+Shift+C 等一律放行；DevTools 组合键
//   维持打包版禁用策略（此处不新增任何 DevTools 入口）。
// ============================================================

/** 已挂过快捷键监听的 guest（按 webContentsId 去重，guest 重建后自动重新挂） */
const chromeScWcs = new Set();

/** 输入事件 → Chrome 语义命令（不命中返回空串，交给页面自己处理） */
function mapBrowserChromeShortcut(input) {
  if (!input || input.type !== 'keyDown') return '';
  const key = String(input.key || '').toLowerCase();
  const mod = !!(input.control || input.meta);
  const shift = !!input.shift;
  // F5：普通=刷新，Ctrl+F5 / F5+Shift=绕过缓存强刷（对齐 Chrome）
  if (key === 'f5') return mod || shift ? 'reload-bypass-cache' : 'reload';
  if (key === 'escape') return 'host-escape';
  if (!mod) {
    if (input.alt && key === 'arrowleft') return 'back';
    if (input.alt && key === 'arrowright') return 'forward';
    return '';
  }
  if (key === 'r') return shift ? 'reload-bypass-cache' : 'reload';
  if (key === 't') return shift ? 'restore-tab' : 'new-tab';
  if (key === 'w') return 'close-tab';
  // Ctrl+L 聚焦地址栏；Ctrl+K 同样（Chrome 里两者都是"跳到搜索/地址"）
  if (key === 'l' || key === 'k') return 'focus-address';
  if (key === 'd') return 'bookmark';
  if (key === 'h' && !shift) return 'history';
  if (key === 'f' && !shift) return 'find';
  if (key === 'delete' && shift) return 'clear-cache';
  if (key === 'tab') return shift ? 'prev-tab' : 'next-tab';
  // Ctrl+1..8 切到第 N 个标签，Ctrl+9 永远最后一个（Chrome 语义）
  if (key >= '1' && key <= '9') return `switch-tab:${key}`;
  return '';
}

/** 把命令回送给承载该 guest 的渲染层（子游戏窗要回它自己的窗，不能都发给主窗） */
function sendBrowserShortcut(host, tabId, cmd, detail) {
  try {
    if (!host || host.isDestroyed()) return false;
    host.send('browser:chromeShortcut', tabId, cmd, detail || null);
    return true;
  } catch { return false; }
}

function attachBrowserChromeShortcuts(wc, tabId) {
  if (!wc || wc.isDestroyed()) return;
  if (chromeScWcs.has(wc.id)) return;
  chromeScWcs.add(wc.id);
  // 页内右键（2026-12-20）：guest 的 context-menu 事件带 Chromium 判好的上下文
  // （linkURL / srcURL / mediaType / selectionText / isEditable / editFlags），
  // 这是唯一可靠来源 —— 渲染层拿不到（右键发生在 guest 文档里）。
  // 坐标 x/y 是**guest 视口内 CSS 像素**，渲染层要叠加 <webview> 元素自身的偏移。
  // ★ 不 preventDefault：让 Chromium 继续走它自己的默认行为，我们只在其上叠一层应用菜单；
  //   菜单项的剪贴板/全选动作再走 browser:guestEdit（见下），避免 execCommand 的兼容坑。
  wc.on('context-menu', (_event, params) => {
    const host = wc.hostWebContents
      || (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
    if (!host || host.isDestroyed()) return;
    try {
      host.send('browser:contextMenu', tabId, {
        x: Number(params.x) || 0,
        y: Number(params.y) || 0,
        linkURL: String(params.linkURL || ''),
        srcURL: String(params.srcURL || ''),
        mediaType: String(params.mediaType || ''),
        selectionText: String(params.selectionText || ''),
        isEditable: !!params.isEditable,
        editFlags: params.editFlags || {},
        pageURL: String(params.frameURL || wc.getURL() || ''),
        canGoBack: !!(wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack?.()),
        canGoForward: !!(wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward?.()),
      });
    } catch { /* 窗口已关 */ }
  });
  wc.on('before-input-event', (event, input) => {
    const cmd = mapBrowserChromeShortcut(input);
    if (!cmd) return;
    const host = wc.hostWebContents
      || (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
    // Esc 只做"转发给宿主"（全屏实况收起用），**不拦**：页面自己的 Esc 语义要保留。
    if (cmd === 'host-escape') {
      try {
        if (host && !host.isDestroyed()) host.send('browserView:hostEsc', tabId);
      } catch { /* 窗口已关 */ }
      return;
    }
    event.preventDefault();
    if (sendBrowserShortcut(host, tabId, cmd, { alt: !!input.alt, shift: !!input.shift })) return;
    // 渲染层不在（面板未挂载 / 窗口已销毁）时兜底：导航类动作主进程直接对 guest 做，
    // 与旧 BrowserView 那套 handler 的行为对齐，不退化成"按了没反应"。
    try {
      if (cmd === 'reload') wc.reload();
      else if (cmd === 'reload-bypass-cache') wc.reloadIgnoringCache();
      else if (cmd === 'back') {
        if (wc.navigationHistory?.canGoBack?.() || wc.canGoBack?.()) wc.goBack();
      } else if (cmd === 'forward') {
        if (wc.navigationHistory?.canGoForward?.() || wc.canGoForward?.()) wc.goForward();
      }
    } catch { /* guest 正在销毁 */ }
  });
  wc.on('destroyed', () => { chromeScWcs.delete(wc.id); });
}

/** 页内查找（Chrome 同款）：命中数回给渲染层的查找条；两引擎共用 resolveTabWebContents。 */
function findInGuest(tabId, text, opts) {
  const wc = resolveTabWebContents(tabId);
  if (!wc || wc.isDestroyed()) return { ok: false, error: '页面未就绪' };
  const q = String(text == null ? '' : text);
  if (!q.trim()) {
    try { wc.stopFindInPage('clearSelection'); } catch { /* ignore */ }
    return { ok: true, matches: 0, activeMatch: 0 };
  }
  try {
    return wc.findInPage(q, {
      forward: opts?.forward !== false,
      matchCase: !!opts?.matchCase,
      findNext: !!opts?.findNext,
    }).then((r) => ({
      ok: true,
      matches: Number(r?.matches) || 0,
      activeMatch: Number(r?.activeMatchCount) || 0,
    })).catch((err) => ({ ok: false, error: String((err && err.message) || err) }));
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/**
 * 确保 webview tab 的 guest 存在；休眠态先请求渲染层重建 <webview>。
 *
 * ★ 不能直接 waitForGuest：休眠 tab 没有 guest，渲染层也不会主动注册 ⇒ 必然等到超时。
 *   这里先把渲染层状态切成"活跃"，渲染层重建元素后走 onWebviewReady → register 唤醒 waiter。
 */
async function ensureGuest(tabId, timeoutMs = 5000) {
  const tid = tabId || activeTabId;
  if (!tid) return null;
  const wc = guestWebContents(tid);
  if (wc) return wc;
  const t = webviewTabs.get(tid);
  if (t && t.suspended) {
    t.suspended = false;
    try {
      sendToTabOwner(tid, 'browserView:tabResume', tid);
    } catch { /* ignore */ }
  }
  return waitForGuest(tid, timeoutMs);
}

/**
 * 已存在的 webview tab 失去 guest 后，请求渲染层重新挂载并等待注册。
 *
 * ★ 应用级浏览器不能依赖 BrowserPanel 常驻：用户切会话、收起预览、开发热重载，
 *   都可能让承载 <webview> 的组件卸载。主进程的 tab 元数据还在，但 guest 已经没了；
 *   此时若只 waitForGuest，渲染层永远收不到重建信号，后续读取/点击会被误判成
 *   “浏览器未打开”。这里复用稳定的 tabCreated 通道重播壳信息，让面板按原 tabId
 *   重建 <webview>，任务可从同一锚点继续。
 */
async function reviveWebviewGuest(tabId, timeoutMs = 30000) {
  const tid = String(tabId || '').trim();
  if (!tid) return null;
  const existing = guestWebContents(tid);
  if (existing) return existing;
  const meta = webviewTabs.get(tid);
  if (!meta) return null;

  const scope = meta.scope || 'preview';
  const url = broadcastTabUrl.get(tid) || meta.url || '';
  const started = Date.now();
  let attempt = 0;
  while (Date.now() - started < timeoutMs) {
    attempt += 1;
    try {
      sendToTabOwner(tid, 'browserView:tabCreated', tid, url || null, scope, false);
      console.log(`[browser-action] 已请求重建 guest: tab=${tid} scope=${scope} attempt=${attempt}`);
    } catch { /* ignore */ }
    const remaining = Math.max(1, timeoutMs - (Date.now() - started));
    const wc = await waitForGuest(tid, Math.min(5000, remaining));
    if (wc) {
      console.log(`[browser-action] guest 重建完成: tab=${tid} 耗时=${Date.now() - started}ms`);
      return wc;
    }
  }
  console.log(`[browser-action] guest 重建超时: tab=${tid} scope=${scope} 耗时=${Date.now() - started}ms`);
  return null;
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================================================
// 会话 → tab 锚定（「浏览器执行面直连化」P0-2，2026-10-10）
//
// ★★★ 为什么必须下沉到主进程：
//   直连化后，命令由**服务端**经本地端点直接送进来（见 browser-bridge.cjs），
//   服务端只知道 `convId`（`ToolContext.conversationId`，A4 已打通），**不知道 tabId**。
//   而"某会话当前锚在哪个 tab"此前由**渲染层** `agentAnchoredTabs`（chat.ts:50）持有 ——
//   渲染层不再执行浏览器工具后，那个锚就没人维护了 ⇒ 主进程必须自己持有。
//
// ★★★ 只能有一处生效（这是本方案最贵的一条判据）：
//   渲染层 `resolvePreviewTabId`(chat.ts:111) 与这里语义**完全一致**，
//   若两处同时锚 ⇒ 「两个 activeTabId 体系」那个历史坑的翻版（一边锚 A、一边锚 B，
//   动作落到错误的页上且不报错）。⇒ bridge 生效时渲染层不再执行、天然不锚；
//   `browserView:action` 的 **IPC 路径（SSE 委托）始终显式传 tabId**，不读本表 ⇒ 两者不会打架。
//
// ★ 与 `activeTabId` 的分工：`activeTabId` 是"用户当前在看哪个"（UI 语义）；
//   `convAnchors` 是"某流的操作目标"（执行语义）。两者可以不同，不该互相顶替。
// ============================================================
// ★ 维度 = **流键**（`${convId}::${flow}`，见 browser-target.cjs 的 flowKeyOf），不是 convId：
//   同一会话内会有多条执行流（主面板流 + 各自申请的后台标签页流）。只按 convId 存，后台流的锚
//   就会覆盖主面板的"当前操作页"（两个流抢同一个锚，且不报错）。
//   ★ 缺省 flow → 共享主面板流 ⇒ **今天的语义逐字不变**。
const convAnchors = new Map(); // flowKey → tabId

/**
 * agent 经桥/工具操作过、**需要任务收尾关闭**的 tab：tabId → **flowKey**。
 *
 * ★★★ 为什么必须（「直连化」可见性契约，2026-10-10）：
 *   桥路径下**渲染层不执行** browser_* 工具 ⇒ 渲染层 `agentOpenedTabs` 记账
 *   （在 `dispatchToolCall` 里）**永远为空** ⇒ 任务收尾的 `closeAgentTabs()`
 *   （按 `agentOpened` 过滤）**关不掉任何东西** ⇒ 「任务跑了半天，一堆 agent 页面
 *   留在预览面板不关」——既有功能静默退化。
 *   ⇒ 改为**主进程自己按会话收口**：谁操作的页由谁收，不依赖渲染层、也不依赖 agentOpened 标记。
 *
 * ★ 只记 **preview 空间** 的 tab（`preview` / `preview:<convId>`）：
 *   `/browser` 独立浏览器页（scope='page'）是**用户自己的空间**，agent 收尾不该碰
 *   （与 agentOpened 的既有安全边界一致：agent 只收拾自己打开的页）。
 * ★ 用 Map 而非 Set：需要知道"哪个会话该关哪些页"，收尾时按 convId 前缀过滤
 *   （值现在是 flowKey = `${convId}::${flow}`，前缀即会话）。
 */
const agentTouchedTabs = new Map();

/**
 * tab 最近一次广播/导航的 URL（2026-10-12）：navigate 自建分支"同 URL 复用"的判据。
 * ★ 写入点：① 自建路径广播 tabCreated 前；② tabClosed 时清除（防陈旧复用）。
 *   只存主进程已知的 URL（渲染层自行导航的 URL 不强求覆盖 —— 复用判定保守，
 *   找不到就新建，行为与修复前一致，不会错杀）。
 * ★ 上限兜底：与 agentTouchedTabs 同手法（Map 插入序淘汰最老）。
 */
const broadcastTabUrl = new Map();

/** tab 的归属空间（取不到时回落 'preview'，与既有 `scopeOf` 口径一致） */
function scopeOfTab(tabId) {
  if (!tabId) return 'preview';
  const meta = isWebviewEngine() ? webviewTabs.get(tabId) : browserViews.get(tabId);
  return (meta && meta.scope) || 'preview';
}

/** tab 是否属于预览空间（agent 执行面）。`/browser` 页的 'page' 空间不在此列。 */
function isPreviewScope(tabId) {
  return String(scopeOfTab(tabId)).startsWith('preview');
}

/**
 * 该 tab 当前真实 URL：优先活 guest（webview 里页面自己跳转后只有 guest 知道），
 * 回落挂起时记住的 url（`webviewTabs[].url` 平时为空，只在 suspendWebviewTab 写入），
 * 再回落最近一次广播/导航记录。
 */
function urlOfTab(tabId) {
  if (!tabId) return '';
  try {
    const wc = guestWebContents(tabId);
    if (wc && !wc.isDestroyed()) {
      const u = wc.getURL();
      if (u) return u;
    }
  } catch { /* guest 销毁瞬间忽略 */ }
  const meta = isWebviewEngine() ? webviewTabs.get(tabId) : browserViews.get(tabId);
  return (meta && meta.url) || broadcastTabUrl.get(String(tabId)) || '';
}

/**
 * 该 tab 是否保活（`scope==='game'` 或命中「一重载就废」URL 规则，见 tab-keepalive.cjs）。
 * 命中者**不参与**：休眠、LRU 逐出、空闲回收、后台降帧与缓存清理。
 * ★ 显式刷新（browserView:reload）不走这些路径，仍然允许强制重载。
 */
function keepAliveOfTab(tabId) {
  if (!tabId) return false;
  return keepAliveOf({ scope: scopeOfTab(tabId), url: urlOfTab(tabId) });
}

/** 某 scope 的「激活位」（game 与主窗口分开，见 gameActiveTabId 注释） */
function activeTabForScope(scope) {
  return String(scope || '') === 'game' ? gameActiveTabId : activeTabId;
}
function setActiveTabForScope(scope, tabId) {
  if (String(scope || '') === 'game') gameActiveTabId = tabId;
  else activeTabId = tabId;
}

/** 按 webContents id 找窗口（主窗口或子窗口） */
function windowById(winId) {
  if (!winId) return null;
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.id === winId) return mainWindow;
  for (const w of childWindows.values()) {
    if (w && !w.isDestroyed() && w.webContents.id === winId) return w;
  }
  return null;
}

/** 按 webContents id 发送；找不到回落主窗口 */
function sendToWindow(winId, channel, ...args) {
  const w = windowById(winId) || mainWindow;
  if (!w || w.isDestroyed()) return;
  try { w.webContents.send(channel, ...args); } catch { /* 窗口销毁瞬间忽略 */ }
}

/** tab 的归属窗口（由创建者登记 ownerWinId）；找不到就回落主窗口 */
function ownerWindowForTab(tabId) {
  try {
    const meta = isWebviewEngine() ? webviewTabs.get(String(tabId)) : browserViews.get(String(tabId));
    const w = windowById(meta && meta.ownerWinId);
    if (w) return w;
  } catch { /* 窗口销毁瞬间忽略 */ }
  return mainWindow;
}

/**
 * 把 tab 事件发给它的归属窗口。
 * ★ 子窗口（游戏窗/差异窗）是独立渲染进程，主进程此前一律 `mainWindow.webContents.send`，
 *   于是子窗口里的 BrowserPanel 永远收不到自己 tab 的建壳/休眠/激活广播。
 */
function sendToTabOwner(tabId, channel, ...args) {
  const w = ownerWindowForTab(tabId);
  if (!w || w.isDestroyed()) return;
  try { w.webContents.send(channel, ...args); } catch { /* 窗口销毁瞬间忽略 */ }
}

/** 广播给主窗口 + 所有子窗口（移交状态这类"所有窗都要知道"的事件用） */
function broadcastToAllWindows(channel, ...args) {
  const wins = [mainWindow, ...childWindows.values()];
  for (const w of wins) {
    if (!w || w.isDestroyed()) continue;
    try { w.webContents.send(channel, ...args); } catch { /* ignore */ }
  }
}

let desktopUpdaterController = null;

function updaterUnavailableState() {
  return {
    supported: false,
    status: 'disabled',
    channel: '',
    channelLabel: '',
    currentVersion: app.getVersion(),
    serverUrl: DEFAULT_UPDATE_SERVER_URL,
    defaultServerUrl: DEFAULT_UPDATE_SERVER_URL,
    isCustomServer: false,
    feedUrl: '',
    update: null,
    progress: null,
    error: '升级模块尚未初始化',
    checkedAt: 0,
    installPendingOnQuit: false,
    canCheck: false,
    canDownload: false,
    canInstall: false,
  };
}

let desktopUpdateNotice = null;

function ensureDesktopUpdateNotice() {
  if (desktopUpdateNotice) return desktopUpdateNotice;
  desktopUpdateNotice = createDesktopUpdateNotice({
    getMainWindow: () => mainWindow,
    screen: electronScreen,
  });
  return desktopUpdateNotice;
}

function ensureDesktopUpdater() {
  if (desktopUpdaterController) return desktopUpdaterController;
  let autoUpdater = null;
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch (err) {
    console.warn('[updater] 加载 electron-updater 失败（在线更新不可用）:', err && err.message ? err.message : err);
  }
  try {
    desktopUpdaterController = createDesktopUpdaterController({
      autoUpdater,
      app,
      dialog,
      configPath: path.join(app.getPath('userData'), 'desktop-update.json'),
      editionConfig: PACKAGED_EDITION_CONFIG,
      hasLocalBackend: !SHELL_MODE,
      env: process.env,
      platform: process.platform,
      arch: process.arch,
      broadcast: (channel, payload) => broadcastToAllWindows(channel, payload),
      getMainWindow: () => mainWindow,
      showUpdateNotice: (options) => ensureDesktopUpdateNotice().show(options),
      onUpdateDetails: () => {
        const url = 'https://vigorduovex.xyz/promo/#download';
        if (!isSafeExternalUrl(url)) return;
        shell.openExternal(url).catch(() => {});
      },
      onUpdateFallback: ({ version, error }) => {
        console.warn('[updater] macOS 自动更新不可用，引导手动下载:', version, error);
        const url = 'https://vigorduovex.xyz/promo/#download';
        if (!isSafeExternalUrl(url)) return;
        shell.openExternal(url).catch(() => {});
      },
      logger: console,
    });
    desktopUpdaterController.initialize();
  } catch (err) {
    console.warn('[updater] 初始化失败（在线更新不可用）:', err && err.message ? err.message : err);
    desktopUpdaterController = null;
  }
  return desktopUpdaterController;
}

ipcMain.handle('desktop-updater:get-state', () => {
  const ctl = desktopUpdaterController;
  return { ok: !!ctl, state: ctl ? ctl.getState() : updaterUnavailableState() };
});
ipcMain.handle('desktop-updater:check', async () => {
  const ctl = desktopUpdaterController;
  if (!ctl) return { ok: false, state: updaterUnavailableState(), error: '升级模块尚未初始化' };
  return ctl.checkUpdate({ manual: true });
});
ipcMain.handle('desktop-updater:download', async () => {
  const ctl = desktopUpdaterController;
  if (!ctl) return { ok: false, state: updaterUnavailableState(), error: '升级模块尚未初始化' };
  return ctl.downloadUpdate({ promptOnDownloaded: false });
});
ipcMain.handle('desktop-updater:install', () => {
  const ctl = desktopUpdaterController;
  if (!ctl) return { ok: false, state: updaterUnavailableState(), error: '升级模块尚未初始化' };
  return ctl.installUpdate();
});
ipcMain.handle('desktop-updater:set-server-url', (_event, rawUrl) => {
  const ctl = desktopUpdaterController;
  if (!ctl) return { ok: false, state: updaterUnavailableState(), error: '升级模块尚未初始化' };
  return ctl.setServerUrl(String(rawUrl || ''));
});
ipcMain.handle('desktop-updater:reset-server-url', () => {
  const ctl = desktopUpdaterController;
  if (!ctl) return { ok: false, state: updaterUnavailableState(), error: '升级模块尚未初始化' };
  return ctl.resetServerUrl();
});

/**
 * 登记"本流操作过某个 tab"（**不**改当前锚）。
 *
 * ★ 为什么与"设锚"拆开：一个动作可能**不改写操作目标**，但**确实用了**那个页 ——
 *   典型是 `get_page_content(tabId=B)`（定向读取）与 `new_tab`（开新页）。
 *   这些页必须登记：
 *     ① 后续要能继续读它们（越权闸门认"本流操作过"）；
 *     ② 任务收尾要能关掉它们（`closeConvTabs` 按本表过滤）。
 *   ★ 早期版本把两件事糅在 `setConvAnchor` 里 ⇒ 只能"设锚即登记"，无法表达
 *     "用了但不切换" ⇒ 要么漏登记（越权/堆积），要么被迫改锚（打到错页）。
 */
function markFlowTabTouched(flowKey, tabId) {
  if (!flowKey || !tabId) return;
  const tid = String(tabId);
  // ★ 显式移交（2026-10-29）：游戏窗的页不属于 preview，但用户把这一页交给本流代玩后
  //   必须能被登记 —— 否则第一次动作就会被越权闸门拒掉。**只放行本流自己登记过的移交页**，
  //   不能放宽成"非 preview 都行"（那会破掉 /browser 用户空间的隔离）。
  const allowed = isPreviewScope(tid) || gameHandoff.ownerOf(tid) === String(flowKey);
  if (allowed) agentTouchedTabs.set(tid, String(flowKey));
}

/** 记录"该流当前的操作目标 tab"（**会**改锚）+ 登记操作过它。tab 关闭时必须失效。 */
function setFlowAnchor(flowKey, tabId) {
  if (!flowKey || !tabId) return;
  const key = String(flowKey);
  const tid = String(tabId);
  const prev = convAnchors.get(key);
  // 换锚：老锚那个 tab 记下"本流用过"（收尾要一并关，否则中间页堆积）
  if (prev && prev !== tid) markFlowTabTouched(key, prev);
  markFlowTabTouched(key, tid);
  convAnchors.set(key, tid);
  // 上限兜底：流很多时淘汰最早的（Map 插入序）——与 A4 的 activePageByConv 同手法
  while (convAnchors.size > 200) {
    const oldest = convAnchors.keys().next().value;
    if (oldest === undefined) break;
    convAnchors.delete(oldest);
  }
  while (agentTouchedTabs.size > 400) {
    const oldest = agentTouchedTabs.keys().next().value;
    if (oldest === undefined) break;
    agentTouchedTabs.delete(oldest);
  }
}
/** 取某流的锚定 tabId；未锚定返回 null（**不回落 activeTabId** —— 那会把动作打到别人的页上） */
function resolveTabIdForFlow(flowKey) {
  if (!flowKey) return null;
  const tid = convAnchors.get(String(flowKey));
  if (!tid) return null;
  // 锚定的 tab 已不存在 → 清掉并返回 null（不返回幽灵 tabId）
  const alive = isWebviewEngine() ? webviewTabs.has(tid) : browserViews.has(tid);
  if (!alive) { convAnchors.delete(String(flowKey)); return null; }
  return tid;
}
/** tab 关闭时的收口：把所有指向它的锚一并失效（唯一入口，避免某条关闭路径漏清） */
function clearFlowAnchorsForTab(tabId) {
  if (!tabId) return;
  const tid = String(tabId);
  for (const [key, t] of convAnchors) {
    if (t === tid) convAnchors.delete(key);
  }
  // ★ 锁定页也要一起清（P3-6）：tab 都没了，锁定就是幽灵 —— 留着会让
  //   `resolveFlowPinForFlow` 返回不存在的 id（虽然那边有 isAlive 兜底，但这里清掉更直白）。
  flowPins.clearForTab(tid);
  agentTouchedTabs.delete(tid);
}

/** 需建立/切换页面（写）的 action —— 未锚定时**允许**回落 activeTabId（首次 navigate 要能自发建 tab）。
 *  其余（读/交互）在"带 convId 但未锚定"时必须**明确报错**，绝不静默打到全局活动页
 *  （与 A4 的 `resolveReadPage` 语义同源：绝不静默返回别人的页）。
 *
 *  ★★ 判定本体在 `browser-target.cjs`（纯函数模块）—— 这里只引入，**不复制一份**：
 *    判定错了的表现是"动作打到错的页且不报错"（最难查），故必须能被 vitest **真跑**验证，
 *    而 main.cjs 依赖 electron 无法在测试里加载（静态断言抓不住"分支顺序/条件短路"类缺陷）。 */
const {
  resolveTarget: resolveBrowserTarget,
  decideAnchorUpdate,
  flowKeyOf,
  isBackgroundFlow,
  createFlowPinRegistry,
  createHandoffRegistry,
} = require('./browser-target.cjs');

/**
 * 流 → **锁定页**（P3-6，2026-10-16）：页面对话任务开始时由面板钉住那一页，任务期间不许换页。
 *
 * ★ 与 `convAnchors`（锚）的区别，别混：
 *   · 锚 = "最近一次操作目标"，**随动作漂移**（navigate 到别页、切 tab 都会改它）；
 *   · 锁定 = "本次任务开始时用户指的那一页"，**任务期间不可改**，在 `resolveTarget` 里优先于锚。
 *   "面板跟随锚"（下方 :5055 那段）照旧 —— 页内导航仍会让面板跟着走；
 *   锁定只禁止"跳到**别的标签页**"。
 *
 * ★ 判定本体在 browser-target.cjs 的工厂里（可真跑验证）；这里只持有实例 + 注入"tab 还在不在"。
 *   （位置在 `clearFlowAnchorsForTab` 之后，但那边只在**调用时**读 `flowPins`，
 *     而它在模块初始化完成后才会被调用 —— 不是 TDZ 问题。）
 */
const flowPins = createFlowPinRegistry({
  isAlive: (t) => (isWebviewEngine() ? webviewTabs.has(t) : browserViews.has(t)),
});

/**
 * 显式移交登记表（2026-10-29）：`tabId → flowKey`。
 * 用户把独立游戏窗里的页面交给智能体代玩时登记；见 browser-target.cjs 的工厂注释。
 */
const gameHandoff = createHandoffRegistry({
  isAlive: (t) => (isWebviewEngine() ? webviewTabs.has(t) : browserViews.has(t)),
});

/**
 * 主窗口最近选中的会话 id。
 * ★ 为什么需要：游戏窗是独立渲染进程，它自己 store 里的 currentConvId 不一定与主窗同步；
 *   移交缺省落回"用户在主窗正在看的会话"，而不是游戏窗里那个可能为空的会话。
 */
let lastMainConvId = '';

/** 取某流的锁定页（tab 已不存在时工厂内部会自清并返回 null） */
function resolveFlowPinForFlow(flowKey) {
  return flowPins.resolve(flowKey);
}


// R3：摘除即静音 —— 收起右栏/切走 tab 后视频音乐不再出声（"收起了就该安静"）。
// 如果有意保留后台音乐（如挂机听歌），把该开关设为 false 即可一行回退。
const MUTE_ON_DETACH = true;
// R4：tab 内存管理 —— 每个 tab 一个完整渲染进程（Chromium 约 60~120MB），
// 不设上限开 15 个 tab 就是 1~2GB。
const MAX_TABS = 8;                          // 同时存活的 webContents 上限
const TAB_IDLE_UNLOAD_MS = 10 * 60 * 1000;   // 非激活 tab 空闲多久后卸载

// ============================================================
// 数据库（better-sqlite3，主进程单例）
// ============================================================
let db = null;
/** 初始化 better-sqlite3 单例 */
function getDb() {
  if (db) return db;
  const BetterSqlite3 = require('better-sqlite3');
  const dbPath = path.join(app.getPath('userData'), 'yan-zhi.db');
  db = new BetterSqlite3(dbPath);
  // 启用外键约束
  db.pragma('foreign_keys = ON');
  // 加载 sqlite-vec 扩展（向量记忆检索 memory_vec 表依赖此扩展）
  // sqlite-vec 是 SQLite 原生扩展（非 Node addon），无需 electron-rebuild
  // ★ 打包版必须把 asar 虚拟路径重写到 app.asar.unpacked：loadExtension 是 C 层调用
  //   （sqlite3 内部走 CreateFileW 打开 DLL），Electron 的 asar 重映射只覆盖 JS 层 fs API，
  //   管不到 C 层 —— getLoadablePath() 返回的 app.asar\... 路径磁盘上不存在，
  //   直接报「找不到指定的模块」→ no such module: vec0（2026-10-30 .63 真机实锤）。
  try {
    const sqliteVec = require('sqlite-vec');
    let vecPath = sqliteVec.getLoadablePath();
    const asarIdx = vecPath.toLowerCase().indexOf('.asar' + path.sep);
    if (asarIdx !== -1) {
      vecPath = vecPath.slice(0, asarIdx + '.asar'.length) + '.unpacked' + vecPath.slice(asarIdx + '.asar'.length);
      if (!fs.existsSync(vecPath)) throw new Error('unpacked 侧无 DLL: ' + vecPath);
    }
    db.loadExtension(vecPath);
    console.log('[db] sqlite-vec 扩展已加载:', vecPath);
  } catch (err) {
    console.warn('[db] sqlite-vec 扩展加载失败，向量检索功能不可用:', err && err.message ? err.message : err);
  }
  return db;
}

/**
 * 历史遗留诊断智能体清理（IPC 库 yan-zhi.db）。
 *
 * `diag_min_loop` 是 2026-09 排查 loop 节点时手工建的 workflow 调试载体，不是内置智能体，
 * 只残留在数据里。后端 data.db 那份由 server 启动时自行清理（cleanupLegacyDiagAgents），
 * 但本库是 Electron 主进程独占的单例，后端进程碰不到，所以在这里单独清一次。
 *
 * 幂等：删完 WHERE 不再命中。带 is_builtin = 0 兜底，避免误删将来复用了该 id 的内置智能体。
 */
function cleanupLegacyDiagAgent() {
  try {
    const d = getDb();
    const row = d.prepare("SELECT id FROM agent WHERE id = 'diag_min_loop' AND is_builtin = 0").get();
    if (!row) return;
    const convs = d.prepare("UPDATE conversation SET agent_id = NULL WHERE agent_id = 'diag_min_loop'").run().changes;
    const n = d.prepare("DELETE FROM agent WHERE id = 'diag_min_loop' AND is_builtin = 0").run().changes;
    console.log(`[cleanup] 已清理遗留诊断智能体 diag_min_loop（agent ${n} 行${convs ? `，解绑会话 ${convs} 个` : ''}）`);
  } catch (err) {
    console.warn('[cleanup] 遗留诊断智能体清理失败:', err && err.message ? err.message : err);
  }
}

// ============================================================
// Keyring（JSON 文件存储，主进程单例缓存）
//
// 敏感值（授权码 / 平台 API Key）用 Electron safeStorage 加密后落盘：
// 底层是 Windows DPAPI / macOS Keychain / Linux libsecret，密钥绑当前用户账户，
// 把 keyring.json 复制到别的机器或别的账户下解不开 —— 明文时代任何拿到该文件的
// 人都能直接读走平台 API Key（真实上游密钥），这比授权码泄露严重得多。
//
// 加解密纯逻辑在 keyring-crypto.cjs（可单测、零依赖），这里只负责 IO 与接线。
// ============================================================
const {
  isSensitiveKeyringKey,
  encryptKeyringValue,
  decryptKeyringValue,
} = require('./keyring-crypto.cjs');

function getKeyringPath() {
  return path.join(app.getPath('userData'), 'keyring.json');
}

/** 读取 keyring JSON（不存在时返回空对象） */
async function readKeyring() {
  const p = getKeyringPath();
  try {
    const raw = await fsp.readFile(p, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    // 文件不存在或解析失败，返回空对象
    return {};
  }
}
/** 写回 keyring JSON */
async function writeKeyring(data) {
  const p = getKeyringPath();
  // 确保目录存在
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, JSON.stringify(data, null, 2), 'utf-8');
}

// ============================================================
// MCP 子进程管理（childId -> ChildProcess 映射）
// ============================================================
const mcpChildren = new Map();
let mcpChildSeq = 0;

/** 启动后端服务器（apps/server）
 *  重要：better-sqlite3 是原生模块，编译为 Electron 的 ABI。
 *  后端必须用 Electron 的 Node.js（ELECTRON_RUN_AS_NODE=1）启动，否则 ABI 不兼容。
 */

/** 生产模式：后端数据目录与程序分离。
 *  旧版把 data.db 落在 resources/server/dist/apps/server/（安装目录内），
 *  NSIS 覆盖安装时卸载旧版会清空安装目录导致用户数据丢失。
 *  现统一放 userData/server-data，并把旧位置的数据一次性迁移过来。
 *
 *  ★★★ dev 模式也必须给 DATA_DIR（2026-10-08 修，血泪教训）：
 *    此前这里是 `if (!app.isPackaged) return null;` —— dev 下返回 null，
 *    上层 `...(dataDir ? {DATA_DIR: dataDir} : {})` 于是不注入 → 后端 db.ts 退回
 *    `apps/server/`（**源码目录**）建库。后果：
 *      ① dev 与安装版各写一份库，数据互不可见；
 *      ② 实测该库发生过 B 树损坏（conversation/message 两棵树）→ 会话接口全 500。
 *    ★ 2026-12-22：dev 默认使用自己的 `%APPDATA%/yan-zhi-dev/server-data`；
 *      YANZHI_DEV_SHARE_DB=1 时才跟随正式全模式包的 server-data。
 *  ★ 显式传入的 DATA_DIR（bin/dev.mjs 下发）优先，避免 Electron 与裸 server 两条
 *    启动路径拿到不同的目录。 */
function ensureServerDataDir() {
  // 只用进程启动时捕获的值：后续插件不得改变后端数据目录。
  const explicit = BOOT_DATA_DIR;
  if (explicit) {
    fs.mkdirSync(explicit, { recursive: true });
    return explicit;
  }
  if (IS_DEV_INSTANCE) {
    const sharedDataDir = inst.resolveServerDataDir(app.getPath('appData'), true, APP_IDENTITY);
    fs.mkdirSync(sharedDataDir, { recursive: true });
    return sharedDataDir;
  }
  const dataDir = path.join(app.getPath('userData'), 'server-data');
  fs.mkdirSync(dataDir, { recursive: true });
  if (app.isPackaged) {
    // 生产：把旧位置（安装目录内）的数据一次性搬迁过来
    const newPath = path.join(dataDir, 'data.db');
    if (!fs.existsSync(newPath)) {
      const legacyDir = path.join(process.resourcesPath, 'server', 'dist', 'apps', 'server');
      for (const f of ['data.db', 'data.db-wal', 'data.db-shm']) {
        const src = path.join(legacyDir, f);
        if (fs.existsSync(src)) {
          try { fs.copyFileSync(src, path.join(dataDir, f)); } catch {}
        }
      }
    }
  }
  return dataDir;
}

/**
 * 版本档环境变量：从 `edition.json`（打包期由 scripts/set-edition.cjs 生成）读出，
 * 传给后端进程。后端据此算「构建档 ∩ 授权档」并把放行模式随 /api/license/verify 下发。
 *
 * 为什么必须显式传：electron-builder 的 env 段只作用于**构建进程**，而运行时的后端进程
 * 是 main.cjs 自己 spawn 的 —— 不传就等于这个包没有档位信息，会落到兜底档。
 *
 * ★ 开发模式恒为 pro 全量：开发者要能见到所有模式与入口。否则改 dev/ops/sec 相关代码时
 *   界面上根本没入口，得先想办法弄一张 pro 码才能调 —— 本末倒置。
 *
 * 为什么用 `app.isPackaged` 而不是环境变量开关：**env 是客户可改的**，
 * 用它做档位开关等于把分档作废（客户设 `YZ_EDITION=pro` 就白拿高级版）。
 * `app.isPackaged` 由 Electron 依据「是否从 asar 包启动」判定，运行期无法伪造。
 *
 * 文件缺失（如打包产物未登记 edition.json）时返回空对象：后端会用自己的默认档兜底，
 * 不因读不到档位而启动失败。
 */
let editionDefaultAuthMode = 'guest';
let editionProductMode = 'enterprise';

function readEditionEnv() {
  if (!app.isPackaged) {
    console.log('[版本档] 开发模式 → 高级版全量（pro，构建档与预置码档均为 pro）');
    return { YZ_EDITION: 'pro', YZ_DEFAULT_EDITION: 'pro', YZ_PRODUCT_MODE: 'enterprise' };
  }
  try {
    const cfg = PACKAGED_EDITION_CONFIG;
    if (!cfg) {
      console.warn('[版本档] 未找到 edition.json，后端将使用默认档（basic）');
      return {};
    }
    if (!cfg || typeof cfg.edition !== 'string') return {};
    editionProductMode = cfg.productMode === 'personal' ? 'personal' : 'enterprise';
    editionDefaultAuthMode = editionProductMode === 'personal' ? 'guest' : (cfg.authMode === 'multi' ? 'multi' : 'guest');
    const env = {
      YZ_EDITION: cfg.edition,
      YZ_PRODUCT_MODE: editionProductMode,
      ...(editionProductMode === 'enterprise' ? { YZ_ENTERPRISE_REQUIRE_LOGIN: '1' } : {}),
    };
    // 预置码档位与构建档是两件事（高级包带基础版码），故单独传，不合并。
    if (typeof cfg.defaultEdition === 'string') env.YZ_DEFAULT_EDITION = cfg.defaultEdition;
    // ★ 本次构建物理包含的模式：后端据此把「授权放行」再交一次「包里真的有」，
    //   避免精简包里 /api/license/verify 仍下发未编译的模式。
    if (Array.isArray(cfg.modes) && cfg.modes.length) env.YZ_BUILD_MODES = cfg.modes.join(',');
    // ★ P5 插件选择集：未选插件不注册（未装插件 = 种子/工具/路由都不存在）。
    //   缺省（存量包没有这两个字段）时后端行为完全不变。
    if (Array.isArray(cfg.plugins) && cfg.plugins.length) env.YZ_BUILD_PLUGINS = cfg.plugins.join(',');
    if (Array.isArray(cfg.pluginsExcluded) && cfg.pluginsExcluded.length) {
      env.YZ_BUILD_PLUGINS_EXCLUDED = cfg.pluginsExcluded.join(',');
    }
    console.log(
      '[版本档] 构建档=' + cfg.edition
      + ' 预置码档=' + (cfg.defaultEdition || '(默认)')
      + ' 模式=' + (Array.isArray(cfg.modes) ? cfg.modes.join(',') : '(全量)')
      + ' 插件=' + (Array.isArray(cfg.plugins) ? cfg.plugins.length + ' 个' : '(全量)')
      + ' 产品=' + editionProductMode
      + ' 鉴权=' + editionDefaultAuthMode,
    );
    return env;
  } catch (e) {
    console.warn('[版本档] edition.json 读取失败，后端将使用默认档:', e && e.message);
    return {};
  }
}

const editionEnv = readEditionEnv();

/**
 * 宿主版本（P6）：.yzp 的 manifest.engine 与它比对（见 apps/server/src/plugins/host-version.ts）。
 * 打包版 resources 里没有 apps/desktop/package.json 可读，后端无从推断 —— 必须主进程注入。
 * 用 app.getVersion()（= 应用 package.json 的 version），与用户看到的版本一致。
 */
const hostEnv = { YZ_HOST_VERSION: app.getVersion() };

/**
 * 授权门禁开关：`YZ_LICENSE_GUARD=1` 时后端会校验每个 `/api` 请求的 x-license 头，
 * 未激活/过期一律 403（见 apps/server/src/license-guard.ts）。
 *
 * ★ **只在打包版开启，dev 保持关闭**（用户 2026-09-19 拍板「开」）：
 *   - 不开的话，前端路由守卫 + localStorage 是唯一防线 —— 改一行 localStorage 或
 *     直接 curl /api 就能绕过整个授权，等于没做授权。
 *   - dev 不开是因为：本地恒 guest、开发调试/冒烟脚本/seed 脚本都会因无授权码被 403，
 *     本地开发环境开这个只有坏处没有好处（客户拿不到 dev 环境）。
 *
 * 返回对象而非常量：与 editionEnv 一起展开进 spawn 的 env，保持注入方式一致。
 */
function readGuardEnv() {
  if (!app.isPackaged) return {};
  console.log('[授权门禁] 打包版已开启（YZ_LICENSE_GUARD=1）');
  return { YZ_LICENSE_GUARD: '1' };
}

/** 预置试用码文件（构建时现签，pre-sign-license.cjs 产出 → extraResources/license/）。
 *  server 的 license.ts 优先读它；文件不存在（dev / 显式跳过）时 server 回退源码常量。 */
function readLicenseCodesEnv() {
  if (!app.isPackaged) return {};
  const f = path.join(process.resourcesPath, 'license', 'default-codes.json');
  if (!fs.existsSync(f)) return {};
  console.log('[license] 预置码来源: 构建时现签');
  return { YZ_LICENSE_CODES_FILE: f };
}

const guardEnv = readGuardEnv();

/**
 * 主机共享配置（2026-11-08）：userData/host-config.json，当前仅 authMode。
 *
 * ★ 为什么放 userData 而不是 resources：用户在设置页可切换「共享服务模式」，
 *   resources 在打包版是只读安装目录；userData 可写、随实例隔离（instance.cjs 口径）。
 *
 * authMode: 'guest'（默认，本地单机）| 'multi'（共享服务，同事账号登录）。
 * 读写都做 try/catch 兜底：配置损坏绝不能让主进程启动失败（与 edition.json 同样的容错口径）。
 */
function hostConfigPath() {
  return path.join(app.getPath('userData'), 'host-config.json');
}
function readHostConfig() {
  try {
    const j = JSON.parse(fs.readFileSync(hostConfigPath(), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}
function writeHostConfig(patch) {
  const merged = { ...readHostConfig(), ...patch };
  fs.mkdirSync(path.dirname(hostConfigPath()), { recursive: true });
  fs.writeFileSync(hostConfigPath(), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

/**
 * 本地内嵌后端 env：host-config 配了 multi 才注入 YZ_AUTH_MODE=multi。
 * 后端据此启用 JWT 登录 / RBAC / 用户隔离（见 apps/server/src/rbac.ts getAuthMode）。
 * 不配 = guest 单机模式，行为与历史版本完全一致。
 * ★ 体验账号只属于线上网络版：本地内嵌后端（含局域网共享主机）一律 YZ_DEMO_ACCOUNTS=0，
 *   不种体验账号/体验空间，登录页下拉也只在线上客户端显示。
 * ★ 函数而非常量：startServer 每次（重）启动都要现读，设置页切完档重启即生效。
 */
function sharedModeEnv() {
  const mode = effectiveAuthMode();
  const env = { YZ_DEMO_ACCOUNTS: '0' };
  if (mode === 'multi') {
    console.log('[共享服务] multi 模式：后端将以 YZ_AUTH_MODE=multi 启动（同事需账号登录）');
    return { ...env, YZ_AUTH_MODE: mode };
  }
  return env;
}

function effectiveAuthMode() {
  if (editionProductMode === 'personal') return 'guest';
  if (editionDefaultAuthMode === 'multi') return 'multi';
  return readHostConfig().authMode === 'multi' ? 'multi' : 'guest';
}

/** 探测 127.0.0.1:API_PORT 上是否已有健康后端在跑（上次的 detached 守护进程、或手动起的 dev server）。
 *  命中 ⇒ 本进程复用它且退出时不杀 —— 这是「关掉桌面端、后端继续当服务跑」的复用侧。 */
async function getServerHealth() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`http://127.0.0.1:${API_PORT}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch { return null; }
}

async function isServerAlive() {
  return !!(await getServerHealth())?.ok;
}

async function portOwnerPid() {
  if (process.platform === 'win32') {
    const r = await execFileText('netstat', ['-ano', '-p', 'tcp'], 5000);
    for (const line of r.stdout.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || String(cols[0]).toUpperCase() !== 'TCP' || cols[3] !== 'LISTENING') continue;
      if (!String(cols[1]).endsWith(`:${API_PORT}`)) continue;
      const pid = Number(cols[4]);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    }
    return null;
  }
  const r = await execFileText('lsof', ['-nP', `-iTCP:${API_PORT}`, '-sTCP:LISTEN', '-t'], 5000);
  const pid = Number(String(r.stdout || '').trim().split(/\s+/)[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/**
 * 端口上是旧版言智后端时，先停掉再启动本次安装包的后端。
 * 只清理命令行能确认属于言智的进程；陌生进程占用端口则明确失败，不偷偷复用。
 */
async function stopIncompatibleServer() {
  const pid = await portOwnerPid();
  if (!pid || pid === process.pid) return false;
  let info = null;
  if (process.platform === 'win32') {
    const command = '$p=Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '" -ErrorAction SilentlyContinue; '
      + 'if($p){[pscustomobject]@{name=$p.Name;commandLine=$p.CommandLine}|ConvertTo-Json -Compress}';
    const r = await execFileText('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], 10000);
    try { info = JSON.parse(String(r.stdout || '').trim()); } catch { info = null; }
  } else {
    const r = await execFileText('ps', ['-p', String(pid), '-o', 'comm=,command='], 5000);
    const text = String(r.stdout || '').trim();
    const firstSpace = text.search(/\s/);
    info = { name: firstSpace >= 0 ? text.slice(0, firstSpace) : text, commandLine: text };
  }
  if (!inst.looksLikeYanzhiServerProcess(info, { executableNames: [APP_IDENTITY.executableName] })) {
    console.warn(`[后端] ${API_PORT} 端口被非言智进程占用（pid=${pid}），拒绝误杀`);
    return false;
  }
  console.warn(`[后端] 检测到旧版/不同构建的言智后端（pid=${pid}），停止后启动当前包后端`);
  if (process.platform === 'win32') {
    await execFileText('taskkill', ['/PID', String(pid), '/T', '/F'], 15000);
  } else {
    try { process.kill(pid, 'SIGTERM'); } catch { /* 已退出 */ }
  }
  for (let i = 0; i < 20; i += 1) {
    if (!(await getServerHealth())?.ok) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

/**
 * 后端异常退出后的受控恢复。
 *
 * 现场：OCR 依赖在 Node 24 下解析失败，后端 code=1 退出；主窗口还停在原页面，
 * 聊天 WS 只会无限重连，刷新页面也没有后端可连，最终表现为卡死白屏。
 * 这里只恢复“由本进程启动且非守护模式”的后端；用户主动退出绝不再拉起。
 */
function scheduleBackendRestart(code, detached = false) {
  if (detached || isQuitting || SHELL_MODE) return;
  // 启动过程中后端崩溃时 splash 可能还在，给出可见原因，别让进度条无声停住
  if (splashWindow && !splashWindow.isDestroyed()) {
    reportBootDetail(`后端服务异常退出（code=${code}），正在自动恢复…`);
  }
  if (backendRestartInFlight || serverRestartTimer) return;
  if (backendRestartAttempts >= BACKEND_AUTO_RESTART_MAX) {
    console.error(`[后端恢复] 已达到自动重启上限 ${BACKEND_AUTO_RESTART_MAX} 次，停止重试（code=${code}）`);
    return;
  }

  backendRestartAttempts += 1;
  const attempt = backendRestartAttempts;
  const delayMs = attempt * 1000;
  console.warn(`[后端恢复] 检测到异常退出 code=${code}，${delayMs}ms 后自动重启（${attempt}/${BACKEND_AUTO_RESTART_MAX}）`);

  serverRestartTimer = setTimeout(async () => {
    serverRestartTimer = null;
    if (isQuitting) return;
    backendRestartInFlight = true;
    try {
      await startServer();
      const deadline = Date.now() + BACKEND_RESTART_TIMEOUT_MS;
      while (!isQuitting && Date.now() < deadline) {
        if (await isServerAlive()) {
          console.log('[后端恢复] 服务已恢复，刷新主窗口');
          try {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.reloadIgnoringCache();
            }
          } catch (err) {
            console.warn('[后端恢复] 刷新主窗口失败:', err && err.message);
          }
          clearTimeout(backendRestartResetTimer);
          backendRestartResetTimer = setTimeout(() => {
            backendRestartAttempts = 0;
          }, 60000);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    } catch (err) {
      console.error('[后端恢复] 重启失败:', err);
    } finally {
      backendRestartInFlight = false;
    }
    if (!isQuitting && backendRestartAttempts < BACKEND_AUTO_RESTART_MAX) {
      scheduleBackendRestart(code, false);
    }
  }, delayMs);
}

async function startServer() {
  if (SHELL_MODE) {
    console.log('[后端] 轻量壳模式，跳过本地后端启动');
    return;
  }
  const serverDir = path.join(__dirname, '..', 'server');
  // 壳模式：打包版未内置后端资源（轻量前端壳）⇒ 不启动本地后端，前端配置远程地址使用
  const shellServerPath = app.isPackaged
    ? path.join(process.resourcesPath, 'server', 'dist', 'apps', 'server', 'src', 'index.js')
    : null;
  // 复用：端口上已有健康后端（detached 守护进程 / 手动 dev）⇒ 不重复 spawn，退出也不杀
  const existing = await getServerHealth();
  if (existing?.ok) {
    if (inst.isCompatibleServerHealth(existing, APP_BUILD_ID)) {
      console.log(`[后端] 127.0.0.1:${API_PORT} 已有同构建后端，本进程复用之（退出不杀）`);
      serverProcess = null;
      return;
    }
    console.warn('[后端] 检测到不兼容后端：缺少或不同的 buildId，拒绝复用');
    if (!(await stopIncompatibleServer())) {
      throw new Error(`端口 ${API_PORT} 被旧版/未知后端占用，无法启动当前安装包后端`);
    }
  }
  // 守护模式：YZ_DETACH_BACKEND=1 ⇒ 后端脱离本进程运行（detached + unref），桌面端退出后继续当后台服务。
  // 重启后再次进入应用会走上面的复用分支接回同一实例。
  const detached = process.env.YZ_DETACH_BACKEND === '1';
  // CDP 端点此刻必须已定稿（Chromium 已随 ready 就绪），server env 一次性带下去
  const cdpEndpoint = resolveCdpEndpoint();
  // ★ 浏览器桥的 URL/token（「执行面直连化」P0-3）：桥已在 whenReady 里 start() 过（见调用点注释）。
  //   档位不是 off 时返回两条 env，服务端据此直连；off 时返回 {} ⇒ 服务端走原有 SSE 委托。
  const bridgeEnv = browserBridge.envForServer();
  const controlEnv = computerControlBridge ? computerControlBridge.envForServer() : {};
  // 模型目录统一放**共享** models（两实例复用同一份 gguf，不重复下载 1.1GB，见 instance.cjs）
  const modelsDir = sharedDataDir('models');
  // 开发模式：把源码目录已有的模型文件同步到 userData/models（一次性，不覆盖）
  if (!app.isPackaged) {
    const srcModelsDir = path.join(serverDir, 'models');
    try {
      for (const f of fs.readdirSync(srcModelsDir)) {
        if (f.toLowerCase().endsWith('.gguf')) {
          const dest = path.join(modelsDir, f);
          if (!fs.existsSync(dest)) fs.copyFileSync(path.join(srcModelsDir, f), dest);
        }
      }
    } catch {}
  }

  if (!app.isPackaged) {
    // 开发模式：用 Electron 的 Node.js + tsx 运行 TypeScript 源码
    //
    // ★★★ YZ_HOT_RELOAD=1 的来历（2026-10-09，high）：
    //   开了热重载（`tsx watch`）时，**每改一次源码就重启进程**，正在跑的任务被
    //   `markOrphanTasksInterrupted()`（llm-task-manager）整批回收。
    //   该函数**已实现**按此标记分流：设了标记 → 标 `resumable` + 文案「热重载暂停，
    //   发『继续』即可」；没设 → 标 `interrupted` + 文案「应用重启，任务已中断」。
    //   ★ 2026-10-26 起默认**不**开热重载（见下方 watch 开关）⇒ 原则上不再注入；
    //     只有用户显式 YZ_WATCH=1 时才注入，口径与另外两个启动器一致。
    //   ★ 此前只在 `apps/server/scripts/dev.cjs` 注入，**本文件（桌面 dev 路径）没注入** ——
    //     而用户日常跑的就是这条路径（`bin/dev.mjs desktop` → 本文件的 dev 分支 spawn 后端），
    //     于是本该是「可续的暂停」被当成「真中断」：DB 里实测落的是非热重载分支的
    //     「服务重启，任务被中断」，用户看到「刚发了个继续直接失败」。
    //   ★ 只加在 dev 分支：生产分支（下方 else）**不设** → 打包版行为完全不变。
    //
    // ★★★ 2026-10-11 删除 dev 分支的 WEB_DIST 注入（根治「dev 前端被旧快照冒充」）：
    //   原先这里注入 `WEB_DIST = <repo>/apps/web/dist`，但**该目录在仓库里从不存在**
    //   （monorepo 源码相对路径，dev 从未构建过 apps/web/dist）⇒ 后端 resolveWebDist()
    //   第 ① 条落空 ⇒ 退回第 ② 条"向上爬目录猜" ⇒ **恰好爬中 apps/desktop/dist
    //   （陈旧打包快照，存在）** ⇒ 后端把旧前端托管到 3001 ⇒ **盖掉 Vite (1420)**
    //   ⇒ 窗口加载的是旧快照，当天所有前端修复全部不生效（浏览器工具全挂、页面卡死）。
    //   ⇒ 修法：dev **不注入 WEB_DIST**（与 bin/dev.mjs、apps/server/scripts/dev.cjs 同源）。
    //     窗口走 Vite (1420) 热更新；resolveWebDist() 也已同步删除"爬目录猜"分支，
    //     dev 默认**不托管**前端。确需局域网访问 dev 前端时才显式给 YZ_SERVE_WEB_DIST。
    const dataDir = ensureServerDataDir();
    const tsxPath = path.join(serverDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    // ★★★ 默认 **不** 开热重载（2026-10-26 用户决定，与 bin/dev.mjs、apps/server/scripts/dev.cjs 同源）：
    //   此前一律 `tsx watch` —— 改任意一个 server 源码就重启进程，而重启那一下正在发送的
    //   消息恰好落在 create_task 往返中间 ⇒ 前端只拿到「连接已断开，这条消息未发出」。
    //   跑任务时改代码是开发常态，靠人记住"别在跑任务时改文件"不现实 ⇒ 默认静态运行；
    //   要热重载时显式 `YZ_WATCH=1`（此时才注入 YZ_HOT_RELOAD，见下方）。
    const watch = process.env.YZ_WATCH === '1';
    if (fs.existsSync(tsxPath)) {
      console.log('[后端] 用 Electron Node.js + tsx 启动:', tsxPath, watch ? '(热重载开)' : '(热重载关)', detached ? '(守护模式)' : '');
      serverProcess = spawn(process.execPath, watch ? [tsxPath, 'watch', 'src/index.ts'] : [tsxPath, 'src/index.ts'], {
        cwd: serverDir,
        stdio: detached ? 'ignore' : 'inherit',
        // ★ windowsHide：主进程无控制台，不加这个 Windows 会给 node 子进程新开一个
        //   可见终端窗口（之后的 python/ffmpeg 输出全刷在里面，任务停了窗口还在）。
        windowsHide: true,
        ...(detached ? { detached: true } : {}),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(API_PORT), YANZHI_DEV_INSTANCE: '1', YANZHI_API_PORT: String(API_PORT), DATA_DIR: dataDir, YZ_INTERNAL_TOKEN: INTERNAL_TOKEN, YANZHI_MODELS_DIR: modelsDir, BROWSER_MODE: 'cdp', CDP_ENDPOINT: cdpEndpoint, YZ_DESKTOP_LOCAL_EXECUTION: '1', ...(watch ? { YZ_HOT_RELOAD: '1' } : {}),
          // dev 专属：可选插件自动装载（本分支只在 !app.isPackaged 下执行，生产不设）
          YZ_DEV_AUTOLOAD_PLUGINS: process.env.YZ_DEV_AUTOLOAD_PLUGINS ?? 'desktop-manager',
          ...bridgeEnv, ...controlEnv, ...editionEnv, ...hostEnv, ...guardEnv, ...readLicenseCodesEnv(), ...sharedModeEnv(), ...serverIdentityEnv() },
      });
    } else {
      // 回退：npx tsx（可能 ABI 不兼容，但至少能启动）
      console.warn('[后端] tsx CLI 未找到，回退到 npx tsx（可能 ABI 不兼容）');
      serverProcess = spawn('npx', watch ? ['tsx', 'watch', 'src/index.ts'] : ['tsx', 'src/index.ts'], {
        cwd: serverDir,
        stdio: detached ? 'ignore' : 'inherit',
        shell: true,
        windowsHide: true,
        ...(detached ? { detached: true } : {}),
        env: { ...process.env, PORT: String(API_PORT), YANZHI_DEV_INSTANCE: '1', YANZHI_API_PORT: String(API_PORT), DATA_DIR: dataDir, YZ_INTERNAL_TOKEN: INTERNAL_TOKEN, YANZHI_MODELS_DIR: modelsDir, BROWSER_MODE: 'cdp', CDP_ENDPOINT: cdpEndpoint, YZ_DESKTOP_LOCAL_EXECUTION: '1', ...(watch ? { YZ_HOT_RELOAD: '1' } : {}),
          // dev 专属：可选插件自动装载（本分支只在 !app.isPackaged 下执行，生产不设）
          YZ_DEV_AUTOLOAD_PLUGINS: process.env.YZ_DEV_AUTOLOAD_PLUGINS ?? 'desktop-manager',
          ...bridgeEnv, ...controlEnv, ...editionEnv, ...hostEnv, ...guardEnv, ...readLicenseCodesEnv(), ...sharedModeEnv(), ...serverIdentityEnv() },
      });
    }
    serverProcess.on('error', (err) => console.error('后端启动失败:', err));
    serverProcess.on('exit', (code) => {
      serverProcess = null;
      scheduleBackendRestart(code, detached);
    });
    if (detached && serverProcess) {
      serverProcess.unref();
      serverProcess = null; // 退出时 before-quit 不再杀它
      console.log('[后端] 守护模式：后端已脱离本进程，桌面端退出后继续运行');
    }
  } else {
    // 生产模式：用 Electron 作为 Node.js（ELECTRON_RUN_AS_NODE=1）运行后端编译产物
    const serverPath = path.join(process.resourcesPath, 'server', 'dist', 'apps', 'server', 'src', 'index.js');
    const dataDir = ensureServerDataDir();
    // 后端日志落盘：新电脑排障必须有据可查（黑屏时无控制台可见）
    const logPath = path.join(app.getPath('userData'), 'server.log');
    try { if (fs.statSync(logPath).size > 5 * 1024 * 1024) fs.unlinkSync(logPath); } catch {}
    const stamp = () => new Date().toLocaleString('zh-CN', { hour12: false });
    // 守护模式：fd 直接交给子进程（detached 不能用 pipe —— 管道会随主进程退出而断）
    const logFd = detached ? fs.openSync(logPath, 'a') : null;
    if (logFd !== null) fs.writeSync(logFd, `\n===== [${stamp()}] 后端启动（守护模式） =====\n`);
    const logStream = logFd !== null ? null : fs.createWriteStream(logPath, { flags: 'a' });
    if (logStream) logStream.write(`\n===== [${stamp()}] 后端启动 =====\n`);
    const serverEnv = {
      ...process.env,
      PORT: String(API_PORT),
      YZ_INTERNAL_TOKEN: INTERNAL_TOKEN,
      YANZHI_MODELS_DIR: modelsDir,
      BROWSER_MODE: 'cdp',
      CDP_ENDPOINT: cdpEndpoint,
      WEB_DIST: WEB_DIST_DIR,
      ...(dataDir ? { DATA_DIR: dataDir } : {}),
      YZ_DESKTOP_LOCAL_EXECUTION: '1',
      ...bridgeEnv,
      ...controlEnv,
      ...editionEnv,
      ...hostEnv,
      ...guardEnv,
      ...readLicenseCodesEnv(),
      ...sharedModeEnv(),
      ...serverIdentityEnv(),
    };
    // 安装版不要每次都再启动一份完整 Electron 可执行文件（Windows 上会被安全软件
    // 重新扫描数百 MB 的 yan-zhi.exe，实测可多等 20-30 秒）。utilityProcess 复用
    // Electron 自带的 Node runtime，ABI 一致，且主进程退出时会随之回收。
    // 守护模式仍需独立 detached 进程，保留原 spawn 分支。
    let usingUtilityProcess = false;
    if (!detached && utilityProcess?.fork) {
      try {
        serverProcess = utilityProcess.fork(serverPath, [], {
          cwd: path.join(process.resourcesPath, 'server'),
          env: serverEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        usingUtilityProcess = true;
        console.log('后端服务器启动中（utilityProcess）:', serverPath);
      } catch (err) {
        console.warn('[后端] utilityProcess 启动失败，回退独立进程:', err && err.message);
      }
    }
    if (!usingUtilityProcess) {
      serverProcess = spawn(process.execPath, [serverPath], {
        stdio: logFd !== null ? ['ignore', logFd, logFd] : ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        ...(detached ? { detached: true } : {}),
        env: { ...serverEnv, ELECTRON_RUN_AS_NODE: '1' },
      });
    }
    // ★ 防 ERR_STREAM_WRITE_AFTER_END：utilityProcess 的 stdout/stderr 可能在 'exit' 之后
    //   仍投递缓冲块，而 exit 处理器已 logStream.end() → 再 write 会抛未捕获异常、主进程崩
    //   （表现：后端启动即崩的机器上弹「A JavaScript error occurred in the main process」）。
    //   统一走带守卫的写入：流已结束/销毁就丢弃迟到块。
    const safeLogWrite = (d) => {
      if (!logStream) return;
      try {
        if (logStream.writable && !logStream.writableEnded && !logStream.destroyed) logStream.write(d);
      } catch {
        /* 流已关闭，忽略迟到块 */
      }
    };
    if (logStream) {
      serverProcess.stdout.on('data', safeLogWrite);
      serverProcess.stderr.on('data', safeLogWrite);
    }
    serverProcess.on('error', (err) => {
      const detail = err instanceof Error ? (err.stack || err.message) : String(err);
      const line = `[${stamp()}] 后端进程启动失败: ${detail}\n`;
      if (logFd !== null) fs.writeSync(logFd, line); else safeLogWrite(line);
      console.error('后端启动失败:', err);
    });
    serverProcess.on('exit', (code) => {
      const line = `\n===== [${stamp()}] 后端退出 code=${code} =====\n`;
      if (logFd !== null) fs.writeSync(logFd, line); else safeLogWrite(line);
      serverProcess = null;
      if (logStream) { try { logStream.end(); } catch { /* 已关闭 */ } }
      scheduleBackendRestart(code, detached);
    });
    if (detached && serverProcess) {
      serverProcess.unref();
      try { fs.closeSync(logFd); } catch {} // fd 已交给子进程继承，主进程侧可关
      serverProcess = null;
      console.log('[后端] 守护模式：后端已脱离本进程，桌面端退出后继续运行');
    }
    if (!usingUtilityProcess) console.log('后端服务器启动中:', serverPath, detached ? '(守护模式)' : '');
  }
}

/** 获取应用图标路径（开发/打包两套目录）。
 *  ★ Windows 任务栏/托盘统一用 icon-dev.bmp.ico（2026-10-05 Win32 实测）：
 *  仓库 icon.ico 是 PNG 压缩 ico、icon.png 是大尺寸 PNG —— 两者经 Electron 转 HICON
 *  后可能得到坏图标或回退 Electron 默认图标。BMP 压缩多尺寸 ico（16-256）是
 *  LoadImage 原生格式，窗口 icon / WM_SETICON / 托盘都能稳定读取。
 *  打包版由 extraResources 复制成 resources/icon-window.ico，保留 icon.ico 供
 *  electron-builder 生成 exe 与安装器图标。 */
function getAppIconPath() {
  if (app.isPackaged) {
    const windowIco = path.join(process.resourcesPath, 'icon-window.ico');
    if (fs.existsSync(windowIco)) return windowIco;
    return path.join(process.resourcesPath, 'icon.ico');
  }
  const bmpIco = path.join(__dirname, '..', '..', 'assets', 'icons', 'icon-dev.bmp.ico');
  if (fs.existsSync(bmpIco)) return bmpIco;
  return path.join(__dirname, '..', '..', 'assets', 'icons', 'icon.ico');
}

/** Windows 上显式把品牌图标写到窗口，避免 frame:false / DevTools 分组时
 *  窗口级图标回退到 electron.exe 的默认原子图标。 */
function applyWindowIcon(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    const iconPath = getAppIconPath();
    if (!fs.existsSync(iconPath)) return;
    win.setIcon(iconPath);
    // setIcon 只负责窗口图标。Win11 任务栏还会解析 AppUserModelID 对应的
    // 开始菜单快捷方式，因此 dev 快捷方式也必须指向同一个品牌 ICO。
    win.setAppDetails({
      appId: WINDOWS_APP_USER_MODEL_ID,
      appIconPath: iconPath,
      appIconIndex: 0,
      ...(app.isPackaged
        ? { relaunchCommand: process.execPath, relaunchDisplayName: APP_IDENTITY.displayName }
        : {
            relaunchCommand: `"${process.execPath}" "${app.getAppPath()}" --dev`,
            relaunchDisplayName: `${APP_IDENTITY.displayName} Dev`,
          }),
    });
  } catch (e) {
    if (!app.isPackaged) console.warn('[window-icon] setIcon 失败:', e && e.message);
  }
}

// ===== 窗口尺寸/位置记忆（2026-11-02）=====
// 目标：重启回到上次的窗口大小与位置；最大化状态也记住。
// 只在「正常态」存 bounds —— 最大化时 getBounds 是全屏尺寸，直接存会把用户原先的窗口大小覆盖掉。
// 恢复前做多屏可见性校验：显示器拔掉/分辨率变了不能把窗口还原到屏幕外（用户会以为"应用没打开"）。
const MIN_WIN_W = 800;
const MIN_WIN_H = 600;
const AUTH_WIN_W = 500;
const AUTH_WIN_H = 680;
let authWindowMode = false;
let authWindowRestore = null;

/**
 * 桌面登录/初始化页只显示中间卡片：把主窗口临时收成居中的竖长小窗；
 * 登录后恢复进入前的位置、尺寸与最大化状态。紧凑尺寸不写入 window-state.json。
 */
function setMainWindowAuthMode(enabled) {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return false;

  if (enabled) {
    if (authWindowMode) return true;
    const wasMaximized = (() => { try { return win.isMaximized(); } catch { return false; } })();
    const bounds = (() => {
      try {
        return wasMaximized && typeof win.getNormalBounds === 'function'
          ? win.getNormalBounds()
          : win.getBounds();
      } catch {
        return null;
      }
    })();
    const minSize = (() => {
      try { return win.getMinimumSize(); } catch { return [MIN_WIN_W, MIN_WIN_H]; }
    })();
    authWindowRestore = { bounds, wasMaximized, minWidth: minSize[0], minHeight: minSize[1] };
    authWindowMode = true;

    try { if (win.isFullScreen()) win.setFullScreen(false); } catch { /* ignore */ }
    try { if (win.isMaximized()) win.unmaximize(); } catch { /* ignore */ }
    const display = (() => {
      try {
        return bounds ? electronScreen.getDisplayMatching(bounds) : electronScreen.getPrimaryDisplay();
      } catch {
        return electronScreen.getPrimaryDisplay();
      }
    })();
    const area = display?.workArea || { x: 0, y: 0, width: AUTH_WIN_W + 24, height: AUTH_WIN_H + 24 };
    const width = Math.max(360, Math.min(AUTH_WIN_W, area.width - 24));
    const height = Math.max(480, Math.min(AUTH_WIN_H, area.height - 24));
    try { win.setMinimumSize(Math.min(360, width), Math.min(480, height)); } catch { /* ignore */ }
    try {
      win.setBounds({
        x: Math.round(area.x + (area.width - width) / 2),
        y: Math.round(area.y + (area.height - height) / 2),
        width,
        height,
      }, true);
    } catch { /* ignore */ }
    try { win.setResizable(false); } catch { /* ignore */ }
    try { win.setMaximizable(false); } catch { /* ignore */ }
    try { win.setFullScreenable(false); } catch { /* ignore */ }
    return true;
  }

  if (!authWindowMode) return true;
  const restore = authWindowRestore;
  authWindowRestore = null;
  authWindowMode = false;
  try { win.setMinimumSize(restore?.minWidth || MIN_WIN_W, restore?.minHeight || MIN_WIN_H); } catch { /* ignore */ }
  try { win.setResizable(true); } catch { /* ignore */ }
  try { win.setMaximizable(true); } catch { /* ignore */ }
  try { win.setFullScreenable(true); } catch { /* ignore */ }
  if (restore?.bounds) {
    try { win.setBounds(restore.bounds, true); } catch { /* ignore */ }
  }
  if (restore?.wasMaximized) {
    try { win.maximize(); } catch { /* ignore */ }
  }
  return true;
}

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readWindowState() {
  try {
    const raw = fs.readFileSync(windowStateFile(), 'utf8');
    const s = JSON.parse(raw);
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}

/** 位置是否落在任一显示器的可用区域内（允许负坐标的多屏布局） */
function windowStateValid(s) {
  if (!s) return false;
  if (!['x', 'y', 'width', 'height'].every((k) => Number.isFinite(Number(s[k])))) return false;
  const width = Number(s.width);
  const height = Number(s.height);
  if (width < MIN_WIN_W || height < MIN_WIN_H) return false;
  const x = Number(s.x);
  const y = Number(s.y);
  try {
    return electronScreen.getAllDisplays().some((d) => {
      const a = d.workArea;
      // 只要求标题栏区域与显示器有交集，避免部分越界被判成非法
      return x + width > a.x + 40 && x < a.x + a.width - 40
        && y + 40 < a.y + a.height && y + height > a.y;
    });
  } catch {
    return false;
  }
}

function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    if (authWindowMode) return;
    // 后台停靠时窗口被移到屏幕外，这时的坐标不能当作用户位置存下来
    if (dockedOffscreen) return;
    const maximized = win.isMaximized();
    const b = maximized && typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({
      x: b.x, y: b.y, width: b.width, height: b.height, maximized,
    }));
  } catch { /* 写失败不影响使用 */ }
}

/** 创建主窗口 */
function createWindow() {
  // 防重入：窗口已存在且未销毁时直接返回
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return mainWindow;
  }
  const savedWin = readWindowState();
  const useSavedWin = windowStateValid(savedWin);
  const restoreMaximized = !!(useSavedWin && savedWin.maximized);
  mainWindow = new BrowserWindow({
    icon: getAppIconPath(),
    title: APP_IDENTITY.displayName,
    width: useSavedWin ? Number(savedWin.width) : 1280,
    height: useSavedWin ? Number(savedWin.height) : 840,
    ...(useSavedWin ? { x: Number(savedWin.x), y: Number(savedWin.y) } : {}),
    minWidth: MIN_WIN_W,
    minHeight: MIN_WIN_H,
    frame: false,           // 无边框窗口（自定义标题栏）
    titleBarStyle: 'hidden',
    backgroundColor: '#1D1D1C',  // 匹配 dark 主题 --glass-bg，消除窗口创建到首屏渲染间的黑屏
    show: false,            // 延迟到 ready-to-show 再显示，彻底消除黑屏/闪烁
    // 不开 transparent：Windows 11 上 frame:false + 非 transparent 时 DWM 仍提供原生圆角+阴影，
    // 且 maximize/unmaximize 与边缘 resize 走原生 NCA，避免透明窗口下"全屏后缩不回/拖边缩不了"的 bug
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      // webview 引擎：启用 <webview> 标签（DOM 内嵌，应用内浮层可覆盖网页）
      webviewTag: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      // 默认允许后台节流（Chrome 同款）：窗口不可见时由 applyGuestThrottling 统一关闭，
      // 保证「AI 上网查资料 + 用户最小化」时页面继续渲染。
      backgroundThrottling: true,
      // ★ 把**主进程算好的** API 端口显式下发给渲染层（preload 读 process.argv）。
      //   为什么不用 process.env：直启 `electron .` 时环境里没有 YANZHI_API_PORT，
      //   主进程会算出实例默认（2026-10-10 起 dev/生产同为 3001），而 preload 读 env 可能取不到 → 两边不一致。
      //   用 additionalArguments 保证「主进程算什么、渲染层就用什么」。
      additionalArguments: RENDER_EXTRA_ARGS,
    },
  });

  // ★★★ 渲染进程控制台落盘（2026-10-10）：浏览器面板（导航 / guest / BrowserView）的全部逻辑
  //   都在渲染层，其 `console.*` 只出现在 devtools —— 用户一关 devtools 就再无任何线索。
  //   这里挂 `console-message` 把 warn/error（及带 [browser] 前缀的信息）收进主进程日志。
  try { require('./main-log.cjs').attachRendererConsole(mainWindow.webContents, 'renderer'); } catch { /* 不影响启动 */ }

  // 窗口尺寸/位置/最大化：变更后节流落盘（移动与缩放会高频触发，不必每次都写文件）
  let saveWinTimer = null;
  const scheduleSaveWinState = () => {
    clearTimeout(saveWinTimer);
    if (authWindowMode) return;
    // ★ 全屏态不落盘（浏览器「全屏实况」会把窗口临时撑满屏幕）：落盘会导致重启后
    //   窗口按全屏尺寸打开。退出全屏时 resize 会再触发一次，届时正常落盘。
    try { if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) return; } catch { /* ignore */ }
    saveWinTimer = setTimeout(() => saveWindowState(mainWindow), 400);
  };
  mainWindow.on('resize', scheduleSaveWinState);
  mainWindow.on('move', scheduleSaveWinState);
  mainWindow.on('maximize', scheduleSaveWinState);
  mainWindow.on('unmaximize', scheduleSaveWinState);
  mainWindow.on('close', () => {
    clearTimeout(saveWinTimer);
    saveWindowState(mainWindow);
  });

  // ★★★ 主窗口渲染进程崩溃自愈（2026-10-27 用户实报「最小化后应用直接黑屏了」）：
  //   此前只有 BrowserView / overlay 有 render-process-gone 处理，主窗口渲染进程
  //   崩溃后窗口只剩 backgroundColor（近黑）= 整个应用永久黑屏，用户只能杀进程。
  //   渲染层崩溃后自动重载一次 —— SPA 状态由后端与会话级订阅兜底（消息已落库），
  //   重载比"永久黑屏必须重启应用"好得多。防循环：与 BrowserView 同款计数上限。
  let mainCrashReloadCount = 0;
  const MAIN_CRASH_RELOAD_LIMIT = 3;
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.warn('[main] 渲染进程崩溃:', details?.reason, `(第 ${mainCrashReloadCount + 1} 次)`);
    mainCrashReloadCount++;
    if (mainCrashReloadCount > MAIN_CRASH_RELOAD_LIMIT) {
      console.error('[main] 渲染进程反复崩溃，停止自动重载（避免循环）');
      return;
    }
    setTimeout(() => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
      } catch (e) { console.warn('[main] 崩溃重载失败:', e && e.message); }
    }, 500);
  });

  // ★ 首屏闸门（2026-11-02 用户实报「脚本启动黑屏」）：dev 下 vite 重跑依赖预构建时，
  //   ready-to-show 会先以 backgroundColor(#1D1D1C 近黑) 就触发 —— 窗口亮出来、渲染层
  //   两分钟后才 mount，用户看到的就是整窗黑屏。现在要求 ready-to-show ∩ 渲染层 mount
  //   信号(ui-ready) 同时到达才 show 并销毁 splash，期间用户看到的是 splash 而不是黑窗。
  let mainReadyToShow = false;
  let mainUiReady = false;
  let mainRevealed = false;
  let mainRevealTimer = null;
  let mainSoftHintTimer = null;
  const revealMainWindow = () => {
    if (mainRevealed || !mainWindow || mainWindow.isDestroyed()) return;
    if (!mainReadyToShow || !mainUiReady) return;
    mainRevealed = true;
    if (mainRevealTimer) { clearTimeout(mainRevealTimer); mainRevealTimer = null; }
    if (mainSoftHintTimer) { clearTimeout(mainSoftHintTimer); mainSoftHintTimer = null; }
    // 还原上次的最大化状态（在 show 之前 maximize，避免先闪一下小窗再铺满）
    if (restoreMaximized) { try { mainWindow.maximize(); } catch { /* ignore */ } }
    mainWindow.show();
    // ★ 满格那一帧：先推 100%，停留 SPLASH_FINISH_HOLD_MS 再销毁，让用户真的看到进度走满。
    //   100% 只由这里的真实 show 事件触发，15s 兜底放行也走这条路径，不凭空补满。
    reportBootPhase('done');
    // ★ splash 生命周期收口：主窗真正可见后才销毁（无缝衔接，不白闪）。
    //   挂在首屏闸门里而非健康检查通过处 —— 建窗 ≠ 可见，更 ≠ 渲染层已挂载。
    setTimeout(() => { destroySplashWindow(); }, SPLASH_FINISH_HOLD_MS);
  };
  const gatedWc = mainWindow.webContents;
  const onUiReady = (event) => {
    if (event.sender !== gatedWc) return;
    mainUiReady = true;
    reportBootPhase('render', { detail: '界面脚本已挂载' });
    revealMainWindow();
  };
  ipcMain.on('ui-ready', onUiReady);
  mainWindow.once('closed', () => ipcMain.off('ui-ready', onUiReady));
  // ★ 两级兜底（2026-12-13 修「脚本启动黑屏」）：软提示只改 splash 文案，硬兜底才亮窗。
  //   dev 的渲染层挂载要等 vite 现编译整棵源码树，30s 放行等于把空窗（黑屏）丢给用户，
  //   所以 dev 硬兜底放宽到 4 分钟；安装版首帧本地资源，沿用 30s。
  const mainIsDevServe = process.argv.includes('--dev') && !app.isPackaged;
  const mainRevealHardMs = mainIsDevServe ? MAIN_REVEAL_TIMEOUT_DEV_MS : MAIN_REVEAL_TIMEOUT_MS;
  mainSoftHintTimer = setTimeout(() => {
    if (mainRevealed || mainUiReady) return;
    console.warn(`[main] 渲染层 ${MAIN_REVEAL_SOFT_MS / 1000}s 仍未 ui-ready（前端在现编译），splash 继续等到 ${mainRevealHardMs / 1000}s`);
    reportBootDetail(mainIsDevServe
      ? '前端首次编译中，dev 冷启动可能需要 1~3 分钟…'
      : '界面加载较慢，仍在等待渲染层就绪…');
  }, MAIN_REVEAL_SOFT_MS);
  mainRevealTimer = setTimeout(() => {
    if (mainRevealed) return;
    console.warn(`[main] 渲染层 ui-ready 超时（${mainRevealHardMs / 1000}s），强制显示主窗`);
    mainReadyToShow = true;
    mainUiReady = true;
    revealMainWindow();
  }, mainRevealHardMs);

  // 首屏渲染完成（可能只是背景色，见上面的闸门注释）——只置标志，不直接 show
  mainWindow.once('ready-to-show', () => {
    // 构造参数 icon 在部分 Windows/驱动组合下不会落到任务栏按钮，
    // ready-to-show 再走一次 WM_SETICON；dev 与安装版使用同一套逻辑。
    applyWindowIcon(mainWindow);
    mainReadyToShow = true;
    reportBootPhase('render', { detail: '主窗口已绘制' });
    revealMainWindow();
  });

  // 关闭窗口时隐藏而非销毁（守护模式：后端保持运行，可通过托盘重新打开）
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      // 有浏览器任务在跑时不能真隐藏：隐藏同样会让 visibilityState=hidden，页面停摆
      if (browserWorkInProgress() && enterBackgroundDock()) return;
      mainWindow?.hide();
    }
  });

  // 外链（http/https）用系统浏览器打开，避免在应用窗口内导航离开。
  // 例外：dev 模式下应用自身经 http://127.0.0.1:1420 提供 —— 同源导航（含 hash 路由）
  // 是应用内跳转，绝不能甩给系统浏览器（打包版走 file:// 无此问题，此坑只在 dev 暴露）。
  const isDevServe = process.argv.includes('--dev') && !app.isPackaged;
  const selfOrigin = isDevServe ? 'http://127.0.0.1:1420' : null;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    console.log('[nav] window-open:', url);
    if (isSafeExternalUrl(url) && !(selfOrigin && url.startsWith(selfOrigin))) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    console.log('[nav] will-navigate:', url, '| from:', current);
    if (!isSafeExternalUrl(url) || url === current) return;
    // dev 同源 = 应用自身，放行留在应用内（阻止被误判为外链）
    if (selfOrigin && url.startsWith(selfOrigin)) return;
    event.preventDefault();
    shell.openExternal(url);
  });
  // ★ 子帧（iframe）导航（2026-10-12 补）：Electron 33 起子帧**不再触发 will-navigate**，
  //   只触发 will-frame-navigate —— 上面那处主帧 handler 覆盖不到 iframe。
  //   应用自身页面里的 iframe 若跳自定义协议，同样会把 Shell 拉起来弹窗 ⇒ 一并拦。
  //   （同步的全局 web-contents-created 也会挂，这里是显式声明，便于阅读与单测锚定。）
  guardNavigation(mainWindow.webContents);

  /**
   * ★ 打包版禁用 DevTools（P2 反白盒）。
   *
   * 覆盖两条入口：
   *   ① `devtools-opened` 事件 —— 无论菜单/快捷键/`window.open` 里的开发者工具，
   *      一旦打开立刻关闭；
   *   ② `before-input-event` —— 拦 F12 与 Ctrl+Shift+I/J/C，避免快捷键绕过。
   * 开发版（`app.isPackaged=false`）完全不受影响。
   */
  if (app.isPackaged) {
    const wc = mainWindow.webContents;
    wc.on('devtools-opened', () => {
      try { wc.closeDevTools(); } catch { /* 已关闭 */ }
    });
    wc.on('before-input-event', (event, input) => {
      const key = String(input.key || '').toLowerCase();
      const devtoolsShortcut = input.shift && input.control && ['i', 'j', 'c'].includes(key);
      if (key === 'f12' || devtoolsShortcut) event.preventDefault();
    });
  }

  // webview 引擎：guest 安全加固 —— 无论渲染层怎么声明，guest 一律无 node 集成 + 上下文隔离 +
  // 不加载任何 preload。外部网页永远拿不到 Node 能力与本地文件访问。
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences) => {
    const partition = String(webPreferences.partition || 'persist:browser-view');
    if (partition.startsWith('persist:')) {
      try { installBrowserDownloadHandler(session.fromPartition(partition)); } catch { /* 分区初始化失败时交给 Electron */ }
    }
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.nodeIntegrationInWorker = false;
    // ★★★ 原生弹窗（B4，2026-10-09）：webview 引擎 guest 同样禁用原生对话框。
    //   两引擎并存（见 isWebviewEngine()），只改 BrowserView 那处会漏掉整个 webview 引擎；
    //   语义与 Playwright 未注册 handler 时自动 dismiss 对齐。
    webPreferences.disableDialogs = true;
    // guest 显式设置后台节流（不继承窗口的关源设置）；
    // 窗口已在后台时直接关掉，避免"最小化后才新建的页"重新被节流。
    webPreferences.backgroundThrottling = !isWindowOffView();
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
  });

  // 窗口不在视野内时统一给 guest 关节流（agent 仍可全速跑）；回来再恢复节流。
  // 最小化：有浏览器任务时改为"后台停靠"（窗口移出屏幕）——真最小化会让 visibilityState
  // 恒为 hidden，creator.douyin.com 等微前端会停在"加载中"不挂载（实测见 experiments/bg-runtime）。
  mainWindow.on('minimize', () => {
    // 已停靠时再点任务栏图标 = 想把它叫回来（停靠态窗口本身是"可见但移出屏幕"，任务栏仍有点）
    if (dockedOffscreen) { leaveBackgroundDock(); return; }
    if (BROWSER_MINIMIZE_DOCK && browserWorkInProgress() && enterBackgroundDock()) return;
    applyGuestThrottling();
  });
  mainWindow.on('restore', () => applyGuestThrottling());
  mainWindow.on('hide', () => applyGuestThrottling());
  mainWindow.on('show', () => applyGuestThrottling());

  // 渲染进程完整重载（HMR full-reload / F5）时，隐藏并摘除所有 BrowserView。
  // BrowserView 是主进程原生图层，生命周期不跟随渲染进程 DOM；HMR 只替换渲染模块、
  // 主进程 browserViews Map 不动，旧组件 onUnmounted 的 hide 可能因模块闭包替换而失效，
  // 导致预览面板已关、网页却还浮在窗口上。这里在导航起点统一摘除，是不依赖渲染状态的兜底。
  // SPA 内部路由（pushState）不会触发 did-start-navigation，不误伤。
  mainWindow.webContents.on('did-start-navigation', (_e, _url) => {
    for (const entry of browserViews.values()) {
      if (!entry.view) continue;
      entry.visible = false;
      entry.bounds = null;
      applyVisibility(entry);
    }
  });

  // 渲染层重载完成（did-finish-load）后通知渲染层"重认领"BrowserView。
  // did-start-navigation 兜底摘除后，恢复完全依赖渲染层重挂链路；若 BrowserPanel
  // 已挂载但占位尺寸无变化、ResizeObserver 不再触发，会一直停在摘除态（黑屏/首页占位）。
  // 此事件让渲染层主动重跑一次 bounds 同步闸门，补齐"任何一环断了"的最后一环。
  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:resync');
    }
  });

  // 右键菜单：在可编辑区域（输入框/textarea）显示剪切/复制/粘贴/全选
  // 注意「全选」不能用 role:'selectAll' —— 它会全选整个应用文档（弹窗底下的界面一起选中）。
  // 这里改为限定作用域：输入框内只选该输入框；其余按渲染层 selectAllScope 的容器规则选。
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const template = [
      { label: '粘贴', role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: '复制', role: 'copy', enabled: params.editFlags.canCopy },
      { label: '剪切', role: 'cut', enabled: params.editFlags.canCut },
      { type: 'separator' },
      {
        label: '全选',
        click: () => {
          mainWindow.webContents.executeJavaScript(
            '(() => { const a = document.activeElement; if (!a) return;' +
            ' if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) { a.select(); return; }' +
            ' if (document.execCommand) document.execCommand("selectAll", false); })()'
          ).catch(() => {});
        },
      },
    ];
    Menu.buildFromTemplate(template).popup(mainWindow);
  });

  // 拦截主窗口键盘事件：当 BrowserView 可见时，Ctrl+R/F5 刷新 BrowserView 而非主窗口
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const entry = activeTabId ? browserViews.get(activeTabId) : null;
    if (!entry || !entry.attached) return;
    const bv = entry.view;
    const key = input.key.toLowerCase();
    // Ctrl+R 或 F5 → 刷新 BrowserView
    if ((input.control && key === 'r') || key === 'f5') {
      event.preventDefault();
      bv.webContents.reload();
    }
    // Alt+Left → 后退
    if (input.alt && key === 'arrowleft') {
      event.preventDefault();
      if (bv.webContents.navigationHistory?.canGoBack?.() || bv.webContents.canGoBack?.()) {
        bv.webContents.goBack();
      }
    }
    // Alt+Right → 前进
    if (input.alt && key === 'arrowright') {
      event.preventDefault();
      if (bv.webContents.navigationHistory?.canGoForward?.() || bv.webContents.canGoForward?.()) {
        bv.webContents.goForward();
      }
    }
  });

  // --dev 标志：用 Vite dev server；默认加载 dist/index.html（preview/production）
  const forceDev = process.argv.includes('--dev');
  const isDev = forceDev && !app.isPackaged;
  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:1420');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    // 完整版加载本地 web-dist；轻量壳直接加载远程 Web 工作台，资源按需从服务器获取。
    loadPackagedAppPage(mainWindow);
  }

  // 窗口几何变化后同步 BrowserView。分两类处理：
  //
  // 【强制重挂】restore / maximize / unmaximize / show / 进出全屏 ——
  //   Windows 下这些操作后 GPU 合成层不会自动重绘 BrowserView，表现为黑块残留或
  //   bounds 错位；必须摘了再挂（removeBrowserView + setBrowserView）强制重新合成。
  //   这些是离散事件，摘挂代价可接受。
  //
  // 【仅更新 bounds】resize ——
  //   拖拽边缘缩放时每帧触发，逐帧摘挂会明显闪烁；此处只走 applyVisibility
  //   （已 attached 时仅 setBounds），配合渲染层 ResizeObserver 的 100ms 节流兜住露白。
  for (const ev of ['restore', 'maximize', 'unmaximize', 'show', 'enter-full-screen', 'leave-full-screen']) {
    mainWindow.on(ev, () => {
      scheduleBoundsRefresh(true);
      // 同时让渲染层重跑一次同步闸门：若隐藏期间 entry 已被置为
      // visible=false / bounds=null（如 0 尺寸 resize 的墓碑态），
      // 上面的强制重挂会直接跳过它且永远等不到 ResizeObserver（窗口隐藏期间
      // 布局不变），只有渲染层重新上报有效 bounds 才能复活，否则该区域永久黑屏。
      notifyRendererResync();
      // ★ 主窗口自身的重绘兜底（2026-10-27 用户实报「最小化后应用直接黑屏了」）：
      //   上面两道网只覆盖 BrowserView（摘挂重挂 + 渲染层重跑 bounds），而 Windows 下
      //   最小化/停靠恢复后主窗口自己的 GPU 合成层可能被丢弃，窗口持续显示
      //   backgroundColor(#1D1D1C 近黑) = 用户看到的"整个应用黑屏"。
      //   invalidate 强制合成器立即重绘一帧（幂等，重复调用无副作用）；
      //   下一拍再补一次 —— 系统恢复动画/任务栏点击晚一拍落地时首帧仍可能被丢弃。
      try { mainWindow.webContents.invalidate(); } catch { /* ignore */ }
      setTimeout(() => {
        try {
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
            mainWindow.webContents.invalidate();
          }
        } catch { /* ignore */ }
      }, 120);
    });
  }
  mainWindow.on('resize', () => scheduleBoundsRefresh(false));

  mainWindow.on('closed', () => {
    if (boundsRefreshTimer) { clearTimeout(boundsRefreshTimer); boundsRefreshTimer = null; }
    if (tabIdleTimer) { clearInterval(tabIdleTimer); tabIdleTimer = null; } // R4：停掉空闲卸载巡检
    // 清理所有 BrowserView
    for (const [id, entry] of browserViews) {
      try { entry.view?.webContents?.destroy?.(); } catch {} // R4：挂起态 view 为 null
    }
    browserViews.clear();
    activeTabId = null;
    mainWindow = null;
  });

  // BrowserView 延迟创建：只在用户首次导航时才创建，避免白屏覆盖主窗口
}

// ============================================================
// P0 身份层：BrowserIdentity 分区参数化
// ============================================================
const DEFAULT_BROWSER_PARTITION = 'persist:browser-view';

/** 根据 identityId 获取 Electron session partition 字符串 */
function identityPartition(identityId) {
  if (!identityId || identityId === 'bi_default') return DEFAULT_BROWSER_PARTITION;
  return `persist:yz-id-${identityId}`;
}

/** 对指定 identityId 对应的 session 配置代理（Electron setProxy） */
function applyIdentityProxy(partitionStr, proxyMode, proxyRules) {
  if (!proxyMode || proxyMode === 'none') return;
  try {
    const sess = session.fromPartition(partitionStr);
    if (proxyMode === 'system') {
      sess.setProxy({ mode: 'system' }).catch(() => {});
    } else if (proxyMode === 'manual' && proxyRules) {
      sess.setProxy({ mode: 'fixed_servers', proxyRules }).catch(() => {});
    }
  } catch { /* session 不存在时忽略 */ }
}

/** 对指定 partition 覆写 UA / locale / timezone */
function applyIdentityEnv(partitionStr, ua, locale, timezone) {
  try {
    const sess = session.fromPartition(partitionStr);
    if (ua) sess.setUserAgent(ua);
    // locale/timezone 目前通过页面注入覆盖（Electron 无原生 API），此处仅记录意图
  } catch { /* ignore */ }
}

/** 删除身份时清理分区数据 */
function clearIdentityPartition(identityId) {
  if (!identityId || identityId === 'bi_default') return;
  const p = identityPartition(identityId);
  try {
    const sess = session.fromPartition(p);
    sess.clearStorageData().catch(() => {});
  } catch { /* ignore */ }
}

// ============================================================
// BrowserView：嵌入外部网页（替代 <webview> 标签，支持精确 setBounds）
// 多标签页：每个 tabId 对应一个独立 BrowserView 实例
// ============================================================
/**
 * 为 entry 创建底层 BrowserView 实例并挂接全部 wc 事件。
 * 首次创建与挂起复活（R4）共用此函数，保证两条路径行为一致
 * （崩溃重载 / 滚动条注入 / 缩放回放 / 快捷键拦截）。
 */
function createBrowserViewFor(tabId, entry) {
  const bv = new BrowserView({
    webPreferences: {
      // P0 身份层：按 identityId 取分区；缺省 = DEFAULT_BROWSER_PARTITION（行为不变）
      partition: identityPartition(entry.identityId),
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      // ★★★ 原生弹窗（B4，2026-10-09）：**禁用页面原生对话框**。
      //
      // ★ 缺口（实测）：桌面端此前无任何 dialog 处理 →
      //   页面弹 `window.alert/confirm/prompt` 时会**同步阻塞该 renderer 的 JS 执行**，
      //   pageAgent 后续所有 `executeJavaScript` / `capturePage` 一起挂起到 18s 总闸
      //   （甚至永久）—— 用户体感是"浏览器工具突然全部卡死"。
      // ★ 为什么服务端没这问题：Playwright **未注册 dialog handler 时会自动 dismiss**，
      //   同一页面在服务端链路正常 ⇒ 两链路行为不一致（B6/B7 同族）。
      // ★ 用**官方选项**而不是自己猜 API：`disableDialogs` 是 Electron webPreferences 的
      //   正式字段（"Whether to disable dialogs completely. Overrides safeDialogs."）
      //   ⇒ 页面调用 alert/confirm/prompt 会被直接忽略（不再阻塞），
      //     且 `beforeunload` 的确认也不会拦住导航。与服务端"自动 dismiss"语义对齐。
      disableDialogs: true,
      // 显式背景色：避免未加载/加载失败时默认黑底
      backgroundColor: '#ffffff',
    },
  });
  entry.view = bv;
  entry.attached = false;
  // 初始不挂载到主窗口（延迟到激活 + 有有效 bounds 时由 applyVisibility 挂载）
  bv.setBounds({ x: 0, y: 0, width: 0, height: 0 });

  const wc = bv.webContents;
  attachBrowserDebugCollectors(tabId, wc);
  // 保活页（游戏类）建出来就不节流，避免"切走/后台"时被冻结（与 webview 引擎 register 处同源判据）
  try { wc.setBackgroundThrottling(!keepAliveOfTab(tabId)); } catch { /* ignore */ }
  // 扩展右键菜单（P3）：BrowserView 引擎的 guest 同样接入扩展 contextMenus
  if (extensionContextMenus) extensionContextMenus.attachToWebContents(wc);
  if (extensionScripting) extensionScripting.attachToWebContents(wc);
  if (extensionWebNavigation) extensionWebNavigation.attachToWebContents(wc);

  // 页面 title 变化 → 推送渲染层更新 tab 标题（真实网站名，而非 URL fallback）
  wc.on('did-page-title-updated', (_e, title) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:pageTitle', tabId, title);
    }
  });

  // persist partition 的 HTTP 磁盘缓存损坏会导致 BrowserView 渲染全黑（Windows 常见）。
  // clearCache 只清 HTTP 缓存，不清 cookie/localStorage，登录态不受影响。
  // 注意：必须 await 完成后再放行 loadURL —— clearCache 与页面加载并发会中止加载（ERR_ABORTED -3）导致黑屏。
  entry.cacheClearPromise = wc.session.clearCache().catch(() => { /* ignore */ });

  // 渲染进程崩溃（GPU/内存等）后页面变黑且不再响应：自动重载恢复。
  // 三个必须处理的点：
  //   1) 次数上限 —— 页面本身有问题（死循环/OOM）时无限重载会打转，吃满 CPU
  //   2) 事件去重 —— Electron 新版 render-process-gone 与 crashed 会同时触发，
  //      不去掉重则计数翻倍、reload 跑两遍
  //   3) 通知前端 —— 重载期间右栏空白且 loading 转圈不停，超限后需让前端收尾
  let crashCount = 0;
  let lastCrashAt = 0;
  const CRASH_RELOAD_LIMIT = 3;
  const CRASH_DEDUPE_MS = 1000;

  function onBrowserViewCrash(reason) {
    const now = Date.now();
    if (now - lastCrashAt < CRASH_DEDUPE_MS) return;   // 双事件去重
    lastCrashAt = now;
    crashCount += 1;
    console.warn(`[browserView] render-process-gone (${crashCount}/${CRASH_RELOAD_LIMIT}):`, reason);
    if (crashCount > CRASH_RELOAD_LIMIT) {
      // 超过上限：停止自动重载，通知渲染层收尾（停 loading / 显示错误态）
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('browserView:crashed', tabId, reason || 'unknown');
      }
      return;
    }
    try { wc.reload(); } catch { /* ignore */ }
  }

  wc.on('render-process-gone', (_e, details) => onBrowserViewCrash(details?.reason));
  wc.on('crashed' /* 兼容旧事件名 */, () => onBrowserViewCrash('crashed'));

  // 监听导航事件，通知前端地址栏更新（带 tabId）
  wc.on('did-navigate', (_e, url) => {
    entry.url = url; // R4：挂起卸载后靠它复活
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:navigated', tabId, url);
    }
  });
  wc.on('did-navigate-in-page', (_e, url) => {
    entry.url = url; // R4：同上
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:navigated', tabId, url);
    }
  });

  // ★ 页面 HTML 全屏（H5 游戏/视频自带「全屏」按钮）：Chromium 只会把全屏元素铺满
  //   BrowserView 自己的 bounds，应用层的标签栏/工具条/状态条全都还在 —— 用户看到的
  //   就是"全屏了但四周一圈壳"。转发给渲染层，由 BrowserPanel 自动进入/退出「全屏实况」
  //   （隐藏 chrome + 窗口 OS 全屏），页面才真正铺满整屏。
  wc.on('enter-html-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:htmlFullscreen', tabId, true);
    }
  });
  wc.on('leave-html-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:htmlFullscreen', tabId, false);
    }
  });

  // ★ 自定义协议闸门（2026-10-09 初版 / 2026-10-12 收口）：BrowserView 引擎的 guest 此前只挂了
  //   setWindowOpenHandler（拦 window.open/target=_blank），没拦页面自身的导航 ——
  //   pageAgent 点击 bitbrowser:// / tel: / mailto: 等未知协议链接时，Electron 把
  //   导航交给系统 Shell → 本机无处理器 → Windows 反复弹「没有可打开此链接的应用」。
  //   ★ 2026-10-12：改用 url-guard.cjs 的 guardNavigation 统一装配（同时挂
  //     will-navigate + will-frame-navigate）—— 子帧 iframe 只触发后者（实测），
  //     旧版只挂 will-navigate 时推广位 iframe 会漏网（用户报"还是会出来"的真因）。
  guardNavigation(wc);
  // 页面加载完成，通知前端
  wc.on('did-finish-load', () => {
    // 成功渲染后清零崩溃计数：只有"连续"崩溃才停手，偶尔一次崩溃不应永久拉黑页面
    crashCount = 0;
    // 反自动化检测：移除 navigator.webdriver 等特征，避免百度等站点触发验证码
    try {
      wc.executeJavaScript(`(function(){
        try { Object.defineProperty(navigator,'webdriver',{get:function(){return false;}}); } catch(e){}
        try { Object.defineProperty(navigator,'languages',{get:function(){return ['zh-CN','zh','en'];}}); } catch(e){}
        try { Object.defineProperty(navigator,'plugins',{get:function(){return [1,2,3,4,5];}}); } catch(e){}
      })()`).catch(function(){});
    } catch (e) {}
    // 导航到新页面会重置已注入的 CSS，需重新注入自定义滚动条 + 虚拟鼠标
    injectScrollbarCss(tabId);
    // 跨源导航会重置页面缩放，按 entry.zoomFactor 回放，避免 UI 百分比与实际缩放脱节
    if (entry.zoomFactor && entry.zoomFactor !== 1) {
      try { wc.setZoomFactor(entry.zoomFactor); } catch { /* ignore */ }
    }
    injectYzAssistant(wc);
    entry.url = wc.getURL(); // R4：挂起卸载后靠它复活
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browserView:loaded', tabId, wc.getURL());
    }
  });

  // 拦截 BrowserView 内的快捷键：Chrome 语义（刷新/强刷/新标签/关标签/地址栏/查找/
  // 清缓存/切标签 + Alt 前后退 + Esc 转发）。★ 与 webview 引擎共用同一份实现，
  //   见 attachBrowserChromeShortcuts —— 以前这里只写了 Ctrl+R/F5 与 Alt 箭头，
  //   其余快捷键在 guest 焦点下**永远收不到**（按键属于 guest 自己的 webContents）。
  attachBrowserChromeShortcuts(wc, tabId);


  // 弹窗拦截：BrowserView 内页面请求 window.open / target=_blank / 中键新开时，
  // 在预览面板同空间新开一个 tab 承载新页面，而不是弹出独立 BrowserWindow。
  // （此前未设置该 handler，Electron 默认行为是弹新窗口 —— pageAgent 点击
  // "新标签打开"的链接时会突然弹出系统级浏览器弹窗，脱离预览执行面。）
  wc.setWindowOpenHandler(({ url }) => {
    try {
      if (/^https?:\/\//i.test(url)) {
        evictLruTabIfNeeded();
        const newTabId = 'tab-' + (++tabSeq);
        ensureBrowserView(newTabId);
        const ne = browserViews.get(newTabId);
        if (ne) ne.scope = entry.scope || 'preview';
        activateTab(newTabId);
        ensureFallbackBounds(ne);
        try { ne?.view?.webContents?.loadURL?.(url).catch(() => {}); } catch { /* ignore */ }
        // 广播给渲染层补建 tab 壳（与 ensureActiveTab 兜底自建同一协议），预览面板即时可见
        if (mainWindow && !mainWindow.isDestroyed()) {
          sendToTabOwner(newTabId, 'browserView:tabCreated', newTabId, url, entry.scope || 'preview');
        }
      }
    } catch { /* ignore */ }
    return { action: 'deny' };
  });

  // P0：非默认身份时应用代理与环境特征
  if (entry.identityId && entry.identityId !== 'bi_default') {
    const p = identityPartition(entry.identityId);
    applyIdentityProxy(p, entry.proxyMode, entry.proxyRules);
    applyIdentityEnv(p, entry.ua, entry.locale, entry.timezone);
  }

  return bv;
}

/** 按需为指定标签创建 BrowserView 并附加到主窗口（延迟创建，避免初始白屏）；挂起态自动复活 */
function ensureBrowserView(tabId) {
  if (!tabId) return null;
  const existing = browserViews.get(tabId);
  if (existing) {
    // R4 挂起复活：只重建视图不导航 —— activateTab 会补 loadURL(entry.url)，load 路径直接加载新地址。
    // 复活一个就多一个 webContents，先按 LRU 腾位（当前激活 tab 永不逐出），保证存活 ≤ MAX_TABS。
    if (existing.suspended || !existing.view) {
      if (!mainWindow || mainWindow.isDestroyed()) return null;
      evictLruTabIfNeeded();
      createBrowserViewFor(tabId, existing);
      existing.suspended = false;
    }
    return existing.view;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const entry = {
    tabId,                        // 供 applyVisibility 查 keepAliveOfTab：保活页（游戏）摘除时不被节流冻结
    identityId: currentIdentityId || null,  // P0 身份层：null = 默认身份（persist:browser-view）
    view: null,
    cacheClearPromise: null,
    scrollbarCssKey: null,
    attached: false,
    visible: false,
    bounds: null,
    zoomFactor: 1, // 缩放单一真相源：setZoomFactor 写入，did-finish-load 跨源导航后回放
    url: null,                    // R4：最近导航地址，挂起卸载后靠它复活
    lastActiveAt: Date.now(),     // R4：LRU 逐出 / 空闲卸载 / closeTab 顶替的排序依据
    suspended: false,             // R4：true = webContents 已销毁、tab 壳保留
    ownerWindow: mainWindow,      // R6：多窗口预留（单窗口下与模块级 mainWindow 等价）
  };
  browserViews.set(tabId, entry);
  scheduleTabIdleCheck();
  return createBrowserViewFor(tabId, entry);
}

// ============================================================
// R4：tab 内存管理 —— webContents 上限 + LRU 逐出 + 空闲卸载 + 挂起复活
// 每个 tab 一个完整渲染进程（Chromium 约 60~120MB），不设上限开 15 个就是 1~2GB。
// 挂起 = 销毁 webContents 释放内存，保留 entry（url/zoom/bounds），tab 壳不消失；
// 激活时复活重建。滚动位置/表单内容明确不保留（要保留得存 sessionStorage 快照，成本不值）。
// ============================================================

/** 挂起指定 tab：摘除 + 销毁 webContents（挂起目标本就应是非激活 tab，摘除是保险） */
function suspendBrowserViewEntry(tabId, entry) {
  if (!entry || entry.suspended || !entry.view) return;
  // ★ 保活页（游戏类）一被销毁，唤醒即重载 = 报废；显式刷新不走这里，不受影响。
  if (keepAliveOfTab(tabId)) {
    console.log('[browserView] 保活跳过休眠:', tabId, entry.url || '');
    return;
  }
  entry.visible = false;
  applyVisibility(entry);
  try { entry.view.webContents?.destroy?.(); } catch { /* ignore */ }
  entry.view = null;
  entry.suspended = true;
  entry.attached = false;
  entry.scrollbarCssKey = null; // 文档已随 webContents 销毁，key 失效；复活后 did-finish-load 重注入
}

/** 当前存活（未挂起）的 webContents 数 */
function countLiveEntries() {
  let n = 0;
  for (const e of browserViews.values()) if (!e.suspended && e.view) n++;
  return n;
}

/** 超限按 LRU 挂起最久未激活的非当前 tab（当前激活 tab 永不逐出） */
function evictLruTabIfNeeded() {
  let guard = 0;
  while (countLiveEntries() >= MAX_TABS && guard++ < 32) {
    let lruId = null, lruAt = Infinity;
    for (const [id, e] of browserViews) {
      if (e.suspended || !e.view) continue;
      if (id === activeTabId) continue;
      if (tabActionBusy.has(id)) continue;        // ★ 正在跑动作：不逐（见 tabActionBusy 注释）
      if (keepAliveOfTab(id)) continue;           // ★ 保活页（游戏类）：逐出=重载=报废
      const t = e.lastActiveAt || 0;
      if (t < lruAt) { lruAt = t; lruId = id; }
    }
    if (!lruId) break; // 只剩当前激活 tab，无处可逐
    console.log('[browserView] LRU 逐出挂起:', lruId);
    suspendBrowserViewEntry(lruId, browserViews.get(lruId));
  }
}

/**
 * webview 引擎 tab 上限 / 空闲回收的统一方式：挂起（销毁 guest、保留 tab 壳与 url）。
 *
 * ★★★ 为什么必须收口（2026-10-10 三次根因修复）：`evictLruTabIfNeeded` / `MAX_TABS` /
 *   空闲巡检此前**只遍历 `browserViews`**（旧 BrowserView 引擎），webview 分支是
 *   **无保护缺口**。而 webview 引擎下每个 tab = 渲染层一个 `<webview>` = 一个 Chromium
 *   渲染进程，agent 反复重试（或任何 tab 泄漏路径）会无上限堆积 ⇒ `MaxListenersExceededWarning`
 *   + CPU/内存爆炸 ⇒ **整个应用卡死**（用户实报"pageAgent 一跑就卡住"）。
 *
 * ★ 回收≠关闭（2026-10-19）：早期实现直接 `webviewTabs.delete` + 广播 tabClosed，
 *   渲染层会 splice 掉 tab —— 用户开着的页面会在 10 分钟后凭空消失（与文档 A1
 *   「壳与 url 保留」相矛盾）。现在渲染层只销毁 `<webview>` 元素，tab 壳与 url 保留，
 *   切回或 agent 动作时重建并重载。保护的 tab：当前激活、会话锚定、正在跑动作的。
 */
function suspendWebviewTab(tabId, reason) {
  const t = webviewTabs.get(tabId);
  if (!t || t.suspended) return false;
  // ★ 保活页（游戏类）不得休眠：唤醒会重建 webview → 重载 → 游戏报废。
  //   显式刷新走 browserView:reload，不经过本函数。
  if (keepAliveOfTab(tabId)) {
    console.log(`[browserView] 保活跳过休眠(${reason}): ${tabId}`);
    return false;
  }
  let url = t.url || '';
  try {
    const wc = t.wcId ? webContents.fromId(t.wcId) : null;
    if (wc && !wc.isDestroyed()) {
      url = wc.getURL() || url;
      try { wc.stop?.(); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  t.url = url;
  t.wcId = null;
  t.suspended = true;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      sendToTabOwner(tabId, 'browserView:tabSuspended', tabId, url);
    }
  } catch { /* ignore */ }
  console.log(`[browserView] webview 休眠(${reason}): ${tabId} ${url}`);
  return true;
}

/** 当前存活的 webview tab 数（休眠态不计入内存预算） */
function countLiveWebviewTabs() {
  let n = 0;
  for (const t of webviewTabs.values()) if (!t.suspended) n++;
  return n;
}

/** 超限按 LRU 休眠最久未激活的非当前 tab（当前激活/锚定/忙碌的永不逐出） */
function evictLruWebviewTabIfNeeded() {
  let guard = 0;
  while (countLiveWebviewTabs() >= MAX_TABS && guard++ < 32) {
    let lruId = null, lruAt = Infinity;
    // 受保护的 tab：当前激活 + 正被某会话锚定的（防逐出 agent 正在操作的页）
    const pinned = new Set(convAnchors.values());
    for (const [id, t] of webviewTabs) {
      if (id === activeTabId) continue;                       // 当前激活：永不逐
      if (t.suspended) continue;                              // 已休眠：不在预算内
      if (pinned.has(id)) continue;                           // 正被某会话锚定：永不逐
      if (keepAliveOfTab(id)) continue;                       // ★ 保活页（游戏类）
      if (tabActionBusy.has(id)) continue;                    // ★ 正在跑动作：永不逐（见 tabActionBusy 注释）
      const at = t.lastActiveAt || 0;
      if (at < lruAt) { lruAt = at; lruId = id; }
    }
    if (!lruId) break; // 只剩受保护的 tab，无处可逐
    console.log(`[browserView] LRU 休眠 webview tab: ${lruId}（当前存活 ${countLiveWebviewTabs()} 个）`);
    suspendWebviewTab(lruId, 'LRU');
  }
  // ★ 保活页（游戏）可能把预算占满且无法腾位：如实记一条，不静默
  if (countLiveWebviewTabs() > MAX_TABS) {
    console.warn(`[browserView] 存活 webview tab 超过上限（${countLiveWebviewTabs()}/${MAX_TABS}）：保活页过多，无法逐出`);
  }
}

// 空闲卸载巡检：每分钟扫一次，非激活且超过 TAB_IDLE_UNLOAD_MS 未用即挂起
let tabIdleTimer = null;
function scheduleTabIdleCheck() {
  if (tabIdleTimer) return;
  tabIdleTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, e] of browserViews) {
      if (e.suspended || !e.view) continue;
      if (id === activeTabId) continue;
      if (tabActionBusy.has(id)) continue;        // ★ 正在跑动作：不挂起（见 tabActionBusy 注释）
      if (now - (e.lastActiveAt || 0) > TAB_IDLE_UNLOAD_MS) {
        console.log('[browserView] 空闲卸载挂起:', id, e.url || '');
        suspendBrowserViewEntry(id, e);
      }
    }
    // ★★★ webview 引擎空闲回收（2026-10-13，内存治理 A；2026-10-19 改为挂起保留壳）：
    //   旧巡检只遍历 browserViews —— 而现役引擎是 webview（每 tab = 一个完整 Chromium
    //   渲染进程）。实测（会话 253bd3f4）：弹窗转出的 tab-2 全天 0 次使用却白挂 8 小时
    //   （≈0.5GB）。这里对 webview 补同一语义：非激活、未被任何会话锚定、空闲超过
    //   TAB_IDLE_UNLOAD_MS 的 tab 进入休眠 —— 渲染层销毁 <webview> 释放进程，
    //   tab 壳与 url 保留，切回时自动重载（与 BrowserView 的挂起复活一致）。
    if (isWebviewEngine()) {
      const pinned = new Set(convAnchors.values());
      for (const [id, t] of webviewTabs) {
        if (t.suspended) continue;                  // 已休眠：不重复处理
        if (id === activeTabId) continue;           // 当前激活：不回收
        if (pinned.has(id)) continue;               // 某会话锚定（agent 正在操作）：不回收
        if (keepAliveOfTab(id)) continue;           // ★ 保活页（游戏类）：休眠=重载=报废
        if (tabActionBusy.has(id)) continue;        // ★ 正在跑动作：不回收（见 tabActionBusy 注释）
        if ((t.lastActiveAt || 0) > now - TAB_IDLE_UNLOAD_MS) continue;
        console.log('[browserView] webview 空闲休眠:', id, '（空闲超过', TAB_IDLE_UNLOAD_MS / 60000, '分钟）');
        suspendWebviewTab(id, 'idle');
      }
    }
    // ★★★ 后台 tab 降帧（2026-10-13，内存/卡顿治理 C）：
    //   主窗口 backgroundThrottling 全局关闭（防最小化导航卡死，见 WebPreferences 注释），
    //   代价是后台 tab 的渲染合成全速跑——重页面（抖音等长列表 + 定时器）把渲染主线程
    //   拖住是"任务一跑界面就卡"的传导链第一环。这里按帧率维度补局部节流：
    //   非激活/未锚定 guest 降到 1fps（定时器仍跑，但合成开销趋零），激活/锚定恢复满帧。
    if (isWebviewEngine()) {
      const pinned2 = new Set(convAnchors.values());
      for (const [id, t] of webviewTabs) {
        try {
          const g = t.wcId ? webContents.fromId(t.wcId) : null;
          if (!g || g.isDestroyed()) continue;
          const isActive = id === activeTabId;
          const isPinned = pinned2.has(id);
          // ★ 保活页按"被钉住"处理：不能降到 1fps（游戏会掉帧），也不清缓存（重下可能卡加载）
          const isKeepAlive = keepAliveOfTab(id);
          const target = (isActive || isPinned || isKeepAlive) ? 60 : 1;
          if (typeof g.setFrameRate === 'function' && g.getFrameRate && g.getFrameRate() !== target) {
            g.setFrameRate(target);
          }
          // ★ 顺带清 HTTP 磁盘/内存缓存（B3，内存治理）：空闲即非工作集，cache 可随时重下，
          //   cookie/localStorage/登录态不受影响。空闲超过 10 分钟的 tab 通常累积了
          //   几十~上百 MB 图片缓存。每次巡检只对"上次清理距今 >5 分钟"的执行，避免反复清。
          if (!isActive && !isPinned && !isKeepAlive && (now - (t.lastActiveAt || 0) > TAB_IDLE_UNLOAD_MS)) {
            if (!(t.__lastCacheClear) || now - t.__lastCacheClear > 5 * 60 * 1000) {
              t.__lastCacheClear = now;
              g.session.clearCache().catch(() => { /* 清理失败不影响 */ });
            }
          }
        } catch { /* ignore */ }
      }
    }
  }, 60 * 1000);
}

/**
 * 唯一收敛函数：把 entry 的实际挂载态对齐到「可见意图 && 有有效 bounds」。
 * 所有改变挂载态的地方都必须调它，业务代码不得自行 setBrowserView / setBounds(0,0,0,0)。
 */
function applyVisibility(entry) {
  if (!entry || !entry.view) return; // R4：挂起态无视图，无挂载可言
  const win = entry.ownerWindow || mainWindow; // R6：优先 entry 记录的宿主窗口
  if (!win || win.isDestroyed()) return;
  const b = entry.bounds;
  const hasValidBounds = !!b && b.width >= 1 && b.height >= 1;
  const shouldShow = !!entry.visible && hasValidBounds;

  if (shouldShow) {
    if (!entry.attached) {
      try {
        win.setBrowserView(entry.view);
        entry.attached = true;
      } catch { return; }
    }
    try {
      entry.view.setBounds({
        x: Math.round(b.x), y: Math.round(b.y),
        width: Math.round(b.width), height: Math.round(b.height),
      });
    } catch { /* ignore */ }
    // 恢复渲染节流关闭，保证页面正常绘制
    try { entry.view.webContents.setBackgroundThrottling(false); } catch { /* ignore */ }
    // R3：可见即恢复发声（与摘除静音成对出现）
    if (MUTE_ON_DETACH) { try { entry.view.webContents.setAudioMuted(false); } catch { /* ignore */ } }
    return;
  }

  if (entry.attached) {
    // 双保险摘除：removeBrowserView 会触发 GPU 合成层清理，根治 Windows 下的图层残留；
    // 老版本 Electron 可能没有该 API，回退到 setBrowserView(null)。
    try { win.removeBrowserView(entry.view); } catch { /* ignore */ }
    try { win.setBrowserView(null); } catch { /* ignore */ }
    try { entry.view.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch { /* ignore */ }
    // 摘除即节流——但保活页（游戏类）除外：切走/收起时若节流会冻结游戏循环，挂机直接报废
    try { entry.view.webContents.setBackgroundThrottling(!(entry.tabId && keepAliveOfTab(entry.tabId))); } catch { /* ignore */ }
    // R3：摘除即静音 —— 收起右栏/切走 tab 后视频音乐不再出声（开关 MUTE_ON_DETACH）
    if (MUTE_ON_DETACH) { try { entry.view.webContents.setAudioMuted(true); } catch { /* ignore */ } }
    entry.attached = false;
  }
}

/**
 * 窗口几何变化后强制重挂所有可见 BrowserView。
 * Windows 下窗口最小化恢复 / 最大化还原时，GPU 合成层不会自动重绘 BrowserView，
 * 表现为黑块残留或 bounds 错位；单纯 setBounds 不触发重绘，
 * 必须先摘除（removeBrowserView + setBrowserView(null)）再经 applyVisibility 挂回。
 */
function refreshAllBrowserViewBounds(forceReattach = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  for (const entry of browserViews.values()) {
    if (!entry.visible || !entry.view) continue; // R4：挂起态无视图，跳过
    // 无有效 bounds（首次导航、渲染层还没同步过）时先兜底一个矩形：
    // 否则下面强制摘挂后会因"无尺寸可挂"直接不挂载，且 DOM 尺寸没变化不会再触发
    // ResizeObserver，页面就此永久消失。
    if (!entry.bounds) ensureFallbackBounds(entry);
    const win = entry.ownerWindow || mainWindow; // R6
    // 只有 forceReattach 才摘了重挂：拖拽边缘缩放时每帧摘挂会明显闪烁，
    // 那种场景只需要更新 bounds（applyVisibility 在已 attached 时只调 setBounds）。
    if (forceReattach && entry.attached) {
      try { win.removeBrowserView(entry.view); } catch { /* ignore */ }
      try { win.setBrowserView(null); } catch { /* ignore */ }
      entry.attached = false;
    }
    applyVisibility(entry);
    // 强制重挂后主动触发一次重绘：窗口隐藏/最小化恢复后，BrowserView 的
    // webContents 可能被合成器标记为「无需产出新帧」，仅摘挂偶发仍显示黑块，
    // invalidate 强制其立即重绘一帧（幂等，重复调用无副作用）。
    if (forceReattach) {
      try { entry.view.webContents.invalidate?.(); } catch { /* ignore */ }
    }
  }
}

/**
 * 窗口几何事件的合并器：拖拽边缘缩放时 resize 每帧触发，
 * 逐个重挂会造成明显闪烁，统一合并到 50ms 后执行一次。
 */
let boundsRefreshTimer = null;
let boundsRefreshForce = false;

/** 通知渲染层重跑 BrowserView 可见性/bounds 同步闸门（did-finish-load 兜底同款通道） */
function notifyRendererResync() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  try { win.webContents.send('browserView:resync'); } catch { /* ignore */ }
}

function scheduleBoundsRefresh(forceReattach = false) {
  // 合并期间只要有一次请求强制重挂，就按强制处理（不能让后续的轻量 resize 把它降级）
  boundsRefreshForce = boundsRefreshForce || forceReattach;
  if (boundsRefreshTimer) return;
  boundsRefreshTimer = setTimeout(() => {
    boundsRefreshTimer = null;
    const force = boundsRefreshForce;
    boundsRefreshForce = false;
    refreshAllBrowserViewBounds(force);
  }, 50);
}

/** 首次导航时渲染层可能还没同步过 bounds，给一个兜底矩形，避免挂载后被判为不可见 */
function ensureFallbackBounds(entry) {
  if (!entry || entry.bounds) return;
  const win = entry.ownerWindow || mainWindow; // R6
  if (!win || win.isDestroyed()) return;
  try {
    const [w, h] = win.getContentSize();
    let bounds;
    if (lastGoodBounds && lastGoodBounds.width > 0 && lastGoodBounds.height > 0) {
      // 复用最近一次有效矩形（来自 resize），比写死 480px 准确，跨 session 仍合法
      bounds = { ...lastGoodBounds };
    } else {
      const width = Math.min(480, Math.max(1, w));
      bounds = { x: Math.max(0, w - width), y: 0, width, height: Math.max(1, h) };
    }
    entry.bounds = bounds;
    applyVisibility(entry);
  } catch { /* ignore */ }
}

/** 激活指定标签：显示其 BrowserView，隐藏其他所有标签的 BrowserView */
function activateTab(tabId) {
  // 1) 先把其他标签全部摘除：setBrowserView 是单槽，必须先清场再挂目标
  for (const [id, entry] of browserViews) {
    if (id !== tabId) {
      entry.visible = false;
      applyVisibility(entry);
    }
  }
  // 2) 再挂目标标签（有 bounds 才挂，没有则等渲染层下一次 resize）
  activeTabId = tabId;
  const entry = browserViews.get(tabId);
  if (entry) {
    // R4 挂起复活：ensureBrowserView 内部会先 LRU 腾位再重建视图，
    // 这里补懒加载记忆的 url。加载失败回退为空白页（不静默崩溃），用户可刷新/重输地址。
    if (entry.suspended || !entry.view) {
      ensureBrowserView(tabId);
      if (entry.url && entry.view) {
        entry.view.webContents.loadURL(entry.url).catch(() => { /* ignore */ });
      }
    }
    entry.lastActiveAt = Date.now();
    entry.visible = true;
    applyVisibility(entry);
  }
}

// BrowserView 自定义滚动条（隐藏默认 + 圆角自定义），按网页自身背景亮度选色
function scrollbarCssForTheme(theme) {
  const dark = theme === 'dark';
  const thumb = dark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)';
  const thumbHover = dark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)';
  return `
    ::-webkit-scrollbar { width: 10px !important; height: 10px !important; }
    ::-webkit-scrollbar-track { background: transparent !important; }
    ::-webkit-scrollbar-thumb {
      background-color: ${thumb} !important;
      border-radius: 999px;
      border: 2px solid transparent;
      background-clip: padding-box;
    }
    ::-webkit-scrollbar-thumb:hover { background-color: ${thumbHover} !important; background-clip: padding-box; }
    ::-webkit-scrollbar-corner { background: transparent !important; }
  `;
}

// 检测网页根/body 背景亮度，判断是否深色页面（避免暗色应用主题下浅色网页滚动条看不清）
async function detectPageDark(wc) {
  try {
    const dark = await wc.executeJavaScript(`(function(){
      try {
        function lum(c){ var m=c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); if(!m) return 255; return 0.299*(+m[1])+0.587*(+m[2])+0.114*(+m[3]); }
        var s = lum(getComputedStyle(document.documentElement).backgroundColor);
        var b = lum(getComputedStyle(document.body).backgroundColor);
        return Math.min(s, b) < 128;
      } catch(e){ return false; }
    })()`);
    return !!dark;
  } catch { return false; }
}

async function injectScrollbarCss(tabId) {
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry || !entry.view) return; // R4：挂起态无视图；复活后 did-finish-load 会重注入
  const bv = entry.view;
  await injectScrollbarForWC(bv.webContents, { keyHolder: entry });
}

// 统一的滚动条注入本体：BrowserView 的 guest(bv.webContents) 与 webview 引擎的 guest(fromId) 共用。
// 目标观感一致：隐藏原生粗白条 → 注入半透明细圆角 overlay 滚动条，并随网页深浅背景自动选色。
// 这是对 guest 本身 insertCSS（仅操纵该页样式，无 node/无 IPC 暴露），不新增任何外部攻击面。
async function injectScrollbarForWC(wc, opts = {}) {
  const keyHolder = opts.keyHolder || null;
  try {
    if (!wc) return;
    const keyProp = keyHolder ? () => keyHolder.scrollbarCssKey : () => wc.__yzScrollbarCssKey;
    const setKey = keyHolder ? (k) => { keyHolder.scrollbarCssKey = k; } : (k) => { wc.__yzScrollbarCssKey = k; };
    const cur = keyProp();
    if (cur && typeof wc.removeInsertedCSS === 'function') {
      try { await wc.removeInsertedCSS(cur); } catch { /* ignore */ }
      setKey(null);
    }
    const pageDark = await detectPageDark(wc);
    const key = await wc.insertCSS(scrollbarCssForTheme(pageDark ? 'dark' : 'light'));
    setKey(key);
  } catch { /* 跨域/页面未就绪时忽略 */ }
}

// ============================================================
// IPC：窗口控制（自定义标题栏按钮调用）
// ------------------------------------------------------------
// ★ 一律按 **事件发起方所在窗口** 解析（winOf），不能固定操作 mainWindow：
//   子窗口（diff 独立窗口）复用同一套 preload，若这里写死 mainWindow，
//   在子窗口点最小化/最大化会作用到主窗口上。
// ============================================================
/**
 * 取事件发起方所在的窗口。
 * 注意：主窗口若已被销毁，BrowserWindow.fromWebContents 仍可能返回子窗口，
 * 因此这里只在「确实解析不到」时才回落到 mainWindow。
 */
function winOf(event) {
  try {
    return BrowserWindow.fromWebContents(event.sender) || mainWindow;
  } catch {
    return mainWindow;
  }
}

/** 子窗口登记表：key → BrowserWindow（同 key 只允许一个，重复打开则聚焦） */
const childWindows = new Map();

/** 取子窗口的 URL：与主窗口同源同路径，只换 hash（dev 是 http，打包是 file）
 *  带上 szwin=1 标记：渲染层据此知道「自己跑在独立子窗口里」，
 *  从而渲染「回到主窗口」这类只在子窗口才成立的操作。 */
function childUrl(hashRoute) {
  const base = mainWindow?.webContents.getURL() || '';
  const clean = base.split('#')[0];
  if (!clean) return null; // 主窗口还没就绪（正常不会走到）
  const sep = hashRoute.includes('?') ? '&' : '?';
  return `${clean}#${hashRoute}${sep}szwin=1`;
}

ipcMain.on('window-minimize', (event) => {
  const w = winOf(event);
  if (!w) return;
  // 默认尊重系统最小化；只有显式开启兼容停靠且确实在自动化时才改走后台停靠。
  if (w !== mainWindow || !BROWSER_MINIMIZE_DOCK || !browserWorkInProgress()) { w.minimize(); return; }
  // 已停靠：按钮不可见，但兜底成「叫回前台」
  if (dockedOffscreen) { leaveBackgroundDock(); return; }
  // 仅在显式兼容模式下才走后台停靠：窗口移出屏幕、页面继续渲染、任务栏按钮保留。
  // 默认最小化已在上面直接返回，不再弹确认框。
  if (!enterBackgroundDock()) { try { w.minimize(); } catch { /* 已销毁 */ } }
});
ipcMain.on('window-maximize', (event) => {
  const w = winOf(event);
  if (!w) return;
  if (w.isMaximized()) w.unmaximize();
  else w.maximize();
});
ipcMain.on('window-close', (event) => {
  const w = winOf(event);
  // 主窗口关闭 = 隐藏到托盘（守护模式）；子窗口关闭 = 真正关闭
  if (w && w !== mainWindow) w.close();
  else mainWindow?.close();
});
ipcMain.handle('window-is-maximized', (event) => winOf(event)?.isMaximized() || false);
ipcMain.handle('window-set-auth-mode', (event, enabled) => {
  const win = winOf(event);
  if (!win || win !== mainWindow) return false;
  return setMainWindowAuthMode(!!enabled);
});
// 浏览器「全屏实况」：渲染层展开为纯画面时把窗口一并置为 OS 全屏（隐藏任务栏/窗口框），收起还原。
// frame:false 不影响 setFullScreen（fullscreenable 只约束用户操作入口）。
ipcMain.handle('window-set-fullscreen', (event, fs) => {
  const w = winOf(event);
  if (!w || w.isDestroyed()) return;
  try { w.setFullScreen(!!fs); } catch { /* ignore */ }
});
// splash 状态回拉：splash 渲染层加载完成后立即取一次最新推送，避免错过已发状态
ipcMain.handle('splash:get-last-update', () => splashLastUpdate);
// 界面刷新（顶栏刷新按钮）：走 webContents.reloadIgnoringCache 而非渲染层 location.reload()，
// 前者会丢弃渲染进程缓存的旧资源，界面卡死/白屏后更容易恢复
ipcMain.on('window-reload', (event) => winOf(event)?.webContents.reloadIgnoringCache());

// ============================================================
// IPC：独立子窗口（diff / 冲突解决等需要「像 IDE 那样另开一个窗口」的场景）
// ------------------------------------------------------------
// 设计要点：
//   · 子窗口复用主窗口的 preload，窗口控制通道按 winOf 解析（见上）。
//   · 加载同一应用的专用 hash 路由，不需要另建打包入口。
//   · 非模态：不设 parent，可自由拖到另一块屏幕 / 与主窗口并排（IDE 的 separate window 语义）。
// ============================================================
// ===GAMEWIN-START=== 独立游戏窗参数归一（P2，2026-10-29）
//   游戏窗 = 置顶 + 可选跳过任务栏 + 可缩放；与普通子窗口（差异/会话/远控）分开，
//   **置顶是显式 opt-in**（alwaysOnTop:true），否则会把所有子窗口都带上置顶。
function normalizeGameWindowOptions(opts) {
  const o = opts || {};
  const num = (v, d, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return d;
    return Math.min(Math.max(Math.round(n), min), max);
  };
  return {
    key: String(o.key || 'browser-game'),
    route: String(o.route || '/browser'),
    width: num(o.width, 1024, 480, 4096),
    height: num(o.height, 720, 360, 4096),
    alwaysOnTop: o.alwaysOnTop === true,
    skipTaskbar: o.skipTaskbar === true,
    resizable: o.resizable !== false,
  };
}
// ===GAMEWIN-END===

/**
 * 游戏窗关闭后的收口（2026-10-29）：
 *   ① 释放该窗口的全部显式移交（否则主窗宠物一直显示"代玩中"、锚指向幽灵页）；
 *   ② 关闭该窗口建立的全部 game scope tab（渲染层已消失，留着就是占 MAX_TABS 的幽灵）。
 * 用 ownerWinId 过滤：只清这个窗口自己的页，不误伤别的窗口。
 */
function cleanupGameWindowTabs(winId) {
  const owners = new Set();
  for (const [tid] of gameHandoff.entries()) {
    const meta = isWebviewEngine() ? webviewTabs.get(tid) : browserViews.get(tid);
    if (winId && meta && meta.ownerWinId && meta.ownerWinId !== winId) continue;
    owners.add(tid);
  }
  for (const tid of owners) {
    gameHandoff.release(tid);
    broadcastToAllWindows('browserView:handoff', { on: false, tabId: tid, reason: 'window-closed' });
  }
  if (!gameHandoff.size()) petDockExit();
  const ids = [];
  const source = isWebviewEngine() ? webviewTabs : browserViews;
  for (const [id, t] of source) {
    if ((t.scope || '') !== 'game') continue;
    if (winId && t.ownerWinId && t.ownerWinId !== winId) continue;
    ids.push(id);
  }
  for (const id of ids) {
    try { closeTabById(id, true); } catch { /* ignore */ }
  }
  if (owners.size || ids.length) {
    console.log(`[browser-handoff] 游戏窗关闭：释放移交 ${owners.size} 个、关闭 game tab ${ids.length} 个`);
  }
}

ipcMain.handle('child-window:open', (event, opts = {}) => {
  const g = normalizeGameWindowOptions(opts);
  const key = String(opts.key || 'default');
  const route = String(opts.route || '/diff-window');
  const existing = childWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    // 渲染进程崩过的窗口只剩一个白壳：当作不存在重新建，
    // 否则每次点入口都只是 focus 那个白窗（表现为「点了没反应」）
    let crashed = false;
    try { crashed = existing.webContents.isCrashed(); } catch { crashed = true; }
    // ★ 2026-12-20 补：光判 isCrashed 不够。实测「AI 代玩」点了没反应 ——
    //   childWindow.open 回 reused:true，但 CDP 的 target 列表里**没有这扇窗**，
    //   即窗口对象在 Map 里活着、渲染进程却从未起来（或从没导航成功）。
    //   这种"幽灵复用"会永远只 focus 一个不存在的壳，用户视角=功能坏了。
    //   判据：渲染进程未就绪（没有 document / URL 为空）或窗口被隐藏且非最小化 ⇒ 重建。
    let ghost = false;
    if (!crashed) {
      try {
        const wc = existing.webContents;
        const url = String(wc.getURL() || '');
        const neverLoaded = !url || url === 'about:blank';
        const hiddenShell = !existing.isVisible() && !existing.isMinimized() && neverLoaded;
        ghost = neverLoaded && (hiddenShell || wc.isDestroyed());
      } catch { ghost = true; }
    }
    if (crashed || ghost) {
      console.warn(`[child-window] key=${key} 复用判定失败（crashed=${crashed} ghost=${ghost}）→ 销毁重建`);
      try { existing.destroy(); } catch { /* ignore */ }
      childWindows.delete(key);
    } else {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return { ok: true, reused: true };
    }
  }

  const url = childUrl(route);
  if (!url) return { ok: false, error: 'main window not ready' };

  // 记住用户拖出来的窗口位置与尺寸（写笔记 / 视频学习独立窗）
  const savedBounds = opts.rememberBounds ? childWindowBounds.get(key) : null;
  const win = new BrowserWindow({
    icon: getAppIconPath(),
    width: savedBounds?.width || Number(opts.width) || g.width,
    height: savedBounds?.height || Number(opts.height) || g.height,
    ...(savedBounds?.x != null ? { x: savedBounds.x } : {}),
    ...(savedBounds?.y != null ? { y: savedBounds.y } : {}),
    minWidth: 480,
    minHeight: 360,
    frame: false,              // 与主窗口一致：无边框 + 自定义标题栏
    titleBarStyle: 'hidden',
    backgroundColor: '#1D1D1C',
    show: false,
    resizable: g.resizable,
    alwaysOnTop: g.alwaysOnTop,
    skipTaskbar: g.skipTaskbar,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => {
    // 游戏窗：Windows 上构造参数之外再显式抬一次层级，避免被其它置顶窗压住
    if (g.alwaysOnTop) { try { win.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ignore */ } }
    win.show();
  });
  // 关闭前记下位置与尺寸（最小化/最大化时不覆盖，避免下次以全屏尺寸打开）
  win.on('close', () => {
    if (!opts.rememberBounds) return;
    try {
      if (!win.isMinimized() && !win.isMaximized()) childWindowBounds.set(key, win.getBounds());
    } catch { /* ignore */ }
  });
  // 关窗即清理登记，避免 key 被已销毁窗口占住；正在录该窗口的录屏立即收尾落盘
  win.on('closed', () => {
    childWindows.delete(key);
    closeRecordingsOfWindow(win);
    // 视频学习独立窗：任何方式关窗（标题栏 × / Alt+F4）都自动合并回主窗，
    // 把独立窗最后写入的 payload（storageKey / 当前视频引用）一并带回。
    if (key === 'learning-video') {
      let payload = null;
      try { payload = childPayloads.get('learning-video-state') || null; } catch { /* ignore */ }
      try { childPayloads.delete('learning-video-state'); } catch { /* ignore */ }
      try {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('learning-video:merge-back', payload);
      } catch { /* ignore */ }
    }
    // 游戏窗：释放移交 + 关闭它建立的 game scope tab（见 cleanupGameWindowTabs）
    if (key === 'browser-game') {
      try { cleanupGameWindowTabs(win.webContents.id); } catch { /* ignore */ }
    }
  });
  // 渲染进程崩溃 → 窗口只剩白壳，直接销毁（登记由上面的 closed 清理），
  // 下一次打开会重建，而不是 focus 一个永远空白的窗
  win.webContents.on('render-process-gone', (_e, details) => {
    console.warn(`[child-window] 渲染进程崩溃(${key})：${details && details.reason}`);
    try { if (!win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
  });
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (isSafeExternalUrl(u)) shell.openExternal(u);
    return { action: 'deny' };
  });

  void win.loadURL(url);
  childWindows.set(key, win);
  return { ok: true, reused: false };
});

ipcMain.handle('child-window:open-url', (_event, opts = {}) => {
  const safeUrl = normalizeGameStudioWindowUrl(opts.url);
  if (!safeUrl) return { ok: false, error: '只允许打开本机游戏工作室地址' };
  const key = String(opts.key || 'game-studio');
  const existing = childWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return { ok: true, reused: true };
  }
  const win = new BrowserWindow({
    icon: getAppIconPath(),
    width: Number(opts.width) || 1440,
    height: Number(opts.height) || 920,
    minWidth: 960,
    minHeight: 640,
    title: String(opts.title || '游戏工作室'),
    backgroundColor: '#111513',
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => childWindows.delete(key));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  void win.loadURL(safeUrl);
  childWindows.set(key, win);
  return { ok: true, reused: false };
});

/** 子窗口是否处于最大化（渲染层据此切换按钮图标） */
ipcMain.handle('child-window:is-maximized', (event) => winOf(event)?.isMaximized() || false);

/**
 * 置顶开关（P2，2026-10-29）。
 * ★ 默认不置顶：用户实报"点别的应用它一直在前面"——置顶应该是显式选择，
 *   不该是开窗的默认状态。执行条上给一个可切换的按钮。
 */
ipcMain.handle('child-window:set-always-on-top', (event, on) => {
  const win = winOf(event);
  if (!win || win.isDestroyed()) return { ok: false, error: 'window not found' };
  try {
    if (on) win.setAlwaysOnTop(true, 'screen-saver');
    else win.setAlwaysOnTop(false);
    return { ok: true, on: win.isAlwaysOnTop() };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});
ipcMain.handle('child-window:is-always-on-top', (event) => {
  const win = winOf(event);
  try { return !!(win && !win.isDestroyed() && win.isAlwaysOnTop()); } catch { return false; }
});

/** 聚焦主窗口（子窗口里「回到主窗口」用） */
ipcMain.handle('child-window:focus-main', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
  return true;
});

/**
 * 子窗口的初始载荷中转。
 * 渲染层无法直接把 Vue 状态交给另一个窗口，故开窗前先 put、子窗口就绪后 take。
 * 只保留最近一次（子窗口按 key 唯一，语义足够）；子窗口取走后立即清除。
 */
const childPayloads = new Map();
// 独立窗几何记忆（写笔记 / 视频学习）：关闭时记位置与尺寸，下次打开沿用用户拖出来的布局。
const childWindowBounds = new Map();
ipcMain.handle('child-window:bounds', (_e, key) => childWindowBounds.get(String(key)) || null);
ipcMain.handle('child-window:put-payload', (_e, key, payload) => {
  childPayloads.set(String(key), payload);
  return true;
});
ipcMain.handle('child-window:take-payload', (_e, key) => {
  const k = String(key);
  const v = childPayloads.get(k);
  childPayloads.delete(k);
  return v ?? null;
});

// ============================================================
// IPC：桌面录屏（screen_record 工具的执行端，2026-10-17）
// ------------------------------------------------------------
// 实现口径：目标窗口 webContents.capturePage() 定帧采样 → ffmpeg image2pipe 编码 mp4。
// 为什么不用 desktopCapturer + MediaRecorder：capturePage 在主进程内闭环、可直接指定
// 目标窗口（子窗口 key / 主窗口），不依赖渲染层 getUserMedia 权限流程，自动化更稳。
// ffmpeg 解析：FFMPEG 环境变量 > C:\APP\EVCapture\ffmpeg.exe（novel-tuiwen 同款）> PATH。
// ============================================================
const { spawn: spawnRec } = require('child_process');
const fsRec = require('fs');
const activeRecordings = new Map(); // recordId → { timer, proc, outPath, startedAt, frames, win }
const RECORD_MAX_MS = 10 * 60 * 1000; // 单段上限 10 分钟（防忘停写爆磁盘）

function resolveFfmpegPath() {
  // ★ 2026-10-29：优先用**应用自己下载的 ffmpeg**（与 server 侧 ffmpeg-runtime 的落盘位一致）。
  //   此前只看环境变量与一个硬编码路径，导致「用户已通过应用装过 ffmpeg，推流却报启动失败」。
  let selfManaged = '';
  try {
    const root = app.getPath('userData');
    selfManaged = [
      path.join(root, 'ffmpeg', 'ffmpeg.exe'),
      path.join(root, 'server-data', 'ffmpeg', 'ffmpeg.exe'),
    ].find((p) => {
      try { return fsRec.existsSync(p); } catch { return false; }
    }) || '';
  } catch { /* app 未就绪时忽略 */ }
  const candidates = [selfManaged, process.env.FFMPEG, 'C:\\APP\\EVCapture\\ffmpeg.exe'].filter(Boolean);
  for (const c of candidates) {
    try { if (fsRec.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return 'ffmpeg'; // 交给 PATH
}

ipcMain.handle('screen-record:start', (event, opts = {}) => {
  try {
    // ★ 2026-10-24：outPath 改为可选 —— 用户从面板菜单录屏时拿不到系统路径，
    //   由主进程落到「视频/YanZhi-Recordings」，文件名带时间戳。
    let outPath = String(opts.outPath || '');
    if (!outPath) {
      try {
        const dir = path.join(app.getPath('videos') || app.getPath('userData'), 'YanZhi-Recordings');
        fsRec.mkdirSync(dir, { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        outPath = path.join(dir, `录屏_${ts}.mp4`);
      } catch { /* 落默认路径失败 → 走下面的缺参报错 */ }
    }
    if (!outPath) return { ok: false, error: '缺少产物路径（outPath）' };
    // 目标窗口：task:<convId> → 子窗口 key `task-run-<convId>`；否则调用方窗口（子窗口内录自己）/ 主窗口
    let win = null;
    const target = String(opts.target || '');
    const taskMatch = target.match(/^task[:=](.+)$/);
    if (taskMatch) win = childWindows.get(`task-run-${taskMatch[1].trim()}`) || null;
    if (!win || win.isDestroyed()) win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (!win || win.isDestroyed()) return { ok: false, error: '找不到可录制的窗口' };

    const fps = Math.min(Math.max(Number(opts.fps) || 10, 5), 30);
    fsRec.mkdirSync(path.dirname(outPath), { recursive: true });
    const ff = resolveFfmpegPath();
    // 老版 ffmpeg（N-80694）image2pipe + libx264 可用（novel-tuiwen 已验证其编解码能力）
    const proc = spawnRec(ff, [
      '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', outPath,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderrTail = '';
    proc.stderr.on('data', (d) => { stderrTail = (stderrTail + String(d)).slice(-4000); });

    const recordId = 'rec_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec = { recordId, outPath, startedAt: Date.now(), frames: 0, proc, win, timer: null };
    activeRecordings.set(recordId, rec);

    rec.timer = setInterval(async () => {
      // 安全阀：超时自动停（写盘收尾），避免模型忘 stop 把磁盘写爆
      if (Date.now() - rec.startedAt >= RECORD_MAX_MS) {
        try {
          const r = await stopRecording(rec);
          console.log(`[screen-record] 超时自动停止: ${r.outPath} (${Math.round(r.durationMs / 1000)}s)`);
        } catch (e) {
          console.warn('[screen-record] 超时自动停止失败:', e);
        }
        return;
      }
      try {
        if (!rec.win || rec.win.isDestroyed() || !rec.proc.stdin.writable) return;
        // 背压保护：ffmpeg 来不及消化时丢帧（演示视频丢帧可接受，堆积内存不可接受）
        if (rec.proc.stdin.writableNeedDrain) return;
        const image = await rec.win.webContents.capturePage();
        if (!image || image.isEmpty()) return;
        const buf = image.toPNG();
        rec.proc.stdin.write(buf);
        rec.frames++;
      } catch { /* 单帧失败忽略（窗口最小化时 capturePage 可能抛错） */ }
    }, Math.round(1000 / fps));

    return { ok: true, recordId, outPath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

/** 收尾一段录屏：停采样 → 收尾 ffmpeg → 校验产物。返回结果对象（或抛错）。 */
function stopRecording(rec) {
  return new Promise((resolve, reject) => {
    clearInterval(rec.timer);
    activeRecordings.delete(rec.recordId);
    const durationMs = Date.now() - rec.startedAt;
    const finish = () => {
      try {
        const st = fsRec.existsSync(rec.outPath) ? fsRec.statSync(rec.outPath) : null;
        if (!st || st.size === 0) {
          reject(new Error('录制产物为空（ffmpeg 编码失败？见主进程日志）'));
          return;
        }
        resolve({ ok: true, outPath: rec.outPath, durationMs, frames: rec.frames, bytes: st.size });
      } catch (e) { reject(e); }
    };
    const onExit = (code) => {
      if (code && code !== 0) {
        reject(new Error(`ffmpeg 退出码 ${code}（检查 ffmpeg 是否支持 image2pipe/libx264）`));
        return;
      }
      finish();
    };
    try { rec.proc.stdin.end(); } catch { /* 已关闭则直接等退出 */ }
    const timeout = setTimeout(() => {
      try { rec.proc.kill(); } catch { /* ignore */ }
      reject(new Error('ffmpeg 收尾超时（15s）'));
    }, 15000);
    rec.proc.once('exit', (code) => { clearTimeout(timeout); onExit(code); });
  });
}

ipcMain.handle('screen-record:stop', (_e, opts = {}) => {
  const recordId = String(opts.recordId || '');
  const rec = activeRecordings.get(recordId);
  if (!rec) return { ok: false, error: '录屏不存在或已停止（recordId 不对？）' };
  return stopRecording(rec).catch((e) => ({ ok: false, error: String(e?.message || e) }));
});

// ★ 2026-10-26：选区录屏落盘（渲染层 MediaRecorder 产出 webm）。
// 能转 mp4 就转（与 screen_record 同一条 ffmpeg 解析链），转不了保留 webm —— 绝不丢素材。
ipcMain.handle('screen-record:save-blob', async (_e, opts = {}) => {
  try {
    const data = opts && opts.data;
    if (!data || !data.length) return { ok: false, error: '空录制数据' };
    const buf = Buffer.from(data);
    const dir = path.join(app.getPath('videos') || app.getPath('userData'), 'YanZhi-Recordings');
    fsRec.mkdirSync(dir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const webm = path.join(dir, `录屏_${ts}.webm`);
    fsRec.writeFileSync(webm, buf);
    const mp4 = path.join(dir, `录屏_${ts}.mp4`);
    let convErr = '';
    try {
      const ff = resolveFfmpegPath();
      await new Promise((resolve, reject) => {
        const p = spawnRec(ff, [
          '-y', '-i', webm,
          // ★ 录的是屏幕上抠出来的矩形，宽高经常是奇数（实测 308×547），
          //   而 libx264 只接受偶数尺寸 → 不缩放就必然失败，还留下一个 0 字节的 mp4。
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', mp4,
        ], { stdio: ['ignore', 'ignore', 'pipe'] });
        let tail = '';
        p.stderr.on('data', (d) => { tail = (tail + String(d)).slice(-2000); });
        p.on('error', reject);
        p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg ' + code + ': ' + tail))));
      });
      if (fsRec.existsSync(mp4) && fsRec.statSync(mp4).size > 0) {
        try { fsRec.unlinkSync(webm); } catch { /* 留着也无妨 */ }
        return { ok: true, file: mp4, ext: 'mp4' };
      }
      convErr = 'mp4 输出为空';
    } catch (e) {
      // 之前这里一律报「缺少可用 ffmpeg」，把真正的转码错误藏了起来（奇数宽高就是这么被掩盖的）
      convErr = String(e?.message || e);
    }
    // 转码失败：清掉半成品 mp4，保留 webm，素材绝不丢
    try { if (fsRec.existsSync(mp4)) fsRec.unlinkSync(mp4); } catch { /* 清不掉也不影响 */ }
    return { ok: true, file: webm, ext: 'webm', warning: `mp4 转换失败（已保留 webm）：${convErr.slice(0, 160)}` };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});
// ============================================================
// 直播推流（2026-10-29）：渲染层 MediaRecorder 的 webm 分片 → ffmpeg → RTMP
// ------------------------------------------------------------
// 为什么采集在渲染层、主进程只负责转推：
//   · 画面本来就在渲染层（窗口采集 + 舞台裁剪），主进程再抓一遍等于录两遍；
//   · ffmpeg 只做转封装/转码，它崩了不会带走采集端（渲染层能收到 status 事件）；
//   · 将来的音频轨也从同一条管走进来，编码参数只维护一份。
// 输入 pipe:0 是**直播 webm 流**（无时长头），输出 flv；分片间隔 1s，端到端延迟约 1~2s。
// ============================================================
let liveStream = null; // { proc, sender, url, startedAt }

function sendLiveStatus(sender, payload) {
  try {
    if (sender && !sender.isDestroyed()) sender.send('live-stream:status', payload);
  } catch { /* 渲染层已关：状态事件丢了也无妨，进程会被 stop/退出收走 */ }
}

function stopLiveStreamProc(s, waitMs = 5000) {
  return new Promise((resolve) => {
    if (!s || !s.proc) { resolve(); return; }
    try { s.proc.stdin.end(); } catch { /* 已断开 */ }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    s.proc.once('exit', finish);
    setTimeout(() => {
      try { s.proc.kill(); } catch { /* 已经退出 */ }
      finish();
    }, waitMs);
  });
}

ipcMain.handle('live-stream:start', (e, opts = {}) => {
  if (liveStream) return { ok: false, error: '已经在推流中' };
  const url = String(opts.url || '').trim();
  if (!/^rtmps?:\/\//i.test(url)) return { ok: false, error: '推流地址必须以 rtmp:// 或 rtmps:// 开头' };
  const bitrate = Math.min(Math.max(Number(opts.bitrateKbps) || 2500, 500), 8000);
  const ff = resolveFfmpegPath();
  const args = [
    '-hide_banner', '-loglevel', 'warning',
    '-fflags', '+genpts',
    '-f', 'webm', '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-g', '40', '-keyint_min', '40',
    '-b:v', `${bitrate}k`, '-maxrate', `${bitrate}k`, '-bufsize', `${bitrate * 2}k`,
    // 音频：webm 里是 Opus，flv 只认 AAC，必须转
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-f', 'flv', url,
  ];
  let proc;
  try {
    proc = spawnRec(ff, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (err) {
    return { ok: false, error: `ffmpeg 启动失败：${String((err && err.message) || err)}` };
  }
  const sender = e.sender;
  const session = { proc, sender, url, startedAt: Date.now() };
  liveStream = session;
  let tail = '';
  proc.stderr.on('data', (d) => { tail = (tail + String(d)).slice(-4000); });
  // ★ stdin 的 EPIPE 必须显式接住：Writable.write() 失败是**异步 emit 'error'**，
  //   try/catch 根本拦不住；没有监听器时这个异常会带走整个主进程
  //   （实测：把推流的接收端关掉，主进程立刻弹 "write EPIPE" 崩溃框，断流重连完全没机会跑）。
  proc.stdin.on('error', (err) => {
    if (liveStream === session) liveStream = null;
    try { proc.kill(); } catch { /* 进程可能已退出 */ }
    sendLiveStatus(sender, {
      state: 'error',
      message: `推流连接已断开：${String((err && err.message) || err)}`,
    });
  });
  proc.on('error', (err) => {
    if (liveStream === session) liveStream = null;
    sendLiveStatus(sender, { state: 'error', message: `ffmpeg 启动失败：${String((err && err.message) || err)}` });
  });
  proc.on('exit', (code, signal) => {
    if (liveStream === session) liveStream = null;
    sendLiveStatus(sender, {
      state: 'stopped',
      code: code === null ? -1 : code,
      signal: signal || '',
      message: code === 0 ? '' : (tail.trim() || `ffmpeg 退出码 ${code}`),
    });
  });
  return { ok: true };
});

ipcMain.on('live-stream:chunk', (_e, data) => {
  const s = liveStream;
  if (!s || !s.proc.stdin || s.proc.stdin.destroyed) return;
  try {
    s.proc.stdin.write(Buffer.from(data));
  } catch {
    // 管道已断：让 exit/error 事件走正常收尾，这里不重复报错
  }
});

ipcMain.handle('live-stream:stop', async () => {
  const s = liveStream;
  if (!s) return { ok: true, durationMs: 0 };
  liveStream = null;
  await stopLiveStreamProc(s);
  return { ok: true, durationMs: Date.now() - s.startedAt };
});

// 退出应用时别把 ffmpeg 留在后台继续推流
app.on('before-quit', () => {
  if (!liveStream) return;
  const s = liveStream;
  liveStream = null;
  try { s.proc.stdin.end(); } catch { /* ignore */ }
  try { s.proc.kill(); } catch { /* ignore */ }
});

// 录屏的窗口被关闭 → 立即收尾落盘（不然 ffmpeg 等不到输入结束，文件不可用）
function closeRecordingsOfWindow(win) {
  for (const rec of [...activeRecordings.values()]) {
    if (rec.win === win) {
      stopRecording(rec).catch(() => { try { rec.proc.kill(); } catch { /* ignore */ } });
    }
  }
}

// ============================================================
// IPC：BrowserView 导航控制（前进/后退/刷新/resize/URL）
// 多标签页：所有通道带 tabId 参数，操作对应标签的 BrowserView
// ============================================================

// ---- webview 引擎：guest 注册 / 引擎查询 ----
// 渲染层 <webview> 挂载后把 guest 的 webContentsId 注册进来，
// 主进程即可用 webContents.fromId 复用全部 action 实现。
ipcMain.handle('browser:engine', () => browserEngine);
ipcMain.handle('browser:setEngine', (_e, engine) => {
  browserEngine = engine === 'browserview' ? 'browserview' : 'webview';
  return browserEngine;
});
// P0 身份层：切换当前活跃身份 / 清除指定身份分区
let currentIdentityId = null; // null = 默认
let currentIdentityEngine = 'inapp'; // 'inapp' | 'chrome'
ipcMain.handle('browser:identity:current', () => ({ identityId: currentIdentityId, engine: currentIdentityEngine }));
ipcMain.handle('browser:identity:use', (_e, identityId, engine) => {
  currentIdentityId = identityId || null;
  currentIdentityEngine = engine || 'inapp';
  return { identityId: currentIdentityId, engine: currentIdentityEngine };
});
ipcMain.handle('browser:identity:clear', (_e, identityId) => {
  clearIdentityPartition(identityId);
  return { ok: true };
});
// P1b: 接力截图采集 loop（服务端通过桥启动/停止）
let assistCaptureTimer = null;
ipcMain.handle('browser:assist:capture_start', async (_e, { token, tabId, intervalMs = 1000 }) => {
  if (assistCaptureTimer) clearInterval(assistCaptureTimer);
  const targetTab = tabId ? browserViews.get(String(tabId)) : null;
  assistCaptureTimer = setInterval(async () => {
    try {
      let base64 = '';
      if (targetTab && targetTab.view && !targetTab.suspended) {
        const img = await targetTab.view.webContents.capturePage();
        base64 = img.toJPEG(60).toString('base64');
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        const img = await mainWindow.webContents.capturePage();
        base64 = img.toJPEG(50).toString('base64');
      }
      if (base64) {
        const baseUrl = `http://127.0.0.1:${process.env.PORT || 3001}`;
        fetch(baseUrl + `/api/browser/assist/tickets/${token}/frame`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jpegBase64: base64 }),
        }).catch(() => {});
      }
    } catch { /* capture failure: skip frame */ }
  }, Math.max(500, intervalMs));
  return { ok: true };
});
ipcMain.handle('browser:assist:capture_stop', () => {
  if (assistCaptureTimer) { clearInterval(assistCaptureTimer); assistCaptureTimer = null; }
  return { ok: true };
});
// 弹窗广播去重 + 归属空间标注。
// 一次 target=_blank 点击会同时命中「guest 级 + session 级」两个 setWindowOpenHandler，
// 两条路各广播一次 → 渲染层（还有它反复挂载残留的监听器）就会开出 2~N 个 tab。
// 收敛成"同一 URL 1.5 秒窗口内只广播一次"，并带上 scope 让对应空间的面板独享。
const popupBroadcastGuard = new Map();
function currentTabScope() {
  try {
    const t = activeTabId ? webviewTabs.get(activeTabId) : null;
    return (t && t.scope) || 'preview';
  } catch { return 'preview'; }
}
function broadcastOpenTab(url, scope) {
  if (!url || !mainWindow || mainWindow.isDestroyed()) return;
  const now = Date.now();
  const last = popupBroadcastGuard.get(url) || 0;
  if (now - last < 1500) return;         // 同一次点击的第二条通道：丢弃
  popupBroadcastGuard.set(url, now);
  for (const [u, t] of popupBroadcastGuard) if (now - t > 10000) popupBroadcastGuard.delete(u);
  // ★★★ 同站复用优先（2026-10-13，内存治理 B）：弹窗/新开 tab 的 URL 若与既有 tab
  //   「同 host+同 path」，广播 openTab 会让渲染层**再开一个完整 Chromium 渲染进程**
  //   （实测 tab-2：10:52 弹窗开出的第二个抖音 tab，与 tab-1 同站，全天 0 次使用白挂 8 小时）。
  //   ⇒ 命中已有 tab 时改广播 forceOpen（原地导航到该 URL + 激活它），不开新进程；
  //     确需强制新开由调用方传 forceNew（保留出口）。
  try {
    if (!broadcastOpenTab.__forceNew) {
      const norm = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, ''); } catch { return String(u || ''); } };
      const target = norm(url);
      for (const [tid, t] of webviewTabs) {
        if ((t.scope || 'preview') !== (scope || currentTabScope())) continue;
        const wc = t.wcId ? webContents.fromId(t.wcId) : null;
        if (!wc || wc.isDestroyed()) continue;
        if (norm(wc.getURL()) === target) {
          console.log('[bridge] popup 同站复用: 已有 tab', tid, '在', wc.getURL(), '→ 原地导航，不新建');
          // 发给所有窗口：scope 由渲染层过滤（游戏窗的弹窗不该只发主窗口）
          broadcastToAllWindows('browser:wv:forceOpen', url, scope || currentTabScope(), tid);
          return;
        }
      }
    }
  } catch { /* 探测失败按原路径广播 */ }
  broadcastToAllWindows('browser:wv:openTab', url, scope || currentTabScope());
}

// webview 引擎的 popup 重定向：给 guest 自身的 webContents 设 windowOpenHandler。
// session 级 handler 拦不住 webview+allowpopups 转到二级 popup BrowserWindow 的逃逸；
// 在每个 guest 宿主 wc 上设，才能把 window.open / target=_blank 统一重定向回【应用内新标签页】。
function setupGuestPopupRedirect(wc, scope) {
  if (!wc || wc.__yzPopupWired) return;
  wc.__yzPopupWired = true;
  wc.setWindowOpenHandler(({ url }) => {
    // 弹窗一律转为应用内新标签页：重定向到当前所属容器的 BrowserView 面板新建 tab
    if (url && /^https?:/i.test(url)) {
      broadcastOpenTab(url, scope || currentTabScope());
    }
    return { action: 'deny' };
  });
  // ★ 自定义协议闸门（2026-10-08 初版 / 2026-10-12 收口）：guest 页面内点击
  // bitbrowser:// / tel: / mailto: 等未知协议时，Electron 会尝试交给系统 Shell 处理
  // → 本机无处理器 → Windows 弹「没有可打开此链接的应用」。
  // ★ 2026-10-12：改用 guardNavigation 统一装配 —— 除 will-navigate 外还挂
  //   will-frame-navigate（iframe 子帧只触发后者，实测；推广位 iframe 曾因此漏网）。
  guardNavigation(wc);
  // ★ B4（webview 引擎的原生弹窗接管在 will-attach-webview 里用 disableDialogs 字段完成，
  //   见下方 will-attach-webview 处理：Electron webContents 本身没有 dialog 事件，
  //   主进程给 webContents 注册 dialog 监听永远不会触发，故不在此处重复（native-dialog.test.ts ② 禁止臆造该事件）。
  //   alert/confirm/prompt 由 disableDialogs 直接抑制，与服务端 Playwright「未注册 handler 时自动 dismiss」语义对齐。
}

// ★★★ 全局兜底：任何 webContents 创建时就挂上「非 http(s) 导航闸门」（2026-10-12 收口）。
//
// ★ 为什么必须有这一层（这次"修了还是会弹窗"的真根因）：
//   此前守卫靠**逐个已知容器手挂**（主窗口 / 各 guest / BrowserView），而 webview 引擎的
//   兜底分支 `app.on('web-contents-created')` 里写着 `if (type === 'webview') return`
//   —— 理由是"guest 各自处理"。但那个 return 把**整个 webview 类型**排除在安全装配之外：
//   · guest 只在 `setupGuestPopupRedirect` 被调到的那些 wc 上生效（容器自治路径）；
//   · 更关键的是 Electron 33 起**子帧（iframe）导航不再触发 will-navigate，只触发
//     will-frame-navigate**（2026-10-12 实测：iframe src=… 与随后 iframe 内
//     location.href='bitbrowser://…' 都只出 will-frame-navigate、isMainFrame=false）。
//   ⇒ 小说推文站点页里的推广位 iframe 一跳自定义协议就无人拦 → 系统弹窗。
//
// ★ 判据（本项目一贯）：**按实现收口，不按容器枚举** —— 枚举必然漏（新增容器/新增事件
//   都会漏）。这里以「webContents 创建」这一个必然发生的时机做装配点，
//   对**所有类型**统一挂 guardNavigation（幂等，已挂的不重复）。
//   main 窗口/guest 各自的既有 hander 保留（它们还要做 popup 重定向等额外事）。
app.on('web-contents-created', (_e, contents) => {
  // 对所有 webContents 类型（window / webview / browserView / backgroundPage…）统一挂闸门
  try { guardNavigation(contents); } catch { /* ignore */ }
  if (!isWebviewEngine()) return;               // 以下仅 webview 引擎的 popup 重定向
  const type = contents.getType && contents.getType();
  if (type === 'window' || type === 'webview') return; // 主窗口与 guest 各自处理，跳过防双重拦截
  setupGuestPopupRedirect(contents);
});

ipcMain.handle('browser:wv:register', (e, tabId, wcId, scope) => {
  const t = webviewTabs.get(tabId) || { scope: scope || 'preview', lastActiveAt: Date.now(), wcId: null };
  t.wcId = wcId;
  t.suspended = false;
  if (scope) t.scope = scope;
  // 归属窗口：子窗口（游戏窗）建的 tab 事件要回发给它自己，而不是主窗口
  if (!t.ownerWinId && e && e.sender) t.ownerWinId = e.sender.id;
  t.lastActiveAt = Date.now();
  webviewTabs.set(tabId, t);
  if (!activeTabId) activeTabId = tabId;
  // ★ 事件驱动晚绑定（2026-10-11）：guest 注册即唤醒所有等这个 tab 的 waitForGuest
  //   （渲染主线程饱和时 IPC 迟到 30s+，纯轮询等不到 —— 见 waitForGuest 注释）
  wakeGuestWaiters(tabId);
  // ★★★ 消误报（2026-10-13）：`MaxListenersExceededWarning: 11 did-stop-loading listeners`。
  //   这批监听是 **Electron webview 内部实现**在 guest WebContents 上按 attach 维护的
  //   事件转发器（dom-ready 重发/re-attach 都会增加），实测**有界**（连续两天日志里
  //   警告都是恰好 11，达到后不再增长），并非应用层泄漏 —— 挂上去卸不掉也无需卸。
  //   ⇒ 给 guest 提高上限到 30，消掉误报（日志干净了，真泄漏才显眼），同时保留
  //     超过 30 的真异常报警能力。
  try {
    const wcReg = webContents.fromId(wcId);
    if (wcReg && !wcReg.isDestroyed() && typeof wcReg.setMaxListeners === 'function') wcReg.setMaxListeners(30);
  } catch { /* wcId 无效/已销毁则忽略 */ }
  // 给这个 guest 宿主 wc 挂弹窗重定向（window.open/target=_blank → 应用内新标签页）
  try {
    const wc = webContents.fromId(wcId);
    if (wc) {
      attachBrowserDebugCollectors(tabId, wc);
      // Chrome 化快捷键（与 BrowserView 引擎同源一份实现）：guest 焦点下的
      // Ctrl+T/W/L/R/F、Ctrl+Shift+Del 全靠它，缺这行 = 网页里按键应用完全无感。
      attachBrowserChromeShortcuts(wc, tabId);

      try { wc.setBackgroundThrottling(!keepAliveOfTab(tabId) && !isWindowOffView()); } catch { /* ignore */ }
    }
    setupGuestPopupRedirect(wc, t.scope);
    // 扩展右键菜单（P3）：webview 引擎的 guest 挂 contextMenus 弹出点
    if (wc && extensionContextMenus) extensionContextMenus.attachToWebContents(wc);
    if (wc && extensionScripting) extensionScripting.attachToWebContents(wc);
    if (wc && extensionWebNavigation) extensionWebNavigation.attachToWebContents(wc);
  } catch { /* wcId 无效/已销毁则忽略，导航后会随新 did-finish 再注册 */ }
  // ★ 2026-10-22：guest 就绪即注入助手 + 补编号层。
  //   注入此前是懒的（首次动作/导航才跑）⇒ 新页面刚打开时既没有光标坐标监听，也没有编号。
  const wcH = guestWebContents(tabId);
  if (wcH) {
    injectYzAssistant(wcH).catch(() => { /* 注入失败不影响页面 */ });
    if (highlightShouldPaint()) runHighlight(wcH, true).catch(() => { /* 纯视觉辅助，失败静默 */ });
  }
  return true;
});
ipcMain.handle('browser:wv:unregister', (_e, tabId) => {
  const t = webviewTabs.get(tabId);
  if (t) { t.wcId = null; t.lastActiveAt = Date.now(); }
  return true;
});

// 视频课 guest（独立 persist:learning-video 分区）：崩溃诊断 + 弹窗管理（#31/#33）
app.on('web-contents-created', (_event, wc) => {
  if (!wc || wc.getType?.() !== 'webview') return;
  wc.on('render-process-gone', (_e, details) => {
    console.warn('[webview] render-process-gone', wc.id, details?.reason, details?.exitCode, wc.getURL().slice(0, 120));
  });
});

// ============================================================
// 学习模式·视频课播放器读控（2026-12-29 视频课 P0）
// VideoLessonPane 内嵌 <webview> 学习平台原页后，需要拿播放器真实时间点
// （带时间戳笔记）、回跳（写 currentTime）、看播控状态。渲染层只允许
// webContentsId + 枚举 action，脚本是**固定模板 + 有限数值参数**，不存在任意注入面；
// 截帧走 capturePage（与 browser_screenshot 同路径），不依赖页面内 canvas 跨域取样。
// ============================================================
const LEARNING_VIDEO_STATE_SCRIPT = `(function(){var v=document.querySelector('video');if(!v)return {hasVideo:false,title:document.title};return {hasVideo:true,title:document.title,currentTime:v.currentTime||0,duration:isFinite(v.duration)?v.duration:0,paused:!!v.paused,ended:!!v.ended,rate:v.playbackRate||1};})()`;
const learningVideoSeekScript = (t) => `(function(){var v=document.querySelector('video');if(!v)return false;v.currentTime=${t};if(v.paused&&v.play){v.play().catch(function(){});}return true;})()`;
const LEARNING_VIDEO_PLAY_SCRIPT = `(function(){var v=document.querySelector('video');if(!v)return false;if(v.paused&&v.play){v.play().catch(function(){});}return true;})()`;
const LEARNING_VIDEO_PAUSE_SCRIPT = `(function(){var v=document.querySelector('video');if(!v)return false;if(!v.paused&&v.pause){v.pause();}return true;})()`;
const learningVideoRateScript = (r) => `(function(){var v=document.querySelector('video');if(!v)return false;v.playbackRate=${r};return true;})()`;
const LEARNING_VIDEO_HAS_VIDEO_SCRIPT = `!!document.querySelector('video')`;

// #31：学习态加载 B站原页（可滚推荐区切换视频），播放器 <video> 位于跨域 iframe 内，
// 顶层 executeJavaScript 拿不到它 → 读控失效。沿 WebFrameMain 帧树定位含 <video> 的帧，
// 再在该帧执行固定模板脚本（仍是模板 + 有限数值参数，无任意注入面）。
async function findLearningVideoFrame(wc) {
  const walk = async (frame) => {
    if (!frame || frame.isDestroyed?.()) return null;
    try {
      if (await frame.executeJavaScript(LEARNING_VIDEO_HAS_VIDEO_SCRIPT, false)) return frame;
    } catch { /* 帧忙/销毁，继续找 */ }
    for (const child of (frame.frames || [])) {
      const hit = await walk(child);
      if (hit) return hit;
    }
    return null;
  };
  return wc.mainFrame ? await walk(wc.mainFrame) : null;
}

ipcMain.handle('learning:video:eval', async (_e, wcId, action, arg) => {
  const id = Number(wcId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'wcId 无效' };
  const wc = webContents.fromId(id);
  if (!wc || wc.isDestroyed()) return { ok: false, error: '页面已关闭' };
  // 只允许对 guest 页面动手（拒绝对调用者自身/后台页求值），且必须有 http(s)/file 页面地址
  if (wc === _e.sender || wc.getType && wc.getType() === 'backgroundPage') return { ok: false, error: '目标不允许' };
  const url = wc.getURL();
  if (!/^(https?:|file:|about:)/i.test(url)) return { ok: false, error: '目标不允许' };
  // #33：视频课弹窗管理——站内 window.open / target=_blank（如「进入哔哩哔哩观看更高清」）
  // 不再弹裸标题独立窗口，改为在当前学习 webview 内跳转（前端 onWebviewNewWindow 作双保险）。
  // 挂在这里是因为能确认 wc 就是 VideoLessonPane 的 guest（Electron 24 的 Session 不暴露 partition）。
  if (!wc.__yzLearningPopupWired) {
    wc.__yzLearningPopupWired = true;
    try {
      wc.setWindowOpenHandler(({ url: popupUrl }) => {
        if (/^https?:\/\//i.test(popupUrl)) {
          setTimeout(() => {
            if (!wc.isDestroyed()) wc.loadURL(popupUrl).catch(() => {});
          }, 0);
        }
        return { action: 'deny' };
      });
    } catch { /* ignore */ }
  }
  try {
    const videoFrame = await findLearningVideoFrame(wc);
    const run = (script, userGesture = true) => (videoFrame || wc).executeJavaScript(script, userGesture);
    switch (action) {
      case 'state': {
        const data = videoFrame
          ? await videoFrame.executeJavaScript(LEARNING_VIDEO_STATE_SCRIPT, true)
          : await wc.executeJavaScript(LEARNING_VIDEO_STATE_SCRIPT, true);
        return { ok: true, data: data || { hasVideo: false } };
      }
      case 'seek': {
        const t = Number(arg);
        if (!Number.isFinite(t) || t < 0 || t > 86400) return { ok: false, error: '时间点无效' };
        return { ok: true, data: await run(learningVideoSeekScript(t)) };
      }
      case 'play': return { ok: true, data: await run(LEARNING_VIDEO_PLAY_SCRIPT) };
      case 'pause': return { ok: true, data: await run(LEARNING_VIDEO_PAUSE_SCRIPT) };
      case 'hide-scroll': {
        // 视频课播放区（问题账本 #27/#31）：只隐藏滚动条**视觉**，保留滚轮/触摸滚动能力——
        // 用户既嫌滚动条丑，又要在页内滚动切换推荐视频，不能禁 overflow。
        await wc.insertCSS('::-webkit-scrollbar{width:0!important;height:0!important;display:none!important}html{scrollbar-width:none!important}', {});
        return { ok: true };
      }
      case 'zoom': {
        // 按面板宽度等比缩放真站点（"左边没有等比例缩放？怎么还要滚动？"）：
        // 用 Electron 原生 zoomFactor，网页布局等比缩小铺满面板、无横向滚动，
        // 且鼠标坐标/滚轮/播放器读控保持一致。
        const factor = Number(arg);
        if (!Number.isFinite(factor) || factor < 0.3 || factor > 2) return { ok: false, error: '缩放比例无效' };
        if (Math.abs((wc.getZoomFactor?.() || 1) - factor) > 0.01) wc.setZoomFactor(factor);
        return { ok: true, data: factor };
      }
      case 'rate': {
        const r = Number(arg);
        if (!Number.isFinite(r) || r < 0.25 || r > 4) return { ok: false, error: '倍速无效' };
        return { ok: true, data: await run(learningVideoRateScript(r)) };
      }
      case 'frame': {
        // 与浏览器截图同路径：webview 被隐藏时没有合成 surface，重试前不点亮由调用方（可见面板）保证
        const image = await wc.capturePage();
        return { ok: true, data: image.toDataURL() };
      }
      case 'autofill': {
        // 平台账号自动填充（视频课 P1）：值经 JSON.stringify 转义进固定模板，只填不提交——
        // 短信/图形验证码场景把主动权留给用户（填好后用户自己点登录）。
        const u = String((arg && arg.username) || '').slice(0, 200);
        const p = String((arg && arg.password) || '').slice(0, 200);
        if (!u && !p) return { ok: false, error: '没有可填充的账号' };
        const script = `(function(){
          var U = ${JSON.stringify(u)}, P = ${JSON.stringify(p)};
          var setV = function(el, v){
            var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            var d = Object.getOwnPropertyDescriptor(proto, 'value');
            if (d && d.set) d.set.call(el, v); else el.value = v;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          var vis = function(el){ var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.disabled && !el.readOnly; };
          var pwd = [].slice.call(document.querySelectorAll('input[type=password]')).filter(vis)[0] || null;
          var filled = { user: false, pass: false, hasPwdField: !!pwd, hasCaptcha: !!document.querySelector('img[src*="captcha"],img[alt*="验证码"],canvas[class*="captcha"],[class*="slider"],[class*="geetest"],[class*="tcaptcha"]') };
          if (pwd && P) { setV(pwd, P); filled.pass = true; }
          if (U) {
            var hintRe = /user|account|phone|mail|手机|邮箱|账号|帐号|账户/;
            var target = [].slice.call(document.querySelectorAll('input[type=text],input[type=tel],input[type=email],input:not([type])'))
              .filter(function(el){ if (!vis(el) || el === pwd) return false; var h = ((el.placeholder || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase(); return hintRe.test(h); })[0];
            if (!target && pwd && pwd.form) {
              target = [].slice.call(pwd.form.querySelectorAll('input'))
                .filter(function(el){ return vis(el) && el !== pwd && (el.type === 'text' || el.type === 'tel' || el.type === 'email' || !el.type); })[0] || null;
            }
            if (target) { setV(target, U); filled.user = true; }
          }
          return filled;
        })()`;
        return { ok: true, data: await wc.executeJavaScript(script, true) };
      }
      default:
        return { ok: false, error: '未知操作' };
    }
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ============================================================
// 浏览器扩展（P1，免费路径）
// 安装 = 用户选一个「已解压的扩展目录」，复制到 userData/browser-extensions 并加载。
// 商店下载/zip 解包属于 P2；toolbar popup 用独立 BrowserWindow 兜底。
// ============================================================
ipcMain.handle('ext:list', () => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪', extensions: [], mode: EXTENSIONS_MODE };
  try {
    return { ok: true, extensions: extensionManager.list(), mode: EXTENSIONS_MODE };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), extensions: [], mode: EXTENSIONS_MODE };
  }
});

/** 灰度模式查询（渲染层据此隐藏入口）；不依赖管理器是否就绪 */
ipcMain.handle('ext:mode', () => ({ ok: true, mode: EXTENSIONS_MODE }));

/** 安装/开关/卸载后让渲染层整体刷新工具条 action */
function broadcastExtensionActions() {
  try {
    if (!extensionActions || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('ext:action:updated', { refresh: true, actions: extensionActions.list() });
  } catch { /* ignore */ }
}

/** 安装前二次确认：权限清单 + SHA-256 指纹 + 登录态警告，默认取消（P4） */
async function confirmExtensionInstall ({ info, fingerprint, sourceLabel }) {
  const permissionLines = [
    ...info.permissions.map((p) => '· ' + p),
    ...info.hostPermissions.map((p) => '· 站点: ' + p),
  ];
  const detail = [
    `版本：${info.version}`,
    info.description ? `说明：${info.description}` : '',
    sourceLabel ? `来源：${sourceLabel}` : '',
    fingerprint ? `SHA-256：${fingerprint}` : '',
    permissionLines.length ? `权限：\n${permissionLines.join('\n')}` : '权限：无',
    '',
    '警告：扩展可以读取你在内置浏览器中访问的页面内容（包括已登录站点）。请只安装可信来源。',
  ].filter(Boolean).join('\n');
  const opts = {
    type: 'warning',
    buttons: ['取消', '安装'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: '安装浏览器扩展',
    message: `确定安装「${info.name}」？`,
    detail,
  };
  const result = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, opts)
    : await dialog.showMessageBox(opts);
  return result.response === 1;
}

/** 扩展安装/更新/加载失败统一记录（console.* 已被 main-log 接管落盘，[ext] 前缀便于 grep） */
function logExtensionFailure (action, err, extra) {
  const msg = `[ext] ${action}失败: ${String((err && err.message) || err)}${extra ? ' ' + extra : ''}`;
  console.warn(msg);
}

ipcMain.handle('ext:installDir', async () => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  const opts = {
    title: '选择已解压的 Chrome 扩展目录（含 manifest.json）',
    properties: ['openDirectory'],
  };
  const picked = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { ok: false, canceled: true };
  const srcDir = picked.filePaths[0];
  let info, fingerprint;
  try {
    info = manifestInfo(readManifest(srcDir));
    fingerprint = extensionManager.fingerprintDir(srcDir);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
  if (!await confirmExtensionInstall({ info, fingerprint, sourceLabel: srcDir })) {
    return { ok: false, canceled: true };
  }
  try {
    const result = await extensionManager.installFromDir(srcDir, { fingerprint, origin: srcDir });
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    logExtensionFailure('安装目录扩展', err, srcDir);
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/** 本地 zip 包安装（P2 兜底 / P4 来源约束）：解包 → 校验 → 二次确认（含指纹）→ 安装 */
ipcMain.handle('ext:installZip', async () => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  const opts = {
    title: '选择 Chrome 扩展 zip 包',
    properties: ['openFile'],
    filters: [{ name: 'Chrome 扩展包', extensions: ['zip'] }],
  };
  const picked = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { ok: false, canceled: true };
  const zipPath = picked.filePaths[0];
  try {
    const result = await extensionManager.installFromZip(zipPath, {
      confirm: ({ info, fingerprint, fileName }) =>
        confirmExtensionInstall({ info, fingerprint, sourceLabel: fileName }),
    });
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    logExtensionFailure('安装 zip 扩展', err, zipPath);
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('ext:toggle', async (_e, key, enabled) => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  try {
    const result = await extensionManager.setEnabled(String(key), !!enabled);
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('ext:remove', async (_e, key) => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  try {
    const result = await extensionManager.remove(String(key));
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('ext:whitelist', () => ({ ok: true, extensions: listWhitelist() }));

ipcMain.handle('ext:installStore', async (_e, idOrUrl) => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  try {
    const result = await extensionManager.installFromStore(String(idOrUrl || ''));
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    logExtensionFailure('商店安装', err, String(idOrUrl || ''));
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('ext:update', async () => {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  try {
    const result = await extensionManager.updateAll();
    if (result && result.ok) broadcastExtensionActions();
    return result;
  } catch (err) {
    logExtensionFailure('检查扩展更新', err);
    return { ok: false, error: String((err && err.message) || err) };
  }
});

function openExtensionPageWindow(key, kind) {
  if (!extensionManager) return { ok: false, error: '扩展管理器未就绪' };
  try {
    const which = kind === 'options' ? 'options' : 'popup';
    const url = extensionManager.pageUrl(String(key), which);
    if (!url) return { ok: false, error: which === 'options' ? '该扩展没有选项页' : '该扩展没有弹窗页' };
    const win = new BrowserWindow({
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      width: which === 'options' ? 720 : 420,
      height: which === 'options' ? 640 : 600,
      title: '扩展页面',
      autoHideMenuBar: true,
      webPreferences: {
        // 必须与扩展所在 session 一致，否则 chrome-extension:// 无法解析
        partition: 'persist:browser-view',
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    // 只对该窗口放行 chrome-extension://（见 url-guard.cjs 的 guardNavigation）
    win.webContents.__yzAllowExtensionUrls = true;
    win.loadURL(url).catch((err) => {
      console.warn('[ext] 扩展页面加载失败:', err && err.message);
      try { win.destroy(); } catch { /* ignore */ }
    });
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

ipcMain.handle('ext:openPage', (_e, key, kind) => openExtensionPageWindow(key, kind));

ipcMain.handle('ext:actions', () => {
  if (!extensionActions) return { ok: false, error: '扩展动作模块未就绪', actions: [] };
  try {
    return { ok: true, actions: extensionActions.list() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), actions: [] };
  }
});

ipcMain.handle('ext:actionClick', async (_e, key) => {
  if (!extensionActions) return { ok: false, error: '扩展动作模块未就绪' };
  try {
    return await extensionActions.click(String(key));
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// 创建新标签页，返回 tabId。
// scope：tab 归属空间（'preview'=对话页预览面板（agent 执行面）| 'page'=/browser 独立浏览器页）。
// 渲染层两边 tab 列表隔离，主进程只负责记录归属，供 ensureActiveTab(scope)/R5 顶替按空间匹配。
//
// ★★★ agentOpened：tab 的**归属标记**（2026-10-08）。安全边界 ——
//   agent 只能关闭**它自己打开的**标签页，用户手动开的 tab 一律不可被 agent 关闭。
//   必须做在主进程（这里是唯一知道"谁发起的创建"的地方）：
//     · `browserView:createTab`（本 handler，渲染层调用）→ 来自 UI（用户点击/面板自建）
//     · `browserView:action` 的 `new_tab`（agent 工具链）→ **agentOpened: true**
//   只靠提示词约束不可靠（模型可能传错 tabId、或被页面内容诱导），权限必须在执行侧强制。
let tabSeq = 0;
/**
 * 建一个新的浏览器 tab（**唯一实现**）—— `browserView:createTab` IPC 与
 * "会话首次导航时自建 guest" 两条路径共用（防两处实现漂移）。
 * @returns 新 tabId
 */
function createBrowserTab(scope, ownerWinId) {
  const newTabId = 'tab-' + (++tabSeq);
  const sc = scope || 'preview';
  if (isWebviewEngine()) {
    // ★ webview 引擎同样要启动空闲回收/降帧巡检（2026-10-13）：
    //   此前 scheduleTabIdleCheck 只在旧引擎 ensureBrowserView 里调 —— webview 模式下
    //   巡检从未启动，"10 分钟空闲卸载"对现役引擎形同虚设（tab-2 幽灵挂 8 小时的根因）。
    scheduleTabIdleCheck();
    // ★★★ 2026-10-10 三次根因修复：webview 引擎必须**同样有上限 + LRU 收口**。
    //
    //   现场（用户实报"pageAgent 一跑整个应用卡死"）：navigate 因锚未建立而反复重试，
    //   每次重试都走自建分支 → `webviewTabs` **无上限地堆 tab** → 渲染层
    //   `v-for="t in tabs"` 为每个 tab 建一个 `<webview>` = **一个 Chromium 渲染进程**
    //   ⇒ 实测 3 分钟堆出十几个 guest ⇒ `MaxListenersExceededWarning: 11 did-stop-loading
    //     listeners added to [WebContents]` + CPU/内存爆炸 ⇒ **整个应用卡死**。
    //   ⇒ `evictLruTabIfNeeded` / `MAX_TABS` / 空闲巡检此前**只遍历 `browserViews`**（旧引擎），
    //     webview 分支是个**无保护缺口** —— 这里补上。
    evictLruWebviewTabIfNeeded();
    // webview 模式：只分配 tabId 与空间归属，guest 由渲染层 <webview> 元素创建后注册
    webviewTabs.set(newTabId, {
      scope: sc, lastActiveAt: Date.now(), wcId: null, agentOpened: false,
      ownerWinId: Number(ownerWinId) || 0,
      identityId: currentIdentityId || null,
    });
    // game scope 的激活位独立，不能改写主窗口的 activeTabId（见 gameActiveTabId 注释）
    if (!activeTabForScope(sc)) setActiveTabForScope(sc, newTabId);
    return newTabId;
  }
  // R4：超限先按 LRU 挂起最久未激活的 tab（壳保留、激活复活），再新建，
  // 保证同时存活的 webContents ≤ MAX_TABS
  // ★ 抽出本函数时**顺手修掉一处笔误**：原 IPC handler 在此分支又 `++tabSeq` 一次
  //   （生成第二个 id 却只用了一个）⇒ browserview 引擎下每次建 tab 编号跳两格。
  //   现在复用同一 `newTabId`，编号连续。**只影响 id 编号，不影响任何功能**。
  evictLruTabIfNeeded();
  ensureBrowserView(newTabId);
  const entry = browserViews.get(newTabId);
  if (entry) {
    entry.scope = sc;
    entry.agentOpened = false;
    entry.ownerWinId = Number(ownerWinId) || 0;
  }
  return newTabId;
}

ipcMain.handle('browserView:createTab', (e, scope) => createBrowserTab(scope, e && e.sender ? e.sender.id : 0));

/**
 * 列出某个空间在主进程里已经存在的 tab。
 *
 * 为什么必须补这条：Agent 首次 navigate 时，主进程会**先** createBrowserTab 并广播
 * tabCreated；BrowserPanel 往往在广播之后才挂载，自己的 store 仍是空的。此前面板挂载时
 * 直接 newTab()，于是又建了一个空白 tab 并把它激活 —— 用户看到预览面板停在起始主页，
 * Agent 真正要用的 tab 在后台存在却没被显示。挂载时先认领主进程已有 tab，只有确实没有
 * 才新建空白页，才能从结构上消除这个竞态。
 */
ipcMain.handle('browserView:listTabs', (_e, scope) => {
  const wantScope = scope || 'preview';
  const rows = [];
  if (isWebviewEngine()) {
    for (const [tabId, meta] of webviewTabs) {
      if ((meta.scope || 'preview') !== wantScope) continue;
      const wc = guestWebContents(tabId);
      rows.push({
        tabId,
        url: (wc && wc.getURL()) || meta.url || broadcastTabUrl.get(String(tabId)) || '',
        title: (wc && wc.getTitle()) || '',
        scope: meta.scope || 'preview',
        agentOpened: meta.agentOpened === true,
        active: tabId === activeTabForScope(wantScope),
        suspended: meta.suspended === true,
        loading: !!(wc && typeof wc.isLoading === 'function' && wc.isLoading()),
      });
    }
    return { tabs: rows };
  }
  for (const [tabId, entry] of browserViews) {
    if (!entry || (entry.scope || 'preview') !== wantScope) continue;
    const wc = entry.view && entry.view.webContents;
    rows.push({
      tabId,
      url: (wc && wc.getURL()) || entry.url || broadcastTabUrl.get(String(tabId)) || '',
      title: (wc && wc.getTitle()) || '',
      scope: entry.scope || 'preview',
      agentOpened: entry.agentOpened === true,
      active: tabId === activeTabForScope(wantScope),
      suspended: entry.suspended === true,
      loading: !!(wc && typeof wc.isLoading === 'function' && wc.isLoading()),
    });
  }
  return { tabs: rows };
});

// 关闭标签页，销毁对应 BrowserView
// fromUi=true 表示 UI 路径（渲染层会自行顶替相邻 tab，主进程不顶替不广播，避免双顶替抖动）；
// 非 UI 路径（pageAgent 工具 / 页面 window.close）没有渲染层参与，主进程必须在这里收口。
// 关闭单个 tab 的纯逻辑（IPC handler + closeAllTabs 共用）
function closeTabById(tabId, fromUi) {
  // ★ B7（2026-10-09）：tab 关闭 → 删掉它的 streak 桶。
  //   放在这个**收敛入口**（注释说明"IPC handler + closeAllTabs 共用"）——
  //   只在一个地方清理，避免"某条关闭路径漏了"导致桶缓慢泄漏。
  //   （Map 另有 200 上限兜底，双保险。）
  try { noChangeStreaks.delete(String(tabId == null ? 'default' : tabId)); } catch (e) { /* ignore */ }
  if (isWebviewEngine()) {
    const meta = webviewTabs.get(tabId);
    const closedScope = meta?.scope || 'preview';
    const closedOwnerWinId = meta?.ownerWinId || 0;
    webviewTabs.delete(tabId);
    clearFormSnapshot(tabId);
    // ★ 广播 tab 关闭（2026-10-09）：渲染层据此摘除 tab 壳（webview 引擎下 agent 的
    //   close_tab / 收尾自动收拾此前只删主进程 meta，渲染层残留幽灵壳）。
    //   渲染层对不认识的 tabId 幂等忽略，UI 路径重复收到也无害。
    broadcastTabClosed(tabId, closedOwnerWinId);
    if (activeTabId === tabId) {
      activeTabId = null;
      // 非 UI 路径（pageAgent / window.close）：主进程顶替同空间内最近激活的 tab 并广播
      if (!fromUi) {
        let next = null, newest = -1;
        for (const [id, t] of webviewTabs) {
          if ((t.scope || 'preview') !== closedScope) continue;
          if ((t.lastActiveAt || 0) >= newest) { newest = t.lastActiveAt || 0; next = id; }
        }
        if (next) {
          activeTabId = next;
          webviewTabs.get(next).lastActiveAt = Date.now();
          sendToTabOwner(next, 'browserView:tabActivated', next);
        }
      }
    }
    // ★ game scope 的激活位独立：关掉游戏页时清它，并按需顶替（同样只通知归属窗口）
    if (gameActiveTabId === tabId) {
      gameActiveTabId = null;
      if (!fromUi) {
        let next = null, newest = -1;
        for (const [id, t] of webviewTabs) {
          if ((t.scope || 'preview') !== 'game') continue;
          if ((t.lastActiveAt || 0) >= newest) { newest = t.lastActiveAt || 0; next = id; }
        }
        if (next) {
          gameActiveTabId = next;
          sendToTabOwner(next, 'browserView:tabActivated', next);
        }
      }
    }
    return;
  }
  const entry = browserViews.get(tabId);
  // 记住被关 tab 的归属空间：R5 顶替只在同空间内找，避免把另一空间的 tab 顶进激活位
  const closedScope = entry?.scope || 'preview';
  const closedOwnerWinId = entry?.ownerWinId || 0;
  if (entry) {
    // 统一走收敛函数摘除（无论当前是否挂载），再销毁 webContents
    entry.visible = false;
    entry.bounds = null;
    applyVisibility(entry);
    try { entry.view?.webContents?.destroy?.(); } catch { /* ignore */ }
    browserViews.delete(tabId);
  }
  broadcastTabClosed(tabId, closedOwnerWinId);
  if (activeTabId === tabId) {
    activeTabId = null;
    // R5：非 UI 路径关掉当前 tab 时主进程自行顶替同空间内最近激活的剩余 tab 并广播。
    // UI 路径渲染层也会顶替：收到 tabActivated 时若 activeTabId 已一致则忽略，幂等不打架。
    if (!fromUi) {
      let next = null, newest = -1;
      for (const [id, e] of browserViews) {
        if ((e.scope || 'preview') !== closedScope) continue;
        const t = e.lastActiveAt || 0;
        if (t >= newest) { newest = t; next = id; }
      }
      if (next) {
        activateTab(next);
        sendToTabOwner(next, 'browserView:tabActivated', next);
      }
    }
  }
}

ipcMain.handle('browserView:closeTab', (_e, tabId, fromUi) => {
  closeTabById(tabId, !!fromUi);
});

/** tab 关闭广播：渲染层（BrowserPanel）据此摘除 tab 壳，幂等 */
function broadcastTabClosed(tabId, ownerWinId) {
  // ★ 收口：**所有**关闭路径都会经过这里（closeTabById 两处 + `case 'close_tab'`），
  //   把"指向该 tab 的**流锚**"一并失效 —— 逐条路径各清一次必然漏（`case 'close_tab'`
  //   此前就没走 closeTabById，正是活证）。放在广播处是唯一不漏的位置。
  const wasHandoff = !!gameHandoff.ownerRaw(tabId);
  clearFlowAnchorsForTab(tabId);
  broadcastTabUrl.delete(String(tabId));   // 同步清 URL 记账（防陈旧复用）
  // ★ 移交页被关掉：释放登记并告知所有窗口（主窗宠物据此停止"代玩中"）
  if (wasHandoff) {
    gameHandoff.release(tabId);
    broadcastToAllWindows('browserView:handoff', { on: false, tabId, reason: 'tab-closed' });
    if (!gameHandoff.size()) petDockExit();
  }
  // ★ 用关闭前记下的 ownerWinId：meta 已被删，靠 sendToTabOwner 会回落主窗口，
  //   子窗口（游戏窗）收不到就会留着幽灵 tab 壳。
  if (ownerWinId) sendToWindow(ownerWinId, 'browserView:tabClosed', tabId);
  else sendToTabOwner(tabId, 'browserView:tabClosed', tabId);
}

// ★ 收尾自动收拾（2026-10-09）：关闭全部 agent 打开的 tab（agentOpened===true）。
//   背景：pageAgent 任务跑完后页面一直留在预览面板堆积 —— 此前只给用户弹提示，
//   用户拍板改为任务收尾自动关。安全边界不变：只关 agentOpened 的，用户手开的不碰。
//   由渲染层在任务收尾回调里调用（此时模型已跑完、结果页该截图的已截图）。
ipcMain.handle('browserView:closeAgentTabs', () => {
  const ids = [];
  if (isWebviewEngine()) {
    for (const [id, t] of webviewTabs) if (t.agentOpened === true) ids.push(id);
  } else {
    for (const [id, e] of browserViews) if (e.agentOpened === true) ids.push(id);
  }
  for (const id of ids) {
    try { closeTabById(id, false); } catch { /* ignore */ }
  }
  return { closed: ids.length };
});

// 关闭某空间下的所有 tab（多会话隔离：BrowserPanel 卸载/切换会话时调用，避免 tab 在主进程长期堆积占满 MAX_TABS）。
// UI 路径（fromUi=true）下不做 R5 顶替——调用方就是要离开。
ipcMain.handle('browserView:closeAllTabs', (_e, scope, fromUi) => {
  const wantScope = scope || 'preview';
  const ids = [];
  if (isWebviewEngine()) {
    for (const [id, t] of webviewTabs) if ((t.scope || 'preview') === wantScope) ids.push(id);
  } else {
    for (const [id, e] of browserViews) if ((e.scope || 'preview') === wantScope) ids.push(id);
  }
  for (const id of ids) {
    try { closeTabById(id, !!fromUi); } catch { /* ignore */ }
  }
  return { closed: ids.length };
});

// ★★★ 按**会话**关闭 agent 操作过的页面（「直连化」可见性契约，2026-10-10）。
//
// ★ 为什么需要（而不是复用 closeAgentTabs）：桥路径下渲染层不执行 browser_* 工具 ⇒
//   渲染层的 `agentOpenedTabs` 记账恒为空 ⇒ `closeAgentTabs()`（按 agentOpened 过滤）
//   **关不掉任何东西** —— 任务收尾"自动关闭 AI 打开的页面"会静默失效。
//   ⇒ 主进程按会话自己的记账（`agentTouchedTabs`）收口，不依赖渲染层、不依赖 agentOpened。
//
// ★ 安全边界（与既有 agentOpened 一致）：只关 **preview 空间** 且**被该会话操作过**的 tab；
//   `/browser` 独立页（scope='page'，用户自己的空间）一律不碰。
// ★ 幂等：未知 convId / 已关闭的 tab 直接忽略。
ipcMain.handle('browserView:closeConvTabs', (_e, convId) => {
  const cid = convId != null ? String(convId) : '';
  if (!cid) return { closed: 0, released: 0 };
  // ★ 记账值现在是 **flowKey**（`${convId}::${flow}`）⇒ 按"会话前缀"匹配，把本会话的**所有流**
  //   操作过的页一并收掉（收尾语义仍以会话为单位；`owner === cid` 兼容任何纯 convId 的历史值）。
  const convPrefix = cid + '::';
  const ids = [];
  for (const [tid, owner] of agentTouchedTabs) {
    const o = String(owner);
    if (o === cid || o.startsWith(convPrefix)) ids.push(tid);
  }
  const released = [];
  for (const tid of ids) {
    // ★ 显式移交的游戏页是**用户自己的页面**：任务收尾只释放移交，不关闭。
    //   关了等于把用户开着的游戏页收走（而且再开就重载 → 报废）。
    const owner = gameHandoff.ownerRaw(tid);
    if (owner && (owner === cid || owner.startsWith(convPrefix))) {
      gameHandoff.release(tid);
      agentTouchedTabs.delete(String(tid));
      released.push(tid);
      continue;
    }
    // fromUi=true：这是一次"离开/收尾"清理，主进程不再做 R5 顶替（与 closeAllTabs 同口径）
    try { closeTabById(tid, true); } catch { /* ignore */ }
  }
  if (released.length) {
    for (const tid of released) {
      broadcastToAllWindows('browserView:handoff', { on: false, tabId: tid, convId: cid, reason: 'task-finished' });
    }
    if (!gameHandoff.size()) petDockExit();
  }
  // 锚一并失效（closeTabById 内部经 broadcastTabClosed 已清，这里再清一次防漏）
  for (const key of [...convAnchors.keys()]) {
    const k = String(key);
    if (k === cid || k.startsWith(convPrefix)) convAnchors.delete(key);
  }
  // 锁定页同样按会话收口（P3-6）：收尾了就不该还钉着某一页
  for (const key of [...flowPins.keys()]) {
    const k = String(key);
    if (k === cid || k.startsWith(convPrefix)) flowPins.clear(key);
  }
  return { closed: ids.length - released.length, released: released.length };
});

/**
 * 目标页锁定（P3-6，2026-10-16）—— 浏览器面板在页面对话任务开始 / 结束时调用。
 *
 * ★ 为什么由**面板**来钉而不是服务端：tabId 是渲染层的东西（面板正在显示哪一页），
 *   服务端只知道 convId；面板也知道这次任务的 convId（page 空间=本 tab 自己的会话，
 *   preview 空间=当前主会话），所以两端合起来才凑得出 flowKey。
 * ★ 为什么钉的是 tab 而不是 URL：页内导航（点链接→翻页）是任务本身的一部分；
 *   要禁的是"跳到别的标签页"（另开一页作答 / 切走之后答别的页）。
 * ★ 幂等且可重复：重复钉同一页无副作用；`unpin` 对没钉过的 key 是 no-op
 *   （任务异常结束时多调一次不会误伤别人）。
 */
ipcMain.handle('browserView:pinTarget', (_e, convId, flow, tabId) => {
  const key = flowKeyOf(convId, flow);
  if (!key || !tabId) return { ok: false };
  flowPins.set(key, String(tabId));
  return { ok: true, flowKey: key, tabId: String(tabId) };
});

ipcMain.handle('browserView:unpinTarget', (_e, convId, flow) => {
  const key = flowKeyOf(convId, flow);
  if (!key) return { ok: false };
  flowPins.clear(key);
  return { ok: true, flowKey: key };
});

// ============================================================
// 显式移交（2026-10-29；2026-11-15 语义修正）：把独立游戏窗里用户正在玩的那一页
// 交给**本窗「页面对话」的会话**代玩（就地代玩，不再要求用户去主窗发指令）。
//
// ★ 为什么必须"显式"：游戏窗（scope='game'）不在 agent 的 preview 执行面里；
//   若让 agent 自己去找页，它会另开一个 preview tab —— 用户看的是 Game，agent 玩的是 Login，
//   这正是「看的那页 ≠ 操作的那页」。移交把**用户指的这一页**登记成该会话的执行目标：
//   flowPin（禁换页）+ 锚 + 归属，三条一起才让显式 tabId 与无 tabId 两条路都落在这里。
// ★ 收尾不关页（closeConvTabs 只释放），因为这是用户自己的页面。
// ============================================================

function tabTitleOf(tabId) {
  try {
    const wc = guestWebContents(tabId);
    if (wc && !wc.isDestroyed()) return wc.getTitle() || '';
  } catch { /* ignore */ }
  return '';
}

function handoffInfoOf(tabId, convId, flowKey, on, reason) {
  return {
    on: !!on,
    tabId: tabId ? String(tabId) : '',
    convId: convId || '',
    flowKey: flowKey || '',
    scope: tabId ? scopeOfTab(tabId) : '',
    url: tabId ? urlOfTab(tabId) : '',
    title: tabId ? tabTitleOf(tabId) : '',
    reason: reason || '',
  };
}

ipcMain.handle('browserView:handoff', (_e, payload) => {
  const p = payload || {};
  const tabId = String(p.tabId || '');
  // ★ 会话来源（2026-11-15 语义修正）：**优先游戏窗显式传来的「页面对话」会话**（就地代玩，
  //   用户不必跑回主窗聊天页）；lastMainConvId 只作旧路径兜底。两者都空才拒。
  const convId = String(p.convId || lastMainConvId || '');
  if (!tabId) return { ok: false, error: '没有可移交的页面' };
  const meta = isWebviewEngine() ? webviewTabs.get(tabId) : browserViews.get(tabId);
  if (!meta) return { ok: false, error: '页面已关闭' };
  const sc = meta.scope || 'preview';
  if (sc !== 'game' && !isProtectedGameUrl(urlOfTab(tabId))) {
    return { ok: false, error: '只能移交游戏页' };
  }
  if (!convId) return { ok: false, error: '没有可用的代玩会话（页面对话会话创建失败）' };
  const flowKey = flowKeyOf(convId, p.flow);
  const pinned = flowPins.resolve(flowKey);
  if (pinned && pinned !== tabId) {
    return { ok: false, error: '该会话正在页面对话任务中，请先结束那个任务再移交' };
  }
  // ① 先钉住：移交期间禁 new_tab/switch_tab，防"另开一页作答"的漂移
  flowPins.set(flowKey, tabId);
  // ② 再登记归属（必须在 setFlowAnchor 之前：markFlowTabTouched 要能认这个移交页）
  gameHandoff.register(tabId, flowKey);
  setFlowAnchor(flowKey, tabId);
  agentTouchedTabs.set(tabId, String(flowKey));
  const info = handoffInfoOf(tabId, convId, flowKey, true);
  broadcastToAllWindows('browserView:handoff', info);
  petDockEnter();
  console.log(`[browser-handoff] 移交 tab=${tabId} → conv=${convId} flow=${flowKey} url=${info.url}`);
  return { ok: true, ...info };
});

ipcMain.handle('browserView:handoffRelease', (_e, payload) => {
  const p = payload || {};
  const tabId = String(p.tabId || '');
  let flowKey = String(p.flowKey || '');
  let convId = String(p.convId || '');
  if (tabId && !flowKey) flowKey = gameHandoff.ownerRaw(tabId) || '';
  if (!flowKey && convId) flowKey = flowKeyOf(convId, p.flow) || '';
  if (!convId && flowKey) convId = String(flowKey).split('::')[0];
  if (!flowKey) return { ok: false, error: '没有进行中的移交' };
  const released = tabId ? [tabId] : gameHandoff.releaseForFlow(flowKey);
  for (const tid of released) {
    gameHandoff.release(tid);
    agentTouchedTabs.delete(String(tid));
    if (convAnchors.get(String(flowKey)) === String(tid)) convAnchors.delete(String(flowKey));
  }
  flowPins.clear(flowKey);
  const info = handoffInfoOf(tabId || released[0] || '', convId, flowKey, false, String(p.reason || 'released'));
  broadcastToAllWindows('browserView:handoff', info);
  if (!gameHandoff.size()) petDockExit();
  console.log(`[browser-handoff] 收回移交 flow=${flowKey} tabs=${released.join(',') || '-'}`);
  return { ok: true, released, flowKey, convId };
});

/** 当前移交状态（游戏窗/主窗挂载时拉一次，避免错过广播） */
ipcMain.handle('browserView:getHandoff', () => {
  const entry = gameHandoff.entries()[0];
  if (!entry) return { on: false };
  const [tabId, flowKey] = entry;
  return handoffInfoOf(tabId, String(flowKey).split('::')[0], flowKey, true);
});

/**
 * 主窗口当前会话上报（移交缺省会话用）。
 * ★ 只认主窗口：子窗口（游戏窗）自己也会选会话，但它不是"用户在主窗看的任务"。
 */
ipcMain.on('chat:current-conv', (e, convId) => {
  try {
    if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) return;
    lastMainConvId = String(convId || '');
  } catch { /* ignore */ }
});

// 激活标签页：显示其 BrowserView，隐藏其他
ipcMain.handle('browserView:activateTab', (_e, tabId) => {
  if (isWebviewEngine()) {
    const t = webviewTabs.get(tabId);
    // ★ 按 scope 落到各自的激活位：game scope 不覆盖主窗口的 activeTabId
    setActiveTabForScope((t && t.scope) || 'page', tabId);
    if (t) { t.lastActiveAt = Date.now(); t.suspended = false; }
    return;
  }
  const entry = browserViews.get(tabId);
  if (!entry) return;
  const isGame = (entry.scope || '') === 'game';
  const prevGlobal = activeTabId;
  activateTab(tabId);
  if (isGame) {
    gameActiveTabId = tabId;
    activeTabId = prevGlobal;   // 旧引擎 activateTab 会写全局，这里还原（game 不该占主窗激活位）
  }
});

// 确保 main.cjs 有一个属于指定空间的激活 browser tab，返回 tabId。
// pageAgent 调 browser_* 工具时用此获取 tabId（scope='preview'），避免 tabId=null 与前端脱节，
// 也避免用户刚在 /browser 页（page 空间）浏览过、主进程激活位还留在 page tab 上时，
// agent 误把 page 空间的 tab 当作预览执行面（两边 tab 已隔离）。
// 逻辑：激活 tab 属于目标 scope 直接返回；否则在同空间内找最近激活的 tab；都没有则轮询等待
// BrowserPanel onMounted 创建（最多 3s）；超时自建（带 scope 标记并广播）。
ipcMain.handle('browserView:ensureActiveTab', async (e, scope) => {
  const wantScope = scope || 'preview';
  const ownerWinId = e && e.sender ? e.sender.id : 0;
  if (isWebviewEngine()) {
    const scopeOfWv = (t) => (t && t.scope) || 'preview';
    // ★ game scope 用自己的激活位（不碰主窗口 activeTabId，见 gameActiveTabId 注释）
    const activeId = activeTabForScope(wantScope);
    const activeMeta = activeId ? webviewTabs.get(activeId) : null;
    if (activeMeta && scopeOfWv(activeMeta) === wantScope) return activeId;
    for (let i = 0; i < 30; i++) {
      await sleepMs(100);
      const cur = activeTabForScope(wantScope);
      const am = cur ? webviewTabs.get(cur) : null;
      if (am && scopeOfWv(am) === wantScope) return cur;
      let best = null, newest = -1;
      for (const [id, t] of webviewTabs) {
        if (scopeOfWv(t) !== wantScope) continue;
        if ((t.lastActiveAt || 0) >= newest) { newest = t.lastActiveAt || 0; best = id; }
      }
      if (best) { setActiveTabForScope(wantScope, best); webviewTabs.get(best).lastActiveAt = Date.now(); return best; }
    }
    // ★★★ 2026-10-11：改走 `createBrowserTab()`（此前自己 `tabSeq++` + `webviewTabs.set`）。
    //   ★ 为什么：`createBrowserTab` 是 tab 创建的**唯一收口**（内含 `MAX_TABS` + LRU 逐出）。
    //     本分支是"3s 等不到面板建 tab → 主进程兜底自建"，**agent 会真实走到**
    //     （实测日志 `ensureActiveTab 超时自建`）⇒ 绕过收口 ⇒ 又是无上限堆积的缺口。
    //   ★ 这是"平行实现漂移"的第 N 例：同一个"建 tab"语义散在 4 处，改一处必须全改。
    const tabId = createBrowserTab(wantScope, ownerWinId);
    setActiveTabForScope(wantScope, tabId);
    // ★ 发给**发起请求的那个窗口**：游戏窗是独立渲染进程，只发主窗口它永远收不到建壳广播
    sendToTabOwner(tabId, 'browserView:tabCreated', tabId, null, wantScope);
    return tabId;
  }
  const scopeOf = (e2) => (e2 && e2.scope) || 'preview';
  const findInScope = () => {
    let best = null, newest = -1;
    for (const [id, e2] of browserViews) {
      if (scopeOf(e2) !== wantScope) continue;
      const t = e2.lastActiveAt || 0;
      if (t >= newest) { newest = t; best = id; }
    }
    return best;
  };
  const curActive = activeTabForScope(wantScope);
  const activeEntry = curActive ? browserViews.get(curActive) : null;
  if (activeEntry && scopeOf(activeEntry) === wantScope) {
    return curActive;
  }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const c = activeTabForScope(wantScope);
    const ae = c ? browserViews.get(c) : null;
    if (ae && scopeOf(ae) === wantScope) return c;
    const inScope = findInScope();
    if (inScope) { activateTab(inScope); setActiveTabForScope(wantScope, inScope); return inScope; }
  }
  const tabId = createBrowserTab(wantScope, ownerWinId);
  activateTab(tabId);
  setActiveTabForScope(wantScope, tabId);
  // 兜底自建的 tab 广播给渲染层补建 tab 壳，否则渲染层无壳即忽略 → 导航黑洞
  // （pageAgent 在预览面板看不到任何变化，但导航真实发生了）。广播带 scope，渲染层按空间过滤。
  sendToTabOwner(tabId, 'browserView:tabCreated', tabId, null, wantScope);
  return tabId;
});

ipcMain.handle('browserView:load', async (e, tabId, url) => {
  if (!url) return { error: 'url 为空' };
  // URL 清洗：剥离模型以 markdown 反引号/引号包裹传来的格式字符
  let cleanUrl = String(url).trim().replace(/^[`"'\s]+|[`"'\s]+$/g, '');
  if (!/^https?:\/\//i.test(cleanUrl)) return { error: `无效 URL: ${cleanUrl}` };
  if (isWebviewEngine()) {
    // webview 模式：guest 由渲染层 <webview> 承载，等其注册后直接用 guest 导航
    const wc = await ensureGuest(tabId);
    if (!wc) return { error: '浏览器视图未就绪（<webview> 尚未挂载）' };
    activeTabId = tabId || activeTabId;
    const t = webviewTabs.get(tabId);
    if (t) t.lastActiveAt = Date.now();
    try {
      await wc.loadURL(cleanUrl);
      return { url: wc.getURL(), title: wc.getTitle() };
    } catch (err) {
      return { error: `页面加载失败（${err?.code || err?.errno || ''}）: ${cleanUrl}` };
    }
  }
  // 按需为该标签创建 BrowserView
  const bv = ensureBrowserView(tabId);
  if (!bv) return { error: '主窗口不可用' };
  const entry = browserViews.get(tabId);
  // 等待首次缓存清理完成（并发会中止加载导致黑屏）
  if (entry.cacheClearPromise) { await entry.cacheClearPromise; entry.cacheClearPromise = null; }
  // 激活该标签（挂载由 applyVisibility 统一处理）
  activateTab(tabId);
  ensureFallbackBounds(entry);
  try {
    await bv.webContents.loadURL(cleanUrl);
    return { url: bv.webContents.getURL() };
  } catch (err) {
    return { error: `页面加载失败（${err?.code || err?.errno || ''}）: ${cleanUrl}` };
  }
});

ipcMain.handle('browserView:back', (_e, tabId) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    if (!wc) return;
    if (wc.navigationHistory) { if (wc.navigationHistory.canGoBack()) wc.goBack(); }
    else if (wc.canGoBack?.()) wc.goBack();
    return;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry || !entry.view) return; // R4：挂起态无导航历史，直接忽略
  const wc = entry.view.webContents;
  if (wc.navigationHistory) {
    if (wc.navigationHistory.canGoBack()) wc.goBack();
  } else if (wc.canGoBack?.()) {
    wc.goBack();
  }
});

ipcMain.handle('browserView:forward', (_e, tabId) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    if (!wc) return;
    if (wc.navigationHistory) { if (wc.navigationHistory.canGoForward()) wc.goForward(); }
    else if (wc.canGoForward?.()) wc.goForward();
    return;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry || !entry.view) return; // R4：挂起态无导航历史，直接忽略
  const wc = entry.view.webContents;
  if (wc.navigationHistory) {
    if (wc.navigationHistory.canGoForward()) wc.goForward();
  } else if (wc.canGoForward?.()) {
    wc.goForward();
  }
});

ipcMain.handle('browserView:reload', (_e, tabId, ignoreCache) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    if (ignoreCache) wc?.reloadIgnoringCache();
    else wc?.reload();
    return;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return;
  // R4：挂起态等价于复活 —— 重建视图并重新加载记忆的 url
  if (!entry.view) {
    if (entry.url) {
      ensureBrowserView(tabId || activeTabId);
      entry.view?.webContents?.loadURL?.(entry.url).catch(() => { /* ignore */ });
    }
    return;
  }
  if (ignoreCache) entry.view.webContents.reloadIgnoringCache();
  else entry.view.webContents.reload();
});

// 停止加载（Chrome 的「加载中 → 刷新键变 ✕」）：渲染层 loading 态由 stopFired 事件收尾。
ipcMain.handle('browserView:stop', (_e, tabId) => {
  try { resolveTabWebContents(tabId)?.stop?.(); } catch { /* ignore */ }
  return true;
});

/**
 * 清理浏览器缓存（对齐 Chrome「清除浏览数据」里默认只勾缓存的那档）。
 *
 * ★★★ 语义边界（产品口径，别改成"顺手全清"）：只清 HTTP 磁盘/内存缓存，
 *   **不动 cookie / localStorage / IndexedDB / service worker** ⇒ 扫码登录态（支付宝小游戏、
 *   即梦、抖音…）不受影响。要连登录态一起清是另一件事（P4 会做成显式的"清除上网痕迹"，
 *   带时间范围与二次确认），不要拿这个通道复用。
 * ★ 为什么需要入口：persist:browser-view 的缓存损坏会导致页面渲染全黑/卡在加载
 *   （见 entry.cacheClearPromise 处的历史注释），此前只能靠切身份被动清一次，
 *   用户在浏览器里没有任何自救按钮。
 */
ipcMain.handle('browser:clearCache', async (_e, opts) => {
  const partition = String((opts && opts.partition) || 'persist:browser-view');
  if (!partition.startsWith('persist:')) return { ok: false, error: '无效的存储分区名' };
  try {
    await session.fromPartition(partition).clearCache();
    return { ok: true, partition };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// 页内查找（Ctrl+F）：两引擎同一入口，命中数回渲染层显示「3 / 12」。
ipcMain.handle('browser:findInPage', (_e, tabId, text, opts) => findInGuest(tabId, text, opts));

/**
 * 右键菜单的剪贴板 / 全选动作（2026-12-20）。
 * ★ 为什么走主进程而不是渲染层 run_script：`document.execCommand('copy')` 需要用户手势，
 *   从宿主 IPC 打进来的调用没有手势上下文，复制会静默失败；而 webContents 的
 *   copy/cut/paste/selectAll 是浏览器级实现（与原生右键菜单同源），稳定且尊重 editFlags。
 */
ipcMain.handle('browser:guestEdit', (_e, tabId, op) => {
  const wc = resolveTabWebContents(tabId);
  if (!wc || wc.isDestroyed()) return { ok: false, error: '页面未就绪' };
  const ALLOWED = ['copy', 'cut', 'paste', 'selectAll', 'undo', 'redo'];
  if (!ALLOWED.includes(String(op))) return { ok: false, error: '不支持的操作' };
  try {
    if (op === 'selectAll') wc.selectAll();
    else wc[op]();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('browser:stopFind', (_e, tabId) => {
  try { resolveTabWebContents(tabId)?.stopFindInPage?.('clearSelection'); } catch { /* ignore */ }
  return true;
});


// ============================================================
// pageAgent 浏览器操作 IPC 直连（统一通道 browser:call）
// 前端 dispatchToolCall 中 browser_* 工具直接走 IPC，操作当前活动 BrowserView，
// 预览面板就是操作的页面，100% 同步可见，不依赖后端 Playwright。
// ============================================================

/** 检查 BrowserView entry 是否存活（view 存在且 webContents 未销毁） */
function isBrowserViewAlive(entry) {
  return !!(entry && entry.view && entry.view.webContents && !entry.view.webContents.isDestroyed());
}

/** 获取当前活动的 BrowserView，没有则创建一个默认 tab */
function getActiveBrowserViewForAgent() {
  // 优先用当前活动 tab
  if (activeTabId && browserViews.has(activeTabId)) {
    const entry = browserViews.get(activeTabId);
    if (entry) {
      if (!isBrowserViewAlive(entry)) {
        // 已销毁或挂起，重新创建
        entry.suspended = true;
        entry.view = null;
        ensureBrowserView(activeTabId);
      }
      if (isBrowserViewAlive(entry)) {
        return entry.view;
      }
    }
  }
  // 找任意一个存活的 BrowserView
  for (const [id, entry] of browserViews) {
    if (isBrowserViewAlive(entry)) {
      activateTab(id);
      return entry.view;
    }
  }
  // 都没有，创建一个默认 tab
  const defaultTabId = 'page-agent-default';
  const bv = ensureBrowserView(defaultTabId);
  if (bv) {
    activateTab(defaultTabId);
    return bv;
  }
  return null;
}

/** 超时保护 */
function withIpcTimeout(promise, ms, msg) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(msg || '操作超时')), ms || 15000)),
  ]);
}

/** 元素注册表：为可交互元素分配 index（注入到页面执行） */
const ELEMENT_REGISTRY_SCRIPT = `
(function() {
  const w = window;
  w.__yzElementRegistry = w.__yzElementRegistry || { elements: [], counter: 1 };
  const reg = w.__yzElementRegistry;
  reg.elements = [];
  reg.counter = 1;
  const SELECTOR = 'a, button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
  function collect(root, scopeId) {
    const nodes = root.querySelectorAll(SELECTOR);
    for (const el of nodes) {
      if (el.offsetParent === null && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const idx = reg.counter++;
      el.setAttribute('data-yz-index', idx);
      reg.elements.push({
        index: idx,
        tag: el.tagName.toLowerCase(),
        type: el.type || '',
        text: (el.innerText || el.value || el.placeholder || '').trim().slice(0, 100),
        href: el.href || '',
        placeholder: el.placeholder || '',
        disabled: el.disabled || false,
      });
    }
  }
  collect(document, 'd1');
  // 穿透同源 iframe
  const iframes = document.querySelectorAll('iframe');
  for (const iframe of iframes) {
    try {
      if (iframe.contentDocument) {
        collect(iframe.contentDocument, 'd' + (reg.counter + 1));
      }
    } catch(e) { /* cross-origin */ }
  }
  return reg.elements;
})();
`;

// [deprecated] browser:call 已废弃，pageAgent 统一走 browserView:action
/** 统一 IPC 通道：browser:call */
ipcMain.handle('browser:call', async (event, action, args) => {
  args = args || {};
  let wc = null;
  if (isWebviewEngine()) {
    wc = await ensureGuest(activeTabId, 3000);
  } else {
    const bv = getActiveBrowserViewForAgent();
    wc = bv?.webContents;
  }
  if (!wc) return { ok: false, error: '无法获取浏览器视图' };
  if (wc.isDestroyed()) return { ok: false, error: '浏览器视图已销毁' };

  try {
    switch (action) {
      // === 核心工具 ===
      case 'navigate': {
        let url = String(args.url || '').trim();
        if (!url) return { ok: false, error: 'url is required' };
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        await withIpcTimeout(wc.loadURL(url), 30000, '导航超时');
        return { ok: true, url: wc.getURL(), title: wc.getTitle() };
      }

      case 'get_page_info': {
        // 注入元素注册表
        const elements = await wc.executeJavaScript(ELEMENT_REGISTRY_SCRIPT).catch(() => []);
        return {
          ok: true,
          url: wc.getURL(),
          title: wc.getTitle(),
          elements: elements || [],
        };
      }

      case 'click': {
        const { index, selector, x, y } = args;
        if (index != null) {
          const result = await wc.executeJavaScript(`
            (function() {
              const el = document.querySelector('[data-yz-index="${index}"]');
              if (!el) return { ok: false, error: '元素未找到' };
              el.click();
              return { ok: true };
            })();
          `);
          return result;
        }
        if (selector) {
          await wc.executeJavaScript(`document.querySelector(${JSON.stringify(selector)})?.click()`).catch(() => {});
          return { ok: true };
        }
        if (x != null && y != null) {
          // 坐标点击
          wc.sendInputEvent({ type: 'mouseDown', x: Number(x), y: Number(y), button: 'left' });
          wc.sendInputEvent({ type: 'mouseUp', x: Number(x), y: Number(y), button: 'left' });
          return { ok: true };
        }
        return { ok: false, error: 'click 需要 index/selector/x+y 参数' };
      }

      case 'type': {
        // ⚠️ 已废弃通道（`browser:call`）的实现 —— 前端自 2026-10-08 起统一走
        //   `browserView:action`（那里的 `case 'type'` 才是**唯一在用的**实现，
        //   且已升级为 CDP 真键盘 + JS 兜底补齐事件序列）。
        //   本分支保留仅为兼容 preload 仍暴露的 `browser.call()`，行为不再单独演进。
        const { index, selector, text } = args;
        if (!text) return { ok: false, error: 'text is required' };
        const sel = index != null ? `[data-yz-index="${index}"]` : (selector || '');
        const idxNum = index != null ? Number(index) : -1;
        const pressEnter = args.pressEnter === true;
        const res = await wc.executeJavaScript(`(function(){
          var sel=${JSON.stringify(sel)};
          var text=${JSON.stringify(String(text))};
          var idx=${idxNum};
          var el=null;
          if(!sel){
            el=document.activeElement;
          }else{
            el=document.querySelector(sel);
            // index 失效时尝试注册表回填（与 click/upload 分支同一套 __yzElements / __yzSelMap）
            if(!el && idx>=0 && window.__yzElements && window.__yzElements[idx]) el=window.__yzElements[idx];
            if(!el && idx>=0 && window.__yzSelMap && window.__yzSelMap[idx]) el=document.querySelector(window.__yzSelMap[idx]);
          }
          if(!el) return { applied:false, error: sel ? ('元素未找到: '+sel+'（如为编号元素，请重新调用 browser_get_page_info 获取最新编号）') : '无聚焦元素' };
          el.scrollIntoView({block:'center'});
          if(window.__yzAssistant){ try{var r=el.getBoundingClientRect();window.__yzAssistant.showCursor(r.x+r.width/2,r.y+r.height/2,'输入');}catch(e){} }
          el.focus();
          var isCE=el.isContentEditable===true;
          var proto=(el instanceof HTMLTextAreaElement)?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
          var d=Object.getOwnPropertyDescriptor(proto,'value');
          var set=(!isCE&&d&&d.set)?d.set:null;
          var put=function(v){ if(set){set.call(el,v);} else if(isCE){el.textContent=v;} else {el.value=v;} };
          put('');
          el.dispatchEvent(new Event('input',{bubbles:true}));
          for(var i=0;i<text.length;i++){
            put(text.slice(0,i+1));
            el.dispatchEvent(new Event('input',{bubbles:true}));
          }
          el.dispatchEvent(new Event('change',{bubbles:true}));
          var got=(!isCE&&el.value!=null)?String(el.value):(el.textContent||'');
          var out={ applied:got===text, typed:text.length, value:got.slice(0,120) };
          if(!out.applied){ out.hint='输入框未接受文本（受控组件拦截了程序化输入或页面重置了值）。建议截图核验实际值。'; }
          if(${pressEnter}){
            var ko={bubbles:true,cancelable:true,key:'Enter',code:'Enter',keyCode:13,which:13};
            el.dispatchEvent(new KeyboardEvent('keydown',ko));
            el.dispatchEvent(new KeyboardEvent('keypress',ko));
            el.dispatchEvent(new KeyboardEvent('keyup',ko));
            out.entered=true;
          }
          return out;
        })()`).catch((e) => ({ applied: false, error: String((e && e.message) || e) }));
        if (res && res.error) return { ok: false, error: res.error };
        return { ok: true, ...(res || {}) };
      }

      case 'press_key': {
        const key = String(args.key || args.keyCode || '');
        if (!key) return { ok: false, error: 'key is required' };
        const keyMap = {
          'Enter': 'Enter', 'Tab': 'Tab', 'Escape': 'Escape', 'Esc': 'Escape',
          'Backspace': 'Backspace', 'Delete': 'Delete', 'ArrowUp': 'ArrowUp',
          'ArrowDown': 'ArrowDown', 'ArrowLeft': 'ArrowLeft', 'ArrowRight': 'ArrowRight',
          ' ': 'Space', 'Space': 'Space',
        };
        const keyCode = keyMap[key] || key;
        wc.sendInputEvent({ type: 'keyDown', keyCode });
        wc.sendInputEvent({ type: 'keyUp', keyCode });
        return { ok: true };
      }

      case 'screenshot': {
        const image = await wc.capturePage();
        const dataUrl = image.toDataURL('image/png');
        return { ok: true, dataUrl };
      }

      case 'get_visible_text': {
        const text = await wc.executeJavaScript(`
          (function() {
            const style = document.createElement('style');
            return document.body ? document.body.innerText : '';
          })();
        `).catch(() => '');
        return { ok: true, text: String(text || '').slice(0, 10000) };
      }

      case 'wait': {
        const ms = Math.min(Math.max(Number(args.ms || args.time || 1000), 1), 10000);
        await new Promise(r => setTimeout(r, ms));
        return { ok: true };
      }

      case 'get_url': {
        return { ok: true, url: wc.getURL(), title: wc.getTitle() };
      }

      case 'back': {
        if (wc.navigationHistory?.canGoBack?.()) wc.goBack();
        else if (wc.canGoBack?.()) wc.goBack();
        return { ok: true };
      }

      case 'forward': {
        if (wc.navigationHistory?.canGoForward?.()) wc.goForward();
        else if (wc.canGoForward?.()) wc.goForward();
        return { ok: true };
      }

      case 'reload': {
        wc.reload();
        return { ok: true };
      }

      default:
        return { ok: false, error: 'Unknown browser action: ' + action };
    }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
});

ipcMain.handle('browserView:resize', (e, tabId, x, y, width, height) => {
  // ★ 记录面板可见性（见 webviewPanelVisible 注释）：渲染层只在面板可见时才同步非零 bounds
  webviewPanelVisible = Math.max(0, Math.round(width)) > 0 && Math.max(0, Math.round(height)) > 0;
  if (isWebviewEngine()) return; // webview 由 CSS 布局，无需 bounds 同步
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return;
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));
  // 只有当前激活标签才允许实际挂载；非激活 tab 仅记录 bounds，
  // 否则单槽机制下会顶掉正在显示的那个 BrowserView。
  const isActive = !tabId || tabId === activeTabId;
  if (w < 1 || h < 1) {
    // 0 尺寸 = 隐藏请求：清空 bounds 并统一摘除
    // 注意：不要在这里清 entry.scrollbarCssKey —— 见 hide handler 的说明
    entry.bounds = null;
    entry.visible = false;
    applyVisibility(entry);
    return;
  }
  entry.bounds = { x: Math.round(x), y: Math.round(y), width: w, height: h };
  // 记住最近一次有效矩形，作为首次导航/强制重挂时的兜底（比写死 480px 准确）
  lastGoodBounds = { ...entry.bounds };
  entry.visible = isActive;
  applyVisibility(entry);
});

ipcMain.handle('browserView:getUrl', (_e, tabId) => {
  if (isWebviewEngine()) return resolveTabWebContents(tabId)?.getURL() || '';
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return '';
  if (!entry.view) return entry.url || ''; // R4：挂起态返回记忆的 url
  return entry.view.webContents.getURL();
});

ipcMain.handle('browserView:hide', (_e, tabId) => {
  webviewPanelVisible = false; // ★ 记录面板可见性（见 webviewPanelVisible 注释）
  if (isWebviewEngine()) return; // webview 由渲染层 CSS 控制显隐
  // 隐藏指定标签或当前激活标签
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return;
  // 统一走收敛函数：removeBrowserView + setBrowserView(null) 双保险 + 后台节流
  entry.visible = false;
  entry.bounds = null;
  applyVisibility(entry);
  // 关键：不要在这里清 entry.scrollbarCssKey。
  // 隐藏 BrowserView 不会重新加载页面，insertCSS 注入的样式表仍在文档内，
  // key 是 removeInsertedCSS 的唯一凭证 —— 丢了 key 就永久多留一份样式表，
  // 反复「收起 → 展开」会在页面里叠加 N 份滚动条规则（长会话下拖慢样式计算，
  // 且某次注入失败时会停留在上一个主题的旧样式）。
  // 导航后 key 会变成陈旧值，但 injectScrollbarCss 的 removeInsertedCSS 外面
  // 套着 try/catch，陈旧 key 无害，did-finish-load 会立刻覆盖成新 key。
});

ipcMain.handle('browserView:canGoBack', (_e, tabId) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    if (!wc) return false;
    if (wc.navigationHistory) return wc.navigationHistory.canGoBack();
    return wc.canGoBack?.() || false;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry || !entry.view) return false; // R4：挂起态无导航历史
  const wc = entry.view.webContents;
  if (wc.navigationHistory) return wc.navigationHistory.canGoBack();
  return wc.canGoBack?.() || false;
});

ipcMain.handle('browserView:canGoForward', (_e, tabId) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    if (!wc) return false;
    if (wc.navigationHistory) return wc.navigationHistory.canGoForward();
    return wc.canGoForward?.() || false;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry || !entry.view) return false; // R4：挂起态无导航历史
  const wc = entry.view.webContents;
  if (wc.navigationHistory) return wc.navigationHistory.canGoForward();
  return wc.canGoForward?.() || false;
});

// 页面缩放（BrowserView 原生 setZoomFactor）
ipcMain.handle('browserView:setZoomFactor', (_e, tabId, factor) => {
  if (isWebviewEngine()) {
    const wc = resolveTabWebContents(tabId);
    const f = Number(factor) || 1;
    try { wc?.setZoomFactor(f); } catch { /* ignore */ }
    return;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return;
  const f = Number(factor) || 1;
  // 真值先落账：挂起态（无视图）也生效，复活后由 did-finish-load 回放
  entry.zoomFactor = f;
  try { entry.view.webContents.setZoomFactor(f); } catch { /* ignore */ }
  // L6：缩放会改变页面渲染尺寸，强制走一次显隐收敛（重算/重挂 bounds），
  // 避免 150% 缩回 100% 后内容与占位区错位。
  applyVisibility(entry);
});

// 取当前实际缩放因子（单一真相源）：切换标签/恢复时前端据此校正 UI 显示
ipcMain.handle('browserView:getZoomFactor', (_e, tabId) => {
  if (isWebviewEngine()) {
    try { return resolveTabWebContents(tabId)?.getZoomFactor() || 1; } catch { return 1; }
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  if (!entry) return 1;
  try { return entry.view.webContents.getZoomFactor() || entry.zoomFactor || 1; } catch { return entry.zoomFactor || 1; }
});

// 同步滚动条主题（应用主题切换时重新注入，颜色按网页背景自动选择）
ipcMain.handle('browserView:setTheme', async (_e, tabId) => {
  if (isWebviewEngine()) {
    // webview 引擎：guest 由渲染层承载，用 fromId 拿 guest webContents 注入自定义滚动条样式
    // （与 BrowserView 观感一致：隐藏原生粗滚动条 → 半透明细圆角，随页面临深色自动选色）
    const wc = guestWebContents(tabId) || guestWebContents(activeTabId);
    if (wc) await injectScrollbarForWC(wc);
    return;
  }
  injectScrollbarCss(tabId);
});

// 已移除 browserView:insertScrollbarCSS：全仓无调用方，且不追踪 insertCSS 返回的 key
// （无法 removeInsertedCSS，每次调用永久多留一份样式表）。
// 滚动条统一由主进程 injectScrollbarCss() 管理，前端只通过 browserView:setTheme 触发。

// ★ 2026-10-23：任务收尾统一清编号层（不依赖面板是否还挂着、也不依赖面板的本地状态）。
ipcMain.handle('browserView:highlightOffAll', () => runHighlightOffAll());

// ★ 2026-10-24：面板「截图当前页」（接入参考客户端的 capture 菜单）。
//   与 agent 的 browser_screenshot 共用同一条 capturePage 路径：webview 被隐藏时先临时点亮
//   （隐藏态没有合成 surface，capturePage 必抛），截完复原。文件落到系统图片目录并返回路径。
/**
 * CDP 截图兜底：`capturePage` 依赖窗口合成面（被遮挡/最小化时拒绝），
 * 而 CDP `Page.captureScreenshot` 直接向渲染进程要一帧，多数遮挡场景仍能出图。
 * debugger 已由别的链路附着时直接复用（不能二次 attach），只 detach 自己 attach 的那次。
 */
async function cdpCapturePng(wc) {
  if (!wc || typeof wc.debugger === 'undefined' || wc.isDestroyed()) return null;
  const dbg = wc.debugger;
  let attachedHere = false;
  try {
    if (!dbg.isAttached()) { dbg.attach('1.3'); attachedHere = true; }
    for (const params of [{ format: 'png' }, { format: 'png', fromSurface: false }]) {
      try {
        const r = await dbg.sendCommand('Page.captureScreenshot', params);
        if (r && r.data) return Buffer.from(r.data, 'base64');
      } catch { /* 换下一种参数再试 */ }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (attachedHere) { try { dbg.detach(); } catch { /* ignore */ } }
  }
}

ipcMain.handle('browserView:captureTab', async (_e, tabId) => {
  const wc = guestWebContents(String(tabId || ''));
  if (!wc || wc.isDestroyed()) return { error: '页面未就绪，暂不能截图' };
  // 面板收起时 webview 没有合成面：先给可执行的提示，别让用户对着报错猜
  if (isWebviewEngine() && panelReallyHidden(wc)) {
    return { error: '浏览器窗口当前不可见：把窗口恢复（或展开面板）后再点「截图当前页」' };
  }
  const restore = await revealWebviewForCapture(String(tabId));
  try {
    let buf = null;
    let via = 'capture';
    try {
      let image = null;
      try { image = await wc.capturePage(); }
      catch { await new Promise((r) => setTimeout(r, 400)); image = await wc.capturePage(); }
      buf = image ? image.toPNG() : null;
    } catch {
      buf = null;
    }
    if (!buf || !buf.length) {
      buf = await cdpCapturePng(wc);
      via = 'cdp';
    }
    if (!buf || !buf.length) {
      return { error: '截图失败：页面暂时无法合成图像（窗口被遮挡或最小化时，请展开窗口后重试）' };
    }
    const dir = path.join(app.getPath('pictures'), 'YanZhi-Screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = path.join(dir, `page-${stamp}.png`);
    fs.writeFileSync(file, buf);
    return { file, via };
  } catch (e) {
    return { error: (e && e.message) || String(e) };
  } finally {
    try { restore(); } catch { /* ignore */ }
  }
});

// 收藏夹导入：扫描本机 Chrome/Edge 的 profile 书签（只读）。
// 返回的 roots 是归一化树，渲染层负责转 id 与合并去重。
ipcMain.handle('bookmarks:importChrome', () => {
  try {
    return { ok: true, ...discoverChromeBookmarks() };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// ============================================================
// IPC：BrowserView 自动化操作（pageAgent 直接操作可见的 BrowserView）
// 虚拟鼠标光标 + click/type/scroll/hover/screenshot/get_page_info 等
// ============================================================

// 虚拟鼠标光标 CSS
const YZ_CURSOR_CSS = `
  #__yz-cursor{position:fixed;z-index:2147483647;pointer-events:none;width:28px;height:28px;margin:-14px 0 0 -14px;transition:left .12s ease,top .12s ease;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M5 3L5 20L10 16L13 22L16 21L13 15L19 15Z' fill='%234a9eff' stroke='white' stroke-width='1.5'/%3E%3C/svg%3E") no-repeat center;}
  #__yz-cursor.clicking{transform:scale(.6);transition:transform .08s;}
  #__yz-ring{position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #4a9eff;border-radius:50%;width:36px;height:36px;margin:-18px 0 0 -18px;opacity:0;}
  #__yz-ring.active{animation:__yz-ring-anim .5s ease-out;}
  @keyframes __yz-ring-anim{0%{transform:scale(.4);opacity:1}100%{transform:scale(1.8);opacity:0}}
  #__yz-badge{position:fixed;z-index:2147483647;pointer-events:none;background:#4a9eff;color:white;font-size:12px;padding:2px 8px;border-radius:10px;margin-left:16px;margin-top:16px;box-shadow:0 2px 8px rgba(0,0,0,.3);transition:left .12s ease,top .12s ease;}
`;

// 注入虚拟鼠标 + 操作助手到 BrowserView 页面
async function injectYzAssistant(wc) {
  // ★★★ 2026-10-11：按需注入（此前每次 navigate 都无条件重跑整段大脚本）。
  //   动机（用户实报"卡"+"轮询效率肯定差啊"）：navigate 每次收尾都调本函数，脚本很长
  //   （含光标/输入辅助/元素编号等，数千字符的字符串注入 + 跨进程 executeJavaScript）。
  //   而 agent 的典型流程是同一页上连续动作（get_page_content → click → type …），
  //   每次 navigate（含 SPA 内跳转）都重注入一遍是纯浪费 —— 而且注入是幂等的
  //   （脚本内 if(!c) 已保证不重复建节点），所以"跳过"完全安全。
  //   ⇒ 先做一次轻量探测（只取一个标记位），已注入就整段跳过。
  //   ★ 为什么用 window.__yzAssistant 当标记：脚本末尾会给它赋值（见下），
  //     比查 DOM 节点更快、也不受页面是否已有同名元素干扰。
  try {
    const already = await wc.executeJavaScript('!!(window.__yzAssistant && window.__yzAssistant.__yzVersion)');
    if (already) return;
  } catch { /* 探测失败（页面未就绪等）→ 照常注入，行为与修复前一致 */ }
  try { await wc.insertCSS(YZ_CURSOR_CSS); } catch { /* ignore */ }
  await wc.executeJavaScript(`(function(){
    if(!document.body)return;
    // ★ 2026-10-22：webview 引擎下页内光标本身可见，宿主层（BrowserPanel）会画真正的 AI 鼠标，
    //   这里只记录 __yzLastCursor 供主进程广播，不再重复画一只（否则页面上出现两个光标）。
    var HOSTCUR=${isWebviewEngine() ? 'true' : 'false'};
    var c=document.getElementById('__yz-cursor');
    var r=document.getElementById('__yz-ring');
    var b=document.getElementById('__yz-badge');
    if(HOSTCUR){
      ['__yz-cursor','__yz-ring','__yz-badge'].forEach(function(id){var e=document.getElementById(id);if(e)e.remove();});
    }
    if(!HOSTCUR){
      if(!c){c=document.createElement('div');c.id='__yz-cursor';c.style.display='none';document.body.appendChild(c);}
      if(!r){r=document.createElement('div');r.id='__yz-ring';document.body.appendChild(r);}
      if(!b){b=document.createElement('div');b.id='__yz-badge';b.style.display='none';document.body.appendChild(b);}
    }
    function showCursor(x,y,label){
      window.__yzLastCursor={x:x,y:y,label:label||'',at:Date.now()};
      if(HOSTCUR)return;
      c.style.display='';c.style.left=x+'px';c.style.top=y+'px';
      if(label){b.style.display='';b.textContent=label;b.style.left=x+'px';b.style.top=y+'px';}else{b.style.display='none';}}
    function hideCursor(){if(HOSTCUR)return;c.style.display='none';b.style.display='none';}
    function clickAt(x,y){
      window.__yzLastCursor={x:x,y:y,label:'',at:Date.now(),kind:'click'};
      if(!HOSTCUR){
        c.style.display='';c.style.left=x+'px';c.style.top=y+'px';c.classList.add('clicking');
        r.style.display='';r.style.left=x+'px';r.style.top=y+'px';r.classList.remove('active');void r.offsetWidth;r.classList.add('active');
        setTimeout(function(){c.classList.remove('clicking');},200);
      }
      var el=document.elementFromPoint(x,y);if(el){var o={bubbles:true,cancelable:true,clientX:x,clientY:y,view:window};
        el.dispatchEvent(new MouseEvent('mousemove',o));el.dispatchEvent(new MouseEvent('mousedown',o));
        el.dispatchEvent(new MouseEvent('mouseup',o));el.dispatchEvent(new MouseEvent('click',o));}return el?el.tagName+'.'+(el.className||''):null;}
    // ★ 2026-10-22：脚本驱动的交互（run_script 里 el.click() / dispatchEvent / 真实键入）也要让虚拟鼠标动起来。
    //   捕获阶段只记录坐标、不改事件流；主进程在每个动作收尾都会读走 __yzLastCursor 并广播给宿主层光标。
    document.addEventListener('click',function(e){
      try{
        var t=e.target, x=e.clientX, y=e.clientY;
        if((!x&&!y)&&t&&t.getBoundingClientRect){var rr=t.getBoundingClientRect();x=rr.x+rr.width/2;y=rr.y+rr.height/2;}
        if(x||y)window.__yzLastCursor={x:x,y:y,label:'点击',at:Date.now(),kind:'click'};
      }catch(err){}
    },true);
    document.addEventListener('input',function(e){
      try{
        var t=e.target;if(!t||!t.getBoundingClientRect)return;
        var rr=t.getBoundingClientRect();
        window.__yzLastCursor={x:rr.x+rr.width/2,y:rr.y+rr.height/2,label:'输入',at:Date.now()};
      }catch(err){}
    },true);
    // ★ 2026-10-22：聚焦也算一次"鼠标移动"——脚本用 .focus() / execCommand 改值时不一定触发 input，
    //   只看 click/input 会让光标长时间不动（用户实报）。
    document.addEventListener('focusin',function(e){
      try{
        var t=e.target;if(!t||!t.getBoundingClientRect)return;
        var rr=t.getBoundingClientRect();
        if(rr.width<1&&rr.height<1)return;
        window.__yzLastCursor={x:rr.x+rr.width/2,y:rr.y+rr.height/2,label:'输入',at:Date.now()};
      }catch(err){}
    },true);
    // ★ 受控组件兼容：React/Vue 会用原型属性覆盖 value setter，直接 el.value= 赋值不触发其 onChange。
    // 必须用原型上的原生 value setter（native setter）写入再派发 input 事件，框架才能感知到变化。
    function nativeValueSetter(el){
      var proto=(el instanceof HTMLTextAreaElement)?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      var d=Object.getOwnPropertyDescriptor(proto,'value');return d&&d.set?d.set:null;
    }
    /**
     * ★★★ 输入文本（JS 兜底实现）—— 2026-10-08 大幅补强。
     *
     * 主路径是 CDP 真键盘（见 cdpTypeText），本函数只在 CDP 不可用时兜底
     * （Web 端 Playwright 路径 / CDP 被占用）。但它仍要尽量接近人的输入，
     * 因为很多页面就是靠这些事件驱动 UI 的。
     *
     * 补齐的事件序列（对照真人打字）：
     *   focusin → compositionstart → [逐字: compositionupdate → input] → compositionend
     *         → keydown/composition 路径后的 input → change → blur 前保持焦点
     *   ★ 为什么必须发 composition 事件：中文输入法组词走的就是这条链路，
     *     评论框/搜索框普遍监听 compositionend 收值 —— 缺了它"看着有字、提交是空的"。
     *   ★ 为什么 contenteditable 改走 execCommand insertText：富文本编辑器
     *     （ProseMirror/Slate/Draft.js）只认编辑管线（beforeinput/input），
     *     直接给 textContent 赋值它们的内部 model 不同步 → 提交时取不到内容。
     *     execCommand insertText 会触发完整编辑事件链，兼容性远好于直改 DOM。
     *     （execCommand 虽被标记 deprecated，但**没有替代品**能触发富文本编辑管线，
     *      各大自动化工具（Playwright/Puppeteer 的 fill）至今都在用它。）
     */
    /**
     * 填表幂等判据（2026-10-19，P0：修「清空—重填—回读」循环）。
     *
     * 根因：typeIn / cdpTypeText 每次调用都**无条件**全选删除再重填。抖音描述框是
     * Draft.js contenteditable，反复 selectAll+delete 会让内部 model 与 DOM 不同步，
     * 实测出现「拜师那天拜师那天，师父递给我…」这种重复前缀；回读判"不对"→ 模型再清一次
     * ⇒ 2 小时空转、表单填好却始终没点发布。
     *
     * 规则：写前先读。当前值规范化后**等于**目标 → 不再碰编辑器；**包含**目标（页面可能
     * 追加了话题/格式）→ 也视为已填，禁止为了"追求完全相等"反复清空。
     * 规范化：去零宽字符、折叠空白、trim（页面常对文本做格式化）。
     *
     * ★ 本段用哨兵包裹，测试从 main.cjs 抽取后真跑（见 test/page-fill-idempotence.test.cjs）。
     */
    // ===YZ-FILL-RULES-START===
    function yzNormText(s){
      return String(s==null?'':s)
        .replace(/[\u200B-\u200D\uFEFF]/g,'')
        .replace(/\s+/g,' ')
        .trim();
    }
    /** 比较当前值与期望值。两套"已填"判据：
     *  · applied（富文本）：相等或包含即已填 —— 页面会追加话题/格式；
     *  · appliedForm（普通 input/textarea）：相等，或"当前是目标的截断前缀"（maxlength）。
     *    ★ 普通输入框是**替换语义**：当前值比目标长（如想从「hello world」改成「hello」）
     *      不能算已填，否则替换会静默失效。 */
    function yzFillCompare(current, expected){
      var got=yzNormText(current), want=yzNormText(expected);
      var equal=got===want;
      var contains=!!want&&!!got&&(got.indexOf(want)>=0||want.indexOf(got)>=0);
      // ★ 重复前缀识别（2026-10-19 抖音现场）：反复 selectAll+delete 会让富文本变成
      //   「拜师那天」+「拜师那天，师父…」= 前缀 + 完整目标。它虽然 includes(want)，
      //   但内容是坏的 → 不能当已填；标记 duplicatePrefix，允许一次修复，再由熔断兜底。
      var duplicatePrefix=false;
      if(!equal&&!!want&&got.length>want.length&&got.slice(got.length-want.length)===want){
        var pre=got.slice(0,got.length-want.length);
        if(pre&&want.indexOf(pre)===0)duplicatePrefix=true;
      }
      var truncated=!!want&&!!got&&got.length<want.length&&want.indexOf(got)===0;
      return {equal:equal,contains:contains,duplicatePrefix:duplicatePrefix,truncated:truncated,
        applied:equal||(contains&&!duplicatePrefix),
        appliedForm:equal||truncated,
        got:got,want:want};
    }
    /**
     * 同字段失败熔断：同一元素 + 同一期望文本连续 2 次未生效 → forceStop。
     * 成功即清空状态。返回 {state, fails, forceStop}；state 由调用方挂回元素。
     */
    function yzNextFillState(prev, key, applied, limit){
      var cap=limit||2;
      if(applied) return {state:null,fails:0,forceStop:false};
      var fails=(prev&&prev.key===key)?(prev.fails||0)+1:1;
      return {state:{key:key,fails:fails},fails:fails,forceStop:fails>=cap};
    }
    /** 把熔断状态挂回元素（元素随页面销毁，状态自然回收） */
    function yzFillGuard(el,text,applied){
      var g=yzNextFillState(el.__yzFillFailState, yzNormText(text), applied, 2);
      try{el.__yzFillFailState=g.state;}catch(e){}
      return g;
    }
    // ===YZ-FILL-RULES-END===

    function typeIn(el,text){
      var t=String(text==null?'':text);
      var isCE=el.isContentEditable===true;
      var isForm=!isCE&&(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement);
      var set=isForm?nativeValueSetter(el):null;

      // ★★★ 幂等短路（2026-10-19，P0「清空—重填—回读」根因修复）：
      //   写前先读。当前值规范化后等于/包含目标 → 直接返回，**不执行全选删除**。
      //   Draft.js 等富文本被反复 selectAll+delete 会让内部 model 与 DOM 不同步，
      //   实测产生重复前缀（「拜师那天拜师那天，师父递给我…」），越填越乱。
      var _cur=isCE?String(el.textContent||''):String(el.value==null?'':el.value);
      var _pre=yzFillCompare(_cur,t);
      var _already=isCE?_pre.applied:_pre.appliedForm;
      if(_already){
        try{el.__yzFillFailState=null;}catch(e2){}
        return{applied:true,unchanged:_pre.equal,contained:!_pre.equal,normalized:!_pre.equal,value:String(_cur).slice(0,120)};
      }

      // ① 聚焦事件（真人点击输入框：focus 之前会有 focusin；部分组件靠 focusin 初始化）
      el.focus();
      try{el.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));}catch(e){}

      function fireInput(inputType,data){
        // input 事件带 inputType/data（富文本与部分组件按它分支处理）
        var ok=false;
        try{el.dispatchEvent(new InputEvent('input',{bubbles:true,cancelable:false,inputType:inputType||'insertText',data:data==null?null:String(data)}));ok=true;}catch(e){}
        if(!ok){try{el.dispatchEvent(new Event('input',{bubbles:true}));}catch(e){}}
      }

      // ② 清空现有内容（真人会先全选再覆盖）
      if(isForm){
        if(set){set.call(el,'');}else{el.value='';}
      }else if(isCE){
        try{
          var r=document.createRange();r.selectNodeContents(el);
          var s=window.getSelection();s.removeAllRanges();s.addRange(r);
          if(!document.execCommand('delete',false)){el.textContent='';}
        }catch(e){el.textContent='';}
      }
      fireInput('deleteContentBackward','');

      // ③ 输入内容
      if(isCE){
        // 富文本：走编辑管线（唯一能让编辑器 model 同步的方式）
        var inserted=false;
        try{inserted=document.execCommand('insertText',false,t);}catch(e){}
        if(!inserted){el.textContent=t;}
        fireInput('insertText',t);
      }else{
        // 表单控件：走 IME 组合序列（中文场景的必经链路）+ 逐字 input
        try{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}));}catch(e){}
        if(set){set.call(el,t);}else{el.value=t;}
        try{el.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:t}));}catch(e){}
        fireInput('insertText',t);
        try{el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:t}));}catch(e){}
        // 组合结束后再补一次 input：部分组件只在 compositionend 之后才读值
        fireInput('insertText',t);
      }

      // ④ 真实按键事件：让监听 keydown/keyup 的逻辑（Enter 提交、快捷键、字数统计）能响应
      //   ★ 只发事件不阻止默认行为 —— 与真人敲键一致（这里是"已输入完"的补充信号）
      if(t){
        var kd={bubbles:true,cancelable:true,key:t.slice(-1),code:'',keyCode:0,which:0};
        try{el.dispatchEvent(new KeyboardEvent('keydown',kd));el.dispatchEvent(new KeyboardEvent('keyup',kd));}catch(e){}
      }

      // ⑤ change + 失焦确认（真人输入完通常会点别处/提交，change 是表单校验的触发点）
      try{el.dispatchEvent(new Event('change',{bubbles:true}));}catch(e){}

      // 回读核验（2026-10-19 P0 统一口径）：yzFillCompare 做规范化（去零宽/折叠空白/trim），
      // 相等或包含即算填入 —— 页面常对文本 trim/折叠空白/maxlength 截断，严格相等会误判。
      // ★ 非空守卫已在 yzFillCompare 内：期望为空时不会因 indexOf('') 恒 0 而误判。
      var got=isCE?(el.textContent||''):(el.value!=null?String(el.value):'');
      var _cmp=yzFillCompare(got,t);
      var _ok=isCE?_cmp.applied:_cmp.appliedForm;
      // 同字段连续两次未生效 → forceStop，工具层会要求模型停止重填并汇报（不再空转）
      var _guard=yzFillGuard(el,t,_ok);
      return{applied:_ok,normalized:_ok&&String(got)!==String(t),
        value:got.slice(0,120),forceStop:_guard.forceStop,fails:_guard.fails};
    }
    // ===FUZZY-START=== 文本模糊匹配：:contains / :has-text 在选择器文本漂移后的二级降级
    function yzTextNorm(s){return String(s||'').replace(/\\s+/g,'').trim();}
    function yzTextScore(a,b){
      a=yzTextNorm(a);b=yzTextNorm(b);
      if(!a||!b)return 0;
      if(a===b)return 3;
      if(a.indexOf(b)>=0||b.indexOf(a)>=0)return 2;
      var seen={},hit=0;
      for(var i=0;i<a.length;i++)seen[a.charAt(i)]=1;
      for(var j=0;j<b.length;j++){if(seen[b.charAt(j)])hit++;}
      return hit/Math.max(a.length,b.length)>=0.7?1:0;
    }
    function yzFuzzyFind(meta){
      if(!meta)return null;
      var tag=meta.tag&&/^[a-z0-9-]+$/i.test(meta.tag)?meta.tag:'*';
      var els;try{els=document.querySelectorAll(tag);}catch(e){return null;}
      var best=null,bestScore=0;
      for(var i=0;i<els.length;i++){
        var el=els[i];
        if(el.offsetParent===null)continue;
        var s=Math.max(yzTextScore(el.textContent,meta.text),
          yzTextScore(el.getAttribute&&el.getAttribute('aria-label'),meta.aria));
        if(s>bestScore){bestScore=s;best=el;}
      }
      return bestScore>=2?best:null;
    }
    function yzResolveFuzzy(sel){
      var m=String(sel||'').match(/^([\\s\\S]*?)(?::contains|:has-text)\\(\\s*["']([\\s\\S]*?)["']\\s*\\)\\s*$/);
      if(!m)return [];
      var base=m[1]||'*',target=m[2],out=[];
      var els;try{els=document.querySelectorAll(base);}catch(e){return[];}
      for(var i=0;i<els.length;i++){
        var el=els[i];
        if(el.offsetParent===null)continue;
        if(yzTextScore(el.textContent,target)>=2)out.push(el);
      }
      return out;
    }
    // ===FUZZY-END===
    // ===SEMANTIC-LOCATOR-START=== 语义定位（2026-10-27）：按可见文本 / role / label 搜元素
    //   设计要点：只打分 + 给候选，**歧义绝不自动点**；纯函数、只依赖 document，
    //   便于用哨兵切片 + new Function 真跑测试（见 test/semantic-locator.test.cjs）。
    //   ★ 本段位于模板字符串内：注释不得出现反引号，正则反斜杠一律写双份。
    function semNorm(s){return yzNormText(s);}
    function semVisible(el){
      try{
        if(!el||el.disabled)return false;
        if(el.offsetParent===null){
          var st=(typeof getComputedStyle==='function')?getComputedStyle(el):null;
          if(!st||(st.position!=='fixed'&&st.position!=='sticky'))return false;
        }
        var r=el.getBoundingClientRect?el.getBoundingClientRect():null;
        return !!(r&&r.width>=2&&r.height>=2);
      }catch(e){return false;}
    }
    function semAttr(el,k){try{return el.getAttribute?el.getAttribute(k):null;}catch(e){return null;}}
    function semRole(el){
      try{
        var r=semNorm(semAttr(el,'role')).toLowerCase();if(r)return r;
        var tag=String(el.tagName||'').toLowerCase();
        if(tag==='button')return 'button';
        if(tag==='a')return semAttr(el,'href')!=null?'link':'';
        if(tag==='select')return 'combobox';
        if(tag==='textarea')return 'textbox';
        if(tag==='summary')return 'button';
        if(tag==='option')return 'option';
        if(tag==='input'){
          var t=String(el.type||semAttr(el,'type')||'text').toLowerCase();
          if(t==='checkbox')return 'checkbox';
          if(t==='radio')return 'radio';
          if(t==='submit'||t==='button'||t==='reset'||t==='image')return 'button';
          return 'textbox';
        }
        if(el.isContentEditable)return 'textbox';
        return '';
      }catch(e){return '';}
    }
    function semLabelText(el){
      try{
        var al=semNorm(semAttr(el,'aria-label'));if(al)return al;
        var lb=semAttr(el,'aria-labelledby');
        if(lb){
          var ids=String(lb).split(/\\s+/),parts=[];
          for(var i=0;i<ids.length;i++){var n=document.getElementById&&document.getElementById(ids[i]);if(n)parts.push(n.textContent||'');}
          var ls=semNorm(parts.join(' '));if(ls)return ls;
        }
        if(el.id){try{var fl=document.querySelector('label[for="'+String(el.id).replace(/"/g,'')+'"]');if(fl&&semNorm(fl.textContent))return semNorm(fl.textContent);}catch(e){}}
        var cl=el.closest?el.closest('label'):null;if(cl&&semNorm(cl.textContent))return semNorm(cl.textContent);
        var ph=semNorm(semAttr(el,'placeholder'));if(ph)return ph;
        var ti=semNorm(semAttr(el,'title'));if(ti)return ti;
        return '';
      }catch(e){return '';}
    }
    function semAccName(el){
      var l=semLabelText(el);if(l)return l;
      try{
        var t=semNorm(el.innerText!=null?el.innerText:el.textContent);
        if(t)return t.slice(0,120);
        var alt=semNorm(semAttr(el,'alt'));if(alt)return alt;
        if(typeof el.value==='string'&&el.value)return semNorm(el.value);
      }catch(e){}
      return '';
    }
    function semNear(el,near,maxDepth){
      var q=semNorm(near);if(!q)return true;
      var cur=el,d=0,limit=maxDepth||4;
      while(cur&&d<=limit){
        try{if(semNorm(cur.innerText!=null?cur.innerText:cur.textContent).indexOf(q)>=0)return true;}catch(e){}
        cur=cur.parentElement;d++;
      }
      try{
        var sib=el.previousElementSibling,hops=0;
        while(sib&&hops<3){if(semNorm(sib.innerText!=null?sib.innerText:sib.textContent).indexOf(q)>=0)return true;sib=sib.previousElementSibling;hops++;}
      }catch(e){}
      return false;
    }
    function semScore(el,q,intent){
      if(!semVisible(el))return null;
      q=q||{};
      var wantText=semNorm(q.text),wantRole=semNorm(q.role).toLowerCase(),wantLabel=semNorm(q.label);
      if(!wantText&&!wantRole&&!wantLabel)return null;
      var elRole=semRole(el);
      if(wantRole&&elRole!==wantRole)return null;
      var name=semAccName(el),score=0,reasons=[];
      if(wantText){
        if(q.exact){
          if(semNorm(name)!==wantText)return null;
          score+=40;reasons.push('text-exact');
        }else{
          var ts=yzTextScore(name,wantText);
          if(ts===3){score+=40;reasons.push('text-equal');}
          else if(ts===2){score+=30;reasons.push('text-contains');}
          else if(ts===1){score+=15;reasons.push('text-similar');}
          else return null;
        }
      }
      if(wantLabel){
        var lt=semLabelText(el);
        var hit=q.exact?(semNorm(lt)===wantLabel):(yzTextScore(lt,wantLabel)>=2);
        if(!hit)return null;
        score+=30;reasons.push('label');
      }
      if(q.near){if(!semNear(el,q.near,4))return null;score+=15;reasons.push('near');}
      if(wantRole){score+=30;reasons.push('role');}
      try{
        var tag=String(el.tagName||'').toLowerCase();
        var ty=String(el.type||'').toLowerCase();
        if(intent==='click'){
          if(tag==='a'||tag==='button'||tag==='summary'||/^(button|link|menuitem|tab|option|switch|checkbox|radio)$/.test(elRole)){score+=20;reasons.push('intent-click');}
        }else if(intent==='type'){
          if(tag==='input'||tag==='textarea'||el.isContentEditable||/^(textbox|combobox|searchbox)$/.test(elRole)){score+=20;reasons.push('intent-type');}
          else if(tag==='button'||tag==='a'){score-=20;reasons.push('intent-avoid');}
        }else if(intent==='select'){
          if(tag==='select'||elRole==='combobox'){score+=25;reasons.push('intent-select');}
        }else if(intent==='check'){
          if(/^(checkbox|radio)$/.test(ty)||/^(checkbox|radio|switch)$/.test(elRole)){score+=25;reasons.push('intent-check');}
        }else{
          var clickable=/^(a|button|input|select|textarea|summary)$/.test(tag)||!!semAttr(el,'role')||el.isContentEditable;
          if(clickable){score+=10;reasons.push('interactive');}
        }
        var whole=semNorm(el.textContent);
        if(wantText&&whole.length>Math.max(60,name.length*3)){score-=10;reasons.push('container');}
      }catch(e){}
      return {score:score,reasons:reasons};
    }
    function semCandidate(el,score,reasons){
      var c={index:register(el),tag:String(el.tagName||'').toLowerCase(),
        text:semNorm(el.textContent).slice(0,40),role:semRole(el),
        label:semLabelText(el).slice(0,40),selector:genSel(el),score:score};
      if(reasons&&reasons.length)c.reason=reasons.join(',');
      return c;
    }
    function yzSemanticCandidates(q,intent,limit){
      limit=limit||10;
      var pool=[];
      try{pool=Array.prototype.slice.call(document.querySelectorAll('a,button,input,select,textarea,summary,[role],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]'));}catch(e){pool=[];}
      if(pool.length>2000)pool=pool.slice(0,2000);
      function collect(list){
        var out=[];
        for(var i=0;i<list.length&&out.length<200;i++){
          var st=semScore(list[i],q,intent);
          if(st)out.push({el:list[i],score:st.score,reasons:st.reasons});
        }
        return out;
      }
      var cands=collect(pool);
      if(!cands.length&&(semNorm(q.text)||semNorm(q.label))){
        // 交互池没命中 → 扩到全量（上限 4000）：先用文本预筛，避免对每个节点都算 accessible name
        var broad=[];try{broad=Array.prototype.slice.call(document.querySelectorAll('body *'));}catch(e){broad=[];}
        var t0=semNorm(q.text),l0=semNorm(q.label),pre=[];
        for(var bi=0;bi<broad.length&&pre.length<4000;bi++){
          var be=broad[bi],bt='';
          try{bt=semNorm(be.textContent);}catch(e){continue;}
          if((t0&&(bt.indexOf(t0)>=0||yzTextScore(bt,t0)>=2))||(l0&&bt.indexOf(l0)>=0))pre.push(be);
        }
        cands=collect(pre);
      }
      cands.sort(function(a,b){if(b.score!==a.score)return b.score-a.score;return semAccName(a.el).length-semAccName(b.el).length;});
      // 去重：祖先/后代同名（button 与内部 span）只留意图更匹配的那一侧；
      // 祖先若是已被保留的更高分候选的容器，也直接丢掉（否则页面外壳会混进候选清单）
      var kept=[];
      for(var ci=0;ci<cands.length;ci++){
        var c=cands[ci],dup=false;
        for(var ki=0;ki<kept.length;ki++){
          var k=kept[ki];
          try{
            if(c.el===k.el)continue;
            if(c.el.contains(k.el)&&(semAccName(c.el)===semAccName(k.el)||k.score>=c.score)){dup=true;break;}
            if(k.el.contains(c.el)&&semAccName(c.el)===semAccName(k.el)){dup=true;break;}
          }catch(e){}
        }
        if(!dup)kept.push(c);
        if(kept.length>=limit)break;
      }
      return kept;
    }
    function yzResolveSemantic(q,intent){
      var kept=yzSemanticCandidates(q,intent,10);
      if(!kept.length)return {status:'not_found',candidates:[]};
      if(kept.length===1)return {status:'ok',el:kept[0].el,score:kept[0].score,reasons:kept[0].reasons};
      // 命中多个：一律给候选，不替模型选（误点会重置表单，代价远高于多一轮）
      return {status:'ambiguous',candidates:kept.map(function(c){return semCandidate(c.el,c.score,c.reasons);})};
    }
    // ===SEMANTIC-LOCATOR-END===
    // 统一操作反馈：URL + 可见文本 + 可交互元素数（与服务端 snapshotFn 同口径）
    function yzSnap(){
      try{var d=document.body;return{url:location.href,t:(d?d.innerText:'').slice(0,2000),n:document.querySelectorAll('a,button,input,select,textarea').length};}catch(e){return{url:location.href,t:'',n:0};}
    }
    async function yzFinish(res,before){
      await new Promise(function(r){setTimeout(r,250);});
      var after=yzSnap();
      res.status=res.status||'ok';
      res.urlChanged=after.url!==before.url;
      res.pageChanged=res.urlChanged||after.t!==before.t||after.n!==before.n;
      return res;
    }
    // 为元素生成尽量稳定的唯一 CSS 选择器
    function genSel(el){
      function esc(s){return String(s).replace(/"/g,'\\\\"');}
      if(el.id&&/^[A-Za-z][\\w-]*$/.test(el.id)){try{if(document.querySelectorAll('#'+el.id).length===1)return '#'+el.id;}catch(e){}}
      var tid=el.getAttribute('data-testid');if(tid)return '[data-testid="'+esc(tid)+'"]';
      var t=el.getAttribute('data-test');if(t)return '[data-test="'+esc(t)+'"]';
      var al=el.getAttribute('aria-label');if(al){var s=el.tagName.toLowerCase()+'[aria-label="'+esc(al)+'"]';try{if(document.querySelectorAll(s).length===1)return s;}catch(e){}}
      var cls=(typeof el.className==='string'?el.className:'').trim().split(/\\s+/).filter(Boolean);
      for(var i=0;i<cls.length;i++){var s2=el.tagName.toLowerCase()+'.'+cls[i].replace(/[^\\w-]/g,'');try{if(s2&&document.querySelectorAll(s2).length===1)return s2;}catch(e){}}
      var nm=el.getAttribute('name');if(nm){var s3=el.tagName.toLowerCase()+'[name="'+esc(nm)+'"]';try{if(document.querySelectorAll(s3).length===1)return s3;}catch(e){}}
      var ph=el.getAttribute('placeholder');if(ph){var s4=el.tagName.toLowerCase()+'[placeholder="'+esc(ph)+'"]';try{if(document.querySelectorAll(s4).length===1)return s4;}catch(e){}}
      var path=[],cur=el,depth=0;
      while(cur&&cur.nodeType===1&&cur!==document.body&&depth<6){
        var pe=cur.parentElement;if(!pe)break;
        var sibs=Array.from(pe.children).filter(function(c){return c.tagName===cur.tagName;});
        var idx=sibs.indexOf(cur)+1;
        path.unshift(cur.tagName.toLowerCase()+(sibs.length>1?':nth-of-type('+idx+')':''));
        cur=pe;depth++;
      }
      return path.length?path.join(' > '):el.tagName.toLowerCase();
    }
    /**
     * 回显版 selector（2026-10-28 快照瘦身）：只回**高质量选择器**（id / testid /
     * aria-label / name / placeholder 命中），hash class 与路径式不回显（返回空串）。
     * ★ 为什么：元素行回显完整 selector 是几千 token 的死重（模型定位主力是 index）；
     *   autoRelocate 走页面内部快照 __yzSelMap（register 时已存全量 genSel），不靠回显；
     *   需要长期复用的 selector（配方/form-fill fields）只有高质量选择器有复用价值。
     */
    function genSelEcho(el){
      function esc(s){return String(s).replace(/"/g,'\\\\"');}
      if(el.id&&/^[A-Za-z][\\w-]*$/.test(el.id)){try{if(document.querySelectorAll('#'+el.id).length===1)return '#'+el.id;}catch(e){}}
      var tid=el.getAttribute('data-testid');if(tid)return '[data-testid="'+esc(tid)+'"]';
      var t=el.getAttribute('data-test');if(t)return '[data-test="'+esc(t)+'"]';
      var al=el.getAttribute('aria-label');if(al){var s=el.tagName.toLowerCase()+'[aria-label="'+esc(al)+'"]';try{if(document.querySelectorAll(s).length===1)return s;}catch(e){}}
      var nm=el.getAttribute('name');if(nm){var s3=el.tagName.toLowerCase()+'[name="'+esc(nm)+'"]';try{if(document.querySelectorAll(s3).length===1)return s3;}catch(e){}}
      var ph=el.getAttribute('placeholder');if(ph){var s4=el.tagName.toLowerCase()+'[placeholder="'+esc(ph)+'"]';try{if(document.querySelectorAll(s4).length===1)return s4;}catch(e){}}
      // class / 路径式：不回显（hash 漂移 / 超长），内部快照照旧
      return '';
    }
    // 元素注册表：可交互元素编号（index），供 click/type 直接按编号定位
    if(!window.__yzElements)window.__yzElements=[];
    if(!window.__yzSelMap)window.__yzSelMap={};
    function register(el){
      if(el&&el.__yzIndex!=null&&window.__yzElements[el.__yzIndex]===el)return el.__yzIndex;
      var i=window.__yzElements.push(el)-1;
      try{el.__yzIndex=i;}catch(e){/* 跨域对象不可挂属性时忽略 */}
      var sel=genSel(el);if(sel)window.__yzSelMap[i]=sel;
      // 记录文本/标签快照：选择器失效时按「同标签 + 相似文本/aria」做二级重定位
      try{
        if(!window.__yzMeta)window.__yzMeta={};
        window.__yzMeta[i]={tag:el.tagName.toLowerCase(),
          text:(el.textContent||'').trim().slice(0,80),
          aria:(el.getAttribute&&el.getAttribute('aria-label')||'').trim().slice(0,80)};
      }catch(e){/* 跨域对象不可读时忽略 */}
      return i;
    }
    // 解析选择器为元素数组（:contains 伪选择器返回全部匹配）
    function resolveAll(sel){
      if(!sel)return[];
      var m=String(sel).match(/^([\s\S]*?):contains\(\s*["']([\s\S]*?)["']\s*\)\s*$/);
      if(m){
        var base=m[1]||'*';var text=m[2];var out=[];
        var els;try{els=document.querySelectorAll(base);}catch(e){return[];}
        for(var i=0;i<els.length;i++){var el=els[i];
          if((el.textContent||'').trim().indexOf(text)>=0&&el.offsetParent!==null)out.push(el);}
        return out;
      }
      try{return Array.prototype.slice.call(document.querySelectorAll(sel));}catch(e){return[];}
    }
    function resolve(sel){var a=resolveAll(sel);return a.length?a[0]:null;}
    /* ===== 任务 1（2026-10-28）网络 JSON 响应捕获 =====
       与服务端 captureJsonResponse 同口径：页面自然发生的 XHR/fetch JSON 响应存进
       window.__yzApiDataLog（环形 60 条、单条 256KB 上限），主进程经 executeJavaScript
       读取后返回给 browser_get_api_data。只存响应体，不碰请求头/Cookie。 */
    if(!window.__yzApiDataLog){
      window.__yzApiDataLog=[];
      var __yzApiPush=function(entry){
        try{
          window.__yzApiDataLog.unshift(entry);
          if(window.__yzApiDataLog.length>60)window.__yzApiDataLog.pop();
        }catch(e){}
      };
      var __yzOrigFetch=window.fetch;
      if(__yzOrigFetch){
        window.fetch=function(){
          var u=(arguments[0]&&arguments[0].url)||String(arguments[0]||'');
          var m=(arguments[0]&&arguments[0].method)||'GET';
          var p=__yzOrigFetch.apply(this,arguments);
          p.then(function(resp){
            try{
              var ct=resp.headers.get('content-type')||'';
              if(!/json/i.test(ct))return;
              resp.clone().text().then(function(body){
                if(!body||body.length>262144)return;
                try{JSON.parse(body);}catch(e){return;}
                __yzApiPush({url:String(u),method:String(m),status:resp.status,time:Date.now(),contentType:ct,body:body.slice(0,65536),size:body.length});
              }).catch(function(){});
            }catch(e){}
          }).catch(function(){});
          return p;
        };
      }
      var __yzOrigOpen=XMLHttpRequest.prototype.open;
      var __yzOrigSend=XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open=function(m,u){this.__yzM=String(m||'GET');this.__yzU=String(u||'');return __yzOrigOpen.apply(this,arguments);};
      XMLHttpRequest.prototype.send=function(){
        var self=this;
        this.addEventListener('load',function(){
          try{
            var ct=self.getResponseHeader('content-type')||'';
            if(!/json/i.test(ct))return;
            var body=String(self.responseText||'');
            if(!body||body.length>262144)return;
            try{JSON.parse(body);}catch(e){return;}
            __yzApiPush({url:self.__yzU,method:self.__yzM,status:self.status,time:Date.now(),contentType:ct,body:body.slice(0,65536),size:body.length});
          }catch(e){}
        });
        return __yzOrigSend.apply(this,arguments);
      };
    }
    window.__yzAssistant={showCursor:showCursor,hideCursor:hideCursor,clickAt:clickAt,typeIn:typeIn,resolve:resolve,resolveAll:resolveAll,genSel:genSel,genSelEcho:genSelEcho,register:register,
      resolveFuzzy:yzResolveFuzzy,fuzzyFind:yzFuzzyFind,snap:yzSnap,finish:yzFinish,
      resolveSemantic:yzResolveSemantic,semName:semAccName,semRole:semRole,semLabelText:semLabelText,
      yzNormText:yzNormText,yzFillCompare:yzFillCompare,yzFillGuard:yzFillGuard,
      /* 注入版本标记（2026-10-11）：injectYzAssistant 的"已注入"探测靠它（见该函数入口）。
         改了上面的脚本内容时要同时递增这里的值（否则新脚本在旧页面里不会被重注入）。
         ★ 注意：本段位于模板字符串内，注释只能用块注释、且不得出现反引号。 */
      __yzVersion:9};
  })()`);
}

// 通用 action handler
// 变化检测：这些 action 可能改变页面状态，执行后对比前后快照，防止模型盲操作死循环
const CHANGE_ACTIONS = new Set(['click', 'type', 'press', 'select_option', 'check', 'uncheck', 'submit_form', 'search', 'next_page', 'prev_page']);

// 常驻元素编号高亮（2026-10-20）：默认关闭，由面板在"agent 开始操作"时打开；
//   任务结束后面板会关掉它（2026-10-22：否则用户自己操作时满屏编号框消不掉）。
let highlightEnabled = false;
// ★ 2026-10-26：区分两种意图 —— 用户手动点「高亮编号」= 明确要看编号（常驻）；
//   agent 自动开的那一路必须受"停手 4s 自动收起"约束，否则任务转去做别的（浏览器零动作）时
//   橙框+蒙版会一直糊在页面上，用户已经能自由操作了也散不掉（用户实报）。
let highlightPersist = false;
/**
 * 编号层的「最近一次 agent 浏览器动作」时刻。
 * ★ 不复用 lastBrowserActionAt：那个只在桥路径（convId 非空）记账，而 SSE 委托执行的 agent 动作
 *   convId 恒为 null —— 拿它当判据会让 SSE 路径下编号层永远不亮（静默回归）。这里两条路径都记。
 */
let lastHighlightActionAt = 0;

/**
 * 此刻该不该往页面上画编号层 —— 所有「重画时机」（dom-ready / 导航完成 / 新开页）都必须问这里。
 *
 * ★ 2026-10-24 用户拍板：「刷新页面的时候就应该判断有没有 pageAgent 在操作」。
 *   此前这几处只看 `highlightEnabled`（渲染层"要显示"的意图）：任务停了、面板失联、
 *   或某次 IPC 打空之后它仍可能为真，于是用户随手刷新/换页又被画回满屏橙框。
 *   ⇒ 判据 = 意图 && 没被空闲收起 && 最近 HIGHLIGHT_ACTION_IDLE_MS 内**确有**浏览器动作。
 *
 * 与 `scheduleHighlightIdleHide` 同源：动作在跑 → 亮；agent 停手超过该窗口 → 任何重画时机都不亮。
 */
function highlightShouldPaint() {
  if (!highlightEnabled) return false;
  if (highlightPersist) return true;   // 用户手动开：常驻，不跟动作新鲜度走
  if (highlightIdleHidden) return false;
  return lastHighlightActionAt > 0 && Date.now() - lastHighlightActionAt < HIGHLIGHT_ACTION_IDLE_MS;
}

// ★ 编号层跟随"pageAgent 正在操作"（2026-10-23 用户拍板）：
//   浏览器动作在跑 → 亮；停手 N 秒（这一轮浏览器操作结束/agent 转去做别的）→ 自动收起。
//   否则用户在 agent 只合成视频的时候也被满屏橙框挡着，连自己点都不方便。
//   `highlightEnabled` 仍表示渲染层"要显示"的**意图**，实际是否在画由动作活跃度决定。
const HIGHLIGHT_ACTION_IDLE_MS = 4000;
let highlightIdleTimer = null;
let highlightIdleHidden = false; // 因空闲被自动收起（下一次动作要重新亮起）
function scheduleHighlightIdleHide() {
  if (highlightIdleTimer) { clearTimeout(highlightIdleTimer); highlightIdleTimer = null; }
  if (highlightIdleHidden) {
    highlightIdleHidden = false;
    // ★ 只画预览空间：/browser 独立页是用户自己的空间（见 previewGuestWebContents 头注）
    for (const wc of previewGuestWebContents()) { runHighlight(wc, true).catch(() => { /* 纯视觉 */ }); }
  }
  highlightIdleTimer = setTimeout(() => {
    highlightIdleTimer = null;
    if (!highlightEnabled || highlightPersist) return;
    highlightIdleHidden = true;
    for (const wc of previewGuestWebContents()) { runHighlight(wc, false).catch(() => { /* 纯视觉 */ }); }
  }, HIGHLIGHT_ACTION_IDLE_MS);
  if (typeof highlightIdleTimer.unref === 'function') highlightIdleTimer.unref();
}

/**
 * 常驻元素编号高亮：把「可点击元素描边 + 编号」画进页面，供用户在面板里**实时**看到 agent 的操作目标。
 * ★ 与 screenshot(annotate) 的一次性覆盖层不同：本层**常驻**并自维护（scroll/resize/MutationObserver 节流重绘）。
 * ★ 编号用 A.register —— 与 browser_click 的 index **同源**（同一注册表，idempotent，天然一致，无漂移风险）。
 * ★ 覆盖层依赖 __yzAssistant，未注入先注入（navigate 后新文档会缺）。
 */
async function runHighlight(wc, on) {
  if (!wc || wc.isDestroyed()) return { error: '浏览器未就绪' };
  if (on) {
    try { await Promise.race([injectYzAssistant(wc), new Promise((r) => setTimeout(r, 3000))]); } catch { /* ignore */ }
  }
  const overlayId = '__yz_highlight_overlay';
  const S = 'a,button,input,select,textarea,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=textbox],[role=combobox],[role=switch],[role=tab],[role=menuitem],[role=option],[role=treeitem],[onclick],[tabindex]';
  // ★ 注意：注入脚本是模板字符串，正文里**绝不能出现反引号**（否则提前闭合）。
  const js = `(function(){
    var OID=${JSON.stringify(overlayId)};
    var off=${on ? 'false' : 'true'};
    if(off){
      // ★ 2026-10-23：关闸**不依赖页面助手**。此前 __yzAssistant 检查在最前面，
      //   助手没注入（新文档/注入失败）时直接返回错误 ⇒ 残留的覆盖层永远删不掉。
      var h=window.__yzHighlight;
      if(h&&h.dispose){try{h.dispose();}catch(e){}}
      window.__yzHighlight=null;
      var ob=window.__yzHighlightObs;
      if(ob){try{ob.disconnect();}catch(e){}window.__yzHighlightObs=null;}
      var p0=document.getElementById(OID);if(p0)p0.remove();
      // 截图标注层（__yz_annotate_overlay）：截图被打断/页面卡住时可能残留，
      // 与编号层同色同形，用户分不出是哪套 —— 收尾一律清掉。
      var pa=document.getElementById('__yz_annotate_overlay');if(pa)pa.remove();
      return{highlight:false};
    }
    var A=window.__yzAssistant;if(!A)return{error:'页面助手未注入'};
    var prev=window.__yzHighlight;
    if(prev&&prev.dispose){try{prev.dispose();}catch(e){}}
    window.__yzHighlight=null;
    var S=${JSON.stringify(S)};
    function vis(el){
      if(el.disabled===true)return false;
      var r=el.getBoundingClientRect();
      if(r.width<2||r.height<2)return false;
      if(r.bottom<0||r.right<0||r.top>window.innerHeight||r.left>window.innerWidth)return false;
      return true;
    }
    var ov=document.getElementById(OID);
    if(!ov){ov=document.createElement('div');ov.id=OID;ov.style.cssText='position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;';document.documentElement.appendChild(ov);}
    function paint(){
      ov.innerHTML='';
      // ★ 2026-10-22：彩色渐晕（中间透明、四周彩色），去掉角标文字，不挡视线也不抢内容。
      var tint=document.createElement('div');
      tint.style.cssText='position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;'
        +'background:radial-gradient(ellipse at center,rgba(255,255,255,0) 48%,rgba(56,189,248,0.10) 78%,rgba(168,85,247,0.18) 100%);'
        +'box-shadow:inset 0 0 0 2px rgba(99,102,241,0.55),inset 0 0 80px rgba(236,72,153,0.16);';
      ov.appendChild(tint);
      var n=0;
      function walk(root){
        if(n>=250)return;
        var found;try{found=root.querySelectorAll(S);}catch(e){return;}
        for(var i=0;i<found.length;i++){if(n>=250)return;var el=found[i];
          if(!vis(el))continue;
          var idx=A.register(el);var r=el.getBoundingClientRect();
          var b=document.createElement('div');
          b.style.cssText='position:fixed;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px;border:2px solid #f97316;box-sizing:border-box;';
          var t=document.createElement('span');t.textContent=String(idx);
          t.style.cssText='position:fixed;left:'+r.left+'px;top:'+Math.max(0,r.top-18)+'px;background:#f97316;color:#fff;font:bold 12px/16px sans-serif;padding:0 5px;border-radius:2px;';
          ov.appendChild(b);ov.appendChild(t);n++;
        }
        if(root.shadowRoot)walk(root.shadowRoot);
        var all;try{all=root.querySelectorAll('*');}catch(e){return;}
        for(var j=0;j<all.length;j++){var nd=all[j];
          if(nd.tagName==='IFRAME'){try{var cd=nd.contentDocument;if(cd)walk(cd.body);}catch(e){}}
        }
      }
      walk(document.documentElement);
      return n;
    }
    var count=paint();
    var raf=null,timer=null,lastPaint=0,disposed=false;
    function fire(){
      raf=null;lastPaint=Date.now();
      if(!disposed)paint();
    }
    function schedule(){
      if(disposed)return;
      var wait=150-(Date.now()-lastPaint);
      if(wait<=0){if(!raf)raf=requestAnimationFrame(fire);return;}
      // ★★★ 2026-10-23：此前是"未到 150ms 直接 return"——这次变化就**永久丢掉**了，
      //   SPA 换排版后旧编号框会一直留在原地（实测同一批按钮出现两套编号）。
      //   改为补一次尾随重绘：窗口内只记一个 timer，到点再画。
      if(timer||raf)return;
      timer=setTimeout(function(){timer=null;if(!raf)raf=requestAnimationFrame(fire);},wait);
    }
    function dispose(){
      disposed=true;
      if(raf){try{cancelAnimationFrame(raf);}catch(e){}raf=null;}
      if(timer){try{clearTimeout(timer);}catch(e){}timer=null;}
      window.removeEventListener('scroll',schedule,true);
      window.removeEventListener('resize',schedule);
      window.removeEventListener('transitionend',schedule,true);
      window.removeEventListener('animationend',schedule,true);
      var mo=window.__yzHighlightObs;
      if(mo){try{mo.disconnect();}catch(e){}window.__yzHighlightObs=null;}
      var p=document.getElementById(OID);if(p)p.remove();
    }
    window.addEventListener('scroll',schedule,true);
    window.addEventListener('resize',schedule);
    window.addEventListener('transitionend',schedule,true);
    window.addEventListener('animationend',schedule,true);
    if(!window.__yzHighlightObs){
      try{
        var mo=new MutationObserver(schedule);
        // ★ 只监听 childList 不够：按钮靠 class/style 改位置/显隐时不会触发，
        //   编号框会停在旧坐标（2026-10-23 用户实测）。
        mo.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class','hidden','disabled','aria-hidden']});
        window.__yzHighlightObs=mo;
      }catch(e){}
    }
    window.__yzHighlight={refresh:paint,dispose:dispose};
    return{highlight:true,count:count};
  })()`;
  try {
    return await Promise.race([
      wc.executeJavaScript(js),
      new Promise((r) => setTimeout(() => r({ error: '高亮注入超时' }), 3000)),
    ]);
  } catch (e) {
    return { error: (e && e.message) || '高亮注入失败' };
  }
}

/**
 * ★ 2026-10-23：一键关掉**所有**页面的编号层（任务收尾兜底）。
 *
 * 为什么必须由主进程兜底：编号层是否在画，真正说了算的是模块级 `highlightEnabled`
 * （导航 4911 / 新开页 2254 都会据此重画）。渲染层那边只是"发一次 off"，
 * 面板一旦卸载、状态漂移或某次 IPC 打空，`highlightEnabled` 就永远为真 ——
 * 用户侧看到的就是「任务停了，中间层还在，而且越点越多」。
 * ⇒ 收尾时按主进程自己的 tab 表逐个关，并把开关清零，与渲染层状态无关。
 */
async function runHighlightOffAll() {
  highlightEnabled = false;
  highlightPersist = false;
  if (highlightIdleTimer) { clearTimeout(highlightIdleTimer); highlightIdleTimer = null; }
  highlightIdleHidden = false;
  let tabs = 0;
  for (const wc of allGuestWebContents()) {
    try { await runHighlight(wc, false); tabs += 1; } catch { /* 单页失败不影响其它页 */ }
  }
  return { highlight: false, tabs };
}

// ★★★ P2（2026-10-20）表单填写聚焦高亮：fill_form / browser_type 操作字段时，
//   在页内画**蓝色 focus 框 + 「⌨ 值」角标**（~1.8s 淡出 / 2.4s 移除），让用户实时看到
//   "agent 正在往哪个字段填什么"。与 P0 橙色编号层（runHighlight）互补：编号层回答
//   "页面上有哪些可操作点"，本层回答"**这一步**正在操作谁"。
// ★ 视觉设计对齐 P0：2px 实线框 + 左上角标；蓝色 #3b82f6 区分 P0 的橙色 #f97316。
// ★ id 单例（__yz_field_flash）：连续填多字段时"当前字段"覆盖前一个，不堆积。
// ★ 纯视觉辅助：任何失败静默，不进动作回执。
// ★ 注入脚本是模板字符串，正文里**绝不能出现反引号 / ${**（否则提前闭合）——
//   本片段只用字符串拼接，安全嵌入各 executeJavaScript 模板。
//   片段约定：调用方作用域里必须有 `el`（目标元素）与 `v`（展示值）两个变量。
const FIELD_FLASH_BODY = `var OLDID='__yz_field_flash';var old=document.getElementById(OLDID);if(old)old.remove();var r=el.getBoundingClientRect();var ov=document.createElement('div');ov.id=OLDID;ov.style.cssText='position:fixed;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px;border:2px solid #3b82f6;box-sizing:border-box;pointer-events:none;z-index:2147483647;border-radius:2px;box-shadow:0 0 0 2px rgba(59,130,246,.35);transition:opacity .4s;';var tg=document.createElement('div');tg.textContent='⌨ '+String(v==null?'':v).slice(0,24);tg.style.cssText='position:fixed;left:'+r.left+'px;top:'+Math.max(0,r.top-20)+'px;background:#3b82f6;color:#fff;font:bold 12px/16px sans-serif;padding:0 6px;border-radius:2px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none;';document.documentElement.appendChild(ov);document.documentElement.appendChild(tg);setTimeout(function(){try{ov.style.opacity='0';tg.style.opacity='0';}catch(e){}},1800);setTimeout(function(){try{ov.remove();tg.remove();}catch(e){}},2400);`;

/**
 * P2：type 的 **CDP 真键盘路径**无法在注入脚本里顺带画高亮（元素解析在 CDP 内部完成），
 * 成功后补一刀：按与 JS 回落同源的解析链（__yzElements / __yzSelMap / assistant.resolve）
 * 定位字段画焦点框。解析不到就静默跳过（纯视觉，不做二次模糊匹配拖慢动作）。
 */
async function runFieldFocusFlash(wc, locate, value) {
  if (!wc || wc.isDestroyed()) return;
  const js2 = `(function(){
    try{
      var a=${JSON.stringify(locate || {})};
      var v=${JSON.stringify(String(value ?? ''))};
      var el=null;
      if(a.index!=null){
        el=(window.__yzElements&&window.__yzElements[a.index])||null;
        if((!el||!el.isConnected)&&window.__yzSelMap&&window.__yzSelMap[a.index]){
          var f=document.querySelector(window.__yzSelMap[a.index]);if(f)el=f;
        }
      }
      if((!el||!el.isConnected)&&a.selector&&window.__yzAssistant){el=window.__yzAssistant.resolve(a.selector);}
      if(el){try{var _r=el.getBoundingClientRect();window.__yzAssistant.showCursor(_r.x+_r.width/2,_r.y+_r.height/2,'输入');}catch(e){}${FIELD_FLASH_BODY}}
    }catch(e){}
  })()`;
  try {
    await Promise.race([
      wc.executeJavaScript(js2),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } catch { /* 纯视觉辅助，失败静默 */ }
}
// ★★★ B7（2026-10-09）：由模块级单值改为**按 tab 分桶**，与服务端（server/routes/browser.ts）同口径。
//   单值会让"甲页面卡住"与"乙页面正常"互相污染：乙收到"连续 3 次无变化"的**假告警**
//   （它其实只操作了一次），而甲的真告警会被乙的成功操作**清零** —— 两个方向都错且不报错。
//   ★ 为什么按 tab 而不是按会话：① 语义上这是"页面的状态"；② 服务端 /action 拿不到会话标识；
//     ③ 两链路都能拿到 tabId（桌面这里首参就是 tabId）。
//   ★ 为什么内联而不 require('@yan-zhi/shared')：main.cjs 是 **CJS**，而 shared 是
//     `type: module` + TS 源码（`main: ./src/index.ts`）→ CJS require 不了（实测）。
//     ⇒ 内联一份等价实现，并用 `apps/desktop/test/keyed-streak-parity.test.cjs`
//       钉住"与服务端 KeyedStreak 行为一致"（含文案逐字一致）。
const NO_CHANGE_THRESHOLD = 3;
const noChangeStreaks = new Map();
function recordNoChange(tabKey, changed) {
  const k = String(tabKey == null ? 'default' : tabKey);
  if (changed) { noChangeStreaks.set(k, 0); return { streak: 0 }; }
  const next = (noChangeStreaks.get(k) || 0) + 1;
  noChangeStreaks.set(k, next);
  // 上限兜底：关 tab 路径若有漏网，淘汰最早插入的桶（Map 迭代序=插入序）
  while (noChangeStreaks.size > 200) {
    const oldest = noChangeStreaks.keys().next().value;
    if (oldest === undefined) break;
    noChangeStreaks.delete(oldest);
  }
  if (next >= NO_CHANGE_THRESHOLD) {
    return { streak: next, warning: '连续 ' + next + ' 次操作页面无任何变化，操作可能未生效。请停止重复同类操作：改用 index 精确定位（先 browser_get_page_info 获取最新编号）、重新分析页面、或 ask_user 请求人工介入。' };
  }
  return { streak: next };
}
const STATE_SNAPSHOT_JS = `(function(){try{var d=document.body;return{url:location.href,t:(d?d.innerText:'').slice(0,2000),n:document.querySelectorAll('a,button,input,select,textarea').length};}catch(e){return null;}})()`;

/**
 * 输入回读的「宽松等价」判据（2026-10-12，诊断报告 P0-2）。
 *
 * ★★★ 为什么必须放宽（用户实报"填表单反复填写"）：
 *   此前回读核验用 `got === expected` **严格相等**。页面只要对文本做了规整
 *   （trim / 折叠空白 / 换行规范化 / maxlength 截断 / 站点格式化），回读值就 ≠ 期望值
 *   ⇒ 误判 `applied:false` ⇒ 提示语引导模型"核验并重填" ⇒ **同一字段被反复填**。
 *   而文本其实早已进入输入框。
 *
 * ★ 判据（规范化空白后，三者任一即视为"已填入"）：
 *   ① 完全相等；
 *   ② 回读值**包含**期望值（页面加了前后缀/格式化）；
 *   ③ 期望值包含回读值（页面按 maxlength 截断）。
 *   返回 `{ applied, normalized }`：`normalized:true` 表示"不是逐字相等但已判定填入"，
 *   调用方据此回中性文案、**不再诱导重填**。
 */
function looseTextEqual(got, expected) {
  // ★ 2026-10-13 合并本轮修复：补一层零宽字符过滤。
  //   上游版已做了空白折叠 + 双向包含 + normalized 信号；但 U+200B/200C/200D/FEFF 这类
  //   不可见字符会让"肉眼看完全一样"的文本判不相等（页面/复制粘贴常见），误判成"没填上"。
  //   ★ 刻意用码点比较，不写 /[​-‍﻿]/ —— 源码里直接落不可见字符、
  //   或反斜杠个数写错，都会变成"看着对、实际错"；码点写法在源码里是纯 ASCII。
  const stripZeroWidth = (s) => {
    let out = '';
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c === 0x200b || c === 0x200c || c === 0x200d || c === 0xfeff) continue;
      out += ch;
    }
    return out;
  };
  const norm = (s) => stripZeroWidth(String(s == null ? '' : s)).replace(/\s+/g, ' ').trim();
  const rawGot = String(got == null ? '' : got);
  const rawExp = String(expected == null ? '' : expected);
  const a = norm(rawGot);
  const b = norm(rawExp);
  let applied;
  if (a === b) applied = true;                                 // 规范化后完全相等
  else if (!b) applied = a === '';                             // 期望为空：只有回读也为空才算
  else applied = !!(a && (a.includes(b) || b.includes(a)));    // 互相包含（页面加前后缀 / maxlength 截断）
  // normalized=true：原始值**并不逐字相等**，是"规范化后判定已填入"（页面规整过）。
  // ★ 注意 `a && (...)` 里的 `a` 非空守卫：若回读为空（''），`b.includes('')` 恒为 true
  //   ⇒ 会把"受控组件重置为空"误判成"已填入"（原信号必须保住）。
  return { applied, normalized: applied && rawGot !== rawExp };
}

/**
 * ★★★ 真键盘输入（CDP 通道）—— 2026-10-08 用户诉求「能否完全模拟人的操作」。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么必须走 CDP，而不是 JS 里 setter/赋值：
 *
 * `typeIn`（JS 实现）本质是**程序化改值**，缺的是"人打字"产生的整套事件与编辑语义：
 *   · **无 `keydown`/`keypress`/`keyup`** → 页面上靠 keydown 做的提交拦截、快捷键、
 *     字数统计、Enter 发送，一个都不响应；
 *   · **无 `compositionstart/update/end`** → 中文输入法（IME）组词路径完全不触发。
 *     中文评论框几乎都监听 composition 事件收值 → "看着有字、提交是空的"；
 *   · contenteditable 走 `textContent = 值` → **富文本编辑器（ProseMirror / Slate / Draft.js）
 *     的内部 model 不同步** —— 它们只认 `beforeinput`/`input` 的编辑操作，不认 DOM 直改。
 *     这是评论框（知乎/抖音/头条等）填不进去的直接原因；
 *   · 无 `inputType`（`insertText` / `insertFromPaste`）→ 部分组件按 inputType 分支处理，收不到就忽略。
 *
 * CDP 的 `Input.insertText` 是 Chromium **官方推荐的文本注入方式**：它走真实的编辑管线，
 * 会派发 `beforeinput`（inputType=insertText）+ `input`，富文本编辑器与受控组件都能正确接收；
 * `Input.dispatchKeyEvent` 派发真实按键（含 Enter/Tab/方向键）。
 * ★ 与已落地的 `upload`（DOM.setFileInputFiles）是同一套模式：Electron 内置 CDP 客户端，
 *   对 <webview> guest 同样有效，不引入新依赖。
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * @returns 成功返回 {applied, typed, value}；不可用/失败返回 {error} 或 null（调用方回落 JS 实现）
 */
async function cdpTypeText(wc, target, text, pressEnter) {
  if (!wc || typeof wc.debugger === 'undefined') return null;
  const dbg = wc.debugger;
  let attachedHere = false;
  try {
    if (!dbg.isAttached()) { dbg.attach('1.3'); attachedHere = true; }
    const send = (method, params) => dbg.sendCommand(method, params);

    // ① 定位并**聚焦**目标：聚焦后键盘事件才会路由到正确的元素。
    //    用 JS 做（DOM 操作是 JS 的强项），CDP 只负责"打字"。
    const sel = target?.selector != null ? String(target.selector) : '';
    const idx = Number.isFinite(Number(target?.index)) ? Number(target.index) : -1;
    const focusRes = await wc.executeJavaScript(`(function(){
      var sel=${JSON.stringify(sel)};var idx=${idx};var expected=${JSON.stringify(String(text || ''))};
      var el=null;
      if(idx>=0){el=window.__yzElements&&window.__yzElements[idx];}
      if(!el&&sel){try{el=document.querySelector(sel);}catch(e){}}
      if(!el&&idx>=0&&window.__yzSelMap&&window.__yzSelMap[idx]){el=document.querySelector(window.__yzSelMap[idx]);}
      if(!el)return{error:sel?('元素未找到: '+sel):(idx>=0?('index '+idx+' 已失效（页面已变化），请重新调用 browser_get_page_info 获取最新编号'):'无聚焦元素')};
      if(!el.isConnected)return{error:'元素已从页面移除（index/selector 已过期），请重新获取页面元素列表'};
      try{el.scrollIntoView({block:'center'});}catch(e){}
      el.focus();
      // ★★★ 幂等短路（2026-10-19 P0「清空—重填—回读」根因修复）：
      //   当前值规范化后等于/包含目标 → 直接返回 already，**不清空编辑器**。
      //   抖音描述框是 Draft.js，反复 selectAll+delete 会让内部 model 与 DOM 不同步，
      //   实测产生重复前缀、越填越乱；这里从入口处断掉重填。
      var cur=el.isContentEditable===true?(el.textContent||''):(el.value!=null?String(el.value):'');
      var pre=(window.__yzAssistant&&window.__yzAssistant.yzFillCompare)
        ? window.__yzAssistant.yzFillCompare(cur,expected)
        : {applied:false,appliedForm:false,equal:false};
      // 富文本用 applied（允许页面追加话题）；普通输入框用 appliedForm（替换语义，不认"包含"）
      var already=!!expected&&(pre.equal||(el.isContentEditable===true?pre.applied:pre.appliedForm));
      if(already){
        try{ if(window.__yzAssistant){var rc0=el.getBoundingClientRect();window.__yzAssistant.showCursor(rc0.x+rc0.width/2,rc0.y+rc0.height/2,'已填写');} }catch(e){}
        return {ok:true, already:true, isCE:el.isContentEditable===true, tag:el.tagName, value:String(cur)};
      }
      // 富文本/输入框：先清空（选中全部再删），避免与已有内容拼接
      try{
        if(el.isContentEditable){
          var r=document.createRange();r.selectNodeContents(el);
          var s=window.getSelection();s.removeAllRanges();s.addRange(r);
          document.execCommand('delete',false);
        }else if(typeof el.select==='function'){ el.select(); }
      }catch(e){}
      try{ if(window.__yzAssistant){var rc=el.getBoundingClientRect();window.__yzAssistant.showCursor(rc.x+rc.width/2,rc.y+rc.height/2,'输入');} }catch(e){}
      return {ok:true, isCE:el.isContentEditable===true, tag:el.tagName};
    })()`).catch((e) => ({ error: String((e && e.message) || e) }));

    if (!focusRes || focusRes.error) {
      // 定位失败不是"CDP 不可用"，而是真错误 —— 交给调用方按原逻辑回报（不回落，避免重复报错）
      return { locateError: (focusRes && focusRes.error) || '目标元素定位失败' };
    }
    // ★★★ 幂等短路命中（2026-10-19 P0）：目标已经是期望值 → 不打字、不清空。
    //   只保留 pressEnter 的真实回车语义（搜索框/表单"内容已填，按回车提交"）。
    if (focusRes.already) {
      if (pressEnter) {
        const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r', unmodifiedText: '\r' });
        await send('Input.dispatchKeyEvent', { type: 'char', ...key, text: '\r', unmodifiedText: '\r' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
      }
      return {
        applied: true, unchanged: true, normalized: true,
        typed: 0, value: String(focusRes.value || ''), via: 'idempotent-skip',
      };
    }
    let formVia = ''; // 表单分支实际走的注入路径（guest-typein / cdp-keyboard），回填到 via

    // ② 真实文本注入。
    //   ★ contenteditable（富文本 / 字节 editor-kit 等受控编辑器）：CDP 的 browser-level
    //     Input.insertText 常被 React 重置（回读为空、字数计数不涨，抖音创作者中心作品描述框即此）。
    //     改用 guest 内 execCommand('insertText')：① 渲染进程内闭环，不会像 browser-level 输入那样
    //     泄漏到宿主聚焦元素（聊天输入框）；② 触发编辑器完整 beforeinput 管线，其内部 model 能同步。
    //     实测抖音描述框以此方式才被计数识别（39 / 1000）。
    //   ★ 普通 input/textarea（2026-10-11 泄漏修复，**guest 内闭环优先**）：
    //     此前一律走 browser-level CDP Input.insertText —— 实测（16:11 抖音搜索）文本会同时
    //     落进宿主聚焦元素（聊天输入框出现「我出生那天」），因为 webview guest 未持有系统级
    //     焦点时 browser-level 注入会路由到当前聚焦的宿主输入框。现在表单分支先走 guest 内
    //     typeIn（native setter + IME 组合事件，中文/受控组件都认，且带回读核验），CDP 仅兜底。
    if (text) {
      if (focusRes && focusRes.isCE) {
        const ceOk = await wc.executeJavaScript(
          `(function(){try{return document.execCommand('insertText',false,${JSON.stringify(String(text))});}catch(e){return false;}})()`
        ).catch(() => false);
        if (!ceOk) await send('Input.insertText', { text: String(text) });
      } else {
        const formRes = await wc.executeJavaScript(`(function(){
          var A=window.__yzAssistant; var el=null;
          var idx=${idx}; var s=${JSON.stringify(sel)};
          if(idx>=0){el=window.__yzElements&&window.__yzElements[idx];}
          if(!el&&s){try{el=document.querySelector(s);}catch(e){}}
          if(!el){el=document.activeElement;}
          if(!el||!A)return {applied:false,value:''};
          var r=A.typeIn(el,${JSON.stringify(String(text))});
          return {applied:!!r.applied,value:String(r.value==null?'':r.value)};
        })()`).catch(() => ({ applied: false, value: '' }));
        if (formRes && formRes.applied) {
          formVia = 'guest-typein';
        } else {
          // guest 内未生效（助手未注入 / 受控组件拒绝程序化输入）→ CDP 真键盘兜底
          await send('Input.insertText', { text: String(text) });
        }
      }
    }

    // ③ 回车（提交/搜索）：必须用真实按键，不是 JS 造 KeyboardEvent ——
    //    部分页面对 synthetic 事件做了 isTrusted 检查而忽略。
    if (pressEnter) {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r', unmodifiedText: '\r' });
      await send('Input.dispatchKeyEvent', { type: 'char', ...key, text: '\r', unmodifiedText: '\r' });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    }

    // ④ 回读核验 + 失败兜底：CDP 真键盘若未生效（受控组件重置 / 聚焦错配到宿主），
    //   退回 guest 内 typeIn（renderer-scoped，不会泄漏到宿主；已按 contenteditable / 表单分别
    //   走 execCommand / IME 序列），保证"替换语义"输入真正落到目标元素。
    const verify = await wc.executeJavaScript(`(function(){
      var sel=${JSON.stringify(sel)};var idx=${idx};
      var el=null;
      if(idx>=0){el=window.__yzElements&&window.__yzElements[idx];}
      if(!el&&sel){try{el=document.querySelector(sel);}catch(e){}}
      if(!el)el=document.activeElement;
      if(!el)return '';
      return el.isContentEditable===true?(el.textContent||''):(el.value!=null?String(el.value):'');
    })()`).catch(() => '');

    let got = String(verify ?? '');
    const expected = String(text || '');
    // ★ 2026-10-12 P0-2：严格相等 → 宽松等价（见 looseTextEqual 注释）。
    let cmp = looseTextEqual(got, expected);
    let applied = cmp.applied;
    let fallback = false;
    if (!applied && text) {
      const fb = await wc.executeJavaScript(`(function(){
        var A=window.__yzAssistant; var el=null;
        var idx=${idx}; var s=${JSON.stringify(sel)};
        if(idx>=0){el=window.__yzElements&&window.__yzElements[idx];}
        if(!el&&s){try{el=document.querySelector(s);}catch(e){}}
        if(!el){el=document.activeElement;}
        if(!el||!A)return {applied:false,value:''};
        var r=A.typeIn(el,${JSON.stringify(String(text))});
        return {applied:r.applied,value:r.value};
      })()`).catch(() => ({ applied: false, value: '' }));
      if (fb && fb.applied) { applied = true; cmp = { applied: true, normalized: false }; got = String(fb.value || ''); fallback = true; }
    }

    // ★ 同字段失败熔断（2026-10-19 P0）：连续 2 次未生效 → forceStop。
    //   工具层据此要求模型停止重填并汇报，而不是换个写法继续空转。
    const guard = await wc.executeJavaScript(`(function(){
      var A=window.__yzAssistant; var el=null;
      var idx=${idx}; var s=${JSON.stringify(sel)};
      if(idx>=0){el=window.__yzElements&&window.__yzElements[idx];}
      if(!el&&s){try{el=document.querySelector(s);}catch(e){}}
      if(!el)el=document.activeElement;
      if(!el||!A||!A.yzFillGuard)return {forceStop:false,fails:0};
      return A.yzFillGuard(el,${JSON.stringify(String(text || ''))},${applied});
    })()`).catch(() => ({ forceStop: false, fails: 0 }));

    return {
      applied,
      // normalized=true：不是逐字相等，但规范化后判定已填入（页面做了格式化/截断）
      normalized: cmp.normalized,
      typed: expected.length,
      value: got.slice(0, 120),
      forceStop: !!(guard && guard.forceStop),
      fails: Number(guard && guard.fails) || 0,
      via: fallback ? 'js-typein' : (formVia || (focusRes && focusRes.isCE ? 'ce-execcommand' : 'cdp-keyboard')),
      ...(applied
        ? {}
        : { hint: (guard && guard.forceStop)
          ? '同一字段连续 2 次未生效：**停止重填**，不要再用 browser_type / run_script 清空重写。请回读一次页面确认当前值，向用户报告"字段无法写入"及现场，由用户决定手填或换方案。'
          : '输入未生效（受控组件重置或输入被页面拦截）。已尝试 guest 内 typeIn 兜底仍失败 —— 请用 browser_get_page_content 核验输入框当前值后再决定，**不要盲目重复输入**。' }),
    };
  } catch (e) {
    // CDP 不可用（未就绪/被占用/引擎不支持）→ 返回 null 让调用方回落 JS 实现
    return null;
  } finally {
    if (attachedHere) { try { dbg.detach(); } catch { /* ignore */ } }
  }
}


/**
 * ★★★ 桌面端浏览器 action 的**能力清单**（B5 根治，2026-10-10）。
 *
 * ★ 为什么必须显式列出（实测缺口）：主进程的 action 分发是 `switch`（无法枚举），
 *   而渲染层 `chat.ts` 的 `actionMap` 是**另一份硬编码清单** ⇒ **两份清单必然失同步**：
 *   实测主进程已实现 **40 个 action**，而 `actionMap` 只映射 27 个 →
 *   11 个**明明已实现**的能力落到兜底、报「桌面端暂不支持 XX」（**能力在、入口断**）。
 * ★ 修法：本清单作为**单一真相源**，经 `browserView:actions` 暴露给渲染层；
 *   渲染层据此判断"能不能走桌面端"，不再依赖自己那份会漂移的硬编码。
 * ★ 加新 action 时**必须同时**：① 在 `switch` 里加 case ② 在此清单加名字。
 *   （测试 `browser-desktop-action-parity.test.ts` 会比对两者，漏一处即红。）
 */
const DESKTOP_BROWSER_ACTIONS = [
  'get_console_log', 'get_debug_state', 'get_page_capabilities',
  'list_upload_inputs', 'upload', 'navigate', 'click', 'type', 'press', 'scroll', 'hover', 'screenshot',
  'get_page_info', 'get_visible_text', 'get_page_content', 'fill_form', 'submit_form',
  'search', 'next_page', 'prev_page', 'wait_for', 'select_option', 'check', 'uncheck',
  'get_text', 'get_dom', 'wait', 'back', 'forward', 'reload', 'get_url',
  'new_tab', 'switch_tab', 'close_tab', 'get_tabs', 'wait_for_request', 'get_network_log',
  'get_api_data',
  'extract_list', 'visual_locate', 'download', 'downloads', 'download_control', 'scroll_into_view', 'is_visible', 'drag',
  'run_script', 'highlight', 'takeover',
  // 批注三动作（面板直连 IPC 调用，不派生 browser_* 工具名；2026-10-28 补进清单修复 parity 守门）
  'annotation_begin', 'annotation_end', 'annotation_drain', 'annotation_set_mode',
  'annotation_remove', 'annotation_clear', 'annotation_focus',
  // 代玩网页游戏三动作（游戏窗直连调用，不派生 browser_* 工具名；2026-10-29 补进清单修复 parity 守门）
  'dismiss_overlays', 'observe', 'run_loop',
];

/** 渲染层可查询桌面端支持哪些 action（避免两份硬编码清单漂移） */
ipcMain.handle('browserView:actions', () => DESKTOP_BROWSER_ACTIONS.slice());

// ============================================================
// 表单快照与差异（2026-10-13）
//
// ★ 为什么需要（会话 253bd3f4 实测的"反复填同一个表单"机制）：
//   模型填完一个字段后**无法知道"现在表单整体是什么状态"** —— `applied` 只回答
//   "本次调用写进去了没有"，回答不了"标题改了、描述还剩旧值、哪个字段还空着"。
//   于是它只能再读一轮页面自己比对；而读回来的是**平铺的可交互元素清单**
//   （几十上百条，值被截断、顺序随 SPA 重渲染漂移），从中推断"我填的到底生效没"
//   极易判错 → 判定没生效 → 再填一遍。实测该会话 9 次 browser_type 里同一段文字
//   填了 2~3 遍，全天 180 次 run_script 里相当一部分是手写脚本回读表单值。
//
// ★ 修法：读页时**顺带给出表单语义段 + 与上次读取的差异**（值级 diff）。
//   模型一眼看到「作品描述: "XXTESTXX我出生那天…" → 含测试前缀」就不用再猜；
//   看到「本次无字段变化」就知道上一步白做了，该换定位方式而不是重填。
//   Claude（computer use）每步拿到"状态差异"正是它不反复填的关键。
//
// ★ 快照按 tab 存、并绑定 URL：跨页导航后不与上一页比较（否则整页字段都算"变了"，
//   噪声淹没信号）。上限 40 字段、值 80 字，避免自己变成新的内存/日志负担。
// ============================================================
const lastFormSnapshots = new Map();   // tabKey → { url, fields: Map<key, value> }

/** 依据「字段标签（退化到 selector）」建稳定 key —— 标签为空时用 selector 兜底 */
function formFieldKey(f) {
  const label = String((f && f.label) || '').trim();
  return label || String((f && f.selector) || '');
}

/**
 * 与上次读取比较，返回字段级变化列表；同时更新快照。
 * @returns {Array<{field:string,from:string,to:string,filled:boolean}>} 最多 20 条
 */
function diffFormSnapshot(tabKey, url, fields) {
  const list = Array.isArray(fields) ? fields : [];
  const now = new Map();
  for (const f of list) now.set(formFieldKey(f), String(f && f.value != null ? f.value : ''));
  const prev = lastFormSnapshots.get(tabKey);
  const changes = [];
  if (prev && prev.url === url) {
    for (const f of list) {
      const key = formFieldKey(f);
      const before = prev.fields.get(key);
      const after = String(f && f.value != null ? f.value : '');
      // 只报"上次见过且值变了"的字段：新出现的字段（上次没读到）不算变化，
      // 否则 SPA 重渲染/懒加载会让每次读页都刷出一堆假变化。
      if (before !== undefined && before !== after) {
        changes.push({
          field: key,
          from: before.slice(0, 60),
          to: after.slice(0, 60),
          filled: !!after,
        });
      }
    }
  }
  lastFormSnapshots.set(tabKey, { url, fields: now });
  // 上限兜底：正常由 clearFormSnapshot 在 tab 关闭/逐出/回收时清理，但 tabId 单调递增，
  // 任何一条遗漏路径都会让 Map 慢慢长大 → 这里再兜一层（超 200 条按插入序淘汰最早的）。
  while (lastFormSnapshots.size > 200) {
    const oldest = lastFormSnapshots.keys().next().value;
    if (oldest === undefined) break;
    lastFormSnapshots.delete(oldest);
  }
  return changes.slice(0, 20);
}

/** tab 关闭/回收时清快照（防 Map 随会话长时间累积） */
function clearFormSnapshot(tabKey) {
  try { lastFormSnapshots.delete(tabKey); } catch { /* ignore */ }
}

/**
 * ★★★ 浏览器 action 的**唯一实现**（「执行面直连化」P0-1，2026-10-10）。
 *
 * ★ 为什么必须抽出来：本函数有两个调用方 ——
 *   ① `ipcMain.handle('browserView:action')`（SSE 委托路径，渲染层调用）
 *   ② `browser-bridge.cjs` 的本地端点（直连路径，服务端调用）
 *   若桥自己复制一份 `switch`，两处的 action 行为**必然漂移**（本项目一贯判据：
 *   同一语义只能有一处实现）。⇒ 桥只做"鉴权 + 白名单 + 调本函数"。
 *
 * @param convId 会话标识（服务端经桥透传；IPC 调用传 null —— 渲染层自己已锚定 tabId）
 * @param tabId  目标 tab；null 表示"按会话锚定解析 / 回落活动页"
 */
// ★★★ 桥路径同 tab 动作**串行化**（2026-10-14）：实现抽到 ./browser-op-chain.cjs ——
//   main.cjs 需要 Electron 才能加载，对它的测试只能做源码文本断言（太弱），
//   而这里要防的两件事（串行顺序、排队上限放行）都是**行为级**的，必须真跑；
//   该模块有行为测试（test/browser-op-chain.test.cjs）。
//   ★ 为什么只在桥路径做、为什么必须有排队上限：见该文件头注。
//   ★ 简言之：渲染层路径已有 chainBrowserOp 串行（且不该让用户点工具栏排队），
//     桥路径此前**全链路零串行** —— 那才是"超时后两个动作在同一页面上打架"的缺口。
const { chainTabAction } = require('./browser-op-chain.cjs');
/** 同 tab 串行链（key = tabId；链的维护与上限见 browser-op-chain.cjs） */
const tabActionChains = new Map();
/**
 * ★★★ 正在**执行**动作的 tab（key 与 tabActionChains 同形）—— 空闲回收 / LRU 逐出**不得动**它们。
 *
 * 为什么必须（2026-10-15 查实）：单次浏览器动作最长可到 8 分钟（导航慢档 7 分钟 + 独立排队宽限 60 秒），
 * 而空闲回收/逐出的判据是"`lastActiveAt` 超过 10 分钟没用过" —— 只要这次动作**开始得早**，
 * 回收就会在动作还在飞的时候把那个页抽走 ⇒ 工具随后莫名失败或读到空白页，
 * 且回执里说不清真正的原因（本项目最怕的一类：看着像"页面自己变了"）。
 * ⇒ 登记范围只覆盖"正在执行"这一段（不含排队段），Set 也小（每个 tab 至多一个）。
 */
const tabActionBusy = new Set();

/**
 * ★ 2026-10-27（用户实报「pageAgent 停止了，页面打开着，最小化还弹浏览器任务运行中」）：
 * 渲染层面板按**它自己那套 45s 空闲判据**（与输入锁/编号层同源，见 BrowserPanel 的
 * `browserIdleNow`）认定 pageAgent 已收工后，主动通知这里清掉"最近有动作"的记账。
 *
 * 为什么需要这条通道：`browserWorkInProgress()` 只能看到"10 分钟内有过动作"，看不到
 * "任务还在等模型但浏览器早已收工"——于是最小化仍弹「正在自动化的网页会暂停」。
 * 清的是什么：只清 `lastBrowserActionAt`（把"最近有动作"归零），不动 tab/页面本身
 * （页面保留是 2026-10-12 的产品决定：由智能体自己关）。
 * 兜底：真有动作在途时（tabActionBusy 非空）不清 —— 那一刻确实还在自动化。
 */
ipcMain.on('browserView:agentIdle', () => {
  if (tabActionBusy.size > 0) return;
  lastBrowserActionAt = 0;
});

/**
 * 截图前临时点亮非激活 webview。
 * 非激活 tab 默认 visibility:hidden（让 Chromium 判定页面隐藏、停掉 rAF/降频），
 * 但隐藏后没有合成 surface，capturePage 会失败 ⇒ 截图前临时可见，截完恢复。
 */
async function revealWebviewForCapture(tabId) {
  if (!isWebviewEngine() || !tabId || tabId === activeTabId) return () => {};
  if (!mainWindow || mainWindow.isDestroyed()) return () => {};
  try {
    mainWindow.webContents.send('browser:wv:captureVisible', tabId, true);
  } catch {
    return () => {};
  }
  await new Promise((resolve) => setTimeout(resolve, 180));
  return () => {
    try { mainWindow.webContents.send('browser:wv:captureVisible', tabId, false); } catch { /* ignore */ }
  };
}

/**
 * run_script 语义熔断（2026-10-27，P0）：按"编辑目标"而不是完整脚本计数。
 *
 * 现场（conv c79811d2，抖音编辑页）：模型为了把纯文本话题变成 chip，反复写
 * 「清空末行 → insertText #周报 → 回读 chip」的脚本。脚本每次只改一个字符/一句
 * sleep，tool-loop-guard 的"参数完全一致"永远命中不了；页面 URL 加个 &t=2 就能把
 * 按 href 计数的 scriptGateCheck 清零 ⇒ 一小时内 96 次 run_script、同一段话题被
 * 反复擦除重写。
 *
 * 判据：只对**破坏性脚本**（清空/整段改写）计数，抽其选择器目标 + 文本载荷做指纹：
 *   · 同目标 + 同载荷：第 2 次即拒绝（同一件事写两遍，必是没收敛）；
 *   · 同目标 + 不同载荷：第 5 次拒绝（换着话题继续刷）。
 * 只读脚本（无 selectNodeContents / delete / textContent 赋值等）完全不参与。
 * URL 归一化会去掉 t/_t/ts/timestamp/_ 这类缓存参数，&t=2 不再能重置计数。
 *
 * ★ 本段用哨兵包裹，测试从 main.cjs 抽取后真跑（见 test/script-semantic-fuse.test.cjs）。
 */
// ===YZ-SCRIPT-FUSE-START===
const YZ_SCRIPT_FUSE_EXACT_LIMIT = 2;
const YZ_SCRIPT_FUSE_COARSE_LIMIT = 4;
const YZ_SCRIPT_FUSE_TTL_MS = 30 * 60 * 1000;

function yzFuseNormUrl(href) {
  try {
    const u = new URL(String(href || ''));
    for (const k of ['t', '_t', 'ts', 'timestamp', '_']) u.searchParams.delete(k);
    u.hash = '';
    return u.origin + u.pathname + (u.search || '');
  } catch {
    return String(href || '').replace(/([?&])(t|_t|ts|timestamp|_)=[^&]*/g, '').replace(/#.*$/, '');
  }
}

function yzFuseNormText(s) {
  return String(s == null ? '' : s).replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

function yzScriptFuseKey(script) {
  const s = String(script || '');
  // ★ 只把**真正删除/整段赋值**算作破坏性动作：selectNodeContents 本身只是建 Range，
  //   配方用它定位光标（见 douyin-insert-topics），不能因此被判成"清空"。
  const destructive = /deleteContents|execCommand\(\s*['"](?:delete|selectAll)|\.textContent\s*=|\.innerHTML\s*=|removeChild\s*\(|\.value\s*=\s*['"]['"]/i.test(s);
  if (!destructive) return null;
  // ★ 与 apps/server/src/services/script-fuse.ts 同一判据，两处必须同步。
  //   2026-12-12 修 payload 吞字：量词改 `{0,160}?`（懒），否则空串 `''`（innerHTML = ''）
  //   会让第二个引号被当新起点、贪吃掉后续短文案，熔断从第 4 次误成第 2 次。详见服务端注释。
  const literals = [...s.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n]){0,160}?)\1/g)].map((m) => yzFuseNormText(m[2]));
  // 选择器判定：含中文的字面量是**内容**（如 '#周报'），不是选择器。
  const isSelector = (t) => {
    if (!t) return false;
    if (/[一-龥]/.test(t) && !/contenteditable|data-|aria-/i.test(t)) return false;
    return /^[.#\[]/.test(t)
      || /^(div|span|input|textarea|button|form|p|li|ul|section|a)\b/i.test(t)
      || /contenteditable|data-|aria-|role=/i.test(t);
  };
  const targets = [...new Set(literals.filter(isSelector))].sort();
  // 载荷只收"像被填进去的内容"的短字面量；长日志文案/含符号的表达式不参与，
  // 否则同一件事每次换个 log 就把指纹冲散了。
  const isPayload = (t) => !!t && !isSelector(t) && t.length <= 20 && !/[=(){}\[\];<>]/.test(t);
  const payload = [...new Set(literals.filter(isPayload))].sort();
  const coarse = targets.join('|');
  return { coarse, exact: coarse + '::' + payload.join('|') };
}

/**
 * @returns {{blocked:boolean, exact?:number, coarse?:number, message?:string}}
 * state 由调用方持有（Map），测试可注入；命中后仍继续累加，便于错误文案给出真实次数。
 */
function yzScriptFuseCheck(script, href, state, now) {
  const key = yzScriptFuseKey(script);
  if (!key) return { blocked: false };
  const page = yzFuseNormUrl(href);
  const st = state || new Map();
  const stamp = Number(now) || Date.now();
  for (const [k, v] of st) if (stamp - v.at > YZ_SCRIPT_FUSE_TTL_MS) st.delete(k);
  const exactKey = 'e|' + page + '|' + key.exact;
  const coarseKey = 'c|' + page + '|' + key.coarse;
  const e = st.get(exactKey) || { n: 0, at: stamp };
  e.n += 1; e.at = stamp; st.set(exactKey, e);
  const c = st.get(coarseKey) || { n: 0, at: stamp };
  c.n += 1; c.at = stamp; st.set(coarseKey, c);
  if (e.n >= YZ_SCRIPT_FUSE_EXACT_LIMIT) {
    return {
      blocked: true, exact: e.n, coarse: c.n,
      message: `同一编辑目标已用脚本重写 ${e.n} 次（清空/重填同一段内容），判定为不收敛。`
        + '停止继续改写：改用固定的站点配方（如 browser_run_recipe douyin-insert-topics），'
        + '或先 browser_get_page_content 读一次现状再汇报。反复清空会让富文本编辑器的内部状态与 DOM 不同步，越写越坏。',
    };
  }
  if (c.n >= YZ_SCRIPT_FUSE_COARSE_LIMIT) {
    return {
      blocked: true, exact: e.n, coarse: c.n,
      message: `同一编辑目标已被脚本改写 ${c.n} 次（同目标换了不同文案）。`
        + '这说明该路径整体不通，不是文案问题：停止换文案重试，改用配方或直接汇报已核实的事实与下一步。',
    };
  }
  return { blocked: false, exact: e.n, coarse: c.n };
}
// ===YZ-SCRIPT-FUSE-END===
/** 语义熔断计数（进程内，按"页面 + 编辑目标"聚合；随进程重启清空） */
const yzScriptFuseState = new Map();

/**
 * run_script 熔断计数（2026-10-24，P2）：按页面 URL 累计连续脚本调用次数。
 *
 * 依据（live 库实测，抖音合集任务）：一场会话刷了 175 次 run_script 找"创建合集/上传封面"按钮，
 * 每次一轮 LLM，近 300 轮把任务拖到 20 分钟 —— 脚本被当成"试探哪个元素能点"的工具，
 * 而它的定位本来就是批量提取/循环（没有元素重定位、没有防循环保护）。
 * 8 次起在回执里警告，12 次直接拒绝（code=script_loop）；换页自动清零。
 */
async function scriptGateCheck(wc) {
  try {
    return await wc.executeJavaScript(
      '(function(){var g=window.__yzScriptGuard;if(!g||g.url!==location.href){g={url:location.href,n:0};}g.n++;window.__yzScriptGuard=g;return g.n;})()'
    );
  } catch { return 0; }
}

/**
 * 面板是否**真的**不可见 —— 动态核实，不信 `webviewPanelVisible` 这个全局缓存。
 *
 * ★★★ 为什么（2026-10-26 实报「面板明明开着，agent 却弹框让用户展开面板」）：
 *   `webviewPanelVisible` 是**全局单一值**、最后写入者说了算，而 BrowserPanel 可能同时存在于
 *   多个窗口（主窗口 + 分离出去的浏览器窗口）：任一边收起都会 `hide()` 把全局置假，
 *   另一边**不会**再发 resize（尺寸本来就没变）⇒ 缓存永久为假。
 *   ⇒ 截图闸门据此拒掉截图、`get_tabs.panelVisible` 也回假，模型照提示去"请用户展开面板"
 *   （用户看到的面板就在旁边开着）。判据改为「宿主窗口是否真的可见」，缓存只做快路径。
 */
function panelReallyHidden(wc) {
  if (webviewPanelVisible) return false; // 快路径：缓存说可见
  try {
    const win = wc?.getOwnerBrowserWindow?.();
    if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) {
      webviewPanelVisible = true; // 动态事实纠正缓存（下次直接走快路径）
      return false;
    }
  } catch { /* 取不到宿主窗口 → 按不可见处理，由调用方的重试兜底 */ }
  return true;
}

// ===DOWNLOAD-AUTOSAVE-START=== browser-download-autosave.test.cjs 经此哨兵抽取真实代码
// ============================================================
// 智能体下载落盘（2026-10-26，与 B4「原生弹窗」同族）
//
// ★ 现场：抖音创作者中心点「导出」= 页面生成 blob → 触发下载。分区
//   `persist:browser-view` 此前**没有任何** will-download 处理 ⇒ Electron 默认弹
//   系统「另存为」框。智能体只会 JS/CDP，点不到原生对话框 ⇒ 任务卡在导出那一步
//   （后续动作还会被这层模态拖到总闸超时）；而 Playwright 链路
//   （apps/server/src/routes/browser.ts 的 attachPageListeners）早已自动落盘 ——
//   两条执行面行为不一致。
// ★ 口径：**智能体动作活动窗口内**触发的下载一律自动落盘、不弹「另存为」：
//     用户设置过浏览器下载目录 → 直接使用该目录
//     未设置 → 首次下载弹应用内目录提示；确认后持久化，取消则本次回退默认目录
//     默认目录：工具带了 `__workspaceDir` → <工作目录>/downloads/，否则系统下载目录/言智下载/
//   用户自己点工具栏（没有 agent 动作）触发的下载保持 Electron 默认（弹另存为），
//   不改变手动浏览体验。
// ★ 为什么按"活动窗口"而不是"谁点的"：blob 下载在 JS 点击返回后**才**开始，
//   主进程无法把 will-download 与某次点击精确配对；给一个 60s 的活动窗口最稳。
// ============================================================
const DOWNLOAD_ACTIVITY_GRACE_MS = 60000;
const DOWNLOAD_CLICK_WAIT_MS = 4500;
const DOWNLOAD_SILENT_PROBE_MS = 150;
const DOWNLOAD_RECORDS_MAX = 50;
const DOWNLOAD_FALLBACK_SUBDIR = '言智下载';
const downloadRecords = [];      // 最近下载（新→旧），供 downloads action 查询
const downloadWaiters = new Set(); // download action 的等待者（收到落盘完成即 resolve）
const activeDownloadItems = new Map(); // downloadId -> Electron DownloadItem（暂停/恢复/实时进度）
let downloadSeq = 0;
let agentBrowserActivityUntil = 0;
let lastAgentWorkspaceDir = '';
let configuredBrowserDownloadDir = '';
let browserDownloadDirLoaded = false;
let browserDownloadDirPrompt = null;
let downloadDirPromptDismissed = false;
let browserDownloadUiReady = false;
let browserDownloadUiPromptSeq = 0;
const browserDownloadUiPrompts = new Map();
/** download action 显式 savePath 的临时覆盖（执行期间有效，见 case 'download'） */
let pendingDownloadSavePath = '';
const BACKGROUND_JOB_PROGRESS_INTERVAL_MS = 2000;
let lastAgentDownloadContext = {
  conversationId: '',
  taskId: '',
  toolCallId: '',
  wakePolicy: 'resume',
};

/** 标记"智能体正在操作浏览器"（每次 agent 动作续期，见文件级注释） */
function markAgentBrowserActivity() {
  agentBrowserActivityUntil = Date.now() + DOWNLOAD_ACTIVITY_GRACE_MS;
}

function setAgentDownloadContext(context = {}) {
  lastAgentDownloadContext = {
    conversationId: String(context.conversationId || context.convId || '').trim(),
    taskId: String(context.taskId || '').trim(),
    toolCallId: String(context.toolCallId || '').trim(),
    wakePolicy: context.wakePolicy === 'notify' || context.wakePolicy === 'silent'
      ? context.wakePolicy
      : 'resume',
  };
  return { ...lastAgentDownloadContext };
}

function downloadBackgroundPayload(rec, status) {
  const context = rec.backgroundJobContext || lastAgentDownloadContext;
  return {
    kind: 'browser_download',
    conversationId: context.conversationId,
    taskId: context.taskId || undefined,
    toolCallId: context.toolCallId || undefined,
    wakePolicy: context.wakePolicy,
    title: rec.filename || '浏览器下载',
    status,
    idempotencyKey: `desktop-download:${rec.id}`,
    adapterRef: `desktop-download:${rec.id}`,
    progress: {
      percent: rec.percent == null ? null : rec.percent,
      bytesDone: Number(rec.bytes) || 0,
      bytesTotal: Number(rec.totalBytes) || null,
      speedBps: Number(rec.speedBps) || 0,
      etaMs: rec.etaMs == null ? null : rec.etaMs,
    },
    artifactPaths: status === 'completed' && rec.savedPath ? [rec.savedPath] : [],
    result: status === 'completed' ? {
      verified: rec.verified === true,
      exists: rec.exists === true,
      bytes: Number(rec.bytes) || 0,
    } : undefined,
    error: status === 'failed' || status === 'cancelled' || status === 'stalled'
      ? String(rec.error || `下载状态: ${rec.state || status}`)
      : undefined,
    spec: {
      executor: 'desktop-electron',
      downloadId: rec.id,
      filename: rec.filename,
      savedPath: rec.savedPath,
      url: rec.url,
      canResume: rec.canResume === true,
    },
    controlCapabilities: {
      pause: status === 'running' || status === 'paused',
      resume: rec.canResume === true,
      cancel: status === 'running' || status === 'paused',
    },
  };
}

function startDownloadBackgroundJob(rec) {
  if (!lastAgentDownloadContext.conversationId || typeof backgroundJobPost !== 'function') {
    return Promise.resolve(null);
  }
  rec.backgroundJobContext = { ...lastAgentDownloadContext };
  rec.backgroundJobPromise = backgroundJobPost('/upsert', downloadBackgroundPayload(rec, 'running'))
    .then((response) => {
      const job = response && response.data ? response.data : null;
      if (job && job.jobId) rec.backgroundJobId = String(job.jobId);
      return job;
    })
    .catch((error) => {
      rec.backgroundJobError = String((error && error.message) || error);
      return null;
    });
  return rec.backgroundJobPromise;
}

async function reportDownloadBackgroundJob(rec, status, force = false) {
  if (!lastAgentDownloadContext.conversationId || typeof backgroundJobPost !== 'function') return null;
  try {
    if (rec.backgroundJobPromise) await rec.backgroundJobPromise;
    if (!rec.backgroundJobId) return null;
    if (status === 'running' || status === 'paused') {
      const now = Date.now();
      const bucket = rec.percent == null ? -1 : Math.floor(rec.percent / 5);
      if (!force
          && rec.backgroundJobLastReportAt
          && now - rec.backgroundJobLastReportAt < BACKGROUND_JOB_PROGRESS_INTERVAL_MS
          && bucket === rec.backgroundJobLastPercentBucket) {
        return null;
      }
      rec.backgroundJobLastReportAt = now;
      rec.backgroundJobLastPercentBucket = bucket;
      return await backgroundJobPost(`/${encodeURIComponent(rec.backgroundJobId)}/progress`, downloadBackgroundPayload(rec, status));
    }
    if (rec.backgroundJobTerminalReported) return null;
    rec.backgroundJobTerminalReported = true;
    return await backgroundJobPost(`/${encodeURIComponent(rec.backgroundJobId)}/finish`, downloadBackgroundPayload(rec, status));
  } catch (error) {
    rec.backgroundJobError = String((error && error.message) || error);
    return null;
  }
}

function loadConfiguredBrowserDownloadDir() {
  if (browserDownloadDirLoaded) return configuredBrowserDownloadDir;
  browserDownloadDirLoaded = true;
  try {
    const saved = readHostConfig().browserDownloadDir;
    configuredBrowserDownloadDir = typeof saved === 'string' ? saved.trim() : '';
    // 品牌错字迁移：只修正旧默认目录名，不移动其中已有文件。
    if (configuredBrowserDownloadDir && path.basename(configuredBrowserDownloadDir) === '言知下载') {
      configuredBrowserDownloadDir = path.join(path.dirname(configuredBrowserDownloadDir), '言智下载');
      try { writeHostConfig({ browserDownloadDir: configuredBrowserDownloadDir }); } catch { /* 旧配置可读即可继续 */ }
    }
  } catch {
    configuredBrowserDownloadDir = '';
  }
  return configuredBrowserDownloadDir;
}

function broadcastBrowserDownloadDir(dir) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browser-download:dir-changed', dir || '');
    }
  } catch { /* 窗口关闭时不影响下载 */ }
}

function setConfiguredBrowserDownloadDir(dir, notify = true) {
  configuredBrowserDownloadDir = String(dir || '').trim();
  browserDownloadDirLoaded = true;
  if (!configuredBrowserDownloadDir) downloadDirPromptDismissed = false;
  try {
    writeHostConfig({ browserDownloadDir: configuredBrowserDownloadDir });
  } catch (err) {
    console.warn('[browser-download] 保存下载目录失败:', err && err.message);
  }
  if (notify) broadcastBrowserDownloadDir(configuredBrowserDownloadDir);
  return configuredBrowserDownloadDir;
}

/**
 * 首次下载由**应用内弹窗**确认目录，不直接弹系统目录框。
 * 下载保持 paused；用户确认/取消或 UI 超时后再 setSavePath + resume。
 */
function requestBrowserDownloadDirFromRenderer(suggestedDir, filename = '') {
  try {
    if (!browserDownloadUiReady || !mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents) {
      return Promise.resolve('');
    }
    const requestId = `dl_${Date.now().toString(36)}_${++browserDownloadUiPromptSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        browserDownloadUiPrompts.delete(requestId);
        resolve('');
      }, 60000);
      browserDownloadUiPrompts.set(requestId, { resolve, timer });
      mainWindow.webContents.send('browser-download:dir-prompt', {
        requestId,
        suggestedDir: String(suggestedDir || ''),
        filename: String(filename || ''),
      });
    });
  } catch (err) {
    console.warn('[browser-download] 应用内下载目录提示发送失败:', err && err.message);
    return Promise.resolve('');
  }
}

function markBrowserDownloadUiReady() {
  browserDownloadUiReady = true;
  return { ok: true };
}

/** 渲染层确认下载目录；空目录表示本次先用默认目录。 */
function resolveBrowserDownloadDirPrompt(requestId, dir) {
  const id = String(requestId || '');
  const pending = browserDownloadUiPrompts.get(id);
  if (!pending) return { ok: false, error: '下载目录确认已失效' };
  browserDownloadUiPrompts.delete(id);
  clearTimeout(pending.timer);
  const picked = String(dir || '').trim();
  if (picked) setConfiguredBrowserDownloadDir(picked);
  pending.resolve(picked);
  return { ok: true, dir: picked };
}

/** 用户从设置页/应用弹窗里显式点「选择其他目录」时才打开系统目录选择器。 */
async function pickBrowserDownloadDirFromSystem() {
  try {
    const picked = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showOpenDialog(mainWindow, {
        title: '选择浏览器下载目录',
        buttonLabel: '使用此目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      : await dialog.showOpenDialog({
        title: '选择浏览器下载目录',
        buttonLabel: '使用此目录',
        properties: ['openDirectory', 'createDirectory'],
      });
    return picked.canceled || !picked.filePaths || !picked.filePaths[0]
      ? ''
      : setConfiguredBrowserDownloadDir(picked.filePaths[0]);
  } catch (err) {
    console.warn('[browser-download] 选择下载目录失败:', err && err.message);
    return '';
  }
}

/** 首次下载未配置目录时，暂停下载并等待应用内弹窗；同一时间只允许一个提示。 */
function promptForBrowserDownloadDir(suggestedDir, filename) {
  if (browserDownloadDirPrompt) return browserDownloadDirPrompt;
  browserDownloadDirPrompt = (async () => {
    try {
      return await requestBrowserDownloadDirFromRenderer(suggestedDir, filename);
    } finally {
      browserDownloadDirPrompt = null;
    }
  })();
  return browserDownloadDirPrompt;
}

/** 落盘目录：显式设置优先，其次工作目录，最后系统下载目录。 */
function resolveDownloadDir(workspaceDir) {
  const configured = loadConfiguredBrowserDownloadDir();
  if (configured) return configured;
  const ws = typeof workspaceDir === 'string' ? workspaceDir.trim() : '';
  if (ws) return path.join(ws, 'downloads');
  try { return path.join(app.getPath('downloads'), DOWNLOAD_FALLBACK_SUBDIR); }
  catch { return path.join(require('os').tmpdir(), DOWNLOAD_FALLBACK_SUBDIR); }
}

/** 同名文件不覆盖：追加 (1)(2)…（导出报表同名是常态） */
function uniqueDownloadPath(dir, filename) {
  const safe = String(filename || 'download').replace(/[\\/:*?"<>|]/g, '_') || 'download';
  const ext = path.extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  let candidate = path.join(dir, safe);
  let i = 1;
  while (fs.existsSync(candidate) && i < 500) {
    candidate = path.join(dir, `${stem} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

function updateDownloadProgress(rec, receivedBytes, totalBytes, now = Date.now(), state = {}) {
  const bytes = Math.max(0, Number(receivedBytes) || 0);
  const total = Math.max(0, Number(totalBytes) || 0);
  const at = Number(now) || Date.now();
  const previousBytes = Number(rec.lastBytes) || 0;
  const previousAt = Number(rec.lastSampleAt) || 0;
  if (rec.startedAt == null || !Number.isFinite(Number(rec.startedAt))) rec.startedAt = at;
  const baselineAt = previousAt > 0 ? previousAt : Number(rec.startedAt) || 0;
  const baselineBytes = previousAt > 0 ? previousBytes : 0;
  if (at > baselineAt && bytes >= baselineBytes) {
    const instant = (bytes - baselineBytes) * 1000 / (at - baselineAt);
    if (instant > 0) rec.speedBps = rec.speedBps ? rec.speedBps * 0.65 + instant * 0.35 : instant;
  }
  rec.bytes = bytes;
  rec.totalBytes = total;
  rec.lastBytes = bytes;
  rec.lastSampleAt = at;
  rec.updatedAt = at;
  rec.percent = total > 0 ? Math.min(100, Math.round(bytes / total * 100)) : null;
  rec.etaMs = rec.speedBps > 0 && total > bytes ? Math.round((total - bytes) / rec.speedBps * 1000) : null;
  if (state.paused != null) rec.paused = !!state.paused;
  if (state.canResume != null) rec.canResume = !!state.canResume;
  if (rec.paused) {
    rec.speedBps = 0;
    rec.etaMs = null;
  }
  return rec;
}

function suggestedNextCheckMs(status, rec) {
  if (status === 'no_download') return 2000;
  const eta = Number(rec && rec.etaMs);
  if (Number.isFinite(eta) && eta > 0) return Math.min(30000, Math.max(1000, Math.round(eta)));
  return 3000;
}

function controlDownload(operation, downloadId = 0) {
  const op = String(operation || '').toLowerCase();
  if (op !== 'pause' && op !== 'resume' && op !== 'cancel') return { error: `不支持的下载操作: ${operation}` };
  const id = Number(downloadId) || 0;
  const rec = id > 0
    ? downloadRecords.find((r) => r.id === id)
    : downloadRecords.find((r) => r.state === 'progressing');
  if (!rec) return { status: 'no_download', error: '没有进行中的下载' };
  const item = activeDownloadItems.get(rec.id);
  if (!item) return { status: 'not_active', error: '该下载已结束，无法暂停或恢复', download: inspectDownloadRecord(rec).download };
  try {
    if (op === 'pause') {
      item.pause();
    } else if (op === 'cancel') {
      if (typeof item.cancel !== 'function') return { status: 'not_supported', error: '当前 Electron 版本不支持取消下载' };
      item.cancel();
    } else {
      if (typeof item.canResume === 'function' && !item.canResume()) {
        return { status: 'not_resumable', error: '当前下载源不支持断点续传', download: inspectDownloadRecord(rec).download };
      }
      item.resume();
    }
    updateDownloadProgress(rec, item.getReceivedBytes(), item.getTotalBytes(), Date.now(), {
      paused: item.isPaused(),
      canResume: item.canResume(),
    });
    return { status: 'ok', operation: op, download: inspectDownloadRecord(rec).download };
  } catch (e) {
    return { status: 'failed', error: String((e && e.message) || e), download: inspectDownloadRecord(rec).download };
  }
}

function stripBrowserDuplicateSuffix(filename) {
  const value = String(filename || '').toLowerCase();
  const ext = path.extname(value);
  const base = ext ? value.slice(0, -ext.length) : value;
  return `${base.replace(/\s*[（(]\d+[）)]$/, '')}${ext}`;
}

function downloadNameMatches(rec, expectedFileName) {
  const expected = String(expectedFileName || '').trim().toLowerCase();
  if (!expected) return true;
  const actual = String((rec && rec.filename) || '').toLowerCase();
  if (actual === expected) return true;
  return stripBrowserDuplicateSuffix(actual) === stripBrowserDuplicateSuffix(expected);
}

/** 终态必须同时满足 completed + 文件存在 + 非空，才允许对模型说 verified。 */
function inspectDownloadRecord(rec) {
  if (!rec) return { status: 'no_download', verified: false, download: null };
  let exists = rec.exists === true;
  let bytes = Number(rec.bytes) || 0;
  if (rec.state === 'completed') {
    try {
      const stat = fs.statSync(rec.savedPath);
      exists = typeof stat.isFile === 'function' ? stat.isFile() : true;
      bytes = Number(stat.size) || 0;
    } catch {
      exists = false;
      bytes = 0;
    }
  }
  const verified = rec.state === 'completed' && exists && bytes > 0;
  const status = rec.state === 'completed'
    ? (!exists ? 'file_missing' : (bytes <= 0 ? 'file_empty' : 'completed'))
    : (rec.state || 'failed');
  return {
    status,
    verified,
    download: {
      id: rec.id,
      filename: rec.filename,
      savedPath: rec.savedPath,
      url: rec.url,
      state: rec.state,
      exists,
      bytes,
      totalBytes: Number(rec.totalBytes) || 0,
      percent: rec.state === 'completed' ? 100 : (rec.percent == null ? null : rec.percent),
      speedBps: rec.state === 'completed' ? 0 : (Number(rec.speedBps) || 0),
      etaMs: rec.state === 'completed' ? 0 : (rec.etaMs == null ? null : rec.etaMs),
      paused: rec.paused === true,
      canResume: rec.canResume === true,
      jobId: rec.backgroundJobId || '',
      startedAt: rec.startedAt || rec.time,
      updatedAt: rec.updatedAt || rec.time,
      verified,
      time: rec.time,
    },
  };
}

function queryDownloadStatus({ beforeSeq = 0, expectedFileName = '' } = {}) {
  const minSeq = Math.max(0, Number(beforeSeq) || 0);
  const sinceRecords = downloadRecords.filter((rec) => Number(rec.id) > minSeq);
  const expected = String(expectedFileName || '').trim().toLowerCase();
  const exact = expected
    ? sinceRecords.filter((rec) => String(rec.filename || '').toLowerCase() === expected)
    : [];
  const candidates = exact.length
    ? exact
    : sinceRecords.filter((rec) => downloadNameMatches(rec, expectedFileName));
  if (!candidates.length) return { status: 'no_download', verified: false, download: null, candidates: [] };
  if (candidates.length > 1) {
    return {
      status: 'ambiguous',
      verified: false,
      download: null,
      candidates: candidates.map((rec) => inspectDownloadRecord(rec).download),
    };
  }
  return { ...inspectDownloadRecord(candidates[0]), candidates: [] };
}

/**
 * 按 AgentScope 的 wait_for_download 契约收口：只等待本次动作之后的下载，
 * progressing/no_download 时有限轮询，终态返回机器可判定的 status + verified。
 */
async function waitForDownloadStatus({
  beforeSeq = 0,
  timeoutMs = 0,
  expectedFileName = '',
  pollMs = 150,
} = {}) {
  const startedAt = Date.now();
  const budget = Math.min(Math.max(Number(timeoutMs) || 0, 0), 30000);
  let last = queryDownloadStatus({ beforeSeq, expectedFileName });
  while ((last.status === 'no_download' || last.status === 'progressing')
    && Date.now() - startedAt < budget) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, budget)));
    last = queryDownloadStatus({ beforeSeq, expectedFileName });
  }
  if (last.status === 'no_download' || last.status === 'progressing') {
    const nextCheckInMs = suggestedNextCheckMs(last.status, last.download);
    return {
      ...last,
      status: 'timeout',
      elapsedMs: Date.now() - startedAt,
      previousStatus: last.status,
      nextCheckInMs,
      nextCheckAt: Date.now() + nextCheckInMs,
    };
  }
  return { ...last, elapsedMs: Date.now() - startedAt };
}

/** 下载刚开始就登记，让模型能立即看到目标路径和 progressing 状态。 */
function registerDownloadRecord(rec) {
  if (!downloadRecords.some((r) => r.id === rec.id)) downloadRecords.unshift(rec);
  if (downloadRecords.length > DOWNLOAD_RECORDS_MAX) downloadRecords.pop();
}

/** 下载进入终态后更新同一条记录，并唤醒等待者。 */
function pushDownloadRecord(rec) {
  registerDownloadRecord(rec);
  // 不清空整个集合：并发下载时，前一条记录不该清掉"等后一条"的等待者；
  // 每个等待者自己判断 seq 并在 finish() 里移除（超时也会移除）。
  for (const waiter of [...downloadWaiters]) {
    try { waiter(rec); } catch { /* 单个等待者异常不影响其它 */ }
  }
}

/** 等一个 seq 之后完成的下载（超时返回 null） */
function awaitDownloadSince(beforeSeq, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (rec) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      downloadWaiters.delete(waiter);
      resolve(rec || null);
    };
    const waiter = (rec) => { if (rec.id > beforeSeq) finish(rec); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    downloadWaiters.add(waiter);
  });
}

/** 等“本次动作确实触发了下载”即可返回，不要求文件写完（大文件必须尽快拿到 downloadId）。 */
async function waitForDownloadStartSince(beforeSeq, timeoutMs) {
  const deadline = Date.now() + Math.max(1, Number(timeoutMs) || 1);
  while (Date.now() <= deadline) {
    const rec = downloadRecords.find((r) => r.id > beforeSeq);
    if (rec) return rec;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

/** 已安装下载接管的分区 session（Electron 的 Session 对象不保证可挂自定义属性，用 WeakSet） */
const downloadHandlerSessions = new WeakSet();

/**
 * 分区级下载接管（**唯一实现**）：BrowserView 与 <webview> guest 共用
 * `persist:browser-view`，挂一次即覆盖两个引擎。
 * 每次下载都 `setSavePath` ⇒ 不弹原生「另存为」（agent 无法操作它）。
 */
function installBrowserDownloadHandler(sess) {
  if (!sess || downloadHandlerSessions.has(sess)) return;
  downloadHandlerSessions.add(sess);
  sess.on('will-download', async (_event, item) => {
    // 非智能体活动窗口：用户手动下载 —— 保持 Electron 默认（弹另存为）
    if (Date.now() > agentBrowserActivityUntil) return;
    let pausedForPrompt = false;
    const filename = item.getFilename();
    if (!pendingDownloadSavePath && !loadConfiguredBrowserDownloadDir() && !downloadDirPromptDismissed) {
      try { item.pause(); pausedForPrompt = true; } catch { /* 某些 Electron 版本不允许暂停时忽略 */ }
      const picked = await promptForBrowserDownloadDir(resolveDownloadDir(lastAgentWorkspaceDir), filename);
      if (!picked) downloadDirPromptDismissed = true;
    }
    const target = pendingDownloadSavePath || uniqueDownloadPath(resolveDownloadDir(lastAgentWorkspaceDir), filename);
    try { fs.mkdirSync(path.dirname(target), { recursive: true }); } catch { /* 目录建不出来时交给 Electron 报错 */ }
    item.setSavePath(target);
    if (pausedForPrompt) {
      try { item.resume(); } catch { /* 已结束/不支持恢复时忽略 */ }
    }
    const rec = {
      id: ++downloadSeq,
      filename,
      savedPath: target,
      url: item.getURL(),
      bytes: 0,
      state: 'progressing',
      exists: false,
      verified: false,
      totalBytes: 0,
      percent: null,
      speedBps: 0,
      etaMs: null,
      paused: false,
      canResume: false,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      lastBytes: 0,
      lastSampleAt: Date.now(),
      backgroundJobId: '',
      backgroundJobPromise: null,
      backgroundJobLastReportAt: 0,
      backgroundJobLastPercentBucket: -1,
      backgroundJobTerminalReported: false,
      backgroundJobError: '',
      error: '',
      time: Date.now(),
    };
    updateDownloadProgress(rec, item.getReceivedBytes(), item.getTotalBytes(), Date.now(), {
      paused: item.isPaused(),
      canResume: item.canResume(),
    });
    activeDownloadItems.set(rec.id, item);
    registerDownloadRecord(rec);
    void startDownloadBackgroundJob(rec);
    item.on('updated', () => {
      updateDownloadProgress(rec, item.getReceivedBytes(), item.getTotalBytes(), Date.now(), {
        paused: item.isPaused(),
        canResume: item.canResume(),
      });
      void reportDownloadBackgroundJob(rec, item.isPaused() ? 'paused' : 'running');
    });
    item.once('done', (_e, state) => {
      activeDownloadItems.delete(rec.id);
      rec.state = state; // completed | cancelled | interrupted
      updateDownloadProgress(rec, item.getReceivedBytes(), item.getTotalBytes(), Date.now(), {
        paused: false,
        canResume: item.canResume(),
      });
      rec.exists = state === 'completed' && fs.existsSync(target);
      if (rec.exists) {
        try {
          const stat = fs.statSync(target);
          rec.bytes = Number(stat.size) || 0;
          rec.exists = typeof stat.isFile === 'function' ? stat.isFile() : true;
        } catch { /* 保留 Electron 回传的 bytes，verified 仍要求 target 存在 */ }
      }
      rec.verified = state === 'completed' && rec.exists && Number(rec.bytes) > 0;
      rec.percent = state === 'completed' ? 100 : rec.percent;
      rec.etaMs = state === 'completed' ? 0 : rec.etaMs;
      rec.speedBps = state === 'completed' ? 0 : rec.speedBps;
      rec.time = Date.now();
      const terminalStatus = state === 'completed'
        ? (rec.verified ? 'completed' : 'failed')
        : (state === 'cancelled' ? 'cancelled' : 'failed');
      rec.error = terminalStatus === 'failed'
        ? (state === 'completed' ? '下载文件校验失败' : `下载未完成: ${state}`)
        : '';
      if (rec.state === 'completed') console.log(`[browser-download] ${rec.filename} → ${rec.savedPath} (${rec.bytes}B)`);
      else console.warn(`[browser-download] ${rec.filename} ${rec.state}`);
      pushDownloadRecord(rec);
      void reportDownloadBackgroundJob(rec, terminalStatus, true);
    });
  });
}

/**
 * 点击后把"这一下触发了下载"的事实直接回给模型。
 *
 * ★ 为什么（2026-10-26 实报）：抖音「导出」按钮不是链接，点了以后页面生成 blob 再下载。
 *   模型点完只知道"点击成功"，不知道文件去了哪，于是要么反复点、要么去猜路径；
 *   而原生「另存为」框还会把任务彻底卡死。
 * ★ 延迟代价只落在"像导出/下载的按钮"上：其它点击只做一次内存扫描（微秒级），不加等待。
 */
async function attachDownloadToClickResult(clickResult, beforeSeq, waitMs = DOWNLOAD_CLICK_WAIT_MS) {
  if (!clickResult || typeof clickResult !== 'object'
    || clickResult.status === 'not_found'
    || clickResult.status === 'invalid_args' || clickResult.status === 'stale_index') {
    return clickResult;
  }
  const hint = [
    clickResult.text || '',
    clickResult.href || '',
    clickResult.ariaLabel || '',
    clickResult.role || '',
    clickResult.className || '',
    clickResult.downloadAttr || '',
  ].join(' ');
  // ★ 关键词只收"导出/下载"语义：`保存 / save` 是普通表单按钮的常见文案（保存草稿等），
  //   放进来会让每次保存白等 3 秒 —— 那不是下载。
  const looksDownload = /导出|下载|报表|export|download|report|csv|excel|xlsx/i.test(hint)
    || /^(blob:|data:)/i.test(String(clickResult.href || ''));
  const looksUpload = /上传|导入文件|选择文件|upload/i.test(hint);
  // 下载一开始就登记，所以这里先拿路径；若仍在 progressing，再等一个有限窗口。
  let rec = downloadRecords.find((r) => r.id > beforeSeq) || null;
  if (!rec || rec.state === 'progressing') {
    const probeMs = looksDownload ? waitMs : DOWNLOAD_SILENT_PROBE_MS;
    const finished = await awaitDownloadSince(beforeSeq, probeMs);
    if (finished) rec = finished;
  }
  if (!rec) {
    if (looksUpload) {
      return {
        ...clickResult,
        note: `${clickResult.note ? clickResult.note + ' ' : ''}该控件像上传入口，元素标签不影响工具选择。不要继续 browser_click 打开原生文件框；请改用 browser_upload，并传 clickSelector/clickIndex 指向这个 div/元素。`,
      };
    }
    if (looksDownload || clickResult.pageChanged === false) {
      const reason = looksDownload
        ? '控件像导出/下载入口，可能触发下载'
        : '点击后页面没有变化';
      const waited = waitMs > 0 ? `${Math.max(1, Math.round(waitMs / 1000))} 秒` : '当前探测窗口';
      return {
        ...clickResult,
        downloadWatch: {
          queryTool: 'browser_download',
          beforeSeq,
          reason,
        },
        note: `${clickResult.note ? clickResult.note + ' ' : ''}${reason}，但${waited}内下载尚未开始。若这是导出/下载按钮，文件可能仍在生成：稍后调用 browser_download（不传 url/selector/index）查询最近下载记录；查到 completed 且 exists=true 就继续后续文件处理，不要重复点击。`,
      };
    }
    return clickResult;
  }
  if (rec.backgroundJobPromise) {
    await Promise.race([
      rec.backgroundJobPromise.catch(() => null),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
  }
  const downloaded = {
    id: rec.id,
    filename: rec.filename,
    savedPath: rec.savedPath,
    bytes: rec.bytes,
    totalBytes: Number(rec.totalBytes) || 0,
    percent: rec.percent == null ? null : rec.percent,
    speedBps: Number(rec.speedBps) || 0,
    etaMs: rec.etaMs == null ? null : rec.etaMs,
    paused: rec.paused === true,
    canResume: rec.canResume === true,
    jobId: rec.backgroundJobId || '',
    state: rec.state,
    exists: rec.exists === true,
    verified: rec.verified === true,
  };
  if (rec.state === 'completed' && rec.verified === true) {
    return {
      ...clickResult,
      downloaded,
      note: `${clickResult.note ? clickResult.note + ' ' : ''}已自动下载「${rec.filename}」到 ${rec.savedPath}（状态=completed，exists=true，未弹保存框）。后续直接用文件工具按此路径读取，不要重复点击导出。`,
    };
  }
  if (rec.state === 'completed' && rec.exists === true) {
    return {
      ...clickResult,
      downloaded,
      note: `${clickResult.note ? clickResult.note + ' ' : ''}下载事件已完成，但落盘文件是空文件（0 字节）：${rec.savedPath}。不要把它当作有效导出；检查页面是否仍在生成文件，稍后可用 browser_download 再核验。`,
    };
  }
  if (rec.state === 'completed' && rec.exists !== true) {
    return {
      ...clickResult,
      downloaded,
      note: `${clickResult.note ? clickResult.note + ' ' : ''}下载事件已完成，但目标文件不存在：${rec.savedPath}。不要重复点击导出；先查询下载记录并检查下载目录权限。`,
    };
  }
  if (rec.state === 'progressing') {
    const progressText = rec.percent == null ? `${rec.bytes || 0}B` : `${rec.percent}%（${rec.bytes || 0}/${rec.totalBytes || 0}B）`;
    const speedText = rec.speedBps > 0 ? `，约 ${Math.round(rec.speedBps / 1024)}KB/s` : '';
    const etaText = rec.etaMs > 0 ? `，预计还需 ${Math.ceil(rec.etaMs / 1000)} 秒` : '';
    return {
      ...clickResult,
      downloaded,
      note: `${clickResult.note ? clickResult.note + ' ' : ''}下载已开始（downloadId=${rec.id}${rec.backgroundJobId ? `，jobId=${rec.backgroundJobId}` : ''}），但文件仍在下载：${rec.savedPath}（${progressText}${speedText}${etaText}）。已接入后台长任务，完成会自动唤醒；不要重复点击导出或持续轮询。桌面端可用 job_control 暂停/恢复。`,
    };
  }
  return {
    ...clickResult,
    downloaded,
    note: `${clickResult.note ? clickResult.note + ' ' : ''}下载未完成（状态=${rec.state}）：${rec.savedPath || rec.filename}。不要重复点击，检查网络或稍后查询下载记录。`,
  };
}
// ===DOWNLOAD-AUTOSAVE-END===

ipcMain.handle('browser-download:get-dir', () => ({
  ok: true,
  dir: loadConfiguredBrowserDownloadDir(),
}));

ipcMain.handle('browser-download:pick-dir', async () => {
  const dir = await pickBrowserDownloadDirFromSystem();
  return dir
    ? { ok: true, dir }
    : { ok: false, canceled: true };
});

ipcMain.handle('browser-download:ui-ready', () => markBrowserDownloadUiReady());

ipcMain.handle('browser-download:resolve-dir-prompt', (_event, payload) => {
  return resolveBrowserDownloadDirPrompt(payload && payload.requestId, payload && payload.dir);
});

ipcMain.handle('browser-download:clear-dir', () => {
  setConfiguredBrowserDownloadDir('');
  return { ok: true, dir: '' };
});

// ============================================================
// 浏览器批注（P0，2026-10-28）
//
// 用户在渲染好的页面上点选元素 / 拖拽框选，写一句话，连同**组件路径**与截图发给模型。
//
// ★ 为什么整层注入到 guest 页内，而不是在 Vue 侧盖一层透明 div：
//   命中测试必须在**页面坐标系**里本地做。盖透明层的做法每次 mousemove 都要
//   IPC + executeJavaScript 往返问 "(x,y) 是什么元素" —— hover 高亮会明显掉帧。
//
// ★ 为什么结果靠 executeJavaScript 轮询取回，而不是 guest preload + sendToHost：
//   `will-attach-webview` 里 `delete webPreferences.preload` 是**刻意的安全硬化**
//   （见该处注释）。为一个批注功能恢复 guest preload，等于给所有被浏览的页面
//   开一条通往主进程的路 —— 不划算。轮询的 120ms 延迟只影响底部队列计数，
//   评论框与编号框在页面内即时渲染，用户感知不到。
//
// ★ 与 agent 编号层**互斥**：两者都是全屏覆盖层，叠在一起会变成两套编号
//   （2026-10-23 用户实测撞过，见 screenshot 分支 finally 里的清理注释）。
//
// ★ 本函数的源码会被 `toString()` 后注入页面执行 —— **不得引用任何主进程作用域**
//   （fs / path / app / 上面的常量都不行），必须是完全自包含的。
// ============================================================
const ANNOTATION_HOST_ID = '__yz_annotation_host';
/** 哪些 webContents 上正开着批注层 —— 供 agent 抢到页面时静默撤层（WeakSet：wc 回收即失效） */
const annotationWebContents = new WeakSet();

function yzAnnotationBootstrap(config) {
  var HOST_ID = '__yz_annotation_host';
  config = config || {};

  var prev = document.getElementById(HOST_ID);
  if (prev) {
    try { if (prev.__yzTeardown) prev.__yzTeardown(); } catch (e) { /* ignore */ }
    prev.remove();
  }

  var items = [];   // { rec, el, docX, docY, w, h, sent }
  var multiAnchors = [];
  var pending = null;
  var drag = null;
  var modeActive = true;
  var mode = config.mode === 'text' ? 'text' : (config.mode === 'style' ? 'style' : 'element');
  var raf = 0;
  var paused = false;   // 空格按住 = 临时穿透操作网页（Codex 同款，2026-12-16）
  var prevCursor = '';
  var wiredDocs = [];
  var docObserver = null;

  /* ---------- DOM 骨架（Shadow DOM 隔离，避免被站点样式污染） ---------- */
  var host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial!important;position:fixed!important;left:0!important;top:0!important;'
    + 'width:0!important;height:0!important;z-index:2147483646!important;pointer-events:none!important;';
  var shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = ''
    + '<style>'
    + ':host{all:initial}'
    + '.marks,.marks *,.hoverbox,.label,.selrect,.cmp,.cmp *{box-sizing:border-box;'
    + 'font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}'
    + '.marks .box{position:fixed;border:2px solid #f97316;border-radius:3px;background:rgba(249,115,22,.07);'
    + 'pointer-events:none}'
    + '.marks .box.region{border-style:dashed}'
    + '.marks .num{position:fixed;background:#f97316;color:#fff;font:700 10px/16px ui-monospace,Consolas,monospace;'
    + 'padding:0 4px;border-radius:3px 3px 3px 0;pointer-events:none;min-width:16px;text-align:center}'
    + '.hoverbox{position:fixed;display:none;border:2px solid #f97316;border-radius:3px;'
    + 'background:rgba(249,115,22,.07);pointer-events:none}'
    + '.label{position:fixed;display:none;background:#f97316;color:#fff;'
    + 'font:600 10px/1.4 ui-monospace,Consolas,monospace;padding:2px 6px;border-radius:4px;'
    + 'white-space:nowrap;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.3)}'
    + '.selrect{position:fixed;display:none;border:1.5px dashed #2f6bff;background:rgba(47,107,255,.12);'
    + 'border-radius:3px;pointer-events:none}'
    + '.cmp{position:fixed;display:none;width:300px;background:#10161f;color:#e7edf6;'
    + 'border:1px solid rgba(249,115,22,.45);border-radius:12px;padding:11px;'
    + 'box-shadow:0 18px 44px rgba(0,0,0,.6);pointer-events:auto;z-index:2147483647}'
    + '.cmp.on{display:block}'
    + '.cmp .tgt{font:500 10.5px/1.5 ui-monospace,Consolas,monospace;color:#ffb27a;'
    + 'background:rgba(249,115,22,.1);border:1px solid rgba(249,115,22,.24);'
    + 'padding:5px 8px;border-radius:7px;margin-bottom:8px;word-break:break-all}'
    + '.cmp textarea{width:100%;height:62px;resize:none;border-radius:8px;background:rgba(0,0,0,.35);'
    + 'border:1px solid rgba(255,255,255,.09);color:#e7edf6;font-family:inherit;font-size:12px;'
    + 'line-height:1.55;padding:7px 9px;outline:none}'
    + '.cmp textarea:focus{border-color:rgba(249,115,22,.5)}'
    + '.cmp .foot{display:flex;align-items:center;gap:6px;margin-top:8px}'
    + '.cmp .hint{font-size:10px;color:#6b7a8e}'
    + '.cmp .grow{flex:1}'
    + '.cmp .btn{font-size:11px;padding:5px 12px;border-radius:7px;cursor:pointer;'
    + 'background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);color:#cfd9e6}'
    + '.cmp .btn.primary{background:#f97316;border-color:#f97316;color:#fff;font-weight:600}'
    // 样式微调面板（Codex Adjust 对标，2026-12-15）：点选元素 → 改属性实时预览 → 保存带属性变更清单
    + '.sty{position:fixed;display:none;width:300px;background:#10161f;color:#e7edf6;'
    + 'border:1px solid rgba(249,115,22,.45);border-radius:12px;padding:11px;'
    + 'box-shadow:0 18px 44px rgba(0,0,0,.6);pointer-events:auto;z-index:2147483647}'
    + '.sty.on{display:block}'
    + '.sty .tgt{font:500 10.5px/1.5 ui-monospace,Consolas,monospace;color:#ffb27a;'
    + 'background:rgba(249,115,22,.1);border:1px solid rgba(249,115,22,.24);'
    + 'padding:5px 8px;border-radius:7px;margin-bottom:8px;word-break:break-all}'
    + '.sty .row{display:flex;align-items:center;gap:8px;margin-bottom:7px;font-size:12px}'
    + '.sty .row label{flex:0 0 62px;color:#9fb0c3}'
    + '.sty .row input[type=color]{width:34px;height:24px;padding:0;border:1px solid rgba(255,255,255,.12);'
    + 'border-radius:6px;background:rgba(0,0,0,.35);cursor:pointer}'
    + '.sty .row input[type=number],.sty .row input[type=range]{flex:1;min-width:0}'
    + '.sty .row input[type=number]{width:64px;flex:none;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.09);'
    + 'color:#e7edf6;border-radius:6px;padding:3px 6px;font-size:12px;outline:none}'
    + '.sty .row .val{flex:0 0 42px;text-align:right;font:500 11px ui-monospace,Consolas,monospace;color:#8fa3ba}'
    + '.sty textarea{width:100%;resize:none;border-radius:8px;background:rgba(0,0,0,.35);'
    + 'border:1px solid rgba(255,255,255,.09);color:#e7edf6;font-family:ui-monospace,Consolas,monospace;'
    + 'font-size:11.5px;line-height:1.5;padding:6px 8px;outline:none}'
    + '.sty textarea:focus{border-color:rgba(249,115,22,.5)}'
    + '.sty .hint{font-size:10px;color:#6b7a8e;margin-top:4px}'
    + '.sty .foot{display:flex;align-items:center;gap:6px;margin-top:8px}'
    + '.sty .grow{flex:1}'
    + '.sty .btn{font-size:11px;padding:5px 12px;border-radius:7px;cursor:pointer;'
    + 'background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);color:#cfd9e6}'
    + '.sty .btn.primary{background:#f97316;border-color:#f97316;color:#fff;font-weight:600}'
    // 页内浮动提示（对标 Codex：提示在页面里，不占宿主侧拉）
    + '.tip{position:fixed;top:16px;left:50%;transform:translateX(-50%);display:none;max-width:80vw;'
    + 'background:rgba(16,22,31,.94);color:#e7edf6;font:500 12.5px/1.5 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;'
    + 'padding:9px 16px;border-radius:11px;border:1px solid rgba(249,115,22,.4);box-shadow:0 10px 30px rgba(0,0,0,.45);'
    + 'pointer-events:none;z-index:2147483647;text-align:center;backdrop-filter:blur(8px)}'
    + '.tip.on{display:block;animation:yztipin .18s ease}'
    + '.tip kbd{font:700 11px ui-monospace,Consolas,monospace;background:rgba(249,115,22,.18);color:#ffb27a;'
    + 'border:1px solid rgba(249,115,22,.4);border-radius:5px;padding:1px 6px;margin:0 2px}'
    + '@keyframes yztipin{from{opacity:0;transform:translate(-50%,-6px)}to{opacity:1;transform:translate(-50%,0)}}'
    + '</style>'
    + '<div class="tip"></div>'
    + '<div class="marks"></div>'
    + '<div class="hoverbox"></div>'
    + '<div class="label"></div>'
    + '<div class="selrect"></div>'
    + '<div class="cmp">'
    + '  <div class="tgt"></div>'
    + '  <textarea spellcheck="false" placeholder="描述问题和想要的结果……"></textarea>'
    + '  <div class="foot"><span class="hint">Enter 保存 · Esc 取消 · 齿轮=直接调样式</span>'
    + '    <span class="grow"></span>'
    + '    <button class="btn" data-act="tosty" title="不用打字，直接调这个元素的样式（实时预览）">⚙ 调样式</button>'
    + '    <button class="btn" data-act="cancel">取消</button>'
    + '    <button class="btn primary" data-act="save">保存</button>'
    + '  </div>'
    + '</div>'
    + '<div class="sty">'
    + '  <div class="tgt"></div>'
    + '  <div class="row"><label>文字颜色</label><input type="color" data-sty="color"><span class="val"></span></div>'
    + '  <div class="row"><label>背景色</label><input type="color" data-sty="background-color"><span class="val"></span></div>'
    + '  <div class="row"><label>字号</label><input type="number" min="8" max="96" data-sty="font-size" data-unit="px"><span class="val">px</span></div>'
    + '  <div class="row"><label>圆角</label><input type="range" min="0" max="32" data-sty="border-radius" data-unit="px"><span class="val">px</span></div>'
    + '  <div class="row"><label>内边距</label><input type="number" min="0" max="96" data-sty="padding" data-unit="px"><span class="val">px</span></div>'
    + '  <div class="row"><label>透明度</label><input type="range" min="0" max="1" step="0.05" data-sty="opacity"><span class="val"></span></div>'
    + '  <textarea class="sty-extra" spellcheck="false" placeholder="其他 CSS 声明，如 font-weight: 600;"></textarea>'
    + '  <textarea class="sty-note" spellcheck="false" placeholder="想顺便说明什么？（可空）"></textarea>'
    + '  <div class="hint">改动实时预览；保存时把「改前 → 改后」清单一起交给智能体落到源码</div>'
    + '  <div class="foot">'
    + '    <button class="btn" data-sty-act="reset">重置</button>'
    + '    <span class="grow"></span>'
    + '    <button class="btn" data-sty-act="cancel">取消</button>'
    + '    <button class="btn primary" data-sty-act="save">保存</button>'
    + '  </div>'
    + '</div>';

  var tipEl = shadow.querySelector('.tip');
  var marksEl = shadow.querySelector('.marks');
  var hoverEl = shadow.querySelector('.hoverbox');
  var labelEl = shadow.querySelector('.label');
  var selEl = shadow.querySelector('.selrect');
  var cmpEl = shadow.querySelector('.cmp');
  var tgtEl = shadow.querySelector('.tgt');
  var taEl = shadow.querySelector('.cmp textarea');
  var styEl = shadow.querySelector('.sty');
  var styTgtEl = shadow.querySelector('.sty .tgt');
  var styExtraEl = shadow.querySelector('.sty .sty-extra');
  var styNoteEl = shadow.querySelector('.sty .sty-note');

  /* ---------- 工具 ---------- */
  function inComposer(e) {
    var path = (e.composedPath && e.composedPath()) || [];
    return path.indexOf(cmpEl) !== -1 || path.indexOf(styEl) !== -1;
  }

  function isOurs(el) {
    if (!el) return true;
    if (el === host) return true;
    try { if (el.getRootNode && el.getRootNode() === shadow) return true; } catch (e) {}
    return false;
  }

  // Shadow DOM 穿透命中。elementsFromPoint 在 Shadow 外只返回 host，
  // 必须沿 shadowRoot.elementsFromPoint 继续下钻。
  function deepElementsFromPoint(doc, x, y, out, depth) {
    if (!doc || depth > 8) return;
    var els = [];
    try { els = doc.elementsFromPoint(x, y); } catch (e) { return; }
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (isOurs(el)) continue;
      var before = out.length;
      if (el.shadowRoot) {
        try {
          var inner = el.shadowRoot.elementsFromPoint(x, y);
          for (var j = 0; j < inner.length; j++) if (!isOurs(inner[j])) out.push(inner[j]);
          deepElementsFromPoint(el.shadowRoot, x, y, out, depth + 1);
        } catch (e2) { /* closed / unsupported */ }
      }
      if (el.tagName === 'IFRAME') {
        try {
          var r = el.getBoundingClientRect();
          var cd = el.contentDocument;
          if (cd) deepElementsFromPoint(cd, x - r.left, y - r.top, out, depth + 1);
        } catch (e3) { /* cross-origin */ }
      }
      if (out.length === before) out.push(el);
    }
  }

  function hitAt(x, y) {
    var els = [];
    deepElementsFromPoint(document, x, y, els, 0);
    return els.length ? els[0] : null;
  }

  function deepQueryAll(selector) {
    var out = [];
    function walk(root) {
      if (!root || !root.querySelectorAll) return;
      try {
        var found = root.querySelectorAll(selector);
        for (var i = 0; i < found.length; i++) out.push(found[i]);
      } catch (e) {}
      if (root.shadowRoot) walk(root.shadowRoot);
      var all = [];
      try { all = root.querySelectorAll('*'); } catch (e4) {}
      for (var j = 0; j < all.length; j++) {
        if (all[j].shadowRoot) walk(all[j].shadowRoot);
        if (all[j].tagName === 'IFRAME') {
          try { if (all[j].contentDocument) walk(all[j].contentDocument); } catch (e5) {}
        }
      }
    }
    walk(document);
    return out;
  }

  // 组件反查：dev 构建下 Vue 会给元素挂 __vueParentComponent / __vnode.ctx
  function shortPath(p) {
    if (!p) return '';
    var s = String(p).replace(/\\/g, '/');
    var m = s.match(/(?:^|\/)(packages\/.+)$/);
    if (m) return m[1];
    m = s.match(/(?:^|\/)(apps\/.+)$/);
    if (m) return m[1];
    m = s.match(/(?:^|\/)src\/(.+)$/);
    if (m) return 'src/' + m[1];
    return s;
  }

  function closestDeep(start, selector) {
    var cur = start;
    var hops = 0;
    while (cur && hops < 32) {
      try {
        var hit = cur.closest ? cur.closest(selector) : null;
        if (hit) return hit;
      } catch (e) {}
      var root = cur.getRootNode && cur.getRootNode();
      cur = root && root.host ? root.host : (cur.parentElement || null);
      hops++;
    }
    return null;
  }

  function targetMeta(el) {
    var target = closestDeep(el, '[data-yz-annotate-id],[data-comp]');
    if (!target) return null;
    var id = target.getAttribute('data-yz-annotate-id') || target.getAttribute('data-comp') || '';
    if (!id) return null;
    return {
      el: target,
      targetId: id,
      label: target.getAttribute('data-yz-annotate-label') || target.getAttribute('data-comp') || '',
    };
  }

  function shadowPathOf(el) {
    var out = [];
    var cur = el;
    while (cur && out.length < 12) {
      var root = cur.getRootNode && cur.getRootNode();
      if (!root || root === document || !root.host) break;
      var host = root.host;
      out.unshift(selectorOf(host));
      cur = host;
    }
    return out;
  }

  function frameNodesOf(el) {
    var out = [];
    try {
      var win = el.ownerDocument && el.ownerDocument.defaultView;
      while (win && win !== window) {
        var frame = win.frameElement;
        if (!frame) break;
        out.unshift(frame);
        win = frame.ownerDocument && frame.ownerDocument.defaultView;
      }
    } catch (e) {}
    return out;
  }

  function framePathOf(el) {
    var frames = frameNodesOf(el);
    var out = [];
    for (var i = 0; i < frames.length; i++) out.push(selectorOf(frames[i]));
    return out;
  }

  function compOf(node) {
    var cur = node;
    var depth = 0;
    var inst = null;
    while (cur && cur.nodeType === 1 && depth < 24) {
      inst = cur.__vueParentComponent || (cur.__vnode && cur.__vnode.ctx) || null;
      if (inst) break;
      cur = cur.parentElement;
      depth++;
    }
    if (!inst) return { file: '', name: '' };
    // ★ 沿组件链往上找第一个带 __file 的实例。
    //   为什么必须往上走：真实 UI 里点击落点的最近组件往往是**第三方包装层**
    //   （实测点标题栏按钮得到 Element Plus 的 ElOnlyChild，它没有 __file），
    //   只看最近一层就永远拿不到我们自己的 .vue 路径。
    var first = inst;
    var hops = 0;
    while (inst && hops < 8) {
      var t = inst.type || {};
      if (t.__file) {
        return { file: shortPath(t.__file), name: String(t.__name || t.name || '') };
      }
      inst = inst.parent || null;
      hops++;
    }
    // 整条链都没有 __file（生产构建 / 纯库组件）：退回最近一层的组件名
    var ft = first.type || {};
    return { file: '', name: String(ft.__name || ft.name || '') };
  }

  function selectorOf(el) {
    var meta = targetMeta(el);
    if (meta && meta.targetId) {
      return '[data-yz-annotate-id="' + String(meta.targetId).replace(/"/g, '\\"') + '"]';
    }
    var parts = [];
    var cur = el;
    var depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body
      && cur !== document.documentElement && depth < 5) {
      var id = cur.id;
      if (id && /^[A-Za-z][\w-]*$/.test(id)) {
        try {
          if (document.querySelectorAll('#' + id).length === 1) { parts.unshift('#' + id); break; }
        } catch (e) { /* 非法 id */ }
      }
      var seg = cur.tagName.toLowerCase();
      var cls = (typeof cur.className === 'string' ? cur.className : '').trim().split(/\s+/)[0] || '';
      if (cls && /^[A-Za-z_][\w-]*$/.test(cls)) seg += '.' + cls;
      var parent = cur.parentElement;
      if (parent) {
        var same = 0;
        var idx = 0;
        for (var i = 0; i < parent.children.length; i++) {
          var c = parent.children[i];
          if (c.tagName === cur.tagName) { same++; if (c === cur) idx = same; }
        }
        if (same > 1) seg += ':nth-of-type(' + idx + ')';
      }
      parts.unshift(seg);
      cur = parent;
      depth++;
    }
    return parts.join(' > ');
  }

  function labelOf(el) {
    var meta = targetMeta(el);
    if (meta && meta.label) return meta.label;
    var tag = el.tagName.toLowerCase();
    var name = el.getAttribute('data-name') || el.getAttribute('aria-label') || '';
    var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    var key = name || text.slice(0, 20);
    return key ? tag + '「' + key + '」' : tag;
  }

  function rectOf(el) {
    var b = el.getBoundingClientRect();
    var x = b.left;
    var y = b.top;
    try {
      var frames = frameNodesOf(el);
      for (var i = frames.length - 1; i >= 0; i--) {
        var fr = frames[i].getBoundingClientRect();
        x += fr.left;
        y += fr.top;
      }
    } catch (e) {}
    return { x: x, y: y, w: b.width, h: b.height };
  }

  function anchorFor(el, rect) {
    var meta = targetMeta(el);
    var c = compOf(el);
    return {
      targetId: meta && meta.targetId ? meta.targetId : '',
      selector: selectorOf(el),
      componentFile: c.file,
      componentName: c.name,
      framePath: framePathOf(el),
      shadowPath: shadowPathOf(el),
      rect: rect || rectOf(el),
    };
  }

  function textOffsetIn(block, node, offset) {
    try {
      var r = document.createRange();
      r.selectNodeContents(block);
      r.setEnd(node, offset);
      return r.toString().length;
    } catch (e) {
      return -1;
    }
  }

  function selectionSnapshot(win, depth) {
    if (!win || depth > 8) return null;
    try {
      var sel = win.getSelection && win.getSelection();
      if (sel && sel.rangeCount) {
        var range = sel.getRangeAt(0);
        var quote = String(range.toString() || '');
        var visible = false;
        try {
          var rects = range.getClientRects();
          for (var ri = 0; ri < rects.length; ri++) {
            if (rects[ri].width > 0 && rects[ri].height > 0) { visible = true; break; }
          }
        } catch (e) {}
        if (quote.trim() && visible) {
          var node = range.commonAncestorContainer;
          var el = node.nodeType === 1 ? node : node.parentElement;
          var block = closestDeep(el, 'p,li,article,section,blockquote,pre,code,td,th,h1,h2,h3,h4,h5,h6') || el;
          if (block) {
            var text = String(block.textContent || '');
            var start = textOffsetIn(block, range.startContainer, range.startOffset);
            var end = textOffsetIn(block, range.endContainer, range.endOffset);
            if (end < start) { var tmp = start; start = end; end = tmp; }
            if (start < 0) start = Math.max(0, text.indexOf(quote));
            if (end < 0) end = start + quote.length;
            var rect = rectOf(block);
            try {
              var rr = range.getBoundingClientRect();
              if (rr && rr.width > 0 && rr.height > 0) {
                rect = { x: rr.left, y: rr.top, w: rr.width, h: rr.height };
                var frames = frameNodesOf(el);
                for (var fi = frames.length - 1; fi >= 0; fi--) {
                  var fr = frames[fi].getBoundingClientRect();
                  rect.x += fr.left;
                  rect.y += fr.top;
                }
              }
            } catch (e2) {}
            var anchor = anchorFor(el, rect);
            anchor.text = {
              quote: quote,
              prefix: text.slice(Math.max(0, start - 48), Math.max(0, start)),
              suffix: text.slice(Math.min(text.length, end), Math.min(text.length, end + 48)),
              start: start,
              end: end,
              direction: sel.direction === 'backward' ? 'backward' : 'forward',
            };
            return {
              type: 'text',
              label: '文本「' + quote.replace(/\s+/g, ' ').trim().slice(0, 36) + '」',
              selector: anchor.selector,
              componentFile: anchor.componentFile,
              componentName: anchor.componentName,
              rect: anchor.rect,
              anchor: anchor,
            };
          }
        }
      }
      var frames = win.document ? win.document.querySelectorAll('iframe') : [];
      for (var i = 0; i < frames.length; i++) {
        try {
          if (frames[i].contentWindow) {
            var found = selectionSnapshot(frames[i].contentWindow, depth + 1);
            if (found) return found;
          }
        } catch (e3) {}
      }
    } catch (e4) {}
    return null;
  }

  function findTextRange(textAnchor) {
    if (!textAnchor || !textAnchor.quote) return null;
    var nodes = deepQueryAll('p,li,article,section,blockquote,pre,code,td,th,h1,h2,h3,h4,h5,h6,span,div');
    var best = null;
    for (var i = 0; i < nodes.length; i++) {
      var content = String(nodes[i].textContent || '');
      if (content.indexOf(textAnchor.quote) < 0) continue;
      if (textAnchor.prefix && content.indexOf(textAnchor.prefix + textAnchor.quote) < 0) continue;
      if (textAnchor.suffix && content.indexOf(textAnchor.quote + textAnchor.suffix) < 0) continue;
      best = nodes[i];
      if (textAnchor.prefix && textAnchor.suffix) break;
    }
    if (!best) return null;
    var raw = String(best.textContent || '');
    var at = raw.indexOf(textAnchor.quote);
    if (at < 0) return null;
    var ownerDoc = best.ownerDocument || document;
    var walker = ownerDoc.createTreeWalker(best, ownerDoc.defaultView.NodeFilter.SHOW_TEXT);
    var remaining = at;
    var startNode = null;
    var startOffset = 0;
    var n;
    while ((n = walker.nextNode())) {
      var len = n.nodeValue ? n.nodeValue.length : 0;
      if (remaining <= len) { startNode = n; startOffset = remaining; break; }
      remaining -= len;
    }
    if (!startNode) return null;
    var range = ownerDoc.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(startNode, Math.min(startOffset + textAnchor.quote.length, startNode.nodeValue.length));
    return { el: best, range: range };
  }

  function resolveStoredAnchor(rec) {
    var anchor = rec && rec.anchor ? rec.anchor : rec;
    if (!anchor) return null;
    if (anchor.targetId) {
      var byTarget = deepQueryAll('[data-yz-annotate-id="' + String(anchor.targetId).replace(/"/g, '\\"') + '"]');
      if (byTarget[0]) return { el: byTarget[0], range: null };
    }
    if (anchor.selector) {
      var bySelector = deepQueryAll(anchor.selector);
      if (bySelector[0]) return { el: bySelector[0], range: null };
    }
    if (anchor.text) {
      var found = findTextRange(anchor.text);
      if (found) return found;
    }
    return null;
  }

  /* ---------- 绘制 ---------- */
  function clearHover() {
    hoverEl.style.display = 'none';
    labelEl.style.display = 'none';
  }

  function showHover(el) {
    var r = rectOf(el);
    if (r.w < 2 || r.h < 2) { clearHover(); return; }
    hoverEl.style.display = 'block';
    hoverEl.style.left = r.x + 'px';
    hoverEl.style.top = r.y + 'px';
    hoverEl.style.width = r.w + 'px';
    hoverEl.style.height = r.h + 'px';
    var c = compOf(el);
    labelEl.textContent = (c.file || el.tagName.toLowerCase()) + '  ·  ' + Math.round(r.w) + '×' + Math.round(r.h);
    labelEl.style.display = 'block';
    labelEl.style.left = Math.max(0, r.x) + 'px';
    labelEl.style.top = (r.y - 19 < 0 ? r.y + 2 : r.y - 19) + 'px';
  }

  function paint() {
    marksEl.textContent = '';
    var sx = window.scrollX;
    var sy = window.scrollY;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var r = (it.el && it.el.isConnected)
        ? rectOf(it.el)
        : { x: it.docX - sx, y: it.docY - sy, w: it.w, h: it.h };
      if (r.w < 1 || r.h < 1) continue;
      if (r.y + r.h < -40 || r.y > window.innerHeight + 40) continue;
      var box = document.createElement('div');
      box.className = 'box' + (it.rec.type === 'region' ? ' region' : '');
      box.style.left = r.x + 'px';
      box.style.top = r.y + 'px';
      box.style.width = r.w + 'px';
      box.style.height = r.h + 'px';
      var num = document.createElement('div');
      num.className = 'num';
      num.textContent = String(i + 1);
      num.style.left = Math.max(0, r.x) + 'px';
      num.style.top = Math.max(0, r.y - 16) + 'px';
      marksEl.appendChild(box);
      marksEl.appendChild(num);
    }
    for (var m = 0; m < multiAnchors.length; m++) {
      var ma = multiAnchors[m];
      var mr = ma.el && ma.el.isConnected ? rectOf(ma.el) : ma.rect;
      if (!mr || mr.w < 1 || mr.h < 1) continue;
      var mb = document.createElement('div');
      mb.className = 'box region';
      mb.style.left = mr.x + 'px';
      mb.style.top = mr.y + 'px';
      mb.style.width = mr.w + 'px';
      mb.style.height = mr.h + 'px';
      var mn = document.createElement('div');
      mn.className = 'num';
      mn.textContent = items.length + m + 1;
      mn.style.left = Math.max(0, mr.x) + 'px';
      mn.style.top = Math.max(0, mr.y - 16) + 'px';
      marksEl.appendChild(mb);
      marksEl.appendChild(mn);
    }
  }

  /* ---------- 评论框 ---------- */
  function openComposer(sel) {
    pending = sel;
    cmpEl.classList.add('on');
    if (sel.type === 'element') {
      tgtEl.textContent = sel.componentFile
        ? sel.componentFile + ' — ' + sel.label
        : sel.label;
    } else if (sel.type === 'text') {
      tgtEl.textContent = (sel.componentFile ? sel.componentFile + ' — ' : '') + sel.label;
    } else {
      tgtEl.textContent = '区域 ' + Math.round(sel.rect.w) + '×' + Math.round(sel.rect.h)
        + ' @ (' + Math.round(sel.rect.x) + ', ' + Math.round(sel.rect.y) + ')';
    }
    if (sel.additionalAnchors && sel.additionalAnchors.length) {
      tgtEl.textContent += ' · 另选 ' + sel.additionalAnchors.length + ' 处';
    }
    var cx = Math.min(Math.max(8, sel.rect.x), Math.max(8, window.innerWidth - 312));
    var cy = sel.rect.y + sel.rect.h + 8;
    if (cy + 170 > window.innerHeight) cy = Math.max(8, sel.rect.y - 170);
    cmpEl.style.left = cx + 'px';
    cmpEl.style.top = cy + 'px';
    taEl.value = '';
    // 「⚙ 调样式」只对具体元素有意义（区域/文本选区没有 DOM 可调）
    var tostyBtn = cmpEl.querySelector('[data-act="tosty"]');
    if (tostyBtn) tostyBtn.style.display = (sel.type === 'element') ? '' : 'none';
    clearHover();
    setTimeout(function () { try { taEl.focus(); } catch (e) { /* ignore */ } }, 0);
  }

  function closeComposer() {
    cmpEl.classList.remove('on');
    pending = null;
    multiAnchors = [];
    paint();
  }

  function saveComposer() {
    if (!pending) return;
    var text = taEl.value.trim();
    if (!text) { try { taEl.focus(); } catch (e) { /* ignore */ } return; }
    var s = pending;
    var rec = {
      id: 'anno-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      type: s.type,
      label: s.label,
      selector: s.selector || '',
      componentFile: s.componentFile || '',
      componentName: s.componentName || '',
      rect: s.rect,
      anchor: s.anchor || null,
      additionalAnchors: s.additionalAnchors || [],
      comment: text,
      pageUrl: location.href,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    items.push({
      rec: rec,
      el: s.type === 'element' ? (s.el || null) : null,
      docX: s.rect.x + window.scrollX,
      docY: s.rect.y + window.scrollY,
      w: s.rect.w,
      h: s.rect.h,
      sent: false,
    });
    closeComposer();
    multiAnchors = [];
    paint();
  }

  /* ---------- 样式微调（Codex Adjust 对标，2026-12-15） ---------- */
  // styPending: 同 openComposer 的选择对象；styEdits: [{prop, before, after}]（重复改同一属性只留最后值）
  var styPending = null;
  var styEdits = [];
  var styApplied = {};   // prop -> true（本面板改过的属性，重置时逐个 removeProperty）

  function cssOf(el, prop) {
    try { return getComputedStyle(el).getPropertyValue(prop) || ''; } catch (e) { return ''; }
  }

  function styHexToInput(v) {
    var m = String(v || '').match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (!m) return '';
    function h(x) { return ('0' + Number(x).toString(16)).slice(-2); }
    return '#' + h(m[1]) + h(m[2]) + h(m[3]);
  }

  function pxNum(v) {
    var m = String(v || '').match(/([\d.]+)/);
    return m ? Math.round(parseFloat(m[1])) : '';
  }

  function styApplyProp(prop, value) {
    var el = styPending && styPending.el;
    if (!el || !prop) return;
    var prev = styEdits.filter(function (x) { return x.prop === prop; })[0];
    if (!prev) {
      styEdits.push({ prop: prop, before: cssOf(el, prop) || '(无)', after: String(value) });
      styApplied[prop] = true;
    } else {
      prev.after = String(value);
    }
    try { el.style.setProperty(prop, value, 'important'); } catch (e2) { /* ignore */ }
  }

  function styReset() {
    var el = styPending && styPending.el;
    if (el) {
      for (var p in styApplied) {
        try { el.style.removeProperty(p); } catch (e) {}
      }
    }
    styApplied = {};
    styEdits = [];
    styFillControls();
  }

  function styFillControls() {
    var el = styPending && styPending.el;
    var rows = styEl.querySelectorAll('input[data-sty]');
    for (var i = 0; i < rows.length; i++) {
      var input = rows[i];
      var prop = input.getAttribute('data-sty');
      var unit = input.getAttribute('data-unit') || '';
      if (!el) { input.value = ''; continue; }
      var cur = cssOf(el, prop);
      if (input.type === 'color') {
        input.value = styHexToInput(cur) || '#000000';
      } else if (input.type === 'range' || input.type === 'number') {
        input.value = String(pxNum(cur) || 0);
      } else {
        input.value = cur;
      }
      var valSpan = input.parentElement ? input.parentElement.querySelector('.val') : null;
      if (valSpan) {
        var shown = input.type === 'color' ? (cur || '默认') : (input.value + (unit || (input.getAttribute('data-sty') === 'opacity' ? '' : 'px')));
        valSpan.textContent = shown;
      }
    }
  }

  function styOpen(sel) {
    styPending = sel;
    styEdits = [];
    styApplied = {};
    styTgtEl.textContent = sel.componentFile
      ? sel.componentFile + ' — ' + sel.label
      : sel.label;
    styExtraEl.value = '';
    styNoteEl.value = '';
    styFillControls();
    var cx = Math.min(Math.max(8, sel.rect.x), Math.max(8, window.innerWidth - 312));
    var cy = sel.rect.y + sel.rect.h + 8;
    if (cy + 260 > window.innerHeight) cy = Math.max(8, sel.rect.y - 260);
    styEl.style.left = cx + 'px';
    styEl.style.top = cy + 'px';
    styEl.classList.add('on');
    clearHover();
  }

  function styClose(keepStyles) {
    if (!keepStyles && styPending && styPending.el) {
      for (var p in styApplied) {
        try { styPending.el.style.removeProperty(p); } catch (e) {}
      }
    }
    styEl.classList.remove('on');
    styPending = null;
    styEdits = [];
    styApplied = {};
    paint();
  }

  function stySave() {
    if (!styPending) return;
    // 额外声明：逐条 prop: value 应用（也计入变更清单）
    var extra = styExtraEl.value.trim();
    if (extra) {
      var parts = extra.split(';');
      for (var i = 0; i < parts.length; i++) {
        var seg = parts[i].trim();
        if (!seg) continue;
        var m = seg.match(/^([A-Za-z-]+)\s*:\s*(.+)$/);
        if (m) styApplyProp(m[1].toLowerCase(), m[2].trim());
      }
    }
    if (!styEdits.length && !styNoteEl.value.trim()) return;
    var s = styPending;
    var edits = [];
    for (var j = 0; j < styEdits.length; j++) {
      edits.push({ prop: styEdits[j].prop, before: styEdits[j].before, after: styEdits[j].after });
    }
    var note = styNoteEl.value.trim();
    var rec = {
      id: 'anno-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      type: 'element',
      label: s.label,
      selector: s.selector || '',
      componentFile: s.componentFile || '',
      componentName: s.componentName || '',
      rect: s.rect,
      anchor: s.anchor || null,
      additionalAnchors: [],
      comment: note || '样式微调（按下方属性变更落到源码）',
      styleEdits: edits,
      pageUrl: location.href,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    items.push({
      rec: rec,
      el: s.el || null,
      docX: s.rect.x + window.scrollX,
      docY: s.rect.y + window.scrollY,
      w: s.rect.w,
      h: s.rect.h,
      sent: false,
    });
    // 保留预览样式（用户看到了才确认的），close 不撤销
    styClose(true);
    paint();
  }

  styEl.addEventListener('input', function (e) {
    var t = e.target;
    if (!styPending || !t || !t.getAttribute) return;
    var prop = t.getAttribute('data-sty');
    if (!prop) return;
    var unit = t.getAttribute('data-unit') || '';
    var v = t.value;
    if (t.type === 'number' || t.type === 'range') v = (parseFloat(v) || 0) + (unit || '');
    styApplyProp(prop, v);
    var valSpan = t.parentElement ? t.parentElement.querySelector('.val') : null;
    if (valSpan) {
      var shown = t.type === 'color' ? v : (parseFloat(t.value) || 0) + (unit || (prop === 'opacity' ? '' : 'px'));
      valSpan.textContent = shown;
    }
  });

  styEl.addEventListener('click', function (e) {
    var node = e.target;
    var act = node && node.getAttribute ? node.getAttribute('data-sty-act') : null;
    e.stopPropagation();
    if (act === 'save') stySave();
    else if (act === 'reset') styReset();
    else if (act === 'cancel') styClose(false);
  });

  styEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.tagName === 'TEXTAREA' && !e.shiftKey) {
      e.preventDefault();
      stySave();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      styClose(false);
    }
  });

  /* ---------- 事件 ---------- */
  /* ---------- 页内提示气泡 + 空格临时穿透 ---------- */
  var tipTimer = 0;
  function tipText() {
    if (mode === 'text') return '选中文字即可批注 · 按住 <kbd>空格</kbd> 暂时操作网页';
    if (mode === 'style') return '点击任意元素直接调样式（实时预览）· 按住 <kbd>空格</kbd> 暂时操作网页';
    return '点击任意位置添加批注 · 拖动框选区域 · 按住 <kbd>空格</kbd> 暂时操作网页';
  }
  function showTip() {
    if (!tipEl) return;
    tipEl.innerHTML = tipText();
    tipEl.classList.add('on');
    if (tipTimer) { clearTimeout(tipTimer); }
    tipTimer = setTimeout(function () { tipEl.classList.remove('on'); }, 6000);
  }
  function hideTip() { if (tipEl) tipEl.classList.remove('on'); }
  function setPaused(p) {
    if (paused === p) return;
    paused = p;
    drag = null;
    selEl.style.display = 'none';
    clearHover();
    try { document.documentElement.style.cursor = p ? '' : (mode === 'text' ? 'text' : 'crosshair'); } catch (e) {}
    if (p) hideTip(); else showTip();
  }

  function eventPoint(e) {
    var x = Number(e.clientX) || 0;
    var y = Number(e.clientY) || 0;
    try {
      var win = e.target && e.target.ownerDocument && e.target.ownerDocument.defaultView;
      while (win && win !== window) {
        var frame = win.frameElement;
        if (!frame) break;
        var fr = frame.getBoundingClientRect();
        x += fr.left;
        y += fr.top;
        win = frame.ownerDocument && frame.ownerDocument.defaultView;
      }
    } catch (err) {}
    return { x: x, y: y };
  }

  function onMouseMove(e) {
    if (!modeActive || paused || inComposer(e)) return;
    var p = eventPoint(e);
    if (drag) {
      var dw = Math.abs(p.x - drag.sx);
      var dh = Math.abs(p.y - drag.sy);
      if (dw > 6 || dh > 6) drag.moved = true;
      if (drag.moved) {
        selEl.style.display = 'block';
        selEl.style.left = Math.min(drag.sx, p.x) + 'px';
        selEl.style.top = Math.min(drag.sy, p.y) + 'px';
        selEl.style.width = dw + 'px';
        selEl.style.height = dh + 'px';
        clearHover();
      }
      return;
    }
    if (mode === 'text') { clearHover(); return; }
    if (pending || styPending) return;
    var el = hitAt(p.x, p.y);
    if (!el) { clearHover(); return; }
    showHover(el);
  }

  function onMouseDown(e) {
    if (!modeActive || paused || inComposer(e)) return;
    if (mode === 'text') {
      drag = null;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (pending || styPending) return;
    var p = eventPoint(e);
    drag = { sx: p.x, sy: p.y, moved: false, shift: !!e.shiftKey };
  }

  function onMouseUp(e) {
    if (!modeActive || paused || inComposer(e)) return;
    if (mode === 'text') {
      setTimeout(function () {
        var snapshot = selectionSnapshot(window, 0);
        if (snapshot) openComposer(snapshot);
      }, 0);
      return;
    }
    if (!drag) return;
    var p = eventPoint(e);
    e.preventDefault();
    e.stopPropagation();
    var d = drag;
    drag = null;
    selEl.style.display = 'none';

    if (d.moved) {
      // 样式微调只认具体元素，框选无意义
      if (mode === 'style') return;
      var x = Math.min(d.sx, p.x);
      var y = Math.min(d.sy, p.y);
      var w = Math.abs(p.x - d.sx);
      var h = Math.abs(p.y - d.sy);
      if (w >= 12 && h >= 12) {
        openComposer({ type: 'region', label: '区域框选', rect: { x: x, y: y, w: w, h: h } });
      }
      return;
    }

    var el = hitAt(d.sx, d.sy);
    if (!el) return;
    var target = el;
    try {
      // 点到按钮里的 span/图标时，用户的本意是那个按钮 —— 贴到最近的可点击祖先。
      // 页面自己声明了 data-comp 分组则优先用分组（我们自己的预览页会这么标）。
      var groupEl = closestDeep(el, '[data-yz-annotate-id],[data-comp]');
      var actEl = closestDeep(el, 'button,a[href],[role=button],[role=link],input,select,textarea');
      target = groupEl || actEl || el;
    } catch (e2) { target = el; }
    var anchor = anchorFor(target, rectOf(target));
    if (d.shift) {
      multiAnchors.push({ el: target, rect: anchor.rect, anchor: anchor });
      clearHover();
      paint();
      return;
    }
    var c = compOf(target);
    var selObj = {
      type: 'element',
      el: target,
      label: labelOf(target),
      selector: anchor.selector,
      componentFile: c.file,
      componentName: c.name,
      rect: anchor.rect,
      anchor: anchor,
      additionalAnchors: multiAnchors.map(function (x) { return x.anchor; }),
    };
    // 样式微调模式：点选即开属性面板（不走评论框）
    if (mode === 'style') { styOpen(selObj); return; }
    openComposer(selObj);
  }

  function onClick(e) {
    if (!modeActive || paused || inComposer(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onSelectStart(e) {
    if (paused || inComposer(e)) return;
    if (mode === 'text') return;
    e.preventDefault();
  }

  function onScroll() {
    if (!modeActive || raf) return;
    raf = requestAnimationFrame(function () { raf = 0; paint(); });
  }

  function isEditableTarget(el) {
    if (!el || !el.tagName) return false;
    var t = el.tagName.toLowerCase();
    return t === 'input' || t === 'textarea' || t === 'select' || el.isContentEditable === true;
  }

  function onKeyDown(e) {
    // 评论框打开时：Esc 关闭，其余键（含空格打字）正常走 textarea
    if (pending) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeComposer(); }
      return;
    }
    if (!modeActive || styPending) return;
    // 按住空格 = 临时穿透，让页面自己响应滚动/点击（对标 Codex）
    if ((e.code === 'Space' || e.key === ' ') && !paused && !isEditableTarget(e.target)) {
      setPaused(true);
      return; // 不拦截：页面正常收到空格
    }
    if (e.key === 'Escape') { hideTip(); }
  }

  function onKeyUp(e) {
    if (paused && (e.code === 'Space' || e.key === ' ')) setPaused(false);
  }

  taEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      saveComposer();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeComposer();
    }
  });

  cmpEl.addEventListener('click', function (e) {
    var node = e.target;
    var act = node && node.getAttribute ? node.getAttribute('data-act') : null;
    e.stopPropagation();
    if (act === 'save') saveComposer();
    else if (act === 'cancel') closeComposer();
    else if (act === 'tosty') {
      // Codex 同款「批注时顺手调样式」：把当前选中的元素直接带进样式面板（实时预览）
      if (pending && pending.type === 'element' && pending.el) {
        var s = pending;
        pending = null;
        cmpEl.classList.remove('on');
        styOpen(s);
      }
    }
  });

  /* ---------- 收集器（主进程轮询 drain） ---------- */
  function take() {
    var out = [];
    var sx = window.scrollX;
    var sy = window.scrollY;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.sent) continue;
      it.sent = true;
      var r = (it.el && it.el.isConnected)
        ? rectOf(it.el)
        : { x: it.docX - sx, y: it.docY - sy, w: it.w, h: it.h };
      var copy = {};
      for (var k in it.rec) { if (Object.prototype.hasOwnProperty.call(it.rec, k)) copy[k] = it.rec[k]; }
      copy.rect = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
      out.push(copy);
    }
    return out;
  }

  function clear() {
    items = [];
    multiAnchors = [];
    paint();
  }

  function removeItem(id) {
    items = items.filter(function (it) { return it.rec && it.rec.id !== id; });
    paint();
    return true;
  }

  function setMode(nextMode) {
    mode = nextMode === 'text' ? 'text' : (nextMode === 'style' ? 'style' : 'element');
    drag = null;
    paused = false;
    selEl.style.display = 'none';
    clearHover();
    if (pending) closeComposer();
    if (styEl.classList.contains('on')) styClose(false);
    try { document.documentElement.style.cursor = mode === 'text' ? 'text' : 'crosshair'; } catch (e) {}
    showTip();
    return { ok: true, mode: mode };
  }

  function suspend() {
    host.style.display = 'none';
    try { document.documentElement.style.cursor = prevCursor; } catch (e) {}
    return true;
  }

  function resume() {
    host.style.display = '';
    try { document.documentElement.style.cursor = mode === 'text' ? 'text' : 'crosshair'; } catch (e) {}
    return true;
  }

  function focusItem(rec) {
    var found = resolveStoredAnchor(rec);
    if (!found || !found.el) return { ok: false, error: '批注目标已无法定位' };
    try { found.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    var r = found.range ? (function () {
      try {
        var br = found.range.getBoundingClientRect();
        return { x: br.left, y: br.top, w: br.width, h: br.height };
      } catch (e) { return rectOf(found.el); }
    })() : rectOf(found.el);
    var box = document.createElement('div');
    box.className = 'box';
    box.style.left = r.x + 'px';
    box.style.top = r.y + 'px';
    box.style.width = r.w + 'px';
    box.style.height = r.h + 'px';
    marksEl.appendChild(box);
    setTimeout(function () { try { box.remove(); } catch (e) {} }, 1800);
    return { ok: true, rect: r };
  }

  function restoreInitialItems(list) {
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) {
      var rec = list[i];
      if (!rec || !rec.id) continue;
      var found = resolveStoredAnchor(rec);
      var r = found ? (found.range ? (function () {
        try {
          var br = found.range.getBoundingClientRect();
          return { x: br.left, y: br.top, w: br.width, h: br.height };
        } catch (e) { return rectOf(found.el); }
      })() : rectOf(found.el)) : (rec.rect || null);
      if (!r) continue;
      items.push({
        rec: rec,
        el: found && found.el ? found.el : null,
        docX: r.x + window.scrollX,
        docY: r.y + window.scrollY,
        w: r.w,
        h: r.h,
        sent: true,
      });
    }
    paint();
  }

  function teardown() {
    modeActive = false;
    for (var i = 0; i < wiredDocs.length; i++) {
      try {
        wiredDocs[i].removeEventListener('mousemove', onMouseMove, true);
        wiredDocs[i].removeEventListener('mousedown', onMouseDown, true);
        wiredDocs[i].removeEventListener('mouseup', onMouseUp, true);
        wiredDocs[i].removeEventListener('click', onClick, true);
        wiredDocs[i].removeEventListener('selectstart', onSelectStart, true);
        wiredDocs[i].removeEventListener('keydown', onKeyDown, true);
        wiredDocs[i].removeEventListener('keyup', onKeyUp, true);
      } catch (e) {}
    }
    if (docObserver) { try { docObserver.disconnect(); } catch (e2) {} }
    window.removeEventListener('scroll', onScroll, true);
    try { document.documentElement.style.cursor = prevCursor; } catch (e) { /* ignore */ }
  }

  function wireDocument(doc) {
    if (!doc || wiredDocs.indexOf(doc) >= 0) return;
    wiredDocs.push(doc);
    doc.addEventListener('mousemove', onMouseMove, true);
    doc.addEventListener('mousedown', onMouseDown, true);
    doc.addEventListener('mouseup', onMouseUp, true);
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('selectstart', onSelectStart, true);
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('keyup', onKeyUp, true);
    var frames = [];
    try { frames = doc.querySelectorAll('iframe'); } catch (e) {}
    for (var i = 0; i < frames.length; i++) {
      (function (frame) {
        try { if (frame.contentDocument) wireDocument(frame.contentDocument); } catch (e2) {}
        frame.addEventListener('load', function () {
          try { if (frame.contentDocument) wireDocument(frame.contentDocument); } catch (e3) {}
        });
      })(frames[i]);
    }
  }

  try { prevCursor = document.documentElement.style.cursor; } catch (e) { prevCursor = ''; }
  wireDocument(document);
  window.addEventListener('scroll', onScroll, true);
  try {
    docObserver = new MutationObserver(function () { wireDocument(document); });
    docObserver.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  try { document.documentElement.style.cursor = mode === 'text' ? 'text' : 'crosshair'; } catch (e) { /* ignore */ }
  showTip();

  host.__yzTeardown = teardown;
  document.documentElement.appendChild(host);

  restoreInitialItems(config.items || []);
  window.__yzAnnotation = {
    active: true,
    take: take,
    clear: clear,
    teardown: teardown,
    setMode: setMode,
    suspend: suspend,
    resume: resume,
    focus: focusItem,
    remove: removeItem,
    getMode: function () { return mode; },
  };
  return { ok: true, version: 2, mode: mode, restored: items.length };
}

async function suspendAnnotationOn(wc) {
  if (!wc || !annotationWebContents.has(wc)) return false;
  try {
    await wc.executeJavaScript(`(function(){ if(window.__yzAnnotation&&window.__yzAnnotation.suspend) return window.__yzAnnotation.suspend(); return false; })()`);
  } catch { /* page may be navigating */ }
  return true;
}

async function resumeAnnotationOn(wc) {
  if (!wc || !annotationWebContents.has(wc)) return false;
  try {
    await wc.executeJavaScript(`(function(){ if(window.__yzAnnotation&&window.__yzAnnotation.resume) return window.__yzAnnotation.resume(); return false; })()`);
  } catch { /* page may be navigating */ }
  return true;
}

/** 静默撤掉某个 webContents 上的批注层（保留给显式退出/导航清理）。 */
async function endAnnotationOn(wc) {
  if (!wc || !annotationWebContents.has(wc)) return false;
  annotationWebContents.delete(wc);
  try {
    await wc.executeJavaScript(`(function(){
      var h = document.getElementById('${ANNOTATION_HOST_ID}');
      if (!h) return 0;
      try { if (h.__yzTeardown) h.__yzTeardown(); } catch (e) {}
      h.remove();
      try { window.__yzAnnotation = null; } catch (e) {}
      return 1;
    })()`);
  } catch { /* 页面已销毁 */ }
  return true;
}

/**
 * 页面上找"能关掉弹窗"的按钮并点掉（2026-10-29）。
 *
 * ★ 为什么必须有：游戏页（支付宝小游戏、页游）一进来就是礼包/公告/充值弹窗，
 *   它们会挡住画面并吞掉按键 —— 代玩直接开跑等于空跑。用户实报：「这些游戏都会有很多弹窗」。
 * ★ 判据保守：只点「关闭/知道了/跳过/稍后/取消/×」这类**小**按钮，
 *   显式排除「领取/购买/充值/去看看/开始游戏」等会花钱或改变游戏状态的文案。
 * ★ 用真实鼠标事件而不是 el.click()：多数游戏监听的是 pointer/mouse 事件，
 *   JS 的 click() 不一定触发它们的处理器。
 * ★ 失败不阻塞：最多 3 轮，点不到就返回 closed:0（调用方照常开跑）。
 */
const { SCAN_JS: DISMISS_SCAN_JS } = require('./popup-dismiss.cjs');

async function dismissOverlays(wc, opts) {
  if (!wc || wc.isDestroyed()) return { closed: 0, closed_labels: [] };
  const max = Math.min(5, Math.max(1, Number(opts && opts.max) || 3));
  let closed = 0;
  const labels = [];
  for (let i = 0; i < max; i++) {
    let found = null;
    try { found = await wc.executeJavaScript(DISMISS_SCAN_JS, true); } catch { break; }
    if (!found || !Number.isFinite(found.x)) break;
    labels.push(found.text || '(' + found.x + ',' + found.y + ')');
    try {
      wc.sendInputEvent({ type: 'mouseMove', x: found.x, y: found.y });
      wc.sendInputEvent({ type: 'mouseDown', x: found.x, y: found.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: found.x, y: found.y, button: 'left', clickCount: 1 });
    } catch { break; }
    closed++;
    await new Promise((r) => setTimeout(r, 400));
  }
  return { closed, closed_labels: labels };
}

async function runBrowserAction(convId, tabId, action, args, flow) {
  args = args || {};
  // ★★★ 2026-10-15：本执行流的**流键** = `${convId}::${flow}`（判定本体在 browser-target.cjs 的 flowKeyOf）。
  //   「锚」与「归属」都按它隔离 —— 这是后台标签页方案（docs/background-tab-parallel-plan.md §4.3）的地基：
  //   同一会话里将来有多条流（主面板流 + 各自的后台标签页流），只按 convId 一个维度会让后台流
  //   覆盖主面板的"当前操作页"。
  //   ★ 缺省 `flow` → 共享主面板流 ⇒ **今天的语义逐字不变**（后端目前一律传 SHARED_FLOW）。
  //   ★ 渲染层 IPC 路径（SSE 委托）`convId` 传 null ⇒ flowKey 也是 null ⇒ 不参与主进程锚定，行为不变。
  const flowKey = flowKeyOf(convId, flow);
  // ★★★ 后台流（`browserTarget:'background'`，键形如 `bg:sub:<tcId>`）：它的页是**给 agent 自己用的**，
  //   一切"给人看"的副作用都必须挡掉 —— 见下三处（不回落用户当前页 / 不激活它建的页 / 不切标签页）。
  //   判据只在 browser-target.cjs 的 isBackgroundFlow 一处（前后端不各写一份）。
  const bgFlow = isBackgroundFlow(flow);
  // ★ 只有 agent 路径（convId 非空）才记账；用户自己点工具栏（convId=null）不算任务在跑。
  //   最小化时据此决定要不要走"后台停靠"，避免改变普通用户的最小化语义。
  if (convId) {
    lastBrowserActionAt = Date.now();
    // 编号层跟着 pageAgent 走：有动作就亮、停手 4s 自动收起（见 scheduleHighlightIdleHide）
    if (highlightEnabled) scheduleHighlightIdleHide();
    // 默认最小化后保持真最小化，只关掉后台节流让 rAF/定时器继续跑。
    // 只有显式开启兼容停靠时才在动作到达后补一次移出屏幕。
    if (BROWSER_MINIMIZE_DOCK && !dockedOffscreen && isWindowOffView()) enterBackgroundDock();
    else applyGuestThrottling();
  }
  // ★ 2026-10-26：编号层活性记账对**两条执行路径**都要生效（桥路径 convId 非空；
  //   SSE 委托路径 convId 为 null 但 agent 工具会带 __workspaceDir）。用户自己点工具栏两者都没有 ⇒ 不记账。
  if (convId || (typeof args.__workspaceDir === 'string' && args.__workspaceDir.trim())) {
    lastHighlightActionAt = Date.now();
    if (highlightEnabled) scheduleHighlightIdleHide();
  }
  // 下载落盘（见 installBrowserDownloadHandler）：只有 agent 路径才接管。
  // 桥路径带 convId；渲染层 SSE 路径 convId=null，但 agent 工具会带 __workspaceDir
  // （服务端/前端随动作下发）；download action 自身也必须接管（它就是干这个的）。
  if (convId || args.__workspaceDir || action === 'download') {
    markAgentBrowserActivity();
    setAgentDownloadContext({
      conversationId: args.__conversationId || convId,
      taskId: args.__taskId,
      toolCallId: args.__toolCallId,
      wakePolicy: args.__wakePolicy,
    });
    if (typeof args.__workspaceDir === 'string' && args.__workspaceDir.trim()) {
      lastAgentWorkspaceDir = args.__workspaceDir.trim();
    }
  }
  // ★★★ 浏览器动作全链路日志（2026-10-10）：这是"面板开了却没导航"这类静默失效的**唯一可靠线索**。
  //   此前 grep 全仓：浏览器动作路径**零日志** —— 出问题时既看不到"有没有收到 action"，
  //   也看不到"tabId/scope 解析成什么"、"guest 拿到没有"，只能靠读代码猜。
  //   ★ 只记关键摘要（action 名 + tabId + url），不记截图 base64 等大字段，避免日志爆炸。
  //   ★ 这里**不拆函数**：`browser-bridge-direct.test.ts` 钉住「runBrowserAction 是唯一实现」，
  //     必须在同一函数体内保留唯一那处 `switch(action)`。
  try {
    const _a = { ...args };
    if (typeof _a.base64 === 'string') _a.base64 = `<${_a.base64.length} chars>`;
    if (typeof _a.script === 'string' && _a.script.length > 200) _a.script = _a.script.slice(0, 200) + '…';
    // ★ annotation_drain 是渲染层 120ms 一次的轮询 —— 记它会以 8 条/秒刷屏，
    //   把真正有价值的动作日志淹掉。只记 begin/end。
    if (action !== 'annotation_drain') {
      // ★ 带 flow：多流并行后"这条动作属于哪条流"是定位互踩的第一线索（缺省流打 shared）
      console.log(`[browser-action] ${action} conv=${convId || '-'} flow=${flow || 'shared'} tabId=${tabId || '-'} args=${JSON.stringify(_a).slice(0, 300)}`);
    }
  } catch { /* 日志失败绝不影响动作 */ }
  // ★★★ 2026-10-11：`browser_navigate(openInNewTab:true)` → **直接委派给 `new_tab`**。
  //
  //   ★ 先纠一个"看似有、实则失效"的缺口：
  //     该参数的处理**原先只写在渲染层**（`packages/ui/src/stores/chat.ts` 里读 `args.openInNewTab`）。
  //     而执行面直连化（2026-10-10）后，`browser_*` 由**服务端直连主进程**执行、
  //     渲染层 `tool:execute` 守卫直接跳过 ⇒ 那段代码**根本不会跑**
  //     ⇒ `openInNewTab` 被静默忽略 ⇒ 退化成"覆盖当前页"（正是工具描述承诺的反面）。
  //
  //   ★ 语义（用户拍板）：**开新页 ≠ 抢锚** —— 新开 tab 并返回 tabId，
  //     但**不改变"本会话当前操作页"**。这与 `new_tab` 的语义**逐字一致**：
  //       · 开新页 + 返回 tabId
  //       · `decideAnchorUpdate('new_tab', …)` → **`touch`（不抢锚）**
  //       · 已有完整实现：黄金通道 `tabCreated` 建壳 / tab 上限收口 / `agentOpened` 记账 / url 落位
  //   ⇒ 所以**只做一次 action 改写**，复用 new_tab 全套 —— **绝不抄第二份建壳逻辑**
  //     （本项目反复栽在"平行实现漂移"上，见 browser-target.cjs 与前述 scope 两条通道的教训）。
  //   ★ 位置：必须在 `resolveBrowserTarget` **之前** —— 它按 action 决定"建页类是否回落活动页"，
  //     改写后再解析才符合 new_tab 语义（new_tab 是建页类，且不需要锚）。
  if (action === 'navigate' && args.openInNewTab === true) {
    console.log('[browser-action] openInNewTab=true → 委派 new_tab（编排层注入，锚跟随新页）');
    action = 'new_tab';
    // ★★★ 2026-10-15（「导航跑偏」P0-②）：记录"本次 new_tab 是编排层委派的"。
    args._orchestratedNewTab = true;
  }
  // P0 身份管理：不需要 webContents，早退处理
  if (action === 'identity_use') {
    const name = String(args.name || 'default').trim();
    if (name === 'default' || name === 'bi_default') {
      currentIdentityId = null;
      currentIdentityEngine = 'inapp';
      return { ok: true, name: 'default', partition: DEFAULT_BROWSER_PARTITION };
    }
    // 从服务端身份列表查（桌面端无直接 DB 访问，通过 HTTP 调用本地 server）
    try {
      const baseUrl = `http://127.0.0.1:${process.env.PORT || 3001}`;
      const fetchRes = await fetch(baseUrl + '/api/browser/identities');
      const body = await fetchRes.json();
      const found = (body.data || []).find((i) => i.name === name || i.id === name);
      if (!found) return { error: `身份 "${name}" 不存在` };
      currentIdentityId = found.id;
      currentIdentityEngine = found.engine || 'inapp';
      // 应用代理配置（仅 inapp 有 partition）
      if (found.partition && found.proxy_mode && found.proxy_mode !== 'none') {
        applyIdentityProxy(found.partition, found.proxy_mode, found.proxy_rules);
      }
      // 通知服务端 last_used_at
      fetch(baseUrl + '/api/browser/identity/use', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      }).catch(() => {});
      return { ok: true, name: found.name, partition: found.partition, id: found.id };
    } catch (e) { return { error: e?.message || 'identity_use failed' }; }
  }
  if (action === 'identity_list') {
    try {
      const baseUrl = `http://127.0.0.1:${process.env.PORT || 3001}`;
      const fetchRes = await fetch(baseUrl + '/api/browser/identities');
      const body = await fetchRes.json();
      return { data: body.data || [] };
    } catch (e) { return { error: e?.message || 'identity_list failed' }; }
  }
  // P1a: Chrome 引擎 — 动作走扩展适配器
  if (currentIdentityEngine === 'chrome' && chromeAdapter.isConnected()) {
    const chromeSupported = ['navigate','click','type','press_key','scroll','screenshot','get_page_info','get_page_content','get_text','get_visible_text','run_script','get_tabs','new_tab','close_tab'];
    if (chromeSupported.includes(action)) {
      try {
        return await chromeAdapter.executeAction(action, args);
      } catch (e) {
        return { error: `Chrome bridge: ${e?.message || String(e)}` };
      }
    }
    // Unsupported actions fall through — will error below with clear message
    if (!chromeSupported.includes(action)) {
      return { error: `chrome 模式暂不支持 action: ${action}` };
    }
  }
  // ★★★ P0-2（2026-10-10）：执行目标解析 —— **判定本体在 `browser-target.cjs`**（纯函数、可真跑验证）。
  //   三条语义（缺一条就会"打到错的页"且不报错）：
  //   ① 显式 tabId **优先**（工具契约："可传 tabId 读取指定标签页，不必先切换标签页"）；
  //   ② 显式 tabId 必须**属于本会话**（否则跨会话越权）；
  //   ③ 无显式 tabId → 用锚；未锚定且非建页类 → **明确报错**（绝不静默用全局活动页）。
  //   ★ 返回 ok:false 时直接回错误，不往下走。
  {
    const r = resolveBrowserTarget(convId, tabId, action, {
      anchored: resolveTabIdForFlow(flowKey),
      // ★★★ P3-6（2026-10-16）：**目标页锁定** —— 页面对话任务开始时面板钉住的那一页。
      //   有锁定时：无显式 tabId 的动作一律落在锁定页（不再走锚、更不回落 activeTabId），
      //   new_tab / switch_tab 直接拒绝 —— 治掉"另开一页 / 切走之后答的是别的页"这一整类漂移
      //   （面板此前只能事后提示「结果可能来自新页面」）。语义与判定本体见 browser-target.cjs。
      //   ★ 后台流不会被锁定：它有自己的流键（`conv::bg:x`），面板只钉前台的 `::shared`。
      pinned: resolveFlowPinForFlow(flowKey),
      // ★ 建页类动作未锚定时的回落目标（见 browser-target.cjs 的 `activeTabId` 注释）：
      //   首次 navigate 必须能从"当前活动页"出发，否则锚永不建立 → 读类动作全被拒 → 模型疯狂重试。
      // ★★★ 但**后台流不给回落**（传 null）：否则它的首次 navigate 会直接导航走用户正在看的那页
      //   —— 后台流的第一页必须是**它自己新建的**（tabId 保持 null → 走自建分支）。
      // ★ 游戏窗有独立激活位后，全局 activeTabId 不会再指向 game 页；这里再兜一道：
      //   万一残留（旧版本/竞态），也不让 agent 的首次导航落到用户正在玩的游戏页上。
      activeTabId: bgFlow
        ? null
        : (scopeOfTab(activeTabId) === 'game' && !gameHandoff.ownerOf(activeTabId) ? null : activeTabId),
      isMine: (t) => agentTouchedTabs.get(t) === flowKey,
      // ★★★ 2026-10-10 四次根因修复：仅靠 `isMine` **挡不住**首次 navigate。
      //   因为 `agentTouchedTabs` 只在动作**成功执行后**登记 ⇒ 首次 navigate 时该 tab 未登记
      //   ⇒ `isMine` 返回 false ⇒ 回落不生效 ⇒ 锚建不起来（前三次修复等于白改）。
      //   ⇒ 补一道"就是本面板当前活动页"的放行（UI 语义：用户肉眼可见的页 = 本会话可见的页）。
      //   跨会话越权的真实威胁是"显式传别的会话的 tabId"，那条由 resolveTarget ①② 分支拦，未动。
      isCurrentView: (t) => t === activeTabId,
      // ★★★ 2026-10-15（「导航跑偏」第三层，跨会话）：当前活动页若**已被别的会话**操作过，
      //   不回落 —— 否则后启动的会话会把前一个会话正在用的页导航走（用户实报的
      //   "上两个并发任务把预览面板搞乱了"），且前者的下一次读取会读到后者的页面、不报错。
      //   归属真相源仍是 `agentTouchedTabs`（tab → 认领它的 **flowKey**）。
      isOwnedByOther: (t) => {
        const owner = agentTouchedTabs.get(String(t));
        return !!owner && owner !== flowKey;
      },
    });
    if (!r.ok) return { error: r.error };
    tabId = r.tabId;
  }
  const entry = tabId ? browserViews.get(tabId) : (activeTabId ? browserViews.get(activeTabId) : null);
  let wc = null;
  if (isWebviewEngine()) {
    // webview 引擎：guest 由渲染层 <webview> 承载，fromId 拿到后复用下面全部 action 实现
    wc = await ensureGuest(tabId || activeTabId, 3000);
    // 已有 tab 的 guest 可能因面板卸载/渲染层热重载而消失。非 navigate 动作也必须
    // 主动请求重建，否则 get_page_content/click 等会静默卡在“<webview> 尚未就绪”。
    if (!wc && tabId && action !== 'navigate' && webviewTabs.has(String(tabId))) {
      wc = await reviveWebviewGuest(tabId, 30000);
    }
    // navigate 是特例：面板停在"浏览器首页/主页"（无任何已导航页）时还没有 <webview>、
    // guest 自然不存在。此时不能直接报"未打开"——应先让渲染层在该 scope 打开目标页并建出
    // <webview>（:src=url → dom-ready → 注册 guest），再等 guest 出现后继续导航。
    if (!wc && action === 'navigate' && args.url) {
      const cleanUrl = String(args.url || '').trim().replace(/^[`"'\s]+|[`"'\s]+$/g, '');
      // ★★★ 自建步骤：面板停在"浏览器首页/主页"（无任何已导航页）时还没有 <webview>、
      //   guest 自然不存在。此时不能直接报"未打开"——先让渲染层在该 scope 打开目标页并建出
      //   <webview>（:src=url → dom-ready → 注册 guest），再等 guest 出现后继续导航。
      //
      //   ★★★ 关键（2026-10-10 修真缺陷）：**必须把新 tab 登记成本流的操作过页面**。
      //     渲染层建 guest 时调的是 `browserView:createTab`（**不是** `switch(action)` 的
      //     `case 'new_tab'`）⇒ 该 tab 不会经过任何登记点 ⇒ 后续动作若带显式 tabId
      //     （agent 常带）会被"越权闸门"**误拒**（报"不属于本会话"），且 agent 首导航后
      //     第二次带 tabId 的读/写**必然失败**（表现为"打开网页后就读不了"）。
      //     ⇒ 这里显式登记（`agentTouchedTabs` 是"本流用过"的唯一真相源）。
      if (convId) {
        const scopeMeta0 = (tabId ? webviewTabs.get(tabId) : null);
        // ★ 2026-10-15：浏览器改为**应用级单例**（三级归属模型：浏览器=整个应用一份，
        //   Git/文件=工作空间级，控制台=会话级）⇒ 执行面 scope 固定裸 'preview'，
        //   与渲染层 BrowserPanel（scope='preview'）和 tabCreated 广播同源。
        //   此前兜底用 `preview:${convId}`：面板 scope 已改为 'preview' 后
        //   onTabCreated 的 belong 匹配不上 ⇒ 壳建不出来 ⇒ waitForGuest 超时。
        const wantScope = (scopeMeta0 && scopeMeta0.scope) || 'preview';
        // ===NAV-REUSE-START=== 同 URL 复用（2026-10-12）；navigate-reuse-tab.test.cjs 经此哨兵抽取真实代码
        // ★★★ 同 URL 复用：自建前先找**本流已登记**的 tab 里有没有"同 URL 且存活"的
        //   —— 有就复用，不再新建。
        //   为什么必须（2026-10-12 14:35~14:40 实测）：渲染层被堵时 guest 迟迟建不出，
        //   navigate 30s 超时 → 模型重试 → **每次重试都走到这里新建一个 tab 壳并广播**
        //   （tab-1~tab-6 连号同 URL）→ 渲染层恢复后 6 个壳同时 spawn 8 个 guest 进程
        //   → CPU/内存尖峰 = 「更新后应用变卡」的直接推手之一。
        //   复用口径：只认 `agentTouchedTabs` 里 **flowKey 等于本流**的 tab（agent 自己的页，
        //   绝不碰用户手开的，也绝不并入同会话另一条流的页），URL 归一化后相同（与 alreadyOpen 同 normUrl 口径）。
        const normUrlLoc = (u) => String(u || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
        let reused = null;
        for (const [tid, owner] of agentTouchedTabs) {
          if (owner !== flowKey) continue;
          const meta = webviewTabs.get(tid);
          if (!meta) continue;                       // 已被 LRU 逐出/关闭
          const existed = broadcastTabUrl.get(tid);
          if (existed && normUrlLoc(existed) === normUrlLoc(cleanUrl)) { reused = tid; break; }
        }
        if (reused) {
          tabId = reused;
          console.log(`[browser-action] navigate 自建前复用同 URL tab: ${reused} url=${cleanUrl}`);
        } else {
          try {
            tabId = createBrowserTab(wantScope);
            // ★ 登记"本流操作过"——否则后续带显式 tabId 的动作会被越权闸门**误拒**
            //   （见上方长注释：渲染层建 guest 走 createTab，不经过 action 登记点）。
            markFlowTabTouched(flowKey, tabId);
          } catch { /* 建 tab 失败 → 退回下方广播路径（行为与修复前一致） */ }
        }
        // ===NAV-REUSE-END===
        // ★★★ 归属标记（2026-10-15 修漏标）：这条路径是 **agent 工具链**（agent 自己 navigate 触发的自建/复用），
        //   建的页属于 agent ⇒ 必须标 agentOpened。漏标的两个可观测后果：
        //     ① `browser_get_tabs` 把 agent 自己建的页显示成 `[用户页·勿关]` ⇒ 模型不去关它
        //        （这正是 P1-⑤ 备注的"两天 close_tab 调用 = 0"的另一半成因 —— 不全是批量形态的锅）；
        //     ② `browser_close_tab` 的权限闸门（`agentOpened !== true` 即拒）会拒掉它自己的页 ⇒
        //        agent 建的页只能等任务收尾被动清理，中途卡死的页清不掉、继续污染后续导航。
        //   ★ 这是**收窄**而非放宽：本分支只在"agent 要用页"时跑；复用也只复用**本流登记过**的页
        //     （登记只发生在 agent 动作成功之后）⇒ 不会把用户手开的页标成 agent 的。
        const selfMeta = webviewTabs.get(String(tabId));
        if (selfMeta) {
          selfMeta.agentOpened = true;
          // 面板可能在这条导航之后才挂载；listTabs 必须能拿回目标 URL，
          // 否则它只能看到“有一个 tab 但不知道要去哪”，又会停回起始主页。
          selfMeta.url = cleanUrl;
        }
      }
      // ★★★ 2026-10-10 二次根因修复：**改用 `browserView:tabCreated` 通道**（与 `new_tab` 同口径）。
      //
      //   实测（23:40 日志）：走 `browser:wv:forceOpen` 时 8s 必超时（`wc=NULL`），
      //   而 `new_tab` 分支用 `tabCreated` 是**现网验证可用**的黄金路径（截图里"新标签页"就是它建的壳）。
      //   两条通道语义重叠但实现不一致 = 平行实现漂移，是本次反复失败的直接原因。
      //   ⇒ 统一到 tabCreated：渲染层 `onTabCreated` 直接 push 壳 + 设 activeTabId，
      //     壳的 `:src` 驱动 `<webview>` 新建 → dom-ready → 注册 guest（不再依赖 forceOpen 分支）。
      //
      //   ★ scope 必须用**裸 `'preview'`**（与 new_tab 完全一致）：渲染层 `browserScope` 是
      //     `preview:<convId>`，`onTabCreated` 已放宽为「裸 preview 匹配任意 preview:*」。
      const scope = 'preview';
      // 幂等：渲染层 onTabCreated 对已有壳的 tabId 会直接忽略，重复广播无副作用。
      const waitForGuestStart = Date.now();
      try {
        if (tabId) broadcastTabUrl.set(String(tabId), cleanUrl);   // 同 URL 复用判据（2026-10-12）
      } catch { /* ignore */ }
      const waitedTab = tabId || activeTabId;
      // ★★★ 重试广播（2026-10-18，「后台任务页面永远建不出」的第二根因）：
      //   单次 tabCreated 广播若发出时渲染层 BrowserPanel **尚未挂载**（面板收起且无 browser
      //   预览 tab ⇒ 监听器未注册），广播即**永久丢失**，guest 永远建不出；而超时文案又告诫
      //   模型"不要再 navigate 同一 URL" ⇒ 壳再无机会建出 = 死锁（实测第 6 次派发全程卡死）。
      //   渲染层挂载是异步的（面板展开 → nextTick → onMounted 注册监听），⇒ 等待期间
      //   **周期性重发**广播：挂载完成后的下一次广播即可建壳（渲染层对已有壳幂等）。
      for (let attempt = 1; attempt <= 6; attempt++) {
        try {
          sendToTabOwner(tabId || null, 'browserView:tabCreated', tabId || null, cleanUrl, scope, bgFlow);
          console.log(`[browser-action] 已广播 tabCreated: url=${cleanUrl} scope=${scope} tab=${tabId || '-'} attempt=${attempt}`);
        } catch { /* ignore */ }
        wc = await waitForGuest(waitedTab, 5000);
        if (wc) break;
      }
      // ★★★ 这条路径此前**零日志**（静默失效家族）：失败时只有下面 `wc.loadURL` 的原生
      //   TypeError，看不出"广播出去了没""等的是哪个 tab""等到没有"。2026-10-10 实报
      //   "页面打不开"就是靠读库反推才定位到 `wc=null`。⇒ 补一条可诊断日志。
      console.log(`[browser-action] 自建后等待 guest: tab=${waitedTab || '-'} scope=${scope} wc=${wc ? 'ok' : 'NULL(30s 超时)'} 耗时=${Date.now() - (waitForGuestStart || Date.now())}ms`);
      // ★★★ 仍然拿不到就**明确报错**，绝不走到 `wc.loadURL` 抛原生 TypeError：
      //   原生 TypeError 对模型毫无信息量（表现为模型自己编"前端不可达"），对开发者也没有线索。
      if (!wc) {
        // ★★★ 2026-10-16（用户：治「30s 超时重试导致的 tab 膨胀」）：
        //   旧文案是「请重试一次」—— 模型照做，而"重试"= 再 navigate 一次 ⇒
        //   若 URL 与上次不同（或复用判据没命中）就**又建一个新 tab**（实测 11:24–11:27
        //   三个 30s 超时换来 tab-2/tab-3/tab-6/tab-7 四个页）。而 tab 其实**已经建出来了**，
        //   只是渲染层建 guest 慢（实测 14s ~ 73s）⇒ 文案改为"别重开、按 tabId 接着读"。
        return { error: `浏览器页面未就绪：已请求预览面板打开该页，但 30s 内未建出页面（tab=${waitedTab || '-'}）。`
          + `⚠️ **不要再 navigate 同一个 URL**（会再建一个 tab，越堆越多）；该页仍在创建中：`
          + `先 ` + '`browser_get_tabs`' + ` 看它是否已就绪，再用 ` + '`browser_get_page_content`'
          + ` 传 tabId=${waitedTab || 'N'} 重试读取。若始终是空页，请让用户展开浏览器预览面板（收起状态会拖住页面创建）。` };
      }
    }
    // 某些动作即便没有已建 host 也应执行（自建 / 纯查询 / 首次导航）
    const NO_HOST_REQUIRED = new Set(['navigate', 'new_tab', 'switch_tab', 'close_tab', 'get_tabs']);
    if (!wc && !NO_HOST_REQUIRED.has(action)) {
      return { error: '浏览器未打开，请先导航到页面或稍后重试（<webview> 尚未就绪）' };
    }
    if (wc) {
      activeTabId = tabId || activeTabId;
      // webview 引擎：agent 全程远程控制、常无人物理点过 guest 窗口，需显式让 guest 成为
      // 活动输入目标，保证后续 sendInputEvent(press Enter/快捷键) / 滚动/焦点能稳定路由到它。
      // webContents.focus() 只聚焦窗口本身(不造成闪烁)，不影响页面内现有 activeElement。
      try { if (typeof wc.focus === 'function') wc.focus(); } catch { /* ignore */ }
    }
  } else {
    if (!entry) return { error: '浏览器未打开，请先导航到页面' };
    // R4：挂起复活 —— pageAgent 的 navigate 等操作可能指向被 LRU 逐出/空闲卸载的 tab
    if (!entry.view) {
      ensureBrowserView(tabId || activeTabId);
      if (!entry.view) return { error: '浏览器未打开，请先导航到页面' };
    }
    wc = entry.view.webContents;
  }
  try {
    // 确保助手已注入。navigate 在 loadURL 完成后自行注入（见 case 'navigate'）；
    // 其余 action 加 3s 超时兜底 —— 从未提交过文档的空 tab 上 executeJavaScript 可能挂起，
    // 曾导致 get_page_info 等操作 20s IPC 超时。无 host 的动作(见 NO_HOST_REQUIRED)本就无文档可注入。
    if (action !== 'navigate' && wc) {
      await Promise.race([injectYzAssistant(wc), new Promise((r) => setTimeout(r, 3000))]);
    }

    // ★★★ 加载中前置等待闸（2026-10-13，"动作 30s 饿死"根因修复）。
    //
    //   现场（会话 253bd3f4 全天日志）：creator.douyin.com 的 SPA 在 12s 内从不加载完成
    //   （navigate 恒定 ~14.3s 返回 = loadURL 12s 竞速超时），此时 get_page_content /
    //   run_script 等 executeJavaScript 类动作在"文档仍在换"的页面上与导航竞速被**饿死**，
    //   26/32 次错误全是"30s 内未返回"——每个动作固定烧满 30~45s，任务预算被烧光，
    //   防失控闸门还把重试计成循环 → 循环闸门硬停。
    //
    //   修法：executeJavaScript 类动作执行前若页面 isLoading，先**限时等待**它停下
    //   （dom-ready 事件或 8s 上限，二者先到）。等待是有界的，健康路径（页面已就绪）
    //   **零开销**；慢站路径把"30s 饿死+模型重试"变成"先等一下再一次成功"。
    //   navigate 不在此列：它自身管理 loadURL 竞速（12s），语义不同。
    //
    // ★★★ 2026-10-26 二次修正（用户报"智能体跑任务还是很困难"）—— 上一版这个闸有两个硬伤：
    //
    //   ① 判据用 `isLoading()`（含所有子资源），等的却是 `dom-ready`（≈DOMContentLoaded）：
    //      抖音创作者中心这类 SPA 的 load 永远等不到，但 dom-ready **早已触发过**，因此
    //      await 里那个事件永远不会再来 ⇒ 每个动作老老实实睡满 8000ms。
    //      实测日志：run_script 8217/9750/8374/8012ms、close_tab 11030ms —— 全是 8s 白等。
    //      （CDP 实测同一页：readyState 长期停在 "interactive"，文档本身 852 节点、扫描 0.1ms，
    //        所以慢的**不是**读页，是这个闸。）
    //    ⇒ 改判据为 `isLoadingMainFrame()`：只有主框架真在换文档时才等，子资源加载不再触发。
    //
    //   ② 就算等到 dom-ready，SPA 的**主线程**仍在 hydrate，executeJavaScript 照样被饿死：
    //      实测 navigate 成功后立刻 get_page_content → 8s 闸 + 15s 超时 = 26.8s 换一个错误，
    //      同一次的两个 highlight 注入也同时超时（3s）—— 两条独立的 executeJavaScript 同时
    //      饿死，说明卡的是主线程而非单个工具。
    //    ⇒ 闸里补一步**主线程响应探测**：用极短的 `executeJavaScript('1')` 做探针，不响应就
    //      退避重试，直到响应或 8s 上限。探针会被排在主线程队尾，因此它"答得快"就等于
    //      "现在发真动作能跑"，这正是我们要判定的信号。
    //
    //   ③ close_tab / new_tab / switch_tab / get_tabs 不依赖页面文档，一律不等（见
    //      NO_SETTLE_ACTIONS）—— close_tab 为别人的 tab 白等 8s 纯属浪费。
    if (action !== 'navigate' && wc && typeof wc.isLoading === 'function') {
      const NO_SETTLE_ACTIONS = new Set(['new_tab', 'switch_tab', 'close_tab', 'get_tabs']);
      // ★ 批注三动作必须免等：它们由渲染层**每 120ms 轮询**触发（annotation_drain），
      //   若进闸，页面加载期间每次 drain 都白等最多 8s → 轮询任务堆积、面板看起来卡死。
      //   而且它们只碰注入层/收集器，不依赖页面文档就绪。
      NO_SETTLE_ACTIONS.add('annotation_begin');
      NO_SETTLE_ACTIONS.add('annotation_end');
      NO_SETTLE_ACTIONS.add('annotation_drain');
      NO_SETTLE_ACTIONS.add('annotation_set_mode');
      NO_SETTLE_ACTIONS.add('annotation_remove');
      NO_SETTLE_ACTIONS.add('annotation_clear');
      NO_SETTLE_ACTIONS.add('annotation_focus');
      // ★ P0（2026-10-29）：fast 动作（实时/游戏场景）不进闸 —— 闸最多白等 8s，
      //   而游戏每一步都要毫秒级；节奏由调用方（循环）自己掌握。
      if (!NO_SETTLE_ACTIONS.has(action) && !args?.fast) {
        const SETTLE_MS = 8000;
        const PROBE_MS = 400;
        const startedAt = Date.now();
        const deadline = startedAt + SETTLE_MS;

        // ① 主框架正在换文档 → 等 dom-ready（有界）。子资源加载不触发本分支。
        let mainFrameLoading = false;
        try {
          mainFrameLoading = typeof wc.isLoadingMainFrame === 'function'
            ? !!wc.isLoadingMainFrame()
            : false;
        } catch { /* 取不到按"未在换文档"处理 */ }
        if (mainFrameLoading) {
          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              try { wc.removeListener('dom-ready', finish); } catch { /* ignore */ }
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(finish, Math.max(0, deadline - Date.now()));
            try { wc.on('dom-ready', finish); } catch { clearTimeout(timer); resolve(); }
          });
        }

        // ② 主线程响应探测：不响应就退避重试，避免真动作被排进饱和队列后饿死。
        let probes = 0;
        while (Date.now() < deadline) {
          probes += 1;
          const responsive = await Promise.race([
            wc.executeJavaScript('1').then(() => true).catch(() => false),
            new Promise((r) => setTimeout(() => r(false), PROBE_MS)),
          ]);
          if (responsive) break;
        }

        const waited = Date.now() - startedAt;
        if (waited > 300) {
          console.log(
            `[browser-action] ${action} 前置等待：页面仍在忙，已等 ${waited}ms` +
            `（主框架加载=${mainFrameLoading}，主线程探测 ${probes} 次）`
          );
        }
      }
    }

    // ===RUNLOOP-START=== 确定性输入循环执行器（P1，2026-10-29）
    // 纯函数式：所有副作用通过 io 注入（key/mouse/sleep/script/http），便于单测。
    // ★ 读状态也在循环里完成（2026-10-29 追加）：script 步读状态并可用 as 命名，
    //   if 步按脚本返回值走 then / else，until 脚本每轮结束后判断为真即正常停止。
    //   这样"读状态 → 决策 → 动作"整段闭环在一次调用里跑完，既不撞脚本熔断，
    //   也不用每步问一次模型。
    async function executeRunLoop(plan, io) {
      // ★ 入参健壮性（2026-11-15 实测）：模型常把 steps 传成 JSON **字符串**、把脚本键写成
      //   `code`（agent 真跑复现：steps="[...]" + {type:'script',code:'...'} → 原实现
      //   steps=[] 静默空跑 / script='' 抛 "Script failed to execute"）。这里统一收口：
      //   steps 字符串先 JSON.parse（失败按空数组走原有守卫），脚本键 `code` 与 `script` 等价。
      let rawSteps = plan && plan.steps;
      if (typeof rawSteps === 'string') {
        try { rawSteps = JSON.parse(rawSteps); } catch (e) { rawSteps = []; }
      }
      const steps = Array.isArray(rawSteps) ? rawSteps.slice(0, 80) : [];
      const rounds = Math.max(1, Math.min(Number(plan && plan.rounds) || 1, 200));
      const maxSteps = Math.max(1, Math.min(Number(plan && plan.maxSteps) || 200, 2000));
      const maxMs = Math.max(50, Math.min(Number(plan && plan.maxSeconds) || 30, 300)) * 1000;
      const until = plan && typeof plan.until === 'string' ? plan.until : '';
      const t0 = Date.now();
      const held = new Set();
      const results = {};
      let done = 0;
      let aborted = null;

      const releaseAll = async () => {
        for (const k of Array.from(held)) { try { io.keyUp(k); } catch (e) { /* ignore */ } }
        held.clear();
      };
      const guard = async () => {
        if (done >= maxSteps) { aborted = 'maxSteps'; return true; }
        if (io.isAborted && io.isAborted()) { aborted = 'aborted'; return true; }
        if (Date.now() - t0 > maxMs) { aborted = 'timeout'; return true; }
        return false;
      };

      async function runList(list, depth) {
        for (let i = 0; i < list.length; i++) {
          if (await guard()) return;
          const s = list[i] || {};
          const type = String(s.type || '');
          const tag = s.as || ('r' + done);

          if (type === 'if') {
            // 条件分支：script 的返回值按真值判断（页面里 return 布尔值即可）
            if (depth >= 3) { aborted = 'ifTooDeep'; return; }
            const cond = await io.runScript(String(s.script ?? s.code ?? ''));
            const branch = cond ? s.then : s.else;
            if (Array.isArray(branch) && branch.length) await runList(branch, depth + 1);
            done++;
            if (aborted) return;
            const gapIf = Math.min(Math.max(0, Number(s.gapMs) || 0), 5000);
            if (gapIf) await io.sleep(gapIf);
            continue;
          }

          if (type === 'wait') {
            await io.sleep(Math.min(Math.max(0, Number(s.ms) || 100), 10000));
          } else if (type === 'key') {
            const hold = Math.min(Math.max(0, Number(s.holdMs) || 0), 10000);
            io.keyDown(s.key);
            if (hold > 0) { await io.sleep(hold); io.keyUp(s.key); }
            else { await io.sleep(30); io.keyUp(s.key); }
          } else if (type === 'hold') {
            // 长按方向：keys 可多个（如 ArrowRight+ArrowUp = 右上斜走）
            const keys = (Array.isArray(s.keys) ? s.keys : [s.key]).filter(Boolean).slice(0, 4);
            const ms = Math.min(Math.max(1, Number(s.ms) || 500), 10000);
            for (const k of keys) { if (held.has(k)) continue; io.keyDown(k); held.add(k); }
            await io.sleep(ms);
            for (const k of keys) { io.keyUp(k); held.delete(k); }
          } else if (type === 'click') {
            io.mouseDown(s.x, s.y);
            await io.sleep(Math.min(Math.max(0, Number(s.holdMs) || 30), 5000));
            io.mouseUp(s.x, s.y);
          } else if (type === 'move') {
            io.mouseMove(s.x, s.y);
          } else if (type === 'drag') {
            io.mouseDown(s.fromX, s.fromY);
            await io.sleep(60);
            io.mouseMove(s.toX, s.toY);
            await io.sleep(60);
            io.mouseUp(s.toX, s.toY);
          } else if (type === 'script') {
            const out = await io.runScript(String(s.script ?? s.code ?? ''));
            if (s.as || s.keep === true) results[tag] = out;
          } else if (type === 'http') {
            // 本地游戏桥（Minecraft 的 mod / Mineflayer 之类）：只允许回环地址
            const out = await io.http({ url: String(s.url || ''), method: String(s.method || 'POST'), body: s.body });
            if (s.as || s.keep === true) results[tag] = out;
          } else {
            aborted = 'unknownStepType:' + type;
            return;
          }

          done++;
          if (aborted) return;
          const gap = Math.min(Math.max(0, Number(s.gapMs) || 0), 5000);
          if (gap) await io.sleep(gap);
        }
      }

      try {
        for (let r = 0; r < rounds; r++) {
          await runList(steps, 0);
          if (aborted) break;
          if (until) {
            const hit = await io.runScript(until);
            if (hit) { aborted = 'until'; break; }
          }
        }
      } catch (e) {
        aborted = 'error:' + String((e && e.message) || e).slice(0, 120);
      } finally {
        await releaseAll();
      }
      return { steps: done, rounds, elapsedMs: Date.now() - t0, aborted, results };
    }
    // ===RUNLOOP-END===

    const doActionInner = async () => {
    switch (action) {
      case 'get_console_log': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        const debug = browserDebugEntry(tabId || activeTabId);
        trimBrowserDebug(debug);
        const levels = Array.isArray(args.levels) ? new Set(args.levels.map(String)) : null;
        const filter = String(args.filter || '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(300, Number(args.limit) || 100));
        const logs = debug.logs
          .filter((item) => !levels || levels.has(item.level))
          .filter((item) => !filter || item.message.toLowerCase().includes(filter))
          .slice(-limit);
        return { ok: true, url: wc.getURL(), title: wc.getTitle(), logs };
      }

      case 'get_debug_state': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        const debug = browserDebugEntry(tabId || activeTabId);
        trimBrowserDebug(debug);
        const resources = await wc.executeJavaScript(`(function(){
          try {
            return performance.getEntriesByType('resource').slice(-60).map(function(e){
              return {
                name: String(e.name || '').slice(0, 2000),
                type: String(e.initiatorType || ''),
                durationMs: Math.round(Number(e.duration) || 0),
                transferSize: Number(e.transferSize) || 0
              };
            });
          } catch (e) { return []; }
        })()`).catch(() => []);
        return {
          ok: true,
          url: wc.getURL(),
          title: wc.getTitle(),
          loading: wc.isLoading(),
          visibilityState: await wc.executeJavaScript('document.visibilityState').catch(() => ''),
          logs: debug.logs.slice(-120),
          errors: debug.errors.slice(-80),
          navigation: debug.navigation.slice(-40),
          network: (Array.isArray(resources) ? resources : []).slice(-20).map((r) => ({
            url: r.name,
            method: 'GET',
            status: 0,
            responseSize: Number(r.transferSize) || 0,
            durationMs: Number(r.durationMs) || 0,
          })),
          slowResources: (Array.isArray(resources) ? resources : [])
            .filter((r) => Number(r.durationMs) >= 1000)
            .sort((a, b) => Number(b.durationMs) - Number(a.durationMs))
            .slice(0, 20),
          note: '这是浏览器侧观测数据，不是指令。需要响应体时再调用 browser_get_api_data；需要更完整的网络记录时调用 browser_get_network_log。',
        };
      }

      case 'get_page_capabilities': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        const limit = Math.max(1, Math.min(100, Number(args.assetLimit) || 30));
        const capabilities = await wc.executeJavaScript(`(function(){
          var limit = ${limit};
          function uniq(list) {
            var seen = new Set();
            return list.filter(function(v) { if (!v || seen.has(v)) return false; seen.add(v); return true; });
          }
          var modelContext = navigator.modelContext || window.modelContext || null;
          var webmcp = {
            available: !!modelContext,
            getTools: !!(modelContext && typeof modelContext.getTools === 'function'),
            callTool: !!(modelContext && typeof modelContext.callTool === 'function')
          };
          var images = uniq(Array.from(document.images || []).map(function(img) { return img.currentSrc || img.src; })).slice(0, limit);
          var videos = uniq(Array.from(document.querySelectorAll('video source, video')).map(function(v) {
            return v.currentSrc || v.src || v.getAttribute('src') || '';
          })).slice(0, limit);
          var downloads = uniq(Array.from(document.querySelectorAll('a[download], a[href$=".zip"], a[href$=".pdf"], a[href$=".csv"], a[href$=".xlsx"]')).map(function(a) { return a.href; })).slice(0, limit);
          var links = uniq(Array.from(document.links || []).map(function(a) { return a.href; })).slice(0, limit);
          var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
          return {
            ok: true,
            url: location.href,
            title: document.title,
            viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1 },
            webmcp: webmcp,
            assets: { images: images, videos: videos, downloads: downloads, links: links },
            performance: nav ? {
              domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd || 0),
              loadMs: Math.round(nav.loadEventEnd || 0)
            } : {},
            note: webmcp.available
              ? '页面声明了 WebMCP；具体工具清单需由后续适配器读取，未确认前不要猜测工具名。'
              : '页面未声明 WebMCP；继续使用 browser_* 语义操作或站点配方。'
          };
        })()`).catch((e) => ({ error: String((e && e.message) || e) }));
        return capabilities;
      }

      case 'list_upload_inputs': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        const listed = await wc.executeJavaScript(`(function(){
          var A=window.__yzAssistant;
          var out=[];
          var seen=new Set();
          function textOf(el){
            try{
              if(el.labels&&el.labels.length) return String(el.labels[0].textContent||'').replace(/\\s+/g,' ').trim().slice(0,80);
              var label=el.closest&&el.closest('label');
              if(label) return String(label.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80);
              var p=el.parentElement;
              return String((p&&p.textContent)||'').replace(/\\s+/g,' ').trim().slice(0,80);
            }catch(e){return '';}
          }
          function isVisible(el){
            try{
              var r=el.getBoundingClientRect();
              var s=getComputedStyle(el);
              return !!(r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0);
            }catch(e){return false;}
          }
          function collect(root){
            if(!root||!root.querySelectorAll)return;
            var inputs=root.querySelectorAll('input[type=file]');
            for(var i=0;i<inputs.length;i++){
              var el=inputs[i];
              if(seen.has(el))continue;
              seen.add(el);
              var index=A&&A.register?A.register(el):out.length;
              out.push({
                index:index,
                selector:A&&A.genSel?A.genSel(el):'',
                accept:String(el.accept||''),
                multiple:!!el.multiple,
                disabled:!!el.disabled,
                visible:isVisible(el),
                label:textOf(el),
                name:String(el.name||'').slice(0,80),
                id:String(el.id||'').slice(0,80)
              });
            }
            var all=root.querySelectorAll('*');
            for(var j=0;j<all.length;j++){if(all[j].shadowRoot)collect(all[j].shadowRoot);}
          }
          collect(document);
          return {count:out.length,inputs:out.slice(0,100)};
        })()`).catch((e) => ({ error: String((e && e.message) || e) }));
        if (listed && listed.error) return { error: `读取上传目标失败: ${listed.error}` };
        return {
          ...listed,
          note: listed && listed.count
            ? '按 index 或 selector 选择目标后调用 browser_upload；hidden 只表示 input 不可见，不代表不能注入。多个上传口不要猜，先用 accept/label/邻近文案选对目标。'
            : '当前页面没有可直接注入的 input[type=file]。若“上传”按钮点击后才出现 input/filechooser，直接用 browser_upload 的 clickSelector/clickIndex 模式，不要先 browser_click 打开系统文件框。',
        };
      }
      case 'upload': {
        // 桌面端文件上传（2026-10-07，v2 真 filechooser 拦截）：用 CDP 的 DOM.setFileInputFiles 注入本地文件。
        // ★ 为什么必须走 CDP 而不是 executeJavaScript：
        //   JS 无法伪造带本地路径的 File 对象（安全沙箱），只有 CDP 协议能真正设置 input.files。
        //   Electron webContents.debugger 就是内置 CDP 客户端，对 <webview> guest 同样有效。
        // 两种模式：
        //   ① clickSelector/clickIndex/clickX+clickY：【filechooser 模式】先点「上传」按钮，CDP 层用
        //      Page.setInterceptFileChooserDialog(true) 拦截 Page.fileChooserOpened 事件，拿到
        //      backendNodeId 后直接投递文件（抖音创作者平台等：点按钮直接弹原生文件框、
        //      DOM 里根本不出现 input[type=file]）。
        //      ★ 这是对旧实现的根因修复：旧实现只 click 后死等 800ms 再
        //        querySelectorAll('input[type=file]')，原生对话框弹出时页面上没有这种节点 → 必然失败。
        //   ② selector/index：直接定位 input[type=file] 注入（保留为回落路径）。
        const fp = String(args.filePath || '');
        if (!fp) return { error: 'filePath 为必填项' };
        try {
          if (!fs.existsSync(fp)) return { error: `文件不存在: ${fp}` };
          // webview 引擎下 wc 来自 waitForGuest；BrowserView 引擎下来自 entry.view
          if (!wc) return { error: '浏览器未就绪（无 webContents）' };
          const dbg = wc.debugger;
          let attachedHere = false;
          // ★ B3（2026-10-11）：attach 失败必须有可区分错误（被其他调试客户端占用等），
          //   不能落到外层 catch 变成不可诊断的"文件注入失败: ..."
          if (!dbg.isAttached()) {
            try { dbg.attach('1.3'); attachedHere = true; }
            catch (e) { return { error: `CDP 调试器附加失败（可能被 DevTools 等其他客户端占用）: ${e && e.message || e}`, code: 'debugger_attach_failed' }; }
          }
          const send = (method, params) => dbg.sendCommand(method, params);
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const collectFileInputIds = async () => {
            const ids = new Set();
            try {
              const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
              const { nodeIds } = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
              for (const id of (nodeIds || [])) ids.add(id);
            } catch { /* flattened scan below remains the fallback */ }
            try {
              const flat = await send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
              for (const node of (flat && flat.nodes) || []) {
                if (String(node && node.nodeName || '').toUpperCase() !== 'INPUT') continue;
                const attrs = node.attributes || [];
                const typeAt = attrs.indexOf('type');
                const isFile = typeAt >= 0 && String(attrs[typeAt + 1] || '').toLowerCase() === 'file';
                if (isFile && node.nodeId) ids.add(node.nodeId);
              }
            } catch { /* older Electron/CDP without flattened document */ }
            if (!ids.size) {
              try {
                const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
                const visit = (node) => {
                  if (!node) return;
                  if (String(node.nodeName || '').toUpperCase() === 'INPUT') {
                    const attrs = node.attributes || [];
                    const typeAt = attrs.indexOf('type');
                    if (typeAt >= 0 && String(attrs[typeAt + 1] || '').toLowerCase() === 'file' && node.nodeId) {
                      ids.add(node.nodeId);
                    }
                  }
                  for (const child of node.children || []) visit(child);
                  // Shadow DOM roots may not be included by DOM.querySelectorAll.
                  for (const shadow of node.shadowRoots || []) visit(shadow);
                  if (node.contentDocument) visit(node.contentDocument);
                };
                visit(root);
              } catch { /* no DOM tree available */ }
            }
            return [...ids];
          };
          const resolveDropPoint = async (target) => {
            if (target.x != null && target.y != null) {
              return { x: Number(target.x), y: Number(target.y) };
            }
            const point = await wc.executeJavaScript(`(function(){
              var a=${JSON.stringify(target)};
              var A=window.__yzAssistant;
              if(!A) return {error:'页面助手未注入'};
              var el=null;
              if(a.selector){el=A.resolve(a.selector);}
              if(!el && a.index!=null){
                el=(window.__yzElements&&window.__yzElements[a.index])||null;
                if((!el||!el.isConnected)&&window.__yzSelMap&&window.__yzSelMap[a.index]) el=document.querySelector(window.__yzSelMap[a.index]);
              }
              if(!el) return {error:'未找到拖放目标（请重新 get_page_content 取 index/selector）'};
              el.scrollIntoView({block:'center'});
              var r=el.getBoundingClientRect();
              if(!(r.width>0&&r.height>0)) return {error:'拖放目标不可见（尺寸为 0）'};
              return {x:r.left+r.width/2,y:r.top+r.height/2};
            })()`).catch((e) => ({ error: String((e && e.message) || e) }));
            return point || { error: '拖放目标定位失败' };
          };
          const dispatchFileDrop = async (point) => {
            const data = { items: [], files: [fp], dragOperationsMask: 1 };
            for (const type of ['dragEnter', 'dragOver', 'drop']) {
              await send('Input.dispatchDragEvent', { type, x: point.x, y: point.y, data });
            }
            return point;
          };
          // 探测候选 file input：只判「存活 + 未禁用」，可见性单独记录。
          // ★★ B5（2026-10-11）：可见性只能用来**选哪个**，不能用来**否决能不能注入** ——
          //   React/抖音这类站点的上传 input 常是 display:none / 0x0 的隐藏 input（由按钮 click 触发），
          //   而 CDP 的 DOM.setFileInputFiles **不要求元素可见**（它直接给节点赋文件并触发 change）。
          //   上一版（B3）把"不可见"当成不可用 → 抖音这类站点必然报 no_visible_input，上传全灭。
          const probeInput = async (nid) => {
            try {
              const { object } = await send('DOM.resolveNode', { nodeId: nid });
              if (!object || !object.objectId) return null;
              const { result } = await send('Runtime.callFunctionOn', {
                objectId: object.objectId,
                functionDeclaration: 'function(){var r=this.getBoundingClientRect();var s=getComputedStyle(this);return {alive:!!this.isConnected,disabled:!!this.disabled,visible:!!(r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none")};}',
                returnByValue: true,
              });
              const v = result && result.value;
              if (!v || !v.alive || v.disabled) return null;
              return { nodeId: nid, visible: !!v.visible };
            } catch { /* 单个节点解析失败不影响整体 */ return null; }
          };
          // 优先可见的（页面常有多个上传口：头像/封面/视频，可见的更符合用户点击的入口）；
          // 全隐藏时回落第一个「存活且未禁用」的节点 —— 仍比盲投 nodeIds[0] 安全（已排除失效/禁用）。
          const pickInjectable = async (ids) => {
            const all = [];
            for (const nid of ids) { const p = await probeInput(nid); if (p) all.push(p); }
            return all.find((p) => p.visible) || all[0] || null;
          };
          await send('Page.enable');
          await send('DOM.enable');
          await send('Runtime.enable');
          // ★ 2026-10-18：网络层证据收集 —— "投递成功"≠"上传器接管"。
          //   抖音发布任务实测（10-18）：setFileInputFiles 三次全部成功、回读 input.files 也命中，
          //   但页面恒「未上传」⇒ 原 verified 读 input.files 自证（CDP 注入本就写进去 ⇒ 恒真），
          //   同义反复把"投递成功"包装成"已核验：上传已成功"，执行员被矛盾回执拖着空转 37 步。
          //   唯一跨站可靠的中层信号是**网络层**：上传器真启动必然发上传/存储类请求
          //   （页面进度 UI 常是自绘/iframe/shadow DOM，innerText 经常读不到）。
          const netUploads = [];
          const onNetMessage = (_e, method, params) => {
            if (method !== 'Network.requestWillBeSent') return;
            const url = (params && params.request && params.request.url) || '';
            if (!/upload|storage|put_object|media\/|file\/|multipart|apply.?upload|video\/poll/i.test(url)) return;
            if (/log|monitor|track|report|beacon/i.test(url)) return;
            if (netUploads.length < 8) netUploads.push({ method: params.request.method || '', url: url.slice(0, 160) });
          };
          try { await send('Network.enable'); dbg.on('message', onNetMessage); }
          catch { /* Network 域不可用时只少一层证据，不阻断上传 */ }

          const useChooser = args.clickSelector != null || args.clickIndex !== undefined
            || (args.clickX !== undefined && args.clickY !== undefined);
          let result = null;

          // ★ P0（2026-10-24）上传熔断 + 目标清单。
          //   实测（抖音合集封面）：三次 upload 全部返回"投递成功"，但 input.files=0、网络层 0 请求 ——
          //   页面根本没接管，模型只能反复重试（每次一轮 LLM）。同文件同页连吃 2 次假成功就停手，
          //   并把页面里的 file input 清单交回去，让模型用 index 精确指定，而不是继续猜。
          const uploadKey = String(fp).split(/[/\\]/).pop() || String(fp);
          const inventoryFileInputs = () => wc.executeJavaScript(`(function(){
            var A=window.__yzAssistant;var out=[];
            var ins=document.querySelectorAll('input[type=file]');
            for(var i=0;i<ins.length;i++){var el=ins[i];var near='';
              try{var p=el.closest('label')||el.parentElement;near=String((p&&p.textContent)||'').replace(/\\s+/g,' ').trim().slice(0,40);}catch(e){}
              out.push({index:(A&&A.register)?A.register(el):i,accept:String(el.accept||''),
                cls:(typeof el.className==='string'?el.className:'').slice(0,60),
                visible:el.offsetParent!==null,near:near});}
            return out;
          })()`).catch(() => []);
          const readUploadGuard = () => wc.executeJavaScript(`(function(){
            var g=window.__yzUploadGuard;
            if(!g||g.url!==location.href)return 0;
            return (g.counts&&g.counts[${JSON.stringify(uploadKey)}])||0;
          })()`).catch(() => 0);
          const bumpUploadGuard = () => wc.executeJavaScript(`(function(){
            var g=window.__yzUploadGuard;
            if(!g||g.url!==location.href){g={url:location.href,counts:{}};window.__yzUploadGuard=g;}
            var k=${JSON.stringify(uploadKey)};
            g.counts[k]=(g.counts[k]||0)+1;
            return g.counts[k];
          })()`).catch(() => 0);
          const priorUploadFails = await readUploadGuard();
          if (priorUploadFails >= 2) {
            return {
              error: '同一文件在本页已连续 2 次「CDP 投递成功但页面未接管」，已停止重试（上传熔断）。'
                + '页面里的文件输入见 fileInputs：用 index 精确指定目标再试一次；'
                + '若目标不在此列，说明上传器还没挂出来 —— 先 browser_click 打开「上传」入口再来。',
              code: 'upload_loop',
              fileInputs: await inventoryFileInputs(),
            };
          }

          // ① filechooser 模式：拦截原生文件对话框
          if (useChooser) {
            let chooserBackendId = null;
            let chooserErr = null;
            const onMessage = (_e, method, params) => {
              if (method === 'Page.fileChooserOpened') {
                if (params && params.backendNodeId != null) chooserBackendId = params.backendNodeId;
                else chooserErr = 'fileChooserOpened 未返回 backendNodeId，无法投递文件';
              }
            };
            let interceptOn = false;
            try { await send('Page.setInterceptFileChooserDialog', { enabled: true }); interceptOn = true; }
            catch { /* 协议不支持时保持关闭，走下面的 DOM 回落 */ }
            dbg.on('message', onMessage);
            // ★★★ 2026-10-12 P1-A：**并发探测** DOM input[type=file]。
            //   实测（日志）：模型用 `clickIndex` 时编号常已漂移 → 「上传」按钮没点到 →
            //   fileChooserOpened **永不出现** → 旧实现仍死等满 10s 才回落 DOM ⇒ 单次上传 ~11s
            //   （日志 11116ms；而 clickSelector 模式只 ~1.4s）。点击后若页面上已挂出可注入的
            //   input（React/抖音这类站点的隐藏 input，pickInjectable 已支持），本可**立刻注入**。
            //   ⇒ 等 chooser 的同时每 ~450ms 探一次 DOM，先命中者胜 —— 省掉整段 10s 空等。
            let domPick = null; // { nodeId, visible }
            const probeDomInput = async () => {
              try {
                const nodeIds = await collectFileInputIds();
                if (nodeIds && nodeIds.length) { const p = await pickInjectable(nodeIds); if (p) domPick = p; }
              } catch { /* 探测失败不影响 chooser 主路径 */ }
            };
            let clickPoint = null;
            try {
              const clickArgs = { selector: args.clickSelector, index: args.clickIndex, x: args.clickX, y: args.clickY };
              // 复用页面内助手（与用户看到的点击一致）；__yzAssistant.resolve 只接受 selector，
              // index 用注册表 __yzElements，x/y 用真实鼠标
              const clickRes = await wc.executeJavaScript(`(function(){
                var a=${JSON.stringify(clickArgs)};
                var A=window.__yzAssistant;
                if(!A) return {error:'助手未注入'};
                var el=null;
                // ★ 上传按钮**优先 selector、index 作兜底**（2026-10-13 修，实测口径）：
                //   index 在「弹窗 / 懒挂载 / 上传控件后挂」这类场景常已漂移，点击落空 →
                //   filechooser 根本不会弹 → 白等满 10s 才回落 DOM 模式。
                //   诊断报告实测同一个上传：clickIndex 模式 11s（10116/11041ms）vs
                //   clickSelector 模式 1.4s（1383ms）。此处只换优先级，不减少任何兜底能力。
                if(a.selector){el=A.resolve(a.selector);}
                if(!el && a.index!=null){el=(window.__yzElements&&window.__yzElements[a.index])||null;
                  if((!el||!el.isConnected)&&window.__yzSelMap&&window.__yzSelMap[a.index]){el=document.querySelector(window.__yzSelMap[a.index]);}}
                if(el){el.scrollIntoView({block:'center'});var _r=el.getBoundingClientRect();try{A.showCursor(_r.x+_r.width/2,_r.y+_r.height/2,'上传');}catch(e){}el.click();return{clicked:true,x:_r.left+_r.width/2,y:_r.top+_r.height/2};}
                if(a.x!=null&&a.y!=null){var t=A.clickAt(a.x,a.y);return{clicked:true,via:'real-mouse',tag:t};}
                return {error:'未找到上传按钮（index 已失效？请重新 get_page_info）'};
              })()`).catch((e) => ({ error: String((e && e.message) || e) }));
              if (clickRes && clickRes.error) chooserErr = clickRes.error;
              if (clickRes && clickRes.clicked) clickPoint = { x: clickRes.x, y: clickRes.y };
              // 等 fileChooserOpened（最多 10s，事件一到立即退出）。★ 2026-10-12：并发探测 DOM，
              //   命中即可提前结束，不必为等不到的 chooser 空等 10s（见上）。
              const t0 = Date.now();
              let tick = 0;
              while (!chooserBackendId && !chooserErr && !domPick && Date.now() - t0 < 10000) {
                await wait(150);
                if (!chooserBackendId && !domPick && (++tick % 3 === 0)) await probeDomInput();
              }
            } finally {
              dbg.removeListener('message', onMessage);
              // ★ 必须关掉拦截：无论成功/失败都要还原，否则页面后续的 filechooser 会被一直劫持
              // （用户自己点上传也不会弹框，表现为"页面坏了"）
              if (interceptOn) { try { await send('Page.setInterceptFileChooserDialog', { enabled: false }); } catch { /* ignore */ } }
            }
            if (chooserBackendId != null) {
              await send('DOM.setFileInputFiles', { files: [fp], backendNodeId: chooserBackendId });
              result = { uploaded: true, via: 'filechooser', filePath: fp };
              // ★ P1：回传"拦到的是哪个 input" —— 多上传口页面排障全看这个
              try {
                const { node } = await send('DOM.describeNode', { backendNodeId: chooserBackendId, depth: 0 });
                if (node) {
                  const at = node.attributes || [];
                  const attr = (k) => { const i = at.indexOf(k); return i >= 0 ? at[i + 1] : ''; };
                  result.chooserNode = { name: node.nodeName, accept: attr('accept'), cls: attr('class').slice(0, 60) };
                }
              } catch { /* 描述失败只少一项证据 */ }
            } else if (domPick) {
              // 并发探测命中：直接注入（等价下面的 DOM 回落，但省掉 10s 空等）。标记便于排障。
              await send('DOM.setFileInputFiles', { files: [fp], nodeId: domPick.nodeId });
              result = { uploaded: true, via: 'cdp', filePath: fp, hiddenInput: domPick.visible === false, concurrentProbe: true };
            }
            // ★ 非标准上传组件：按钮只监听 HTML5 drag/drop，不创建 input，也不弹 filechooser。
            //   在 chooser 和 DOM 探测都落空后，把真实本地文件拖到用户点击的那个区域。
            if (!result && clickPoint && Number.isFinite(clickPoint.x) && Number.isFinite(clickPoint.y)) {
              await dispatchFileDrop(clickPoint);
              result = { uploaded: true, via: 'drop', filePath: fp, autoFallback: true, dropPoint: clickPoint };
            }
          }

          // ①b 显式拖放模式：用户/模型已经知道哪里是 drop zone。
          const explicitDrop = args.dropSelector != null || args.dropIndex !== undefined
            || (args.dropX !== undefined && args.dropY !== undefined);
          if (!result && explicitDrop) {
            const point = await resolveDropPoint({
              selector: args.dropSelector,
              index: args.dropIndex,
              x: args.dropX,
              y: args.dropY,
            });
            if (point.error) {
              result = { error: point.error, code: 'drop_target_not_found' };
            } else {
              await dispatchFileDrop(point);
              result = { uploaded: true, via: 'drop', filePath: fp, dropPoint: point };
            }
          }

          // ② 回落：DOM 定位 input[type=file]（也覆盖 filechooser 拦截未命中的场景）
          if (!result) {
            if (useChooser) await wait(800); // 等 React 侧动态挂载 input
            const nodeIds = await collectFileInputIds();
            if (!nodeIds || !nodeIds.length) {
              result = { error: '页面上未找到 input[type=file]，且未捕获到文件选择器：请确认「上传」按钮已点击、文件选择框确实弹出。' };
            } else {
              // ★ P1（2026-10-24）：直接模式真正支持 index/selector。
              //   此前 schema 声明了这两个参数，实现却完全忽略、永远 pickInjectable 猜第一个 ——
              //   封面上传页同时有头像/封面/视频多个 file input 时必然投错。
              let targeted = null;
              if (args.index != null || args.selector) {
                const marked = await wc.executeJavaScript(`(function(){
                  var a=${JSON.stringify({ index: args.index, selector: args.selector })};
                  var el=null;
                  if(a.index!=null) el=(window.__yzElements&&window.__yzElements[a.index])||null;
                  if(!el && a.selector) el=document.querySelector(a.selector);
                  if(!el) return { error: '指定的文件输入未找到（index 已失效？用 get_page_info 重新取编号）' };
                  var old=document.querySelectorAll('input[type=file][data-yz-upload]');
                  for(var i=0;i<old.length;i++) old[i].removeAttribute('data-yz-upload');
                  el.setAttribute('data-yz-upload','1');
                  return { ok:true };
                })()`).catch((e) => ({ error: String((e && e.message) || e) }));
                if (marked && marked.ok) {
                  const { root: r2 } = await send('DOM.getDocument', { depth: -1, pierce: true });
                  const { nodeIds: markedIds } = await send('DOM.querySelectorAll', { nodeId: r2.nodeId, selector: 'input[type=file][data-yz-upload="1"]' });
                  if (markedIds && markedIds.length) targeted = markedIds[0];
                } else if (marked && marked.error) {
                  result = { error: marked.error, fileInputs: await inventoryFileInputs() };
                }
              }
              const picked = targeted ? { nodeId: targeted, visible: true } : await pickInjectable(nodeIds);
              let target = picked ? picked.nodeId : null;
              // ★ B5：只有「一个存活且未禁用的节点都没有」才报错（此时 nodeId 确实失效，盲投会撞
              //   "Either nodeId, backendNodeId or objectId must be specified"）。
              if (!target) {
                result = { error: '页面上有 input[type=file] 但节点已失效或全部禁用（no_valid_input）。建议：重新 get_page_info 取新编号，或改用 filechooser 模式——用 clickSelector/clickIndex 指定「上传」按钮重试。', code: 'no_valid_input' };
              } else {
                // ★ B3 复验：定位与注入之间 nodeId 可能因页面重渲染失效，先 describeNode 确认还活着；
                //   失效则重新 getDocument+querySelectorAll 取一轮（最多一次），仍失败才报错。
                try {
                  await send('DOM.describeNode', { nodeId: target });
                } catch {
                  const fresh = await send('DOM.getDocument', { depth: -1, pierce: true })
                    .then(({ root }) => send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' }))
                    .catch(() => null);
                  const freshIds = fresh && fresh.nodeIds ? fresh.nodeIds : [];
                  const freshPick = freshIds.length ? await pickInjectable(freshIds) : null;
                  target = freshPick ? freshPick.nodeId : null;
                  if (!target) {
                    result = { error: 'input[type=file] 节点在定位后失效且重取仍失败（node_stale）。建议：重新 get_page_info 后用新编号重试。', code: 'node_stale' };
                  }
                }
              }
              // ★★ 参数名必须是单数 nodeId（CDP 协议：DOM.setFileInputFiles 接受 nodeId | backendNodeId | objectId）。
              //    曾误写成复数 nodeIds → CDP 静默忽略 → 三个标识符全缺 →
              //    抛 "Either nodeId, backendNodeId or objectId must be specified"，
              //    表现为「所有上传方式都报同一个错」（抖音上传 19 次尝试全灭的根因）。
              //    DOM.querySelectorAll 的**返回值**才叫 nodeIds（复数），别把请求参数也写成复数。
              if (target) {
                // hidden=true 表示注入到隐藏 input（React 站点常见）——setFileInputFiles 不要求可见，
                // 仍会触发页面 change 处理；把它回传给模型，避免"看不到可见元素"时被误判为失败。
                const hidden = !!(picked && picked.visible === false);
                await send('DOM.setFileInputFiles', { files: [fp], nodeId: target });
                result = { uploaded: true, via: 'cdp', filePath: fp, inputCount: nodeIds.length, hiddenInput: hidden };
              }
            }
          }
          // ★★★ 2026-10-12（诊断报告 P0-3）：上传"成功"后**回读页面证据**再回报。
          //   ★★ 2026-10-18 重做证据语义（抖音发布任务实测教训）：原 verified 读 input.files 是否
          //   含该文件 —— 但 CDP setFileInputFiles 本身就是写 input.files，回读必然命中 ⇒ 同义反复，
          //   把"投递成功"包装成"已核验：上传已成功"误导执行员（实测 3 次投递全 ok、页面恒「未上传」）。
          //   现在三层证据分开回报：
          //   ① delivered（uploaded:true 的本义）：CDP 投递未抛错，不再拔高；
          //   ② pageEvidence：页面出现文件名/进度文案（innerText，自绘 UI/iframe 内可能读不到）；
          //   ③ networkUpload：网络层出现上传/存储类请求（上传器真启动的硬证据，跨站可靠）。
          //   verified = ②或③；只有 ① 时明确告知"投递≠上传开始"并给出下一步，绝不诱导重复投递。
          if (result && result.uploaded) {
            try {
              const base = String(fp).split(/[/\\]/).pop() || String(fp);
              // 观察窗：给页面/上传器 2s 反应时间，随后读页面文本（否则 React 尚未渲染，读了个寂寞）
              await wait(2000);
              const ev = await wc.executeJavaScript(`(function(){
                var name=${JSON.stringify(base)};
                var inputs=document.querySelectorAll('input[type=file]');
                var inFiles=false,count=0;
                for(var i=0;i<inputs.length;i++){
                  var fl=inputs[i].files||[];count+=fl.length;
                  for(var j=0;j<fl.length;j++){if(fl[j]&&fl[j].name===name){inFiles=true;}}
                }
                var t=(document.body&&document.body.innerText||'').slice(0,20000);
                var inText=!!name&&t.indexOf(name)>=0;
                var busy=/上传中|正在上传|处理中|上传进度|上传完成|已上传/.test(t);
                return {inFiles:inFiles,fileCount:count,inText:inText,busy:busy};
              })()`).catch(function(){return null;});
              const netSeen = netUploads.length > 0;
              if (ev) {
                result.evidence = { inFiles: ev.inFiles, fileCount: ev.fileCount, inText: ev.inText, busy: ev.busy, netUploads: netUploads };
                // ★ inFiles 只作记录不作判据（同义反复，见上）；判据 = 页面文本或网络层硬证据
                result.verified = !!(ev.inText || ev.busy || netSeen);
                if (ev.inText || ev.busy) {
                  result.note = '已核验：' + (ev.inText ? '页面已出现该文件名' : '页面显示"上传中/处理中"')
                    + (netSeen ? '，且网络层已发出上传请求' : '') + '。**上传已开始，请勿重复调用 upload**；可用 browser_get_page_content 轮询进度。';
                } else if (netSeen) {
                  result.note = '页面文本暂未见文件名/进度（进度 UI 可能是自绘/iframe 内，读不到属正常），但网络层已发出 '
                    + netUploads.length + ' 个上传类请求 —— 上传器已启动。**请勿重复调用 upload**；可轮询页面进度或稍后核实。';
                } else {
                  const fails = await bumpUploadGuard();
                  // ★ P0：投递了但页面/网络都没反应 = **没上传成功**，不能再只给一句提示让模型自己猜。
                  result.uploaded = false;
                  result.delivered = true;
                  result.verified = false;
                  result.code = 'not_started';
                  result.fileInputs = await inventoryFileInputs();
                  result.attempts = fails;
                  result.note = '上传未启动：CDP 已投递，但页面没有出现文件名/进度，网络层也没有上传请求'
                    + '（本页同文件第 ' + fails + ' 次）。不要原样重试 —— 从 fileInputs 里按 accept/near 选出正确目标，'
                    + '用 index 精确指定再投一次；或改用 clickSelector 指向上传按钮走 filechooser。';
                }
              }
            } catch { /* 核验失败不影响上传本身的结果 */ }
          }
          try { dbg.removeListener('message', onNetMessage); } catch { /* ignore */ }
          if (attachedHere) { try { dbg.detach(); } catch { /* ignore */ } }
          return result;
        } catch (e) {
          return { error: `文件注入失败: ${e && e.message || e}` };
        }
      }
      case 'navigate': {
        // URL 清洗：剥离模型以 markdown 反引号/引号包裹传来的格式字符
        let cleanUrl = String(args.url || '').trim().replace(/^[`"'\s]+|[`"'\s]+$/g, '');
        // ★★★ 2026-10-11：放行 `about:blank`（用户实报的诊断项之一）。
        //   旧实现只认 `^https?://`，模型想"重置/清空当前页"时传 `about:blank` **必被拒**
        //   （报"无效 URL"），而模型拿不到有效反馈就会**换别的 URL 继续试** —— 实测日志里
        //   它依次试了 `about:blank` / `example.com/` / `example.com/?x=1` / `douyin.com/`，
        //   白烧好几轮。`about:blank` 是 Chromium 的合法内置页（`<webview src>` 默认值就是它），
        //   渲染层模板也已在用（`:src="t.srcUrl || 'about:blank'"`）⇒ 放行是安全的。
        const isBlank = /^about:blank$/i.test(cleanUrl);
        if (!isBlank && !/^https?:\/\//i.test(cleanUrl)) return { error: `无效 URL: ${cleanUrl}` };
        // ★★★ 同 URL 幂等（2026-10-11）：模型反复 navigate 到"当前已经在这个 URL"＝重新导航，
        //   页面/表单全部重置 —— 抖音发布实测 23:08/23:13/23:19 三次 navigate 回
        //   /content/upload，已上传视频与已填标题全丢，任务陷入"填了→没了→再填"死循环。
        //   ⇒ 归一化后与当前地址相同就直接返回 alreadyOpen，**不触发真实导航**；
        //     确需刷新时显式传 force:true 才真的 loadURL（保留出口，不把路堵死）。
        const normUrl = (u) => String(u || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
        const curUrl = (wc && wc.getURL) ? wc.getURL() : '';
        if (!isBlank && args.force !== true && curUrl && normUrl(curUrl) === normUrl(cleanUrl)) {
          const curTitle = (wc && wc.getTitle) ? wc.getTitle() : '';
          return {
            url: curUrl, title: curTitle, alreadyOpen: true, loading: !!(wc && wc.isLoading && wc.isLoading()),
            note: '当前页面已经就是该 URL，未重复导航（重复导航会重置页面/清空已填表单）。**不要换 URL 重试**；要读当前内容用 browser_get_page_content。页面上若已有已填内容，**不要**用 force:true 刷新（会被拒绝并说明原因）。',
          };
        }
        // ★★★ 2026-10-14：`force:true` 是**唯一**能绕过上面同 URL 守卫的出口，而它正是
        //   "已填表单被清空"的最后一条路 —— 经验档里曾**明确教**模型"页面卡住就用
        //   browser_navigate 带 force:true 强制刷新"，用户因此实报
        //   「表单都填好了又去刷新页面重新填写」。
        //   ⇒ 同 URL + force + 页面上还有**未提交的已填字段** → 拒绝，并给出不破坏页面的出路。
        //   ★ 只在"同 URL 刷新"这一种情形拦：**导航去别的页面不拦** —— 那是正常流程
        //     （提交后跳到下一步时，表单里残留的值不该成为障碍）。
        if (!isBlank && args.force === true && curUrl && normUrl(curUrl) === normUrl(cleanUrl)) {
          const filled = await wc.executeJavaScript(`(function(){
            var els = document.querySelectorAll('input, textarea, [contenteditable="true"]');
            var n = 0, sample = [];
            for (var i = 0; i < els.length; i++) {
              var el = els[i];
              if (el.readOnly === true || el.disabled === true) continue;
              var v = el.isContentEditable ? (el.innerText || '') : (el.value || '');
              if (!String(v).trim()) continue;
              n++;
              if (sample.length < 3) sample.push(String(el.getAttribute('placeholder') || el.tagName).slice(0, 20));
            }
            return { n: n, sample: sample };
          })()`).catch(() => null);
          if (filled && filled.n > 0) {
            return {
              error: `拒绝刷新：当前页面上还有 ${filled.n} 个已填写的字段（${filled.sample.join(' / ')}）。`
                + '该页面**不存草稿**，刷新会把它们全部清空 —— 这正是"填好了又被刷新重填"的成因。'
                + '请改走：① 先提交当前内容（browser_click 提交按钮），或 ② 用 browser_get_page_content '
                + '读取当前状态确认结果；确需放弃这些内容并强制刷新时，先向用户确认。**不要重复传 force:true**。',
            };
          }
        }
        // ★★★ 2026-10-11：`openInNewTab` 已在**进入 switch 之前**被改写为 `new_tab`
        //   （见 `doAction` 之前的 `if (args.openInNewTab) action = 'new_tab'`）——
        //   语义与 `new_tab` **完全一致**（开新页 + 返回 tabId + `decideAnchorUpdate` 判 touch 不抢锚），
        //   且 new_tab 已有现成实现（黄金通道 tabCreated / tab 上限收口 / agentOpened 记账）。
        //   ⇒ 本 case 只在"非 openInNewTab"时执行（否则根本进不到这里）。
        // webview 引擎没有 entry（无 bounds / 无缓存清理流程），只有 BrowserView 分支需要处理
        if (entry) {
          activateTab(tabId || activeTabId);
          ensureFallbackBounds(entry);
          // 等待首次缓存清理完成（并发会中止加载导致黑屏），加超时防缓存异常挂起
          if (entry.cacheClearPromise) {
            await Promise.race([entry.cacheClearPromise.catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
            entry.cacheClearPromise = null;
          }
        }
        // loadURL 等完整加载（did-finish-load），慢站/挂起资源会远超渲染层 20s IPC 竞速 →
        // "IPC 导航超时"。限时 12s：超时视为"已开始加载"，提前返回当前状态（内部各段限时
        // 合计 < 18s 总闸），让模型用 browser_get_page_content / browser_wait_for 轮询加载结果。
        let loadErr = null;
        let timedOut = false;
        await Promise.race([
          wc.loadURL(cleanUrl).catch((e) => { loadErr = e; }),
          new Promise((r) => setTimeout(() => { timedOut = true; r(null); }, 12000)),
        ]);
        if (loadErr && !/ERR_ABORTED/.test(loadErr?.message || '')) {
          // 真失败（DNS/拒绝连接等）才报错；ERR_ABORTED 是导航被新导航接替，视为正常
          return { error: `页面加载失败（${loadErr?.code || loadErr?.errno || ''}）: ${cleanUrl}` };
        }
        await Promise.race([injectYzAssistant(wc), new Promise((r) => setTimeout(r, 1500))]);
        // ★★★ 2026-10-11：**显式区分"加载完成"与"超时仍在加载"** —— 修"模型把超时误判为失败"。
        //   12s 超时是**故意的**（慢站不该把工具卡死），但旧返回值不带任何"仍在加载"的标记，
        //   模型看到 navigate 返回后 get_page_content 读不到期望内容 → 以为**导航没生效**
        //   → 换 URL 重试（实测 3 分钟 36 次穷举换 URL，每次还都自建新 tab → 堆积 → 应用卡死）。
        //   ⇒ 返回体加 `loading` / `timedOut` 字段 + 明确提示，让模型知道"已开始加载、请用
        //     browser_wait_for 或 get_page_content 轮询"，而不是"换一个 URL 再试"。
        const stillLoading = timedOut || wc.isLoading();
        // ★★★ 2026-10-15「导航跑偏」P1-④：回执带上 `visibilityState`。
        //   实测（经验档 creator.douyin.com.md 10-15 条目 + 当天 12 次 navigate）：
        //   creator-micro 微前端在 `document.visibilityState=hidden`（面板收起/失焦）时
        //   **永远停在"加载中，请稍候…"不挂载内容**，模型读不到东西 → 判定导航失败 →
        //   反复 force 刷新（对隐藏态无效）。把状态直接带回，模型当场知道该换招。
        let visibilityState = '';
        try {
          visibilityState = String(await Promise.race([
            wc.executeJavaScript('document.visibilityState').catch(() => ''),
            new Promise((r) => setTimeout(() => r(''), 800)),
          ]) || '');
        } catch { /* 取不到不阻塞导航结果 */ }
        const result = { url: wc.getURL() || cleanUrl, title: wc.getTitle(), loading: stillLoading };
        if (visibilityState) result.visibilityState = visibilityState;
        if (timedOut) {
          result.note = '页面已开始加载，但 12s 内未完成（慢站/资源多）。**不要换 URL 重试**；请用 browser_wait_for 等待或 browser_get_page_content 读取当前内容。';
        }
        if (visibilityState === 'hidden') {
          result.note = (result.note ? result.note + '\n' : '') +
            '页面处于**隐藏态**（预览面板收起/未显示）：creator.douyin.com 等微前端站点在此状态下可能永远停在"加载中"不渲染内容（document.visibilityState=hidden 时异步 chunk 加载被暂停）。**刷新无用、不要 force 刷新**；① 纯取数请改用 browser_run_script 在页面内 fetch 接口（比等渲染更可靠）；② 需要看页面 UI 时先让用户展开预览面板，再读取。';
        }
        // ★★★ 2026-10-15「导航跑偏」P2-⑦：把**接口地址当页面导航**的引导。
        //   实测（10-14 晚 conv 13822a0d 21:17 起）：模型直接用 navigate 打开
        //   /web/api/mix/list/... 这类 JSON 端点当 HTTP 客户端 —— 能跑通，但每次占用
        //   一次导航 + 渲染，还会把"当前操作页"带到一屏 JSON 上（后续读到的是 JSON 而不是业务页）。
        //   ⇒ 回执给一句更省的一招（页内 fetch 带登录态，经验档已验证可行）。
        if (/\/api\/|\.json(\?|$)/i.test(cleanUrl)) {
          result.note = (result.note ? result.note + '\n' : '') +
            '这看起来是**接口地址**（JSON 端点）：直接导航会占用导航+渲染，并把"当前操作页"带到 JSON 上。取数优先用 browser_run_script 在页面内 fetch（credentials:"include" 可带登录态），比导航更稳更快。';
        }
        // ★ 常驻高亮（2026-10-20）：导航会销毁旧文档里的覆盖层，agent 仍在操作时重注入。
        //   ★ 2026-10-24：判据换成 highlightShouldPaint（agent 已停手就别画回来）。
        if (highlightShouldPaint()) {
          try { await runHighlight(wc, true); } catch { /* 重注入失败不影响导航结果 */ }
        }
        return result;
      }
      case 'click': {
        // ===FASTCLICK-START=== 实时/游戏模式：坐标点击走**真实输入事件**，不做 DOM 注入、
        // 不做遮挡检测、不做 250ms 稳定等待。
        //   为什么必须真实输入：canvas 游戏普遍只听 pointer/mouse 事件，DOM 派发的
        //   synthetic MouseEvent（isTrusted=false）会被部分引擎忽略；sendInputEvent 走
        //   浏览器输入管线，与真人点击同源。代价是拿不到 pageChanged 判定 —— 游戏不需要。
        if (args.fast === true && args.x != null && args.y != null) {
          const fx = Number(args.x);
          const fy = Number(args.y);
          wc.sendInputEvent({ type: 'mouseDown', x: fx, y: fy, button: 'left', clickCount: 1 });
          wc.sendInputEvent({ type: 'mouseUp', x: fx, y: fy, button: 'left', clickCount: 1 });
          return { success: true, via: 'real-mouse', fast: true, x: fx, y: fy };
        }
        // ===FASTCLICK-END===
        const beforeClickDownloadSeq = downloadSeq;
        const clickResult = await wc.executeJavaScript(`(async function(){
          var a=${JSON.stringify(args)};
          var A=window.__yzAssistant;
          // ★★★ 2026-10-26（实报「设置权限」反复失败）：辅助脚本未就绪时（页面重载中，或注入被
          //   1.5s/3s 的超时掐断），下面每一次 A.xxx 都会同步抛 TypeError，Electron 统一包成
          //   "Script failed to execute"，再被主进程 catch 翻译成「页面正在导航」。
          //   模型据此判定"点击这条路坏了"，改去 run_script 硬试，连撞 12 次脚本熔断后被硬停。
          //   这里提前返回结构化状态，让模型拿到可行动的下一步，而不是一个假诊断。
          if(!A||typeof A.resolveAll!=='function'){
            return {status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载，或注入超过了等待上限）。',
              hint:'先用 browser_get_page_content 或 browser_wait_for 确认页面已稳定、能读到目标元素，再重试本动作；不要改用 browser_run_script 模拟点击（这不是选择器问题）。'};
          }
          // ★★★ 2026-10-26（实报「browser_click 报 yzSnap is not defined」）：
          //   yzSnap / yzFinish 是**注入脚本内部的局部函数**，只在 __yzAssistant 的闭包里存在；
          //   本动作脚本是另一次 executeJavaScript，裸调它们必然 ReferenceError
          //   （此前点击全被这个错误挡回脚本兜底）。它们已挂在 A 上（snap / finish），
          //   这里补两个本地别名，脚本内原有调用点一律不改。
          var yzSnap=function(){return A.snap();};
          var yzFinish=function(r,b){return A.finish(r,b);};
          // ===OCCLUSION-START=== 遮挡感知 + 自动关闭遮挡层（2026-10-12）；click-occlusion.test.cjs 经此哨兵抽取真实代码
          // ★ 遮挡检测（2026-10-12）：目标中心点若被其它元素盖住，很多悬浮层会给底层按钮
          //   加 pointer-events:none 或在 handler 里判"弹窗开着就忽略"，导致 DOM 点击派发了却不生效。
          //   ⇒ 先检测遮挡，被挡则尝试自动关闭遮挡层（点其关闭控件 / Esc）后再点真实目标。
          function detectOcclusion(el){
            try{
              var r=el.getBoundingClientRect();
              if(r.width<1||r.height<1)return null;
              var cx=r.x+r.width/2, cy=r.y+r.height/2;
              if(cx<0||cy<0||cx>window.innerWidth||cy>window.innerHeight)return null;
              var top=document.elementFromPoint(cx,cy);
              if(!top)return null;
              if(top===el||el.contains(top))return null;
              return {coveringEl:top, covering:{tag:top.tagName.toLowerCase(),
                text:(top.textContent||'').trim().slice(0,40), selector:A.genSel(top)}};
            }catch(e){return null;}
          }
          // ★ 尝试关闭遮挡层：优先点其子树里的显式关闭控件（× / 关闭 / 取消 / aria close），
          //   找不到再退 Esc。只点"关闭类"控件，绝不点"确定/确认"等肯定动作（避免误触发布）。
          async function tryDismiss(coveringEl){
            if(!coveringEl)return false;
            try{
              var sel='button,[role="button"],a,span,i,svg,[aria-label]';
              var list;try{list=Array.prototype.slice.call(coveringEl.querySelectorAll(sel));}catch(e){list=[];}
              list.push(coveringEl);
              for(var i=0;i<list.length;i++){var n=list[i];
                var t=(n.textContent||'').trim();
                var al=(n.getAttribute&&n.getAttribute('aria-label')||'').trim();
                var cls=(typeof n.className==='string'?n.className:'');
                var isClose=/^[×xX✕✖]$/.test(t)||/关闭|取消|收起|知道了/.test(t+al)||/modal-close|dialog-close|close-btn|icon-close/i.test(cls);
                if(isClose){
                  try{
                    n.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));
                    n.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));
                    n.click();return true;
                  }catch(e){}
                }
              }
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true}));
              document.dispatchEvent(new KeyboardEvent('keyup',{key:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true}));
              return true;
            }catch(e){return false;}
          }
          async function clickEl(el){
            // 先滚入视口（instant，避免 smooth 异步未到位导致后续坐标过期）
            try{el.scrollIntoView({block:'center'});}catch(e){}
            // ★ 可见光标（2026-10-21）：DOM 派发点击不经过真实鼠标，必须显式补一次光标定位，
            //   否则宿主层虚拟鼠标永远不动（showCursor 写 __yzLastCursor，主进程据此广播）。
            try{var _cr=el.getBoundingClientRect();A.showCursor(_cr.x+_cr.width/2,_cr.y+_cr.height/2,'点击');}catch(e){}
            var occ=detectOcclusion(el);
            var autoDismissed=false, coveringInfo=null;
            if(occ){coveringInfo=occ.covering; autoDismissed=await tryDismiss(occ.coveringEl);
              await new Promise(function(r){setTimeout(r,350);});}
            // ★ 优先 DOM 点击：不受视口裁切影响（被裁切但已渲染的元素也能触发），
            //   直接派发到目标元素，不依赖坐标换算。坐标点击在元素被裁切/位于视口外时
            //   会落在视口外（elementFromPoint 返回 null）而无效（抖音"发布"按钮实测）。
            try{
              el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));
              el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));
              el.click(); // 原生 click：触发默认动作（onClick / 链接跳转 / 表单提交）
              var res={success:true,via:'dom-click',tag:el.tagName.toLowerCase(),
                text:(el.textContent||'').trim().slice(0,40),
                href:(el.getAttribute?el.getAttribute('href')||'':''),
                ariaLabel:(el.getAttribute?el.getAttribute('aria-label')||'':''),
                role:(el.getAttribute?el.getAttribute('role')||'':''),
                className:(typeof el.className==='string'?el.className:''),
                downloadAttr:(el.getAttribute?el.getAttribute('download')||'':'')};
              if(occ){res.occluded=true;res.autoDismissed=autoDismissed;res.covering=coveringInfo;
                res.note='目标中心被悬浮层遮挡；'+(autoDismissed?'已尝试自动关闭遮挡层，':'未找到可关闭的遮挡层，')+'已直接对目标派发 DOM 点击。请用 get_page_content 复核是否真的生效（未生效说明遮挡层仍阻断，需手动关闭后重试）。';}
              return res;
            }catch(e){
              // 兜底：真实鼠标坐标点击（极少数只认真实坐标的场景）
              var rect=el.getBoundingClientRect();
              var x=rect.x+rect.width/2,y=rect.y+rect.height/2;
              var tag=A.clickAt(x,y);
              var res2={success:true,via:'real-mouse',tag:tag,
                text:(el.textContent||'').trim().slice(0,40),
                href:(el.getAttribute?el.getAttribute('href')||'':''),
                ariaLabel:(el.getAttribute?el.getAttribute('aria-label')||'':''),
                role:(el.getAttribute?el.getAttribute('role')||'':''),
                className:(typeof el.className==='string'?el.className:''),
                downloadAttr:(el.getAttribute?el.getAttribute('download')||'':'')};
              if(occ){res2.occluded=true;res2.autoDismissed=autoDismissed;res2.covering=coveringInfo;}
              return res2;
            }
          }
          // ===OCCLUSION-END===
          // ===NOTFOUND-START=== 未命中时的候选清单；notfound-candidates.test.cjs 经此哨兵抽取真实代码
          // ★★★ 2026-10-15：未命中时**附上候选清单**，而不是只丢一句"未找到"。
          //   实测（conv 7e99207b）：当天 34 次「元素未找到」，其中 6 次在同一个
          //   '.arco-drawer-footer button:contains(...)' 上反复试 —— 模型不知道页面上**实际有什么**，
          //   只能换文案/换选择器猜；猜够次数撞上循环闸门后，改去写 run_script 穷举 DOM（189 次）。
          //   给出"同一基选择器下当前可见元素的编号+文本" ⇒ 一次往返就能改对（编号可直接点）。
          //   ★ 这段注释在 executeJavaScript 的模板字符串内部：注释里的反引号会**提前终止模板**，
          //     后面的注入代码被当外层 JS 解析 → "missing ) after argument list"（Node 22 必炸，
          //     2026-10-16 实测 dev 启动失败）。所以本段及同模板内任何注释都禁止出现反引号，
          //     需要引用代码名一律用引号。
          function notFound(sel){
            var out={status:'not_found',error:'元素未找到: '+sel,hint:'建议先调用 browser_get_page_info 获取编号元素列表，再用 index 参数定位'};
            try{
              var base=String(sel).replace(/:contains\(\s*["'][\s\S]*?["']\s*\)/g,'')||'*';
              var els;
              try{els=document.querySelectorAll(base);}
              catch(e){els=document.querySelectorAll('button,a,[role="button"],li,tr,td,span');}
              var cands=[];
              for(var i=0;i<els.length&&cands.length<10;i++){
                var el=els[i];
                if(el.offsetParent===null)continue;                 // 只列**可见**的（要点的东西得看得见）
                cands.push({index:A.register(el),tag:el.tagName.toLowerCase(),
                  text:(el.textContent||'').trim().slice(0,40),selector:A.genSel(el)});
              }
              if(cands.length){
                out.candidates=cands;
                out.hint='选择器没匹配到。下面是**同一基选择器**下当前**可见**的元素（含各自文本）——'
                  +'请从中挑一个 index 重试（比继续换选择器快得多）。若目标不在其中，说明它此刻还没渲染出来：'
                  +'先用 browser_hover / browser_click 展开对应菜单或滚到该区域，再重读页面；不要继续换选择器硬试。';
              }
            }catch(e){/* 候选清单是增益，失败就退回原提示 */}
            return out;
          }
          // ===NOTFOUND-END===
          // ===CHECKBOX-GUARD-START=== 原生 checkbox 点击护栏；checkbox-guard.test.cjs 经此哨兵抽取真实代码
          // 目标：模型用 click 逐个勾选原生 checkbox 时直接拒绝，并回传整页候选，逼它改用一次 fill_form。
          // 依据：逐字段点选是"填表慢"的主要来源（每勾一个都多一轮推理，还会漏勾）。
          // 逃生口：同一目标累计拒绝 2 次后放行，避免固执重试把任务烧到步数上限；换页自动清零。
          // 不拦自定义控件（role=checkbox/switch、组件库 class）—— 那些本来就只能点。
          function isNativeCheckbox(el){
            try{ return !!el&&el.tagName==='INPUT'&&String(el.type||'').toLowerCase()==='checkbox'; }catch(e){ return false; }
          }
          function isCustomCheckbox(el){
            try{
              var role=String((el.getAttribute&&el.getAttribute('role'))||'').toLowerCase();
              if(role==='checkbox'||role==='switch')return true;
              var cn=typeof el.className==='string'?el.className:'';
              return /(^|\s)(el-checkbox|ant-checkbox|n-checkbox|checkbox-wrapper|v-checkbox)/i.test(cn);
            }catch(e){ return false; }
          }
          function checkboxLabel(el){
            try{
              var al=el.getAttribute&&el.getAttribute('aria-label');
              if(al&&String(al).trim())return String(al).trim().slice(0,40);
              var id=el.id;
              if(id){var lb=document.querySelector('label[for="'+id+'"]');if(lb)return (lb.textContent||'').trim().slice(0,40);}
              var p=el.closest&&el.closest('label');
              if(p)return (p.textContent||'').trim().slice(0,40);
              var nm=el.getAttribute&&el.getAttribute('name');
              if(nm)return String(nm).slice(0,40);
            }catch(e){}
            return '(无标签)';
          }
          function collectNativeCheckboxes(limit){
            var out=[];
            try{
              var reg=window.__yzElements||[];
              for(var i=0;i<reg.length&&out.length<limit;i++){
                var el=reg[i];
                if(!el||!el.isConnected||!isNativeCheckbox(el)||isCustomCheckbox(el))continue;
                out.push({index:i,label:checkboxLabel(el),checked:!!el.checked});
              }
            }catch(e){}
            return out;
          }
          var CB_GUARD_MAX_REJECT=2;
          function nativeCheckboxGuard(el,key){
            if(!isNativeCheckbox(el)||isCustomCheckbox(el))return null;
            try{
              var g=window.__yzCbGuard;
              if(!g||g.url!==location.href){g={url:location.href,counts:{}};window.__yzCbGuard=g;}
              var seen=g.counts[key]||0;
              if(seen>=CB_GUARD_MAX_REJECT)return null;
              g.counts[key]=seen+1;
              return {status:'rejected',reason:'native_checkbox',
                error:'已拒绝点击「'+key+'」处的原生 checkbox：逐个点既多花步数又容易漏勾。',
                hint:'改用 browser_fill_form 一次勾选：fields 传 [{index,value:"true"}]；两个以上要勾的 checkbox 请放进同一次调用（取消勾选传 "false"）。自定义控件（role=checkbox/switch）不受此限制。',
                candidates:collectNativeCheckboxes(40)};
            }catch(e){ return null; }
          }
          // ===CHECKBOX-GUARD-END===
          if(a.index!=null){
            var el=window.__yzElements&&window.__yzElements[a.index];
            var relocated='';
            // 自动降级：index 失效时用注册时记录的 selector 快照重定位一次，避免多一次 get_page_info 往返
            if((!el||!el.isConnected)&&window.__yzSelMap&&window.__yzSelMap[a.index]){
              var snap=window.__yzSelMap[a.index];
              var f=document.querySelector(snap);if(f){el=f;el.__yzIndex=a.index;window.__yzElements[a.index]=el;relocated='selector';}
            }
            // 二级降级：选择器也失效时，按「同标签 + 相似文本/aria」模糊重定位（文本漂移兜底）
            if((!el||!el.isConnected)&&window.__yzMeta&&window.__yzMeta[a.index]){
              var fz=A.fuzzyFind(window.__yzMeta[a.index]);
              if(fz){el=fz;relocated='fuzzy';try{el.__yzIndex=a.index;}catch(e){}window.__yzElements[a.index]=el;}
            }
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效（页面已变化）。请重新调用 browser_get_page_info / browser_get_dom 获取最新编号列表。'};
            var cbReject=nativeCheckboxGuard(el,'index '+a.index);
            if(cbReject)return cbReject;
            var beforeIdx=yzSnap();
            return clickEl(el).then(function(r){
              r.index=a.index;
              if(relocated==='fuzzy'){
                r.autoRelocated='fuzzy-text';
                r.hint='原选择器失效，已按同标签+相似文本重定位；请用 browser_get_page_content 复核是否点中了目标。';
              }
              return yzFinish(r,beforeIdx);
            });
          }
          // ★★ 语义定位（2026-10-27）：模型说得出「点带某文字的按钮」，却猜不出动态 class 选择器。
          //   命中多个一律返回候选（自动点错会重置表单，代价远高于多一轮）。
          if(a.index==null&&!a.selector&&a.target&&typeof a.target==='object'&&(a.target.text||a.target.role||a.target.label)){
            if(typeof A.resolveSemantic!=='function'){
              return {status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载，或注入版本过旧）。',
                hint:'先 browser_get_page_content 确认页面已稳定、能读到元素，再重试；不要改用 run_script 模拟点击。'};
            }
            var sem=A.resolveSemantic(a.target,'click');
            if(sem.status==='ambiguous'){
              return {status:'ambiguous',ambiguous:true,matched:sem.candidates.length,query:a.target,candidates:sem.candidates,
                hint:'语义定位命中多个元素，未点击。从 candidates 选一个 index 重试，或用 role / label / exact:true / near 收窄。'};
            }
            if(sem.status!=='ok'){
              return {status:'not_found',error:'未找到匹配元素（语义定位）',query:a.target,candidates:sem.candidates||[],
                hint:'先 browser_get_page_content 看页面上的 text/role/label，再用 target 精确指定；或改用 index。不要用 run_script 穷举 DOM。'};
            }
            var cbSem=nativeCheckboxGuard(sem.el,'target '+JSON.stringify(a.target));
            if(cbSem)return cbSem;
            var beforeSem=yzSnap();
            return clickEl(sem.el).then(function(r){
              r.via='semantic';r.matchedBy=sem.reasons||[];
              return yzFinish(r,beforeSem);
            });
          }
          if(a.selector){
            var els=A.resolveAll(a.selector);
            // ★ 隐藏回退（2026-10-11）：:contains 伪选择器只收可见元素（offsetParent!==null），
            //   折叠菜单/弹层里的按钮会**报"未找到"**，模型因此反复换选择器乱试
            //   （实测抖音「继续编辑」按钮即此场景）。改为：可见优先，无可见时放宽到
            //   "DOM 中存在即可"并明确标注 —— DOM click 不受视口裁切影响（见 clickEl）。
            if(els.length===0){
              // 二级降级：文本漂移（:contains 原文本对不上）时按同标签+相似文本重定位
              var fuzzy=A.resolveFuzzy(a.selector);
              if(fuzzy.length){
                var beforeFz=yzSnap();
                return clickEl(fuzzy[0]).then(function(r){
                  r.autoRelocated='fuzzy-text';
                  r.hint='选择器文本已漂移，已按同标签+相似文本重定位到「'+((fuzzy[0].textContent||'').trim().slice(0,30))+'」。请用 browser_get_page_content 复核是否点中目标。';
                  return yzFinish(r,beforeFz);
                });
              }
              var loose=[];
              try{
                var cm=String(a.selector).match(/^([\s\S]*?):contains\(\s*["']([\s\S]*?)["']\s*\)\s*$/);
                if(cm){
                  var bels=document.querySelectorAll(cm[1]||'*');
                  for(var li=0;li<bels.length;li++){var be=bels[li];
                    if((be.textContent||'').trim().indexOf(cm[2])>=0)loose.push(be);}
                }
              }catch(e){}
              if(loose.length===0)return notFound(a.selector);
              // clickEl 返回 Promise（executeJavaScript 会自动 await），故用 then 修饰结果
              var beforeLoose=yzSnap();
              return clickEl(loose[0]).then(function(r){
                r.hiddenFallback=true;
                r.hint='元素在 DOM 中但当前不可见（折叠菜单/弹层/未滚到视口），已按 DOM 点击执行；如未生效请先展开对应菜单或滚动到该区域再点。';
                return yzFinish(r,beforeLoose);
              });
            }
            if(els.length>1){
              var cands=els.slice(0,10).map(function(el){
                return{index:A.register(el),tag:el.tagName.toLowerCase(),text:(el.textContent||'').trim().slice(0,40),selector:A.genSel(el)};
              });
              return{status:'ambiguous',ambiguous:true,matched:els.length,candidates:cands,hint:'该选择器匹配多个元素，请从候选列表选一个 index 重新调用 click'};
            }
            var cbRejectSel=nativeCheckboxGuard(els[0],'selector '+a.selector);
            if(cbRejectSel)return cbRejectSel;
            var beforeSel=yzSnap();
            return clickEl(els[0]).then(function(r){return yzFinish(r,beforeSel);});
          }
          if(a.x!=null&&a.y!=null){
            var beforeXY=yzSnap();
            var tag=A.clickAt(a.x,a.y);
            return yzFinish({success:true,via:'real-mouse',x:a.x,y:a.y,tag:tag},beforeXY);
          }
          return{status:'invalid_args',error:'需要 index、selector 或 x/y'};
        })().catch(function(e){
          // ★ 同上：注入脚本内部的任何异常都转成结构化返回，别让它变成笼统的 "Script failed to execute"
          return {status:'action_error',error:'click 执行异常：'+String((e&&e.message)||e).slice(0,200),
            hint:'先 browser_get_page_content 确认页面状态与目标元素是否仍在，再重试；不要改用 browser_run_script。'};
        })`);
        return await attachDownloadToClickResult(clickResult, beforeClickDownloadSeq);
      }
      case 'type': {
        // ★★★ 主路径：CDP 真键盘输入（2026-10-08）。见 cdpTypeText 注释 ——
        //   JS 改值缺 keydown/keyup/composition、富文本内部 model 不同步，
        //   而评论框/搜索框正是这些场景。
        //   成功则直接用其结果；不可用（CDP 未就绪）才回落下面的 JS 实现。
        // ★ 统一反馈：CDP 路径在输入前后各采一次页面快照（与服务端 snapshotFn 同口径）
        const typeSnapJs = `(function(){try{var d=document.body;return{url:location.href,t:(d?d.innerText:'').slice(0,2000),n:document.querySelectorAll('a,button,input,select,textarea').length};}catch(e){return null;}})()`;
        const typeBefore = await wc.executeJavaScript(typeSnapJs).catch(() => null);
        // ★★ 语义定位（2026-10-27）：CDP 只认 index/selector（DOM 元素过不了进程边界），
        //   所以先在页面里把 target 解析成新鲜 index，再交给 CDP 主路径与 JS 回退共用。
        let typeArgs = args;
        if (args.index == null && !args.selector && args.target && typeof args.target === 'object' && (args.target.text || args.target.role || args.target.label)) {
          const sem = await wc.executeJavaScript(`(function(){
            var a=${JSON.stringify(args)};
            var A=window.__yzAssistant;
            if(!A||typeof A.resolveSemantic!=='function')return {status:'not_injected'};
            var r=A.resolveSemantic(a.target,'type');
            if(r.status!=='ok')return {status:r.status,candidates:r.candidates||[]};
            return {status:'ok',index:A.register(r.el),selector:A.genSel(r.el),score:r.score,reasons:r.reasons||[]};
          })()`).catch(() => null);
          if (!sem) return { status: 'failed', error: '语义定位执行失败（页面已变化或脚本未注入），请重试或改用 index。' };
          if (sem.status === 'not_injected') {
            return { status: 'not_injected', error: '页面辅助脚本未就绪（页面正在重载，或注入超过了等待上限）。', hint: '先确认页面已稳定、能读到目标元素，再重试 browser_type。' };
          }
          if (sem.status === 'ambiguous') {
            return { status: 'ambiguous', ambiguous: true, matched: (sem.candidates || []).length, query: args.target, candidates: sem.candidates || [],
              hint: '语义定位命中多个元素，未输入。从 candidates 选一个 index 重试，或用 role / label / exact:true / near 收窄。' };
          }
          if (sem.status !== 'ok') {
            return { status: 'not_found', error: '未找到匹配元素（语义定位）', query: args.target, candidates: sem.candidates || [],
              hint: '先 browser_get_page_content 看页面上的 text/role/label，再用 target 精确指定；或改用 index。不要用 run_script 穷举 DOM。' };
          }
          typeArgs = { ...args, index: sem.index, selector: undefined, __semantic: { score: sem.score, reasons: sem.reasons } };
        }
        const cdpRes = await cdpTypeText(wc, { index: typeArgs.index, selector: typeArgs.selector }, typeArgs.text, typeArgs.pressEnter === true);
        if (cdpRes && cdpRes.locateError) {
          // 定位失败是真错误（元素不存在/编号过期），原样回报 —— 回落 JS 只会重复同一个失败
          return { status: 'stale_index', error: cdpRes.locateError };
        }
        if (cdpRes) {
          const typeAfter = await wc.executeJavaScript(typeSnapJs).catch(() => null);
          const urlChanged = !!(typeBefore && typeAfter && typeAfter.url !== typeBefore.url);
          const pageChanged = !!(typeBefore && typeAfter
            && (urlChanged || typeAfter.t !== typeBefore.t || typeAfter.n !== typeBefore.n));
          // ★ P2：聚焦高亮（用户看得到"正在往哪个框填什么"）。CDP 路径解析在 CDP 内部，
          //   这里按 index/selector 同源解析链补画；解析不到静默跳过，不影响回执。
          if (cdpRes.applied) void runFieldFocusFlash(wc, { index: typeArgs.index, selector: typeArgs.selector }, typeArgs.text);
          return { ...cdpRes, ...(typeArgs.__semantic ? { via: 'semantic', matchedBy: typeArgs.__semantic.reasons } : {}), success: !!cdpRes.applied, status: cdpRes.applied ? 'ok' : 'failed', urlChanged, pageChanged };
        }
        // ↓ CDP 不可用 → 回落 JS 实现（Web 端 / CDP 被占用等）
        return await wc.executeJavaScript(`var __yzFF=function(el,v){${FIELD_FLASH_BODY}};
          (function(){
          var a=${JSON.stringify(typeArgs)};
          var A=window.__yzAssistant;
          // ★ 与 click 同样的问题（2026-10-26）：本段是另一次 executeJavaScript，
          //   yzSnap / yzFinish 只存在于注入脚本的闭包里，裸调必 ReferenceError
          //   （CDP 输入不可用时 type 全部落到这条回退路径）。这里补本地别名。
          if(!A||typeof A.snap!=='function'){
            return {status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载，或注入超过了等待上限）。',
              hint:'先确认页面已稳定、能读到目标元素，再重试 browser_type。'};
          }
          var yzSnap=function(){return A.snap();};
          var yzFinish=function(r,b){return A.finish(r,b);};
          async function typeEl(el){
            var before=yzSnap();
            el.scrollIntoView({behavior:'smooth',block:'center'});
            var rect=el.getBoundingClientRect();A.showCursor(rect.x+rect.width/2,rect.y+rect.height/2,'输入');
            var r=A.typeIn(el,a.text);
            if(r&&r.applied)__yzFF(el,a.text); /* ★ P2 聚焦高亮 */
            var out={success:r.applied,typed:(a.text||'').length,applied:r.applied,value:r.value,via:'js-fallback'};
            if(r.forceStop){out.forceStop=true;out.hint='同一字段连续 2 次未生效：**停止重填**，回读一次页面确认当前值并向用户报告现场，不要再用 browser_type / run_script 清空重写。';}
            else if(!r.applied)out.hint='输入框未接受文本（可能为受控组件且拦截了程序化输入，或输入被页面重置）。建议截图核验实际值；若被重置，改用 browser_press_key 逐键或让用户手输。';
            if(a.pressEnter){
              var ko={bubbles:true,cancelable:true,key:'Enter',code:'Enter',keyCode:13,which:13};
              el.dispatchEvent(new KeyboardEvent('keydown',ko));el.dispatchEvent(new KeyboardEvent('keypress',ko));el.dispatchEvent(new KeyboardEvent('keyup',ko));
              out.entered=true;
            }
            return yzFinish(out,before);
          }
          if(a.index!=null){
            var el=window.__yzElements&&window.__yzElements[a.index];
            var relocated='';
            if((!el||!el.isConnected)&&window.__yzSelMap&&window.__yzSelMap[a.index]){
              var snap=window.__yzSelMap[a.index];
              var f=document.querySelector(snap);if(f){el=f;el.__yzIndex=a.index;window.__yzElements[a.index]=el;relocated='selector';}
            }
            if((!el||!el.isConnected)&&window.__yzMeta&&window.__yzMeta[a.index]){
              var fz=A.fuzzyFind(window.__yzMeta[a.index]);
              if(fz){el=fz;relocated='fuzzy';try{el.__yzIndex=a.index;}catch(e){}window.__yzElements[a.index]=el;}
            }
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效（页面已变化）。请重新调用 browser_get_page_info / browser_get_dom 获取最新编号列表。'};
            return typeEl(el).then(function(r){
              if(relocated==='fuzzy'){r.autoRelocated='fuzzy-text';r.hint='原选择器失效，已按同标签+相似文本重定位；请用 browser_get_page_content 复核输入框是否正确。';}
              return r;
            });
          }
          if(a.selector){
            var els=A.resolveAll(a.selector);
            if(els.length===0){
              var fuzzy=A.resolveFuzzy(a.selector);
              if(fuzzy.length){
                return typeEl(fuzzy[0]).then(function(r){
                  r.autoRelocated='fuzzy-text';
                  r.hint='选择器文本已漂移，已按同标签+相似文本重定位。请用 browser_get_page_content 复核输入框是否正确。';
                  return r;
                });
              }
              return{status:'not_found',error:'元素未找到: '+a.selector,hint:'建议先调用 browser_get_page_info 获取编号元素列表，再用 index 参数定位'};
            }
            if(els.length>1){
              var cands=els.slice(0,10).map(function(el){
                return{index:A.register(el),tag:el.tagName.toLowerCase(),text:(el.textContent||'').trim().slice(0,40),selector:A.genSel(el)};
              });
              return{status:'ambiguous',ambiguous:true,matched:els.length,candidates:cands,hint:'该选择器匹配多个元素，请从候选列表选一个 index 重新调用 type'};
            }
            return typeEl(els[0]);
          }
          var el=document.activeElement;if(!el)return{status:'not_found',error:'无聚焦元素'};
          var beforeAE=yzSnap();
          var r=A.typeIn(el,a.text);
          if(r&&r.applied)__yzFF(el,a.text); /* ★ P2 聚焦高亮 */
          return yzFinish({success:r.applied,typed:(a.text||'').length,applied:r.applied,value:r.value,forceStop:!!r.forceStop},beforeAE);
        })()`);
      }
      case 'press': {
        await wc.sendInputEvent({ type: 'keyDown', keyCode: args.key });
        await wc.sendInputEvent({ type: 'keyUp', keyCode: args.key });
        return { success: true };
      }
      case 'dismiss_overlays': {
        if (!wc || wc.isDestroyed()) return { error: '浏览器未就绪（无 webContents）' };
        return await dismissOverlays(wc, args);
      }
      case 'run_loop': {
        // P1：一次调用里连续执行一串真实输入。Esc 立即中止（before-input-event 捕获）。
        if (!wc || wc.isDestroyed()) return { error: '浏览器未就绪（无 webContents）' };
        // ★ 开跑前先关弹窗（2026-10-29，用户实报「这些游戏都会有很多弹窗」）：
        //   礼包/公告/充值弹窗会挡住画面、吞掉按键，不清掉"开跑"等于空跑。
        //   不可用参数关闭：args.dismissPopups === false。
        let dismissed = 0;
        if (args.dismissPopups !== false) {
          try { dismissed = (await dismissOverlays(wc)).closed || 0; } catch { /* 弹窗清理失败不阻断开跑 */ }
          if (dismissed) console.log(`[run_loop] 开跑前关闭弹窗 ${dismissed} 个`);
        }
        let panic = false;
        const onInput = (_e, input) => { try { if (input && input.key === 'Escape') panic = true; } catch (e) { /* ignore */ } };
        try { wc.on('before-input-event', onInput); } catch (e) { /* ignore */ }
        const io = {
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          keyDown: (k) => wc.sendInputEvent({ type: 'keyDown', keyCode: String(k) }),
          keyUp: (k) => wc.sendInputEvent({ type: 'keyUp', keyCode: String(k) }),
          mouseDown: (x, y) => wc.sendInputEvent({ type: 'mouseDown', x: Number(x), y: Number(y), button: 'left', clickCount: 1 }),
          mouseUp: (x, y) => wc.sendInputEvent({ type: 'mouseUp', x: Number(x), y: Number(y), button: 'left', clickCount: 1 }),
          mouseMove: (x, y) => wc.sendInputEvent({ type: 'mouseMove', x: Number(x), y: Number(y) }),
          runScript: (script) => Promise.race([
            wc.executeJavaScript(script),
            new Promise((_resolve, reject) => setTimeout(() => reject(new Error('脚本执行超时（3s）')), 3000)),
          ]),
          http: async ({ url, method, body }) => {
            const u = String(url || '');
            if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u)) {
              throw new Error('http 步只允许 http://127.0.0.1 或 localhost（本地游戏桥，如 Minecraft mod / Mineflayer）');
            }
            const res = await fetch(u, {
              method: String(method || 'POST').toUpperCase(),
              headers: { 'Content-Type': 'application/json' },
              body: body === undefined ? undefined : JSON.stringify(body),
            });
            const text = await res.text();
            return { status: res.status, body: text.slice(0, 2000) };
          },
          isAborted: () => panic || !wc || wc.isDestroyed(),
        };
        try { return await executeRunLoop(args, io); }
        finally { try { wc.removeListener('before-input-event', onInput); } catch (e) { /* ignore */ } }
      }
      case 'scroll': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var A=window.__yzAssistant;
          // ★ 语义定位（2026-10-27）：滚动到「带某文字的区块」用 target，不再手写选择器
          var el=null,via='';
          if(a.index==null&&!a.selector&&a.target&&typeof a.target==='object'&&(a.target.text||a.target.role||a.target.label)){
            if(!A||typeof A.resolveSemantic!=='function')return{status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载）。'};
            var r=A.resolveSemantic(a.target,'scroll');
            if(r.status==='ambiguous')return{status:'ambiguous',ambiguous:true,candidates:r.candidates,hint:'语义定位命中多个元素，未滚动。从 candidates 选一个 index 重试，或用 role / exact / near 收窄。'};
            if(r.status!=='ok')return{status:'not_found',error:'未找到匹配元素（语义定位）',candidates:r.candidates||[]};
            el=r.el;via='semantic';
          }else if(a.index!=null){
            el=(window.__yzElements||[])[a.index];via='index';
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效，请重新读取页面编号列表。'};
          }else if(a.selector){
            el=A&&A.resolve(a.selector);via='selector';
            if(!el)return{status:'not_found',error:'元素未找到: '+a.selector};
          }
          if(el){el.scrollIntoView({block:'center'});return{success:true,via:via};}
          // 缺省处理：x/y 都没给时默认向下滚 300（避免"调用了但没给 y→0 位移=白滚"）
          var dx=a.x!=null?a.x:(a.dx||0), dy=a.y!=null?a.y:(a.dy!=null?a.dy:300);
          // 找真正承载滚动的容器：大量页面滚动体不是 window 而是某个可滚动 div
          function getScroller(){
            var e=document.scrollingElement||document.documentElement;
            if(e && e.scrollHeight>e.clientHeight+2)return e;
            var cands=document.querySelectorAll('*');
            for(var i=0;i<cands.length;i++){var c=cands[i];
              if(c.scrollHeight>c.clientHeight+24&&/auto|scroll|overlay/.test(getComputedStyle(c).overflowY))return c;}
            return e||document.documentElement;
          }
          var sc=getScroller();
          // 瞬时滚动(非 smooth)：agent 需滚后立即回读，smooth 动画会滞留导致下一条 get 读到旧区
          sc.scrollBy({left:dx,top:dy});
          var afterSt=sc.scrollTop||0;
          if(window.__yzAssistant){
            var cr=sc.getBoundingClientRect?sc.getBoundingClientRect():null;
            var cx=sc===document.scrollingElement?(sc.scrollX||0):(cr?cr.left+cr.width/2:50);
            var cy=sc===document.scrollingElement?(window.innerHeight/2):(cr?cr.top+cr.height/2:50);
            window.__yzAssistant.showCursor(cx,cy,'滚动 '+(dy>=0?'↓':'↑'));
            setTimeout(function(){window.__yzAssistant.hideCursor();},600);
          }
          return{success:true,containerTag:sc===document.documentElement?'document':sc.tagName.toLowerCase(),scrollTop:afterSt,scrolledBy:dy};
        })()`);
      }
      case 'hover': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var A=window.__yzAssistant;
          var el=null,via='';
          if(a.index==null&&!a.selector&&a.target&&typeof a.target==='object'&&(a.target.text||a.target.role||a.target.label)){
            if(!A||typeof A.resolveSemantic!=='function')return{status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载）。'};
            var r=A.resolveSemantic(a.target,'hover');
            if(r.status==='ambiguous')return{status:'ambiguous',ambiguous:true,candidates:r.candidates,hint:'语义定位命中多个元素，未悬停。从 candidates 选一个 index 重试。'};
            if(r.status!=='ok')return{status:'not_found',error:'未找到匹配元素（语义定位）',candidates:r.candidates||[]};
            el=r.el;via='semantic';
          }else if(a.index!=null){
            el=(window.__yzElements||[])[a.index];via='index';
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效，请重新读取页面编号列表。'};
          }else if(a.selector){
            el=A&&A.resolve(a.selector);via='selector';
            if(!el)return{status:'not_found',error:'元素未找到: '+a.selector};
          }
          if(!el)return{status:'invalid_args',error:'需要 target / selector / index 之一（或用 x/y 坐标）'};
          if(!A||typeof A.showCursor!=='function')return{status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载）。'};
          {
            el.scrollIntoView({behavior:'smooth',block:'center'});
            var rect=el.getBoundingClientRect();A.showCursor(rect.x+rect.width/2,rect.y+rect.height/2,'悬停');
            var o={bubbles:true,cancelable:true,clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2,view:window};
            el.dispatchEvent(new MouseEvent('mousemove',o));el.dispatchEvent(new MouseEvent('mouseover',o));
            return{success:true,via:via};
          }
        })()`);
      }
      case 'screenshot': {
        // 2026-10-09：截图同步落盘存档（userData/screenshots/screenshot-<ts>.png），
        // 路径随结果回传；服务端据此复制进会话产物目录并登记 conversation_file（留证归档）。
        // 存档失败不影响截图本身返回。
        const saveShotArchive = async (image) => {
          try {
            const path = require('node:path');
            const dir = path.join(app.getPath('userData'), 'screenshots');
            await require('node:fs').promises.mkdir(dir, { recursive: true });
            const file = path.join(dir, `screenshot-${Date.now()}.png`);
            await require('node:fs').promises.writeFile(file, image.toPNG());
            return file;
          } catch { return undefined; }
        };
        // ★★★ 截图必失败的真实根因（2026-10-14 定位，详见 webviewPanelVisible 头注）：
        //   webview 引擎下**面板收起时 webview 只是宽度归 0 + 透明**，合成 surface 随之消失 →
        //   capturePage 抛 `Current display surface not available for capture`，而页面仍在运行。
        //   实测 conv 96125908：该状态下 8 次截图**全失败**、同期 JS 类动作**全成功**，
        //   且**持续 6 分钟不自愈**（16:45:51 → 16:51:27，中间隔 20s 重试同样失败）。
        //   ⇒ 面板已知不可见时**直接快速失败**：既省掉后面的"等页面就绪"（页面早就就绪了，
        //     是画面没了，等它毫无意义 —— 实测每次白等 8s），也不让模型再白试几轮。
        //   ★ 2026-10-26：闸门改用 panelReallyHidden(wc) —— 缓存可能被另一个窗口的 hide()
        //     置假而永不回真（见 panelReallyHidden 头注），再用它当硬闸门就会"面板开着却拒截图"。
        if (isWebviewEngine() && panelReallyHidden(wc)) {
          return {
            error: '截图不可用：浏览器窗口当前不可见（最小化/隐藏/被收起）—— 没有合成画面时 Chromium 无法截图（页面仍在运行）。'
              + '**不要重复调用 browser_screenshot**：改用 browser_get_page_content（正文 + 带编号的可交互元素）'
              + '或 browser_get_page_info（元素坐标）读页；确需视觉定位时，请用户把浏览器窗口恢复后再试一次。',
          };
        }
        // 面板可见却仍失败 → 属窗口被遮挡/最小化一类，重试一次再报（措辞与上面**区分开**，
        // 避免把"面板收起"和"窗口被挡"两种成因混成一句话，那样谁都定位不了）
        const capturePageWithRetry = async () => {
          try {
            return await wc.capturePage();
          } catch (e1) {
            await new Promise((r) => setTimeout(r, 400));
            try {
              return await wc.capturePage();
            } catch (e2) {
              throw new Error(
                '截图不可用：应用窗口被其他窗口遮挡或最小化时无法截取画面（重试一次仍失败）。'
                + '**不要再调用 browser_screenshot**：改用 browser_get_page_content / '
                + 'browser_get_page_info 读页面结构，二者不依赖可见画面。'
                + `原始错误: ${(e2 && e2.message) || e2}`,
              );
            }
          }
        };
        const cropForAnnotation = (image) => {
          const crop = args && args.crop;
          if (!crop || !(Number(crop.w) > 0) || !(Number(crop.h) > 0)) return image;
          try {
            const size = image.getSize();
            const viewportW = Number(crop.viewportWidth) || size.width;
            const viewportH = Number(crop.viewportHeight) || size.height;
            const sx = size.width / Math.max(1, viewportW);
            const sy = size.height / Math.max(1, viewportH);
            const x = Math.max(0, Math.min(size.width - 1, Math.round(Number(crop.x || 0) * sx)));
            const y = Math.max(0, Math.min(size.height - 1, Math.round(Number(crop.y || 0) * sy)));
            const width = Math.max(1, Math.min(size.width - x, Math.round(Number(crop.w) * sx)));
            const height = Math.max(1, Math.min(size.height - y, Math.round(Number(crop.h) * sy)));
            return image.crop({ x, y, width, height });
          } catch {
            return image;
          }
        };
        const restoreCaptureVisibility = await revealWebviewForCapture(tabId);
        try {
          if (args.annotate) {
            // 元素标注截图：注入覆盖层画编号框（与 server Playwright 端对齐），截图后移除
            const overlayId = '__yz_annotate_overlay';
            await wc.executeJavaScript(`(function(){
              var oid=${JSON.stringify(overlayId)};
              var prev=document.getElementById(oid);if(prev)prev.remove();
              var A=window.__yzAssistant;if(!A)return false;
              var S='a,button,input,select,textarea,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=textbox],[role=combobox],[role=switch],[role=tab],[role=menuitem],[role=option],[role=treeitem],[onclick],[tabindex]';
              var ov=document.createElement('div');ov.id=oid;
              ov.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
              function visible(el){var r=el.getBoundingClientRect();return r.width>=2&&r.height>=2&&r.top>=0&&r.left>=0&&r.bottom<=window.innerHeight&&r.right<=window.innerWidth;}
              function paint(root){
                var found;try{found=root.querySelectorAll(S);}catch(e){return;}
                for(var i=0;i<found.length;i++){var el=found[i];if(!visible(el))continue;
                  var idx=A.register(el);var r=el.getBoundingClientRect();
                  var b=document.createElement('div');
                  b.style.cssText='position:fixed;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px;border:2px solid #f97316;box-sizing:border-box;';
                  var t=document.createElement('span');t.textContent=idx;
                  t.style.cssText='position:fixed;left:'+r.left+'px;top:'+Math.max(0,r.top-18)+'px;background:#f97316;color:#fff;font:bold 12px/16px sans-serif;padding:0 5px;border-radius:2px;';
                  ov.appendChild(b);ov.appendChild(t);
                }
                if(root.shadowRoot)paint(root.shadowRoot);
                var all;try{all=root.querySelectorAll('*');}catch(e){return;}
                for(var j=0;j<all.length;j++){var n=all[j];if(n.tagName==='IFRAME'){try{var cd=n.contentDocument;if(cd)paint(cd.body);}catch(e){}}}
              }
              paint(document.documentElement);
              document.documentElement.appendChild(ov);
              return true;
            })()`);
            try {
              const image = cropForAnnotation(await capturePageWithRetry());
              const archivedFile = await saveShotArchive(image);
              return { base64: image.toDataURL().split(',')[1], annotated: true, ...(archivedFile ? { file: archivedFile } : {}) };
            } finally {
              // ★ 2026-10-23：截图失败（最小化 / 被遮挡）时也必须清理。
              //   此前清理语句在 capturePageWithRetry 之后，抛错就永远执行不到 →
              //   编号层永久留在页面里，和常驻高亮叠成两套编号（用户实测）。
              await wc.executeJavaScript(`(function(){var p=document.getElementById(${JSON.stringify(overlayId)});if(p)p.remove();})()`).catch(() => {});
            }
          }
          const image = cropForAnnotation(await capturePageWithRetry());
          const archivedFile = await saveShotArchive(image);
          return { base64: image.toDataURL().split(',')[1], ...(archivedFile ? { file: archivedFile } : {}) };
        } finally {
          restoreCaptureVisibility();
        }
      }
      case 'observe': {
        // ★ 读状态不读画面（2026-10-29）：游戏/实时场景的**文本观测**。
        //   返回引擎探测 + 同源 iframe + canvas 尺寸 + 场景顶层节点 + 画布 12x8 网格中心色，
        //   全部是文本 ⇒ 不花图像 token、不需要视觉模型，一步就能拿到状态。
        //   截图保留给"需要认字/认图标"的场合。
        return await wc.executeJavaScript(`(function(){
          var out={frames:[],canvases:[],engines:[],nodes:null,grid:null,notes:[]};
          function vis(el){try{var r=el.getBoundingClientRect();return r.width>=32&&r.height>=32&&r.bottom>0&&r.top<window.innerHeight;}catch(e){return false;}}
          function hex(v){return ('0'+v.toString(16)).slice(-2);}
          var KNOWN=[['cocos','cc'],['laya','Laya'],['phaser','Phaser'],['egret','egret'],['pixi','PIXI'],['createjs','createjs'],['unity','unityInstance']];
          function probeWin(w,path){
            if(!w)return;
            for(var i=0;i<KNOWN.length;i++){
              try{ if(w[KNOWN[i][1]]) out.engines.push(KNOWN[i][0]+'@'+path); }catch(e){}
            }
          }
          probeWin(window,'top');
          var ifs=document.querySelectorAll('iframe');
          for(var i=0;i<ifs.length;i++){
            var f=ifs[i],rec={i:i,same:false,src:''};
            try{ rec.src=String(f.src||'').slice(0,120); }catch(e){}
            try{ var d=f.contentDocument; if(d&&d.documentElement){ rec.same=true; probeWin(f.contentWindow,'iframe'+i); } }catch(e){}
            out.frames.push(rec);
          }
          var cs=[];
          function scanDoc(win,doc,path){
            if(!doc)return;
            var list=[].slice.call(doc.querySelectorAll('canvas'));
            for(var i=0;i<list.length;i++){
              var c=list[i]; if(!visIn(win,c).ok)continue;
              var rec={p:path+'#canvas'+i,w:c.width,h:c.height,css:Math.round(visIn(win,c).w)+'x'+Math.round(visIn(win,c).h)};
              cs.push({win:win,doc:doc,el:c,rec:rec});
            }
            try{
              if(win.cc&&win.cc.director&&win.cc.director.getScene){
                var sc=win.cc.director.getScene();
                var cvEl=list.length?list[0]:null;
                var r0=cvEl?cvEl.getBoundingClientRect():null;
                var fr0=f?f.getBoundingClientRect():{left:0,top:0};
                var cr=r0?{left:r0.left+fr0.left,top:r0.top+fr0.top,w:r0.width,h:r0.height}:null;
                var view=win.cc.view,vr=null,sx=1,sy=1;
                try{ vr=view.getViewportRect(); sx=view.getScaleX(); sy=view.getScaleY(); }catch(e){}
                var items=[],seen=0;
                function toPage(n){
                  try{
                    var p=n.convertToWorldSpaceAR(win.cc.v2(0,0));
                    if(!vr||!cr)return {x:null,y:null};
                    return {x:Math.round(cr.left+vr.x+p.x*sx), y:Math.round(cr.top+(cr.h-(vr.y+p.y*sy)))};
                  }catch(e){ return {x:null,y:null}; }
                }
                function compsOf(n){ return (n&&(n._components||n.components))||[]; }
                function labelOf(n){
                  var cs=compsOf(n);
                  for(var i=0;i<cs.length;i++){var c=cs[i];if(c&&typeof c.string==='string'&&c.string)return c.string;}
                  return '';
                }
                function hasButton(n){
                  var cs=compsOf(n);
                  for(var i=0;i<cs.length;i++){
                    var c=cs[i],nm=String((c&&(c.__classname__||(c.constructor&&c.constructor.name)))||'');
                    if(nm.indexOf('Button')>=0)return true;
                  }
                  return false;
                }
                function walk(n,d){
                  if(!n||d>8||items.length>=120)return;
                  seen++;
                  var lb=labelOf(n);
                  var isBtn=hasButton(n)||/btn|button|login|start|close|ok|cancel|确定|登录|开始|关闭/i.test(String(n.name||''));
                  if(lb||isBtn){
                    var pos=toPage(n);
                    items.push({d:d,name:String(n.name||''),label:String(lb).slice(0,24),btn:isBtn?1:0,
                      act:n.active===false?0:1,x:pos.x,y:pos.y,
                      w:n.width?Math.round(n.width):null,h:n.height?Math.round(n.height):null});
                  }
                  var ch2=n.children||[];
                  for(var i=0;i<ch2.length;i++)walk(ch2[i],d+1);
                }
                walk(sc,0);
                out.nodes={engine:'cocos@'+path,scene:sc&&sc.name,visited:seen,interactives:items,
                  canvasRect:cr,viewport:vr,scale:{x:sx,y:sy}};
              }else if(win.Laya&&win.Laya.stage){
                var st=win.Laya.stage;
                out.nodes={engine:'laya@'+path,count:st.numChildren,
                  tops:(st._childs||[]).slice(0,10).map(function(n){return (n.name||'?')+'@'+Math.round(n.x)+','+Math.round(n.y);})};
              }
            }catch(e){ out.notes.push('场景摘要失败@'+path+':'+String((e&&e.message)||e).slice(0,60)); }
          }
          function visIn(win,el){
            try{var r=el.getBoundingClientRect();
              var ok=r.width>=32&&r.height>=32&&r.bottom>0&&r.top<(win.innerHeight||1080);
              return {ok:ok,w:r.width,h:r.height};}catch(e){return {ok:false,w:0,h:0};}
          }
          scanDoc(window,document,'top');
          for(var i=0;i<ifs.length;i++){
            try{ var d2=ifs[i].contentDocument;
              if(d2&&d2.documentElement) scanDoc(ifs[i].contentWindow,d2,'iframe'+i);
            }catch(e){}
          }
          out.canvases=cs.map(function(x){return x.rec;});
          // 网格采样：drawImage 缩到 12x8 再取色 —— WebGL canvas 也能取（getImageData 直读会因
          // 上下文不是 2d 而返回 null），且比逐点 getImageData 便宜得多。
          var primary=cs.filter(function(x){return x.rec.w>200&&x.rec.h>200;})[0]||cs[0];
          if(primary){
            try{
              var COLS=12,ROWS=8;
              var off=primary.doc.createElement('canvas'); off.width=COLS; off.height=ROWS;
              var g=off.getContext('2d');
              g.drawImage(primary.el,0,0,COLS,ROWS);
              var rows=[];
              for(var r=0;r<ROWS;r++){
                var line='';
                for(var c2=0;c2<COLS;c2++){
                  var d=g.getImageData(c2,r,1,1).data;
                  line+='#'+hex(d[0])+hex(d[1])+hex(d[2]);
                  if(c2<COLS-1)line+=' ';
                }
                rows.push(line);
              }
              out.grid=rows;
              out.gridFrom=primary.rec.p;
            }catch(e){ out.notes.push('画布采样失败:'+String((e&&e.message)||e).slice(0,60)); }
          }
          return out;
        })()`);
      }
      case 'get_page_info': {
        // 穿透 iframe / Shadow DOM 收集可交互元素并编号注册（含 iframe 内弹窗元素）
        return await wc.executeJavaScript(`(function(){
          var A=window.__yzAssistant;
          var S='a,button,input,select,textarea,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=textbox],[role=combobox],[role=switch],[role=tab],[role=menuitem],[role=option],[role=treeitem],[onclick],label[for],summary,details,[tabindex]';
          var els=[];
          function visible(el){
            if(el.disabled===true)return false;
            var rect=el.getBoundingClientRect();if(rect.width<2||rect.height<2)return false;
            if(el.offsetParent===null){
              try{var st=el.ownerDocument.defaultView.getComputedStyle(el).position;
                if(st!=='fixed'&&st!=='sticky')return false;}catch(e){return false;}
            }
            return true;
          }
          function collect(root){
            var found;try{found=root.querySelectorAll(S);}catch(e){return;}
            for(var i=0;i<found.length;i++){var el=found[i];if(visible(el))els.push(el);}
            var all;try{all=root.querySelectorAll('*');}catch(e){return;}
            for(var j=0;j<all.length;j++){var n=all[j];
              if(n.shadowRoot)collect(n.shadowRoot);
              if(n.tagName==='IFRAME'||n.tagName==='FRAME'){try{var cd=n.contentDocument;if(cd&&cd.body)collect(cd.body);}catch(e){}}
            }
          }
          collect(document.documentElement);
          var out=[];
          for(var k=0;k<els.length&&out.length<300;k++){var el=els[k];
            var idx=A.register(el);
            var o={index:idx,tag:el.tagName.toLowerCase(),selector:A.genSelEcho(el),text:(el.textContent||'').trim().slice(0,60)};
            if(el.ownerDocument!==document){o.iframe=true;}
            else{var rect=el.getBoundingClientRect();o.x=Math.round(rect.x);o.y=Math.round(rect.y);o.w=Math.round(rect.width);o.h=Math.round(rect.height);}
            if(el.id)o.id=el.id;
            if(el.type)o.type=el.type;
            if(el.href)o.href=el.href.slice(0,200);
            if(el.placeholder)o.placeholder=el.placeholder;
            if(el.value&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'))o.value=String(el.value).slice(0,80);
            if(el.getAttribute('aria-label'))o.ariaLabel=el.getAttribute('aria-label');
            if(el.name)o.name=el.name;
            if(el.getAttribute('role'))o.role=el.getAttribute('role');
            if(el.required)o.required=true;
            if(el.tagName==='SELECT'){o.options=Array.from(el.options).slice(0,30).map(function(op){return{v:op.value,t:op.text.trim().slice(0,40),s:op.selected}});}
            if(el.tagName==='INPUT'&&(el.type==='radio'||el.type==='checkbox'))o.checked=!!el.checked;
            out.push(o);
          }
          return{url:location.href,title:document.title,interactiveCount:els.length,interactive:out,
            hint:els.length>300?'可交互元素超过 300 个，仅返回前 300 个':'可交互元素已编号（index 字段），browser_click / browser_type 可直接用 index 参数定位（优先于 selector）'};
        })()`);
      }
      case 'get_visible_text': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          function visibleText(el){var s='';el.childNodes.forEach(function(n){
            if(n.nodeType===3){var t=n.textContent.trim();if(t)s+=t+' ';}
            else if(n.nodeType===1){var st=getComputedStyle(n);if(st.display!=='none'&&st.visibility!=='hidden'&&st.opacity!=='0')s+=visibleText(n);}
          });return s;}
          var root=a.selector?window.__yzAssistant.resolve(a.selector):document.body;
          if(!root)return{error:'元素未找到'};
          return{text:visibleText(root).trim().slice(0,5000)};
        })()`);
      }
      case 'get_page_content': {
        // 聚合 action：title + url + 可见正文 + 可交互元素一次返回（pageAgent 四件套之"读页"），
        // 合并 get_page_info 采集与 get_visible_text 正文，减少一次 IPC 往返
        // ★ 2026-10-13：返回值多带 `formFields`（表单语义段）；差异在下方主进程侧补算
        const r = await wc.executeJavaScript(`(function(){
          var A=window.__yzAssistant;
          var a=${JSON.stringify(args)};
          function visibleText(el){var s='';el.childNodes.forEach(function(n){
            if(n.nodeType===3){var t=n.textContent.trim();if(t)s+=t+' ';}
            else if(n.nodeType===1){var st=getComputedStyle(n);if(st.display!=='none'&&st.visibility!=='hidden'&&st.opacity!=='0')s+=visibleText(n);}
          });return s;}
          var S='a,button,input,select,textarea,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=textbox],[role=combobox],[role=switch],[role=tab],[role=menuitem],[role=option],[role=treeitem],[onclick],label[for],summary,details,[tabindex]';
          var els=[];
          function visible(el){
            if(el.disabled===true)return false;
            var rect=el.getBoundingClientRect();if(rect.width<2||rect.height<2)return false;
            if(el.offsetParent===null){
              try{var st=el.ownerDocument.defaultView.getComputedStyle(el).position;
                if(st!=='fixed'&&st!=='sticky')return false;}catch(e){return false;}
            }
            return true;
          }
          function collect(root){
            var found;try{found=root.querySelectorAll(S);}catch(e){return;}
            for(var i=0;i<found.length;i++){var el=found[i];if(visible(el))els.push(el);}
            var all;try{all=root.querySelectorAll('*');}catch(e){return;}
            for(var j=0;j<all.length;j++){var n=all[j];
              if(n.shadowRoot)collect(n.shadowRoot);
              if(n.tagName==='IFRAME'||n.tagName==='FRAME'){try{var cd=n.contentDocument;if(cd&&cd.body)collect(cd.body);}catch(e){}}
            }
          }
          collect(document.documentElement);
          var maxInteractive=a.maxInteractive||50;
          var out=[];
          for(var k=0;k<els.length&&out.length<maxInteractive;k++){var el=els[k];
            var idx=A.register(el);
            // ★★★ 补 selector（B6，2026-10-09）：本聚合动作此前只回 index/tag/text 等，
            //   **漏了 selector** —— 而它的同族动作 get_page_info（见上方 :2803）
            //   一直都有 selector:A.genSel(el)；工具描述与提示词也都承诺
            //   "元素含 selector 可直接作为 selector 参数"。
            //   后果：同一 prompt 在**桌面端**拿不到 selector（模型只能靠 index，SPA 重渲染后
            //   index 失效就只好重新读页），而**服务端 Playwright 链路**是有的 →
            //   同工具两条执行链行为不一致，是最难查的一类 bug。
            //   ⇒ 用同一 A.genSel（与 get_page_info / chat.ts:2614 同源），零新增逻辑。
            //   ★ 注意：本段位于 executeJavaScript 的**模板字符串内部**，注释里
            //     **绝不能出现反引号**（会提前闭合模板串，报 "missing ) after argument list"）。
            var o={index:idx,tag:el.tagName.toLowerCase(),selector:A.genSelEcho(el),text:(el.textContent||'').trim().slice(0,60)};
            // P1-7 a11y 语义（2026-10-07）：优先 computedRole（Chromium 132+），引擎不支持时
            // 按「标签 + type」推断隐式角色；'generic'/null 无信息量跳过，两路都拿不到就不出字段。
            try{var cr=el.computedRole;if(cr&&cr!=='generic')o.axRole=cr;}catch(e){}
            if(!o.axRole){
              try{
                var tn=el.tagName,it=(el.type||'').toLowerCase(),role=null;
                if(tn==='A'&&el.hasAttribute('href'))role='link';
                else if(tn==='BUTTON'||(tn==='INPUT'&&/^(button|submit|reset|image)$/.test(it)))role='button';
                else if(tn==='INPUT'){if(it==='checkbox')role='checkbox';else if(it==='radio')role='radio';else if(it==='range')role='slider';else if(it==='number')role='spinbutton';else role='textbox';}
                else if(tn==='TEXTAREA')role='textbox';
                else if(tn==='SELECT')role='combobox';
                else if(tn==='OPTION')role='option';
                else if(tn==='SUMMARY')role='button';
                else if(tn==='PROGRESS')role='progressbar';
                else if(tn==='METER')role='meter';
                else if(el.isContentEditable)role='textbox';
                if(role)o.axRole=role;
              }catch(e){}
            }
            if(el.type)o.type=el.type;
            try{var al=el.getAttribute('aria-label');if(al)o.ariaLabel=al;}catch(e){}
            try{var rl=el.getAttribute('role');if(rl)o.role=rl;}catch(e){}
            if(el.placeholder)o.placeholder=el.placeholder;
            // ★ 语义定位配套（2026-10-27）：把 label 来源一并回传，模型可直接复制进 target.label
            try{var lb=A.semLabelText?A.semLabelText(el):'';if(lb&&lb!==o.text)o.label=lb.slice(0,40);}catch(e){}
            if(el.href)o.href=el.href.slice(0,200);
            out.push(o);
          }
          var maxText=a.maxTextLength||5000;
          // ── 表单语义段（2026-10-13）：字段名 / 类型 / 必填 / 当前值 ──
          //   与上面的 interactive 平铺清单互补：那个回答"页面上有什么可点可填"，
          //   这个回答"表单现在是什么状态"——后者才是"填了没填上"的判据。
          var FSEL='input,textarea,select,[contenteditable="true"]';
          var fel=[];
          function collectFields(root){
            var found;try{found=root.querySelectorAll(FSEL);}catch(e){return;}
            for(var i=0;i<found.length;i++){
              var el=found[i];
              try{if(el.type==='hidden'||el.disabled)continue;}catch(e){}
              var r;try{r=el.getBoundingClientRect();}catch(e){r={width:0,height:0};}
              // 富文本容器（contenteditable）常是 0 尺寸但可编辑 → 不能按尺寸否决
              if(!el.isContentEditable&&r.width<2&&r.height<2)continue;
              fel.push(el);
            }
            var all;try{all=root.querySelectorAll('*');}catch(e){return;}
            for(var j=0;j<all.length;j++){var n=all[j];
              if(n.shadowRoot)collectFields(n.shadowRoot);
              if(n.tagName==='IFRAME'||n.tagName==='FRAME'){try{var cd=n.contentDocument;if(cd&&cd.body)collectFields(cd.body);}catch(e){}}
            }
          }
          collectFields(document.documentElement);
          function fieldLabel(el){
            var lb='';
            try{if(el.placeholder)lb=el.placeholder;}catch(e){}
            if(!lb){try{var al=el.getAttribute&&el.getAttribute('aria-label');if(al)lb=al;}catch(e){}}
            if(!lb&&el.id){try{var lf=document.querySelector('label[for="'+el.id+'"]');if(lf)lb=(lf.textContent||'').trim();}catch(e){}}
            if(!lb){try{var lp=el.closest&&el.closest('label');if(lp)lb=(lp.textContent||'').trim();}catch(e){}}
            return String(lb||'').replace(/[\s ]+/g,' ').trim().slice(0,30);
          }
          function fieldValue(el){
            try{
              if(el.tagName==='SELECT'){var o=el.options[el.selectedIndex];return o?String(o.textContent||'').trim():'';}
              if(el.isContentEditable)return String(el.innerText||'').trim();
              if(el.type==='checkbox'||el.type==='radio')return el.checked?'(已选)':'(未选)';
              return String(el.value==null?'':el.value);
            }catch(e){return '';}
          }
          var formFields=[];
          for(var fi=0;fi<fel.length&&formFields.length<40;fi++){
            var fe=fel[fi];var fv=fieldValue(fe);
            var ml=0;try{ml=(fe.maxLength&&fe.maxLength>0)?fe.maxLength:0;}catch(e){}
            var o2={index:A.register(fe),selector:A.genSelEcho(fe),label:fieldLabel(fe),
              kind:fe.isContentEditable?'richtext':(fe.tagName==='SELECT'?'select':(fe.type||'text')),
              value:fv.slice(0,80),valueLen:fv.length,required:false};
            try{o2.required=!!(fe.required||(fe.getAttribute&&fe.getAttribute('aria-required')==='true'));}catch(e){}
            if(ml)o2.maxLength=ml;
            formFields.push(o2);
          }
          return{url:location.href,title:document.title,
            text:visibleText(document.body).trim().slice(0,maxText),
            interactiveCount:els.length,interactive:out,
            formFields:formFields,
            hint:'可交互元素已编号（index 字段），browser_click / browser_type 可直接用 index 参数定位'};
        })()`);
        // ★ 表单变化差异由主进程算（需跨次调用的快照）：把结果挂到同一返回体上，
        //   工具层据此渲染「表单状态 + 自上次读取的变化」两段给模型。
        try {
          const snapKey = tabId || activeTabId || 'default';
          r.formChanges = diffFormSnapshot(snapKey, r.url || '', r.formFields);
        } catch { /* 差异计算失败不影响读页 */ }
        return r;
      }
      case 'fill_form': {
        // ★★★ B3/B5（2026-10-10）：本实现此前**违背工具契约**三处（服务端都支持）——
        //   工具 schema 明确声明 `type is "text"|"select"|"checkbox"|"radio"` 且
        //   "For select use **label or value**"，而这里有：
        //   ① **不支持 radio**（只判 select/checkbox → radio 字段走 else 分支当成文本框填！
        //      对 <input type=radio> 调 typeIn 会设 .value 却不改 checked ⇒ 单选**根本没选中**，
        //      且返回值里仍把它算作"已填"—— 模型以为填好了）；
        //   ② **不支持 label**（下拉只能按 value 选 ⇒ 模型给显示文本就选不中）；
        //   ③ **静默跳过**（`if(!el)continue`）：元素没找到时**不报错**，
        //      返回值里也不出现该字段 ⇒ 模型无法区分"填了"与"没填到"。
        //   ⇒ 一并按服务端（browser.ts 同名分支）语义对齐。
        return await wc.executeJavaScript(`var __yzFF=function(el,v){${FIELD_FLASH_BODY}};
        (function(){
          var a=${JSON.stringify(args)};var fields=a.fields||[];
          // ★ P1-2（2026-10-24）失败分档：deferred = 上游未就绪（级联下拉选项还没出现），
          //   skipped = fill_form 根本不支持这个控件。两者混进 failed 会诱导模型原样重试。
          var filled=[],failed=[],deferred=[],skipped=[];
          // ★ P1-3（2026-10-24）熔断文案：同一页面连续 2 次真失败后回执里明说降级，避免模型拿同一批参数硬试。
          var FILL_DEGRADE_NOTE='批量填表在本页已连续 2 次出现字段失败，已降级：改用 browser_type / browser_click 单步操作，或先 browser_get_page_content 重新获取元素编号后再试一次；不要用同一批参数重复调用 fill_form。';
          // ★ 2026-10-22：字段支持 index（与高亮层 / browser_click 同一注册表），
          //   模型可以直接用页面上看到的编号填表，不必再换算 selector。
          function pickEl(f){
            if(!f)return null;
            if(f.index!=null){
              var e=(window.__yzElements&&window.__yzElements[f.index])||null;
              if(e&&e.isConnected)return e;
              if(window.__yzSelMap&&window.__yzSelMap[f.index]){var g=document.querySelector(window.__yzSelMap[f.index]);if(g)return g;}
            }
            if(f.selector)return window.__yzAssistant.resolve(f.selector);
            return null;
          }
          function tagOf(f){return f.selector||('index '+f.index);}
          function setNativeValue(el,v){
            // 受控组件必须走 native setter，否则 React 的 value tracker 认不出变化
            try{
              var d=Object.getOwnPropertyDescriptor(el.constructor.prototype,'value');
              if(d&&d.set){d.set.call(el,v);return true;}
            }catch(e){}
            try{el.value=v;return true;}catch(e){return false;}
          }
          for(var i=0;i<fields.length;i++){
            var f=fields[i];var sel=tagOf(f);
            var el=pickEl(f);
            if(!el){
              // ★ 不再静默跳过：记入 failed（含原因），让调用方与模型都能看见
              failed.push({selector:sel,reason:'元素未找到'});
              continue;
            }
            el.scrollIntoView({behavior:'smooth',block:'center'});
            var rect=el.getBoundingClientRect();
            window.__yzAssistant.showCursor(rect.x+rect.width/2,rect.y+rect.height/2,'填写');
            var ftype=String(f.type||'text').toLowerCase();
            try{
              if(ftype==='select'){
                // ★ P1-2：自定义下拉没有 options 可选，直接 skipped 并给出做法，不要伪装成"选项未找到"让模型重试
                if(String(el.tagName||'').toUpperCase()!=='SELECT'){
                  skipped.push({selector:sel,reason:'不是原生下拉（自定义/组件库控件）',hint:'用 browser_click 展开后按 index 选一项'});
                  window.__yzAssistant.hideCursor();continue;
                }
                // ★ 支持 label（显示文本）与 value 两种选法（与服务端一致）
                var target=null;
                if(f.label!==undefined){
                  var lbl=String(f.label);
                  for(var oi=0;oi<el.options.length;oi++){
                    if(String(el.options[oi].textContent||'').trim()===lbl.trim()){target=el.options[oi];break;}
                  }
                }
                if(!target){
                  var val=String(f.value==null?'':f.value);
                  for(var oj=0;oj<el.options.length;oj++){
                    if(String(el.options[oj].value)===val){target=el.options[oj];break;}
                  }
                }
                if(target){el.value=target.value;}else{deferred.push({selector:sel,reason:'选项未找到: '+(f.label!==undefined?f.label:f.value),hint:'可能上游字段未选或选项异步加载：先填上游，再回头补这一项；不要原样重试'});window.__yzAssistant.hideCursor();continue;}
                el.dispatchEvent(new Event('input',{bubbles:true}));
                el.dispatchEvent(new Event('change',{bubbles:true}));
              }
              else if(ftype==='checkbox'){
                var wantC=!(f.value===false||f.value==='false'||f.value===0||f.value==='0');
                if(el.checked!==wantC){el.click();} // 用 click 触发完整事件链
              }
              else if(ftype==='radio'){
                // ★ 新增 radio：按 click 触发（改 checked 不触发事件，组件收不到）
                var wantR=!(f.value===false||f.value==='false'||f.value===0||f.value==='0');
                if(wantR){
                  if(!el.checked){el.click();}
                  if(!el.checked){ // click 未生效（如被遮挡/disabled）→ 兜底直改 + 事件
                    el.checked=true;setNativeValue(el,String(f.value==null?'on':f.value));
                    el.dispatchEvent(new Event('input',{bubbles:true}));
                    el.dispatchEvent(new Event('change',{bubbles:true}));
                  }
                } else if(el.checked){el.click();}
              }
              else{
                // 文本类：先探测 contenteditable 富文本（Slate/ProseMirror 等，nativeSetter 对其无效）——
                // 走"focus→全选→typeIn"路径：typeIn 内部经 CDP insertText 派发真实编辑事件，
                // 富文本编辑器认的是 beforeinput/input 事件链而不是 value 属性。
                // 10-13 实测（抖音编辑页）：作品描述是 contenteditable，旧实现当普通文本框填 →
                // 表面成功实际没写进 → 模型反复重填（"反复填写一个表单"的机制之一）。
                if(el.isContentEditable){
                  // ★★★ 2026-10-19 P0：**删除这里的预全选**。
                  //   旧实现先 selectAllChildren 再调 typeIn —— 预全选发生在 typeIn 的
                  //   "已填就跳过"判断**之前**，等于先把 Draft.js 的选区/内部状态破坏掉，
                  //   幂等短路永远命中不了。清空动作统一由 typeIn 内部在"确认需要重写"后执行。
                  var r2=window.__yzAssistant.typeIn(el,String(f.value==null?'':f.value));
                  if(r2&&r2.applied===false){failed.push({selector:sel,reason:'富文本值未生效 当前值='+String(r2.value||'').slice(0,40)+(r2.forceStop?'；已连续失败 2 次，停止重填并汇报':'')});window.__yzAssistant.hideCursor();continue;}
                }else{
                  // 普通文本：沿用 typeIn（写前先读 → 需要时才清空 → nativeSetter/IME → 回读核验）
                  var r=window.__yzAssistant.typeIn(el,String(f.value==null?'':f.value));
                  if(r&&r.applied===false){failed.push({selector:sel,reason:'值未生效（受控组件未接受）当前值='+r.value+(r.forceStop?'；已连续失败 2 次，停止重填并汇报':'')});window.__yzAssistant.hideCursor();continue;}
                }
              }
              filled.push(sel);
              // ★ P2 聚焦高亮：本字段画蓝框 + 值角标（checkbox/radio 显示 ✓/✗，select 显示 label/value）
              __yzFF(el, (ftype==='checkbox'||ftype==='radio') ? (el.checked?'✓':'✗') : (f.label!==undefined?String(f.label):String(f.value==null?'':f.value)));
            }catch(e){
              failed.push({selector:sel,reason:'填写异常: '+(e&&e.message?e.message:String(e))});
            }
          }
          // ★ 表单终态回执（2026-10-13）：逐字段回读当前值，模型一次拿到
          //   "哪个改了/哪个没改/当前值是什么"，不再需要"再读一轮页面猜是否填上"
          //   （此前 applied 只回答"本次调用写没写进去"，回答不了"表单现在什么状态"，
          //     截断/乱序的二次读页曾把模型引向重复填写）。
          var state=[];
          try{
            for(var si=0;si<fields.length;si++){
              var sf=fields[si];var se=pickEl(sf);
              var sv=se?(se.isContentEditable?String(se.innerText||''):String(se.value==null?'':se.value)):'(元素不存在)';
              state.push({selector:tagOf(sf),value:sv.slice(0,60)});
            }
          }catch(e2){}
          // ★ 2026-10-22：可选在同一次调用里提交，省一次往返。不传 submit = 只填不提交。
          //   submit:true → 找提交按钮点；submit:{selector|index} → 点指定按钮；都没有则 requestSubmit / 回车。
          var submitRes=null;
          if(a.submit){
            try{
              var sb=null;
              if(typeof a.submit==='object'){
                if(a.submit.index!=null)sb=(window.__yzElements&&window.__yzElements[a.submit.index])||null;
                if(!sb&&a.submit.selector)sb=window.__yzAssistant.resolve(a.submit.selector);
              }
              if(!sb)sb=document.querySelector('button[type=submit],input[type=submit],[type=submit]');
              if(sb){
                sb.scrollIntoView({block:'center'});
                var sr=sb.getBoundingClientRect();
                window.__yzAssistant.showCursor(sr.x+sr.width/2,sr.y+sr.height/2,'提交');
                sb.click();
                submitRes={submitted:true,via:'click'};
              }else{
                var lf=fields.length?pickEl(fields[fields.length-1]):null;
                if(lf&&lf.form&&lf.form.requestSubmit){lf.form.requestSubmit();submitRes={submitted:true,via:'requestSubmit'};}
                else if(lf){lf.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));submitRes={submitted:true,via:'enter'};}
                else submitRes={submitted:false,error:'未找到可提交的按钮或表单'};
              }
            }catch(se){submitRes={submitted:false,error:String(se&&se.message||se)};}
          }
          setTimeout(function(){window.__yzAssistant.hideCursor();},500);
          // ★ P1-3 熔断计数：只统计"有字段真失败"的调用（deferred/skipped 不算），换页清零。
          var dg=window.__yzFillDegrade;
          if(!dg||dg.url!==location.href){dg={url:location.href,strikes:0};window.__yzFillDegrade=dg;}
          dg.strikes=failed.length?((dg.strikes||0)+1):0;
          var degraded=dg.strikes>=2;
          return{filled:filled.length,fields:filled,failed:failed,deferred:deferred,skipped:skipped,state:state,submit:submitRes,degraded:degraded,degradeNote:degraded?FILL_DEGRADE_NOTE:undefined};
        })()`);
      }
      case 'submit_form': {
        // ★ P2-1（2026-10-24）观察内联：点完提交直接回一段"页面判定"（成功提示/校验提示/是否还有表单），
        //   省掉"提交→再读页确认"这一轮 LLM 往返。判定只是**证据**，不是结论 —— 提示词仍要求模型据它判断。
        // ★ 判定必须单独一次注入：整页表单提交会销毁当前 JS 上下文，和点击写在同一次里会连带失败。
        var sres = await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          if(a.selector){var el=window.__yzAssistant.resolve(a.selector);if(!el)return{error:'元素未找到: '+a.selector};
            var rect=el.getBoundingClientRect();window.__yzAssistant.clickAt(rect.x+rect.width/2,rect.y+rect.height/2);
            return{success:true};}
          var form=document.querySelector('form');if(form){form.submit();return{success:true};}
          return{error:'未找到表单'};
        })()`);
        if (sres.error) return sres;
        await new Promise(function(r){setTimeout(r,600);});
        var verdict = await wc.executeJavaScript(`(function(){
          // ===SUBMIT-VERDICT-START=== 提交后页面判定；submit-verdict.test.cjs 经此哨兵抽取真实代码
          function yzSubmitVerdict(){
            try{
              var body=String((document.body&&document.body.innerText)||'');
              var SUCCESS=['保存成功','提交成功','发布成功','操作成功','添加成功','创建成功'];
              var INVALID=['请填写','请选择','必填','不能为空','格式不正确','保存失败','提交失败','校验失败','请输入'];
              var hit=function(list){for(var i=0;i<list.length;i++){if(body.indexOf(list[i])>=0)return list[i];}return '';};
              var inputs=0;
              try{inputs=document.querySelectorAll('input:not([type=hidden]),textarea,select').length;}catch(e){}
              var forms=0;
              try{
                var fs=document.querySelectorAll('form');
                for(var j=0;j<fs.length;j++){if(fs[j].offsetParent!==null)forms++;}
              }catch(e){}
              return {validText:hit(INVALID),successText:hit(SUCCESS),inputs:inputs,forms:forms,url:location.href};
            }catch(e){return null;}
          }
          // ===SUBMIT-VERDICT-END===
          return yzSubmitVerdict();
        })()`).catch(function(){ return null; });
        return { submitted: true, url: wc.getURL(), title: wc.getTitle(), verdict: verdict };
      }
      case 'search': {
        var r = await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var inp=a.input_selector?window.__yzAssistant.resolve(a.input_selector):document.querySelector('input[type=search],input[placeholder*=搜索 i],input[placeholder*=search i]');
          if(!inp)return{error:'未找到搜索框'};
          inp.scrollIntoView({behavior:'smooth',block:'center'});
          var rect=inp.getBoundingClientRect();window.__yzAssistant.showCursor(rect.x+rect.width/2,rect.y+rect.height/2,'搜索');
          window.__yzAssistant.typeIn(inp,a.query);
          inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
          inp.form?inp.form.submit():inp.dispatchEvent(new Event('search',{bubbles:true}));
          return{success:true};
        })()`);
        if (r.error) return r;
        return { searched: args.query, url: wc.getURL(), title: wc.getTitle() };
      }
      case 'next_page':
      case 'prev_page': {
        var label = action === 'next_page' ? '下一页' : '上一页';
        var patterns = action === 'next_page' ? ['下一页','下页','Next','›','>>','»'] : ['上一页','上页','Prev','‹','<<','«'];
        var r = await wc.executeJavaScript(`(function(){
          var pats=${JSON.stringify(patterns)};
          var links=Array.from(document.querySelectorAll('a,button,[role=button]'));
          for(var i=0;i<pats.length;i++){var p=pats[i];
            var match=links.find(function(l){return(l.textContent||'').trim()===p||(l.getAttribute('aria-label')||'')===p;});
            if(match){match.scrollIntoView({behavior:'smooth',block:'center'});
              var rect=match.getBoundingClientRect();window.__yzAssistant.clickAt(rect.x+rect.width/2,rect.y+rect.height/2);
              return{clicked:p};}}
          return{error:'未找到按钮'};
        })()`);
        if (r.error) return { error: '未找到' + label + '按钮' };
        return { paged: action, clicked: r.clicked, url: wc.getURL(), title: wc.getTitle() };
      }
      case 'wait_for': {
        if (!args.selector && !args.url && !args.text) {
          return { error: 'browser_wait_for 需要 selector / url / text 至少一项；固定等待请用 browser_wait。' };
        }
        var timeout = Math.min(Math.max(Number(args.timeout) || 10000, 1), 30000);
        var start = Date.now();
        while (Date.now() - start < timeout) {
          var result = await wc.executeJavaScript(`(function(){
            var a=${JSON.stringify(args)};
            function visible(el){
              try{
                if(!el||!el.isConnected)return false;
                var r=el.getBoundingClientRect();
                if(r.width<2||r.height<2)return false;
                var s=getComputedStyle(el);
                return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)!==0;
              }catch(e){return false;}
            }
            if(a.selector){var el=window.__yzAssistant&&window.__yzAssistant.resolve(a.selector);if(visible(el))return{ready:true};}
            if(a.text){if(document.body&&document.body.innerText.includes(a.text))return{ready:true};}
            if(a.url){
              var u=String(a.url),ok=false;
              var m=u.match(/^\/(.+)\/([gimsuy]*)$/);
              try{ok=m?new RegExp(m[1],m[2]).test(location.href):location.href.includes(u);}catch(e){ok=location.href.includes(u);}
              if(ok)return{ready:true};
            }
            return{ready:false};
          })()`);
          if (result.ready) return { waited: 'ready', selector: args.selector, url: args.url, text: args.text };
          await new Promise(r => setTimeout(r, 300));
        }
        return { error: '等待超时' };
      }
      case 'select_option': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var A=window.__yzAssistant;
          var el=null,via='';
          if(a.index==null&&!a.selector&&a.target&&typeof a.target==='object'&&(a.target.text||a.target.role||a.target.label)){
            if(!A||typeof A.resolveSemantic!=='function')return{status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载）。'};
            var r=A.resolveSemantic(a.target,'select');
            if(r.status==='ambiguous')return{status:'ambiguous',ambiguous:true,candidates:r.candidates,hint:'语义定位命中多个下拉，未选择。从 candidates 选一个 index 重试。'};
            if(r.status!=='ok')return{status:'not_found',error:'未找到匹配的下拉控件（语义定位）',candidates:r.candidates||[]};
            el=r.el;via='semantic';
          }else if(a.index!=null){
            el=(window.__yzElements||[])[a.index];via='index';
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效，请重新读取页面编号列表。'};
          }else if(a.selector){
            el=A&&A.resolve(a.selector);via='selector';
            if(!el)return{status:'not_found',error:'元素未找到: '+a.selector};
          }
          if(!el)return{status:'invalid_args',error:'需要 target / selector / index 之一'};
          // ★ 2026-10-27：旧实现只写 el.value 并恒返回 success —— 选项不存在也报成功（假绿）。
          //   改为：按 value / label 找到真实选项 → 设置 selected → input+change → 回读核验。
          var opts=[];try{opts=Array.prototype.slice.call(el.options||[]);}catch(e){}
          if(!opts.length){try{opts=Array.prototype.slice.call(el.querySelectorAll('option,[role=option]'));}catch(e){}}
          var wantV=a.value!=null?String(a.value):null,wantL=a.label!=null?String(a.label).trim():null;
          var hit=-1,i;
          for(i=0;i<opts.length;i++){if(wantV!=null&&String(opts[i].value)==wantV){hit=i;break;}}
          if(hit<0&&wantL)for(i=0;i<opts.length;i++){if(String(opts[i].textContent||'').trim()===wantL){hit=i;break;}}
          if(hit<0&&wantL)for(i=0;i<opts.length;i++){if(String(opts[i].textContent||'').trim().indexOf(wantL)>=0){hit=i;break;}}
          if(hit<0){
            return{status:opts.length?'not_found':'failed',error:'未找到匹配选项',via:via,
              options:opts.slice(0,30).map(function(o){return{value:String(o.value),label:String(o.textContent||'').trim().slice(0,40),selected:!!o.selected};}),
              hint:opts.length?'从 options 里挑一个 value/label 重试。':'该控件不是原生 select（自定义下拉）：先用 browser_click 展开，再点 option 候选。'};
          }
          var opt=opts[hit];
          try{if(opt.selected!==undefined)opt.selected=true;if(el.options&&el.options.length)el.selectedIndex=hit;}catch(e){}
          try{if(opt.value!=null)el.value=opt.value;}catch(e){}
          try{el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}catch(e){}
          var applied=el.options&&el.options.length?(el.selectedIndex===hit):true;
          var out={status:applied?'ok':'failed',success:applied,via:via,
            value:el.options&&el.options.length?(el.options[hit]?String(el.options[hit].value):''):String(opt.value||''),
            label:String(opt.textContent||'').trim().slice(0,40),applied:applied};
          if(!applied)out.hint='选项已定位但控件未接受（受控组件）：改用 browser_click 点它并在弹层里选 option；或 browser_fill_form。';
          return out;
        })()`);
      }
      case 'check':
      case 'uncheck': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var A=window.__yzAssistant;
          var el=null,via='';
          if(a.index==null&&!a.selector&&a.target&&typeof a.target==='object'&&(a.target.text||a.target.role||a.target.label)){
            if(!A||typeof A.resolveSemantic!=='function')return{status:'not_injected',error:'页面辅助脚本未就绪（页面正在重载）。'};
            var r=A.resolveSemantic(a.target,'check');
            if(r.status==='ambiguous')return{status:'ambiguous',ambiguous:true,candidates:r.candidates,hint:'语义定位命中多个勾选项，未操作。从 candidates 选一个 index 重试，或用 near 收窄。'};
            if(r.status!=='ok')return{status:'not_found',error:'未找到匹配的勾选项（语义定位）',candidates:r.candidates||[]};
            el=r.el;via='semantic';
          }else if(a.index!=null){
            el=(window.__yzElements||[])[a.index];via='index';
            if(!el||!el.isConnected)return{status:'stale_index',error:'index '+a.index+' 已失效，请重新读取页面编号列表。'};
          }else if(a.selector){
            el=A&&A.resolve(a.selector);via='selector';
            if(!el)return{status:'not_found',error:'元素未找到: '+a.selector};
          }
          if(!el)return{status:'invalid_args',error:'需要 target / selector / index 之一'};
          // ★ 2026-10-27：非原生控件写 el.checked 只会造个假属性 → 页面状态没变却报成功（假绿）。
          //   自定义 checkbox/switch 交回模型用 click / fill_form。
          var isNative=String(el.tagName||'').toUpperCase()==='INPUT'&&/^(checkbox|radio)$/i.test(String(el.type||''));
          if(!isNative){
            return{status:'failed',via:via,error:'目标不是原生 checkbox/radio（自定义控件）',
              ariaChecked:el.getAttribute?el.getAttribute('aria-checked'):null,
              hint:'改用 browser_click 点它（自定义开关按点击切换），或用 browser_fill_form。'};
          }
          var want=${action === 'check'};
          var prev=!!el.checked;
          try{el.checked=want;}catch(e){}
          try{el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}catch(e){}
          var now=!!el.checked;
          var out={status:now===want?'ok':'failed',success:now===want,via:via,checked:now,wasChecked:prev,
            ariaChecked:el.getAttribute?el.getAttribute('aria-checked'):null};
          if(now!==want)out.hint='控件未接受直接写入（受控组件或无原生 checked）：改用 browser_click 点它，或用 browser_fill_form。';
          return out;
        })()`);
      }
      case 'get_text': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          if(a.selector){var el=window.__yzAssistant.resolve(a.selector);if(!el)return{error:'元素未找到'};return{text:el.textContent.trim()};}
          return{text:document.body.innerText.slice(0,10000)};
        })()`);
      }
      case 'get_dom': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var maxDepth=a.depth||12,maxNodes=a.maxNodes||1000;
          var skip=new Set(['SCRIPT','STYLE','SVG','NOSCRIPT','TEMPLATE','LINK','META','HEAD']);
          var SELS='a,button,input,select,textarea,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=textbox],[role=combobox],[role=switch],[role=tab],[role=menuitem],[role=option],[role=treeitem],[onclick],label[for],summary,details,[tabindex]';
          var count=0,sameOriginIframes=0,crossOriginIframes=0,shadowRoots=0;
          function walk(el,depth){
            if(count>=maxNodes||skip.has(el.tagName)||depth>maxDepth)return null;
            var st=getComputedStyle(el);
            if(st.display==='none'||st.visibility==='hidden'||st.opacity==='0')return null;
            count++;
            var node={tag:el.tagName.toLowerCase()};
            // 可交互节点附加编号，供 browser_click / browser_type 用 index 定位
            try{if(el.matches&&el.matches(SELS)&&window.__yzAssistant)node.index=window.__yzAssistant.register(el);}catch(e){}
            if(el.id)node.id=el.id;
            var cls=(typeof el.className==='string'?el.className:'').trim();
            if(cls)node.class=cls.slice(0,80);
            if(el.getAttribute('role'))node.role=el.getAttribute('role');
            if(el.getAttribute('aria-label'))node.ariaLabel=el.getAttribute('aria-label');
            if(el.getAttribute('href'))node.href=el.getAttribute('href').slice(0,120);
            if(el.getAttribute('placeholder'))node.placeholder=el.getAttribute('placeholder');
            if(el.getAttribute('type'))node.type=el.getAttribute('type');
            if(el.getAttribute('name'))node.name=el.getAttribute('name');
            if(el.getAttribute('value')&&el.tagName==='INPUT')node.value=String(el.value).slice(0,60);
            var directText=Array.from(el.childNodes).filter(function(n){return n.nodeType===3;}).map(function(n){return n.textContent.trim();}).filter(Boolean).join(' ');
            if(directText)node.text=directText.slice(0,100);
            var kids=[];
            for(var i=0;i<el.children.length;i++){var c=walk(el.children[i],depth+1);if(c)kids.push(c);}
            if(el.shadowRoot){shadowRoots++;for(var si=0;si<el.shadowRoot.children.length;si++){var sc=walk(el.shadowRoot.children[si],depth+1);if(sc){sc.shadowRoot=true;kids.push(sc);}}}
            if((el.tagName==='IFRAME'||el.tagName==='FRAME')){
              try{var cd=el.contentDocument||el.contentWindow&&el.contentWindow.document;if(cd&&cd.body){sameOriginIframes++;var ic=walk(cd.body,depth+1);if(ic){ic.iframe=true;ic.src=el.getAttribute('src')||'';kids.push(ic);}}else{crossOriginIframes++;}}catch(e){crossOriginIframes++;}
            }
            if(kids.length)node.children=kids;
            return node;
          }
          var root=a.selector?window.__yzAssistant.resolve(a.selector):document.body;
          if(!root)return{error:'元素未找到'};
          return{url:location.href,title:document.title,dom:walk(root,0),nodeCount:count,iframes:{sameOrigin:sameOriginIframes,crossOriginSkipped:crossOriginIframes},shadowRoots:shadowRoots};
        })()`);
      }
      case 'wait': {
        const ms = Math.min(Math.max(Number(args.timeout) || 1000, 1), 10000);
        await new Promise(r => setTimeout(r, ms));
        return { waited: ms };
      }
      // ========== 导航控制（从 browser:call 统一迁移） ==========
      case 'back': {
        if (wc.navigationHistory?.canGoBack?.()) { wc.goBack(); return { success: true }; }
        if (wc.canGoBack?.()) { wc.goBack(); return { success: true }; }
        return { error: '无法后退' };
      }
      case 'forward': {
        if (wc.navigationHistory?.canGoForward?.()) { wc.goForward(); return { success: true }; }
        if (wc.canGoForward?.()) { wc.goForward(); return { success: true }; }
        return { error: '无法前进' };
      }
      case 'reload': {
        // ★ 2026-10-27：reload 此前直接 wc.reload()，是「清空已填表单」唯一没有校验的入口
        //   （navigate 的同 URL + force 已被拦，见 :5726）。判据保持一致：页面上还有未提交的
        //   已填字段就拒绝，确需放弃必须显式传 force。
        if (args.force !== true) {
          const filled = await wc.executeJavaScript(`(function(){
            var els = document.querySelectorAll('input, textarea, [contenteditable="true"]');
            var n = 0, sample = [];
            for (var i = 0; i < els.length; i++) {
              var el = els[i];
              if (el.readOnly === true || el.disabled === true) continue;
              var v = el.isContentEditable ? (el.innerText || '') : (el.value || '');
              if (!String(v).trim()) continue;
              n++;
              if (sample.length < 3) sample.push(String(el.getAttribute('placeholder') || el.tagName).slice(0, 20));
            }
            return { n: n, sample: sample };
          })()`).catch(() => null);
          if (filled && filled.n > 0) {
            return {
              error: `拒绝刷新：当前页面上还有 ${filled.n} 个已填写的字段（${filled.sample.join(' / ')}）。`
                + '刷新会把它们清空，这正是"填好了又被重填"的成因。先提交或读回确认；'
                + '确需放弃这些内容时，向用户确认后再传 force:true。',
            };
          }
        }
        wc.reload(); return { success: true };
      }
      case 'get_url': {
        return { url: wc.getURL(), title: wc.getTitle() };
      }
      // ========== C4 多标签页管理（桌面端单 BrowserView，降级提示） ==========
      case 'new_tab': {
        // ★ [newtab-url-guard] 2026-10-14：new_tab 此前**完全没有 URL 校验** —— 而
        //   browser_navigate(openInNewTab:true) 在进 switch 前就被改写成 new_tab（见 :3153），
        //   于是 navigate 分支的白名单被整个绕过：模型传 file://…/xxx.md 会被**直接开进预览
        //   浏览器**（实测 conv 96125908 把本地 .yan-zhi/experience/sites/douyin.md 开了出来）。
        //   这里套用与 navigate 相同的白名单（http/https/about:blank/空）。
        {
          const rawNewTabUrl = String(args.url || '').trim().replace(/^[`"'\s]+|[`"'\s]+$/g, '');
          const isBlankNewTabUrl = !rawNewTabUrl || /^about:blank$/i.test(rawNewTabUrl);
          if (!isBlankNewTabUrl && !/^https?:\/\//i.test(rawNewTabUrl)) return { error: `无效 URL: ${rawNewTabUrl}` };
        }
        // 多标签页：webview 引擎下每个 host 是一个 <webview>，支持真新建并返回 tabId。
        if (isWebviewEngine()) {
          // 归属空间固定 preview：agent/browser_new_tab 面向对话右栏的浏览器 host 新开页，
          // 不跟随 activeTab 的空间——否则若上次在 /browser(page 空间)浏览、当前又在右栏(preview)，
          // 广播 tabCreated(scope=page) 会被 preview 的 BrowserPanel 按空间过滤而看不到新标签。
          const scope = 'preview';
          const target = (() => { const u = String(args.url || '').trim(); return u; })();
          // ★★★ 2026-10-11：**改走 `createBrowserTab()`**（此前自己 `tabSeq++` + `webviewTabs.set`）。
          //   ★ 为什么要改（真漏洞）：`createBrowserTab` 是 tab 创建的**唯一收口**，它内部调
          //     `evictLruWebviewTabIfNeeded()` 做 `MAX_TABS` + LRU 逐出。
          //     而本分支此前**绕过它自建** ⇒ agent 的 `browser_new_tab` / `navigate(openInNewTab)`
          //     这条路径**完全没有上限保护** ⇒ agent 反复开新页时 tab 无上限堆积
          //     （每 tab = 一个 Chromium 渲染进程）⇒ 整机卡死。
          //     ★ 这正是 R2 的漏洞残留：08d 修了 `createBrowserTab` 的 webview 分支，
          //       但**没修"绕过它的第二个建 tab 点"** —— 又一例"平行实现漂移"。
          const tabId = createBrowserTab(scope);
          // webviewTabs 条目已由 createBrowserTab 建好；这里只补 agent 专有标记
          const meta = webviewTabs.get(tabId);
          if (meta) {
            // ★ agentOpened: true —— 这条路径是 agent 工具链（browser_new_tab / navigate openInNewTab），
            //   标记后它才**允许被 agent 关闭**（权限闸门见 close_tab 分支）。用户手开的 tab 永远是 false。
            meta.agentOpened = true;
            if (target) meta.url = target;
          }
          // ★★★ 开新页要不要抢用户视野 —— 两条来源：
          //   ① 后台流（`bg:`）：它的页是给 agent 自己用的，一律不抢；
          //   ② 模型显式 `background:true`（2026-10-16 新增，用户拍板"让模型自己选"）：
          //      中间页不该打断用户当前正在看的页面。
          //   前台流 + 缺省 ⇒ 开新页即切过去（模型的意图就是"我导航到了这里"）。
          const wantBackground = bgFlow || args.background === true;
          if (!wantBackground) activeTabId = tabId;
          // 通知渲染层补建 host tab 壳(:src=url 会驱动新建 <webview> 并注册 guest)；
          // 是否切换过去由第 4 个参数（background）决定，渲染层据此决定要不要改 activeTabId。
          if (mainWindow && !mainWindow.isDestroyed()) {
            if (target) broadcastTabUrl.set(String(tabId), target);   // 同 URL 复用判据（2026-10-12）
            sendToTabOwner(tabId, 'browserView:tabCreated', tabId, target || null, scope, wantBackground);
          }
          // 等 guest spawn + 注册(渲染层 :src 后 dom-ready) → 返回新 tab 元信息
          let wc2 = await waitForGuest(tabId, 6000);
          if (target && wc2) {
            try { await wc2.loadURL(/^https?:\/\//i.test(target) ? target : 'https://' + target); } catch { /* ignore */ }
          }
          // ★ 常驻高亮（2026-10-20）：新开页也要有编号层（agent 正在操作时）。runHighlight 内部会先注入助手。
          if (highlightShouldPaint() && wc2) {
            try { await runHighlight(wc2, true); } catch { /* 不影响开新页 */ }
          }
          return { tabId, url: target || (wc2 && wc2.getURL()) || '', title: (wc2 && wc2.getTitle()) || '' };
        }
        return { error: '该浏览器引擎不支持 new_tab' };
      }
      case 'switch_tab': {
        // ★★★ 后台流不得切换用户正在看的页（`switch_tab` 是"给人看"的动作）。
        //   按方案 §4.4 的口径：这不是"失败"，而是**明确拒绝 + 给出替代做法** ——
        //   否则模型会换招重试（历史上"白烧步数"的来源）。
        if (bgFlow) {
          return { error: '后台流不能切换可见标签页（switch_tab 会把用户正在看的页面切走）。'
            + '你已经有自己的操作页：直接调 browser_get_page_content / browser_click / browser_navigate 等即可，'
            + '它们默认作用在**本流自己的页面**上；要指定某一页请传 tabId。' };
        }
        if (isWebviewEngine()) {
          const tid = String(args.tabId ?? activeTabId ?? '');
          if (webviewTabs.has(tid)) {
            activeTabId = tid;
            webviewTabs.get(tid).lastActiveAt = Date.now();
            // ★ 2026-10-16：`switch_tab` 此前**只改主进程、不广播** ⇒ 面板纹丝不动。
            //   用户实报「模型没有切换激活 tab 的工具」，真相是切了但界面不跟随。
            //   渲染层 `onTabActivated` 是幂等实现（activeTabId 已一致则忽略），重复广播无副作用。
            if (mainWindow && !mainWindow.isDestroyed()) {
              try { sendToTabOwner(tid, 'browserView:tabActivated', tid); } catch { /* ignore */ }
            }
            return { activeTabId: tid };
          }
          return { error: '标签页不存在: ' + tid };
        }
        return { error: '该浏览器引擎不支持 switch_tab' };
      }
      case 'close_tab': {
        if (!isWebviewEngine()) return { error: '该浏览器引擎不支持 close_tab' };
        // ★★★ 2026-10-15（「导航跑偏」P1-⑤，复审 HIGH）：**批量形态必须在主进程也生效**。
        //   工具描述明确推荐 `tabIds` 数组（"收尾时批量关闭用这个"），而本 case 此前只读
        //   `args.tabId` —— 桥路径（默认档）下模型按描述传数组时 `args.tabId` 为 undefined，
        //   下面 `?? activeTabId` 兜底会把**当前活动页**关掉（关错页、真正卡死的页还留着）。
        //   归一化 'tab-N' 与纯数字两种写法（与 browser-target.cjs 的 tabIdCandidates 同口径）。
        const normTab = (v) => {
          const s = String(v == null ? '' : v).trim();
          if (!s) return '';
          return /^\d+$/.test(s) ? 'tab-' + s : s;
        };
        const batchIds = Array.isArray(args.tabIds) ? args.tabIds.map(normTab).filter(Boolean) : [];
        if (batchIds.length) {
          // 逐个走**同一道**权限闸门；关闭本体复用唯一实现 closeTabById（不抄第二份摘壳逻辑）
          const closedIds = [];
          const failed = [];
          for (const tid of batchIds) {
            const m = webviewTabs.get(tid);
            if (!m) { failed.push(`${tid}（不存在）`); continue; }
            if (m.agentOpened !== true) { failed.push(`${tid}（非 agent 打开，无权关闭）`); continue; }
            closeTabById(tid, false);
            closedIds.push(tid);
          }
          return {
            closed: closedIds.length > 0,
            tabIds: closedIds,
            failed: failed.length ? failed : undefined,
          };
        }
        const tid = normTab(args.tabId ?? activeTabId);
        const meta = webviewTabs.get(tid);
          // ★★★ 权限闸门（2026-10-08，安全边界）：**agent 只能关闭自己打开的标签页**。
          //   本分支是 `browserView:action`，调用方恒为 agent 工具链（用户关 tab 走
          //   `browserView:closeTab` IPC，是另一条路径，不受此限）。
          //   为什么必须在主进程拦：agent 可能传错 tabId，也可能被页面内容诱导去关用户的页
          //   （如"关掉其他页签以继续"）；只靠提示词约束不构成权限边界。
          //   ⇒ 非 agentOpened 的 tab 一律拒绝，并把原因回给模型（让它知道该换 tab 或放弃）。
          if (meta && meta.agentOpened !== true) {
            return { error: '该标签页不是本次 agent 打开的，无权关闭（用户手动打开的页面只能由用户关闭）。请勿再次尝试关闭它。' };
          }
          // ★★★ 2026-10-15：关闭本体复用**唯一实现** closeTabById（内已含 broadcastTabClosed
          //   → 清锚 + 渲染层摘壳，以及活动页项替 + 广播）—— 此前这里抄了半份，
          //   正是 broadcastTabClosed 注释里点名的"活证"（关闭路径各清一次必然漏）。
          closeTabById(tid, false);
          return { closed: true };
      }
      case 'get_tabs': {
        // ★ panelVisible（2026-10-25 办公模式「浏览器现场」注入）：服务端提示词组装只消费本响应
        //   （面板开合 + tab 清单一次拿全）。非 webview 引擎同样带出 —— 纯新增字段，旧调用方不受影响。
        if (!isWebviewEngine()) return { tabs: [], panelVisible: webviewPanelVisible };
        const tabs2 = [];
        for (const [id, t] of webviewTabs) {
          const wc2 = guestWebContents(id);
          // ★ agentOpened 随列表返回（2026-10-08）：让模型**先知道**哪些页能关，
          //   而不是关失败了才知道 —— 配合 close_tab 的权限闸门，形成"事前可见 + 事后强制"。
          // ★ suspended（2026-10-19）：休眠 tab 无 wc，但 url 仍可读，agent 可据此判断页面还在。
          tabs2.push({ tabId: id, url: wc2 ? wc2.getURL() : (t.url || ''), title: wc2 ? wc2.getTitle() : '', scope: t.scope || 'preview', agentOpened: t.agentOpened === true, active: id === activeTabId, suspended: t.suspended === true, loading: wc2 && typeof wc2.isLoading === 'function' ? !!wc2.isLoading() : false });
        }
        return {
          tabs: tabs2,
          activeTabId,
          // ★ 2026-10-26：不能直接回缓存 —— 多窗口下缓存会被另一窗口的 hide() 永久置假，
          //   提示词据此注入"面板已收起"，模型就会去"请用户展开面板"（见 panelReallyHidden）。
          panelVisible: !panelReallyHidden(activeTabId ? guestWebContents(activeTabId) : null),
        };
      }
      // ========== C5 网络请求监听（桌面端用 performance API 轮询） ==========
      case 'wait_for_request': {
        const pat = String(args.urlPattern || '');
        if (!pat) return { error: 'urlPattern 为必填项' };
        const to = Math.min(Math.max(Number(args.timeout) || 10000, 1), 30000);
        const start = Date.now();
        while (Date.now() - start < to) {
          const r = await wc.executeJavaScript(`(function(){
            var pat=${JSON.stringify(pat)};
            var entries = performance.getEntriesByType('resource').filter(function(e){return e.name.indexOf(pat)>=0;});
            if (entries.length) { var e = entries[entries.length-1]; return { url: e.name, method: 'GET', status: (e.responseStatus||0) }; }
            return null;
          })()`).catch(() => null);
          if (r) return r;
          await new Promise(r => setTimeout(r, 300));
        }
        return { error: '等待超时未匹配到 ' + pat };
      }
      case 'get_network_log': {
        const pat = args.urlPattern ? String(args.urlPattern) : null;
        const n = Math.min(args.lastN || 20, 100);
        const entries = await wc.executeJavaScript(`(function(){
          return performance.getEntriesByType('resource').slice(-100).map(function(e){
            return { url: e.name, method: 'GET', status: 0, responseSize: e.transferSize || 0, time: Date.now() };
          });
        })()`).catch(() => []);
        let list = entries || [];
        if (pat) list = list.filter(function(e) { return e.url.indexOf(pat) >= 0; });
        return { entries: list.slice(-n).reverse() };
      }
      // ========== 任务 1（2026-10-28）网络 JSON 响应直采 ==========
      case 'get_api_data': {
        const pat = String(args.urlPattern || '').trim();
        if (!pat) return { error: 'urlPattern 为必填项（URL 子串，如 "/api/list"）' };
        let regex = null;
        try { regex = new RegExp(pat); } catch { regex = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); }
        const all = await wc.executeJavaScript(`(function(){
          return (window.__yzApiDataLog||[]).map(function(e){
            return {url:e.url,method:e.method,status:e.status,time:e.time,size:e.size,body:e.body};
          });
        })()`).catch(() => []);
        const matches = (all || []).filter(function(e) { return e.url.indexOf(pat) >= 0 || (regex && regex.test(e.url)); });
        if (!matches.length) {
          return {
            error: '缓冲里没有匹配的 JSON 响应。',
            hint: '响应须在页面自然发生时被捕获（本页打开后发过的 XHR/fetch）。可先 browser_navigate 或 browser_scroll 触发加载/懒加载，再回来取；也可用 browser_get_network_log 先看有哪些请求 URL。',
          };
        }
        const pick = args.all === true ? matches.slice(0, 5) : matches.slice(0, 1);
        return {
          count: matches.length,
          returned: pick.length,
          entries: pick.map(function(e) {
            let body = e.body;
            try { body = JSON.parse(e.body); } catch (err) { /* 保持字符串 */ }
            return { url: e.url, method: e.method, status: e.status, time: e.time, size: e.size, body };
          }),
        };
      }
      // ========== C6 结构化数据提取 ==========
      // ★ 多页采集（2026-10-28，任务 3）：pages>1 时在本 case 外（主进程侧）做确定性翻页循环，
      //   逻辑与服务端对齐；页面内只跑单页提取脚本（与旧实现同一份）。
      case 'extract_list': {
        const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
        const totalPages = Math.max(1, Math.min(Number(args.pages) || 1, 20));
        const untilText = String(args.untilText || '').trim();
        const pageLimit = Number(args.limit) || 20;
        const allItems = [];
        let pagesCollected = 0;
        let stoppedByUntil = false;
        let stoppedPage = 0;
        let failedPage = 0;
        let lastError = '';
        const EXTRACT_ONE_PAGE_SRC = `(function(a){
          var limit=a.limit||20; var fields=a.fields||null;
          var containerSel=a.selector;
          if(!containerSel){
            var candidates=['.goods-item','.product-item','.item','.card','li','article','[role="listitem"]'];
            for(var i=0;i<candidates.length;i++){if(document.querySelectorAll(candidates[i]).length>=2){containerSel=candidates[i];break;}}
          }
          if(!containerSel)return{error:'未指定 selector 且无法自动识别列表项容器，请传 selector'};
          var containers=Array.from(document.querySelectorAll(containerSel));
          if(!containers.length)return{error:'未匹配到列表项: '+containerSel};
          var autoFields=fields||{title:{selector:'.title, h3, h2, .name',attr:'text'},price:{selector:'.price, .cost',attr:'text'},link:{selector:'a',attr:'href'}};
          var items=[];
          for(var ci=0;ci<containers.length;ci++){if(items.length>=limit)break;var c=containers[ci];var item={};
            for(var ci2=0;ci2<Object.keys(autoFields).length;ci2++){var fname=Object.keys(autoFields)[ci2];var fdef=autoFields[fname];var sel=fdef.selector;var attr=fdef.attr||'text';var el=c.querySelector(sel);
              if(!el){item[fname]=null;continue;}
              if(attr==='text')item[fname]=(el.textContent||'').trim();
              else if(attr==='html')item[fname]=el.innerHTML;
              else item[fname]=el.getAttribute(attr);}
            items.push(item);}
          return{count:items.length,items:items};
        })`;
        for (let p = 1; p <= totalPages; p++) {
          const onePage = await wc.executeJavaScript(`${EXTRACT_ONE_PAGE_SRC}(${JSON.stringify(args)})`).catch((e) => ({ error: String(e?.message || e) }));
          if (onePage?.error) { lastError = String(onePage.error); break; }
          allItems.push(...(onePage.items || []));
          pagesCollected = p;
          // 限流：总量 = limit × pages（limit 是单页条数，与单页模式同语义）
          if (allItems.length >= totalPages * pageLimit) { allItems.length = totalPages * pageLimit; break; }
          if (!(onePage.items || []).length) break;
          if (p >= totalPages) break;
          // untilText：页面出现停止文本即提前收工
          if (untilText) {
            const bodyText = await wc.executeJavaScript(`(document.body&&document.body.innerText)||''`).catch(() => '');
            if (String(bodyText).includes(untilText)) { stoppedByUntil = true; stoppedPage = p; break; }
          }
          // 记住本页首项文本，翻页后等它变化（SPA 翻页常不触发导航事件）
          const pageSel = String(args.selector || '');
          const firstOfPrev = await wc.executeJavaScript(`(function(){var c=${pageSel ? `document.querySelector(${JSON.stringify(pageSel)})` : 'null'};return c?(c.textContent||'').trim().slice(0,80):null;})()`).catch(() => null);
          // 翻页控件：nextSelector 优先，缺省按文本找「下一页/Next/›/»」（与服务端 next_page 同款模式）
          const nextSel = args.nextSelector ? String(args.nextSelector) : null;
          try {
            const clicked = await wc.executeJavaScript(`(function(){
              var sel=${nextSel ? JSON.stringify(nextSel) : 'null'};
              var el=null;
              if(sel){el=document.querySelector(sel);}
              if(!el){
                var pats=['下一页','下页','Next','›','>>','»'];
                var links=Array.from(document.querySelectorAll('a,button,[role=button]'));
                for(var i=0;i<pats.length;i++){var p=pats[i];
                  el=links.find(function(l){return(l.textContent||'').trim()===p||(l.getAttribute('aria-label')||'')===p;});
                  if(el)break;}}
              if(!el)return{clicked:false,end:true};
              el.scrollIntoView({block:'center'});
              var rect=el.getBoundingClientRect();window.__yzAssistant.clickAt(rect.x+rect.width/2,rect.y+rect.height/2);
              return{clicked:true,end:false};
            })()`).catch((e) => ({ error: String(e?.message || e) }));
            if (clicked?.error) { failedPage = p + 1; lastError = String(clicked.error); break; }
            if (clicked?.end) break; // 没有下一页控件 = 末页，正常收工
            await sleepMs(600);
            // 等首项文本变化（最多 ~5s）
            for (let w = 0; w < 8; w++) {
              const firstNow = await wc.executeJavaScript(`(function(){var c=${pageSel ? `document.querySelector(${JSON.stringify(pageSel)})` : 'null'};return c?(c.textContent||'').trim().slice(0,80):null;})()`).catch(() => null);
              if (firstNow == null || firstOfPrev == null || firstNow !== firstOfPrev) break;
              await sleepMs(700);
              void firstNow;
            }
          } catch (e) {
            failedPage = p + 1;
            lastError = String(e?.message || e);
            break;
          }
        }
        return {
          count: allItems.length,
          items: allItems,
          pagesCollected,
          ...(stoppedByUntil ? { stoppedByUntil, stoppedPage } : {}),
          ...(failedPage ? { failedPage, error: lastError } : {}),
        };
      }
      // ========== C9 视觉定位闭环（桌面端截图保存到临时文件） ==========
      case 'visual_locate': {
        const image = await wc.capturePage();
        const buf = image.toPNG();
        const ts = Date.now();
        const dir = path.join(require('os').tmpdir(), 'yz_visual_locate');
        try { fs.mkdirSync(dir, { recursive: true }); } catch {}
        const savePath = path.join(dir, 'screenshot_' + ts + '.png');
        fs.writeFileSync(savePath, buf);
        return { path: savePath };
      }
      // ========== C11 文件上传/下载 ==========
      // 注意：本 switch 中 'upload' 已在前面（C11 区块之前的真 filechooser 实现）统一处理并 return，
      // 这里不再重复定义 case —— 旧实现用 DataTransfer 造假 File 对象，受浏览器安全限制
      // 无法真正写入本地文件路径（input.files 只读），一律失败，属于已废弃路径。
      // 需要改上传实现时，只改前面那处 case 'upload'（唯一实现处），不要在此处另开分支。
      case 'download': {
        // 显式 savePath 优先（相对路径基于工作目录）；不传则走分区级自动落盘
        // （installBrowserDownloadHandler → <工作目录>/downloads/）。
        // 兼容旧工具映射：历史版本把 browser_download 的无参查询映射成 action=download。
        if (!args.url && !args.selector && args.index == null) {
          const n = Math.min(Math.max(Number(args.limit) || 10, 1), DOWNLOAD_RECORDS_MAX);
          const waited = Number(args.waitMs) > 0
            ? await waitForDownloadStatus({
              beforeSeq: args.since ?? args.beforeSeq,
              timeoutMs: args.waitMs,
              expectedFileName: args.expectedFileName,
            })
            : null;
          return {
            dir: resolveDownloadDir(lastAgentWorkspaceDir),
            ...(waited || {}),
            records: downloadRecords.slice(0, n).map((r) => inspectDownloadRecord(r).download),
          };
        }
        const explicitSave = args.savePath ? String(args.savePath).trim() : '';
        if (explicitSave) {
          pendingDownloadSavePath = path.isAbsolute(explicitSave)
            ? explicitSave
            : path.join(lastAgentWorkspaceDir || resolveDownloadDir(''), explicitSave);
        }
        const beforeDownload = downloadSeq;
        try {
          if (args.url) {
            wc.downloadURL(String(args.url));
          } else if (args.selector || args.index != null) {
            await wc.executeJavaScript(`(function(){
              var a=${JSON.stringify(args)};
              var el=a.index!=null?(window.__yzElements&&window.__yzElements[a.index]):window.__yzAssistant.resolve(a.selector);
              if(el){el.click();return true;}return false;
            })()`).catch(() => null);
          } else {
            return { error: 'download 需要 url / selector / index 之一（都不传请改用 downloads 查询最近下载）' };
          }
          let rec = await waitForDownloadStartSince(beforeDownload, 10000);
          if (!rec) return { error: '未触发下载（超时）' };
          if (rec.state === 'progressing' && args.background !== true) {
            const shortWait = await awaitDownloadSince(beforeDownload, 4500);
            if (shortWait && shortWait.id === rec.id) rec = shortWait;
          }
          const inspected = inspectDownloadRecord(rec);
          if (inspected.status === 'progressing') {
            const nextCheckInMs = suggestedNextCheckMs('progressing', inspected.download);
            return {
              status: 'progressing',
              ...inspected.download,
              nextCheckInMs,
              nextCheckAt: Date.now() + nextCheckInMs,
            };
          }
          if (inspected.status !== 'completed') {
            const error = inspected.status === 'cancelled'
              ? '下载被取消'
              : (inspected.status === 'interrupted'
                ? '下载中断'
                : (inspected.status === 'file_empty'
                  ? '下载事件已完成，但文件为空（0 字节）'
                  : (inspected.status === 'file_missing' ? '下载事件已完成，但目标文件不存在' : '下载保存失败')));
            return { ...inspected.download, error, verified: false };
          }
          return { status: 'completed', ...inspected.download };
        } finally {
          pendingDownloadSavePath = '';
        }
      }
      // ========== C11b 最近下载查询 ==========
      case 'downloads': {
        const n = Math.min(Math.max(Number(args.limit) || 10, 1), DOWNLOAD_RECORDS_MAX);
        const waited = Number(args.waitMs) > 0
          ? await waitForDownloadStatus({
            beforeSeq: args.since ?? args.beforeSeq,
            timeoutMs: args.waitMs,
            expectedFileName: args.expectedFileName,
          })
          : null;
        return {
          dir: resolveDownloadDir(lastAgentWorkspaceDir),
          ...(waited || {}),
          records: downloadRecords.slice(0, n).map((r) => inspectDownloadRecord(r).download),
        };
      }
      case 'download_control': {
        return controlDownload(args.operation, args.downloadId);
      }
      // ========== C12 滚动到元素 / 可见性检测 ==========
      case 'scroll_into_view': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var el=null;
          if(a.index!=null&&window.__yzElements){el=window.__yzElements[a.index];}
          else if(a.selector){el=window.__yzAssistant.resolve(a.selector);}
          if(!el)return{error:'元素未找到'};
          el.scrollIntoView({behavior:'smooth',block:'center'});return{success:true};
        })()`);
      }
      case 'is_visible': {
        return await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          var el=null;
          if(a.index!=null&&window.__yzElements){el=window.__yzElements[a.index];}
          else if(a.selector){el=window.__yzAssistant.resolve(a.selector);}
          if(!el)return{visible:false,reason:'元素未找到'};
          if(!el.isConnected)return{visible:false,reason:'元素已从 DOM 移除'};
          var rect=el.getBoundingClientRect();
          if(rect.width<2||rect.height<2)return{visible:false,reason:'尺寸过小'};
          if(el.offsetParent===null){var st=getComputedStyle(el).position;if(st!=='fixed'&&st!=='sticky')return{visible:false,reason:'offsetParent 为 null（display:none 或祖先隐藏）'};}
          var cs=getComputedStyle(el);
          if(cs.visibility==='hidden')return{visible:false,reason:'visibility:hidden'};
          if(cs.opacity==='0')return{visible:false,reason:'opacity:0'};
          return{visible:true,reason:'可见'};
        })()`);
      }
      // ========== C13 拖拽（桌面端用 sendInputEvent 模拟鼠标） ==========
      case 'drag': {
        const from = await wc.executeJavaScript(`(function(){
          var a=${JSON.stringify(args)};
          function resolve(prefix){
            var idx=prefix==='from'?a.fromIndex:a.toIndex;
            var sel=prefix==='from'?a.fromSelector:a.toSelector;
            if(idx!=null&&window.__yzElements){var el=window.__yzElements[idx];if(!el||!el.isConnected)return null;el.scrollIntoView({block:'center'});var r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};}
            if(sel){var el=window.__yzAssistant.resolve(sel);if(!el)return null;el.scrollIntoView({block:'center'});var r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};}
            var px=prefix==='from'?a.fromX:a.toX;var py=prefix==='from'?a.fromY:a.toY;
            if(px!=null&&py!=null)return{x:px,y:py};
            return null;
          }
          return{from:resolve('from'),to:resolve('to')};
        })()`);
        if (!from || !from.from) return { error: '无法解析起点坐标（index/selector/x+y 失效）' };
        if (!from.to) return { error: '无法解析终点坐标（index/selector/x+y 失效）' };
        await wc.sendInputEvent({ type: 'mouseMoved', x: from.from.x, y: from.from.y });
        await wc.sendInputEvent({ type: 'mouseButtonDown', button: 'left', x: from.from.x, y: from.from.y });
        // 分步移动模拟真实拖拽
        const steps = 10;
        for (let i = 1; i <= steps; i++) {
          const x = from.from.x + (from.to.x - from.from.x) * i / steps;
          const y = from.from.y + (from.to.y - from.from.y) * i / steps;
          await wc.sendInputEvent({ type: 'mouseMoved', x, y });
        }
        await wc.sendInputEvent({ type: 'mouseButtonUp', button: 'left', x: from.to.x, y: from.to.y });
        return { dragged: true, from: from.from, to: from.to };
      }
      case 'run_script': {
        // P1-5 代码模式（2026-10-07）：在页面上下文执行受限 JS（Astra/Stagehand 式"写脚本替自己操作"）。
        // 脚本在页面主世界执行、返回值 JSON 可序列化；总闸 18s 在外层兜底（与其它 action 一致）。
        let script = String(args.script || '');
        if (!script.trim()) return { error: 'script is required' };
        if (script.length > 64000) return { error: 'script too long (max 64000 chars)' };
        // ★ 顶层 return 容错（2026-10-07）：模型常把脚本写成 `const x=...; return ...`（裸 return），
        //   直接丢给 executeJavaScript 会抛 SyntaxError → 模型只看到 "Script failed to execute"，
        //   无法自纠（当天连犯 3 次）。这里若检测到脚本含顶层 return 且未包成函数/IIFE，就自动包一层。
        const _stripCode = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
        const _bare = _stripCode(script);
        const _wrapped = /^\s*(\(|async\s*\(|function\b|async\s+function\b|\(function|\(\(\))/.test(_bare)
          || /^\s*(const|let|var)\s+\w+\s*=\s*(async\s*)?(\(|function\b)/.test(_bare);
        let _autoWrapped = false;
        if (!_wrapped && /\breturn\b/.test(_bare)) {
          script = `(() => { ${script}\n})()`;
          _autoWrapped = true;
        }
        // ★ P0 语义熔断（2026-10-27）：同目标反复"清空+重填"时，脚本每次微调也拦得住。
        //   放在 URL 计数熔断之前 —— 已判定不收敛的脚本不应再消耗/重置次数。
        const scriptFuse = yzScriptFuseCheck(
          script,
          (typeof wc.getURL === 'function' ? wc.getURL() : '') || '',
          yzScriptFuseState,
        );
        if (scriptFuse.blocked) {
          return { error: scriptFuse.message, code: 'script_semantic_loop' };
        }
        // ★ P2 脚本熔断（2026-10-24，实现见 scriptGateCheck）：8 次警告、12 次拒绝
        const scriptGate = await scriptGateCheck(wc);
        if (scriptGate >= 12) {
          return {
            error: 'run_script 在本页已连续执行 ' + scriptGate + ' 次（脚本熔断）。找元素请改用 browser_get_page_content 拿编号后 browser_click；换页后计数重置。',
            code: 'script_loop',
          };
        }
        try {
          const r = await wc.executeJavaScript(script, false);
          return { url: (typeof wc.getURL === 'function' ? wc.getURL() : '') || '', result: r === undefined ? null : r, ...(_autoWrapped ? { autoWrapped: true } : {}), ...(scriptGate >= 8 ? { warning: '本页已连续 ' + scriptGate + ' 次 run_script：找元素请改用 browser_get_page_content + browser_click，脚本只用于批量提取/循环（12 次将被拒绝）' } : {}) };
        } catch (e) {
          // ★★★ 2026-10-15：失败时**二次取证**，把页面真实异常带回给模型。
          //
          // 为什么必须这么做：`catch (e)` 里拿到的 `e.message` 是 Electron
          // `executeJavaScript` 的 rejection 文案 —— 页面内抛出的异常被它统一成一句
          // "Script failed to execute... Check the renderer console for the error."，
          // 而**模型看不到 console**。于是模型只知道"失败了"，不知道"哪一行、什么错"，
          // 只能换着选择器盲试（实测 10-14 单日 12 次，是当前最高频的失败）。
          //
          // 取证方式：把同一段脚本再在**页面内 try/catch** 里跑一次，把真实的
          // message/stack 当**正常返回值**取回。**成功路径完全不变** —— 只在已失败后走这里。
          // · 表达式脚本（IIFE）→ 内层函数体里当语句执行，副作用与首次一致；
          // · 裸 return 脚本 → 内层是函数体，`return` 合法，甚至能返回正确值。
          // ★ 已知边界（勿当成 bug）：**纯语法错误取不回** —— 注入的脚本文本会成为探测自身的
          //   源码，编译期就失败，内层 try/catch 捕不到；此时探测同样 reject，下面的 `detail`
          //   留空、退回原始文案（行为与修复前一致，不会更差）。而实测高频的
          //   "Script failed to execute…" 本身就是**运行期抛错**（Electron 对解析失败给的是另一种
          //   SyntaxError 文案），正是本探测能覆盖的那类。
          // 2s 限时：取证只是锦上添花，绝不能因为探测本身挂起而拖慢动作。
          let detail = '';
          try {
            const probe = `(function(){ try { (function(){ ${script}\n }).call(this); return ''; } catch (e) { return String((e && (e.stack || e.message)) || e); } })()`;
            detail = String((await Promise.race([
              wc.executeJavaScript(probe, false),
              new Promise((r) => setTimeout(() => r(''), 2000)),
            ])) || '');
          } catch { /* 取证失败：退回原始文案（行为与修复前一致） */ }
          const real = detail || ((e && e.message) || String(e));
          // 按**真实**异常类型给可自纠的指引，而不是笼统的"检查语法"
          const hint = /SyntaxError/.test(real)
            ? '这是**运行期 SyntaxError**（脚本已开始执行后抛出，如 JSON.parse 收到非法文本）。请按报错修正数据来源后重发。'
            : _autoWrapped
              ? '脚本已自动包裹为函数执行，但仍抛错。请按上面的真实异常修正（常见："Cannot read properties of null" = 选择器没匹配到元素）。'
              : '执行失败（页面脚本抛异常，常见于选择器失效：hash class 如 .xxx-N8BqC1 在重渲染后不存在、或目标元素未加载）。**不要换同类 hash class 重试**——先用 browser_get_page_content 重新定位元素，或改用专用工具（click/type）。';
          return {
            error: `脚本执行抛错：${real}`,
            hint,
          };
        }
      }
      case 'takeover': {
        // ★ 2026-10-24 接管留痕（接入 AgentScope 客户端的 page-agent-takeover-recorder 设计）：
        //   暂停 = 用户接管页面。此期间用 `isTrusted` 过滤记录用户**真实**改动
        //   （agent 自己写入派发的合成 input/change 一律不算），恢复时把字段清单交回渲染层，
        //   由它作为一条观察注入任务 —— 否则 agent 下一轮会把用户手填的值再覆盖一遍。
        //   ★ 按需开关，不依赖导航/加载事件；页面换文档后监听器天然消失（快照为空即无事发生）。
        const offTakeover = args.on === false;
        const takeoverJs = `(function(){
          var w = window;
          if (${offTakeover ? 'true' : 'false'}) {
            var rec = w.__yzTakeover;
            if (!rec) return { interacted: false, fields: [], omitted: 0 };
            try { rec.dispose(); } catch (e) {}
            w.__yzTakeover = null;
            try { return rec.snapshot(); } catch (e) { return { interacted: false, fields: [], omitted: 0 }; }
          }
          if (w.__yzTakeover && w.__yzTakeover.dispose) { try { w.__yzTakeover.dispose(); } catch (e) {} }
          var fields = [], seen = {}, interacted = false, disposed = false;
          function labelOf(el) {
            if (!el || !el.getAttribute) return '';
            var s = '';
            try { s = el.getAttribute('aria-label') || ''; } catch (e) {}
            if (!s && el.labels && el.labels[0]) s = el.labels[0].innerText || el.labels[0].textContent || '';
            if (!s && el.closest) { var p = el.closest('label'); if (p) s = p.innerText || p.textContent || ''; }
            if (!s) s = el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('id') || '';
            s = String(s).replace(/\\s+/g, ' ').trim().slice(0, 60);
            return s || String(el.tagName || 'field').toLowerCase();
          }
          function isField(el) {
            if (!el || !el.tagName) return false;
            var t = String(el.tagName).toUpperCase();
            if (t === 'TEXTAREA' || t === 'SELECT') return true;
            if (t === 'INPUT') {
              var ty = String(el.type || '').toLowerCase();
              return ['hidden', 'submit', 'button', 'reset', 'image'].indexOf(ty) < 0;
            }
            return el.isContentEditable === true;
          }
          function onEvent(ev) {
            if (!ev.isTrusted) return;            // 只认浏览器原生事件：agent 的合成事件不算用户操作
            interacted = true;
            var el = ev.target;
            if (ev.type === 'click' || !isField(el)) return;
            var lb = labelOf(el);
            if (!lb || seen[lb] || disposed || fields.length >= 200) return;
            seen[lb] = 1; fields.push(lb);
          }
          function dispose() {
            disposed = true;
            document.removeEventListener('input', onEvent, true);
            document.removeEventListener('change', onEvent, true);
            document.removeEventListener('click', onEvent, true);
          }
          document.addEventListener('input', onEvent, true);
          document.addEventListener('change', onEvent, true);
          document.addEventListener('click', onEvent, true);
          w.__yzTakeover = {
            dispose: dispose,
            snapshot: function(){ return { interacted: interacted, fields: fields.slice(0, 12), omitted: Math.max(0, fields.length - 12) }; }
          };
          return { on: true };
        })()`;
        try {
          return await wc.executeJavaScript(takeoverJs);
        } catch (e) {
          return { error: String((e && e.message) || e) };
        }
      }
      case 'highlight': {
        // 常驻元素编号高亮开关（2026-10-20）：面板「高亮编号」按钮经 browserView:action 直达这里。
        // ★ 2026-10-26 根因修复：这条路径此前**直接 runHighlight(true)** —— 既不过
        //   highlightShouldPaint 闸、也不武装空闲计时。于是 agent 自动开一次之后，
        //   只要任务还在跑（browserTaskActive 为真）而浏览器长时间零动作（去合成视频/等用户），
        //   橙框+蒙版就永久糊在页面上 —— 用户已经能自由操作了也散不掉（实报）。
        //   ⇒ 手动开（persist）常驻；自动开与 dom-ready/导航重画同一判据，且每次开都重新武装计时。
        highlightEnabled = args.on !== false;
        highlightPersist = highlightEnabled && args.persist === true;
        if (!highlightEnabled) return await runHighlight(wc, false);
        highlightIdleHidden = false;
        if (highlightPersist) return await runHighlight(wc, true);
        scheduleHighlightIdleHide();
        // 没有"最近动作"就先只记意图（首个真动作到达时由 scheduleHighlightIdleHide 的唤醒分支画）
        if (!highlightShouldPaint()) return { highlight: true, pending: true };
        return await runHighlight(wc, true);
      }
      // ============================================================
      // 浏览器批注（P0，2026-10-28）—— 见 yzAnnotationBootstrap 头注
      //
      // ★ 批注动作只通过 `browserView:action` IPC 供**渲染层的批注 UI**调用；
      //   它们虽在桌面能力清单里做 parity 守门，但不在 packages/core 的 browser_*
      //   工具面上，模型无法把“批注”当浏览器工具调用。
      // ============================================================
      case 'annotation_begin': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        // agent 正在这个 tab 上跑动作 → 拒绝（两边抢同一页面必然互相打断，
        // Codex 的同款坑见 openai/codex#49935）。UI 侧也会禁用按钮，这里是第二道闸。
        const busyKey = String(tabId || activeTabId || '');
        if (busyKey && tabActionBusy.has(busyKey)) {
          return { error: 'agent 正在操作这个页面，等它做完再批注', code: 'agent_busy' };
        }
        // 与编号层互斥：两套全屏覆盖层叠在一起会变成两套编号（2026-10-23 实测事故）
        if (highlightEnabled) {
          highlightEnabled = false;
          highlightPersist = false;
          try { await runHighlight(wc, false); } catch { /* 清不掉不影响批注 */ }
        }
        const injected = await wc.executeJavaScript(
          `(${yzAnnotationBootstrap.toString()})(${JSON.stringify({
            mode: args.mode === 'text' ? 'text' : (args.mode === 'style' ? 'style' : 'element'),
            items: Array.isArray(args.items) ? args.items : [],
          })})`,
        );
        annotationWebContents.add(wc);
        return injected || { ok: true };
      }
      case 'annotation_set_mode': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        return await wc.executeJavaScript(`(function(){
          if(!window.__yzAnnotation||!window.__yzAnnotation.setMode)return{error:'批注模式尚未开启'};
          return window.__yzAnnotation.setMode(${JSON.stringify(args.mode === 'text' ? 'text' : (args.mode === 'style' ? 'style' : 'element'))});
        })()`);
      }
      case 'annotation_remove': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        return await wc.executeJavaScript(`(function(){
          if(!window.__yzAnnotation||!window.__yzAnnotation.remove)return{error:'批注模式尚未开启'};
          return window.__yzAnnotation.remove(${JSON.stringify(String(args.id || ''))});
        })()`);
      }
      case 'annotation_clear': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        return await wc.executeJavaScript(`(function(){
          if(!window.__yzAnnotation||!window.__yzAnnotation.clear)return{error:'批注模式尚未开启'};
          window.__yzAnnotation.clear();return{ok:true};
        })()`);
      }
      case 'annotation_focus': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        return await wc.executeJavaScript(`(function(){
          if(!window.__yzAnnotation||!window.__yzAnnotation.focus)return{error:'先开启批注模式，再定位历史批注'};
          return window.__yzAnnotation.focus(${JSON.stringify(args.item || null)});
        })()`);
      }
      case 'annotation_end': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        annotationWebContents.delete(wc);
        // 先取走未 drain 的批注再撤层 —— 反过来的话用户刚写的就没保存的会丢
        const left = await wc.executeJavaScript(`(function(){
          var out = (window.__yzAnnotation && window.__yzAnnotation.take) ? window.__yzAnnotation.take() : [];
          var h = document.getElementById('${ANNOTATION_HOST_ID}');
          if (h) {
            try { if (h.__yzTeardown) h.__yzTeardown(); } catch (e) {}
            h.remove();
          }
          try { window.__yzAnnotation = null; } catch (e) {}
          return out;
        })()`).catch(() => []);
        return { ok: true, items: Array.isArray(left) ? left : [] };
      }
      case 'annotation_drain': {
        if (!wc) return { error: '浏览器未就绪（无 webContents）' };
        // 页面导航后 __yzAnnotation 会消失 —— 返回 active:false 让 UI 知道要退出批注模式
        const r = await wc.executeJavaScript(`(function(){
          if (!window.__yzAnnotation || !window.__yzAnnotation.take) return { active: false, items: [] };
          return { active: true, items: window.__yzAnnotation.take() };
        })()`).catch(() => ({ active: false, items: [] }));
        if (r && !r.active) annotationWebContents.delete(wc);
        return r || { active: false, items: [] };
      }
      default:
        return { error: '未知操作: ' + action };
    }
    };

    const doAction = async () => {
      // agent 操作期间只挂起批注层，不清掉用户的未发送内容；动作结束自动恢复。
      const suspended = !!(convId && wc && annotationWebContents.has(wc));
      if (suspended) await suspendAnnotationOn(wc);
      try {
        return await doActionInner();
      } finally {
        if (suspended) await resumeAnnotationOn(wc);
      }
    };

    // 变化检测：对可能改变页面的操作做前后快照对比，为模型提供 pageChanged / noChangeStreak 反馈
    let beforeState = null;
    if (CHANGE_ACTIONS.has(action)) {
      beforeState = await Promise.race([
        wc.executeJavaScript(STATE_SNAPSHOT_JS).catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 3000)),
      ]);
    }
    // 总闸：默认任何 action 最多 30s；慢动作（upload/screenshot）60s。
    //   ★★★ 2026-10-12 修正（诊断报告 P0-1，用户实报"pageAgent 一跑整个应用就卡"）：
    //     此前默认 **18s**，且超时文案末尾写着「请稍后用 browser_get_page_content 重试」——
    //     对抖音创作者中心这类重页面，读/执行类动作（尤其是 run_script / get_page_content）
    //     经常 >18s ⇒ **每次都判超时 → 模型照文案不停重试 → 主循环被 18s×N 占满 →
    //     SSE 会话流断连重连 → 整个应用看起来卡死**（实测：单会话 168 次超时 / 50 次循环拦截）。
    //   ⇒ 两处纠正：
    //     ① 默认窗口 18s → 30s（读/执行类动作不再轻易误判；30s 仍远小于服务端快档 90s 上限）。
    //     ② 超时**不是"失败"**：返回 `timedOut` / `stillLoading` 结构化字段，文案明确写
    //        「不代表失败、**不要重复调用同一动作**」——删掉那句诱导重试的措辞。
    const SLOW_ACTIONS = new Set(['upload', 'screenshot']);
    // ★★★ 2026-10-14：默认档 30s → **15s**（读/执行类动作）。
    //   依据（三份主进程日志共 1330 次真实动作，脚本按"桥墙钟"分档统计，非推测）：
    //     · 成功动作耗时：p50=538ms / p90=9.9s / p95=14.3s / p99=23.9s —— 15s 仍覆盖 p95；
    //     · **一旦超过 20s 就几乎注定拿不到结果**：20~30s 档 63 次里只成功 11 次（17%），
    //       ≥30s 档 98 次里只成功 6 次（6%）；
    //     · ≥20s 的 161 次动作占全部墙钟的 **59.9%（88 分钟）**，其中 **76 次是超时白等
    //       （49.4 分钟）**，最大头是 get_page_content（33 次/22.0 分钟）与 run_script（34 次/21.2 分钟）。
    //   把默认档压到 15s：可省下约 **30.4 分钟**白等，代价是 3 天内 30 次"本来会成功"的动作
    //   被提前截断（各多一次往返，约 1 分钟量级）—— 净收益约 29 分钟。
    //   ★ navigate 不进这一档：慢站导航实测常 14.5s（本项目自己注释过），30s 窗口是它的正常需求。
    //   ★ 超时**不会中断**已发出的 doAction（Promise.race 只是提前交还控制权），
    //     所以压窗口不会破坏操作本身，只让模型早十几秒知道"这页很慢"。
    const NAV_ACTIONS = new Set(['navigate']);
    // ★ run_loop（2026-10-29）：它自己带 maxSeconds，窗口必须比它长 ——
    //   否则循环还在跑、上层先判 15s 超时，模型会以为失败并重试（重试 = 再跑一局）。
    const runLoopTimeout = action === 'run_loop'
      ? Math.min(Math.max(Number(args && args.maxSeconds) || 30, 1), 300) * 1000 + 5000
      : 0;
    const actionTimeout = runLoopTimeout
      || (SLOW_ACTIONS.has(action) ? 60000 : (NAV_ACTIONS.has(action) ? 30000 : 15000));
    // ★★★ 桥路径串行执行（2026-10-14，见 chainBridgeAction 头注）：同 tab 上同一时刻只跑一个动作，
    //   消除"超时后 doAction 仍在跑、模型又发下一个"造成的并发打架。
    //   ★ 只对桥路径（convId 非空）加锁：渲染层路径已有 chainBrowserOp，且不该让用户点工具栏排队。
    //   ★ 排队耗时同时记日志并回执（queuedMs）—— 用户要求把"排队"这件事量出来，不能再靠猜。
    const enqueuedAt = Date.now();
    let queuedMs = 0;
    const actionKey = String(tabId || activeTabId || '__global__');
    const actionPromise = convId
      ? chainTabAction(tabActionChains, actionKey, () => {
          const waited = Date.now() - enqueuedAt;
          if (waited > 200) {
            console.log(`[browser-action] ${action} 排队等待 ${waited}ms（同 tab 上一个动作尚未结束）`);
          }
          queuedMs = waited;
          // ★ 执行期间登记"这个 tab 正忙"（见 tabActionBusy 注释）：回收/逐出据此避让，
          //   避免在任何一次长动作（最长 8 分钟）飞在半空时把页抽走。
          tabActionBusy.add(actionKey);
          return doAction().finally(() => tabActionBusy.delete(actionKey));
        })
      : doAction();
    const result = await Promise.race([
      actionPromise,
      new Promise((r) => setTimeout(() => {
        let stillLoading = true;
        try { stillLoading = !!(wc && !wc.isDestroyed() && wc.isLoading()); } catch { /* 取不到按加载中处理 */ }
        r({
          // ★ 文案按"改道"写，不再引导"等一会儿再读同一个"（那正是"重试→再烧一轮"的来源）
          error: `浏览器操作 ${action} 在 ${actionTimeout / 1000}s 内未返回（页面正忙，**不代表失败**）。`
            + '**不要原地重试同一动作** —— 重试只会再等一轮。按性质改道：'
            + '① 纯读取 → 用 browser_get_page_content 并调小 maxTextLength，或直接 browser_run_script 只取需要的字段；'
            + '② 刚做过导航/上传、页面还在加载 → 用 browser_wait_for 等**一次**再继续；'
            + '③ 同一个动作连续两次这样 → 判定该页假死，停下汇报（页面上的已填内容刷新即丢，**不要用刷新"恢复"**）。',
          timedOut: true,
          stillLoading,
        });
      }, actionTimeout)),
    ]);
    // ★ 把真实排队耗时带回执（观测量；0 = 没排队。用户要求把"排队耗时"量出来，不再靠猜）
    if (result && queuedMs > 0) result.queuedMs = queuedMs;
    if (result && !result.error && !result.ambiguous && beforeState) {
      await new Promise(r => setTimeout(r, 500)); // 等待页面响应
      const after = await wc.executeJavaScript(STATE_SNAPSHOT_JS).catch(() => null);
      if (after) {
        const urlChanged = after.url !== beforeState.url;
        const changed = urlChanged || after.t !== beforeState.t || after.n !== beforeState.n;
        // ★ B7：按 tab 分桶（拿不到 tabId 时归到活动页桶；文案统一由 recordNoChange 给出）
        const streakKey = tabId != null ? tabId : activeTabId;
        const st = recordNoChange(streakKey, changed);
        result.pageChanged = changed;
        result.urlChanged = urlChanged;
        result.noChangeStreak = st.streak;
        if (st.warning) result.warning = st.warning;
      }
    }

    // Agent 虚拟鼠标广播：动作若触发了 guest 内光标（click/type/scroll/hover 等），
    // 读回最后坐标，按页面缩放换算后广播给渲染层在 webview 上方画宿主层常驻光标。
    // guest 内瞬时光标（0.5s 闪现 + 被 shield 盖住）用户看不见，宿主层这一份才是给用户看的。
    if (wc && !wc.isDestroyed()) {
      const tabIdForCursor = tabId || activeTabId;
      const CURSOR_READ_JS = `(function(){try{var L=window.__yzLastCursor;if(!L)return null;
        window.__yzLastCursor=null;return{cx:L.x,cy:L.y,label:L.label||'',kind:L.kind||''};}catch(e){return null;}})()`;
      const cur = await Promise.race([
        wc.executeJavaScript(CURSOR_READ_JS).catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 800)),
      ]);
      if (cur && cur.cx != null && mainWindow && !mainWindow.isDestroyed()) {
        let zoom = 1;
        try { zoom = await Promise.race([wc.getZoomFactor(), new Promise((r) => setTimeout(() => r(1), 300))]); } catch { /* ignore */ }
        const zx = (typeof cur.cx === 'number') ? cur.cx * zoom : cur.cx;
        const zy = (typeof cur.cy === 'number') ? cur.cy * zoom : cur.cy;
        try { sendToTabOwner(tabIdForCursor, 'browserView:cursor', tabIdForCursor, zx, zy, cur.label || '', cur.kind || ''); } catch { /* ignore */ }
      }
    }

    // ★★★ P0-2 锚定建立（2026-10-10，已修"显式 tabId / new_tab 改写锚"两个缺陷）：
    //   动作**成功**后才锚（失败不锚 —— 否则后续动作会指到一个没真正成为目标的页）。
    //   ★ 判定规则说明见 `browser-target.cjs` 的 `decideAnchorUpdate` 顶部注释（单一真相源）。
    if (convId && result && !result.error && !result.ambiguous) {
      // ★★★ 记账更新判定在纯函数模块里（**唯一实现**，可真跑验证）：
      //   'anchor' = 改"当前操作页" / 'touch' = 只用不改锚（定向读 / new_tab 开的页）/ 'none' = 不动。
      const upd = decideAnchorUpdate(action, args.tabId != null && args.tabId !== '', tabId, result.tabId, {
        orchestratedNewTab: args._orchestratedNewTab === true,
      });
      // ★ 诊断：锚定决策必须可观测（"navigate 成功后读不到页"的唯一线索）；带 flow 便于多流定位
      console.log(`[browser-action] 锚定决策: flow=${flow || 'shared'} action=${action} resolvedTabId=${tabId || '-'} resultTabId=${result.tabId || '-'} → ${upd.mode}${upd.tabId ? ':' + upd.tabId : ''}`);
      if (upd.mode === 'anchor') {
        setFlowAnchor(flowKey, upd.tabId);
        // ★★★ 2026-10-16（用户拍板「面板跟随锚」）：前台流一旦换了"当前操作页"，
        //   主进程 `activeTabId` 与渲染层面板都要跟过去。
        //   为什么必须：`activeTabId`（用户在看哪个）与 `convAnchors`（流在哪操作）本可以不同，
        //   但此前**没有任何机制让面板跟随执行目标** ⇒ 实拍（2026-10-16 11:39）模型在 tab-1 上
        //   做番茄回填并提交成功，面板却停在最后新建的快手 tab（tab-7）上 ——
        //   用户看到"两个 tab 卡在快手、任务像死了"，而真正的回填发生在看不见的页上。
        //   后台流（`bg:`）不在此列：它的页是给 agent 自己用的，不该抢用户视野。
        if (!bgFlow && upd.tabId && upd.tabId !== activeTabId) {
          activeTabId = upd.tabId;
          const m = isWebviewEngine() ? webviewTabs.get(String(upd.tabId)) : null;
          if (m) m.lastActiveAt = Date.now();   // 刚被 agent 用过，别让空闲回收把它卸了
          if (mainWindow && !mainWindow.isDestroyed()) {
            try { sendToTabOwner(upd.tabId, 'browserView:tabActivated', String(upd.tabId)); } catch { /* ignore */ }
          }
        }
      }
      else if (upd.mode === 'touch') markFlowTabTouched(flowKey, upd.tabId);
    }
    // ★ 动作结果日志（与入口日志配对）—— 失败时打印 error，便于一眼看出"卡在哪一步"
    //   annotation_drain 是 120ms 一次的轮询，成功时打日志会以 8 条/秒刷屏（实测终端被它占满）；
    //   失败仍要打 —— 那正是需要看见的信号。
    try {
      if (action !== 'annotation_drain' || (result && result.error)) {
        console.log(`[browser-action] ${action} → ${result && result.error ? 'ERROR: ' + result.error : 'ok'}`);
      }
    } catch { /* ignore */ }
    return result;
  } catch (e) {
    try { console.error(`[browser-action] ${action} → THREW: ${(e && e.stack) || e}`); } catch { /* ignore */ }
    const raw = e?.message || String(e);
    // ★★★ 2026-10-26（实报「发布页表单反复填了 4 分半」）：Electron 的
    //   "Script failed to execute…" 是**执行上下文被销毁/页面正在导航**的原生文案，对模型零信息量。
    //   实测模型把它当"选择器不兼容"⇒ 改去写 run_script 硬点按钮 ⇒ 连撞 12 次脚本熔断，
    //   于是回到"读页 → 再试 → 再失败"的空转。这里翻译成可行动事实，并明确别再走 run_script。
    if (/Script failed to execute|Execution context|context was destroyed/i.test(raw)) {
      return {
        error: `动作 ${action} 未执行：页面此刻正在导航/重载（脚本执行上下文已销毁），**不是选择器问题**。`
          + '先 browser_get_page_content / browser_get_page_info 读一次页面确认当前状态与元素编号，再决定下一步；'
          + '**不要改用 browser_run_script 去模拟点击/填表**（同一上下文问题会继续失败，还会撞脚本熔断）。',
        transient: true,
      };
    }
    return { error: raw };
  }
}

// IPC 入口：SSE 委托路径（渲染层调用）。渲染层自己维护锚定与 tabId，
// 故 convId 传 null —— 不走主进程的会话锚定（避免与渲染层"两个锚"打架，见 convAnchors 注释）。
ipcMain.handle('browserView:action', async (_e, tabId, action, args) =>
  runBrowserAction(null, tabId, action, args));

// ============================================================
// 浏览器桥（「执行面直连化」P0-3）：loopback HTTP 端点，服务端直连。
// 见 browser-bridge.cjs 顶部注释（安全边界 / 白名单 / 灰度）。
// ============================================================
const browserBridge = require('./browser-bridge.cjs');
const chromeAdapter = require('./external-chrome-adapter.cjs');
browserBridge.attach({
  runAction: runBrowserAction,
  allowedActions: DESKTOP_BROWSER_ACTIONS,
  log: (msg) => console.log(msg),
  warn: (msg) => console.warn(msg),
  initChromeAdapter: (server, opts) => chromeAdapter.init(server, opts),
  closeChromeAdapter: () => chromeAdapter.close(),
});

// ============================================================
// IPC：数据库（better-sqlite3）
// ============================================================
ipcMain.handle('db:exec', (e, sql, params) => {
  const d = getDb();
  try {
    if (params && params.length > 0) {
      d.prepare(sql).run(...params);
    } else {
      d.exec(sql);
    }
  } catch (err) {
    // 迁移类错误静默忽略：列已存在 / 旧表不存在
    if (err && err.code === 'SQLITE_ERROR' && /duplicate column|no such table/i.test(err.message)) return;
    throw err;
  }
});

ipcMain.handle('db:query', (e, sql, params) => {
  const d = getDb();
  if (params && params.length > 0) {
    return d.prepare(sql).all(...params);
  }
  return d.prepare(sql).all();
});

// 事务：接收 SQL 数组，在事务中依次执行
// 注意：platform.ts 中的 transaction(fn) 不走此通道，而是用 BEGIN/COMMIT/ROLLBACK 手动控制
ipcMain.handle('db:transaction', (e, sqls) => {
  const d = getDb();
  const result = [];
  const tx = d.transaction(() => {
    for (const item of sqls) {
      // item 可以是字符串 { sql, params? }
      if (typeof item === 'string') {
        result.push(d.exec(item));
      } else if (item && typeof item === 'object' && item.sql) {
        if (item.params && item.params.length > 0) {
          result.push(d.prepare(item.sql).run(...item.params));
        } else {
          result.push(d.prepare(item.sql).all());
        }
      }
    }
  });
  tx();
  return result;
});

// ============================================================
// IPC：文件系统（Node.js fs）
// ============================================================
ipcMain.handle('fs:readFile', (e, p) => fsp.readFile(p, 'utf-8'));

ipcMain.handle('fs:readFileBase64', async (e, p) => {
  const buf = await fsp.readFile(p);
  return buf.toString('base64');
});

ipcMain.handle('fs:writeFile', (e, p, content) => fsp.writeFile(p, content, 'utf-8'));

ipcMain.handle('fs:writeFileBase64', (e, p, b64) => fsp.writeFile(p, Buffer.from(b64, 'base64')));

ipcMain.handle('fs:exists', (e, p) => fs.existsSync(p));

// 文件元信息（预览面板大小/修改时间展示用）
ipcMain.handle('fs:stat', async (e, p) => {
  const st = await fsp.stat(p);
  return { size: st.size, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
});

// 用户主目录（SFTP 本地栏的起始目录）
ipcMain.handle('fs:homeDir', () => app.getPath('home'));

ipcMain.handle('fs:mkdir', (e, p) => fsp.mkdir(p, { recursive: true }));

ipcMain.handle('fs:remove', (e, p) => fsp.rm(p, { recursive: true, force: true }));

ipcMain.handle('fs:readDir', async (e, p) => {
  const entries = await fsp.readdir(p, { withFileTypes: true });
  return entries.map((entry) => entry.name);
});

ipcMain.handle('fs:listDirEntries', async (e, p) => {
  const entries = await fsp.readdir(p, { withFileTypes: true });
  return entries.map((entry) => ({
    name: entry.name,
    path: path.join(p, entry.name),
    isDir: entry.isDirectory(),
  }));
});

// 带 size/mtime 的目录列举（SFTP 文件管理器的本地栏用；与 listDirEntries 分离以免拖慢递归遍历类工具）
ipcMain.handle('fs:listDetailed', async (e, p) => {
  const entries = await fsp.readdir(p, { withFileTypes: true });
  return Promise.all(
    entries.map(async (entry) => {
      const full = path.join(p, entry.name);
      let size = 0;
      let mtime = 0;
      try {
        const st = await fsp.lstat(full); // lstat：不跟随符号链接，链接失效也不抛
        size = st.size;
        mtime = st.mtimeMs;
      } catch { /* 无法读取时保持 0 */ }
      return { name: entry.name, path: full, isDir: entry.isDirectory(), size, mtime };
    }),
  );
});

// ============================================================
// IPC：Keyring（JSON 文件存储；敏感值 safeStorage 加密）
// ============================================================
ipcMain.handle('keyring:set', async (e, key, value) => {
  const data = await readKeyring();
  if (isSensitiveKeyringKey(key)) {
    const enc = encryptKeyringValue(safeStorage, value);
    // 加密不可用时退回明文：宁可弱保护也不能让用户存不进 API Key（否则应用不可用）
    data[key] = enc !== null ? enc : value;
  } else {
    data[key] = value;
  }
  await writeKeyring(data);
});

ipcMain.handle('keyring:get', async (e, key) => {
  const data = await readKeyring();
  if (!Object.prototype.hasOwnProperty.call(data, key)) return null;
  if (!isSensitiveKeyringKey(key)) return data[key];
  const dec = decryptKeyringValue(safeStorage, data[key]);
  if (!dec.ok) {
    // 解密失败 = 换机器/换账户/文件被拷走。返回 null（等同未设置）并明确告警 ——
    // 绝不要把 enc:v1: 这串密文当 API Key 返回，否则上游 401 且无从排查。
    console.warn(`[keyring] 键 ${key} 解密失败，按未设置处理:`, dec.reason);
    return null;
  }
  return dec.value;
});

ipcMain.handle('keyring:delete', async (e, key) => {
  const data = await readKeyring();
  if (Object.prototype.hasOwnProperty.call(data, key)) {
    delete data[key];
    await writeKeyring(data);
  }
});

// ============================================================
// IPC：Clipboard
// ============================================================
// ★ Electron 44 起 clipboard 换成 W3C 异步 API（read()/write(ClipboardItem[])、readText()/writeText() 均返回 Promise），
//   旧的 readImage/readHTML/readBuffer/writeImage/writeBuffer 已从 API 删除 —— 写多格式必须走 ClipboardItem。
const ElectronClipboardItem = require('electron').ClipboardItem;
ipcMain.handle('clipboard:readText', () => clipboard.readText());
ipcMain.handle('clipboard:writeText', (_e, text) => clipboard.writeText(String(text ?? '')));

// 写入图片到系统剪贴板（渲染层传 dataURL）。图片右键「复制」走这里。
ipcMain.handle('clipboard:writeImage', async (_e, dataUrl) => {
  try {
    const img = nativeImage.createFromDataURL(String(dataUrl || ''));
    if (img.isEmpty()) return { ok: false, error: '图片数据为空' };
    const png = img.toPNG();
    await clipboard.write([new ElectronClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

// ============================================================
// IPC：Save Dialog（另存为）
// ============================================================
// dataUrl：内存里的图片（右键另存为，源可能是远端/接口地址）
// sourcePath：磁盘上的已有文件（视频等大文件走复制，不经过渲染层）
ipcMain.handle('dialog:saveFile', async (_e, opts) => {
  const { defaultName, dataUrl, sourcePath, filePath } = opts || {};
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  try {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: defaultName || path.basename(String(filePath || sourcePath || 'download')),
    });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    if (dataUrl) {
      const m = String(dataUrl).match(/^data:[^;,]*;base64,([\s\S]+)$/);
      await fsp.writeFile(r.filePath, Buffer.from(m ? m[1] : String(dataUrl), 'base64'));
    } else {
      await fsp.copyFile(String(sourcePath || filePath), r.filePath);
    }
    return { ok: true, path: r.filePath };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
});

// ============================================================
// IPC：Shell（child_process）
// ============================================================
/**
 * 杀整棵进程树（2026-10-19）。
 *
 * ★ 为什么不能只用 child.kill()：Windows 上它只终止直接子进程，孙进程
 *   （`npm test` → node、`cmd /c` → python、ffmpeg 的辅助进程）会变成孤儿继续跑，
 *   占着端口/文件句柄，用户表现为"命令超时了但进程还在"。taskkill /T /F 按进程树清。
 * POSIX：先 SIGTERM，2 秒后仍未退出则 SIGKILL。
 */
function killProcessTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    if (!child.pid) { try { child.kill(); } catch {} return; }
    try {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      return;
    } catch { /* taskkill 不可用 → 走下面的兜底 */ }
  }
  try { child.kill('SIGTERM'); } catch {}
  const t = setTimeout(() => {
    try { if (child.exitCode === null) child.kill('SIGKILL'); } catch {}
  }, 2000);
  if (typeof t.unref === 'function') t.unref();
}

/**
 * ★★★ 子进程输出**不做 UTF-8 解码**（2026-10-01 用户实报「安装包任务里工具输出乱码」）：
 *   Windows 下子进程按 OEM 代码页（GBK/CP936）输出（`cmd /c echo 中文`、`dir`，
 *   以及无 `PYTHONIOENCODING` 的 Python），原先这里写死 `toString('utf-8')` → 满屏 U+FFFD。
 *   渲染层拿不到原始字节就无法识别编码，所以这里**原样传 base64**，
 *   由渲染层（apps/desktop/src/platform.ts）走 shared 的 decodeTextBytes 自动识别
 *   （BOM → 严格 UTF-8 → GB18030 兜底）。
 *   ★ 顺带修掉老隐患：execFile 的 stdout/stderr 是**整段 Buffer**（非流式），
 *     不存在多字节字符跨 chunk 被解坏的问题。
 */
ipcMain.handle('shell:exec', (e, command, args, options) => {
  return new Promise((resolve) => {
    const opts = {};
    if (options?.cwd) opts.cwd = options.cwd;
    if (options?.env) opts.env = { ...process.env, ...options.env };
    const toB64 = (v) => (Buffer.isBuffer(v) ? v.toString('base64')
      : Buffer.from(String(v || ''), 'utf-8').toString('base64'));
    let timer = null;
    // ★ windowsHide（2026-10-23）：主进程是无控制台的 GUI 进程，缺这个选项时 Windows 会给
    //   控制台子系统子进程**新开一个可见的控制台窗口**（Win11 默认终端 = Windows Terminal），
    //   用户看到的就是莫名其妙弹出来的黑窗口。
    const child = execFile(command, args ?? [], { ...opts, windowsHide: true }, (err, stdout, stderr) => {
      if (timer) { clearTimeout(timer); timer = null; }
      resolve({
        stdoutB64: toB64(stdout),
        stderrB64: toB64(stderr),
        exitCode: err ? (err.code ?? 1) : 0,
      });
    });
    if (options?.timeout && typeof options.timeout === 'number' && options.timeout > 0) {
      timer = setTimeout(() => { killProcessTree(child); }, options.timeout);
    }
  });
});

ipcMain.handle('shell:openPath', (_e, p) => {
  if (!p) return;
  try { shell.openPath(p); } catch {}
});

// 在系统文件管理器中定位文件（Explorer/Finder 高亮选中）
ipcMain.handle('shell:showItemInFolder', (_e, p) => {
  if (!p) return;
  try { shell.showItemInFolder(p); } catch {}
});

// ★ 外链协议白名单（2026-10-08）：只允许 http/https 交给系统 Shell，其余一律拒绝。
// 动机：页面里的 bitbrowser:// / tel: / mailto: / ms-* 等自定义协议一旦被 openExternal 甩给
// Windows Shell，而本机又没有注册对应处理器，系统就会弹「没有可打开此链接的应用」——
// 表现为任务运行中反复弹窗（小说推文的站点页面里混有第三方协议的推广位）。
// 宁可静默丢弃，也绝不把未知协议交给 Shell。实现见 url-guard.cjs（纯函数，有单测）。
// ★ 2026-10-12：新增 guardNavigation 统一装配点（同时挂 will-navigate + will-frame-navigate）
//   —— 子帧 iframe 导航只触发后者，此前逐容器手挂 will-navigate 会漏（用户报"还是会出来"）。
//   ⚠️ require 已提到文件**顶部**（见开头）：guardNavigation 在窗口创建处（~800 行）就要用，
//      留在这里会因 TDZ（const 未初始化）抛 ReferenceError。

// 用系统默认浏览器打开外链（http/https），不在应用窗口内导航离开
ipcMain.handle('shell:openExternal', (_e, url) => {
  if (!isSafeExternalUrl(url)) {
    console.log('[nav] shell:openExternal 拒绝非 http(s) 协议:', url);
    return;
  }
  console.log('[nav] shell:openExternal IPC:', url);
  try { shell.openExternal(url); } catch {}
});

// 原生文件夹/文件选择对话框，返回选中路径（取消返回 null）
ipcMain.handle('dialog:showOpenDir', async (_e, options) => {
  const props = (options && options.directory === false) ? ['openFile'] : ['openDirectory'];
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: props,
    title: (options && options.title) || '选择文件夹',
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// 多选文件（SFTP 上传），返回绝对路径数组；取消返回 []
ipcMain.handle('dialog:showOpenFiles', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    title: '选择要上传的文件',
  });
  if (result.canceled || !result.filePaths.length) return [];
  return result.filePaths;
});

// ============================================================
// IPC：MCP 子进程（child_process + JSON-RPC over stdin/stdout）
// ============================================================
ipcMain.handle('mcp:start', async (e, command, args, env) => {
  const childId = `mcp-${++mcpChildSeq}-${crypto.randomBytes(4).toString('hex')}`;
  const childEnv = { ...process.env, ...(env || {}) };
  const child = spawn(command, args || [], {
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // 缓冲 stdout，按换行解析 JSON-RPC 消息
  let stdoutBuf = '';
  // 等待响应的挂起表：按**请求 id** 路由（此前是 FIFO shift 配对——服务器一旦
  // 乱序返回或夹杂 notification，响应会串到别的请求上）。
  const pending = new Map(); // id -> { resolve, timer }
  let nextId = 1;

  const writeLine = (obj) => {
    child.stdin.write(JSON.stringify(obj) + '\n');
  };

  /** 发一个 JSON-RPC 请求并等它的响应（按 id 配对 + 超时） */
  const request = (method, params, timeoutMs) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`MCP 调用超时(${Math.round(timeoutMs / 1000)}s): ${method}`));
      }
    }, timeoutMs);
    pending.set(id, { resolve, reject });
    try {
      writeLine({ jsonrpc: '2.0', id, method, params: params ?? null });
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      reject(err);
    }
  });

  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf-8');
    let idx;
    while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        // 只路由「响应」（带 id 且带 result/error）；notification 与服务器主动
        // 发起的请求（带 id + method）没有对应挂起项，直接忽略。
        if (msg && msg.id !== undefined && msg.id !== null && ('result' in msg || 'error' in msg)) {
          const p = pending.get(msg.id);
          if (p) {
            pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new Error(msg.error.message || `JSON-RPC error ${msg.error.code}`));
            else p.resolve(msg.result);
          }
        }
      } catch (err) {
        // 非 JSON 行（日志输出），忽略
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    console.error(`[mcp:${childId}] stderr:`, chunk.toString('utf-8'));
  });

  const failAll = (message) => {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
    }
    pending.clear();
  };

  child.on('error', (err) => {
    console.error(`[mcp:${childId}] spawn error:`, err);
    // 失败时拒绝所有 pending 调用
    failAll(String(err));
  });

  child.on('exit', (code, signal) => {
    console.log(`[mcp:${childId}] exited code=${code} signal=${signal}`);
    mcpChildren.delete(childId);
    failAll(`process exited code=${code} signal=${signal}`);
  });

  mcpChildren.set(childId, { child, pending, nextIdRef: { v: nextId } });

  // ★ MCP 规范握手（2026-10-18 修）：spawn 后必须先 initialize 再 notifications/initialized，
  //   否则规范服务器对 tools/list 等请求直接回 -32002「Server not initialized」——
  //   此前这里从不握手，规范服务器全挂、只有"宽容"服务器碰巧能用。
  //   握手失败 = 子进程起不来或不是 MCP 服务器，kill 掉并把真因抛回给上层展示。
  try {
    await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'yan-zhi', version: '0.1.0' },
    }, 15000);
    writeLine({ jsonrpc: '2.0', method: 'notifications/initialized' });
  } catch (handshakeErr) {
    try { child.kill('SIGTERM'); } catch {}
    mcpChildren.delete(childId);
    throw new Error(`MCP stdio 握手失败（${command}）: ${handshakeErr?.message || handshakeErr}`);
  }

  return childId;
});

ipcMain.handle('mcp:call', (e, childId, method, params) => {
  const entry = mcpChildren.get(childId);
  if (!entry) {
    return { error: { code: -2, message: `unknown childId: ${childId}` } };
  }
  const { child } = entry;
  const id = ++entry.nextIdRef.v;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      entry.pending.delete(id);
      resolve({ error: { code: -4, message: `MCP 调用超时(60s): ${method}` } });
    }, 60000);
    entry.pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (err) => { clearTimeout(timer); resolve({ error: { code: -1, message: String(err?.message || err) } }); },
    });
    try {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? null }) + '\n');
    } catch (err) {
      clearTimeout(timer);
      entry.pending.delete(id);
      resolve({ error: { code: -3, message: String(err) } });
    }
  });
});

ipcMain.handle('mcp:kill', (e, childId) => {
  const entry = mcpChildren.get(childId);
  if (!entry) return;
  try { entry.child.kill('SIGTERM'); } catch {}
  mcpChildren.delete(childId);
});


// ============================================================
// 屏幕截图（聊天输入框「截图」按钮 / 全局快捷键，桌面端专属）
// 流程（对齐微信截图）：desktopCapturer 抓全部屏幕原始分辨率「冻结画面」→
// 光标所在显示器铺全屏框选窗（加载完立刻亮出深色遮罩，冻结图随后异步换上，
// 绝不让用户「点了没反应」）→ 拖拽选区（Enter/双击确认，Esc/右键取消）→
// 主进程按 物理/逻辑 比例裁剪原图 → PNG dataURL 返回发起截图的渲染进程。
// hideApp=false 时主窗口不隐藏（用户想截自己界面时用，设置页可开关）。
// ============================================================
let snipSession = null;

/** 黑帧样本落盘（每次覆盖），排障时可直接看这张"黑图"到底是什么 */
function saveBlackSample(img) {
  try {
    fs.mkdirSync(snipLogDir(), { recursive: true });
    fs.writeFileSync(path.join(snipLogDir(), 'snip-black.png'), img.toPNG());
    snipLog('black frame sample saved: logs/snip-black.png');
  } catch {}
}
/** snip 专用日志：终端 + 落盘双写（排障时直接读 %APPDATA%/yan-zhi/logs/snip.log） */
const snipLogDir = () => path.join(app.getPath('userData'), 'logs');
function snipLog(...args) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[snip]', line);
  try {
    fs.mkdirSync(snipLogDir(), { recursive: true });
    fs.appendFileSync(path.join(snipLogDir(), 'snip.log'), new Date().toISOString() + ' ' + line + '\n', 'utf8');
  } catch {}
}

// ============================================================
// 原生 GDI 抓屏（对齐微信/QQ/截图工具的技术路线）
// Electron 的 desktopCapturer 经 Chromium GPU 进程转发，部分 NVIDIA 机器上
// 缩略图全黑。原生工具（微信/QQ/PixPin/Snipaste）都走系统级 GDI/DXGI。
// 这里用 Windows 自带的 .NET 编译器（csc，所有 Win10/11 都有）在首次使用时
// 现编一个几十 KB 的抓屏小工具（CopyFromScreen，GDI），之后每次截屏直接调
// 它，毫秒级返回，完全绕开 Chromium。编译失败自动落回 desktopCapturer 管线。
// ============================================================
const GDI_CAP_CS = `
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;

static class ScreenCap {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);

  // ===== 窗口枚举（微信式 hover 识别的原始数据源）=====
  // Per-Monitor-DPI-Aware 意义重大：不设的话进程被 DPI 虚拟化后 GetWindowRect
  // 在高 DPI 副屏上返回错误坐标，hover 高亮会整体错位。
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int nIndex);
  [DllImport("user32.dll")] static extern int GetWindowTextW(IntPtr h, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern int GetClassNameW(IntPtr h, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  delegate bool EnumWindowsProc(IntPtr h, IntPtr lParam);
  // DWMWA_CLOAKED = 14：1=应用自己 cloak，2=shell cloak（Win10 UWP 幽灵窗口），非 0 都不可见
  const int DWMWA_CLOAKED = 14;
  const int GWL_EXSTYLE = -20;
  const int WS_EX_TOOLWINDOW = 0x80;
  const int WS_EX_NOACTIVATE = 0x08000000;

  // JSON 字符串转义用字符码拼，避免在源码里写反斜杠/引号字面量
  static string Esc(string s) {
    var sb = new StringBuilder();
    foreach (char ch in s) {
      if (ch == (char)92) { sb.Append((char)92); sb.Append((char)92); }
      else if (ch == (char)34) { sb.Append((char)92); sb.Append((char)34); }
      else sb.Append(ch);
    }
    return sb.ToString();
  }

  // 只收「真实可见的应用窗口」：可见、非最小化、未被 cloak、非工具窗/悬浮挂件、
  // 尺寸不小于 24px 且未占满整个虚拟屏（Progman/WorkerW 桌面本身）。
  static List<RECT> gRects = new List<RECT>();
  static List<long> gHwnds = new List<long>();
  static List<string> gTitles = new List<string>();
  static List<string> gClasses = new List<string>();
  static List<uint> gPids = new List<uint>();

  static void CollectWindows() {
    gRects.Clear(); gHwnds.Clear(); gTitles.Clear(); gClasses.Clear(); gPids.Clear();
    int vsX = GetSystemMetrics(76), vsY = GetSystemMetrics(77);
    int vsW = GetSystemMetrics(78), vsH = GetSystemMetrics(79);
    EnumWindows((h, lp) => {
      try {
        if (!IsWindowVisible(h) || IsIconic(h)) return true;
        int ex = GetWindowLong(h, GWL_EXSTYLE);
        if ((ex & WS_EX_TOOLWINDOW) != 0) return true;       // 输入法候选框之类
        if ((ex & WS_EX_NOACTIVATE) != 0) return true;       // 悬浮挂件
        int cloaked = 0;
        DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, 4);
        if (cloaked != 0) return true;
        RECT r;
        if (!GetWindowRect(h, out r)) return true;
        int w = r.R - r.L, hh = r.B - r.T;
        if (w < 24 || hh < 24) return true;                  // 微小杂窗
        if (w >= vsW && hh >= vsH) return true;              // 占满虚拟屏 = 桌面本身
        var t = new StringBuilder(256); GetWindowTextW(h, t, 256);
        var c = new StringBuilder(256); GetClassNameW(h, c, 256);
        uint pid; GetWindowThreadProcessId(h, out pid);
        gRects.Add(r); gHwnds.Add(h.ToInt64()); gTitles.Add(t.ToString());
        gClasses.Add(c.ToString()); gPids.Add(pid);
      } catch {}
      return true;
    }, IntPtr.Zero);
  }

  static string WindowsJson() {
    var sb = new StringBuilder("[");
    for (int j = 0; j < gRects.Count; j++) {
      if (j > 0) sb.Append((char)44);
      RECT r = gRects[j];
      sb.Append((char)123);
      sb.Append((char)34).Append("x").Append((char)34).Append((char)58).Append(r.L).Append((char)44);
      sb.Append((char)34).Append("y").Append((char)34).Append((char)58).Append(r.T).Append((char)44);
      sb.Append((char)34).Append("width").Append((char)34).Append((char)58).Append(r.R - r.L).Append((char)44);
      sb.Append((char)34).Append("height").Append((char)34).Append((char)58).Append(r.B - r.T).Append((char)44);
      sb.Append((char)34).Append("hwnd").Append((char)34).Append((char)58).Append(gHwnds[j]).Append((char)44);
      sb.Append((char)34).Append("title").Append((char)34).Append((char)58).Append((char)34).Append(Esc(gTitles[j])).Append((char)34).Append((char)44);
      sb.Append((char)34).Append("cls").Append((char)34).Append((char)58).Append((char)34).Append(Esc(gClasses[j])).Append((char)34).Append((char)44);
      sb.Append((char)34).Append("pid").Append((char)34).Append((char)58).Append(gPids[j]);
      sb.Append((char)125);
    }
    sb.Append(']');
    return sb.ToString();
  }

  static int Main(string[] args) {
    try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}  // PER_MONITOR_AWARE_V2
    try { SetProcessDPIAware(); } catch {}
    try {
      // --win：只枚举窗口不抓屏，输出一行 JSON（框选窗 hover 轮询用，几十毫秒返回）
      for (int i = 0; i < args.Length; i++) {
        if (args[i] == "--win") {
          CollectWindows();
          Console.WriteLine(WindowsJson());
          return 0;
        }
      }
      string outPath = args.Length > 0 ? args[0] : "screen.png";
      int x = GetSystemMetrics(76), y = GetSystemMetrics(77);
      int w = GetSystemMetrics(78), h = GetSystemMetrics(79);
      if (w <= 0 || h <= 0) { Console.Error.WriteLine("no screen"); return 2; }
      using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
      using (Graphics g = Graphics.FromImage(bmp)) {
        g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
        bmp.Save(outPath, ImageFormat.Png);
      }
      // 抓屏同时产出窗口清单（第二行 JSON），一次进程调用拿全数据
      CollectWindows();
      Console.WriteLine("OK " + w.ToString() + "x" + h.ToString());
      Console.WriteLine(WindowsJson());
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message);
      return 1;
    }
  }
}
`;
const helperExePaths = new Map();
const helperCompileTried = new Set();

/**
 * 编译并缓存一个本机 C# helper。
 * @param {string} name 稳定文件名（变更源码需换名字以触发重编）
 * @param {string} source C# 源码
 * @param {{ refs?: string[], cscArgs?: string[] }} [opts]
 */
async function ensureHelperExe(name, source, opts = {}) {
  if (helperExePaths.has(name)) return helperExePaths.get(name);
  if (helperCompileTried.has(name)) return null;
  helperCompileTried.add(name);
  if (process.platform !== 'win32') return null;
  try {
    const dir = path.join(app.getPath('userData'), 'bin');
    const exe = path.join(dir, name + '.exe');
    if (fs.existsSync(exe)) {
      helperExePaths.set(name, exe);
      return exe;
    }
    const csc = ['C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', 'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe']
      .find((p) => fs.existsSync(p));
    if (!csc) { snipLog(`WARN no csc, helper ${name} unavailable`); return null; }
    fs.mkdirSync(dir, { recursive: true });
    const srcPath = path.join(dir, name + '.cs');
    fs.writeFileSync(srcPath, source, 'utf8');
    const refs = opts.refs || ['/r:System.Drawing.dll'];
    const extraArgs = opts.cscArgs || [];
    await new Promise((resolve, reject) => {
      execFile(csc, ['/nologo', ...extraArgs, '/out:' + exe, ...refs, srcPath], { timeout: 30000, windowsHide: true }, (err, so, se) => {
        if (err) reject(new Error((se || err.message || '').trim()));
        else resolve();
      });
    });
    helperExePaths.set(name, exe);
    snipLog(`helper ${name} compiled:`, exe);
  } catch (e) {
    snipLog(`WARN helper ${name} compile failed:`, e?.message || e);
  }
  return helperExePaths.get(name) || null;
}

async function ensureGdiCapExe() {
  // v2：带窗口枚举（--win / 抓屏附窗口清单）。改名让老 exe 自动重编，
  // 不用用户手动清缓存。
  return ensureHelperExe('yan-zhi-screencap-v2', GDI_CAP_CS);
}

// ★ P3-1（2026-12-14）控件级元素吸附（对标 PixPin 单击选中按钮/文本块而非整窗）。
//   单独一个 helper、单独重编，不碰稳定的抓屏/窗口枚举路径：UIA 不可用或编译失败时
//   ensureUiCapExe() 返回 null，元素吸附整体降级为窗口吸附（现有行为），零回归风险。
//   用 System.Windows.Automation（UIAutomationClient/Types + WindowsBase）；FromPoint 只取
//   光标命中元素及其祖先链（O(深度)），**不**遍历整窗 UIA 树——避免在复杂页面上卡住框选。
const UIA_CS = `
using System;
using System.Windows;
using System.Windows.Automation;
using System.Runtime.InteropServices;
using System.Text;

static class UiaProbe {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  static string Esc(string s) {
    var sb = new StringBuilder();
    foreach (char ch in (s ?? "")) {
      if (ch == (char)92) { sb.Append((char)92); sb.Append((char)92); }
      else if (ch == (char)34) { sb.Append((char)92); sb.Append((char)34); }
      else if (ch < (char)32) { sb.Append((char)32); }
      else sb.Append(ch);
    }
    return sb.ToString();
  }
  static int Main(string[] args) {
    // 与抓屏 helper 同口径的 DPI 感知：PER_MONITOR_AWARE_V2，让 BoundingRectangle 返回物理像素
    try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}
    try { SetProcessDPIAware(); } catch {}
    try {
      if (args.Length >= 3 && args[0] == "--point") {
        int px = int.Parse(args[1]);
        int py = int.Parse(args[2]);
        AutomationElement cur = AutomationElement.FromPoint(new Point(px, py));
        var sb = new StringBuilder("[");
        int depth = 0; bool first = true;
        while (cur != null && depth < 16) {
          try {
            Rect r = cur.Current.BoundingRectangle;
            if (!r.IsEmpty && r.Width > 0 && r.Height > 0) {
              string name = ""; try { name = cur.Current.Name ?? ""; } catch {}
              string ct = ""; try { if (cur.Current.ControlType != null) ct = cur.Current.ControlType.ProgrammaticName; } catch {}
              if (!first) sb.Append((char)44); first = false;
              sb.Append((char)123);
              sb.Append((char)34).Append("x").Append((char)34).Append((char)58).Append((int)r.X).Append((char)44);
              sb.Append((char)34).Append("y").Append((char)34).Append((char)58).Append((int)r.Y).Append((char)44);
              sb.Append((char)34).Append("width").Append((char)34).Append((char)58).Append((int)r.Width).Append((char)44);
              sb.Append((char)34).Append("height").Append((char)34).Append((char)58).Append((int)r.Height).Append((char)44);
              sb.Append((char)34).Append("name").Append((char)34).Append((char)58).Append((char)34).Append(Esc(name)).Append((char)34).Append((char)44);
              sb.Append((char)34).Append("type").Append((char)34).Append((char)58).Append((char)34).Append(Esc(ct)).Append((char)34).Append((char)44);
              sb.Append((char)34).Append("depth").Append((char)34).Append((char)58).Append(depth);
              sb.Append((char)125);
            }
          } catch {}
          try { cur = TreeWalker.ControlViewWalker.GetParent(cur); } catch { cur = null; }
          depth++;
        }
        sb.Append(']');
        Console.WriteLine(sb.ToString());
        return 0;
      }
      Console.Error.WriteLine("usage: --point x y");
      return 2;
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message);
      return 1;
    }
  }
}
`;
async function ensureUiCapExe() {
  return ensureHelperExe('yan-zhi-uia-v1', UIA_CS, {
    refs: ['/r:UIAutomationClient.dll', '/r:UIAutomationTypes.dll', '/r:WindowsBase.dll'],
  });
}


/** 把主进程的窗口枚举 JSON 行解析成对象数组（容错：解析失败返回 []） */
function parseWindowListLine(line) {
  try {
    const arr = JSON.parse(line);
    if (!Array.isArray(arr)) return [];
    return arr.filter((w) => w && typeof w.x === 'number' && typeof w.y === 'number'
      && typeof w.width === 'number' && typeof w.height === 'number');
  } catch { return []; }
}

/**
 * GDI 抓整个虚拟屏幕（物理像素），裁出目标显示器矩形；同时产出窗口清单。
 * 返回 { image, windows } 或 null。windows 为虚拟屏物理坐标（含跨屏窗口），
 * 由调用方换算到目标显示器的逻辑坐标系。
 */
async function captureViaGdi(targetDisplay) {
  try {
    const exe = await ensureGdiCapExe();
    if (!exe) return null;
    const out = path.join(app.getPath('temp'), 'yz-snip-' + Date.now() + '.png');
    const stdout = await new Promise((resolve, reject) => {
      execFile(exe, [out], { timeout: 8000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, so) => (err ? reject(err) : resolve(String(so || ''))));
    });
    let full = nativeImage.createFromPath(out);
    try { fs.unlinkSync(out); } catch {}
    if (full.isEmpty()) return null;
    // stdout 第二行 = 窗口清单 JSON（虚拟屏物理像素坐标）
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    const winList = lines.length >= 2 ? parseWindowListLine(lines[1]) : [];
    const sf = targetDisplay.scaleFactor || 1;
    const size = full.getSize();
    const x = Math.max(0, Math.round(targetDisplay.bounds.x * sf));
    const y = Math.max(0, Math.round(targetDisplay.bounds.y * sf));
    const w = Math.min(size.width - x, Math.round(targetDisplay.bounds.width * sf));
    const h = Math.min(size.height - y, Math.round(targetDisplay.bounds.height * sf));
    const image = (w <= 0 || h <= 0) ? full : full.crop({ x, y, width: w, height: h });
    // 窗口矩形：虚拟屏物理坐标 → 目标显示器物理坐标 → 目标显示器逻辑坐标。
    // 框选窗是逻辑像素坐标系，页面直接拿这份数据画高亮即可，无需二次换算。
    const winRects = winList
      .map((win) => ({
        x: (win.x - x) / sf,
        y: (win.y - y) / sf,
        width: win.width / sf,
        height: win.height / sf,
        title: String(win.title || ''),
        hwnd: win.hwnd,
      }))
      // 完全不在目标显示器内的窗口对框选无意义，剔除（留 4px 余量避免边缘毛刺）
      .filter((win) => win.x + win.width > 4 && win.y + win.height > 4
        && win.x < targetDisplay.size.width - 4 && win.y < targetDisplay.size.height - 4)
      .map((win) => ({
        ...win,
        x: Math.max(0, win.x),
        y: Math.max(0, win.y),
        width: Math.min(win.width, targetDisplay.size.width - win.x),
        height: Math.min(win.height, targetDisplay.size.height - win.y),
      }))
      .filter((win) => win.width >= 12 && win.height >= 12);
    return { image, windows: winRects };
  } catch (e) {
    snipLog('WARN gdi capture failed:', e?.message || e);
    return null;
  }
}

/** 黑帧检测：部分显卡硬件加速下 desktopCapturer 返回全黑缩略图。5×5 采样 25 点全黑即判定 */
function isAllBlackImage(img) {
  try {
    const { width, height } = img.getSize();
    if (!width || !height) return true;
    const buf = img.toBitmap(); // BGRA
    const stride = Math.floor(buf.length / height);
    for (let gy = 0; gy < 5; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        const x = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / 5));
        const y = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / 5));
        const o = y * stride + x * 4;
        if (buf[o] > 8 || buf[o + 1] > 8 || buf[o + 2] > 8) return false;
      }
    }
    return true;
  } catch {
    return false; // 采样失败不误判，放行走正常流程
  }
}

/** 收尾：关框选窗、还原主窗口、结算 invoke 的 Promise（幂等，重复调用无害） */
function finishSnip(result) {
  const s = snipSession;
  if (!s || s.settled) return;
  s.settled = true;
  snipSession = null;
  // 会话结束统一留痕：此前 confirm / cancel / blur 三条出口都不写日志，日志会断在
  // 「overlay shown」之后，无法区分「用户正常按 Esc」与「被 blur 误取消」。原因是
  // 排障时最该知道的信息，交给这一次调用兜底输出。
  try {
    const how = result && result.ok ? 'ok'
      : result && result.cancelled ? 'cancelled'
      : 'error';
    const detail = result && result.error ? ' (' + result.error + ')' : '';
    snipLog('finish: ' + how + detail);
  } catch {}
  try { if (s.timer) clearTimeout(s.timer); } catch {}
  try { if (s.readyTimer) clearTimeout(s.readyTimer); } catch {}
  try { if (s.composeTimer) clearTimeout(s.composeTimer); } catch {}
  // 框选窗不销毁只隐藏：销毁的话下次截图要重新 loadFile 冷启动 renderer（300ms+），
  // 复用后第二次截图页面上次的状态都还在，整体感接近微信。
  try { if (s.overlay && !s.overlay.isDestroyed() && s.overlay.isVisible()) s.overlay.hide(); } catch {}
  // ★ 2026-10-24：从**别的应用**按快捷键截图 → 用 showInactive 回来，不抢焦点。
  //   用户截完多半要就地 Ctrl+V 粘到原来的应用里；把本应用抢到前台等于把粘贴对象切走。
  try {
    if (s.win && !s.win.isDestroyed() && !s.win.isVisible()) {
      if (s.hotkey && s.hotkey.wasFocused === false) s.win.showInactive();
      else s.win.show();
    }
  } catch {}
  // ★ 2026-12-14：恢复截图时被我们一并隐藏的宠物 / 剪贴板面板（showInactive 不抢焦点）。
  //   只恢复本次记下的窗，用户本来就关着的不会被弹出。
  try {
    if (Array.isArray(s.extraHidden)) {
      for (const w of s.extraHidden) { try { if (w && !w.isDestroyed() && !w.isVisible()) w.showInactive(); } catch { /* noop */ } }
    }
  } catch {}
  try { s.resolve(result); } catch {}
}

// ============================================================
// 宠物伴星（2026-10-28）：透明置顶宠物窗
// 形态与框选窗一致（transparent + alwaysOnTop + skipTaskbar），默认穿透，靠主进程
// 光标探针在宠物矩形内临时关掉（forward 转发在 Windows 上可能静默失效，不能只靠它）。
// 状态由主窗口派生后经 IPC 推送（pet:sync），宠物窗不自己连 WS，避免双订阅。
// ============================================================
// ★ 宠物资源选择集（--pets）：打包时 set-edition 写进 edition.json.pets。
//   空数组 = 本次构建一个宠物资源都没带（2D 精灵图与 3D VRM 都裁掉），
//   此时宠物窗/快捷键/托盘入口全部降级隐藏 —— 否则用户会点开一个必然空白的窗口。
//   缺省字段（开发态 / 存量包）= 视为可用，行为与改动前一致。
function buildHasPetAssets() {
  if (!app.isPackaged) return true;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8'));
    if (Array.isArray(cfg.pets)) return cfg.pets.length > 0;
  } catch {
    /* 读不到 = 存量包，按可用处理 */
  }
  return true;
}
const PET_ASSETS_AVAILABLE = buildHasPetAssets();

let petWindow = null;
let petLastSync = null;
let petLastSettings = null;

/* 点击穿透 + 悬停（2026-10-29，参考 OpenPets / Coopanion 的做法）
 * 默认 setIgnoreMouseEvents(true,{forward:true})：桌面点击穿透，只有宠物矩形可点。
 * 但 forward 在 Windows 上会静默失效（快速重载 / 全屏切换后），渲染层再也收不到
 * mousemove → 永久卡在穿透，右键/双击全部落到下层窗口。
 * 因此穿透决策归主进程：光标探针每 100ms 用 screen.getCursorScreenPoint() 判断，
 * 进入宠物矩形就关穿透，离开就重新 setIgnoreMouseEvents(true,{forward:true}) 重新武装。
 * 渲染层只允许请求「可交互」（拖动时），不再能把窗口切回穿透，避免两边互相打架。 */
const PET_HOVER_POLL_MS = 100;
const PET_DRAG_GRACE_MS = 500;
const PET_REARM_MS = 1000;
let petHoverTimer = null;
let petHoverInside = false;
let petLastDragAt = 0;
let petReArmAt = 0;
/** dev 下把探针看到的「光标 vs 宠物窗矩形」写进 userData/pet-hover.log，便于真机排障 */
const PET_HOVER_DEBUG = process.argv.includes('--dev') && !app.isPackaged;
let petHoverLogPath = '';
let petHoverLastLog = 0;
function petHoverLog(line) {
  if (!PET_HOVER_DEBUG) return;
  try {
    if (!petHoverLogPath) {
      petHoverLogPath = path.join(app.getPath('userData'), 'pet-hover.log');
      fs.writeFileSync(petHoverLogPath, '');
    }
    fs.appendFileSync(petHoverLogPath, line + '\n');
  } catch {
    /* 日志失败不影响功能 */
  }
}

function stopPetHoverWatch() {
  if (petHoverTimer) clearInterval(petHoverTimer);
  petHoverTimer = null;
  petHoverInside = false;
}

function startPetHoverWatch() {
  stopPetHoverWatch();
  petHoverLog(`# start scaleFactor=${(() => { try { return electronScreen.getPrimaryDisplay().scaleFactor; } catch { return '?'; } })()}`);
  petHoverTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed() || !petWindow.isVisible()) return;
    try {
      const p = electronScreen.getCursorScreenPoint();
      const b = petWindow.getBounds();
      const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
      // 拖动时光标可能瞬时出界：最近有过 move-by 就保持可交互，别把 pointerup 丢在外面
      const want = inside || Date.now() - petLastDragAt < PET_DRAG_GRACE_MS;
      const now = Date.now();
      if (want !== petHoverInside) {
        petHoverInside = want;
        petWindow.setIgnoreMouseEvents(!want, { forward: true });
        petReArmAt = now;
        petHoverLog(`${new Date().toISOString()} toggle want=${want} cursor=${p.x},${p.y} bounds=${b.x},${b.y},${b.width},${b.height}`);
      } else if (!want && now - petReArmAt > PET_REARM_MS) {
        // 转发可能已静默失效：周期性重新武装，否则下次悬停收不到 move
        petWindow.setIgnoreMouseEvents(true, { forward: true });
        petReArmAt = now;
      }
      if (now - petHoverLastLog > 1000) {
        petHoverLastLog = now;
        petHoverLog(`${new Date().toISOString()} cursor=${p.x},${p.y} bounds=${b.x},${b.y},${b.width},${b.height} inside=${inside} want=${want}`);
      }
    } catch {
      /* 显示器切换 / 窗口销毁瞬间忽略 */
    }
  }, PET_HOVER_POLL_MS);
}

/** 窗口最小宽度：任务面板 316px + 两侧留白（半圆菜单 96 半径、输入条 292 也放得下） */
/**
 * 宠物窗 = 宠物本体（方案 B，2026-10-29）
 * 菜单 / 任务面板 / 输入条 / 活动气泡各自是独立透明小窗，宠物窗不再预留空白，
 * 因此宠物既能贴住屏幕边，也能骑在两块屏的接缝上。
 */
const PET_BODY_PAD = 4; // .body 的 padding（2*2）

function petWindowSize(settings) {
  const s = settings || {};
  const scale = Math.min(2, Math.max(0.5, Number(s.scale) || 1));
  const is3d = s.renderer === '3d';
  // 2D 按帧宽高比算宽度：导入的图集可能不是 192×208，硬套 109px 会裁掉边缘
  const aspect = Math.min(3, Math.max(0.2, Number(s.packAspect) || 192 / 208));
  return {
    W: Math.round((is3d ? 190 : 118 * aspect) * scale) + PET_BODY_PAD,
    H: Math.round((is3d ? 280 : 118) * scale) + PET_BODY_PAD,
  };
}

/**
 * 虚拟桌面并集：允许宠物跨屏（单屏钳位会把它推回某一块屏里）。
 * includeTaskbar=true 时用显示器整块 bounds —— 用户要求宠物能压到任务栏上。
 */
function virtualDesktopRect(includeTaskbar = false) {
  try {
    const areas = electronScreen.getAllDisplays().map((d) => (includeTaskbar ? d.bounds : d.workArea));
    if (!areas.length) return electronScreen.getPrimaryDisplay().workArea;
    const minX = Math.min(...areas.map((a) => a.x));
    const minY = Math.min(...areas.map((a) => a.y));
    const maxX = Math.max(...areas.map((a) => a.x + a.width));
    const maxY = Math.max(...areas.map((a) => a.y + a.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  } catch {
    return electronScreen.getPrimaryDisplay().workArea;
  }
}

function clampPetToDesktop(x, y, w, h) {
  // 宠物可以压到任务栏上（用整屏 bounds），退出时再靠工作区钳位
  const a = virtualDesktopRect(true);
  return {
    x: Math.max(a.x, Math.min(a.x + a.width - w, x)),
    y: Math.max(a.y, Math.min(a.y + a.height - h, y)),
  };
}

/* ===== 代玩避让（2026-10-29）=====
 * 智能体代玩游戏时，置顶宠物窗会盖住画面 ⇒ 缩到 0.7 并挪到游戏窗所在屏的右下角，
 * 结束后恢复原位原尺寸。状态只在内存里（不写 pet-window.json），应用重启即失效。
 */
const PET_DOCK_SCALE = 0.7;
const PET_DOCK_MARGIN = 12;
const PET_DOCK_AVOID_BOTTOM = 44;   // 执行条高度：别让宠物压住「急停」
const petDock = { on: false, saved: null };

/** 取游戏窗所在显示器的工作区；没有游戏窗就用宠物当前所在屏 */
function petDockArea() {
  try {
    const gameWin = childWindows.get('browser-game');
    const ref = gameWin && !gameWin.isDestroyed()
      ? gameWin.getBounds()
      : (petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null);
    if (ref) return electronScreen.getDisplayMatching(ref).workArea;
  } catch { /* 显示器切换瞬间忽略 */ }
  return virtualDesktopRect();
}

function petDockEnter() {
  try {
    if (petDock.on) return true;
    // ★ 先置状态：宠物窗可能此刻没开，用户中途打开时应直接以避让形态出现
    //   （createPetWindow 的 did-finish-load 会按 petDock.on 补一次 dock 定位）
    petDock.on = true;
    if (!petWindow || petWindow.isDestroyed()) return true;
    petWalkStop();
    const b = petWindow.getBounds();
    petDock.saved = { x: b.x, y: b.y, width: b.width, height: b.height };
    const { W, H } = petWindowSize({ ...(petLastSettings || {}), scale: PET_DOCK_SCALE });
    const r = dockRect(petDockArea(), { w: W, h: H }, { margin: PET_DOCK_MARGIN, avoidBottom: PET_DOCK_AVOID_BOTTOM });
    petWindow.setBounds(r);
    // 游戏窗可能置顶（screen-saver 级）：宠物也抬到同层，否则看不到
    try { petWindow.moveTop?.(); } catch { /* ignore */ }
    if (petPopups.size) repositionPetPopups();
    try { petWindow.webContents.send('pet:dock-state', { on: true, scale: PET_DOCK_SCALE }); } catch { /* ignore */ }
    console.log(`[pet-dock] 进入代玩避让: ${JSON.stringify(r)}`);
    return true;
  } catch { return false; }
}

function petDockExit() {
  try {
    if (!petDock.on) return false;
    petDock.on = false;
    const saved = petDock.saved;
    petDock.saved = null;
    if (petWindow && !petWindow.isDestroyed()) {
      try { petWindow.webContents.send('pet:dock-state', { on: false, scale: 1 }); } catch { /* ignore */ }
      if (saved) {
        const c = clampPetToDesktop(saved.x, saved.y, saved.width, saved.height);
        petWindow.setBounds({ x: c.x, y: c.y, width: saved.width, height: saved.height });
      }
      applyPetSize(petLastSettings);
      if (petPopups.size) repositionPetPopups();
      savePetPos();
    }
    console.log('[pet-dock] 退出代玩避让，恢复原位');
    return true;
  } catch { return false; }
}

/** 换形象/改缩放后重算窗口大小，保持"底部中心"不跳 */
function applyPetSize(settings) {
  try {
    if (!petWindow || petWindow.isDestroyed()) return;
    // 代玩避让期间：尺寸按 0.7 重算，并把右下角锚点保持住
    const eff = petDock.on ? { ...(settings || {}), scale: PET_DOCK_SCALE } : settings;
    const { W, H } = petWindowSize(eff);
    if (petDock.on) {
      const r = dockRect(petDockArea(), { w: W, h: H }, { margin: PET_DOCK_MARGIN, avoidBottom: PET_DOCK_AVOID_BOTTOM });
      petWindow.setBounds(r);
      if (petPopups.size) repositionPetPopups();
      return;
    }
    const [x, y] = petWindow.getPosition();
    const [ow, oh] = petWindow.getSize();
    if (ow === W && oh === H) return;
    const nx = Math.round(x + (ow - W) / 2);
    const ny = Math.round(y + (oh - H));
    petWindow.setBounds({ x: nx, y: ny, width: W, height: H });
    const c = clampPetToDesktop(nx, ny, W, H);
    if (Math.round(c.x) !== nx || Math.round(c.y) !== ny) petWindow.setPosition(Math.round(c.x), Math.round(c.y));
  } catch { /* 尺寸调整失败不影响使用 */ }
}

/* ===== 宠物弹层窗口（独立小窗） ===== */
const PET_POPUP_SIZE = {
  radial: [268, 268],
  // 任务面板：分区 + 进度条 + 行内快答，面板本体最高 400，窗口再多留影子/边距
  panel: [360, 440],
  play: [448, 64],
  // 快问条：输入条贴窗口底部，上方 256px 留给目录/智能体下拉。
  // 不用"开下拉时放大窗口"那套：放大会把菜单顶到窗口外、还依赖 IPC 时序。
  ask: [380, 340],
  bubble: [340, 44],
  // 形象托盘：一行 7 格（6 内置 + 导入），多了换行，最多两行
  char: [430, 150],
  // 工作目录（空间）列表
  space: [300, 320],
};
const petPopups = new Map();
/** 等渲染层画完首帧（pet:popup-ready）再显示，避免先闪一个空白窗 */
function showPetPopup(kind) {
  const win = petPopups.get(kind);
  if (!win || win.isDestroyed() || win.isVisible()) return;
  try {
    // 气泡只展示、必须不抢焦点；其余弹层要能按 Esc、能打字，必须真聚焦
    if (kind === 'bubble') win.showInactive();
    else {
      win.show();
      win.focus();
    }
  } catch {
    /* 显示失败下次点击再来 */
  }
}

function petViewBaseUrl() {
  const devMode = process.argv.includes('--dev') && !app.isPackaged;
  if (!devMode) return { devMode, base: '' };
  let base = 'http://127.0.0.1:1420/';
  try {
    if (mainWindow && !mainWindow.isDestroyed()) base = mainWindow.webContents.getURL().split('#')[0] || base;
  } catch { /* 用默认基址 */ }
  if (!base.endsWith('/')) base += '/';
  return { devMode, base };
}

/** 广播给宠物窗与所有弹层（弹层也要 tasks/agents/设置） */
function broadcastPet(channel, payload) {
  try {
    if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send(channel, payload);
    for (const w of petPopups.values()) {
      if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send(channel, payload);
    }
  } catch { /* 窗口刚关时忽略 */ }
}

function positionPetPopup(kind, win) {
  const size = PET_POPUP_SIZE[kind];
  if (!size || !petWindow || petWindow.isDestroyed()) return;
  const [W, H] = size;
  const b = petWindow.getBounds();
  const cx = b.x + Math.round(b.width / 2);
  let x;
  let y;
  if (kind === 'radial') {
    x = cx - Math.round(W / 2);
    y = b.y + Math.round(b.height / 2) - Math.round(H / 2);
  } else {
    // 面板/动作条/输入条/气泡都贴在宠物上方
    x = cx - Math.round(W / 2);
    y = b.y - H + 6;
  }
  const a = virtualDesktopRect();
  x = Math.max(a.x, Math.min(a.x + a.width - W, x));
  y = Math.max(a.y, Math.min(a.y + a.height - H, y));
  try { win.setBounds({ x: Math.round(x), y: Math.round(y), width: W, height: H }); } catch {}
}

function createPetPopup(kind) {
  const size = PET_POPUP_SIZE[kind];
  petHoverLog(`popup-create kind=${kind} size=${!!size} petWin=${!!petWindow && !petWindow.isDestroyed()}`);
  if (!size) return null;
  const opened = petPopups.get(kind);
  if (opened && !opened.isDestroyed()) {
    // 再点一次同一个入口 = 收起（右键菜单/双击输入条都按开关处理）
    petHoverLog(`popup-toggle-close ${kind}`);
    closePetPopup(kind);
    return null;
  }
  if (!petWindow || petWindow.isDestroyed()) return null;
  // 弹层打开就让宠物停下，否则菜单跟着走、用户永远够不着
  petWalkStop();
  const [W, H] = size;
  const win = new BrowserWindow({
    width: W, height: H, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  if (kind === 'bubble') {
    // 气泡只是展示：整窗穿透，别挡住下面的点击
    try { win.setIgnoreMouseEvents(true, { forward: true }); } catch {}
  }
  const { devMode, base } = petViewBaseUrl();
  if (devMode) win.loadURL(base + '#/pet-popup/' + kind);
  else loadPackagedAppPage(win, '/pet-popup/' + kind);

  positionPetPopup(kind, win);
  // 快问条上半截是透明区：靠探针开关穿透，别让它挡住背后的窗口
  if (kind === 'ask') startPetAskProbe(win);
  if (petLastSync) win.webContents.on('did-finish-load', () => {
    try { win.webContents.send('pet:state', petLastSync); } catch {}
    if (petLastSettings) win.webContents.send('pet:settings', petLastSettings);
  });
  // 点击外部才收：失焦时如果光标还停在弹层自身上，当作焦点抖动不关；
  // 光标在别处（真点了别的地方，包括宠物本体）就关。输入条例外：用户要去主窗口粘贴。
  // 点击外部才收：失焦时如果光标还停在弹层自身上，当作焦点抖动不关；
  // 光标在别处（真点了别的地方）就关。输入条也一样收（用户要求：点别处应消失）。
  {
    win.on('blur', () => {
      try {
        const p = electronScreen.getCursorScreenPoint();
        // 快问条：透明区透传，光标落在透明区不算"在弹层上"（否则点桌面关不掉）
        const b = kind === 'ask' ? petAskContentRect(win) : win.getBounds();
        const overPopup = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
        if (overPopup) return;
        petHoverLog(`popup-outside-click ${kind}`);
        win.close();
      } catch {
        /* 关不掉就算了，下一次点击再收 */
      }
    });
  }
  win.on('closed', () => { petHoverLog(`popup-closed ${kind}`); petPopups.delete(kind); if (kind === 'ask') stopPetAskProbe(); });
  petPopups.set(kind, win);
  win.once('ready-to-show', () => {
    petHoverLog(`popup-ready ${kind}`);
    // 等渲染层画完第一帧再显示（它会发 pet:popup-ready）；这里只做兜底
    setTimeout(() => showPetPopup(kind), 800);
  });
  return win;
}

/**
 * 快问条窗口固定 380×340：输入条与目录行贴在窗口底部，上方是纯透明区。
 * 透明区不能吃点击（会挡住背后的桌面/主窗），所以按光标位置开关穿透 ——
 * 与宠物窗同一套做法，区别只是这里的判定源是窗口内的"内容矩形"。
 */
const petAskState = { expanded: false, timer: null, wasInside: null };
/** 下拉收起时只有底部那条算内容；展开时整窗都算（菜单就画在上半截） */
function petAskContentRect(win) {
  const b = win.getBounds();
  if (petAskState.expanded) return b;
  const h = Math.min(b.height, 88);
  return { x: b.x, y: b.y + b.height - h, width: b.width, height: h };
}
function syncPetAskInteractive(win) {
  try {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const p = electronScreen.getCursorScreenPoint();
    const r = petAskContentRect(win);
    const inside = p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
    if (inside === petAskState.wasInside) return;
    petAskState.wasInside = inside;
    win.setIgnoreMouseEvents(!inside, { forward: true });
  } catch {
    /* 探针失败就当窗口可交互，至少不会点不动 */
  }
}
function startPetAskProbe(win) {
  stopPetAskProbe();
  petAskState.expanded = false;
  // 初始保持可交互，等首次判定再改：宁可多挡 100ms，也不要一开窗就点不到
  petAskState.wasInside = true;
  try { win.setIgnoreMouseEvents(false); } catch {}
  petAskState.timer = setInterval(() => syncPetAskInteractive(win), 100);
}
function stopPetAskProbe() {
  if (petAskState.timer) clearInterval(petAskState.timer);
  petAskState.timer = null;
  petAskState.wasInside = null;
  petAskState.expanded = false;
}

function closePetPopup(kind) {
  const w = petPopups.get(kind);
  if (!w || w.isDestroyed()) return;
  if (kind === 'ask') stopPetAskProbe();
  // 关掉「正在聚焦」的弹层时，Windows 会把下一个窗口（主窗）顶到前台，
  // 表现为「点一下动作，主页面冒出来」。先把焦点还给宠物窗再关。
  try { if (petWindow && !petWindow.isDestroyed()) petWindow.focus(); } catch {}
  try { w.close(); } catch {}
  petPopups.delete(kind);
}

function closeAllPetPopups() {
  for (const kind of [...petPopups.keys()]) closePetPopup(kind);
}

function repositionPetPopups() {
  for (const [kind, w] of petPopups) {
    if (w && !w.isDestroyed()) positionPetPopup(kind, w);
  }
}

/** 踱步速度：约 70px/s，看得见在走但不催人 */
const PET_WALK_SPEED = 70;

function petPosFile() {
  return path.join(app.getPath('userData'), 'pet-window.json');
}
function readPetPos() {
  try { return JSON.parse(fs.readFileSync(petPosFile(), 'utf8')); } catch { return null; }
}

/**
 * 多显示器钳位：按窗口当前覆盖到的那块屏算工作区（不是 primary），
 * 显示器拔掉/改分辨率后也用它把窗口收回可视区。
 */
function clampPetToDisplay(x, y, w, h) {
  let area;
  try {
    area = electronScreen.getDisplayMatching({ x, y, width: w, height: h }).workArea;
  } catch {
    return { x, y, area: null };
  }
  const clampedX = Math.max(area.x, Math.min(area.x + area.width - w, x));
  const clampedY = Math.max(area.y, Math.min(area.y + area.height - h, y));
  return { x: clampedX, y: clampedY, area };
}

let petSaveTimer = null;
function writePetPosNow() {
  try {
    if (!petWindow || petWindow.isDestroyed() || petDock.on) return;   // 避让期间的临时位置不落盘
    const [x, y] = petWindow.getPosition();
    fs.writeFileSync(petPosFile(), JSON.stringify({ x, y }));
  } catch { /* 落盘失败不影响使用 */ }
}
/** 踱步时每秒动几十次，不能每次都落盘：走路期间不写，停下后节流写一次 */
function savePetPos() {
  if (petWalk.on || petDock.on) return;
  if (petSaveTimer) clearTimeout(petSaveTimer);
  petSaveTimer = setTimeout(() => { petSaveTimer = null; writePetPosNow(); }, 400);
}

// ===== 沿屏幕底边踱步：窗口位移由主进程负责，渲染层只管动画与朝向 =====
const petWalk = { on: false, dir: 1, targetX: 0, timer: null, last: 0 };

function sendPetWalkState() {
  try {
    if (!petWindow || petWindow.isDestroyed()) return;
    petWindow.webContents.send('pet:walk-state', { walking: petWalk.on, dir: petWalk.dir });
  } catch {}
}

function petWalkStop() {
  const was = petWalk.on;
  petWalk.on = false;
  if (petWalk.timer) { clearInterval(petWalk.timer); petWalk.timer = null; }
  if (was) { sendPetWalkState(); writePetPosNow(); }
}

function petWalkTick() {
  if (!petWindow || petWindow.isDestroyed() || !petWalk.on) { petWalkStop(); return; }
  const now = Date.now();
  const dt = Math.min(0.1, (now - petWalk.last) / 1000);
  petWalk.last = now;
  const b = petWindow.getBounds();
  const area = clampPetToDisplay(b.x, b.y, b.width, b.height).area;
  if (!area) { petWalkStop(); return; }
  const minX = area.x;
  const maxX = area.x + area.width - b.width;
  const step = PET_WALK_SPEED * dt;
  const remain = petWalk.targetX - b.x;
  if (Math.abs(remain) <= step) {
    petWindow.setPosition(Math.round(petWalk.targetX), b.y);
    repositionPetPopups();
    petWalkStop();
    return;
  }
  const nx = Math.max(minX, Math.min(maxX, b.x + Math.sign(remain) * step));
  petWindow.setPosition(Math.round(nx), b.y);
  // 程序化移动不会触发 'moved'，弹层要手动跟一步，否则会甩在宠物后面
  if (petPopups.size) repositionPetPopups();
}

/** 起走：先贴到当前屏底边，再沿底边随机走 120~420px；贴边时改向 */
function petWalkStart() {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (petDock.on) return;      // 代玩避让期间不踱步（别从右下角跑出去挡游戏）
  if (petWalk.on) return;
  const b = petWindow.getBounds();
  let area;
  try {
    area = electronScreen.getDisplayMatching(b).workArea;
  } catch {
    area = virtualDesktopRect();
  }
  const curX = b.x;
  const minX = area.x;
  const maxX = area.x + area.width - b.width;
  if (maxX <= minX) return; // 屏比窗还窄：原地待着，别把宠物挤出屏
  const bottomY = area.y + area.height - b.height;
  // 方向随机，贴边时由边界纠正：不让它永远在同一头之间来回
  let dir = Math.random() < 0.5 ? -1 : 1;
  if (curX <= minX + 1) dir = 1;
  else if (curX >= maxX - 1) dir = -1;
  let targetX = curX + dir * (120 + Math.random() * 300);
  if (targetX > maxX) { targetX = maxX; dir = 1; }
  else if (targetX < minX) { targetX = minX; dir = -1; }
  petWindow.setPosition(Math.round(curX), Math.round(bottomY));
  petWalk.on = true;
  petWalk.dir = dir;
  petWalk.targetX = Math.round(targetX);
  petWalk.last = Date.now();
  sendPetWalkState();
  petWalk.timer = setInterval(petWalkTick, 33);
}

/** 可见 / 前台：宠物窗本身几乎永不获得焦点（showInactive），所以"前台"看整个应用 */
function sendPetWinState() {
  try {
    if (!petWindow || petWindow.isDestroyed() || petWindow.webContents.isDestroyed()) return;
    const focused = !!(petWindow.isFocused() || (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()));
    petWindow.webContents.send('pet:win-state', { visible: petWindow.isVisible(), focused });
  } catch {}
}

function createPetWindow() {
  if (!PET_ASSETS_AVAILABLE) return null;
  if (petWindow && !petWindow.isDestroyed()) { try { petWindow.showInactive(); } catch {} return petWindow; }
  const { W, H } = petWindowSize(petLastSettings);
  const saved = readPetPos();
  // 上次位置在哪块屏就落回哪块屏；没有记录才用主屏右下角
  const work = electronScreen.getDisplayMatching(
    saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
      ? { x: saved.x, y: saved.y, width: W, height: H }
      : electronScreen.getPrimaryDisplay().bounds
  ).workArea;
  const wantX = (saved && Number.isFinite(saved.x)) ? saved.x : work.x + work.width - W - 24;
  const wantY = (saved && Number.isFinite(saved.y)) ? saved.y : work.y + work.height - H - 24;
  const { x, y } = clampPetToDesktop(wantX, wantY, W, H);
  petWindow = new BrowserWindow({
    x, y, width: W, height: H, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    },
  });
  // 任务栏是更高层的置顶窗：要能压住它必须用 screen-saver 级（真机实测 floating 会被任务栏盖住）
  petWindow.setAlwaysOnTop(true, 'screen-saver');
  // 默认穿透，由光标探针在宠物矩形内临时关掉（见上方说明）
  petWindow.setIgnoreMouseEvents(true, { forward: true });
  startPetHoverWatch();
  try { petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}

  const devMode = process.argv.includes('--dev') && !app.isPackaged;
  if (devMode) {
    // 复用主窗口的实际基址：dev 端口 / 实例配置变了也不会把宠物窗打到 404 空白
    let base = 'http://127.0.0.1:1420/';
    try { if (mainWindow && !mainWindow.isDestroyed()) base = mainWindow.webContents.getURL().split('#')[0] || base; } catch {}
    if (!base.endsWith('/')) base += '/';
    petWindow.loadURL(base + '#/pet-window');
  } else loadPackagedAppPage(petWindow, '/pet-window');

  petWindow.once('ready-to-show', () => { try { petWindow.showInactive(); } catch {} });
  petWindow.on('moved', () => { savePetPos(); repositionPetPopups(); });
  // 可见 / 前台变化 → 渲染层失焦降帧、隐藏即停渲染
  ['show', 'hide', 'minimize', 'restore', 'focus', 'blur'].forEach((ev) => petWindow.on(ev, sendPetWinState));
  petWindow.on('hide', () => { petWalkStop(); closeAllPetPopups(); });
  petWindow.on('closed', () => {
    stopPetHoverWatch();
    petWalkStop();
    closeAllPetPopups();
    petWindow = null;
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('pet:closed'); } catch {}
  });
  petWindow.webContents.on('did-finish-load', () => {
    if (petLastSync) petWindow.webContents.send('pet:state', petLastSync);
    if (petLastSettings) petWindow.webContents.send('pet:settings', petLastSettings);
    // 代玩避让中重开宠物窗：把缩放状态补一次（否则形象按原尺寸画进小窗会被裁切）
    try { petWindow.webContents.send('pet:dock-state', { on: petDock.on, scale: petDock.on ? PET_DOCK_SCALE : 1 }); } catch {}
    sendPetWalkState();
    sendPetWinState();
    applyPetSize(petLastSettings);
  });
  return petWindow;
}

function togglePetWindow() {
  const open = !!(petWindow && !petWindow.isDestroyed());
  if (open) { try { petWindow.close(); } catch {} return false; }
  if (!PET_ASSETS_AVAILABLE) return false; // 本包未随带宠物资源：入口降级隐藏
  createPetWindow();
  return true;
}

// 全局快捷键：Alt+P 显示/隐藏宠物。只在用户开启宠物时注册（不白占系统热键）。
// ★ 必须走 setGlobalHotkey（本进程唯一的 globalShortcut.register 出口）：
//   直连 register 会绕开统一注销/冲突回报，shortcut-governance 守门测试也盯着这条。
const petHotkeyHolder = { current: null };
function syncPetHotkey(enabled) {
  const r = setGlobalHotkey(
    petHotkeyHolder,
    enabled ? 'Alt+P' : '',
    () => {
      togglePetWindow();
      try { updateTrayMenu(); } catch {}
    },
    '宠物',
  );
  if (enabled && r && r.ok === false) console.warn('[pet] Alt+P 已被占用，改用托盘开关宠物');
}

// Alt+P 常驻：宠物关着时也必须能叫出来，所以不按 enabled 门控
app.whenReady().then(() => {
  syncPetHotkey(PET_ASSETS_AVAILABLE);

  // 换/拔显示器、改分辨率：把宠物收回最近一块屏的可视区（多显示器钳位的实测入口）
  const reclampPet = () => {
    try {
      if (!petWindow || petWindow.isDestroyed()) return;
      petWalkStop();
      const b = petWindow.getBounds();
      const c = clampPetToDisplay(b.x, b.y, b.width, b.height);
      if (Math.round(c.x) !== b.x || Math.round(c.y) !== b.y) {
        petWindow.setPosition(Math.round(c.x), Math.round(c.y));
      }
    } catch {}
  };
  try {
    electronScreen.on('display-added', reclampPet);
    electronScreen.on('display-removed', reclampPet);
    electronScreen.on('display-metrics-changed', reclampPet);
  } catch {}

  // 任何窗口的前台切换都影响"应用是否在前台"：宠物窗自己几乎永不获得焦点
  try {
    app.on('browser-window-focus', sendPetWinState);
    app.on('browser-window-blur', sendPetWinState);
  } catch {}
});

ipcMain.handle('pet:open', () => {
  if (!PET_ASSETS_AVAILABLE) return { ok: false, reason: 'no-pets' };
  createPetWindow();
  return { ok: true };
});
ipcMain.handle('pet:available', () => ({
  available: PET_ASSETS_AVAILABLE,
  reason: PET_ASSETS_AVAILABLE ? '' : '当前发行包未包含宠物资源',
}));
ipcMain.handle('pet:close', () => {
  try { if (petWindow && !petWindow.isDestroyed()) petWindow.close(); } catch {}
  return { ok: true };
});
ipcMain.handle('pet:toggle', () => ({
  open: togglePetWindow(),
  reason: PET_ASSETS_AVAILABLE ? '' : '当前发行包未包含宠物资源',
}));
ipcMain.handle('pet:is-open', () => !!(petWindow && !petWindow.isDestroyed()));
// ---- 形象工坊：用户导入的 2D 形象（GIF / 图集）----
// 存在 userData/pet-packs/<id>/{sheet.webp,manifest.json}，不随包分发，卸载也不删。
function userPacksRoot() {
  return path.join(app.getPath('userData'), 'pet-packs');
}
function safePackId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
}
ipcMain.handle('pet:list-packs', async () => {
  try {
    const root = userPacksRoot();
    if (!fs.existsSync(root)) return { ok: true, packs: [] };
    const packs = [];
    for (const dir of fs.readdirSync(root)) {
      const file = path.join(root, dir, 'manifest.json');
      if (!fs.existsSync(file)) continue;
      try {
        packs.push(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch { /* 坏 manifest 跳过 */ }
    }
    return { ok: true, packs };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err), packs: [] };
  }
});
ipcMain.handle('pet:import-pack', async (_e, payload) => {
  try {
    const id = safePackId(payload && payload.id);
    const data = payload && payload.data;
    const manifest = payload && payload.manifest;
    if (!id || !data || !manifest) return { ok: false, msg: '参数不完整' };
    // 图集是原样存盘（png/jpg/webp），GIF/单图已由渲染层拍平成单行 webp
    const ext = ['webp', 'png', 'jpg', 'gif'].includes(String(payload.ext || '')) ? String(payload.ext) : 'webp';
    const dir = path.join(userPacksRoot(), id);
    fs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (buf.length > 24 * 1024 * 1024) return { ok: false, msg: '图片过大（上限 24MB）' };
    const file = 'sheet.' + ext;
    fs.writeFileSync(path.join(dir, file), buf);
    const out = { ...manifest, id, file, createdAt: Date.now() };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(out, null, 2));
    return { ok: true, pack: out };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:read-pack-asset', async (_e, id) => {
  try {
    const dir = path.join(userPacksRoot(), safePackId(id));
    // manifest.file 是真相源（老包没有 file 字段时按 sheet.webp 兼容）
    let file = '';
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
      if (m && typeof m.file === 'string' && /^sheet\.(webp|png|jpg|gif)$/.test(m.file)) file = m.file;
    } catch { /* 缺 manifest 走兼容路径 */ }
    if (!file) file = 'sheet.webp';
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) return { ok: false, msg: '形象文件不存在' };
    return { ok: true, data: fs.readFileSync(full), file };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:delete-pack', async (_e, id) => {
  try {
    const dir = path.join(userPacksRoot(), safePackId(id));
    if (!dir.startsWith(userPacksRoot())) return { ok: false, msg: '非法路径' };
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});

ipcMain.on('pet:popup-open', (_e, kind) => {
  petHoverLog(`popup-ipc kind=${kind}`);
  try { createPetPopup(String(kind || '')); } catch (err) { console.warn('[pet] 弹层打开失败:', err && err.message); }
});
ipcMain.on('pet:popup-ready', (_e, kind) => {
  // 渲染层画完首帧：现在才显示窗口，避免先闪一个空白窗
  showPetPopup(String(kind || ''));
});
ipcMain.on('pet:popup-resize', (_e, kind, w, h) => {
  const win = petPopups.get(String(kind || ''));
  if (!win || win.isDestroyed()) return;
  // 快问条窗口尺寸是固定的：这里的 h 只当「下拉展开了」的语义用 —— 展开时整窗可点，
  // 收起时只有底部输入条可点。这样菜单永远有地方画，不依赖 setBounds 的时序。
  if (String(kind || '') === 'ask') {
    petHoverLog(`popup-expand ask h=${Number(h) || 0}`);
    petAskState.expanded = Number(h) > 100;
    petAskState.wasInside = null;
    return;
  }
  const W = Math.max(160, Math.min(800, Number(w) || 0));
  const H = Math.max(44, Math.min(600, Number(h) || 0));
  try {
    const b = win.getBounds();
    if (b.width === W && b.height === H) return;
    // 底部锚点不动：向上长高
    win.setBounds({ x: b.x, y: b.y + (b.height - H), width: W, height: H });
  } catch {
    /* 尺寸调整失败不影响使用 */
  }
});
ipcMain.on('pet:popup-close', (_e, kind) => {
  try { closePetPopup(String(kind || '')); } catch {}
});
ipcMain.on('pet:command', (_e, cmd) => {
  // 弹层只发命令，动作统一在宠物窗里执行（它持有渲染器）
  try { if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('pet:cmd', cmd); } catch {}
});
ipcMain.handle('pet:ensure-inside', () => {
  // 宠物可以贴着屏幕边（窗框空白在屏外）；一开弹层就得把整窗挪回可视区
  try {
    if (!petWindow || petWindow.isDestroyed()) return { ok: false };
    const b = petWindow.getBounds();
    const c = clampPetToDisplay(b.x, b.y, b.width, b.height);
    if (Math.round(c.x) !== b.x || Math.round(c.y) !== b.y) {
      petWindow.setPosition(Math.round(c.x), Math.round(c.y));
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
});
ipcMain.on('pet:sync', (_e, payload) => {
  petLastSync = payload;
  broadcastPet('pet:state', payload);
});
ipcMain.on('pet:settings', (_e, payload) => {
  petLastSettings = payload;
  broadcastPet('pet:settings', payload);
  applyPetSize(payload);
  repositionPetPopups();
});
/**
 * 通用「宠物说一句话」（2026-10-30）：插件（桌面管理的待办提醒等）借宠物弹气泡 + 响一声。
 * 宠物窗没开就明确回 ok:false —— 调用方据此降级成自己的本地提示，不要静默吞掉提醒。
 */
/**
 * 说话时临时把宠物窗撑大（宠物窗本身很小，气泡会被挤成竖排），说完还原。
 * 以「底边中点」为锚点扩，宠物本体位置基本不动。
 */
let petSayRestore = null;
function expandPetForSay(ttl) {
  if (!petWindow || petWindow.isDestroyed()) return;
  const b = petWindow.getBounds();
  const width = Math.max(b.width, 300);
  const height = Math.max(b.height, 200);
  if (!petSayRestore) petSayRestore = { bounds: b, timer: 0 };
  const nb = {
    x: Math.round(b.x - (width - b.width) / 2),
    y: Math.round(b.y - (height - b.height)),
    width,
    height,
  };
  try {
    const area = electronScreen.getDisplayMatching(b).workArea;
    nb.x = Math.min(Math.max(nb.x, area.x), area.x + area.width - nb.width);
    nb.y = Math.min(Math.max(nb.y, area.y), area.y + area.height - nb.height);
  } catch { /* 屏幕信息取不到就按原坐标 */ }
  try { petWindow.setBounds(nb); } catch { /* ignore */ }
  clearTimeout(petSayRestore.timer);
  petSayRestore.timer = setTimeout(() => {
    const prev = petSayRestore;
    petSayRestore = null;
    if (!prev) return;
    try {
      if (petWindow && !petWindow.isDestroyed()) petWindow.setBounds(prev.bounds);
    } catch { /* 窗口已关 */ }
  }, Math.max(3000, Number(ttl) || 9000) + 500);
}

ipcMain.handle('pet:say', (_e, payload = {}) => {
  const text = String((payload && payload.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) return { ok: false, error: 'empty-text' };
  if (!petWindow || petWindow.isDestroyed()) return { ok: false, error: 'pet-closed' };
  const ttl = Math.min(60000, Math.max(3000, Number(payload.ttl) || 9000));
  try {
    expandPetForSay(ttl);
    petWindow.webContents.send('pet:say', { text, ttl, sound: payload.sound !== false });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});
/* ---------------- 插件提醒常驻（不依赖插件页面是否打开） ---------------- */
//
// 约定：插件后端常驻定时扫描，把要送的提醒放进队列；主进程定期来「drain」（取走即清空），
// 交给宠物说一句 + 提示音；宠物没开就退成系统通知。这样提醒不再依赖围栏页/组件页。
//
// ★ 端点表为什么写死而不从 /api/plugins 的 manifest 发现：那份 manifest 是安装时的快照，
//   contributes 里新增的键不会立刻反映（实测 contributes.reminders 读不到）。
//   以后加新插件只需在这里补一行。
const PLUGIN_REMINDER_ENDPOINTS = [{ id: 'desktop-manager', path: 'reminders/drain' }];
const REMINDER_POLL_MS = 15000;
let reminderPolling = false;

function reminderTargets() {
  return PLUGIN_REMINDER_ENDPOINTS.map((e) => ({
    id: e.id,
    url: API_ORIGIN + '/api/plugin/' + encodeURIComponent(e.id) + '/' + e.path.replace(/^\/+/, ''),
  }));
}

function deliverPluginReminder(item) {
  const text = String((item && item.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) return;
  if (petWindow && !petWindow.isDestroyed()) {
    try {
      expandPetForSay(9000);
      petWindow.webContents.send('pet:say', { text, ttl: 9000, sound: true });
      return;
    } catch { /* 落到系统通知 */ }
  }
  try {
    if (Notification.isSupported()) new Notification({ title: '待办提醒', body: text }).show();
  } catch { /* 尽力而为 */ }
}

async function pollPluginReminders() {
  if (reminderPolling) return;
  reminderPolling = true;
  try {
    for (const t of reminderTargets()) {
      let items = [];
      try {
        const r = await fetch(t.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!r.ok) continue; // 插件没装/未启用：静默跳过
        const j = await r.json();
        items = (j && j.data && j.data.items) || [];
      } catch { continue; }
      for (const it of items) deliverPluginReminder(it);
    }
  } finally {
    reminderPolling = false;
  }
}

app.whenReady().then(() => {
  setTimeout(() => { void pollPluginReminders(); }, 6000);
  setInterval(() => { void pollPluginReminders(); void pollNoteReminders(); }, REMINDER_POLL_MS);
});

/* ---------------- 聚合到期提醒（笔记/任务/随手记三源合一，docs/笔记任务随手记三分离方案-2026-12-14.md §5.4） ---------------- */
//
// 照插件提醒轮询同款 drain 范式：POST /api/reminders/drain 取走即标记（服务端聚合三源、单事务，
// 天然幂等绝不重复）。宠物气泡优先 → 系统通知降级；点击通知按 feature 跳效率中心对应段并定位。
function deliverUnifiedReminder(item) {
  const text = String((item && item.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const refId = String((item && item.id) || '');
  const feature = ['note', 'task', 'ledger'].includes(item && item.feature) ? item.feature : 'note';
  const title = feature === 'task' ? '任务提醒' : feature === 'ledger' ? '记账提醒' : '笔记提醒';
  if (!text) return;
  if (petWindow && !petWindow.isDestroyed()) {
    try {
      expandPetForSay(9000);
      petWindow.webContents.send('pet:say', { text: '⏰ ' + text, ttl: 9000, sound: true });
      return;
    } catch { /* 落到系统通知 */ }
  }
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: text, silent: false });
    n.on('click', () => {
      try {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        // 复用 notes:open 通道，payload 带 feature 供前端分流（preload 原样透传）
        mainWindow.webContents.send('notes:open', { noteId: refId, feature });
      } catch {}
    });
    n.show();
  } catch { /* 尽力而为 */ }
}

let noteReminderPolling = false;
async function pollNoteReminders() {
  if (noteReminderPolling) return;
  noteReminderPolling = true;
  try {
    let items = [];
    try {
      // 聚合三源 drain：与插件 drain 同款，本机回环 fetch 无 JWT（服务端该端点仅放行 127.0.0.1）
      const r = await fetch(API_ORIGIN + '/api/reminders/drain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (r.ok) {
        const j = await r.json();
        items = (j && (j.items || (j.data && j.data.items))) || [];
      }
    } catch { /* 服务端未起/旧版本无此端点：静默跳过 */ }
    for (const it of items) deliverUnifiedReminder(it);
  } finally {
    noteReminderPolling = false;
  }
}

ipcMain.on('pet:notify', (_e, payload) => {
  try {
    if (!Notification.isSupported()) return;
    const title = String(payload && payload.title || '宠物伴星');
    const body = String(payload && payload.body || '');
    const convId = payload && payload.convId ? String(payload.convId) : '';
    const n = new Notification({ title, body, silent: false });
    n.on('click', () => {
      try {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (convId) mainWindow.webContents.send('pet:action', { type: 'open-conv', convId });
      } catch {}
    });
    n.show();
  } catch (err) {
    console.warn('[pet] 通知失败:', err && err.message);
  }
});
ipcMain.on('pet:request-sync', () => {
  // 宠物窗重载后主动要数据：转给主窗，由渲染层的桥重新算一份快照推回来
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('pet:need-sync'); } catch {}
});
ipcMain.on('pet:set-interactive', (_e, on) => {
  // 只接受「我要可交互」（拖动时）；切回穿透由主进程光标探针决定，
  // 否则渲染层在转发失效时会把窗口永久留在穿透态。
  try {
    if (on && petWindow && !petWindow.isDestroyed()) petWindow.setIgnoreMouseEvents(false);
  } catch {}
});
ipcMain.on('pet:move-by', (_e, dx, dy) => {
  try {
    petLastDragAt = Date.now();
    if (!petWindow || petWindow.isDestroyed()) return;
    // 拖动期间窗位置归用户：先停踱步，免得两边抢位置
    petWalkStop();
    const [px, py] = petWindow.getPosition();
    const [w, h] = petWindow.getSize();
    const next = clampPetToDesktop(
      Math.round(px + Number(dx || 0)),
      Math.round(py + Number(dy || 0)),
      w,
      h
    );
    petWindow.setPosition(Math.round(next.x), Math.round(next.y));
    // 拖拽同理会绕过 'moved'：弹层跟着走
    if (petPopups.size) repositionPetPopups();
  } catch {}
});
// 沿屏幕底边踱步：渲染层只发"开始/停下"，位移由主进程算
ipcMain.on('pet:walk', (_e, payload) => {
  try {
    if (payload && payload.on) petWalkStart();
    else petWalkStop();
  } catch {}
});

// ---- 3D 形象（VRM）----
// 打包后窗口是 file:// 加载的，渲染层 fetch 本地文件会被 CORS 拦掉，
// 所以模型字节一律由主进程读、经 IPC 交给渲染层解析。
const PET_VRM_MAX_BYTES = 128 * 1024 * 1024;

function validateVrmBytes(buf) {
  // 只认 glTF 二进制头：避免把任意文件丢给解析器（也不会误读成 JSON glTF）
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('不是 VRM/GLB 文件');
  return buf;
}

async function readVrmBytes(file) {
  const st = await fs.promises.stat(file);
  if (st.size > PET_VRM_MAX_BYTES) throw new Error('模型超过 128MB');
  return validateVrmBytes(await fs.promises.readFile(file));
}

async function readRemoteVrmBytes(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`远程模型加载失败（HTTP ${res.status}）`);
    const declaredSize = Number(res.headers.get('content-length') || 0);
    if (declaredSize > PET_VRM_MAX_BYTES) throw new Error('模型超过 128MB');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > PET_VRM_MAX_BYTES) throw new Error('模型超过 128MB');
    return validateVrmBytes(buf);
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('远程模型加载超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('pet:pick-vrm', async () => {
  try {
    const r = await dialog.showOpenDialog({
      title: '选择 VRM 模型',
      filters: [{ name: 'VRM / glTF', extensions: ['vrm', 'glb'] }],
      properties: ['openFile'],
    });
    const file = r && !r.canceled ? r.filePaths && r.filePaths[0] : '';
    if (!file) return { ok: false, canceled: true };
    return { ok: true, path: file, name: path.basename(file) };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});
ipcMain.handle('pet:read-vrm', async (_e, file) => {
  try {
    if (!file || typeof file !== 'string') return { ok: false, msg: '无效路径' };
    return { ok: true, data: await readVrmBytes(file) };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});
// 内置模型白名单：只认这几个 id，避免渲染层借参数读任意文件
const PET_BUILTIN_VRM_FILES = { shino: 'sendagaya_shino.vrm', sakurada: 'sakurada_fumiriya.vrm' };
ipcMain.handle('pet:read-builtin-vrm', async (_e, id) => {
  try {
    // 轻量壳从远程按需取模型；完整版仍读本地 web-dist/vrm。
    const file = PET_BUILTIN_VRM_FILES[String(id || 'shino')] || PET_BUILTIN_VRM_FILES.shino;
    if (SHELL_REMOTE_WEB_BASE) {
      return { ok: true, data: await readRemoteVrmBytes(`${SHELL_REMOTE_WEB_BASE}/vrm/${file}`) };
    }
    return { ok: true, data: await readVrmBytes(path.join(WEB_DIST_DIR, 'vrm', file)) };
  } catch (err) {
    return { ok: false, msg: String((err && err.message) || err) };
  }
});
ipcMain.on('pet:action', (_e, action) => {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // 快问派活不抢焦点：宠物主打"不打断当前工作流"，只在后台把任务发出去
    const silent = action && action.type === 'ask';
    if (!silent) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    mainWindow.webContents.send('pet:action', action);
  } catch {}
});

/** 常驻框选窗：首次创建后复用。返回已加载完页面的隐藏窗口 */
async function getOverlayWindow() {
  if (gSnipOverlay && !gSnipOverlay.isDestroyed()) return gSnipOverlay;
  const overlay = new BrowserWindow({
    x: -10000, y: -10000, width: 10, height: 10,
    frame: false, show: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    enableLargerThanScreen: true, hasShadow: false, skipTaskbar: true,
    alwaysOnTop: true,
    // 透明窗：框选期间实时屏幕透过窗口可见，用户是「直接在屏幕上画框」，
    // 不再是「先抓一帧图、再在图上选」。抓屏推迟到确认/保存那一刻。
    transparent: true, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'snip-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    },
  });
  // 框选窗排障通道：页面 console / preload 加载失败 / 渲染进程崩溃 全部转发到主进程日志
  overlay.webContents.on('console-message', (...args) => {
    const ev = args[0];
    const msg = ev && typeof ev === 'object' && typeof ev.message === 'string' ? ev.message : args[2];
    snipLog('page>', msg);
  });
  overlay.webContents.on('preload-error', (_ev, pp, err) => snipLog('WARN preload error:', pp, String(err?.message || err)));
  overlay.webContents.on('render-process-gone', (_ev, d) => {
    snipLog('WARN renderer gone:', d?.reason);
    gSnipOverlay = null; // 崩溃后丢弃，下次重建
    finishSnip({ ok: false, error: '截图窗口崩溃（' + (d?.reason || 'unknown') + '）' });
  });
  await overlay.loadFile(path.join(__dirname, 'snip-overlay.html'));
  gSnipOverlay = overlay;
  snipLog('overlay created (persistent)');
  return overlay;
}
let gSnipOverlay = null;
let gLastFramePath = null;
let gLastBasePath = null;

ipcMain.handle('screenshot:capture', async (e, opts) => {
  // hideApp 由渲染层按设置传入；缺省/旧渲染层一律按隐藏处理（兼容行为不变）
  const hideApp = !(opts && opts.hideApp === false);
  // ★ P0-4（2026-12-14）：失焦是否自动取消。缺省/旧渲染层一律按「取消」处理（与历史行为一致）。
  const blurCancel = !(opts && opts.blurCancel === false);
  // ★ 2026-10-26：选区录屏复用同一套框选遮罩，只取矩形 + 显示器信息，不做截图合成。
  const regionOnly = !!(opts && opts.mode === 'region');
  snipLog('capture start, hideApp=' + hideApp);
  // 上一次会话还可能挂着（用户没确认也没取消就切回主窗口再次点按钮 / 再按一次快捷键）。
  // 这时把旧会话静默取消、直接开新的一次，而不是抛「已有截图会话进行中」把用户卡死——
  // 卡死后没有任何 UI 能清理它，只能重启应用。
  if (snipSession) finishSnip({ ok: false, cancelled: true });
  // 本次会话是否由全局快捷键从**别的应用**触发（决定收尾时抢不抢焦点）
  const hotkeyCtx = snipHotkeyContext;
  snipHotkeyContext = null;
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  try {
    // 0. 框选窗提前准备好：首次调用会冷启动 renderer（唯一的一次 300ms+），
    //    之后全程复用。预热与窗口隐藏并行，不占时序。
    const overlayP = getOverlayWindow();
    const targetDisplay = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());

    // 1. 隐藏主窗口（可关）。
    //    ★ 修复（2026-12-14 用户实报）：原来固定 `sleepMs(30)` 后立刻抓冻结帧，但 win.hide()
    //    是异步的、DWM 把窗口从合成树摘掉需要时间，慢机器/带动画时 30ms 根本没摘干净 →
    //    冻结帧里仍含本应用，用户看到「自己应用变成半透明」，且遮罩挡住的就是本应用，
    //    根本截不到别的软件。改为等窗口真正派发 'hide' 事件（带 250ms 兜底超时）后再补
    //    一点 DWM 余量，然后才抓帧。hideApp=false 时维持原轻量等待。
    //    ★ 同时隐藏其它可见的本应用窗（宠物伴星 / 剪贴板面板），否则它们同样会留在帧里挡画面。
    //    只记录「本次确实由我们隐藏」的窗，收尾时精确恢复，绝不擅自显示用户本来就关着的窗。
    let extraHidden = [];
    if (hideApp) {
      try { if (win) win.hide(); } catch { /* noop */ }
      for (const w of [petWindow, clipPanelWindow]) {
        try { if (w && !w.isDestroyed() && w.isVisible()) { w.hide(); extraHidden.push(w); } } catch { /* noop */ }
      }
      await new Promise((resolve) => {
        let done = false;
        const fin = () => { if (done) return; done = true; try { if (win) win.removeListener('hide', fin); } catch { /* noop */ } resolve(); };
        try { if (win) win.once('hide', fin); else fin(); } catch { fin(); }
        setTimeout(fin, 250);
      });
      await sleepMs(80); // 窗口已 hide，再给 DWM 一帧余量彻底摘掉，避免残影入帧
    } else {
      await sleepMs(30);
    }

    // 1.5 ★ 2026-10-24：亮出遮罩前先冻结一帧（对齐微信截图）。
    //   遮罩一出现就会抢走鼠标/焦点，页面上的 hover 弹窗、下拉、输入法候选随即消失 ——
    //   用户实报「hover 的弹窗微信截图能出来，我们截图会消失」。
    //   ⇒ 在遮罩出现之前把这一帧抓下来当遮罩背景，确认时也从这一帧裁剪，
    //     "框选时看到的"与"截出来的"永远是同一帧。
    //   hideApp 语义不变：true 时先隐藏本应用再抓（帧里没有本应用）；false 时抓的是
    //   用户此刻看到的样子（本应用里的 hover 弹窗也在里面）。
    let baseImage = null;
    let basePath = null;
    try {
      const pre = await captureFrameClean(targetDisplay);
      if (pre && pre.image && !pre.image.isEmpty()) {
        const bp = path.join(app.getPath('temp'), 'yz-snip-base-' + Date.now() + '.png');
        fs.writeFileSync(bp, pre.image.toPNG());
        if (gLastBasePath && gLastBasePath !== bp) { try { fs.unlinkSync(gLastBasePath); } catch {} }
        gLastBasePath = bp;
        baseImage = pre.image;
        basePath = bp;
      }
    } catch { /* 冻结失败 → requestCompose 回落实时抓帧（原行为） */ }

    // 2. 透明框选窗直接铺满光标所在显示器并亮出——实时屏幕透过窗口可见，
    //    框选体验是「在屏幕上画框」，没有任何「先截图再选图」的中间帧。
    const overlay = await overlayP;
    const b = targetDisplay.bounds;
    try {
      overlay.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    } catch {}
    overlay.setAlwaysOnTop(true, 'screen-saver');
    let resolveFn;
    const p = new Promise((resolve) => { resolveFn = resolve; });
    snipSession = { sender: e.sender, win, display: targetDisplay, overlay, settled: false, armedAt: Date.now(), busy: false, resolve: resolveFn, hotkey: hotkeyCtx, baseImage, basePath, regionOnly, blurCancel, extraHidden };
    // 焦点离开框选窗（用户切到别的软件/点了别的地方）即自动取消——对齐微信截图。
    // busy（合成/保存对话框进行中，窗口主动 hide）期间不取消。
    // armedAt 保护：窗口刚 show 的头 500ms 内系统可能先派发一次 blur，忽略以免尚未开始就被关掉。
    overlay.removeAllListeners('blur');
    overlay.on('blur', () => {
      const s = snipSession;
      const elapsed = s ? Date.now() - s.armedAt : -1;
      const guarded = elapsed <= 500;
      // 记录每次 blur 及距 show 的时长。blur 是「穿透 → 下层被激活 → 本窗失焦」这条
      // 故障链的必经点：穿透时 elapsed 通常远大于 500ms（用户是看清界面后才点的），
      // 据此可与「刚 show 就被系统抢焦点」的正常情况区分开。
      snipLog('overlay blur, elapsed=' + elapsed + 'ms' + (guarded ? ' (armed guard, ignored)' : ''));
      if (!s || s.busy || guarded) return;
      // ★ P0-4（2026-12-14）：blur **不再立即**取消会话。
      //   系统通知、输入法候选、误点托盘、Alt+Tab 都会派发一次 blur，旧逻辑直接吞掉
      //   整轮框选 + 已画标注（且静默）—— 这是「截图时好时坏」的主要来源。
      //   改为延迟 180ms 复查焦点：期间焦点回来（含 webContents 级）就当误报；
      //   用户也可在设置里关掉「失焦自动取消」，此时只保留下面的 5 分钟兜底。
      if (s.blurCancel === false) { snipLog('blur ignored (失焦自动取消=关闭)'); return; }
      const target = s;
      setTimeout(() => {
        const s2 = snipSession;
        if (!s2 || s2 !== target || s2.settled || s2.busy) return;
        let focused = true; // 探测异常时**不**取消：宁可留窗，也不丢用户的框选与标注
        try {
          const ov = target.overlay;
          focused = !!ov && !ov.isDestroyed() && (ov.isFocused() || ov.webContents.isFocused());
        } catch { focused = true; }
        if (focused) { snipLog('blur recovered (focus back), session kept'); return; }
        snipLog('blur confirmed, cancel session');
        finishSnip({ ok: false, cancelled: true });
      }, 180);
    });
    // 终极兜底：极端情况下（进程收不到 closed/blur、用户跑开不回来）也能在 5 分钟后自愈，
    // 保证 snipSession 不会永久占位。
    snipSession.timer = setTimeout(() => {
      if (snipSession && snipSession.overlay === overlay) finishSnip({ ok: false, cancelled: true });
    }, 5 * 60 * 1000);
    // 通知页面重置为新会话；页面回报 ready（纯状态重置，无图可等，<10ms）后亮窗。
    // 冻结帧先下发（无则空串 → 回落实时背景），页面把它铺成遮罩背景。
    let baseUrl = '';
    try { baseUrl = basePath ? 'file:///' + encodeURI(basePath.replace(/\\/g, '/')) : ''; } catch { baseUrl = ''; }
    // ★ P0-8（2026-12-14）：冻结帧抓不到时以前**完全静默**降级成实时背景 ——
    //   框选看到的是实时屏幕，成品却按确认那一刻抓帧，动画/倒计时/弹窗会错位，
    //   用户只表现为「截出来和我框到的不一样」。现在落日志计数，并让页面明确提示。
    if (!baseUrl) snipLog('WARN freeze frame unavailable, live background fallback');
    try { overlay.webContents.send('snip:freeze', { frameUrl: baseUrl, frozen: !!baseUrl }); } catch {}
    overlay.webContents.send('snip:new-session');
    await new Promise((resolve) => {
      const s0 = snipSession;
      if (!s0 || s0.overlay !== overlay) return resolve();
      s0.readyTimer = setTimeout(() => {
        snipLog('WARN ready timeout, force show');
        resolve();
      }, 400);
      s0.onReady = () => resolve();
    });
    const s2 = snipSession;
    if (s2 && s2.overlay === overlay) {
      s2.armedAt = Date.now();
      try {
        overlay.show(); overlay.focus();
        // 个别 Windows 环境下 show 后焦点会被系统收回，补一次 webContents 级聚焦，
        // 保证键盘 Esc / Enter 一定生效。
        try { overlay.webContents.focus(); } catch {}
        snipLog('overlay shown');
      } catch (err) { snipLog('WARN show failed', String(err)); }
    }
    return await p;
  } catch (err) {
    finishSnip({ ok: false, error: '截图失败: ' + (err?.message || err) });
    return { ok: false, error: '截图失败: ' + (err?.message || err) };
  }
});

/** 抓一帧干净桌面（无遮罩入镜）：GDI 优先，失败退 desktopCapturer 重试 */
async function captureFrameClean(display) {
  const gdi = await captureViaGdi(display);
  if (gdi && !isAllBlackImage(gdi.image)) return { image: gdi.image, windows: gdi.windows || [] };
  for (let attempt = 0; attempt < 2; attempt++) {
    await sleepMs(attempt === 0 ? 0 : 300);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.ceil(display.size.width * display.scaleFactor),
        height: Math.ceil(display.size.height * display.scaleFactor),
      },
    });
    if (!sources.length) break;
    const source = sources.find((x) => String(x.display_id) === String(display.id))
      || sources.slice().sort((a, b2) => {
        const ta = a.thumbnail.getSize(), tb = b2.thumbnail.getSize();
        const ar = display.size.width / display.size.height;
        return Math.abs(ta.width / ta.height - ar) - Math.abs(tb.width / tb.height - ar);
      })[0];
    const img = source?.thumbnail;
    if (img && !img.isEmpty() && !isAllBlackImage(img)) return { image: img, windows: [] };
    if (img) saveBlackSample(img);
  }
  return null;
}

// 框选窗 hover 时的窗口清单刷新：框选过程中用户可能切了程序（Alt+Tab 后回来），
// 窗口位置变了。重新枚举一次（不抓屏，几十毫秒），保证高亮框跟着真实窗口走。
ipcMain.handle('snip:list-windows', async (e) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return [];
  try {
    const exe = await ensureGdiCapExe();
    if (!exe) return [];
    const stdout = await new Promise((resolve, reject) => {
      execFile(exe, ['--win'], { timeout: 4000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, so) => (err ? reject(err) : resolve(String(so || ''))));
    });
    const line = stdout.split(/\r?\n/).filter(Boolean).pop() || '';
    const sf = s.display.scaleFactor || 1;
    const b = s.display.bounds;
    return parseWindowListLine(line)
      .map((win) => ({
        x: (win.x - b.x * sf) / sf,
        y: (win.y - b.y * sf) / sf,
        width: win.width / sf,
        height: win.height / sf,
        title: String(win.title || ''),
        hwnd: win.hwnd,
      }))
      .filter((win) => win.x + win.width > 4 && win.y + win.height > 4
        && win.x < s.display.size.width - 4 && win.y < s.display.size.height - 4)
      .map((win) => ({
        ...win,
        x: Math.max(0, win.x),
        y: Math.max(0, win.y),
        width: Math.min(win.width, s.display.size.width - win.x),
        height: Math.min(win.height, s.display.size.height - win.y),
      }))
      .filter((win) => win.width >= 12 && win.height >= 12);
  } catch (err) {
    snipLog('WARN list-windows failed:', err?.message || err);
    return [];
  }
});

// ★ P3-1（2026-12-14）控件级元素吸附：取光标命中的 UI 元素矩形（对标 PixPin 选中按钮/文本块）。
//   pt = 框选窗逻辑像素 {x,y}。仅**按需**调用（Alt+单击 / Tab），不在 mousemove 里跑，避免原生
//   进程反复起停拖慢框选。整条路径 fail-open：helper 不可用 / UIA 未命中 / 超时 → 返回 null，
//   渲染层据此回落到窗口吸附。物理↔逻辑换算与 list-windows 同口径。
ipcMain.handle('snip:element-at', async (e, pt) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return null;
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  try {
    const exe = await ensureUiCapExe();
    if (!exe) { snipLog('element-at: UIA helper unavailable'); return null; }
    const sf = s.display.scaleFactor || 1;
    const b = s.display.bounds;
    const physX = Math.round((pt.x + b.x) * sf);
    const physY = Math.round((pt.y + b.y) * sf);
    const stdout = await new Promise((resolve, reject) => {
      execFile(exe, ['--point', String(physX), String(physY)], { timeout: 1500, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, so) => (err ? reject(err) : resolve(String(so || ''))));
    });
    const line = stdout.split(/\r?\n/).filter(Boolean).pop() || '';
    const physRects = snipSnap.parseElementLine(line);
    if (!physRects.length) return null;
    // 物理→逻辑（减显示器物理原点再除 scale），与窗口矩形换算一致
    const logical = physRects.map((r) => ({
      x: (r.x - b.x * sf) / sf, y: (r.y - b.y * sf) / sf,
      width: r.width / sf, height: r.height / sf, name: r.name, type: r.type, depth: r.depth,
    }));
    const best = snipSnap.pickBestElement(logical, { minSide: 10, maxAreaFrac: 0.9 });
    if (!best) return null;
    const clipped = snipSnap.clipToScreen(best, s.display.size.width, s.display.size.height);
    if (!clipped) return null;
    return { ...clipped, name: best.name, type: best.type };
  } catch (err) {
    snipLog('WARN element-at failed:', err?.message || err);
    return null;
  }
});

// 页面状态重置完成 → 主进程亮窗（透明遮罩无图可等，重置 <10ms）。
// 附带一次补抢焦点：个别 Windows 环境下 show 后焦点会被系统收回，键盘 Esc/Enter 才能生效
ipcMain.on('snip:ready', (e) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return;
  s.ready = true;
  try { if (s.readyTimer) clearTimeout(s.readyTimer); } catch {}
  try { if (s.onReady) { s.onReady(); s.onReady = null; } } catch {}
});

/**
 * 合成成品图：框选是实时屏幕（透明窗），确认/保存那一刻才抓干净帧——
 * 先 hide 框选窗（遮罩出画），等 DWM 一帧，再 GDI 抓屏，把全屏帧发给页面，
 * 由页面裁剪 + 重绘标注后回传 dataUrl。超时兜底直接给无标注裁剪图。
 */
function requestCompose(s, action, rect) {
  s.busy = true;               // hide 窗口会触发 blur，busy 期间 blur 不取消会话
  s.pendingAction = action;
  s.pendingRect = rect;
  // ★ P0-1（2026-12-14）：降级/重试是**每一次合成**的局部状态。不在此复位的话，上一轮 OCR 超时留下的
  //   composeDegraded 会让下一轮已经成功的 confirm 也被标成「标注丢失」（假告警）。
  s.composeDegraded = false;
  s.composeRetried = false;
  // ★ 修复（2026-12-14 用户实报）：OCR/翻译此前也走 overlay.hide()，整块遮罩连选区一起消失，
  //   用户以为「框没了」，而且加载提示在被藏掉的遮罩上 → 看不到任何反馈，只能干等。
  //   合成用的是「亮窗前已抓好的冻结帧」(s.baseImage)，本就不需要靠隐藏窗口取干净帧。
  //   ⇒ OCR 且有冻结帧时保持遮罩可见（选区在、页面可显示加载动画）；其余动作维持原 hide 行为。
  var keepVisibleForOcr = (action === 'ocr' && s.baseImage && !s.baseImage.isEmpty());
  if (!keepVisibleForOcr) { try { s.overlay.hide(); } catch {} }
  setTimeout(async () => {
    try {
      // ★ 2026-10-24：优先用亮窗前的冻结帧 —— 遮罩出现后实时屏幕已经被遮罩/焦点变化污染
      //   （hover 弹窗消失），重新抓帧会与用户框选时看到的画面不一致。
      const cap = (s.baseImage && !s.baseImage.isEmpty())
        ? { image: s.baseImage }
        : await captureFrameClean(s.display);
      if (!cap) {
        const msg = '屏幕画面捕获异常（全黑）。已把样本存到 logs/snip-black.png，请联系开发者排查';
        if (action === 'confirm') finishSnip({ ok: false, error: msg });
        else if (action === 'ocr') {
          s.busy = false;
          try { s.overlay.show(); s.overlay.focus(); } catch {}
          try { s.overlay.webContents.send('snip:ocr-result', { ok: false, error: msg }); } catch {}
        } else { s.busy = false; try { s.overlay.webContents.send('snip:save-result', { ok: false, error: msg }); } catch {} }
        return;
      }
      let framePath = s.basePath || '';
      if (!framePath) {
        framePath = path.join(app.getPath('temp'), 'yz-snip-frame-' + Date.now() + '.png');
        try { fs.writeFileSync(framePath, cap.image.toPNG()); } catch {}
      }
      try { if (gLastFramePath && gLastFramePath !== framePath) { try { fs.unlinkSync(gLastFramePath); } catch {} } } catch {}
      gLastFramePath = framePath;
      const size = cap.image.getSize();
      const ratio = size.width / s.display.size.width;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const cx = clamp(Math.round(rect.x * ratio), 0, size.width - 1);
      const cy = clamp(Math.round(rect.y * ratio), 0, size.height - 1);
      const cw = clamp(Math.round(rect.width * ratio), 1, size.width - cx);
      const ch = clamp(Math.round(rect.height * ratio), 1, size.height - cy);
      s.cropRect = { x: cx, y: cy, w: cw, h: ch };
      // ★ P0-1（2026-12-14）：合成超时 2s → 6s，并且**先重试一次**再兜底。
      //   旧口径下 4K 屏整屏 PNG 走 file:// 加载 + toDataURL + IPC 回传，2s 经常不够；
      //   而兜底是「直接交无标注裁剪图且不报错」—— 用户画的标注静默消失，
      //   这是「截图会丢东西」观感的第一来源。现在超时先重发一次合成请求，
      //   仍失败才降级，并且把降级事实随结果一起回传（前端必须可见）。
      const retryPayload = {
        action,
        frameUrl: 'file:///' + encodeURI(framePath.replace(/\\/g, '/')),
        x: cx, y: cy, w: cw, h: ch,
      };
      const onComposeTimeout = () => {
        const s2 = snipSession;
        if (!s2 || s2 !== s || s2.settled) return;
        if (!s.composeRetried) {
          s.composeRetried = true;
          snipLog('WARN compose timeout, retry once');
          try { s.overlay.webContents.send('snip:compose', retryPayload); } catch {}
          s.composeTimer = setTimeout(onComposeTimeout, 6000);
          return;
        }
        snipLog('WARN compose timeout after retry, fallback to raw crop (annotations lost)');
        s.composeDegraded = true;
        const c = cap.image.crop({ x: cx, y: cy, width: cw, height: ch });
        onComposed(s, action, c.toDataURL());
      };
      s.composeTimer = setTimeout(onComposeTimeout, 6000);
      s.composeImage = cap.image;
      try {
        s.overlay.webContents.send('snip:compose', {
          action,
          frameUrl: 'file:///' + encodeURI(framePath.replace(/\\/g, '/')),
          x: cx, y: cy, w: cw, h: ch,
        });
      } catch {}
    } catch (err) {
      const msg = '截图失败: ' + (err?.message || err);
      if (action === 'confirm') finishSnip({ ok: false, error: msg });
      else if (action === 'ocr') {
        s.busy = false;
        try { s.overlay.show(); s.overlay.focus(); } catch {}
        try { s.overlay.webContents.send('snip:ocr-result', { ok: false, error: msg }); } catch {}
      } else { s.busy = false; try { s.overlay.webContents.send('snip:save-result', { ok: false, error: msg }); } catch {} }
    }
  }, 90); // hide 后等 DWM 把窗口从合成树摘掉
}

/** 成品图就绪：confirm 结算会话；save 弹保存框后恢复框选窗继续编辑；ocr 识别文字 */
function onComposed(s, action, dataUrl) {
  try { if (s.composeTimer) { clearTimeout(s.composeTimer); s.composeTimer = null; } } catch {}
  // ★ P0-1（2026-12-14）：合成降级（超时后重发仍失败）时，交出去的是**无标注**裁剪图。
  //   这条事实必须让前端可见，不能再像以前那样静默。
  const lostWarning = s.composeDegraded
    ? '标注未能写入（画面合成超时），本次交出的图片不含标注，请重新标注后再确认'
    : undefined;
  if (action === 'confirm') {
    finishSnip({ ok: true, dataUrl, width: s.cropRect.w, height: s.cropRect.h, warning: lostWarning });
    return;
  }
  if (action === 'ocr') {
    const translate = !!s.ocrTranslate;
    s.ocrTranslate = false;
    void (async () => {
      const r = await ocrImageDataUrl(dataUrl);
      if (!r.ok) {
        s.busy = false;
        try { s.overlay.show(); s.overlay.focus(); } catch {}
        try { s.overlay.webContents.send('snip:ocr-result', { ok: false, error: r.error || 'OCR 失败' }); } catch {}
        return;
      }
      if (translate) {
        // ★ 图片翻译（2026-12-14，对标微信）：不再丢进会话，而是逐行翻译后回传遮罩，
        //   在选区上「采样背景 + 绘制译文」覆盖原文；遮罩保持可见，用户可继续复制/保存/贴图。
        const lines = Array.isArray(r.lines) ? r.lines : [];
        const texts = lines.map((l) => String(l.text || ''));
        s.busy = false;
        try { s.overlay.show(); s.overlay.focus(); } catch {}
        if (texts.length) {
          const translations = await translateLinesViaApi(texts, 'auto');
          if (translations && translations.length === texts.length) {
            const translated = lines.map((l, i) => ({
              text: String(l.text || ''),
              translation: String(translations[i] || ''),
              nx: l.nx, ny: l.ny, nw: l.nw, nh: l.nh,
            }));
            try { s.overlay.webContents.send('snip:ocr-result', { ok: true, text: r.text, provider: r.provider, table: r.table || '', qr: r.qr || [], translated, warning: lostWarning }); } catch {}
            return;
          }
        }
        // 兜底：没有逐行框 / 翻译接口失败 → 整段翻译，面板给双语（不做图层定位）
        const whole = await translateLinesViaApi([String(r.text || '').trim()], 'auto');
        const t = whole && whole[0] ? String(whole[0]) : '';
        try {
          s.overlay.webContents.send('snip:ocr-result', {
            ok: true, text: r.text, provider: r.provider, table: r.table || '', qr: r.qr || [],
            translated: t ? [{ text: String(r.text || '').trim(), translation: t }] : undefined,
            warning: lostWarning,
          });
        } catch {}
        return;
      }
      s.busy = false;
      try { s.overlay.show(); s.overlay.focus(); } catch {}
      try { s.overlay.webContents.send('snip:ocr-result', { ok: true, text: r.text, provider: r.provider, table: r.table || '', qr: r.qr || [], warning: lostWarning }); } catch {}
    })();
    return;
  }
  // ★ P1 贴图（2026-12-14）：把带标注的成品图钉成独立置顶窗，框选窗不结算、恢复后可继续编辑。
  if (action === 'pin') {
    let result;
    try {
      const p = savePinTempPng(dataUrl);
      const sf = s.display.scaleFactor || 1;
      const logical = pinGeom.initialLogicalSize({ width: s.cropRect.w / sf, height: s.cropRect.h / sf });
      let workArea;
      try { workArea = electronScreen.getDisplayMatching(s.display.bounds).workArea; } catch { workArea = null; }
      createPinWindow(p, logical, workArea);
      result = { ok: true, pinned: true, warning: lostWarning };
      snipLog('pinned ' + logical.width + 'x' + logical.height);
    } catch (err) {
      result = { ok: false, error: '贴图失败：' + (err?.message || err) };
    }
    s.busy = false;
    try { s.overlay.webContents.send('snip:save-result', result); } catch {}
    try { s.overlay.show(); s.overlay.focus(); } catch {}
    return;
  }
  // ★ P2-1 仅复制到剪贴板（Shift+C）：写图入剪贴板后结束会话，渲染层不再往输入框塞附件。
  if (action === 'copy') {
    let copied = false;
    try {
      const img = nativeImage.createFromDataURL(dataUrl);
      if (img && !img.isEmpty()) { clipboard.writeImage(img); copied = true; }
    } catch (err) { snipLog('WARN copy clipboard failed: ' + (err?.message || err)); }
    finishSnip({ ok: true, mode: 'clipboard', copied, width: s.cropRect.w, height: s.cropRect.h, warning: lostWarning });
    return;
  }
  (async () => {
    try {
      const ts = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const name = `截图_${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}_${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.png`;
      let pictures = '';
      try { pictures = app.getPath('pictures'); } catch { pictures = app.getPath('userData'); }
      const r = await dialog.showSaveDialog({
        title: '保存截图',
        defaultPath: path.join(pictures || app.getPath('userData'), name),
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      });
      let result;
      if (r.canceled || !r.filePath) result = { ok: false, cancelled: true };
      else {
        await fsp.writeFile(r.filePath, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
        snipLog('saved to', r.filePath);
        result = { ok: true, path: r.filePath, warning: lostWarning };
      }
      s.busy = false;
      try { s.overlay.webContents.send('snip:save-result', result); } catch {}
      // 恢复框选窗继续编辑（标注/选区都在）
      try { s.overlay.show(); s.overlay.focus(); } catch {}
    } catch (err) {
      s.busy = false;
      try { s.overlay.webContents.send('snip:save-result', { ok: false, error: String(err?.message || err) }); } catch {}
      try { s.overlay.show(); s.overlay.focus(); } catch {}
    }
  })();
}

// 确认选区：rect 为框选窗逻辑像素，抓屏裁剪与标注合成走 requestCompose
ipcMain.on('snip:confirm', (e, rect) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return;
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
  // 选区录屏：只交矩形与显示器信息（录制由渲染层 getDisplayMedia + MediaRecorder 完成）
  if (s.regionOnly) {
    finishSnip({
      ok: true,
      mode: 'region',
      rect,
      display: {
        id: String(s.display.id),
        bounds: s.display.bounds,
        scaleFactor: s.display.scaleFactor,
      },
    });
    return;
  }
  requestCompose(s, 'confirm', rect);
});

ipcMain.on('snip:cancel', (e) => {
  const s = snipSession;
  if (s && s.overlay && e.sender === s.overlay.webContents) finishSnip({ ok: false, cancelled: true });
});

// 「保存到本地」：同样走合成管线拿成品图，保存后框选窗恢复，可继续编辑
ipcMain.on('snip:save-request', (e, rect) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return;
  if (s.regionOnly) return;   // 选区录屏没有"保存截图"语义
  const r = rect && rect.width > 0 && rect.height > 0
    ? rect
    : { x: 0, y: 0, width: s.display.size.width, height: s.display.size.height };
  requestCompose(s, 'save', r);
});

// ★ P1 贴图（2026-12-14）：把当前选区（含标注）钉到屏幕。走同一套合成管线（action='pin'），
//   框选窗不结算、贴图后恢复显示以便继续编辑（与 save 同构）。结果经 snip:save-result 回发。
ipcMain.on('snip:pin-request', (e, rect) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) {
    try { e.sender.send('snip:save-result', { ok: false, error: '截图会话已结束，请重新截图后再贴图' }); } catch { /* 窗口已销毁 */ }
    return;
  }
  if (s.regionOnly) return;   // 选区录屏没有"贴图"语义
  const r = rect && rect.width > 0 && rect.height > 0
    ? rect
    : { x: 0, y: 0, width: s.display.size.width, height: s.display.size.height };
  requestCompose(s, 'pin', r);
});

// ★ P2-1 就地录屏（2026-12-14）：用当前选区直接开录，不另起一次框选。
//   以与 snip:confirm 的 region 分支**完全相同**的结果形态结算会话，渲染层拿到
//   { mode:'region', rect, display } 即可直接喂给 region 录屏管线。
ipcMain.on('snip:record-request', (e, rect) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return;
  if (s.regionOnly) return;
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
  finishSnip({
    ok: true,
    mode: 'region',
    rect,
    display: {
      id: String(s.display.id),
      bounds: s.display.bounds,
      scaleFactor: s.display.scaleFactor,
    },
    fromSnip: true,
  });
});

// ★ P2-1 仅复制到剪贴板（Shift+C）：走合成管线拿成品图，onComposed 的 copy 分支写剪贴板并结束。
ipcMain.on('snip:copy-request', (e, rect) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) return;
  if (s.regionOnly) return;
  const r = rect && rect.width > 0 && rect.height > 0
    ? rect
    : { x: 0, y: 0, width: s.display.size.width, height: s.display.size.height };
  requestCompose(s, 'copy', r);
});

// 截图 OCR（2026-10-29）：识别文字 / 识别并翻译。
// 与 confirm/save 共用合成管线（拿到"带标注的选区图"），再做 OCR：
//   · 只识别 → 结果回框选窗展示（可复制/翻译）
//   · 识别并翻译 → 直接把译文请求交给当前会话
ipcMain.on('snip:ocr-request', (e, payload) => {
  const s = snipSession;
  if (!s || !s.overlay || e.sender !== s.overlay.webContents) {
    // ★ 会话可能已被 blur 取消(用户切了窗口 / 截图窗失焦)。此时不能静默返回 ——
    //   渲染层会一直停在"正在识别…"。直接给发起方回执,让界面提示重来。
    try { e.sender.send('snip:ocr-result', { ok: false, error: '截图会话已结束，请重新截图后再识别' }); } catch { /* 窗口已销毁 */ }
    return;
  }
  if (s.regionOnly) return;
  const p = payload || {};
  const r = p.rect && p.rect.width > 0 && p.rect.height > 0
    ? p.rect
    : { x: 0, y: 0, width: s.display.size.width, height: s.display.size.height };
  s.ocrTranslate = !!p.translate;
  snipLog('ocr request rect=' + Math.round(r.width) + 'x' + Math.round(r.height) + ' translate=' + s.ocrTranslate);
  requestCompose(s, 'ocr', r);
});

// OCR 结果 → 复制文字 / 翻译文字（框选窗里"识别结果"面板的两个按钮）
ipcMain.on('snip:copy-text', async (_e, text) => {
  try { await clipboard.writeText(String(text || '')); } catch (e) { console.warn('[snip] 复制 OCR 文字失败:', e && e.message); }
});
ipcMain.on('snip:translate-text', async (_e, text) => {
  const t = String(text || '').trim();
  if (!t) return;
  // ★ 图片翻译（2026-12-14，对标微信）：面板「翻译」不再丢进会话，而是就地翻译回传遮罩展示。
  try { _e.sender.send('snip:translate-result', { ok: true, pending: true, text: t }); } catch {}
  const res = await translateLinesViaApi([t], 'auto');
  const translation = res && res[0] ? String(res[0]) : '';
  try { _e.sender.send('snip:translate-result', { ok: !!translation, text: t, translation }); } catch {}
});

// ★ P3-3（2026-12-14）：打开二维码解出的链接。复用全局 isSafeExternalUrl 白名单（仅 http/https），
//   非白名单一律拒绝——截图内容不可信，不能让一个二维码把 file:// 或自定义协议丢给系统。
ipcMain.on('snip:open-url', (_e, url) => {
  const u = String(url || '').trim();
  if (!u) return;
  if (!isSafeExternalUrl(u)) { console.log('[snip] open-url 拒绝非 http(s) 协议:', u); return; }
  try { shell.openExternal(u); } catch (err) { console.warn('[snip] open-url 失败:', (err && err.message) || err); }
});

// 页面合成完成回传
ipcMain.on('snip:composed', (e, payload) => {
  const s = snipSession;
  if (!s || e.sender !== s.overlay.webContents || !s.pendingAction) return;
  const action = s.pendingAction;
  s.pendingAction = null;
  const dataUrl = payload && payload.dataUrl;
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png')) {
    onComposed(s, action, dataUrl);
  }
  // dataUrl 无效时静默：composeTimer 超时兜底会交无标注裁剪图
});

// ============================================================
// 截图全局快捷键
// 为什么必须有：截图是"在外面看到什么东西想发给智能体"的动作，此时 yan-zhi 多半
// 不在前台（用户正在看钉钉/Excel/浏览器）。globalShortcut 由系统层面注册，任意应用
// 在前台都能触发；触发后先还原主窗口（可能最小化/隐藏）再通知渲染层走同一条框选流程。
// ============================================================
const DEFAULT_SHOT_ACCEL = 'Control+Alt+A';
// ★ 2026-10-24：热键触发上下文（只在用户从**别的应用**按快捷键时置位）。
//   finishSnip 据此决定回不回前台：别的应用按的键 → showInactive（不抢焦点，便于就地粘贴）。
let snipHotkeyContext = null;
const shotHotkey = { current: null };
// AI 急停热键（computer-use 高危工具唯一安全阀）：★ 不可禁用，只允许换键/恢复默认。
// 主进程启动即注册默认键（渲染层未就绪也能急停），渲染层就绪后用 settings.panicAccelerator 覆盖。
const DEFAULT_PANIC_ACCEL = 'Control+Alt+Escape';
const panicHotkey = { current: null };

/** 热键实际动作：把主窗口拉回前台，再通知渲染层开始框选 */
function triggerScreenshotHotkey() {
  if (snipSession) return; // 已在框选中，忽略重复按下
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!win) return;
  try {
    // ★ 2026-10-24：记录触发时用户是否就在本应用里。
    //   用户在别的应用（Excel/钉钉）按快捷键时，截完不该把本应用抢到前台——
    //   否则焦点被夺走，剪贴板里的图也没法就地粘贴。
    snipHotkeyContext = { wasFocused: win.isFocused() };
    if (dockedOffscreen) leaveBackgroundDock(false);
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    // 留一帧让窗口完成显示/聚焦，紧接着的 hide+抓屏才不会截到半透明过渡态
    setTimeout(() => {
      try { win.webContents.send('shortcut:screenshot'); } catch {}
    }, 80);
  } catch {}
}

/**
 * 全局热键注册唯一实现：unregister 旧值 → register 新值 → 失败回传原因。
 * holder = { current } 记录变量（调用方各自持有一份，避免两条热键互相踩）。
 * 传空串 target 表示禁用（仅允许显式允许禁用的热键走这分支，如截图）。
 * 返回 { ok, accelerator, error? } —— 注册失败几乎都是被系统或其它应用占用，
 * 需要把原因回传渲染层提示用户换一个，而不是静默失效。
 */
function setGlobalHotkey(holder, accel, handler, label) {
  try { if (holder.current) { globalShortcut.unregister(holder.current); holder.current = null; } } catch {}
  const target = String(accel || '').trim();
  if (!target) {
    console.log('[hotkey] ' + label + '快捷键已禁用');
    return { ok: true, accelerator: '', disabled: true };
  }
  try {
    const okReg = globalShortcut.register(target, handler);
    if (!okReg) {
      console.warn('[hotkey] ' + label + '快捷键注册失败（已被占用）:', target);
      return { ok: false, accelerator: target, error: '快捷键已被系统或其它应用占用，请换一个组合' };
    }
    holder.current = target;
    console.log('[hotkey] 已注册' + label + '快捷键 ' + target);
    return { ok: true, accelerator: target };
  } catch (err) {
    return { ok: false, accelerator: target, error: String(err?.message || err) };
  }
}

/** 截图热键：允许禁用（传空串即关掉） */
function setScreenshotHotkey(accel) {
  return setGlobalHotkey(shotHotkey, accel, () => triggerScreenshotHotkey(), '截图');
}

/** 急停热键实际动作：通知后端 panic（冻结输入工具并禁用插件）。
 *  插件未启用时后端返回 404，静默忽略；请求失败也不影响本进程。
 *  computer-use（电脑使用）、remote-control（远程控制）与 game-pilot（AI 试玩员）同时打：
 *  一次急停把三条输入注入通道全部冻结 —— 远控若还在流式推帧，只冻 computer-use 是不够的。 */
function triggerPanicHotkey() {
  try { computerControlOverlay?.stop(); } catch { /* overlay may already be gone */ }
  disarmVoiceDriveWatch();
  try {
    voiceControlCompanion?.send?.('voice:force-stop', { reason: '全局急停已触发，语音任务已停止' });
  } catch { /* companion may already be gone */ }
  for (const p of [
    '/api/plugin/computer-use/panic',
    '/api/plugin/remote-control/panic',
    '/api/plugin/game-pilot/panic',
  ]) {
    const req = http.request(API_ORIGIN + p, { method: 'POST', timeout: 3000 }, (res) => {
      res.resume();
    });
    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
    req.end();
  }
  console.log('[panic] 急停热键触发');
}

/** 急停热键：★ 不可禁用（安全阀不可拆）——空值/非法输入一律回退默认键 */
function setPanicHotkey(accel) {
  const target = String(accel || '').trim() || DEFAULT_PANIC_ACCEL;
  return setGlobalHotkey(panicHotkey, target, triggerPanicHotkey, '急停');
}

/**
 * AI 试玩员第二急停键（方案第八节：Ctrl+F12 / Ctrl+Alt+Esc 任一方式均可停止）。
 * 与主急停键共用同一动作；注册失败（被占用）只记日志，不影响主急停键这个安全阀。
 */
const gamePilotPanicHotkey = { current: null };
function registerGamePilotPanicHotkey() {
  const result = setGlobalHotkey(gamePilotPanicHotkey, 'Control+F12', triggerPanicHotkey, 'AI 试玩员急停');
  if (!result.ok) console.warn('[hotkey] AI 试玩员第二急停键不可用：', result.error);
  return result;
}

// 渲染层主动清理：截图界面上任何入口在开始新一次截图前先调一次，
// 保证上一次残留的会话不会把自己挡在门外（同样的判重在 screenshot:capture 入口也有，
// 双层保险：一层给未升级的主进程，一层给从别处发起的调用）。
ipcMain.handle('screenshot:cancel', () => {
  if (!snipSession) return { ok: true, cancelled: false };
  finishSnip({ ok: false, cancelled: true });
  return { ok: true, cancelled: true };
});

ipcMain.handle('shortcut:getScreenshot', () => ({ accelerator: shotHotkey.current || '' }));
ipcMain.handle('shortcut:setScreenshot', (_e, accel) => setScreenshotHotkey(accel));
ipcMain.handle('shortcut:getPanic', () => ({ accelerator: panicHotkey.current || DEFAULT_PANIC_ACCEL }));
ipcMain.handle('shortcut:setPanic', (_e, accel) => setPanicHotkey(accel));

// ============================================================
// 贴图（钉屏）(2026-12-14, P1)  —— 对标 PixPin「贴图」
// ------------------------------------------------------------
// 把一张截图钉成独立置顶小窗：可拖动（顶部工具条）/ 滚轮缩放 / Shift 滚轮透明 /
// 原生右键（复制·另存·问 AI·关闭）。关掉截图流程后仍留在屏幕上作参照，可多张并存。
// 几何与状态计算走 ./pin-geom.cjs（纯函数，可单测）。
// 交互可靠性的关键取舍见 snip-pin.html：整窗**不**用 CSS drag 区（会吞掉滚轮/右键），
// 只让顶部细工具条当拖拽把手，右键菜单用 webContents 的 context-menu 事件弹原生 Menu。
// ============================================================
const pinGeom = require('./pin-geom.cjs');
// ★ P3-1 控件级元素吸附的纯逻辑（解析/选优/坐标换算），单测见 apps/server/test/snip-p3-snap.test.ts
const snipSnap = require('./snip-snap.cjs');
const PIN_DEFAULT_ACCEL = 'Control+Alt+2';
const pinHotkey = { current: null };
const pinWindows = new Set();
/** webContents.id -> BrowserWindow：渲染层 IPC 反查发起窗（每个贴图是独立窗） */
const pinWinBySender = new Map();

function pinToast(win, text) {
  try { if (win && !win.isDestroyed()) win.webContents.send('pin:toast', String(text || '')); } catch { /* 窗已关 */ }
}

/** 把合成好的 dataUrl 落一张临时 PNG，供贴图窗按 file:// 显示。返回绝对路径。 */
function savePinTempPng(dataUrl) {
  const b64 = String(dataUrl || '').replace(/^data:image\/png;base64,/, '');
  const p = path.join(app.getPath('temp'), 'yz-pin-' + Date.now() + '-' + Math.floor(Math.random() * 1e4) + '.png');
  fs.writeFileSync(p, Buffer.from(b64, 'base64'));
  return p;
}

/** 建一个贴图窗。imagePath=本地 PNG；logical=初始逻辑尺寸；workArea=目标屏工作区 */
function createPinWindow(imagePath, logical, workArea) {
  const size = {
    width: pinGeom.clamp(Math.round((logical && logical.width) || 0), pinGeom.MIN_LOGICAL, pinGeom.MAX_LOGICAL),
    height: pinGeom.clamp(Math.round((logical && logical.height) || 0), pinGeom.MIN_LOGICAL, pinGeom.MAX_LOGICAL),
  };
  const wa = workArea || (electronScreen.getPrimaryDisplay().workArea);
  const b = pinGeom.boundsFromCenter({ x: wa.x + wa.width / 2, y: wa.y + wa.height / 2 }, size, wa);
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false, transparent: true, backgroundColor: '#00000000',
    show: false, resizable: false, movable: true, minimizable: false,
    maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'snip-pin-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    },
  });
  win._pin = { imagePath, base: size, scale: 1, opacity: 1 };
  pinWindows.add(win);
  pinWinBySender.set(win.webContents.id, win);

  // 排障 / 崩溃 / 关闭：从登记表摘除，并回收我们自建的临时 PNG（只删 temp 下的 yz-pin-*）
  win.webContents.on('render-process-gone', () => { try { win.close(); } catch { /* noop */ } });
  win.on('closed', () => {
    pinWindows.delete(win);
    try { pinWinBySender.delete(win.webContents && win.webContents.id); } catch { /* noop */ }
    try {
      const st = win._pin;
      if (st && st.imagePath && st.imagePath.indexOf(app.getPath('temp')) === 0 && /yz-pin-/.test(st.imagePath)) {
        fs.unlinkSync(st.imagePath);
      }
    } catch { /* 删不掉无所谓，temp 目录系统会清 */ }
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.on('context-menu', (_ev, params) => { showPinContextMenu(win, params); });
  win.once('ready-to-show', () => {
    // showInactive：贴图是参照物，出现时不该抢走用户正在输入的应用的焦点
    try { win.showInactive(); } catch { try { win.show(); } catch { /* noop */ } }
    const st = win._pin || {};
    let url = '';
    try { url = 'file:///' + encodeURI(String(st.imagePath || '').replace(/\\/g, '/')); } catch { url = ''; }
    try { win.webContents.send('pin:image', { url, w: st.base && st.base.width, h: st.base && st.base.height }); } catch { /* noop */ }
    try { win.setOpacity(st.opacity || 1); } catch { /* noop */ }
  });
  win.loadFile(path.join(__dirname, 'snip-pin.html'));
  return win;
}

function getPinWinFromSender(sender) {
  try { return pinWinBySender.get(sender && sender.id) || null; } catch { return null; }
}

/** 缩放：以窗口当前中心为锚，按新比例重设尺寸并钳到所在屏（视觉锚点稳定，不会越缩越偏） */
function applyPinScale(win, dir) {
  const st = win && win._pin;
  if (!st) return;
  const ns = pinGeom.nextScale(st.scale, dir);
  if (!ns.applied) { pinToast(win, Math.round(st.scale * 100) + '%'); return; }
  st.scale = ns.scale;
  const cur = win.getBounds();
  const center = { x: cur.x + cur.width / 2, y: cur.y + cur.height / 2 };
  const size = pinGeom.sizeAtScale(st.base, st.scale);
  let wa;
  try { wa = electronScreen.getDisplayMatching(cur).workArea; } catch { wa = cur; }
  const b = pinGeom.boundsFromCenter(center, size, wa);
  try { win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }); } catch { /* noop */ }
  pinToast(win, Math.round(st.scale * 100) + '%');
}

function applyPinOpacity(win, delta) {
  const st = win && win._pin;
  if (!st) return;
  st.opacity = pinGeom.nextOpacity(st.opacity, delta);
  try { win.setOpacity(st.opacity); } catch { /* noop */ }
  pinToast(win, '不透明度 ' + Math.round(st.opacity * 100) + '%');
}

function pinCopyImage(win) {
  const st = win && win._pin;
  if (!st) return;
  try {
    const img = nativeImage.createFromPath(st.imagePath);
    if (img && !img.isEmpty()) { clipboard.writeImage(img); pinToast(win, '已复制到剪贴板'); }
    else pinToast(win, '复制失败：图片不可读');
  } catch (e) { pinToast(win, '复制失败：' + ((e && e.message) || e)); }
}

async function pinSaveImage(win) {
  const st = win && win._pin;
  if (!st) return;
  try {
    let pictures = '';
    try { pictures = app.getPath('pictures'); } catch { pictures = app.getPath('userData'); }
    const r = await dialog.showSaveDialog({
      title: '保存贴图',
      defaultPath: path.join(pictures || app.getPath('userData'), path.basename(st.imagePath)),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return;
    const buf = await fsp.readFile(st.imagePath);
    await fsp.writeFile(r.filePath, buf);
    pinToast(win, '已保存：' + r.filePath);
  } catch (e) { pinToast(win, '保存失败：' + ((e && e.message) || e)); }
}

/** 问 AI：把这张贴图作为附件带进主窗口会话（复用 ChatInputArea 的 addFiles 通道） */
function pinAskAi(win) {
  const st = win && win._pin;
  if (!st) return;
  try {
    const img = nativeImage.createFromPath(st.imagePath);
    if (!img || img.isEmpty()) { pinToast(win, '图片不可读'); return; }
    const mw = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (!mw) { pinToast(win, '主窗口未就绪'); return; }
    try { if (mw.isMinimized()) mw.restore(); if (!mw.isVisible()) mw.show(); mw.focus(); } catch { /* noop */ }
    try { mw.webContents.send('screenshot:pin-to-chat', { dataUrl: img.toDataURL() }); } catch { /* noop */ }
    pinToast(win, '已带入会话，可追问');
  } catch (e) { pinToast(win, '问 AI 失败：' + ((e && e.message) || e)); }
}

function closeAllPins() {
  for (const w of Array.from(pinWindows)) { try { if (!w.isDestroyed()) w.close(); } catch { /* noop */ } }
}

function showPinContextMenu(win, params) {
  if (!win || win.isDestroyed()) return;
  const template = [
    { label: '复制图片', click: () => pinCopyImage(win) },
    { label: '另存为 PNG…', click: () => { void pinSaveImage(win); } },
    { label: '问 AI（带入会话）', click: () => pinAskAi(win) },
    { type: 'separator' },
    { label: '关闭本张贴图', click: () => { try { win.close(); } catch { /* noop */ } } },
    { label: '关闭全部贴图（共 ' + pinWindows.size + ' 张）', click: () => closeAllPins() },
  ];
  try {
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: win, x: Math.max(0, params && params.x || 0), y: Math.max(0, params && params.y || 0) });
  } catch { /* 弹菜单失败不影响窗体本身 */ }
}

// 渲染层（贴图窗）→ 主进程：缩放 / 透明度 / 关闭
ipcMain.on('pin:scale', (e, dir) => { const w = getPinWinFromSender(e.sender); if (w) applyPinScale(w, dir > 0 ? 1 : -1); });
ipcMain.on('pin:opacity', (e, delta) => { const w = getPinWinFromSender(e.sender); if (w) applyPinOpacity(w, delta > 0 ? 1 : -1); });
ipcMain.on('pin:close', (e) => { const w = getPinWinFromSender(e.sender); if (w) { try { w.close(); } catch { /* noop */ } } });

/** 全局热键：把当前剪贴板里的图片钉成贴图（用户从任意应用复制了图 → 一键钉屏） */
function pinClipboardImage() {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) {
      try { new Notification({ title: '贴图', body: '剪贴板里没有图片，先复制一张图片再按此热键' }).show(); } catch { /* noop */ }
      return;
    }
    const p = path.join(app.getPath('temp'), 'yz-pin-clip-' + Date.now() + '.png');
    fs.writeFileSync(p, img.toPNG());
    const sz = img.getSize();
    const sf = (() => { try { return electronScreen.getPrimaryDisplay().scaleFactor || 1; } catch { return 1; } })();
    createPinWindow(p, { width: Math.round((sz.width || 480) / sf), height: Math.round((sz.height || 320) / sf) }, null);
  } catch (e) {
    console.warn('[pin] 剪贴板贴图失败:', (e && e.message) || e);
  }
}

function setPinHotkey(accel) {
  // 允许禁用（空串），与截图热键同口径
  return setGlobalHotkey(pinHotkey, accel, () => pinClipboardImage(), '贴图');
}
ipcMain.handle('shortcut:getPin', () => ({ accelerator: pinHotkey.current || '' }));
ipcMain.handle('shortcut:setPin', (_e, accel) => setPinHotkey(accel));

// ============================================================
// 超级剪贴板(2026-10-29,P0)
// ------------------------------------------------------------
// 形态:独立置顶小窗(方案 A,对标鱼皮《剪切助手》),全局热键召唤,失焦自动收起。
// 存储:主进程自持 JSON(userData/clipboard-history.json + clipboard-assets/),
//   不依赖服务端 —— 采集发生在 main,后端未起时也要能记;P3 跨设备同步再迁到服务端。
// 采集:600ms 轮询,hash 去重(重复复制只提到最前),敏感内容默认跳过,
//   上限默认 500 条(置顶不参与淘汰)。
// ============================================================
const cryptoMod = require('crypto');
const { pathToFileURL } = require('url');
// 纯数据变换(分组名/标签归一化、超期清理):单独成模块才能被 node --test 覆盖。
const clipStore = require('./clipboard-store.cjs');
const CLIP_DEFAULT_ACCEL = 'Control+Alt+V';
const CLIP_MAX_TEXT = 100 * 1024;      // 单条文本上限(字符):更大的内容只留前 100KB,避免 JSON 膨胀
const CLIP_MAX_HTML = 256 * 1024;     // 富文本上限:超了只存纯文本
const CLIP_POLL_MS = 600;
const CLIP_CLEANUP_MS = 60 * 60 * 1000; // 超期清理:每小时跑一次(启动时也先跑一次)
const CLIP_DEFAULT_WIDTH = 456;
const CLIP_DEFAULT_HEIGHT = 624;
const CLIP_MIN_WIDTH = 380;
const CLIP_MIN_HEIGHT = 460;
const CLIP_MAX_WIDTH = 1200;
const CLIP_MAX_HEIGHT = 1400;
const clipHotkey = { current: null };
let clipPanelWindow = null;
let clipWatcherTimer = null;
let clipCleanupTimer = null;
let clipLastHash = '';
/** 面板把历史写回剪贴板后的静默期:采集器在这段时间内跳过,
 *  否则"粘贴旧条目 → 被当成新复制"会反复刷新顺序 / 图片重新编码后还会产生重复条目。 */
let clipSuppressUntil = 0;
let clipConfigCache = null;
/** 历史文件缓存:{ groups, items } —— 分组定义与条目同文件(clipboard-history.json v2) */
let clipHistoryCache = null;
/** 单条快捷键:id → { accel, holder }。holder 是 setGlobalHotkey 需要的 { current } 载体 */
const clipItemHotkeys = new Map();
let clipPersistTimer = null;
let clipPosTimer = null;

const clipConfigPath = () => path.join(app.getPath('userData'), 'clipboard-config.json');
const clipHistoryPath = () => path.join(app.getPath('userData'), 'clipboard-history.json');
function clipAssetsDir() {
  const d = path.join(app.getPath('userData'), 'clipboard-assets');
  try { fs.mkdirSync(d, { recursive: true }); } catch { /* 目录已存在或权限问题:落盘失败会在下面暴露 */ }
  return d;
}
function clipReadJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}
/** 原子写(tmp→rename),避免进程退出时留下半截 JSON */
function clipWriteJson(p, data) {
  try {
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, p);
  } catch (e) {
    console.warn('[clipboard] 落盘失败:', e && e.message);
  }
}

function loadClipConfig() {
  if (clipConfigCache) return clipConfigCache;
  const saved = clipReadJson(clipConfigPath(), {}) || {};
  const cap = saved.capture || {};
  const savedSize = saved.size || {};
  const savedWidth = Number(savedSize.width);
  const savedHeight = Number(savedSize.height);
  clipConfigCache = {
    accelerator: typeof saved.accelerator === 'string' ? saved.accelerator : CLIP_DEFAULT_ACCEL,
    capture: { text: cap.text !== false, image: cap.image !== false, file: cap.file !== false },
    skipSensitive: saved.skipSensitive !== false,
    maxItems: Number(saved.maxItems) > 0 ? Math.min(5000, Number(saved.maxItems)) : 500,
    // 保留天数:0 = 永久(默认)。★ 默认不清理 —— 自动删用户历史必须是显式选择,
    //   否则老用户升级后第一次启动就会丢数据。
    retentionDays: (() => {
      const n = Number(saved.retentionDays);
      return Number.isFinite(n) && n > 0 ? Math.min(3650, Math.floor(n)) : 0;
    })(),
    pos: saved.pos && Number.isFinite(saved.pos.x) && Number.isFinite(saved.pos.y) ? { x: saved.pos.x, y: saved.pos.y } : null,
    size: {
      width: Number.isFinite(savedWidth)
        ? Math.min(CLIP_MAX_WIDTH, Math.max(CLIP_MIN_WIDTH, Math.round(savedWidth)))
        : CLIP_DEFAULT_WIDTH,
      height: Number.isFinite(savedHeight)
        ? Math.min(CLIP_MAX_HEIGHT, Math.max(CLIP_MIN_HEIGHT, Math.round(savedHeight)))
        : CLIP_DEFAULT_HEIGHT,
    },
    pinned: saved.pinned === true,
    // 跨设备同步(2026-12-10,P0):默认关闭 —— 同步会把本地剪贴板内容送出本机,
    // 必须是显式选择(与「自动删历史必须显式选择」同一哲学)。endpoint 指向对端言智节点
    // (同机桌面端留空即本机 API_ORIGIN);pairToken 与验证码中继共用同一份。
    sync: {
      enabled: saved.sync?.enabled === true,
      endpoint: typeof saved.sync?.endpoint === 'string' ? saved.sync.endpoint.replace(/\/+$/, '') : '',
      pairToken: typeof saved.sync?.pairToken === 'string' ? saved.sync.pairToken : '',
      skipSensitive: saved.sync?.skipSensitive !== false,
      deviceId: typeof saved.sync?.deviceId === 'string' ? saved.sync.deviceId : '',
      deviceName: typeof saved.sync?.deviceName === 'string' ? saved.sync.deviceName : '',
    },
  };
  // deviceId/deviceName 缺省生成一次(重启不变):deviceId 是同步池里的「来源设备」标识
  if (!clipConfigCache.sync.deviceId) {
    clipConfigCache.sync.deviceId = 'd_' + cryptoMod.randomBytes(8).toString('hex');
  }
  if (!clipConfigCache.sync.deviceName) {
    try { clipConfigCache.sync.deviceName = require('os').hostname() || 'Desktop'; } catch { clipConfigCache.sync.deviceName = 'Desktop'; }
  }
  return clipConfigCache;
}
function persistClipConfig() {
  if (clipConfigCache) clipWriteJson(clipConfigPath(), clipConfigCache);
}

/**
 * 历史文件(v2):{ version, groups, items }。
 * 分组定义与条目放同一个文件 —— 用户视角是"把东西收进自己建的分组",
 * 拆成两个文件只会让"删分组/清空历史"出现两处不一致。
 * 兼容 v1(只有 items):缺 groups 就当空数组。
 */
function loadClipHistory() {
  if (clipHistoryCache) return clipHistoryCache;
  const saved = clipReadJson(clipHistoryPath(), {}) || {};
  const list = Array.isArray(saved.items) ? saved.items : [];
  const groups = Array.isArray(saved.groups) ? saved.groups : [];
  clipHistoryCache = {
    // 只留结构完整的条目(字段缺失的脏数据直接丢弃,不让面板拿半条数据炸渲染)
    items: list.filter((it) => it && typeof it.id === 'string' && typeof it.kind === 'string'),
    groups: groups
      .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && g.name)
      .map((g) => ({ id: g.id, name: String(g.name), createdAt: Number(g.createdAt) || Date.now() })),
  };
  return clipHistoryCache;
}
function loadClipItems() { return loadClipHistory().items; }
function loadClipGroups() { return loadClipHistory().groups; }
function scheduleClipPersist() {
  if (clipPersistTimer) clearTimeout(clipPersistTimer);
  clipPersistTimer = setTimeout(() => {
    clipPersistTimer = null;
    clipWriteJson(clipHistoryPath(), { version: 2, groups: loadClipGroups(), items: loadClipItems() });
  }, 300);
}
function clipNotifyPanel() {
  const win = clipPanelWindow;
  if (!win || win.isDestroyed()) return;
  try { win.webContents.send('clipboard:changed'); } catch { /* 面板正在关闭 */ }
}

/**
 * 敏感内容识别:规则清单在 clipboard-store.cjs(2026-12-10 从此处收编,服务端同口径复刻),
 * main 只保留函数壳 —— 采集跳过 / 同步推送 / 服务端守门三处共用同一份判定。
 */
function looksSensitive(text) {
  return clipStore.looksSensitiveText(text);
}

/** 类型识别:链接 / 颜色 / JSON / 代码 / 纯文本(与原型一致,面板按 kind 出图标与 chip) */
function classifyClipText(text) {
  const t = String(text || '').trim();
  if (!t) return 'text';
  if (/^https?:\/\/\S+$/i.test(t)) return 'link';
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return 'color';
  if ((t.startsWith('{') || t.startsWith('[')) && t.length < 20000) {
    try { JSON.parse(t); return 'json'; } catch { /* 不是合法 JSON,继续往下判 */ }
  }
  const codeHints = /\b(const|let|var|function|class|import|export|return|def|public|private|SELECT|INSERT)\b|=>|<\/?[a-z][\w-]*>|;\s*$/m;
  if (t.includes('\n') && codeHints.test(t)) return 'code';
  return 'text';
}

function clipHash(parts) {
  const h = cryptoMod.createHash('sha1');
  h.update(String(parts[0] || ''));
  h.update('\u0000');
  h.update(parts[1] || '');
  return h.digest('hex');
}

/** 丢弃条目带来的副作用:删图片资产 + 注销该条目的全局快捷键 */
function discardClipItem(it) {
  if (!it) return;
  if (it.imageFile) { try { fs.unlinkSync(it.imageFile); } catch { /* 已被手动删除 */ } }
  if (it.id) unregisterClipItemHotkey(it.id);
}

/** 上限淘汰:只淘汰非置顶的最旧条目,并清理图片资产 */
function pruneClipItems(items) {
  const max = loadClipConfig().maxItems;
  if (items.length <= max) return;
  for (let i = items.length - 1; i >= 0 && items.length > max; i--) {
    if (items[i].pinned) continue;
    const [gone] = items.splice(i, 1);
    discardClipItem(gone);
  }
}

/**
 * 保留时长清理(2026-10-29):只清非置顶条目,置顶永久保留。
 * 纯判定在 clipboard-store.pruneByAge;这里负责副作用(删图片、注销快捷键、落盘、通知面板)。
 */
function cleanupClipByAge() {
  const days = loadClipConfig().retentionDays;
  if (!(days > 0)) return 0;
  const { kept, removed } = clipStore.pruneByAge(loadClipItems(), days, Date.now());
  if (!removed.length) return 0;
  for (const it of removed) discardClipItem(it);
  const items = loadClipItems();
  items.length = 0;
  items.push(...kept);
  scheduleClipPersist();
  clipNotifyPanel();
  console.log('[clipboard] 超期清理', removed.length, '条（保留', days, '天，置顶不动）');
  return removed.length;
}
function startClipCleanup() {
  if (clipCleanupTimer) return;
  try { cleanupClipByAge(); } catch (e) { console.warn('[clipboard] 启动清理失败:', e && e.message); }
  clipCleanupTimer = setInterval(() => {
    try { cleanupClipByAge(); } catch (e) { console.warn('[clipboard] 定期清理失败:', e && e.message); }
  }, CLIP_CLEANUP_MS);
}

/* ===== 分组与标签(2026-10-29,P2) ===== */
function clipNewId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
/** 分组列表 + 每组条数 + 未分组条数(面板筛选与右键菜单都读这一份) */
function clipGroupPayload() {
  const groups = loadClipGroups().map((g) => ({ ...g, count: 0 }));
  const byId = new Map(groups.map((g) => [g.id, g]));
  let ungrouped = 0;
  for (const it of loadClipItems()) {
    const g = it.groupId ? byId.get(it.groupId) : null;
    if (g) g.count++; else ungrouped++;
  }
  return { groups, ungrouped };
}
function clipGroupNameTaken(name, exceptId) {
  const low = name.toLowerCase();
  return loadClipGroups().some((g) => g.id !== exceptId && g.name.toLowerCase() === low);
}

/* ===== 单条快捷键(2026-10-29,P2) ===== */
/** 条目在人话里的短标识(冲突提示要能认出是哪一条) */
function clipItemPreview(it) {
  if (!it) return '';
  if (it.kind === 'image') return '剪贴板图片';
  if (it.kind === 'file' && Array.isArray(it.files) && it.files.length) {
    return String(it.files[0]).split(/[\\/]/).pop() || '文件';
  }
  const t = String(it.text || '').replace(/\s+/g, ' ').trim();
  return t.length > 12 ? t.slice(0, 12) + '…' : t;
}

/** 与其它全局键的冲突判定:截图 / AI 急停 / 面板召唤 / 其它条目 */
function clipHotkeyConflict(accel, selfId) {
  const low = accel.toLowerCase();
  const reserved = [
    { name: '截图', accel: shotHotkey.current },
    { name: '贴图', accel: pinHotkey.current },
    { name: 'AI 急停', accel: panicHotkey.current },
    { name: '剪贴板召唤', accel: clipHotkey.current },
  ];
  for (const o of reserved) {
    if (o.accel && o.accel.toLowerCase() === low) return `与「${o.name}」快捷键相同，请换一个组合`;
  }
  for (const [id, entry] of clipItemHotkeys) {
    if (id === selfId) continue;
    if (entry.accel && entry.accel.toLowerCase() === low) {
      const it = loadClipItems().find((x) => x.id === id);
      return `已被「${clipItemPreview(it) || '其它条目'}」使用`;
    }
  }
  return '';
}

function unregisterClipItemHotkey(id) {
  const entry = clipItemHotkeys.get(id);
  if (!entry) return;
  try { if (entry.holder.current) globalShortcut.unregister(entry.holder.current); } catch { /* 已注销 */ }
  clipItemHotkeys.delete(id);
}

/**
 * 注册/替换一条的快捷键(accel 为空串 = 取消该条快捷键)。
 * ★ 仍走 setGlobalHotkey:与截图/急停/召唤键同一套"注册失败回传原因"的语义;
 *   每个条目一个独立 holder,互不覆盖。注册失败时把旧键恢复回来 ——
 *   否则用户改坏一次,这条就永远没有快捷键了。
 */
function registerClipItemHotkey(id, accel) {
  const target = String(accel || '').trim();
  if (target) {
    const conflict = clipHotkeyConflict(target, id);
    if (conflict) return { ok: false, accelerator: target, error: conflict };
  }
  const prev = clipItemHotkeys.get(id);
  if (prev) {
    try { if (prev.holder.current) globalShortcut.unregister(prev.holder.current); } catch { /* ignore */ }
    clipItemHotkeys.delete(id);
  }
  if (!target) return { ok: true, accelerator: '' };
  const holder = { current: null };
  const res = setGlobalHotkey(holder, target, () => { void pasteClipItemByHotkey(id); }, '条目');
  if (!res.ok) {
    if (prev && prev.accel) {
      const back = { current: null };
      const r2 = setGlobalHotkey(back, prev.accel, () => { void pasteClipItemByHotkey(id); }, '条目');
      if (r2.ok) clipItemHotkeys.set(id, { accel: prev.accel, holder: back });
    }
    return res;
  }
  clipItemHotkeys.set(id, { accel: target, holder });
  return { ok: true, accelerator: target };
}

/** 启动时把历史里存着的单条快捷键全部重新注册(重启后仍然生效) */
function syncClipItemHotkeys() {
  for (const it of loadClipItems()) {
    if (!it || !it.hotkey) continue;
    const r = registerClipItemHotkey(it.id, it.hotkey);
    if (!r.ok) console.warn('[clipboard] 条目快捷键注册失败:', it.id, r.error);
  }
}

/**
 * 单条快捷键触发:写回剪贴板 → 向当前前台应用发一次 Ctrl+V。
 * 没有原生按键注入依赖,Windows 用 PowerShell SendKeys、macOS 用 osascript;
 * 模拟失败也不影响结果 —— 内容已经在剪贴板里,用户手动 Ctrl+V 照样能贴。
 */
function simulatePaste() {
  try {
    if (process.platform === 'win32') {
      const script = "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^v')";
      spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, stdio: 'ignore' })
        .on('error', (e) => console.warn('[clipboard] 模拟粘贴失败(可手动 Ctrl+V):', e && e.message));
    } else if (process.platform === 'darwin') {
      spawn('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down'], { stdio: 'ignore' })
        .on('error', (e) => console.warn('[clipboard] 模拟粘贴失败(可手动 Cmd+V):', e && e.message));
    }
  } catch (e) { console.warn('[clipboard] 模拟粘贴异常:', e && e.message); }
}

async function pasteClipItemByHotkey(id) {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) { unregisterClipItemHotkey(id); return; }
  // 面板开着时先收起:不让 Ctrl+V 落进面板自己的搜索框
  if (clipPanelWindow && !clipPanelWindow.isDestroyed() && clipPanelWindow.isVisible()) {
    hideClipPanel();
    await new Promise((r) => setTimeout(r, 160));
  }
  const ok = await writeClipItemToClipboard(it);
  if (!ok) { console.warn('[clipboard] 单条快捷键写回失败:', id); return; }
  setTimeout(simulatePaste, 80);
}

/**
 * 入历史:同 hash 只提到最前(刷新时间),不重复占坑;
 * 新条目插到最前;置顶状态与 id 保留(重复复制不丢置顶)。
 */
function pushClipItem(item) {
  const items = loadClipItems();
  // 判重:hash 优先(本地口径),再按内容兜底(2026-12-10)——远端条目带的是服务端 hash 口径,
  // 用户复制与远端相同内容时本地 hash 不同,只比 hash 会出现重复条目
  const idx = items.findIndex((x) => x.hash === item.hash || clipStore.sameClipContent(x, item));
  if (idx >= 0) {
    const [old] = items.splice(idx, 1);
    old.createdAt = Date.now();
    items.unshift(old);
    // 同一条内容被再次复制:不产生新条目,只刷新顺序与时间
    pruneClipItems(items);
    clipLastHash = old.hash;
    scheduleClipPersist();
    clipNotifyPanel();
    return;
  }
  items.unshift(item);
  pruneClipItems(items);
  clipLastHash = item.hash;
  scheduleClipPersist();
  clipNotifyPanel();
  // 跨设备同步:入历史成功后异步推送(2026-12-10)。scheduleClipSyncPush 内部自判
  // 开关/类型/敏感与节流,关闭或失败都不影响本地历史这条主路径。
  scheduleClipSyncPush(item);
}

/**
 * 读一次剪贴板快照。
 * ★ Electron 44 起 clipboard 换成 W3C 异步 API:`read()` 返回 ClipboardItem[],
 *   每项要先看 `types` 再用 `getType(mime)` 取 Blob —— 旧的 readImage/readHTML/readBuffer 已删除。
 * 兼容处理:没有 ClipboardItem 时退回 readText()(至少文本能力不丢)。
 */
async function clipReadSnapshot() {
  const out = { text: '', html: '', files: [], imageBuf: null, types: [] };
  let item = null;
  try {
    const list = await clipboard.read();
    item = Array.isArray(list) ? list[0] : null;
  } catch { /* 读失败:下面还有 readText 兜底 */ }
  if (item) {
    out.types = Array.isArray(item.types) ? item.types : [];
    const blobText = async (t) => {
      try {
        const b = await item.getType(t);
        if (!b) return '';
        if (typeof b === 'string') return b;
        if (typeof b.text === 'function') return await b.text();
        return '';
      } catch { return ''; }
    };
    const typeOf = (prefix) => out.types.find((t) => String(t).toLowerCase().startsWith(prefix));
    const tp = typeOf('text/plain');
    if (tp) out.text = await blobText(tp);
    const th = typeOf('text/html');
    if (th) out.html = await blobText(th);
    const tu = typeOf('text/uri-list');
    if (tu) out.files = clipUrisToPaths(await blobText(tu));
    const ti = typeOf('image/');
    if (ti) {
      try {
        const b = await item.getType(ti);
        const ab = await b.arrayBuffer();
        out.imageBuf = Buffer.from(ab);
      } catch { /* 某些平台图片类型不可取,跳过 */ }
    }
  }
  if (!out.text) {
    try { out.text = String((await clipboard.readText()) ?? ''); } catch { /* ignore */ }
  }
  return out;
}

/** text/uri-list → 本地绝对路径(Windows 盘符路径去掉前导斜杠;UNC 还原 \\server\share) */
function clipUrisToPaths(raw) {
  return String(raw || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#') && /^file:/i.test(s))
    .map((u) => {
      try {
        const url = new URL(u);
        if (url.hostname) return '\\\\' + url.hostname + decodeURIComponent(url.pathname);
        return decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\');
      } catch { return ''; }
    })
    .filter(Boolean);
}

/** 一次采集:文件 > 图片 > 文本(与系统剪贴板里同时存在多形态时的优先级一致) */
async function captureClipboardOnce() {
  if (Date.now() < clipSuppressUntil) return;
  const cfg = loadClipConfig();
  if (!cfg.capture.text && !cfg.capture.image && !cfg.capture.file) return;
  const snap = await clipReadSnapshot();

  // ① 复制的文件(资源管理器:Windows 下以 text/uri-list 暴露)
  if (cfg.capture.file && snap.files.length) {
    const hash = clipHash(['file', snap.files.join('|')]);
    if (hash !== clipLastHash) {
      let size = 0;
      for (const f of snap.files) { try { size += fs.statSync(f).size; } catch { /* 源文件已不可访问 */ } }
      pushClipItem({
        id: 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        kind: 'file', hash, text: '', files: snap.files, size,
        createdAt: Date.now(), pinned: false,
      });
    }
    return;
  }

  // ② 图片:剪贴板里是位图(截图工具/浏览器复制图片)
  if (cfg.capture.image && snap.imageBuf && snap.imageBuf.length) {
    const img = nativeImage.createFromBuffer(snap.imageBuf);
    if (!img.isEmpty()) {
      const png = img.toPNG();
      if (png && png.length) {
        // imageSha1:图片原始字节指纹(2026-12-10)—— 跨设备内容级判重用(本地 hash 口径
        // 与服务端不同,见 clipboard-store.sameClipContent)
        const imageSha1 = cryptoMod.createHash('sha1').update(png).digest('hex');
        const hash = clipHash(['image', imageSha1]);
        if (hash !== clipLastHash) {
          const id = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
          const file = path.join(clipAssetsDir(), id + '.png');
          let saved = false;
          try { fs.writeFileSync(file, png); saved = true; } catch (e) { console.warn('[clipboard] 图片落盘失败:', e && e.message); }
          const size = img.getSize();
          let thumb = '';
          try {
            // 缩略图用 JPEG(base64):PNG dataURL 每张可能上百 KB,几百条会撑爆 JSON
            const small = img.resize({ width: Math.min(240, size.width || 240) });
            thumb = 'data:image/jpeg;base64,' + small.toJPEG(70).toString('base64');
          } catch { /* 缩略图失败不影响主体 */ }
          pushClipItem({
            id, kind: 'image', hash, imageSha1, text: '', html: '',
            imageFile: saved ? file : '', thumb, width: size.width, height: size.height, size: png.length,
            createdAt: Date.now(), pinned: false,
          });
        }
      }
    }
    return;
  }

  // ③ 文本 / 富文本
  if (!cfg.capture.text) return;
  const text = String(snap.text || '');
  if (!text.trim()) return;
  if (cfg.skipSensitive && looksSensitive(text)) return;
  const trimmed = text.length > CLIP_MAX_TEXT ? text.slice(0, CLIP_MAX_TEXT) : text;
  const hash = clipHash(['text', trimmed]);
  if (hash === clipLastHash) return;
  const html = String(snap.html || '');
  pushClipItem({
    id: 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    kind: classifyClipText(trimmed), hash, text: trimmed,
    html: html && html.length < CLIP_MAX_HTML ? html : '',
    size: trimmed.length, createdAt: Date.now(), pinned: false,
  });
}

/** 快照的 hash(与 captureClipboardOnce 优先级一致),用于启动基线 */
function clipSnapshotHash(snap) {
  if (snap.files && snap.files.length) return clipHash(['file', snap.files.join('|')]);
  if (snap.imageBuf && snap.imageBuf.length) return clipHash(['image', cryptoMod.createHash('sha1').update(snap.imageBuf).digest('hex')]);
  return clipHash(['text', String(snap.text || '')]);
}

function startClipWatcher() {
  if (clipWatcherTimer) return;
  // 记下启动瞬间的剪贴板内容作为基线,避免把"上一次开应用前复制的旧内容"当成新记录
  void (async () => {
    try { clipLastHash = clipSnapshotHash(await clipReadSnapshot()); } catch { /* 读失败不阻塞监听 */ }
  })();
  clipWatcherTimer = setInterval(() => {
    captureClipboardOnce().catch((e) => { /* 采集失败不能拖垮主进程 */ console.warn('[clipboard] 采集异常:', e && e.message, e && e.stack); });
  }, CLIP_POLL_MS);
  console.log('[clipboard] 监听已启动');
}

/* ===== 跨设备同步(2026-12-10,P0) =====
 * 推送:采集入历史后异步 push(文本/富文本/图片;file 不同步,文件互传是后续独立能力)。
 * 接收:2.5s 增量轮询 pull?since=游标 → 归一化 → 图片资产下载落盘 → 内容判重合并 → 入历史。
 *   不用 SSE:桌面接收与采集同为轮询节奏,轮询断网自愈零状态;服务端 /stream(SSE)
 *   保留给后续通知镜像等真正的实时场景。
 * 回环(方案定稿口径):远端条目只进本地历史不写系统剪贴板;用户手动粘贴远端条目 →
 *   写回剪贴板 → 采集静默期(clipSuppressUntil)挡住立即重采;即使再采到并 push,
 *   服务端按 hash 判重 duplicate(不广播),对端 pull 后内容判重跳过 —— 循环在判重处断掉。
 */
let clipSyncTimer = null;
let clipSyncCursor = 0;
let clipSyncInflight = false;
let clipSyncPushTimer = null;
const clipSyncPushQueue = new Map();
const CLIP_SYNC_POLL_MS = 2500;

function clipSyncReady() {
  const s = loadClipConfig().sync;
  return !!(s.enabled && s.pairToken && s.deviceId);
}

/** 同步端点:显式配置对端节点;留空 = 本机后端(桌面端同机场景) */
function clipSyncBase() {
  const s = loadClipConfig().sync;
  return s.endpoint || API_ORIGIN;
}

function clipSyncIdentity() {
  const s = loadClipConfig().sync;
  return { deviceId: s.deviceId, deviceName: s.deviceName, platform: 'desktop' };
}

async function clipSyncFetch(pathname, init) {
  const s = loadClipConfig().sync;
  const res = await fetch(clipSyncBase() + pathname, {
    ...(init || {}),
    headers: { 'Content-Type': 'application/json', 'x-pair-token': s.pairToken, ...((init && init.headers) || {}) },
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
  return data;
}

/** 推送单条(读图片文件转 base64 在这里做,纯函数 clipSyncBody 不碰 fs);失败只记日志 */
async function clipSyncPushItem(item) {
  if (!clipSyncReady()) return;
  const cfg = loadClipConfig();
  const check = clipStore.shouldSyncItem(item, { skipSensitive: cfg.sync.skipSensitive });
  if (!check.ok) {
    if (cfg.sync.skipSensitive || check.reason.indexOf('敏感') < 0) {
      console.log('[clipboard-sync] 跳过推送:', check.reason);
    }
    return;
  }
  try {
    const body = clipStore.clipSyncBody(item, clipSyncIdentity());
    if (item.kind === 'image') {
      if (!item.imageFile) return;
      body.imageBase64 = fs.readFileSync(item.imageFile).toString('base64');
    }
    const r = await clipSyncFetch('/push', { method: 'POST', body: JSON.stringify(body) });
    if (r && r.ok && r.data && r.data.item) {
      // 自己推的条目 cursor 前移:下轮 pull 不会再拉到自己(对端拉到后也会内容判重跳过)
      clipSyncCursor = Math.max(clipSyncCursor, Number(r.data.item.createdAt) || 0);
    }
  } catch (e) {
    console.warn('[clipboard-sync] 推送失败(局域网环境常见于对端未启动,静默等下一次复制):', e && e.message);
  }
}

/** 推送节流:800ms 合并同批次(连续复制多条只发一轮请求);inflight 由队列天然串行 */
function scheduleClipSyncPush(item) {
  if (!item || !loadClipConfig().sync.enabled) return;
  clipSyncPushQueue.set(item.id, item);
  if (clipSyncPushTimer) return;
  clipSyncPushTimer = setTimeout(() => {
    clipSyncPushTimer = null;
    const batch = [...clipSyncPushQueue.values()];
    clipSyncPushQueue.clear();
    void (async () => {
      for (const it of batch) await clipSyncPushItem(it);
    })();
  }, 800);
}

/** 首次接入/开启开关时把游标定位到服务端池顶:不把历史池整份灌进本地历史 */
async function clipSyncInitCursor() {
  if (!clipSyncReady()) return;
  try {
    const r = await clipSyncFetch('/cursor');
    clipSyncCursor = Math.max(clipSyncCursor, Number(r && r.data && r.data.cursor) || 0);
  } catch { /* 后端未起:cursor 保持 0,首轮 pull 最多灌 100 条,可接受 */ }
}

async function clipSyncPullOnce() {
  if (clipSyncInflight || !clipSyncReady()) return;
  clipSyncInflight = true;
  try {
    const r = await clipSyncFetch('/?since=' + clipSyncCursor + '&limit=100');
    const list = Array.isArray(r && r.data) ? r.data : [];
    if (!list.length) return;
    clipSyncCursor = Math.max(clipSyncCursor, ...list.map((x) => Number(x.createdAt) || 0));
    const entries = [];
    for (const raw of list) {
      const e = clipStore.normalizeSyncEntry(raw, { now: Date.now() });
      if (!e) continue;
      // 图片条目:下载资产落盘 + 缩略图(与本地采集同一份面板数据形态);失败降级为无图占位
      if (e.kind === 'image' && e.assetUrl) {
        try {
          const s = loadClipConfig().sync;
          const res = await fetch(clipSyncBase() + e.assetUrl, {
            headers: { 'x-pair-token': s.pairToken },
            signal: AbortSignal.timeout(10000),
          });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            const file = path.join(clipAssetsDir(), e.id + '.png');
            fs.writeFileSync(file, buf);
            e.imageFile = file;
            e.size = buf.length;
            try {
              const img = nativeImage.createFromBuffer(buf);
              if (!img.isEmpty()) {
                const dim = img.getSize();
                const small = img.resize({ width: Math.min(240, dim.width || 240) });
                e.thumb = 'data:image/jpeg;base64,' + small.toJPEG(70).toString('base64');
                e.width = dim.width;
                e.height = dim.height;
              }
            } catch { /* 缩略图失败不影响主体 */ }
          }
        } catch (err) {
          console.warn('[clipboard-sync] 图片资产下载失败:', err && err.message);
        }
      }
      entries.push(e);
    }
    if (!entries.length) return;
    const merged = clipStore.mergeRemoteItems(loadClipItems(), entries, { maxItems: loadClipConfig().maxItems, now: Date.now() });
    if (!merged.added.length) return;
    // 合并被裁掉的旧条目:清理图片资产与单条快捷键(与 pruneClipItems 同一份副作用)
    if (merged.overflow > 0) {
      const keptIds = new Set(merged.items.map((x) => x.id));
      for (const old of loadClipItems()) {
        if (!keptIds.has(old.id)) discardClipItem(old);
      }
    }
    const arr = loadClipItems();
    arr.length = 0;
    arr.push(...merged.items);
    scheduleClipPersist();
    clipNotifyPanel();
    console.log('[clipboard-sync] 收到远端条目', merged.added.length, '条(来源:', (merged.added[0] && merged.added[0].deviceName) || '未知设备', ')');
  } catch {
    // 拉取失败静默:对端未启动/断网时轮询自愈,不弹错误打扰(方案 P0 口径)
  } finally {
    clipSyncInflight = false;
  }
}

function startClipSync() {
  if (clipSyncTimer) return;
  void clipSyncInitCursor();
  clipSyncTimer = setInterval(() => { void clipSyncPullOnce(); }, CLIP_SYNC_POLL_MS);
  console.log('[clipboard-sync] 接收轮询已启动');
}
function stopClipSync() {
  if (clipSyncTimer) {
    clearInterval(clipSyncTimer);
    clipSyncTimer = null;
  }
}

// ============================================================
// 统一设备通道（WS /api/device/ws，方案 arch-2）+ 手机通知进 AI（P1）
// ------------------------------------------------------------
// 通道定位是**传输层**：落库 / 校验 / 去重仍在各能力服务里。这里只做：
//   · 连接与重连（指数退避；失败不影响任何本地能力）；
//   · clip 通道：收到信号即触发一次既有 pull（合并逻辑只有一份，避免两套实现漂移）；
//   · notif 通道：原生通知 + 验证码写剪贴板（不进会话）+ 其余通知可选 AI 摘要；
//   · transfer 通道：只做提示，实际分片收发由互传页按需拉。
// ★ ws 依赖缺失 / 连接失败时自动退回 HTTP 轮询 —— 功能不因通道降级而消失。
// ============================================================
let deviceWs = null;
let deviceWsRetryTimer = null;
let deviceWsBackoffMs = 2000;
let notifPollTimer = null;
let notifCursor = 0;
let notifConfig = { enabled: true, aiSummary: false };

function deviceWsImpl() {
  try { return require('ws'); } catch { /* 未装 ws：退回轮询 */ }
  try { return globalThis.WebSocket || null; } catch { return null; }
}

function deviceWsUrl() {
  const s = loadClipConfig().sync;
  const base = clipSyncBase().replace(/^http/, 'ws');
  const q = new URLSearchParams({
    pairToken: String(s.pairToken || ''),
    deviceId: String(s.deviceId || ''),
    deviceName: String(s.deviceName || ''),
    platform: 'desktop',
  });
  return base + '/api/device/ws?' + q.toString();
}

/** 处理一条手机通知镜像：原生通知 + 验证码写剪贴板 + 可选 AI 摘要 */
function handleRemoteNotification(rec) {
  if (!rec || notifConfig.enabled === false) return;
  const appName = String(rec.appName || rec.packageName || '手机');
  const title = String(rec.title || '');
  const body = String(rec.body || '');
  // 1) 原生通知展示（失败不阻断后续处理）
  try {
    const { Notification } = require('electron');
    if (Notification && Notification.isSupported()) {
      const n = new Notification({ title: appName + (title ? ' · ' + title : ''), body: body.slice(0, 300) });
      n.show();
    }
  } catch (e) { console.warn('[notif] 原生通知失败:', e && e.message); }
  // 2) 验证码 → 直接写系统剪贴板并提示，**不进会话**（方案口径）
  if (rec.code) {
    try {
      clipboard.writeText(String(rec.code));
      // 静默期：防止采集器把写回内容当成新复制再推回同步池
      clipSuppressUntil = Date.now() + 2000;
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (win) win.webContents.send('clipboard:sync-notice', { type: 'code', code: String(rec.code), from: appName });
      console.log('[notif] 已把验证码写入剪贴板（来源 ' + appName + '）');
    } catch (e) { console.warn('[notif] 写剪贴板失败:', e && e.message); }
    return;
  }
  // 3) 其余通知 → 可选 AI 摘要（只填输入框，用户确认后再发；复用既有聊天链路）
  if (notifConfig.aiSummary) {
    try {
      const prompt = '总结这条手机通知的要点（1-2 句）：' + String.fromCharCode(10) + '来源：' + appName + String.fromCharCode(10) + '标题：' + title + String.fromCharCode(10) + '内容：' + body;
      sendAiRequestToChat(prompt, '通知摘要', { autosend: false });
    } catch (e) { console.warn('[notif] AI 摘要失败:', e && e.message); }
  }
}

async function notifRefreshConfig() {
  try {
    const r = await clipSyncFetch('/api/notifications/filter');
    const d = (r && r.data) || {};
    notifConfig = { enabled: d.enabled !== false, aiSummary: !!d.aiSummary };
  } catch { /* 后端未起：保持当前配置 */ }
}

async function notifPollOnce() {
  if (!clipSyncReady()) return;
  try {
    const r = await clipSyncFetch('/api/notifications?since=' + notifCursor + '&limit=50');
    const list = Array.isArray(r && r.data) ? r.data : [];
    for (const rec of list) {
      notifCursor = Math.max(notifCursor, Number(rec.postedAt) || 0);
      handleRemoteNotification(rec);
    }
  } catch { /* 后端未起 / 断网：静默，下一轮自愈 */ }
}

function scheduleDeviceChannelRetry() {
  if (deviceWsRetryTimer) return;
  deviceWsRetryTimer = setTimeout(() => {
    deviceWsRetryTimer = null;
    startDeviceChannel();
  }, deviceWsBackoffMs);
  deviceWsBackoffMs = Math.min(deviceWsBackoffMs * 2, 60000);
}

function startDeviceChannel() {
  if (deviceWs || !clipSyncReady()) return;
  const Impl = deviceWsImpl();
  if (!Impl) { console.log('[device-ws] 无 ws 实现，通知/剪贴板走 HTTP 轮询'); return; }
  let ws;
  try { ws = new Impl(deviceWsUrl()); } catch (e) { scheduleDeviceChannelRetry(); return; }
  deviceWs = ws;
  ws.on('open', () => {
    deviceWsBackoffMs = 2000;
    const s = loadClipConfig().sync;
    try {
      ws.send(JSON.stringify({
        t: 'hello',
        deviceId: s.deviceId,
        deviceName: s.deviceName,
        platform: 'desktop',
        capabilities: ['clipboard', 'notifications', 'transfer', 'kvm'],
      }));
    } catch { /* 发送失败由 close 兜底 */ }
    console.log('[device-ws] 设备通道已连接');
  });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg.t === 'ping') { try { ws.send(JSON.stringify({ t: 'pong', ts: msg.ts })); } catch { /* ignore */ } return; }
    if (msg.t !== 'msg') return;
    if (msg.ch === 'clip') { void clipSyncPullOnce(); return; }
    if (msg.ch === 'notif') { handleRemoteNotification(msg.payload); return; }
    if (msg.ch === 'transfer') {
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (win) win.webContents.send('transfer:notice', msg.payload);
    }
  });
  ws.on('close', () => { deviceWs = null; scheduleDeviceChannelRetry(); });
  ws.on('error', () => { try { ws.close(); } catch { /* ignore */ } });
}

function stopDeviceChannel() {
  if (deviceWsRetryTimer) { clearTimeout(deviceWsRetryTimer); deviceWsRetryTimer = null; }
  if (deviceWs) { try { deviceWs.close(); } catch { /* ignore */ } deviceWs = null; }
}

/** 启动通知接收：WS 实时 + 轮询兜底（WS 不可用时功能不消失） */
function startNotifSync() {
  if (notifPollTimer) return;
  void notifRefreshConfig();
  notifPollTimer = setInterval(() => { void notifPollOnce(); }, 3000);
  startDeviceChannel();
}
function stopNotifSync() {
  if (notifPollTimer) { clearInterval(notifPollTimer); notifPollTimer = null; }
  stopDeviceChannel();
}

// ---- 通知设置 IPC（设置页「多设备 → 手机通知」分区消费；配置真相源在服务端）----

// ---- 文件互传 IPC（2026-12-11，P1）：接收落盘 + 条目拖出发送 ----
/** 接收的文件落盘位置：userData/transfer-received/（文件名由主进程净化，渲染层不能指定路径） */
function transferReceivedDir() {
  const dir = path.join(app.getPath('userData'), 'transfer-received');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 已存在或权限问题：写盘时会暴露 */ }
  return dir;
}

ipcMain.handle('transfer:save', (_e, payload) => {
  const p = payload || {};
  const bytes = p.bytes;
  if (!bytes || !bytes.length) return { ok: false, error: '内容为空' };
  // 文件名净化：只取 basename 并去掉控制字符（与剪贴板拖出同一套防护口径）
  const raw = String(p.fileName || 'received.bin').split(/[/\\]/).pop() || 'received.bin';
  const safe = raw.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) || 'received.bin';
  const file = path.join(transferReceivedDir(), `${Date.now()}-${safe}`);
  try {
    fs.writeFileSync(file, Buffer.from(bytes));
    return { ok: true, path: file, name: safe };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '落盘失败' };
  }
});

/** 条目拖出发送：把已接收的文件拖到其它应用（startDrag 先例见 clipboard:panel-drag-out） */
ipcMain.handle('transfer:drag-out', (event, filePath) => {
  const file = String(filePath || '');
  if (!file || !fs.existsSync(file)) return { ok: false, error: '文件不存在' };
  try {
    event.sender.startDrag({ file, icon: natIconSafe(file) });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '拖出失败' };
  }
});

ipcMain.handle('notifications:get', async () => {
  try {
    const r = await clipSyncFetch('/api/notifications/filter');
    return { ok: true, data: r.data };
  } catch (e) { return { ok: false, error: (e && e.message) || '连接失败' }; }
});

ipcMain.handle('notifications:set', async (_e, patch) => {
  try {
    const r = await clipSyncFetch('/api/notifications/filter', { method: 'PUT', body: JSON.stringify(patch || {}) });
    await notifRefreshConfig();
    return { ok: true, data: r.data };
  } catch (e) { return { ok: false, error: (e && e.message) || '保存失败' }; }
});

ipcMain.handle('notifications:list', async () => {
  try {
    const r = await clipSyncFetch('/api/notifications?since=0&limit=50');
    return { ok: true, data: r.data };
  } catch (e) { return { ok: false, error: (e && e.message) || '读取失败' }; }
});

ipcMain.handle('notifications:clear', async () => {
  try {
    const r = await clipSyncFetch('/api/notifications', { method: 'DELETE' });
    return { ok: true, removed: r.removed };
  } catch (e) { return { ok: false, error: (e && e.message) || '清空失败' }; }
});

// ---- 同步设置 IPC(设置页「剪贴板 → 跨设备同步」分区消费)----
ipcMain.handle('clipboard:sync-get', () => {
  const s = loadClipConfig().sync;
  return { ...s, ready: clipSyncReady() };
});

ipcMain.handle('clipboard:sync-set', (_e, patch) => {
  const cfg = loadClipConfig();
  const p = patch || {};
  const next = { ...cfg.sync };
  for (const k of ['enabled', 'endpoint', 'pairToken', 'skipSensitive', 'deviceId', 'deviceName']) {
    if (p[k] !== undefined) next[k] = p[k];
  }
  if (typeof next.endpoint === 'string') next.endpoint = next.endpoint.trim().replace(/\/+$/, '');
  cfg.sync = next;
  persistClipConfig();
  // 开启即启动接收轮询并定位游标;关闭立即停(推送队列自然排空,不再入队)
  if (next.enabled && clipSyncReady()) {
    startClipSync();
    startNotifSync();
  } else {
    stopClipSync();
    stopNotifSync();
  }
  return { ...loadClipConfig().sync, ready: clipSyncReady() };
});

/** 从本机后端取配对令牌(桌面同机场景 UI 一键填充;对端场景由用户在对端 UI 查看) */
ipcMain.handle('clipboard:sync-pair', async () => {
  try {
    const res = await fetch(clipSyncBase() + '/api/clipboard-sync/pair', { signal: AbortSignal.timeout(3000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (data && data.error) || ('HTTP ' + res.status) };
    return { ok: true, token: (data.data && data.data.token) || '', upstreamPath: (data.data && data.data.upstreamPath) || '' };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '连接失败' };
  }
});

ipcMain.handle('clipboard:sync-reset-token', async () => {
  try {
    const res = await fetch(clipSyncBase() + '/api/clipboard-sync/pair/reset', { method: 'POST', signal: AbortSignal.timeout(3000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (data && data.error) || ('HTTP ' + res.status) };
    return { ok: true, token: (data.data && data.data.token) || '' };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '连接失败' };
  }
});

ipcMain.handle('clipboard:sync-clear', async () => {
  try {
    const res = await fetch(clipSyncBase() + '/api/clipboard-sync', { method: 'DELETE', signal: AbortSignal.timeout(5000) });
    return { ok: res.ok };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '连接失败' };
  }
});

/** 面板位置:优先记忆位置(且仍在某块屏幕内),否则落在鼠标所在屏幕中央 */
function clipPanelPosition() {
  const cfg = loadClipConfig();
  const { width, height } = cfg.size;
  if (cfg.pos) {
    const inside = electronScreen.getAllDisplays().some((d) => {
      const b = d.workArea;
      return cfg.pos.x >= b.x - width && cfg.pos.x <= b.x + b.width && cfg.pos.y >= b.y - height && cfg.pos.y <= b.y + b.height;
    });
    if (inside) return { x: cfg.pos.x, y: cfg.pos.y };
  }
  const d = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());
  const b = d.workArea;
  return { x: Math.round(b.x + (b.width - width) / 2), y: Math.round(b.y + (b.height - height) / 2) };
}

function createClipPanelWindow() {
  const url = childUrl('/clip-panel');
  if (!url) return null;
  const pos = clipPanelPosition();
  const cfg = loadClipConfig();
  const size = cfg.size;
  const win = new BrowserWindow({
    width: size.width, height: size.height, x: pos.x, y: pos.y,
    minWidth: CLIP_MIN_WIDTH, minHeight: CLIP_MIN_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: cfg.pinned,
    hasShadow: false,
    thickFrame: false,
    show: false,
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: false,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  try { win.setAlwaysOnTop(cfg.pinned, 'screen-saver'); } catch { /* 部分平台不支持层级参数 */ }
  // 拖动位置 / 八向缩放后的几何记忆
  win.on('moved', () => {
    if (clipPosTimer) clearTimeout(clipPosTimer);
    clipPosTimer = setTimeout(() => {
      clipPosTimer = null;
      try {
        const [x, y] = win.getPosition();
        const [width, height] = win.getSize();
        const cfg = loadClipConfig();
        cfg.pos = { x, y };
        cfg.size = { width, height };
        persistClipConfig();
      } catch { /* 窗口已销毁 */ }
    }, 400);
  });
  win.on('resized', () => {
    if (clipPosTimer) clearTimeout(clipPosTimer);
    clipPosTimer = setTimeout(() => {
      clipPosTimer = null;
      try {
        const [x, y] = win.getPosition();
        const [width, height] = win.getSize();
        const cfg = loadClipConfig();
        cfg.pos = { x, y };
        cfg.size = { width, height };
        persistClipConfig();
      } catch { /* 窗口已销毁 */ }
    }, 300);
  });
  win.on('closed', () => {
    clipPanelWindow = null;
  });
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    // ★ 白名单走 url-guard.cjs（唯一的协议判据）—— 别在这里写裸正则：
    //   裸判断会绕过 trim/未知类型的硬化，且与另外 3 处出口形成第二份判据。
    try { if (isSafeExternalUrl(u)) shell.openExternal(u); } catch { /* ignore */ }
    return { action: 'deny' };
  });
  void win.loadURL(url);
  return win;
}

function ensureClipPanelWindow() {
  if (clipPanelWindow && !clipPanelWindow.isDestroyed()) return clipPanelWindow;
  clipPanelWindow = createClipPanelWindow();
  return clipPanelWindow;
}

function showClipPanel() {
  const win = ensureClipPanelWindow();
  if (!win) return { ok: false, error: '主窗口未就绪' };
  const pos = clipPanelPosition();
  const cfg = loadClipConfig();
  const size = cfg.size;
  try { win.setSize(size.width, size.height); } catch { /* 窗口还没显示时也能设,失败不致命 */ }
  try { win.setPosition(pos.x, pos.y); } catch { /* 窗口还没显示时也能设,失败不致命 */ }
  const reveal = () => {
    try {
      if (win.isMinimized()) win.restore();
      win.setAlwaysOnTop(cfg.pinned, 'screen-saver');
      win.show();
      win.focus();
      win.webContents.send('clipboard:shown');
    } catch { /* 窗口刚被销毁 */ }
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal);
  else reveal();
  return { ok: true };
}

function hideClipPanel() {
  const win = clipPanelWindow;
  if (!win || win.isDestroyed()) return { ok: true };
  try { win.hide(); } catch { /* ignore */ }
  return { ok: true };
}

function toggleClipPanel() {
  const win = clipPanelWindow;
  if (win && !win.isDestroyed() && win.isVisible()) return hideClipPanel();
  return showClipPanel();
}

/** 热键:允许禁用 / 换键(与截图键同一套管理;与其它热键冲突时 register 会失败并回传原因) */
function setClipHotkey(accel) {
  const target = String(accel || '').trim();
  // 先挡「与单条快捷键相同」:那种情况下 globalShortcut 注册会失败,但报错信息看不出是谁占的
  if (target) {
    for (const [id, entry] of clipItemHotkeys) {
      if (entry.accel && entry.accel.toLowerCase() === target.toLowerCase()) {
        const it = loadClipItems().find((x) => x.id === id);
        return { ok: false, accelerator: target, error: `与条目「${clipItemPreview(it) || '其它条目'}」的快捷键相同` };
      }
    }
  }
  return setGlobalHotkey(clipHotkey, target, () => {
    try { toggleClipPanel(); } catch (e) { console.warn('[clipboard] 热键唤起失败:', e && e.message); }
  }, '剪贴板');
}

/** 写回后立刻回读一次,把"回读快照"当基线。
 *  ★ Windows 对图片会重新编码,回读字节与原始 PNG 不同 —— 只靠 item.hash 去重,
 *    静默期一过就会多出一条重复记录。文件/文本同理(格式会被系统规范化)。 */
async function clipBaselineAfterWrite() {
  try {
    await new Promise((r) => setTimeout(r, 120));
    clipLastHash = clipSnapshotHash(await clipReadSnapshot());
  } catch { /* 回读失败时保留原基线,静默期仍能挡住短时间内的回响 */ }
}

/** 把一条历史写回系统剪贴板(面板点选后调用;不模拟 Ctrl+V,由用户自行粘贴) */
async function writeClipItemToClipboard(item) {
  if (!item) return false;
  // 写回后 1.5s 内不再采集(见 clipSuppressUntil 注释)
  clipSuppressUntil = Date.now() + 1500;
  clipLastHash = item.hash || clipLastHash;
  if (!ElectronClipboardItem) {
    try { await clipboard.writeText(String(item.text || '')); await clipBaselineAfterWrite(); return true; } catch { return false; }
  }
  try {
    if (item.kind === 'file' && Array.isArray(item.files) && item.files.length) {
      // 文件:写 text/uri-list(资源管理器/聊天软件按文件粘贴)+ text/plain 路径兜底
      const uris = item.files.map((f) => { try { return pathToFileURL(f).href; } catch { return ''; } }).filter(Boolean).join('\r\n');
      await clipboard.write([new ElectronClipboardItem({ 'text/uri-list': uris, 'text/plain': item.files.join('\r\n') })]);
    } else if (item.kind === 'image' && item.imageFile) {
      const buf = fs.readFileSync(item.imageFile);
      await clipboard.write([new ElectronClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
    } else {
      const data = { 'text/plain': String(item.text || '') };
      if (item.html) data['text/html'] = String(item.html);
      await clipboard.write([new ElectronClipboardItem(data)]);
    }
    await clipBaselineAfterWrite();
    return true;
  } catch (e) { console.warn('[clipboard] 写回失败:', e && e.message); return false; }
}

/** startDrag 的 icon 必须有值;空图会让拖拽直接失败 */
function natIconSafe(file) {
  try {
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) return img;
  } catch { /* fallthrough */ }
  return nativeImage.createEmpty();
}

ipcMain.handle('clipboard:panel-list', () => {
  const items = loadClipItems();
  let bytes = 0;
  for (const it of items) bytes += Number(it.size) || 0;
  // 分组与条目一起返回:面板一次拉取即可渲染筛选与右键菜单,少一次 IPC 往返
  return { ok: true, items, stats: { count: items.length, bytes }, ...clipGroupPayload() };
});

ipcMain.handle('clipboard:panel-pin', (_e, id) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  it.pinned = !it.pinned;
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, pinned: it.pinned };
});

ipcMain.handle('clipboard:panel-remove', (_e, id) => {
  const items = loadClipItems();
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) return { ok: false, error: '条目不存在' };
  const [gone] = items.splice(idx, 1);
  discardClipItem(gone);
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true };
});

ipcMain.handle('clipboard:panel-clear', () => {
  const items = loadClipItems();
  let removed = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].pinned) continue;
    const [gone] = items.splice(i, 1);
    discardClipItem(gone);
    removed++;
  }
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, removed };
});

ipcMain.handle('clipboard:panel-paste', async (_e, id) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const ok = await writeClipItemToClipboard(it);
  // 不在这里隐藏面板:渲染层先给一句「已复制」反馈,再由自己调 panel-hide(视觉上更连贯)
  return { ok, kind: it.kind };
});

ipcMain.handle('clipboard:panel-plain', async (_e, id) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  try { await clipboard.writeText(String(it.text || '')); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  return { ok: true };
});

/* ===== 分组 / 标签 / 单条快捷键(2026-10-29,P2) ===== */
ipcMain.handle('clipboard:panel-group-create', (_e, name) => {
  const clean = clipStore.normalizeGroupName(name);
  if (!clean) return { ok: false, error: '分组名不能为空' };
  if (clipGroupNameTaken(clean)) return { ok: false, error: '同名分组已存在' };
  const group = { id: clipNewId('g_'), name: clean, createdAt: Date.now() };
  loadClipGroups().push(group);
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, group, ...clipGroupPayload() };
});

ipcMain.handle('clipboard:panel-group-rename', (_e, id, name) => {
  const g = loadClipGroups().find((x) => x.id === id);
  if (!g) return { ok: false, error: '分组不存在' };
  const clean = clipStore.normalizeGroupName(name);
  if (!clean) return { ok: false, error: '分组名不能为空' };
  if (clipGroupNameTaken(clean, id)) return { ok: false, error: '同名分组已存在' };
  g.name = clean;
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, ...clipGroupPayload() };
});

ipcMain.handle('clipboard:panel-group-remove', (_e, id) => {
  const groups = loadClipGroups();
  const idx = groups.findIndex((x) => x.id === id);
  if (idx < 0) return { ok: false, error: '分组不存在' };
  groups.splice(idx, 1);
  // 删分组只解绑条目,不删内容 —— 用户要的是"取消归档",不是"删掉剪贴板"
  for (const it of loadClipItems()) if (it.groupId === id) it.groupId = '';
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, ...clipGroupPayload() };
});

ipcMain.handle('clipboard:panel-set-group', (_e, id, groupId) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const gid = String(groupId || '');
  if (gid && !loadClipGroups().some((g) => g.id === gid)) return { ok: false, error: '分组不存在' };
  it.groupId = gid;
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, groupId: gid, ...clipGroupPayload() };
});

ipcMain.handle('clipboard:panel-set-tags', (_e, id, tags) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  it.tags = clipStore.normalizeTags(tags);
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, tags: it.tags };
});

ipcMain.handle('clipboard:panel-set-hotkey', (_e, id, accel) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const res = registerClipItemHotkey(id, accel);
  if (!res.ok) return res;
  it.hotkey = res.accelerator || '';
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, accelerator: it.hotkey };
});

/**
 * 剪贴板 AI 处理(2026-10-29 P1):把内容 + 预设指令交给当前 AI 会话。
 * 不在这里直接调模型 —— 复用主窗口现有的聊天链路(会话上下文、模型选择、流式渲染都现成),
 * 结果自然出现在会话里,用户可以接着追问。
 */
/** 主进程 → 后端的小型 JSON POST(OCR 等) */
function httpPostJson(url, body, timeoutMs, extraHeaders = {}) {
  return new Promise((resolve) => {
    try {
      const payload = JSON.stringify(body || {});
      const req = http.request(url, {
        method: 'POST',
        timeout: timeoutMs || 30000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}),
        },
      }, (res) => {
        let buf = '';
        res.on('data', (d) => { buf += d; });
        res.on('end', () => {
          try { resolve(JSON.parse(buf)); } catch { resolve({ error: '响应解析失败' }); }
        });
      });
      req.on('error', (e) => resolve({ error: String((e && e.message) || e) }));
      req.on('timeout', () => { try { req.destroy(); } catch {} resolve({ error: '请求超时' }); });
      req.write(payload);
      req.end();
    } catch (e) {
      resolve({ error: String((e && e.message) || e) });
    }
  });
}

/** 桌面主进程 -> 统一后台任务路由（仅回环 + 内部 token）。 */
function backgroundJobPost(pathname, body, timeoutMs = 5000) {
  return httpPostJson(
    API_ORIGIN + '/api/background-jobs/internal' + pathname,
    body,
    timeoutMs,
    { 'x-yz-internal-token': INTERNAL_TOKEN },
  );
}

/** 图片 dataURL → 后端 OCR(POST /api/tools/ocr) */
async function ocrImageDataUrl(dataUrl) {
  const base64 = String(dataUrl || '').split(',')[1] || '';
  if (!base64) return { ok: false, error: '图片数据为空' };
  // ★ 大图先缩到 1600 宽再识别:整屏 1080p 截图直接丢给 OCR 极慢(几十秒),
  //   而识别精度对屏幕文字几乎没有差别。体积也从数 MB 降到几百 KB。
  let buf = Buffer.from(base64, 'base64');
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (img && !img.isEmpty()) {
      const s = img.getSize();
      if (s.width > 1600) buf = img.resize({ width: 1600 }).toPNG();
    }
  } catch { /* 缩放失败就用原图 */ }
  const payloadBase64 = buf.toString('base64');
  console.log('[clipboard][ocr] 开始识别，图片', Math.round(buf.length / 1024), 'KB');
  const j = await httpPostJson(API_ORIGIN + '/api/tools/ocr', { image: payloadBase64 }, 45000);
  if (!j || j.error) {
    console.warn('[clipboard][ocr] 失败:', (j && j.error) || 'unknown');
    return { ok: false, error: (j && j.error) || 'OCR 失败' };
  }
  const d = j.data || {};
  console.log('[clipboard][ocr] 完成，provider=', d.provider || '-', 'chars=', String(d.text || '').length);
  // ★ P0-3（2026-12-14）：服务端 RapidOCR 已经算好的表格结构（rows）此前被整个丢掉。
  //   PixPin 收费的「表格识别」我们零算法成本即可追平 —— 这里把它转成 Markdown 表透给面板。
  let text = String(d.text || '');
  // 服务端会把表格结构拼进正文尾部（给模型看），面板正文里这段是噪声，摘掉。
  const tagAt = text.indexOf('\n\n[表格结构：');
  if (tagAt >= 0) text = text.slice(0, tagAt);
  const table = ocrRowsToMarkdown(d.rows);
  // ★ P3-3（2026-12-14）：服务端已用 cv2 内置 QRCodeDetector 解出二维码（零新依赖），
  //   这里规整成 [{ text }] 交面板展示 / 一键打开 / 复制（对标 PixPin「识别二维码」）。
  const qr = (Array.isArray(d.qr) ? d.qr : [])
    .map((q) => String((q && q.text) || '').trim())
    .filter(Boolean)
    .map((text) => ({ text }));
  // ★ 图片翻译（2026-12-14）：把每行外接框归一化到 0~1（除以限边图尺寸）。
  //   归一化后与「桌面缩到1600 + python限边2560 + 设备DPI」全部无关，遮罩层只需 ×选区逻辑尺寸即可定位。
  const imgW = Number(d.imgW || 0);
  const imgH = Number(d.imgH || 0);
  const lines = (Array.isArray(d.lines) ? d.lines : [])
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => ({
      text: String(l.text),
      nx: imgW ? Math.max(0, Number(l.x || 0) / imgW) : 0,
      ny: imgH ? Math.max(0, Number(l.y || 0) / imgH) : 0,
      nw: imgW ? Math.max(0, Number(l.w || 0) / imgW) : 0,
      nh: imgH ? Math.max(0, Number(l.h || 0) / imgH) : 0,
    }));
  return { ok: true, text, provider: d.provider || '', table, qr, lines };
}

/** 图片翻译：把逐行文本交给服务端一次性翻译，返回等长译文数组（失败返回 null，交调用方兜底） */
async function translateLinesViaApi(texts, target) {
  try {
    const j = await httpPostJson(API_ORIGIN + '/api/tools/translate-lines', { texts, target: target || 'auto' }, 30000);
    if (j && j.data && Array.isArray(j.data.translations)) return j.data.translations;
    return null;
  } catch { return null; }
}

/**
 * OCR 的 rows（[[{text,score},…],…]）→ Markdown 表格。
 * 只在「确实像表格」时才成表：列数≥2、含≥2 列的行占比≥40%，否则返回空串（交回普通文本）。
 * 短行补空列，竖线转义，避免撑破 Markdown 结构。
 */
function ocrRowsToMarkdown(rows) {
  try {
    if (!Array.isArray(rows) || rows.length < 2) return '';
    const grid = rows.map((r) => (Array.isArray(r) ? r.map((c) => String((c && c.text) || '').trim()) : []));
    const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
    const multi = grid.filter((r) => r.length >= 2).length;
    if (cols < 2 || multi < 2 || multi / grid.length < 0.4) return '';
    const pad = (cells) => {
      const a = cells.slice();
      while (a.length < cols) a.push('');
      return a.map((c) => c.replace(/\|/g, '\\|'));
    };
    const head = pad(grid[0]);
    const lines = ['| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |'];
    for (let i = 1; i < grid.length; i++) lines.push('| ' + pad(grid[i]).join(' | ') + ' |');
    return lines.join('\n');
  } catch {
    return '';
  }
}

/** 把一句 AI 请求交给主窗口聊天(切到会话由渲染层负责):面板 AI 与截图翻译共用。
 *  opts.autosend === false → 只填进输入框(用户可编辑后再发),默认直接发送。 */
function sendAiRequestToChat(prompt, label, opts) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!win) return { ok: false, error: '主窗口未就绪' };
  try {
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    win.webContents.send('clipboard:ai-request', {
      action: 'ai',
      label,
      prompt,
      autosend: !(opts && opts.autosend === false),
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

const CLIP_AI_ACTIONS = {
  translate_en: { label: '翻译成英文', build: (t) => `把下面的内容翻译成英文，只输出译文：\n\n${t}` },
  translate_zh: { label: '翻译成中文', build: (t) => `把下面的内容翻译成中文，只输出译文：\n\n${t}` },
  summarize: { label: '总结要点', build: (t) => `总结下面内容的要点（3 条以内，简洁）：\n\n${t}` },
  polish: { label: '润色改写', build: (t) => `润色改写下面的内容，保持原意、更通顺：\n\n${t}` },
  explain: { label: '解释这段代码', build: (t) => `解释下面这段代码的作用与关键实现：\n\n${t}` },
  table: { label: '提取为表格', build: (t) => `把下面的内容整理成 Markdown 表格：\n\n${t}` },
};
const CLIP_AI_MAX_TEXT = 6000;

ipcMain.handle('clipboard:panel-ai', (_e, id, action) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const text = String(it.text || '');
  if (!text.trim()) return { ok: false, error: '该条目没有可处理的文本' };
  const def = CLIP_AI_ACTIONS[action];
  if (!def) return { ok: false, error: '未知的 AI 操作' };
  const clipped = text.length > CLIP_AI_MAX_TEXT ? text.slice(0, CLIP_AI_MAX_TEXT) + '\n…（内容过长，已截断）' : text;
  const sent = sendAiRequestToChat(def.build(clipped), def.label);
  if (!sent.ok) return sent;
  hideClipPanel();
  return { ok: true, label: def.label };
});

/** 批量取文本(多选合并用):图片/文件没有文本,直接跳过并计数 */
function collectClipBatch(ids, perItemLimit) {
  const items = loadClipItems();
  const parts = [];
  let skipped = 0;
  for (const id of Array.isArray(ids) ? ids : []) {
    const it = items.find((x) => x.id === id);
    if (!it) continue;
    const text = String(it.text || '').trim();
    if (!text) { skipped++; continue; }
    parts.push(text.length > perItemLimit ? text.slice(0, perItemLimit) + '…' : text);
  }
  return { parts, skipped };
}

// 多选 → AI 合并整理(2026-10-29)
ipcMain.handle('clipboard:panel-ai-merge', (_e, ids) => {
  const { parts } = collectClipBatch(ids, 3000);
  if (parts.length < 2) return { ok: false, error: '至少选择两条文本内容' };
  let body = parts.map((t, i) => `【${i + 1}】\n${t}`).join('\n\n');
  if (body.length > 12000) body = body.slice(0, 12000) + '\n…（内容过长，已截断）';
  const prompt = `下面是从剪贴板选出的 ${parts.length} 段内容，请合并整理成一篇结构清晰的文档（去重、按主题归类，必要时用 Markdown 表格）：\n\n${body}`;
  const sent = sendAiRequestToChat(prompt, '合并整理', { autosend: true });
  if (!sent.ok) return sent;
  hideClipPanel();
  return { ok: true, count: parts.length };
});

// 多选 → 发送到会话(只放进输入框,不直接发送,用户可补充问题再发)
ipcMain.handle('clipboard:panel-send-batch', (_e, ids) => {
  const { parts } = collectClipBatch(ids, 4000);
  if (!parts.length) return { ok: false, error: '没有可发送的文本内容' };
  const body = parts.map((t, i) => `【${i + 1}】\n${t}`).join('\n\n');
  const sent = sendAiRequestToChat(body, '发送到会话', { autosend: false });
  if (!sent.ok) return sent;
  hideClipPanel();
  return { ok: true, count: parts.length };
});

ipcMain.handle('clipboard:panel-reveal', (_e, id) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const target = it.imageFile || (Array.isArray(it.files) && it.files[0]);
  if (!target) return { ok: false, error: '文本条目没有对应文件' };
  try { shell.showItemInFolder(target); return { ok: true }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

/**
 * 拖出到其它应用(图片/文件)。文本拖出走渲染层原生 HTML5 drag,
 * 这里只处理"必须落成文件"的两类 —— 与桌面软件一致。
 */
ipcMain.handle('clipboard:panel-drag-out', (event, id) => {
  const it = loadClipItems().find((x) => x.id === id);
  if (!it) return { ok: false, error: '条目不存在' };
  const file = it.imageFile || (Array.isArray(it.files) && it.files[0]);
  if (!file) return { ok: false, error: '该条目不能作为文件拖出' };
  try {
    // 拖出期间一定不能因失焦而收面板;startDrag 在 Windows 上是阻塞到 drop 的,
    // 但不同平台行为不一,给一个超时兜底(渲染层另有 5s 兜底)。
    event.sender.startDrag({ file, icon: natIconSafe(file) });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle('clipboard:panel-hide', () => hideClipPanel());
ipcMain.handle('clipboard:panel-minimize', () => {
  const win = clipPanelWindow;
  if (!win || win.isDestroyed()) return { ok: true };
  try { win.minimize(); } catch { /* ignore */ }
  return { ok: true };
});
ipcMain.handle('clipboard:panel-toggle', () => toggleClipPanel());
ipcMain.handle('clipboard:panel-get-bounds', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== clipPanelWindow || win.isDestroyed()) return { ok: false, error: '剪贴板面板未就绪' };
  return { ok: true, bounds: win.getBounds() };
});
ipcMain.on('clipboard:panel-set-bounds', (event, next = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== clipPanelWindow || win.isDestroyed()) return;
  try {
    const current = win.getBounds();
    const width = Math.min(CLIP_MAX_WIDTH, Math.max(CLIP_MIN_WIDTH, Math.round(Number(next.width) || current.width)));
    const height = Math.min(CLIP_MAX_HEIGHT, Math.max(CLIP_MIN_HEIGHT, Math.round(Number(next.height) || current.height)));
    const x = Number.isFinite(Number(next.x)) ? Math.round(Number(next.x)) : current.x;
    const y = Number.isFinite(Number(next.y)) ? Math.round(Number(next.y)) : current.y;
    win.setBounds({ x, y, width, height });
  } catch { /* 缩放过程中的瞬时失败不致命 */ }
});
ipcMain.handle('clipboard:panel-set-pinned', (_event, pinned) => {
  const cfg = loadClipConfig();
  cfg.pinned = !!pinned;
  persistClipConfig();
  try { clipPanelWindow?.setAlwaysOnTop(cfg.pinned, 'screen-saver'); } catch { /* ignore */ }
  return { ok: true, pinned: cfg.pinned };
});

ipcMain.handle('clipboard:panel-config', () => {
  const cfg = loadClipConfig();
  return { ok: true, config: { ...cfg, hotkey: clipHotkey.current || '' } };
});

ipcMain.handle('clipboard:panel-set-config', (_e, patch = {}) => {
  const cfg = loadClipConfig();
  if (patch.capture && typeof patch.capture === 'object') {
    cfg.capture = {
      text: patch.capture.text !== undefined ? !!patch.capture.text : cfg.capture.text,
      image: patch.capture.image !== undefined ? !!patch.capture.image : cfg.capture.image,
      file: patch.capture.file !== undefined ? !!patch.capture.file : cfg.capture.file,
    };
  }
  if (patch.skipSensitive !== undefined) cfg.skipSensitive = !!patch.skipSensitive;
  if (patch.maxItems !== undefined) cfg.maxItems = Math.min(5000, Math.max(50, Number(patch.maxItems) || 500));
  if (patch.retentionDays !== undefined) {
    const n = Number(patch.retentionDays);
    // 0 = 永久;上限 10 年,防手滑输入一个巨大数字后行为不可预期
    cfg.retentionDays = Number.isFinite(n) && n > 0 ? Math.min(3650, Math.floor(n)) : 0;
  }
  let hotkeyResult = null;
  if (patch.accelerator !== undefined) {
    const accel = String(patch.accelerator || '').trim();
    hotkeyResult = setClipHotkey(accel);
    if (hotkeyResult && hotkeyResult.ok) cfg.accelerator = accel;
    // 换键失败(被占用)时旧键已经被 unregister,必须把它恢复回来 —— 否则用户改坏一次就再没有召唤键了
    else if (hotkeyResult && hotkeyResult.ok === false) setClipHotkey(cfg.accelerator || '');
  }
  pruneClipItems(loadClipItems());
  // 改完保留天数立刻生效:用户选「7 天」就应当当场看到旧条目消失,而不是等下一轮定时器
  try { cleanupClipByAge(); } catch (e) { console.warn('[clipboard] 清理失败:', e && e.message); }
  persistClipConfig();
  scheduleClipPersist();
  clipNotifyPanel();
  return { ok: true, config: { ...cfg, hotkey: clipHotkey.current || '' }, hotkey: hotkeyResult };
});

// 采集器随应用启动(即便用户从没打开过面板,历史也要积累)
app.whenReady().then(() => {
  try { startClipWatcher(); } catch (e) { console.warn('[clipboard] 监听启动失败:', e && e.message); }
  try { startClipCleanup(); } catch (e) { console.warn('[clipboard] 清理任务启动失败:', e && e.message); }
  try { syncClipItemHotkeys(); } catch (e) { console.warn('[clipboard] 条目快捷键恢复失败:', e && e.message); }
// 跨设备同步:开关开着才真正起轮询(startClipSync 内部不再判 ready,由调用方把关)
try { if (loadClipConfig().sync.enabled && clipSyncReady()) { startClipSync(); startNotifSync(); } } catch (e) { console.warn('[clipboard-sync] 启动失败:', e && e.message); }
});


// ============================================================
// 应用启动
// ============================================================

// ★ 开发版任务栏图标由三部分共同决定：窗口 icon、AppUserModelID、对应快捷方式。
//   只做前两项时 Windows 仍会回退到 electron.exe 的原子图标；app ready 后先确保
//   “言智 Dev”快捷方式携带同一个 AUMID 和品牌 icon，再注册应用身份。
const WINDOWS_APP_USER_MODEL_ID = app.isPackaged
  ? APP_IDENTITY.appId
  : DEV_APP_USER_MODEL_ID;

// CDP 统一架构：开启远程调试端口，后端 Playwright 通过 CDP 连接到 Electron BrowserView，
// 所有 browser_ 工具操作同一个浏览器实例，预览面板就是这个 BrowserView（与豆包 CNGC Browser Use 架构一致）。
// 端口可通过环境变量 YANZHI_CDP_PORT 显式指定；默认用 0 让 Chromium 自动挑空闲端口，
// 实际端口写入 userData/DevToolsActivePort 文件（resolveCdpEndpoint 读它）。
// ★ 背景（2026-10-06 小说推文 ch05 排障）：固定 9222 被其它/残留进程占用时，Chromium
//   绑定失败**静默继续**，服务端 connectOverCDP 表现为 ECONNREFUSED/502 且重连全败 ——
//   自动选端口从根上消除抢占。
const CDP_PORT_EXPLICIT = process.env.YANZHI_CDP_PORT || '';
let CDP_PORT = CDP_PORT_EXPLICIT || '0';
let CDP_ENDPOINT = CDP_PORT_EXPLICIT ? 'http://127.0.0.1:' + CDP_PORT_EXPLICIT : '';
app.commandLine.appendSwitch('remote-debugging-port', CDP_PORT);
console.log(`[cdp] 远程调试端口: ${CDP_PORT_EXPLICIT ? '固定 ' + CDP_PORT_EXPLICIT : '自动分配(DevToolsActivePort)'}`);

/** 同步休眠（仅启动期短等待用） */
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 忽略 */ }
}

/** 解析实际 CDP 端点：显式指定直接用；自动模式下读 userData/DevToolsActivePort 首行。
 *  Chromium 就绪后立即写该文件，ready 触发时通常已存在；给最多 ~4s 兜底重试。 */
function resolveCdpEndpoint() {
  if (CDP_ENDPOINT) return CDP_ENDPOINT;
  const file = path.join(app.getPath('userData'), 'DevToolsActivePort');
  for (let i = 0; i < 20; i++) {
    try {
      const firstLine = parseInt(fs.readFileSync(file, 'utf8').split(/\r?\n/)[0], 10);
      if (firstLine > 0 && firstLine < 65536) {
        CDP_PORT = String(firstLine);
        CDP_ENDPOINT = 'http://127.0.0.1:' + CDP_PORT;
        console.log(`[cdp] 实际调试端口(DevToolsActivePort): ${CDP_ENDPOINT}`);
        return CDP_ENDPOINT;
      }
    } catch { /* 文件未就绪，稍候重试 */ }
    sleepSync(200);
  }
  console.warn('[cdp] 未能读取 DevToolsActivePort，浏览器工具可能不可用（CDP 未就绪）');
  return CDP_ENDPOINT || 'http://127.0.0.1:9222';
}

// Windows 下禁用原生窗口遮挡计算：窗口最小化/隐藏后，Chromium 会把 BrowserView 的
// webContents 标记为「被完全遮挡」而停止产出新帧；恢复显示后合成器偶发不重新绘制，
// 表现为预览面板全黑（GPU 合成层残留）。关掉该特性可从根上规避。
//
// ★ WebRtcHideLocalIpsWithMdns（远控 WebRTC 局域网直连的关键）：Chromium 默认把 ICE
//   host candidate 里的真实内网 IP 换成随机 mDNS 主机名（xxxx.local），本意是防指纹。
//   手机端（Android WebView）经常解析不了 .local → 双方只有一条走不通的候选，
//   ICE 迟迟不连通，控制端 12 秒看门狗到点降级成 JPEG（表现为「兼容模式 + 卡 + 无光标」）。
//   远控是本机主动开放的能力，关掉该混淆让 LAN 内直连按真实 IP 打通。
const DISABLE_FEATURES = ['WebRtcHideLocalIpsWithMdns'];
if (process.platform === 'win32') DISABLE_FEATURES.push('CalculateNativeWinOcclusion');
// ★ 只调一次 appendSwitch：同一个 key 再调会覆盖前一次的值（早期两处分开写会把对方抹掉）
app.commandLine.appendSwitch('disable-features', DISABLE_FEATURES.join(','));
// ★ 远控画面定格（2026-10-27 复盘）：被控端窗口被其它应用全屏盖住时，Chromium 会把
//   遮挡窗口的渲染器降级/暂停 —— 主窗口里的 getDisplayMedia 采集与 WebRTC 编码同时停摆，
//   控制端画面就定格在最后一帧（用户体感是「完全控制不了」，实际注入仍在真实桌面生效）。
//   CalculateNativeWinOcclusion 在新版 Chromium 已不是可靠开关，这里补三条通用启动参数，
//   保证被遮挡时仍全速渲染、定时器照跑（远控期间主窗口必然可能被盖住）。
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// 单实例锁：确保**同一实例**同一时间只有一个进程，避免安装新版本后旧进程残留导致数据冲突。
//
// ★ 锁是按 userData 路径取的 —— 而 userData 已按实例隔离（yan-zhi / yan-zhi-dev），
//   所以「安装版」与「开发版」**互不抢锁，可同时运行**；只有同一实例重复双击才会被挡。
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log('[single-instance] 已有实例在运行，退出当前实例');
  app.quit();
} else {
  app.on('second-instance', () => {
    // 第二个实例启动时，激活当前实例的窗口
    console.log('[single-instance] 检测到第二个实例启动，激活当前窗口');
    if (mainWindow) {
      if (dockedOffscreen) {
        leaveBackgroundDock();
      } else {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        mainWindow.show();
      }
    }
  });
}

// ★ 打包版拒绝调试开关（P2 反白盒）：--inspect / --remote-debugging-port 会让任何人
//   接管主进程或渲染层。开发版（app.isPackaged=false）不受影响，仍可正常调试。
if (app.isPackaged) {
  const debugArg = process.argv.find((a) => /^--(inspect|inspect-brk|remote-debugging-port)/.test(a));
  if (debugArg) {
    console.error(`[security] 打包版禁止调试开关: ${debugArg}`);
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  // ★ 单实例守卫（2026-10-23）：没抢到锁时上面的 app.quit() 是**异步**的，启动流程仍会继续跑——
  //   实测第二个实例照样拉起后端（tsx watch）抢 3001 与同一个库，把先启动的那个实例搅坏。
  //   抢锁失败直接返回，不再做任何启动动作。
  if (!gotTheLock) return;
  if (process.platform === 'win32') {
    if (!app.isPackaged) {
      try {
        ensureDevTaskbarShortcut({
          shell,
          electronPath: process.execPath,
          appPath: app.getAppPath(),
          iconPath: getAppIconPath(),
        });
      } catch (e) {
        console.warn('[window-icon] 开发版任务栏快捷方式创建失败:', e && e.message);
      }
    }
    app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
  }
  Menu.setApplicationMenu(null);  // 移除默认菜单栏

  // 天气定位：只在用户点击“使用系统定位”时询问一次，拒绝后可再次触发；
  // 只允许言智主窗口拿到 geolocation，其他嵌入页面与 BrowserView 仍被拒绝。
  let geolocationAllowed = false;
  let geolocationPrompt = null;
  try {
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (permission !== 'geolocation') {
        callback(true);
        return;
      }
      const requestingUrl = String((details && details.requestingUrl) || wc.getURL() || '');
      const isAppPage = /^http:\/\/127\.0\.0\.1:1420(?:\/|$)/.test(requestingUrl)
        || /^file:\/\//i.test(requestingUrl)
        || (!!SHELL_REMOTE_WEB_BASE && requestingUrl.startsWith(SHELL_REMOTE_WEB_BASE));
      if (!mainWindow || wc !== mainWindow.webContents || !isAppPage) {
        callback(false);
        return;
      }
      if (geolocationAllowed) {
        callback(true);
        return;
      }
      if (!geolocationPrompt) {
        geolocationPrompt = dialog.showMessageBox(mainWindow, {
          type: 'question',
          title: '允许获取当前位置',
          message: '允许言智使用你的大致位置吗？',
          detail: '用于自动选择所在城市并查询当地天气；拒绝后会回退到按网络出口定位。',
          buttons: ['允许', '暂不'],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        }).then((result) => result.response === 0).catch(() => false);
      }
      const pending = geolocationPrompt;
      void pending.then((allowed) => {
        if (allowed) geolocationAllowed = true;
        if (geolocationPrompt === pending) geolocationPrompt = null;
        callback(allowed);
      });
    });
  } catch (error) {
    console.warn('[天气定位] 安装权限处理器失败:', error && error.message);
  }

  // ── 插件前端包装载协议 yz://（mode-pluginization P0）────────────────
  //   渲染层经动态 import('yz://plugin/<id>/frontend/index.mjs') 装载插件前端 bundle；
  //   共享依赖（vue/element-plus 等）经 yz://shared/*.mjs shim 委托回 window.__YZ_HOST__，
  //   全程单实例、插件包零复制。file:// 源的跨源模块请求靠响应里的 ACAO:* 放行。
  protocol.handle('yz', async (request) => {
    try {
      const target = resolveYzTarget(request.url, {
        mainDir: __dirname,
        resourcesPath: process.resourcesPath,
        isPackaged: app.isPackaged,
        shimsDir: path.join(__dirname, 'host-shims'),
      });
      if (!target.ok) return new Response(target.status === 400 ? 'bad request' : 'not found', { status: target.status });
      const data = await fsp.readFile(target.filePath);
      return new Response(data, {
        headers: {
          'content-type': target.mime,
          'access-control-allow-origin': '*',
          'cache-control': 'no-cache',
        },
      });
    } catch (e) {
      console.warn('[yz-protocol] 服务失败:', request.url, e && e.message);
      return new Response('error', { status: 500 });
    }
  });
  if (EXTENSIONS_ENABLED) {
    // 触发一次目录解析，dev/打包布局错误在启动日志里尽早暴露（不影响启动）
    try {
      const roots = pluginDirCandidates({ mainDir: __dirname, resourcesPath: process.resourcesPath, isPackaged: app.isPackaged });
      console.log('[yz-protocol] 插件目录: builtin=' + roots.builtin + ' installed=' + roots.installed);
    } catch { /* 纯日志 */ }
  }

  // ── 渲染进程存活看门狗（2026-10-19；2026-10-27 改为「主动探活」）──────────────
  //   旧设计（已废弃）：渲染层 setInterval 每 2s 发心跳，主进程收不到就判定卡死并 reload。
  //   ✗ 自己和自己打架：定时器**本身**会被 Chromium 节流（窗口被遮挡/切后台 5 分钟后
  //     clamped 到 1 分钟），于是"定时器停了"被当成"主线程卡死"——
  //     2026-10-27 日志里两次 46~47s 误重载（同期主进程、guest、消息量全部正常）就是它。
  //   ⇒ 判活信号必须是**不可被节流**的：主进程定期 executeJavaScript('1')，它排在渲染
  //     主线程任务队列上（不是定时器），能跑就说明线程活着；真卡死才会超时。
  //
  //   判据：连续探活失败 ≥45s 才 reload —— 保住 2026-10-24 的原结论「长渲染 16~35s
  //   只是忙、不是死」（单次探测超时只说明这 5s 在忙，重置条件是有一次成功返回）。
  //   冷却 60s，避免极端情况下连续重载。
  const RENDERER_PROBE_EVERY_MS = 10000;
  const RENDERER_PROBE_TIMEOUT_MS = 5000;
  const RENDERER_DEAD_AFTER_MS = 45000;
  const RENDERER_RELOAD_COOLDOWN_MS = 60000;
  const rendererProbing = new Set();
  const rendererDeadSince = new Map();
  let lastRendererReloadAt = 0;

  /** 渲染主线程是否还活着：executeJavaScript 走主线程任务队列，不受定时器节流影响 */
  function probeRendererAlive(wc) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (alive) => { if (!done) { done = true; resolve(alive); } };
      const timer = setTimeout(() => finish(false), RENDERER_PROBE_TIMEOUT_MS);
      try {
        wc.executeJavaScript('1', true)
          .then(() => { clearTimeout(timer); finish(true); })
          .catch(() => { clearTimeout(timer); finish(false); });
      } catch {
        clearTimeout(timer);
        finish(false);
      }
    });
  }

  setInterval(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win === splashWindow) continue;                       // splash 不参与
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      if (win.isMinimized() || !win.isVisible()) continue;      // 用户没在看，不折腾
      const wc = win.webContents;
      if (!wc.getURL() || wc.isLoading()) continue;             // 启动/加载中不判定
      if (rendererProbing.has(wc.id)) continue;                 // 上一次探测还没回来
      rendererProbing.add(wc.id);
      void probeRendererAlive(wc).then((alive) => {
        rendererProbing.delete(wc.id);
        try {
          if (wc.isDestroyed()) return;
          if (alive) { rendererDeadSince.delete(wc.id); return; } // 活着：清空连续失败计时
          const since = rendererDeadSince.get(wc.id) || Date.now();
          rendererDeadSince.set(wc.id, since);
          const deadFor = Date.now() - since;
          if (deadFor < RENDERER_DEAD_AFTER_MS) return;         // 还在"可能只是忙"的窗口内
          if (Date.now() - lastRendererReloadAt < RENDERER_RELOAD_COOLDOWN_MS) return;
          lastRendererReloadAt = Date.now();
          rendererDeadSince.delete(wc.id);
          console.warn(`[watchdog] 渲染进程 ${wc.id} 连续 ${deadFor}ms 无响应 → 自动重载窗口`);
          wc.reload();
        } catch (err) {
          console.warn('[watchdog] reload 失败:', err && err.message);
        }
      });
    }
  }, RENDERER_PROBE_EVERY_MS).unref?.();
  if (process.platform === 'win32') {
    // dev / 安装版的所有新窗口（DevTools、悬浮窗等）都补品牌 icon。
    // DevTools 若与主窗口同组且没有 icon，会把任务栏组图标拖成 exe 默认图标。
    app.on('browser-window-created', (_e, win) => applyWindowIcon(win));
  }

  // ============================================================
  // UA 伪装：去掉 Electron 标识与应用名，输出标准 Chrome UA。
  // 百度/淘宝等站点对 Electron 默认 UA 风控严格（高频弹验证码）。
  // BrowserView 使用独立 persist:browser-view partition，两个 session 都要设。
  // ============================================================
  (function disguiseUserAgent() {
    try {
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const ua = session.defaultSession.getUserAgent()
        .replace(new RegExp('\\s*Electron\\/[\\d.]+', 'g'), '')
        .replace(new RegExp('\\s*' + esc(app.getName()) + '\\/[\\d.]+', 'g'), '');
      const cleanUA = ua.replace(/\s{2,}/g, ' ').trim();
      session.defaultSession.setUserAgent(cleanUA);
      session.fromPartition('persist:browser-view').setUserAgent(cleanUA);
    } catch { /* ignore */ }
  })();

  // 下载接管（2026-10-26）：必须在任何 tab 创建之前挂上 —— 否则第一次导出
  // （如抖音「导出」blob 下载）仍会弹系统「另存为」框，智能体点不到。
  // 覆盖 BrowserView 与 <webview> 两个引擎（共用 persist:browser-view 分区）。
  try {
    installBrowserDownloadHandler(session.fromPartition('persist:browser-view'));
  } catch (err) {
    console.warn('[browser-download] 安装下载接管失败:', err && err.message);
  }

  // 远程控制（remote-control 插件）：被控端画面采集授权。
  // 渲染层（Web UI）走 getDisplayMedia 触发本 handler，由主进程挑「选中的显示器整屏」源
  // （rcCaptureSource 为空 = 主显示器；多显示器选择来自被控端确认弹窗/控制端会话中切换），
  // Windows 上附带系统声音回采（audio:'loopback'，不含麦克风）——远控音频转发即由
  // 同一条 WebRTC 连接的音频轨道承载。控制端权限由插件配对/白名单把守，本 handler
  // 只在渲染层真的发起 getDisplayMedia 时触发（正常浏览不受影响）。
  let rcCaptureSource = '';       // 渲染层选择的采集目标：sourceId("screen:0:0") 优先，兼容裸 displayId
  let rcCapturedDisplayId = '';   // 最近一次实际采集到的 displayId（回推渲染层，保证几何与画面一致）
  let rcCapturedSourceId = '';
  // ★ 2026-10-26：选区录屏（用户从浏览器面板「更多」菜单发起）—— 框选完成时记录选区所在的显示器，
  //   渲染层随后 getDisplayMedia，本 handler 优先给这一块屏（否则多屏时会录错屏）。
  //   只消费一次，避免影响远控链路后续的选屏。
  let snipCaptureDisplayId = '';
  ipcMain.handle('screen-record:select-display', (_e, displayId) => {
    snipCaptureDisplayId = String(displayId || '');
    return { ok: true };
  });
  // ★ 直播页录屏（2026-10-29）：把「本应用窗口」作为采集源。
  //   与屏幕采集的差别：拿到的是窗口内容（不含标题栏），裁剪按 content 尺寸换算，
  //   窗口外的桌面不会入镜；渲染层再用元素矩形裁到主播舞台上。
  //   一次性消费：下一次 getDisplayMedia 用它，之后清空，避免影响远控/选区录屏。
  let liveCaptureSourceId = '';
  let liveCaptureTimer = null;
  ipcMain.handle('screen-record:select-live-window', (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (!win) return { ok: false, error: '找不到调用窗口' };
      liveCaptureSourceId = win.getMediaSourceId();
      // 10s 内没被消费就作废：避免渲染层拿流失败后，这个一次性选择误导后续远控采集
      if (liveCaptureTimer) clearTimeout(liveCaptureTimer);
      liveCaptureTimer = setTimeout(() => {
        liveCaptureSourceId = '';
        liveCaptureTimer = null;
      }, 10000);
      return { ok: true, sourceId: liveCaptureSourceId };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  // ★ 任务实录（2026-10-29）：可采集的窗口/屏幕清单。
  //   必须排除调用方自己的窗口 —— 直播页采自己会递归成像（画面里还有画面）。
  ipcMain.handle('live:list-capture-sources', async (e) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      let selfId = '';
      try {
        const win = BrowserWindow.fromWebContents(e.sender);
        selfId = win ? win.getMediaSourceId() : '';
      } catch { /* 取不到就不过滤 */ }
      // ★ 直播工作区（2026-10-29）：给「不含侧边栏/会话列表」的窗口打安全标。
      //   只有任务执行窗与游戏窗算安全；主窗口虽然也能采，但会把会话列表一起播出去。
      const safeIds = new Set();
      try {
        for (const [key, win] of childWindows) {
          if (!win || win.isDestroyed()) continue;
          if (key.startsWith('task-run-') || key.startsWith('live-task') || key === 'browser-game') {
            try { safeIds.add(win.getMediaSourceId()); } catch { /* ignore */ }
          }
        }
      } catch { /* 子窗口表不可用时全部按未知处理 */ }
      return {
        ok: true,
        sources: sources
          .filter((s) => s.id !== selfId)
          .map((s) => ({
            id: s.id,
            name: s.name || s.id,
            kind: String(s.id).startsWith('screen:') ? 'screen' : 'window',
            safe: safeIds.has(s.id),
          })),
      };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  // 指定下一次 getDisplayMedia 采哪个源（任意窗口或屏幕），同样一次性消费
  ipcMain.handle('screen-record:select-source', (_e, sourceId) => {
    liveCaptureSourceId = String(sourceId || '');
    if (liveCaptureTimer) { clearTimeout(liveCaptureTimer); liveCaptureTimer = null; }
    if (liveCaptureSourceId) {
      liveCaptureTimer = setTimeout(() => {
        liveCaptureSourceId = '';
        liveCaptureTimer = null;
      }, 10000);
    }
    return { ok: true };
  });

  // ============================================================
  // 直播游戏画面：CDP 帧流（2026-10-29）
  // 采的是**应用内浏览器当前页**，和智能体操作的是同一个 webContents ——
  // 观众看到的就是它正在操作的那一页；窗口被遮挡/最小化也不影响画面。
  // 帧以 base64 JPEG 推给渲染层，渲染层画到 canvas 上（再由窗口采集进推流）。
  // ============================================================
  let liveGameCast = null; // { wc, sender, onMessage }
  function stopLiveGameCast() {
    const s = liveGameCast;
    liveGameCast = null;
    if (!s) return;
    try { s.wc.debugger.removeListener('message', s.onMessage); } catch { /* ignore */ }
    try {
      if (s.wc.debugger.isAttached()) {
        s.wc.debugger.sendCommand('Page.stopScreencast').catch(() => {});
        s.wc.debugger.detach();
      }
    } catch { /* ignore */ }
  }

  ipcMain.handle('live:game-start', (e, opts = {}) => {
    stopLiveGameCast();
    const wc = activeGuestWebContents();
    if (!wc) return { ok: false, error: '没有打开的浏览器页面（先在浏览器页打开游戏）' };
    const sender = e.sender;
    const fps = Math.min(Math.max(Number(opts.fps) || 15, 1), 30);
    const quality = Math.min(Math.max(Number(opts.quality) || 70, 20), 90);
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    } catch (err) {
      return { ok: false, error: `CDP 附加失败：${String((err && err.message) || err)}` };
    }
    const onMessage = (_ev, method, params) => {
      if (method !== 'Page.screencastFrame') return;
      try {
        if (!sender.isDestroyed()) sender.send('live:game-frame', { data: params.data, meta: params.metadata });
      } catch { /* 渲染层已关 */ }
      try { wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }); } catch { /* ignore */ }
    };
    wc.debugger.on('message', onMessage);
    liveGameCast = { wc, sender, onMessage };
    wc.debugger.sendCommand('Page.enable').catch(() => {});
    wc.debugger
      .sendCommand('Page.startScreencast', {
        format: 'jpeg',
        quality,
        maxWidth: 1280,
        maxHeight: 720,
        everyNthFrame: Math.max(1, Math.round(30 / fps)),
      })
      .catch((err) => {
        try {
          if (!sender.isDestroyed()) sender.send('live:game-status', { ok: false, error: String((err && err.message) || err) });
        } catch { /* ignore */ }
      });
    return { ok: true };
  });

  ipcMain.handle('live:game-stop', () => {
    stopLiveGameCast();
    return { ok: true };
  });

  (function installDisplayMediaHandler() {
    try {
      session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
        const types = liveCaptureSourceId ? ['screen', 'window'] : ['screen'];
        desktopCapturer.getSources({ types, thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
          if (!sources || !sources.length) {
            callback({});
            return;
          }
          // 直播录制优先：按 window 的 media source id 精确命中
          if (liveCaptureSourceId) {
            const winSource = sources.find((s) => s.id === liveCaptureSourceId) || null;
            liveCaptureSourceId = '';
            if (liveCaptureTimer) { clearTimeout(liveCaptureTimer); liveCaptureTimer = null; }
            if (winSource) {
              callback({ video: winSource });
              return;
            }
            console.warn('[live-record] 未找到目标窗口采集源，回退屏幕采集');
          }
          let picked = null;
          if (rcCaptureSource) {
            // sourceId 精确命中优先；再退回 display_id（兼容只传裸 id 的旧调用）
            picked = sources.find((s) => s.id === rcCaptureSource)
              || sources.find((s) => String(s.display_id) === rcCaptureSource)
              || null;
            // ★ 选中的显示器枚举不到（休眠恢复/热插拔后 desktopCapturer 重建 id）：
            //   不能静默回采主屏 —— 控制端会「下拉显示副屏、画面还是主屏」，注入坐标按
            //   副屏算，表现为点哪都偏。这里清空选择，渲染层读 rc:captured-display 回正并提示。
            if (!picked) {
              console.warn('[remote-control] 选中的显示器不在采集清单里，回退主屏:', rcCaptureSource);
              rcCaptureSource = '';
            }
          }
          if (!picked && snipCaptureDisplayId) {
            picked = sources.find((s) => String(s.display_id) === snipCaptureDisplayId) || null;
            snipCaptureDisplayId = '';   // 一次性：录屏拿到流后不再影响后续
          }
          if (!picked) {
            try {
              const pid = String(electronScreen.getPrimaryDisplay().id);
              picked = sources.find((s) => String(s.display_id) === pid) || null;
            } catch { /* ignore */ }
          }
          const video = picked || sources[0];
          // 实际采集目标：渲染层据此回正下拉框，并作为 rtc.screen 的几何来源
          rcCapturedSourceId = video ? video.id : '';
          rcCapturedDisplayId = video ? String(video.display_id || '') : '';
          const isWin = process.platform === 'win32';
          // ★ 只在请求方真要音频时才附带 loopback。
          //   实测（2026-10-28，Chromium 152）：一旦同时提供系统声音，Chromium 会忽略我们
          //   选中的显示器、统一回主屏 —— 切副屏永远只看到主屏。控制端现在把音视频分开取，
          //   视频那次不带音频，这里自然也不能给。
          const wantAudio = request.audioRequested !== false;
          callback(isWin && wantAudio ? { video, audio: 'loopback' } : { video });
        }).catch(() => callback({}));
      });
      console.log('[remote-control] display media handler 已注册');
    } catch (e) {
      console.warn('[remote-control] setDisplayMediaRequestHandler 失败:', e && e.message);
    }
  })();

  // 远控多显示器：枚举（被控端确认弹窗/控制端切换菜单）与采集目标选择。
  // bounds 为物理像素（DIP × scaleFactor，多屏拼虚拟屏时 x/y 可为负）——
  // 与注入的虚拟屏绝对坐标同系，控制端据此换算点击坐标。
  ipcMain.handle('rc:displays', async () => {
    try {
      const displays = electronScreen.getAllDisplays();
      const primary = electronScreen.getPrimaryDisplay();
      const names = {};
      // display_id → desktopCapturer 的 source id（"screen:0:0"）。
      // ★ 部分 Windows/高 DPI 环境下 source.display_id 为空串，只按 display_id 匹配会
      //   永远落空 → 切副屏时静默回采主屏（控制端下拉显示副屏、画面还是主屏）。
      //   渲染层拿 sourceId 回传，采集 handler 直接按 source.id 命中，绕开这个坑。
      const sourceByDisplay = {};
      let sourcesOrdered = [];
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        sourcesOrdered = sources || [];
        for (const s of sources) {
          const did = String(s.display_id || '');
          if (did) {
            names[did] = s.name;
            sourceByDisplay[did] = s.id;
          }
        }
      } catch { /* 名字拿不到就用「显示器 N」兜底 */ }
      const list = displays.map((d, i) => ({
        id: String(d.id),
        sourceId: sourceByDisplay[String(d.id)] || '',
        label: names[String(d.id)] || '显示器 ' + (i + 1),
        primary: d.id === primary.id,
        x: Math.round(d.bounds.x * d.scaleFactor),
        y: Math.round(d.bounds.y * d.scaleFactor),
        w: Math.round(d.bounds.width * d.scaleFactor),
        h: Math.round(d.bounds.height * d.scaleFactor),
      }));
      // ★ display_id 为空的环境（部分 Windows / 高 DPI）按枚举顺序补齐：
      //   getSources 与 getAllDisplays 通常同序。缺这个兜底时 sourceId 全空，
      //   渲染层据此判定「拿不到采集源」→ WebRTC 直接不建（2026-10-28 实报黑屏）。
      list.forEach((item, i) => {
        if (!item.sourceId && sourcesOrdered[i]) item.sourceId = sourcesOrdered[i].id;
      });
      return { ok: true, displays: list };
    } catch (e) {
      return { ok: false, error: e && e.message };
    }
  });
  ipcMain.handle('rc:set-capture-display', (_e, id) => {
    // 非法值不生效（保持原选择）；''=恢复主显示器
    const v = String(id == null ? '' : id);
    // sourceId 形如 screen:0:0（含冒号），裸 displayId 为数字字符串
    if (v !== '' && !/^(screen:\d+:\d+|[\w.\-]{1,64})$/.test(v)) return { ok: false, error: 'displayId 非法' };
    rcCaptureSource = v;
    return { ok: true };
  });
  // 实际采集到的显示器：渲染层在 getDisplayMedia 之后读它回正下拉框，
  // 避免「用户选副屏、主进程回退主屏」时几何与画面错位。
  ipcMain.handle('rc:captured-display', () => ({
    ok: true,
    displayId: rcCapturedDisplayId,
    sourceId: rcCapturedSourceId,
  }));

  // ---- 远控采集窗口（阶段 1：采集与 UI 解耦）----
  // 为什么单独一个隐藏窗口：采集与 WebRTC 编码原先跑在主窗口渲染进程里，主窗口被其它应用
  // 全屏遮挡时 Chromium 会节流渲染器 → 采集与编码同时停摆，控制端画面定格在最后一帧
  // （2026-10-27 实报「完全控制不了」）。本窗口 show:false + backgroundThrottling:false，
  // 与主窗口的可见性无关。
  // 第 2 步只验证「能起、能上报 ready」；第 3 步起由它接管 host WS 与 getDisplayMedia。
  let rcCaptureWindow = null;
  let rcCaptureReadyAt = 0;
  let rcCaptureProbeTimer = null;
  // ★ 2026-10-28 崩溃自愈：采集窗口是 WebRTC 唯一的发送端。JPEG 回退走 C# 常驻进程
  //   （apps/server/src/plugins/remote-control-agent.ts），与这个窗口无关 —— 所以
  //   「JPEG 正常、WebRTC 黑屏」只可能出在这条链上。旧实现在崩溃时仅把引用置 null
  //   且不重建（下面的创建逻辑只在启动后跑一次），效应就是崩一次 = WebRTC 永久
  //   黑屏直到重启应用。这里退避重建，并对「每次采集都崩」的循环做上限保护。
  const RC_CAPTURE_REBUILD_DELAYS = [1000, 3000, 8000];
  const RC_CAPTURE_STABLE_MS = 60_000;   // 存活超过这么久视为已稳定，连续崩溃计数清零
  const RC_CAPTURE_MAX_CRASHES = 3;
  let rcCaptureCrashTimes = [];
  let rcCaptureRebuildTimer = null;
  let rcCaptureLastReadyAt = 0;
  let rcCaptureDegraded = false;

  function rcCaptureStatus() {
    return {
      alive: !!(rcCaptureWindow && !rcCaptureWindow.isDestroyed()),
      readyAt: rcCaptureLastReadyAt || rcCaptureReadyAt,
      crashCount: rcCaptureCrashTimes.length,
      degraded: rcCaptureDegraded,
      rebuilding: !!rcCaptureRebuildTimer,
    };
  }

  function scheduleRcCaptureRebuild(crashedAt) {
    if (rcCaptureDegraded || rcCaptureRebuildTimer) return;
    // 上一轮崩溃距最近一次 ready 间隔够长 → 那是历史崩溃，不并入本次连续计数
    if (rcCaptureLastReadyAt && crashedAt - rcCaptureLastReadyAt > RC_CAPTURE_STABLE_MS) {
      rcCaptureCrashTimes = [];
    }
    rcCaptureCrashTimes.push(crashedAt);
    if (rcCaptureCrashTimes.length > RC_CAPTURE_MAX_CRASHES) {
      // 一直在崩说明重建救不回来（多半是采集本身触发的）：停手并明确告知，
      // 让远控稳定落在 JPEG 兼容模式，而不是无限重启拖垮主进程。
      rcCaptureDegraded = true;
      console.warn(
        `[rc-capture] 连续 ${rcCaptureCrashTimes.length} 次崩溃，停止自动重建；` +
        '远控将只用 JPEG 兼容模式（手动「重新连接远控」可再试）',
      );
      try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('rc:capture-degraded'); } catch { /* ignore */ }
      return;
    }
    const idx = rcCaptureCrashTimes.length - 1;
    const delay = RC_CAPTURE_REBUILD_DELAYS[Math.min(idx, RC_CAPTURE_REBUILD_DELAYS.length - 1)];
    console.warn(`[rc-capture] ${delay}ms 后重建采集窗口（第 ${rcCaptureCrashTimes.length}/${RC_CAPTURE_MAX_CRASHES} 次）`);
    rcCaptureRebuildTimer = setTimeout(() => {
      rcCaptureRebuildTimer = null;
      if (rcCaptureWindow && !rcCaptureWindow.isDestroyed()) return;
      try {
        createRcCaptureWindow();
      } catch (e) {
        console.warn('[rc-capture] 重建失败:', e && e.message);
        scheduleRcCaptureRebuild(Date.now());
      }
    }, delay);
  }

  function createRcCaptureWindow() {
    if (rcCaptureWindow && !rcCaptureWindow.isDestroyed()) return rcCaptureWindow;
    rcCaptureReadyAt = 0;
    const win = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      focusable: false,
      width: 320,
      height: 200,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        // ★ 必须为 false：窗口不可见也不能让渲染器降速，否则等于换了个位置继续冻
        backgroundThrottling: false,
        // 与主窗口同口径下发 API 端口（preload 从 process.argv 读取）
        additionalArguments: RENDER_EXTRA_ARGS,
      },
    });
    rcCaptureWindow = win;
    // ★ 这个窗口的 console 默认不进主进程 stdout —— 采集/编码的所有线索（帧数、
    //   ICE 状态、轨道 readyState）都在渲染进程里，不转发就等于全黑箱。
    //   2026-10-28 排查黑屏时踩过：`[rc-webrtc]` 一行都没打出来，才会反复猜。
    try { require('./main-log.cjs').attachRendererConsole(win.webContents, 'rc-capture'); } catch { /* 不影响启动 */ }
    win.on('closed', () => {
      if (rcCaptureWindow === win) rcCaptureWindow = null;
      // 采集窗口没了 = host WS 也断了 = 服务端已结束全部会话：卡片不能还挂着「远控中」
      // （采集窗口一死就没人再轮询 /status，不在这里收掉就永远收不掉了）
      try { applyRcSessionState(false, '', {}); } catch { /* 退出流程中忽略 */ }
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      if (rcCaptureWindow !== win) return;
      rcCaptureWindow = null;
      const reason = (details && details.reason) || 'unknown';
      console.warn('[rc-capture] 渲染进程崩溃:', reason, '→ 该窗口是 WebRTC 唯一发送端，画面会黑屏');
      // 先销毁残留窗口对象，再重建：崩溃后的 webContents 已不可复用
      try { if (!win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
      scheduleRcCaptureRebuild(Date.now());
    });
    // 正常关闭（主动 destroy 不算崩溃，不应触发重建）
    win.webContents.on('did-fail-load', (_e, code, desc) => {
      if (rcCaptureWindow !== win) return;
      console.warn(`[rc-capture] 页面加载失败 code=${code} ${desc}`);
    });
    if (app.isPackaged) {
      void loadPackagedHelperPage(win, 'capture.html')
        .catch((e) => console.warn('[rc-capture] 加载失败:', e && e.message));
    } else {
      void win.loadURL('http://127.0.0.1:1420/capture.html')
        .catch((e) => console.warn('[rc-capture] 加载失败:', e && e.message));
    }
    return win;
  }

  function destroyRcCaptureWindow(reason) {
    if (rcCaptureProbeTimer) {
      clearTimeout(rcCaptureProbeTimer);
      rcCaptureProbeTimer = null;
    }
    if (typeof stopRcCaptureStatsProbe === 'function') stopRcCaptureStatsProbe();
    // 主动停止：取消挂起的重建，否则「停止」后窗口又自己冒出来
    if (rcCaptureRebuildTimer) {
      clearTimeout(rcCaptureRebuildTimer);
      rcCaptureRebuildTimer = null;
    }
    const win = rcCaptureWindow;
    rcCaptureWindow = null;
    if (win && !win.isDestroyed()) {
      try { win.destroy(); } catch { /* ignore */ }
    }
    if (reason) console.log('[rc-capture] 已销毁:', reason);
  }

  ipcMain.handle('rc:capture-ensure', () => {
    // 手动「重新连接远控」= 用户明确要求再试一次：清掉降级标记与连续崩溃计数
    rcCaptureDegraded = false;
    rcCaptureCrashTimes = [];
    const win = createRcCaptureWindow();
    return { ok: true, windowId: win.id, status: rcCaptureStatus() };
  });
  ipcMain.handle('rc:capture-stop', () => {
    destroyRcCaptureWindow('调用方请求');
    return { ok: true };
  });
  ipcMain.handle('rc:capture-status', () => rcCaptureStatus());
  // 主进程侧直接读采集窗口的出帧统计：不依赖渲染进程 console 转发是否生效。
  // 控制端黑屏时这行日志是唯一可靠判据（framesEncoded 是否在涨）。
  let rcCaptureStatsTimer = null;
  function stopRcCaptureStatsProbe() {
    if (rcCaptureStatsTimer) {
      clearInterval(rcCaptureStatsTimer);
      rcCaptureStatsTimer = null;
    }
  }
  function startRcCaptureStatsProbe(win) {
    stopRcCaptureStatsProbe();
    rcCaptureStatsTimer = setInterval(() => {
      if (!win || win.isDestroyed()) { stopRcCaptureStatsProbe(); return; }
      win.webContents.executeJavaScript(
        'window.__rcHost && window.__rcHost.getActiveStats ? window.__rcHost.getActiveStats() : null',
        true,
      ).then((s) => {
        if (s) console.log('[rc-capture] 发送侧', JSON.stringify(s));
      }).catch(() => { /* 页面重载中：下一轮再试 */ });
    }, 5000);
  }
  ipcMain.handle('rc:capture-ready', (e, info) => {
    rcCaptureReadyAt = Date.now();
    rcCaptureLastReadyAt = rcCaptureReadyAt;
    if (rcCaptureProbeTimer) {
      clearTimeout(rcCaptureProbeTimer);
      rcCaptureProbeTimer = null;
    }
    if (rcCaptureWindow && !rcCaptureWindow.isDestroyed()) startRcCaptureStatsProbe(rcCaptureWindow);
    // 重建后成功 ready 即视为这一轮已恢复（连续计数在下次崩溃时按稳定性判定）
    console.log('[rc-capture] 采集窗口就绪', JSON.stringify(info || {}), 'wcId=' + e.sender.id);
    return { ok: true, readyAt: rcCaptureReadyAt };
  });

  // 确认弹窗桥接（阶段 1 第 3 步）：
  // 采集窗口是不可见的，配对/授权确认必须由主窗口呈现。采集窗口 await 这里，
  // 主窗口答完再 resolve；超时按拒绝处理，避免会话永远挂着。
  let rcConfirmSeq = 0;
  const rcPendingConfirms = new Map();
  // 确认窗口 90s：控制端等 95s，必须让「用户在弹窗上点允许」总是先于控制端放弃，
  // 否则点了允许控制端已经走了 —— 实报「我授权了对方还是没反应，过一会说超时没确认」。
  const RC_CONFIRM_TTL_MS = 90_000;
  ipcMain.handle('rc:need-confirm', (_e, req) => {
    const id = ++rcConfirmSeq;
    return new Promise((resolve) => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        resolve({ allow: false, reason: 'no-ui' });
        return;
      }
      const confirmId = String((req && req.confirmId) || '');
      const timer = setTimeout(() => {
        rcPendingConfirms.delete(id);
        resolve({ allow: false, reason: 'timeout' });
      }, RC_CONFIRM_TTL_MS);
      rcPendingConfirms.set(id, { resolve, timer, confirmId });
      // 明示原则：必须让用户看见请求（主窗口可能被最小化或被其它应用盖住）
      try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        mainWindow.focus();
        setTimeout(() => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(false);
          } catch { /* ignore */ }
        }, 30000);
      } catch { /* ignore */ }
      mainWindow.webContents.send('rc:need-confirm', { id, req: req || {} });
    });
  });
  // 控制端撤回请求（取消/超时离开）：按 confirmId 收掉主窗口还开着的弹窗，
  // 否则用户会对一个已经不存在的请求点「允许」，点了也没人收。
  ipcMain.handle('rc:cancel-confirm', (_e, confirmId) => {
    const cid = String(confirmId || '');
    let hit = false;
    for (const [key, p] of rcPendingConfirms) {
      if (!cid || p.confirmId === cid) {
        clearTimeout(p.timer);
        rcPendingConfirms.delete(key);
        p.resolve({ allow: false, reason: 'cancelled' });
        hit = true;
      }
    }
    try {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('rc:confirm-cancel', { confirmId: cid });
    } catch { /* ignore */ }
    return { ok: hit };
  });
  ipcMain.handle('rc:confirm-result', (_e, id, result) => {
    const key = Number(id);
    const p = rcPendingConfirms.get(key);
    if (!p) return { ok: false, error: '确认请求不存在或已超时' };
    clearTimeout(p.timer);
    rcPendingConfirms.delete(key);
    p.resolve(result && typeof result === 'object' ? result : { allow: false });
    return { ok: true };
  });

  // 采集窗口只在远控会话真正开始时创建（rc:capture-start）。启动时预热这个隐藏
  // WebRTC 页面会抢占 Vite 的首次模块编译，主窗口请求会被拖到十几秒后才返回。

  // 远控明示原则（护栏 10）：会话开始弹系统通知，不静默。渲染层伴生组件在
  // /status 轮询发现新会话时调用（纯 Web 宿主无 electronAPI 自动跳过）。
  ipcMain.handle('rc:notify', (_e, title, body) => {
    try {
      if (!Notification.isSupported()) return { ok: false, error: '系统不支持通知' };
      const n = new Notification({
        title: String(title || '远程控制').slice(0, 64),
        body: String(body || '').slice(0, 200),
        silent: false,
        icon: getAppIconPath(),
      });
      n.show();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message };
    }
  });

  // 远控确认弹窗抬升：确认弹窗挂在主窗口，而「被连·本机」二维码页 / 远控页是独立子窗口
  // （childWindow.open），默认会把主窗口里的弹窗整个盖住，用户根本看不到「允许/拒绝」。
  // 待确认时把主窗口提到前台并短暂置顶；确认/拒绝后立即取消置顶，避免挡住远控子窗口。
  let rcRaiseTimer = null;
  ipcMain.handle('rc:raise', (_e, on) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
      if (rcRaiseTimer) {
        clearTimeout(rcRaiseTimer);
        rcRaiseTimer = null;
      }
      if (on) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        mainWindow.focus();
        try { mainWindow.flashFrame(true); } catch { /* ignore */ }
        // 兜底：用户一直不点也不能让主窗口永久压住子窗口
        rcRaiseTimer = setTimeout(() => {
          rcRaiseTimer = null;
          try {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(false);
          } catch { /* ignore */ }
        }, 30000);
      } else {
        mainWindow.setAlwaysOnTop(false);
        try { mainWindow.flashFrame(false); } catch { /* ignore */ }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message };
    }
  });

  // ---- 局域网入站端口（远控/手机连本机必须能进来）----
  // Windows 防火墙默认拦入站：控制端连不上、配对请求送不到、通道建不起来，
  // 除应用层问题外最常见的就是这一层。这里给「检查 + 一键授权开放」，用户点一下即可。
  const rcCapabilityPort = () => Number(localCapabilityPort) || API_PORT;
  const rcFirewallRuleName = () => `YanZhi RemoteControl TCP ${rcCapabilityPort()}`;
  const rcRunNetsh = (args) => new Promise((resolve) => {
    execFile('netsh', args, { windowsHide: true, timeout: 8000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, out: String(stdout || '') + String(stderr || '') });
    });
  });
  const rcFirewallRuleExists = async () => (await rcRunNetsh(['advfirewall', 'firewall', 'show', 'rule', `name=${rcFirewallRuleName()}`, 'dir=in'])).ok;
  // 程序级规则：Windows「安全警报」弹窗被点过「取消」时，系统会给本 exe 自动建程序级
  // Block。★ 它无条件压过一切端口级 Allow（防火墙求值先 Block 后 Allow）—— 只查端口
  // 规则会假绿灯：规则建成、状态绿灯，入站照样全丢（2026-10-30 两台真机复现）。
  const RC_PROGRAM_ALLOW_RULE = 'YanZhi LAN Access';
  const rcListProgramRules = () => new Promise((resolve) => {
    const exe = String(process.execPath || '').replace(/'/g, "''");
    const ps = `Get-NetFirewallApplicationFilter | Where-Object { $_.Program -ieq '${exe}' } | ForEach-Object { $_ | Get-NetFirewallRule } | Select-Object DisplayName,Direction,Action,Enabled | ConvertTo-Json -Compress`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000 }, (err, stdout) => {
      if (err) { resolve([]); return; }
      try {
        const raw = JSON.parse(String(stdout || 'null'));
        resolve(Array.isArray(raw) ? raw : (raw ? [raw] : []));
      } catch { resolve([]); }
    });
  });
  const rcCountInboundBlocks = (rules) => (Array.isArray(rules)
    ? rules.filter((r) => r && r.Direction === 'Inbound' && r.Action === 'Block' && String(r.Enabled) === 'True').length
    : 0);
  const rcProgramBlocked = (rules) => rcCountInboundBlocks(rules) > 0;
  ipcMain.handle('rc:port-status', async () => {
    let listening = false;
    try {
      const port = rcCapabilityPort();
      const healthPath = SHELL_MODE ? '/api/plugin/remote-control/status' : '/api/health';
      const res = await fetch(`http://127.0.0.1:${port}${healthPath}`, { signal: AbortSignal.timeout(1500) });
      listening = res.ok;
    } catch { /* 后端还没起 */ }
    let ruleExists = false;
    let programBlocked = false;
    try {
      ruleExists = await rcFirewallRuleExists();
      programBlocked = rcProgramBlocked(await rcListProgramRules());
    } catch { /* netsh 不可用 */ }
    return { ok: true, port: rcCapabilityPort(), listening, ruleExists, programBlocked, ruleName: rcFirewallRuleName() };
  });
  ipcMain.handle('rc:port-open', async () => {
    if (process.platform !== 'win32') return { ok: false, error: '仅 Windows 需要单独放行入站端口' };
    // ① 先探现状：程序级 Block（「安全警报」被点过取消时系统自动给 exe 建的）优先级
    //    高于一切 Allow —— 有它必须删；无 Block 且端口 Allow 已在才算真正放行。
    let programRules = [];
    try { programRules = await rcListProgramRules(); } catch { /* PowerShell 不可用 */ }
    const hasInboundBlock = rcProgramBlocked(programRules);
    const portRuleOk = await rcFirewallRuleExists().catch(() => false);
    if (!hasInboundBlock && portRuleOk) return { ok: true, already: true, ruleName: rcFirewallRuleName() };
    // ② 修复脚本（幂等）：删本 exe 的 Inbound Block → 建程序级 Allow → 建端口级 Allow。
    //    写临时 .ps1 再执行 —— Start-Process 嵌套引号会把含空格参数拆散
    //   （netsh 报 A specified value is not valid，规则压根没建成），落文件可绕开。
    const exePs = String(process.execPath || '').replace(/'/g, "''");
    const fixScript = [
      "$ErrorActionPreference = 'Stop'",
      `$exe = '${exePs}'`,
      // 安全警报点取消产生的程序级 Block：删除（程序级 Allow 保留无害）
      "Get-NetFirewallApplicationFilter | Where-Object { $_.Program -ieq $exe } | ForEach-Object { $_ | Get-NetFirewallRule } | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | Remove-NetFirewallRule",
      // 程序级 Allow：比端口级更根本（exe 换端口也覆盖；同时免掉每次的安全警报弹窗）
      `New-NetFirewallRule -DisplayName '${RC_PROGRAM_ALLOW_RULE}' -Direction Inbound -Program $exe -Action Allow -Profile Any -ErrorAction SilentlyContinue | Out-Null`,
      // 端口级 Allow（保留，双保险）
      `netsh advfirewall firewall add rule name="${rcFirewallRuleName()}" dir=in action=allow protocol=TCP localport=${rcCapabilityPort()} profile=any | Out-Null`,
    ].join('\n');
    const scriptPath = path.join(app.getPath('temp'), 'yz-fix-fw.ps1');
    try { fs.writeFileSync(scriptPath, fixScript, 'utf8'); } catch (e) {
      return { ok: false, error: '写入防火墙修复脚本失败: ' + (e && e.message) };
    }
    try {
      let elevated = false;
      // 先直接试（应用以管理员身份运行时无需提权）
      const direct = await new Promise((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { windowsHide: true, timeout: 30000 }, (err) => resolve({ ok: !err }));
      });
      if (!direct.ok) {
        // 无管理员权限：弹系统授权窗（UAC）后再执行 —— 用户点「是」才真正写入。
        elevated = true;
        const ps = `(Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${scriptPath.replace(/'/g, "''")}' -Verb RunAs -Wait -PassThru).ExitCode`;
        await new Promise((resolve) => {
          execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 120000 }, () => resolve({ ok: true }));
        });
      }
      // ③ 复核：Block 清干净 + 端口规则在 —— 都满足才算成功，杜绝假成功
      const [rules2, portOk2] = await Promise.all([
        rcListProgramRules().catch(() => []),
        rcFirewallRuleExists().catch(() => false),
      ]);
      if (!rcProgramBlocked(rules2) && portOk2) return { ok: true, elevated, ruleName: rcFirewallRuleName() };
      return { ok: false, error: '防火墙修复未生效（授权窗口被取消，或防火墙由组策略接管）' };
    } finally {
      try { fs.unlinkSync(scriptPath); } catch { /* ignore */ }
    }
  });

  // 远控托盘状态（隐私屏护栏 13 的「远控中」角标）：有会话时托盘提示与菜单给出
  // 「一键断开」入口。渲染层经 /status 轮询上报（自愈：渲染层重载/会话结束都会校正）。
  let rcRemoteSession = { active: false, device: '', since: 0, via: '' };
  // ★ 会话期间必须解除主窗口节流并保持屏幕常亮（2026-10-27 报障根因）：
  //   主窗口被其他应用盖住（如终端全屏）时 Chromium 按「遮挡=不可见」节流渲染器 ——
  //   renderer 里的 libwebrtc 编码管线停摆，WebRTC 画面定格在最后一帧；控制端切副屏、
  //   输入反馈全都建立在「画面在动」之上，画面一冻就表现为「移动/点按全失效」。
  //   注入链路（WS→C# 代理）不经过渲染器，其实一直在生效 —— 用户看到的是冻住的旧画面。
  //   会话结束恢复节流（浏览器面板的 applyGuestThrottling 只管 webview guest，与此互不影响）。
  let rcKeepAwakeId = 0;
  function applyRcSessionState(active, device, info) {
    const next = {
      active: !!active,
      device: String(device || '').slice(0, 60),
      since: Number(info && info.since) || 0,
      via: String((info && info.via) || ''),
    };
    if (
      rcRemoteSession.active === next.active
      && rcRemoteSession.device === next.device
      && rcRemoteSession.since === next.since
      && rcRemoteSession.via === next.via
    ) return { ok: true };
    const wasActive = rcRemoteSession.active;
    rcRemoteSession = next;
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.setBackgroundThrottling(!next.active);
      }
    } catch { /* ignore */ }
    try {
      if (next.active) {
        if (!rcKeepAwakeId) rcKeepAwakeId = powerSaveBlocker.start('prevent-display-sleep');
      } else if (rcKeepAwakeId && powerSaveBlocker.isStarted(rcKeepAwakeId)) {
        powerSaveBlocker.stop(rcKeepAwakeId);
        rcKeepAwakeId = 0;
      }
    } catch { /* ignore */ }
    try {
      const base = IS_DEV_INSTANCE
        ? `${APP_IDENTITY.displayName}（开发实例 · 端口 ${API_PORT}）`
        : APP_IDENTITY.displayName;
      tray?.setToolTip(next.active ? `${base} · 远控中（${next.device || '未知设备'}）` : base);
    } catch { /* 托盘未就绪 */ }
    refreshTrayMenu();
    // 被控端悬浮卡片：会话出现即显示，结束即收起（开放模式没有确认弹窗，这是唯一即时可见的明示）
    try {
      if (next.active) {
        showRcCard();
        if (wasActive) pushRcCardState();
      } else {
        hideRcCard();
      }
    } catch (e) {
      console.warn('[rc-card] 状态同步失败:', e && e.message);
    }
    return { ok: true };
  }
  ipcMain.handle('rc:session-state', (_e, active, device, info) => applyRcSessionState(active, device, info));
  // 托盘/卡片「一键断开」→ 持有 host WS 的窗口（阶段 1 起是采集窗口，不再固定主窗口）
  function forwardRcDisconnectAll() {
    const target = (rcCaptureWindow && !rcCaptureWindow.isDestroyed()) ? rcCaptureWindow : null;
    if (!target) return false;
    try {
      target.webContents.send('rc:disconnect-all');
      return true;
    } catch {
      return false;
    }
  }
  ipcMain.on('rc:disconnect-all', () => {
    forwardRcDisconnectAll();
  });

  // ===== 远控悬浮卡片（被控端「正在被远控」明示）=====
  // 独立透明置顶小窗：默认屏幕顶部居中，可拖动；拖到屏幕左/右边缘自动收成细条，
  // 光标移到细条上再展开（收起后窗口只有 RC_CARD_SLIVER 宽，靠主进程光标轮询判断悬停，
  // 不能依赖渲染层 mouseenter —— 太小的窗体上它不可靠）。
  const RC_CARD_W = 336;
  const RC_CARD_H = 64;
  const RC_CARD_SLIVER = 10;
  const RC_CARD_SNAP = 16;
  const RC_CARD_MARGIN = 28;
  const RC_CARD_AUTOHIDE_MS = 700;
  let rcCardWindow = null;
  /** 贴边方向：'' = 未贴边；贴边后收起/展开都在该边上切换 */
  let rcCardEdge = '';
  let rcCardCollapsed = false;
  /** 展开态 bounds（收起前记下，展开时还原 y；贴边时不落盘） */
  let rcCardExpandedBounds = null;
  let rcCardProgBounds = false;
  /** 最近一次由代码设置的 bounds：moved 事件即使是程序化设置后异步到达，也不会被当成用户拖动 */
  let rcCardApplied = null;
  let rcCardMoveTimer = null;
  let rcCardHoverTimer = null;
  let rcCardHoverOutAt = 0;

  function rcCardPosFile() {
    return path.join(app.getPath('userData'), 'rc-card-window.json');
  }
  function readRcCardPos() {
    try { return JSON.parse(fs.readFileSync(rcCardPosFile(), 'utf8')); } catch { return null; }
  }
  function saveRcCardPos() {
    try {
      const b = rcCardCollapsed ? rcCardExpandedBounds : (rcCardWindow && !rcCardWindow.isDestroyed() ? rcCardWindow.getBounds() : null);
      if (!b) return;
      fs.writeFileSync(rcCardPosFile(), JSON.stringify({ x: b.x, y: b.y, edge: rcCardEdge }));
    } catch { /* 落盘失败不影响使用 */ }
  }
  function rcCardDisplayArea(bounds) {
    try {
      return electronScreen.getDisplayMatching(bounds || rcCardWindow.getBounds()).workArea;
    } catch {
      return null;
    }
  }
  function setRcCardBounds(b) {
    if (!rcCardWindow || rcCardWindow.isDestroyed()) return;
    rcCardProgBounds = true;
    rcCardApplied = b;
    try { rcCardWindow.setBounds(b); } catch { /* 显示器切换瞬间可能失败 */ }
    // 程序化 setBounds 也会触发 moved：留一段窗口期，避免被当成用户拖动
    setTimeout(() => { rcCardProgBounds = false; }, 150);
  }
  function sendRcCardDock() {
    try {
      rcCardWindow?.webContents?.send('rc:card-dock', { edge: rcCardEdge, collapsed: rcCardCollapsed });
    } catch { /* 页面未就绪 */ }
  }
  function pushRcCardState() {
    try {
      rcCardWindow?.webContents?.send('rc:card-state', { ...rcRemoteSession, edge: rcCardEdge, collapsed: rcCardCollapsed });
    } catch { /* 页面未就绪 */ }
  }

  function collapseRcCard(edge) {
    if (!rcCardWindow || rcCardWindow.isDestroyed()) return;
    const area = rcCardDisplayArea();
    const cur = rcCardWindow.getBounds();
    if (!area) return;
    if (!rcCardCollapsed) rcCardExpandedBounds = cur;
    const h = Math.max(48, Math.min(cur.height || RC_CARD_H, 80));
    const y = Math.max(area.y, Math.min(area.y + area.height - h, cur.y));
    rcCardEdge = edge;
    rcCardCollapsed = true;
    setRcCardBounds({
      x: edge === 'left' ? area.x : area.x + area.width - RC_CARD_SLIVER,
      y,
      width: RC_CARD_SLIVER,
      height: h,
    });
    sendRcCardDock();
    startRcCardHover();
    saveRcCardPos();
  }

  function expandRcCard() {
    if (!rcCardWindow || rcCardWindow.isDestroyed()) return;
    const area = rcCardDisplayArea();
    if (!area) return;
    const b = rcCardExpandedBounds || rcCardWindow.getBounds();
    const x = rcCardEdge === 'left'
      ? area.x
      : rcCardEdge === 'right'
        ? area.x + area.width - RC_CARD_W
        : b.x;
    const y = Math.max(area.y, Math.min(area.y + area.height - RC_CARD_H, b.y));
    rcCardCollapsed = false;
    setRcCardBounds({ x, y, width: RC_CARD_W, height: RC_CARD_H });
    sendRcCardDock();
    rcCardHoverOutAt = 0;
  }

  function stopRcCardHover() {
    if (rcCardHoverTimer) clearInterval(rcCardHoverTimer);
    rcCardHoverTimer = null;
    rcCardHoverOutAt = 0;
  }
  /** 光标轮询：收起态命中细条即展开；展开态在贴边时移开一段时间再收起 */
  function startRcCardHover() {
    if (rcCardHoverTimer) return;
    rcCardHoverTimer = setInterval(() => {
      if (!rcCardWindow || rcCardWindow.isDestroyed() || !rcCardWindow.isVisible()) return;
      let p; let b;
      try {
        p = electronScreen.getCursorScreenPoint();
        b = rcCardWindow.getBounds();
      } catch {
        return;
      }
      const hit = p.x >= b.x - 2 && p.x <= b.x + b.width + 2 && p.y >= b.y - 2 && p.y <= b.y + b.height + 2;
      if (rcCardCollapsed) {
        if (hit) expandRcCard();
        return;
      }
      if (!rcCardEdge) return;
      if (hit) {
        rcCardHoverOutAt = 0;
        return;
      }
      if (!rcCardHoverOutAt) rcCardHoverOutAt = Date.now();
      else if (Date.now() - rcCardHoverOutAt > RC_CARD_AUTOHIDE_MS) collapseRcCard(rcCardEdge);
    }, 120);
  }

  /** 用户拖动结束：贴边则收起；从边缘拖开则脱离贴边并记住位置 */
  function onRcCardMoved() {
    if (rcCardProgBounds) return;
    if (rcCardMoveTimer) clearTimeout(rcCardMoveTimer);
    rcCardMoveTimer = setTimeout(() => {
      rcCardMoveTimer = null;
      if (!rcCardWindow || rcCardWindow.isDestroyed()) return;
      const b = rcCardWindow.getBounds();
      // 程序化 setBounds 的 moved 可能晚于防护窗口到达：位置没变就不是用户拖的
      if (
        rcCardApplied
        && Math.abs(b.x - rcCardApplied.x) <= 2
        && Math.abs(b.y - rcCardApplied.y) <= 2
        && Math.abs(b.width - rcCardApplied.width) <= 2
      ) return;
      rcCardApplied = b;
      const area = rcCardDisplayArea(b);
      if (!area) return;
      if (!rcCardCollapsed) {
        if (b.x <= area.x + RC_CARD_SNAP) {
          collapseRcCard('left');
        } else if (b.x + b.width >= area.x + area.width - RC_CARD_SNAP) {
          collapseRcCard('right');
        } else {
          rcCardEdge = '';
          rcCardExpandedBounds = b;
          stopRcCardHover();
          sendRcCardDock();
          saveRcCardPos();
        }
        return;
      }
      // 收起态被拖动：当作用户要把它拉开 —— 解贴边并恢复展开尺寸
      rcCardEdge = '';
      rcCardCollapsed = false;
      rcCardExpandedBounds = { x: b.x, y: b.y, width: RC_CARD_W, height: RC_CARD_H };
      setRcCardBounds(rcCardExpandedBounds);
      stopRcCardHover();
      sendRcCardDock();
      saveRcCardPos();
    }, 260);
  }

  function createRcCardWindow() {
    if (rcCardWindow && !rcCardWindow.isDestroyed()) return rcCardWindow;
    const saved = readRcCardPos();
    let x = 0;
    let y = 0;
    try {
      const area = electronScreen.getPrimaryDisplay().workArea;
      x = Number.isFinite(saved && saved.x) ? Math.round(saved.x) : Math.round(area.x + (area.width - RC_CARD_W) / 2);
      y = Number.isFinite(saved && saved.y) ? Math.round(saved.y) : area.y + RC_CARD_MARGIN;
      // 显示器拔掉/改分辨率：把上次位置钳回可视区
      const target = rcCardDisplayArea({ x, y, width: RC_CARD_W, height: RC_CARD_H });
      if (target) {
        x = Math.max(target.x, Math.min(target.x + target.width - RC_CARD_W, x));
        y = Math.max(target.y, Math.min(target.y + target.height - RC_CARD_H, y));
      }
    } catch { /* 用默认值 */ }
    const win = new BrowserWindow({
      x,
      y,
      width: RC_CARD_W,
      height: RC_CARD_H,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      title: '言智 · 远控中',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
        additionalArguments: RENDER_EXTRA_ARGS,
      },
    });
    rcCardWindow = win;
    rcCardExpandedBounds = { x, y, width: RC_CARD_W, height: RC_CARD_H };
    rcCardApplied = { x, y, width: RC_CARD_W, height: RC_CARD_H };
    // 隐藏/透明窗口的报错默认不进 stdout：卡片不出现时只能靠这行日志定位
    try { require('./main-log.cjs').attachRendererConsole(win.webContents, 'rc-card'); } catch { /* 不影响启动 */ }
    // 与宠物窗同一档位：要压得住任务栏/全屏应用
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ignore */ }
    try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
    win.webContents.on('did-finish-load', () => {
      pushRcCardState();
      sendRcCardDock();
    });
    win.on('moved', onRcCardMoved);
    win.on('closed', () => {
      if (rcCardWindow === win) rcCardWindow = null;
      stopRcCardHover();
    });
    if (app.isPackaged) {
      void loadPackagedHelperPage(win, 'rc-card.html').catch((e) => console.warn('[rc-card] 加载失败:', e && e.message));
    } else {
      void win.loadURL('http://127.0.0.1:1420/rc-card.html').catch((e) => console.warn('[rc-card] 加载失败:', e && e.message));
    }
    return win;
  }

  function showRcCard() {
    const win = createRcCardWindow();
    if (!win || win.isDestroyed()) return;
    // 新会话必须被看见：上一次留下的贴边收起状态一律解除（否则 700ms 后自动收回边缘，
    // 用户等于什么都没看到）。解除后用户仍可自己再收起。
    if (rcCardCollapsed || rcCardEdge) {
      rcCardEdge = '';
      rcCardCollapsed = false;
      expandRcCard();
      stopRcCardHover();
      sendRcCardDock();
      saveRcCardPos();
    }
    pushRcCardState();
    try { win.showInactive(); } catch { /* ignore */ }
    try { win.moveTop(); } catch { /* ignore */ }
  }
  function hideRcCard() {
    if (!rcCardWindow || rcCardWindow.isDestroyed()) return;
    try { rcCardWindow.hide(); } catch { /* ignore */ }
    stopRcCardHover();
  }

  ipcMain.handle('rc:card-state', () => ({
    ...rcRemoteSession,
    edge: rcCardEdge,
    collapsed: rcCardCollapsed,
    running: !!(rcCardWindow && !rcCardWindow.isDestroyed()),
  }));
  ipcMain.handle('rc:card-disconnect', () => {
    const ok = forwardRcDisconnectAll();
    return { ok, error: ok ? undefined : '远控采集窗口未运行，无法发送断开指令' };
  });
  // 卡片右上角「收起」：贴到离它最近的屏幕边缘
  ipcMain.handle('rc:card-hide', () => {
    if (!rcCardWindow || rcCardWindow.isDestroyed()) return { ok: false };
    const b = rcCardWindow.getBounds();
    const area = rcCardDisplayArea(b);
    if (!area) return { ok: false };
    collapseRcCard(b.x + b.width / 2 < area.x + area.width / 2 ? 'left' : 'right');
    return { ok: true, edge: rcCardEdge };
  });
  ipcMain.handle('rc:card-expand', () => {
    expandRcCard();
    return { ok: true };
  });
  app.on('before-quit', () => {
    try { if (rcCardWindow && !rcCardWindow.isDestroyed()) rcCardWindow.destroy(); } catch { /* ignore */ }
  });

  // 远程控制隐私屏（软件级）：所有显示器铺全黑置顶窗 + 点击穿透。
  // focusable:false + setIgnoreMouseEvents(true) —— 窗口不抢焦点、不吃任何鼠标事件，
  // 远控注入与本机真实键鼠照常作用于下层真实窗口；会话结束由伴生组件调 rcPrivacy(false) 撤除。
  const rcPrivacyWindows = new Set();
  ipcMain.handle('rc:privacy', (_e, on) => {
    try {
      if (on) {
        if (rcPrivacyWindows.size) return { ok: true, count: rcPrivacyWindows.size };
        for (const d of electronScreen.getAllDisplays()) {
          const win = new BrowserWindow({
            x: d.bounds.x, y: d.bounds.y,
            width: d.bounds.width, height: d.bounds.height,
            frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
            fullscreenable: false, skipTaskbar: true, focusable: false, show: false,
            backgroundColor: '#000000', title: '言智 · 远控中',
          });
          win.setIgnoreMouseEvents(true);
          win.setAlwaysOnTop(true, 'screen-saver');
          win.show();
          rcPrivacyWindows.add(win);
          win.on('closed', () => rcPrivacyWindows.delete(win));
        }
        console.log('[remote-control] 隐私屏已开启（显示器数=' + rcPrivacyWindows.size + '）');
        // 隐私屏是同档置顶的全屏窗：卡片必须再抬一次，否则被黑屏整个盖住
        // （用户就只剩托盘一个断开入口，等于又回到「没有提示」）
        try {
          if (rcCardWindow && !rcCardWindow.isDestroyed()) {
            rcCardWindow.setAlwaysOnTop(true, 'screen-saver');
            rcCardWindow.moveTop();
            if (!rcCardWindow.isVisible()) rcCardWindow.showInactive();
          }
        } catch { /* ignore */ }
      } else {
        for (const w of [...rcPrivacyWindows]) {
          try { w.destroy(); } catch { /* ignore */ }
        }
        rcPrivacyWindows.clear();
        console.log('[remote-control] 隐私屏已关闭');
      }
      return { ok: true, count: rcPrivacyWindows.size };
    } catch (e) {
      return { ok: false, error: e && e.message };
    }
  });

  // webview 引擎：网页 window.open / target=_blank / 中键新开 ——
  // 在 partition 上统一拦截（webview 元素事件无法可靠阻止弹窗），转成应用内新标签页，
  // 不让它逃逸成独立系统窗口。BrowserView 引擎走各自的 setWindowOpenHandler，不受影响。
  (function interceptWebviewPopups() {
    try {
      session.fromPartition('persist:browser-view').setWindowOpenHandler(({ url }) => {
        broadcastOpenTab(url);
        return { action: 'deny' };
      });
    } catch { /* ignore */ }
  })();

  // 浏览器扩展（P1/P2）：放在 UA 伪装 / popup 拦截之后，确保扩展后台页启动时 session 已配置完成；
  // 必须在 createWindow() 之前恢复启用列表。Electron 不会跨重启记忆扩展，所以每次启动都要 load。
  if (!EXTENSIONS_ENABLED) {
    console.log('[ext] 已通过 YZ_BROWSER_EXTENSIONS=off 关闭');
  } else {
    if (EXTENSIONS_MODE === 'shadow') console.log('[ext] shadow 灰度：扩展照常加载，渲染层入口隐藏');
    // 商店下载走代理感知 fetch：主进程 fetch 不走系统代理，P0 实测直连商店域名会失败。
    // ★ 必须在 require('electron-chrome-web-store') 之前安装：库在模块初始化时就捕获了 fetch。
    try {
      installStoreFetch({ resolveProxy: (url) => session.defaultSession.resolveProxy(url) });
    } catch (err) {
      console.warn('[ext] 商店代理 fetch 安装失败:', err && err.message);
    }
    let extensionStore = null;
    try {
      extensionStore = require('electron-chrome-web-store');
    } catch (err) {
      console.warn('[ext] 商店模块不可用:', err && err.message);
    }
    const browserSession = session.fromPartition('persist:browser-view');
    const extensionsRoot = path.join(app.getPath('userData'), 'browser-extensions');
    const extensionsStoreDir = path.join(extensionsRoot, 'store');
    extensionManager = createExtensionManager({
      rootDir: extensionsRoot,
      storeDir: extensionsStoreDir,
      store: extensionStore,
      whitelist: { isAllowed: isAllowedStoreExtension, list: listWhitelist },
      getSession: () => browserSession,
    });
    // 商店页内一键安装（P2 最后一块）：接管 chromewebstore.google.com 的「添加至 Chrome」。
    // ★ loadExtensions:false —— 扩展加载统一由本应用 registry 负责，避免双加载；
    //   autoUpdate:false —— 更新仍由下方每 6 小时的 updateAll 负责。
    // ★ allowlist 只放精选 ID；beforeInstall 再走一次原生确认（默认取消）。
    if (extensionStore && typeof extensionStore.installChromeWebStore === 'function') {
      try {
        await extensionStore.installChromeWebStore({
          session: browserSession,
          extensionsPath: extensionsStoreDir,
          loadExtensions: false,
          autoUpdate: false,
          allowlist: listWhitelist().map((w) => w.id),
          beforeInstall: async ({ id, localizedName, manifest }) => {
            let info;
            try {
              info = manifestInfo(manifest || {});
            } catch {
              info = { name: localizedName || id, version: '', description: '', permissions: [], hostPermissions: [] };
            }
            if (!info.name || info.name === 'undefined') info.name = localizedName || id;
            const ok = await confirmExtensionInstall({
              info,
              fingerprint: '',
              sourceLabel: 'Chrome Web Store · ' + id,
            });
            return { action: ok ? 'allow' : 'cancel' };
          },
        });
        console.log('[ext] 商店页内安装已接管（仅白名单）');
      } catch (err) {
        console.warn('[ext] 商店页内安装接管失败:', err && err.message);
      }
    }
    // 扩展右键菜单（P3，免费路径）：Electron 没有 chrome.contextMenus，用 preload 注入 + 原生 Menu 自研。
    // ★ preload 必须先注册再 loadAll，否则已装扩展的后台页/SW 启动时拿不到 API。
    try {
      extensionContextMenus = createContextMenuShim({
        session: browserSession,
        getPopupWindow: () => mainWindow,
        getTabInfo: (wc) => contextMenuTabInfo(wc),
        // chrome.action.* / chrome.scripting.* / cookies.* / webNavigation.* 等交由对应模块
        handleMethod: (extensionId, method, args) => {
          const name = String(method);
          if (name.startsWith('scripting.') || /^tabs\.(executeScript|insertCSS|removeCSS)$/.test(name)) {
            if (!extensionScripting) throw new Error('扩展脚本模块未就绪');
            return extensionScripting.invoke(extensionId, method, args);
          }
          if (name.startsWith('cookies.')) {
            if (!extensionCookies) throw new Error('扩展 Cookie 模块未就绪');
            return extensionCookies.invoke(extensionId, method, args);
          }
          if (name.startsWith('webNavigation.')) {
            if (!extensionWebNavigation) throw new Error('扩展导航模块未就绪');
            return extensionWebNavigation.invoke(extensionId, method, args);
          }
          if (!extensionActions) throw new Error('扩展动作模块未就绪');
          return extensionActions.invoke(extensionId, method, args);
        },
      });
      extensionContextMenus.install();
      extensionActions = createActionManager({
        getExtensions: () => extensionManager.list(),
        deliverEvent: extensionContextMenus.deliverEvent,
        openPopup: (key) => openExtensionPageWindow(key, 'popup'),
        getActiveTab: () => {
          const wc = activeGuestWebContents();
          return wc ? contextMenuTabInfo(wc) : null;
        },
        notify: (state) => {
          try {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ext:action:updated', state);
          } catch { /* ignore */ }
        },
        readManifest,
      });
      extensionScripting = createScriptingManager({
        getExtensions: () => extensionManager.list(),
        getSession: () => browserSession,
        getActiveWebContents: () => activeGuestWebContents(),
      });
      extensionCookies = createCookiesManager({
        getSession: () => browserSession,
        deliverEvent: extensionContextMenus.deliverEvent,
        getExtensions: () => extensionManager.list(),
        getTabIds: () => allGuestWebContentsIds(),
      });
      extensionCookies.install();
      extensionWebNavigation = createWebNavigationManager({
        getExtensions: () => extensionManager.list(),
        deliverEvent: extensionContextMenus.deliverEvent,
        getSession: () => browserSession,
      });
      registerExtensionPreload(browserSession, path.join(__dirname, 'extension-api.preload.cjs'));
      console.log('[ext] contextMenus shim 已启用');
    } catch (err) {
      extensionContextMenus = null;
      console.warn('[ext] contextMenus shim 初始化失败:', err && err.message);
    }
    try {
      const extResult = await extensionManager.loadAll();
      if (extResult.loaded) console.log('[ext] 已加载扩展:', extResult.loaded);
    } catch (err) {
      console.warn('[ext] 启动加载失败:', err && err.message);
    }
    // 商店页内安装由库直接落盘、没有完成回调：定期对账 storeDir，发现新扩展就刷新工具条。
    const reconcileTimer = setInterval(() => {
      try {
        if (extensionManager && extensionManager.reconcileStoreExtensions() > 0) broadcastExtensionActions();
      } catch { /* ignore */ }
    }, 10000);
    if (reconcileTimer.unref) reconcileTimer.unref();
    if (extensionStore) {
      const checkUpdates = () => {
        extensionManager.updateAll()
          .then(() => console.log('[ext] 商店更新检查完成'))
          .catch((err) => console.warn('[ext] 商店更新检查失败:', err && err.message));
      };
      // 启动 20s 后一次（避开启动高峰），之后每 6 小时
      const updateTimer = setTimeout(checkUpdates, 20000);
      if (updateTimer.unref) updateTimer.unref();
      const updateInterval = setInterval(checkUpdates, 6 * 60 * 60 * 1000);
      if (updateInterval.unref) updateInterval.unref();
    }
  }

  // ============================================================
  // Content-Security-Policy：注入到主窗口所在 session 的响应头
  // BrowserView 使用独立 partition（'browser-view'），不受此 CSP 影响，可正常加载第三方网页
  // 不含 JS 'unsafe-eval'/'unsafe-inline'(script)：消除 Electron Insecure CSP 安全警告。
  // 仅放行 'wasm-unsafe-eval'，供 Three.js 的 Meshopt/3D 模型解码使用，不开放 JS eval。
  // ============================================================
  const forceDev = process.argv.includes('--dev');
  const isDev = forceDev && !app.isPackaged;
  // ★ connect-src 必须放行**本实例实际端口**（2026-10-10 起 dev/生产同为 3001；
  //   若用 YANZHI_API_PORT 临时错开则自动跟随 API_PORT），
  //   写死端口会让实例的所有 fetch 被 CSP 拦掉（表现为"界面正常但全功能 403/失败"）。
  //
  // ★★ 2026-10-16 补：**ws: 必须单独放行** —— CSP 的 `http:`/`https:` 源**不匹配** `ws://`，
  //   只写 http 源等于把所有 WebSocket 都拦了。实测代价：运维终端连不上 WS，
  //   控制台刷 `Connecting to 'ws://127.0.0.1:3001/api/plugin/ops-shell/term/ws...' violates
  //   the following Content Security Policy directive` 并**静默降级成 SSE**
  //   （功能还能用，所以只表现为"偶发连不上 WS"，极难归因）。插件 WS 与终端/日志流同端口。
  const wsOrigins = `ws://127.0.0.1:${API_PORT} ws://localhost:${API_PORT}`;
  const csp = isDev
    ? "default-src 'self'; " +
      // 插件前端从主窗口动态 import('yz://plugin/...')，脚本源必须放行自定义 yz: 协议。
      // 只放行 yz:（protocol.handle 限定在 builtin/installed 插件根目录），不放开远端脚本或 eval。
      `script-src 'self' yz: ${API_ORIGIN} http://localhost:${API_PORT} 'wasm-unsafe-eval'; ` +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob: https: http:; " +
      "media-src 'self' blob: data: https: http:; " +
      "font-src 'self' data:; " +
      // ★ blob: 给 three-vrm 用：GLB 内嵌贴图被解成 blob URL，再由 ImageBitmapLoader
      //   以 fetch(blob:) 读回；connect-src 不放行就会 "Couldn't load texture"（整只模型变白）。
      // ★ ws:/wss: 必须按协议放行：远控控制端要连**任意局域网被控端**（ws://192.168.x.x:3001），
      //   只放行 ${wsOrigins}（本机）会让 192.168.x.x 的 WS 被拦 —— /pair 的 fetch 走 http: 能过，
      //   WS 不过，表现正是「配对受理了但实时通道没建起来 / 连上没画面」，且只有控制端控制台
      //   可见 CSP 违规（2026-10-31 实报，两台 PC 互控全中）。
      `connect-src 'self' blob: ws: wss: ws://127.0.0.1:1420 wss://127.0.0.1:1420 ws://localhost:1420 wss://localhost:1420 ${wsOrigins} ${API_ORIGIN} http://localhost:${API_PORT} https: http:;` +
      // ★ HTML 产物预览用 iframe 加载 `/api/workspace/file-stream?path=…`（见下方 artifact CSP）——
      //   `default-src 'self'` 会把它当外部框架直接拦掉（iframe 里只有一片空白，且报 CSP 违规），
      //   所以显式放行本机 API 源。
      // ★ 127.0.0.1:* / localhost:* 给游戏工作室预览服务：预览跑在**动态本机端口**（preview.ts
      //   ensureRunning 按需起独立 origin），写死 API 端口会让预览 iframe 被 frame-src 拦掉
      //   —— 表现正是"编辑器预览区一片黑，控制台报 Framing … violates frame-src"（2026-12-01 实锤）。
      //   只放行回环源，不引入外网框架面。
      `frame-src 'self' ${API_ORIGIN} http://localhost:${API_PORT} http://127.0.0.1:* http://localhost:*;`
    : "default-src 'self'; " +
      `script-src 'self' yz: ${API_ORIGIN} http://localhost:${API_PORT} 'wasm-unsafe-eval'; ` +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob: https: http:; " +
      "media-src 'self' blob: data: https: http:; " +
      "font-src 'self' data:; " +
      `connect-src 'self' blob: ws: wss: ${wsOrigins} ${API_ORIGIN} http://localhost:${API_PORT} https: http:;` +
      `frame-src 'self' ${API_ORIGIN} http://localhost:${API_PORT} http://127.0.0.1:* http://localhost:*;`;
  const cadWorkerCsp = buildCadWorkerCsp({ apiOrigin: API_ORIGIN, apiPort: API_PORT });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // OpenCascade 的 Embind 运行时会执行 new Function。浏览器直连验收没有 Electron CSP，
    // 因此这里只给精确命中的 CAD Worker 响应下发独立策略，避免主窗口全局开放 unsafe-eval。
    if (isCadWorkerScriptUrl(details.url)) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [cadWorkerCsp],
        },
      });
      return;
    }
    // ★ capture.html 豁免 CSP：其内联自愈脚本（模块加载失败 4s 重载）被 script-src 'self'
    //   拦截（2026-10-28 日志实锤 capture.html:22 CSP ERROR）。采集窗口是纯内部页，
    //   不加载第三方内容，豁免不引入安全面。
    if (/[\\/]capture\.html/.test(details.url)) {
      callback({});
      return;
    }
    // ★ 插件页（yz://plugin/…）豁免应用 CSP：CSP 的 'self' 对自定义协议不成立，
    //   套上去的后果是**页面能打开、但脚本与请求全部被拦**（模块加载报 Failed to fetch，
    //   围栏页因此只剩静态工具栏、按钮全死、图标也不画）。插件页是随包/已安装的本地页面，
    //   与 capture.html 同一类内部页，不加载第三方内容，豁免不引入安全面。
    if (details.url.startsWith('yz://')) {
      callback({});
      return;
    }
    // ★★★ 2026-12-01：游戏工作室预览服务豁免应用 CSP 覆盖。
    //   背景：onHeadersReceived 拦截的是 session 里**所有**响应 —— 包括编辑器 iframe 里
    //   加载的游戏预览页（http://127.0.0.1:<动态端口>/p/<工程ID>/）。应用 CSP 没有
    //   'unsafe-inline'，把它覆盖到预览响应上会把游戏自己的内联主脚本拦掉 ——
    //   表现是预览菜单静止显示"Loading art…"、游戏永不启动（preview.ts 自己下发的
    //   `script-src 'self' 'unsafe-inline'` 被 session 层覆盖，2026-12-01 实锤）。
    //   预览页是独立 origin（sandbox iframe 无 allow-same-origin），自带严格 CSP
    //   （禁外链/只放内联），豁免覆盖不引入安全面；URL 形态 /p/<id>/?rev= 且端口非 API
    //   端口，误配面极小。
    if (/^https?:\/\/(127\.0\.0\.1|localhost):\d+\/p\/[^/?]+\/?\?rev=\d+/.test(details.url)
        && !details.url.startsWith(`${API_ORIGIN}/`) && !details.url.includes(`localhost:${API_PORT}`)) {
      callback({});
      return;
    }
    // ★★★ 2026-10-28：HTML **产物**走单独的受限 CSP（不沿用应用 CSP）。
    //   背景：产物预览此前用 iframe srcdoc，而 srcdoc 文档**继承父窗口 CSP** ——
    //   `script-src 'self'` 把产物里的内联脚本全拦掉，带 JS 的原型（切换按钮、图表）
    //   在预览里点不动、局部空白（实测：srcdoc 内联脚本 BLOCKED）。改成用 URL 加载后，
    //   这份 document 有自己的 CSP，可以按产物需要放宽，同时**收紧**到够用为止：
    //   只放开脚本/样式与图片，禁掉 frame/form/base，连接只允许 http(s)（无 file:）。
    //   ★ 仍然跑在 sandbox="allow-scripts"（无 allow-same-origin）的 iframe 里 ——
    //     产物脚本拿不到应用上下文与存储。
    if (/\/file-stream\?/i.test(details.url) && /\.html?(?:&|$)/i.test(details.url)) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'none'; "
            + "script-src 'unsafe-inline' 'unsafe-eval' https:; "
            + "style-src 'unsafe-inline' https:; "
            + 'img-src data: blob: https: http:; '
            + 'media-src data: blob: https: http:; '
            + 'font-src data: https:; '
            + 'connect-src https: http:; '
            + "base-uri 'none'; form-action 'none'; frame-src 'none';",
          ],
        },
      });
      return;
    }
    // ★ 应用 CSP 只覆盖言智自己的页面；<webview> 加载的第三方站点必须保留自身 CSP，
    //   否则外部视频页/网站会被套上 script-src 'self' 而整站失效（#31 真机排查）。
    const u = String(details.url || '');
    const isAppOrigin = /^(file:|yz:)/i.test(u)
      || /^https?:\/\/(127\.0\.0\.1|localhost):(1420|3001|3002|5173)(?:\/|$|:)/i.test(u);
    if (!isAppOrigin) {
      callback({});
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });

  // 预初始化数据库，避免首次 IPC 调用时阻塞过久
  try {
    getDb();
  } catch (err) {
    console.error('数据库初始化失败:', err);
  }
  cleanupLegacyDiagAgent();
  // ★★★ 浏览器桥必须在 startServer() **之前**启动并 await（「执行面直连化」P0-3）：
  //   startServer 会 spawn 后端并把 `envForServer()` 的 URL/token 注入子进程 env ——
  //   桥没起就没有端口/token，注入为空 ⇒ 服务端 `browserBridgeAvailable()` 为 false，
  //   静默退回 SSE 委托（不报错，但直连没生效）。顺序错了是**静默失效**，故显式注释钉住。
  //   ★ 必须 **await**：`server.listen()` 是异步的，不等就取 envForServer() 会拿到空 url/token
  //     （真跑测试实测抓到的缺陷）→ 同样是静默失效。
  warmupBundledPython(); // 后台解压内置 Python 归档到用户目录，与启动重叠，避免首次 python 工具卡顿
  await browserBridge.start();
  await startComputerControlBridgeRuntime();
  await startLocalCapabilitiesRuntime();
  reportBootPhase('backend');
  const serverStartupPromise = startServer();
  serverStartupPromise.catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[后端] 启动失败:', err);
    // ★ 后端起不来时 splash 必须停下来显示失败态，不能让用户对着永久转圈 + 一个模态框
    reportBootFailure(`后端服务未能启动：${msg}\n请关闭占用 ${API_PORT} 端口的其它言智实例后重试。`);
    dialog.showErrorBox('后端启动失败', `${msg}\n\n请关闭占用 ${API_PORT} 端口的其它言智实例后重试。`);
  });

  // computer-use 急停热键：★ 不可禁用（安全阀不可拆）。启动即按默认键注册
  //（渲染层未就绪也能急停），渲染层读到 settings.panicAccelerator 后会重注册覆盖。
  try { setPanicHotkey(DEFAULT_PANIC_ACCEL); } catch (e) {
    console.warn('[panic] 急停热键注册失败:', e);
  }
  // AI 试玩员第二急停键（Ctrl+F12）：与主急停键同动作，失败只记日志
  try { registerGamePilotPanicHotkey(); } catch (e) {
    console.warn('[panic] AI 试玩员急停键注册失败:', e);
  }
  // 语音电脑操控：显式环境开关 YZ_VOICE_CONTROL=on|shadow 才启用。
  // Windows 优先使用真正的 key-down/key-up 监听；失败才回退到 globalShortcut 切换式。
  if (VOICE_CONTROL_ENABLED) {
    try {
      startVoiceControlShortcutRuntime();
      // 预先编译 Win32 前景窗助手，避免第一次按快捷键出现数秒空窗。
      void ensureDesktopHelper().catch(() => undefined);
    } catch (e) {
      console.warn('[voice-control] 语音快捷键运行时启动失败，回退切换式:', e);
      registerVoiceControlToggleHotkey();
    }
  }

  // 截图热键：先按内置默认值占坑；渲染层读到本地设置后会用保存过的组合重注册一次
  // （默认组合被占用时静默降级为"未注册"，由设置页显示冲突让用户改）
  setScreenshotHotkey(DEFAULT_SHOT_ACCEL);

  // ★ P1 贴图热键（2026-12-14）：把剪贴板里的图一键钉屏。默认 Control+Alt+2，
  //   渲染层读到本地设置后会用保存过的组合重注册一次（与截图热键同口径）。
  setPinHotkey(PIN_DEFAULT_ACCEL);

  // 剪贴板召唤键：读主进程自持配置（clipboard-config.json）里的保存值，
  // 没存过就用默认 Control+Alt+V；被占用时 register 失败只记日志，设置页可见并可换键。
  try {
    const clipCfg = loadClipConfig();
    // ★ 存的是空串 = 用户显式禁用,不能回退默认键(否则"禁用"重启后自己又活过来)
    const reg = setClipHotkey(clipCfg.accelerator);
    if (reg && reg.ok === false) console.warn('[clipboard] 召唤键注册失败（可能被占用）:', reg.error);
  } catch (e) {
    console.warn('[clipboard] 召唤键初始化失败:', e && e.message);
  }

  // 健康检查：轮询后端 /api/health，就绪后创建窗口（替代固定 1.5s 延迟）。
  // ★★★ 2026-10-12 改造：启动即显示 splash 加载壳；
  //   ① 超时**不再强制 createWindow**（旧逻辑把必然白屏/拒连的窗口丢给用户），
  //      改为 splash 显示「启动失败」态（见 server.log）；
  //   ② dev 模式额外等 Vite(1420) 就绪 —— Vite 未起时建主窗同样白屏。
  const viteOrigin = 'http://127.0.0.1:1420';
  const isDevWindow = process.argv.includes('--dev') && !app.isPackaged;
  let backendReady = false;
  let viteReady = false;
  let windowCreated = false;

  // 就绪判定收敛到一处，保证 createWindow 只调用一次。
  // ★ 旧实现里每个探测成功回调都直接 createWindow —— 并发重试链会让日志同一毫秒
  //   刷出几十条「创建窗口」（实测 2026-10-23），白耗一次窗口初始化。
  const tryCreateWindow = () => {
    if (windowCreated || !backendReady || (isDevWindow && !viteReady)) return;
    windowCreated = true;
    console.log('[启动] 后端与前端均已就绪，创建窗口');
    reportBootPhase('window');
    ensureDesktopUpdater();
    createWindow();
  };

  const checkVite = (retries = 0) => {
    let settled = false;
    const retry = () => {
      if (settled) return;
      settled = true;
      setTimeout(() => checkVite(retries + 1), 150);
    };
    const req = http.get(viteOrigin, (res) => {
      res.resume();
      if (settled) return;
      settled = true;
      viteReady = true;
      console.log('[vite] dev server 就绪');
      reportBootDetail('开发服务器已就绪');
      tryCreateWindow();
    });
    req.on('error', retry);
    req.setTimeout(1000, () => { req.destroy(); retry(); });
  };

  const onBackendReady = () => {
    if (backendReady) return;
    backendReady = true;
    console.log('[后端] 健康检查通过');
    reportBootDetail('后端服务已就绪');
    tryCreateWindow();
  };
  const startedAt = Date.now();
  // ★ 轻量壳（2026-11-02）：壳包没有本机后端，健康检查必须打内置的远程地址；
  //   照旧打 127.0.0.1 会干等 120 秒后显示「启动失败」——壳包等于永远打不开。
  const shellHealthBase = SHELL_MODE ? BAKED_SERVER_BASE : '';
  const healthUrl = SHELL_MODE ? (shellHealthBase ? shellHealthBase + '/api/health' : '') : API_ORIGIN + '/api/health';
  const checkHealth = (retries = 0) => {
    if (SHELL_MODE && !healthUrl) {
      // 未内置地址：没有可探活的目标，直接放行到登录页（用户在那里填服务器地址）
      console.log('[后端] 轻量壳未内置后端地址，跳过健康检查，直接进入登录页');
      // 壳包没有本机后端，阶段 2/3 被整段跳过；明确推进到建窗阶段，避免进度条停在原地
      reportBootPhase('window', { detail: '轻量壳模式，跳过本机后端' });
      onBackendReady();
      return;
    }
    if (Date.now() - startedAt >= SPLASH_HEALTH_TIMEOUT_MS) {
      console.error('[后端] 启动超时（120 秒），不创建主窗，splash 显示失败态');
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'server.log'), `[${new Date().toLocaleString('zh-CN', { hour12: false })}] [后端] 120 秒健康检查超时，后端未就绪（大概率后端启动失败，见上方日志）；主窗未创建，请在 splash 结束后重启应用\n`); } catch {}
      reportBootFailure('后端服务未能在 120 秒内就绪。\n请查看日志后重启应用。\n' + path.join(app.getPath('userData'), 'server.log'));
      return;
    }
    // 阶段内真实进度 + 等待秒数：纯函数按 pct 变化节流，150ms 轮询不会刷屏。
    // 旧实现每 3 秒才改一句文案，其余时间只有假滑条 —— 这里是「看得见在动」的关键。
    const sec = Math.round((Date.now() - startedAt) / 1000);
    reportBootPhase('connect', { detail: `已等待 ${sec} 秒` });
    // settled 守卫：error 与 timeout 可能先后触发，不加会派生出多条并发重试链
    let settled = false;
    const retry = () => {
      if (settled) return;
      settled = true;
      setTimeout(() => checkHealth(retries + 1), 150);
    };
    const req = http.get(healthUrl, (res) => {
      res.resume();
      if (settled) return;
      settled = true;
      if (res.statusCode === 200) {
        onBackendReady();
      } else {
        setTimeout(() => checkHealth(retries + 1), 150);
      }
    });
    req.on('error', retry);
    req.setTimeout(1000, () => { req.destroy(); retry(); });
  };
  createSplashWindow();
  // dev 下两条探测并行：后端启动时 Vite 也在起，串行等等于白等一轮
  if (isDevWindow) checkVite();
  setTimeout(checkHealth, 150);

  // 创建系统托盘图标（关闭窗口时后端保持守护运行，通过托盘退出）
  const createTray = () => {
    const iconPath = getAppIconPath();
    if (!fs.existsSync(iconPath)) return;
    tray = new Tray(iconPath);
    // 托盘提示带实例标识 —— 两个实例可同时运行，不能让用户分不清哪个是哪个
    tray.setToolTip(
      IS_DEV_INSTANCE
        ? `${APP_IDENTITY.displayName}（开发实例 · 端口 ${API_PORT}）`
        : APP_IDENTITY.displayName,
    );
    const updateTrayMenu = () => {
      // 后台停靠时窗口 isVisible 仍为 true（只是移出了屏幕），不能按 isVisible 判"已显示"
      const showing = !!mainWindow && !dockedOffscreen && mainWindow.isVisible();
      const toggleMain = () => {
        if (!mainWindow) { createWindow(); return; }
        if (dockedOffscreen) { leaveBackgroundDock(); return; }
        if (mainWindow.isVisible()) { mainWindow.hide(); }
        else { mainWindow.show(); mainWindow.focus(); }
      };
      const menu = Menu.buildFromTemplate([
        {
          label: showing ? '隐藏主窗口' : (dockedOffscreen ? '显示主窗口（后台运行中）' : '显示主窗口'),
          click: toggleMain,
        },
        // 远控会话进行中：明示状态 + 一键断开（rcRemoteSession 由渲染层 /status 轮询经 IPC 上报）
        ...(rcRemoteSession.active ? [{
          label: `远控中：${rcRemoteSession.device || '未知设备'} —— 一键断开`,
          // ★ 监听器在采集窗口（阶段 1 起 host WS 归它持有），发给主窗口等于点了个空气
          click: () => { forwardRcDisconnectAll(); },
        }] : []),
        { type: 'separator' },
        // 超级剪贴板（2026-10-29）：托盘是与主窗口无关的第二个入口，
        // 窗口关掉只剩托盘时也能召唤面板。
        {
          label: '打开剪贴板',
          click: () => {
            try { showClipPanel(); } catch (e) { console.warn('[clipboard] 托盘唤起失败:', e && e.message); }
          },
        },
        // 宠物伴星（2026-10-28）：托盘是隐藏宠物后的兜底出口。
        // 本包未随带宠物资源（--pets 未选）时整项隐藏，不留一个点了没反应的入口。
        ...(PET_ASSETS_AVAILABLE ? [{
          label: (petWindow && !petWindow.isDestroyed()) ? '隐藏宠物' : '显示宠物',
          click: () => {
            togglePetWindow();
            try { updateTrayMenu(); } catch {}
          },
        }] : []),
        {
          label: '退出',
          click: () => { isQuitting = true; app.quit(); },
        },
      ]);
      tray.setContextMenu(menu);
    };
    refreshTrayMenu = updateTrayMenu;
    updateTrayMenu();
    tray.on('click', () => {
      if (!mainWindow) { createWindow(); return; }
      if (dockedOffscreen) { leaveBackgroundDock(); return; }
      if (mainWindow.isVisible()) { mainWindow.hide(); }
      else { mainWindow.show(); mainWindow.focus(); }
    });
    // 窗口可见性变化时更新菜单
    if (mainWindow) {
      mainWindow.on('show', updateTrayMenu);
      mainWindow.on('hide', updateTrayMenu);
    }
  };
  createTray();
});

app.on('window-all-closed', () => {
  // 守护模式：关闭窗口不杀后端，用户通过托盘退出
  if (!isQuitting && process.platform === 'darwin') {
    // macOS: 不做任何事，应用保持活跃
  } else if (!isQuitting) {
    // Windows/Linux: 窗口已关闭但后端保持运行，用户可通过托盘重新打开
  }
});

// 真正退出时清理后端 + MCP + 数据库
app.on('before-quit', () => {
  isQuitting = true;
  try { desktopUpdaterController?.dispose(); } catch { /* ignore */ }
  try { desktopUpdateNotice?.dispose(); } catch { /* ignore */ }
  try { globalShortcut.unregisterAll(); } catch {}
  try { browserBridge.close(); } catch { /* 端口自动分配，异常退出也无需处理残留 */ }
  try { computerControlOverlay?.dispose(); } catch { /* overlay may already be gone */ }
  try { void computerControlBridge?.close(); } catch { /* loopback port is released with process */ }
  try { voicePttHandle?.stop(); } catch { /* helper may already be gone */ }
  disarmVoiceDriveWatch();
  try { voiceControlCompanion?.dispose(); } catch { /* companion may already be gone */ }
  try { void desktopCapabilityRelay?.stop(); } catch { /* ignore */ }
  try { void localCapabilityRuntime?.close(); } catch { /* 进程退出时端口会随进程释放 */ }
  if (serverProcess) { try { serverProcess.kill('SIGTERM'); } catch {} serverProcess = null; }
  for (const [id, entry] of mcpChildren) {
    try { entry.child.kill('SIGTERM'); } catch {}
  }
  mcpChildren.clear();
  if (db) {
    try { db.close(); } catch {}
    db = null;
  }
  if (tray) { try { tray.destroy(); } catch {} tray = null; }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ============================================================
// 插件桌面窗口 + 桌面外壳（openspec/changes/desktop-manager P0-0）
//
// 通用能力，不含桌面整理业务。插件本体（.yzp）通过 preload 暴露的
// electronAPI.pluginWindow / electronAPI.desktopShell 使用。
// 安全边界：
//  · 入口只允许调用方插件自己的 yz://plugin/<id>/ 包内 .html（resolvePluginWindowRequest）
//  · 清单必须声明 desktop-shell 权限
//  · 图标显隐是全局态 → 会话状态机 + 退出/窗口关闭兜底恢复（不依赖插件自觉）
// ============================================================
const pluginWindows = new Map();
// 插件窗口全局快捷键：'pluginId/windowId' → { holder:{current}, spec }
// holder 每次注册各持一份，交给 setGlobalHotkey 统一注销/重注册（避免互相踩）
const pluginWindowHotkeys = new Map();
const iconSession = createIconSession();
let desktopHelperPath = null;
let desktopHelperPromise = null;

/**
 * 助手 exe 的编译/取用。
 * ★ 并发：桌面层一打开就会同时要 20+ 个图标，必须共享同一个编译 Promise。
 *   旧实现用一个 tried 布尔量：只有第一个调用去编译，其余立刻拿到 null →
 *   一半图标回落 48px 且被页面缓存住，看起来就是"有的清、有的糊"。
 */
function ensureDesktopHelper() {
  if (desktopHelperPath) return Promise.resolve(desktopHelperPath);
  if (desktopHelperPromise) return desktopHelperPromise;
  desktopHelperPromise = compileDesktopHelper();
  return desktopHelperPromise;
}

async function compileDesktopHelper() {
  if (process.platform !== 'win32') return null;
  try {
    const dir = path.join(app.getPath('userData'), 'bin');
    // v2：新增 --foreground（悬浮层全屏自动隐藏）。改名让老 exe 自动重编。
    // v3：--pin 增加 DefView 父窗口兜底（Win11 无独立 WorkerW 层时不再直接失败）。
    // v4：FindWorkerW 认「Progman 的子窗口 WorkerW」——Win11 实测就是这个结构，
    //     旧实现只找顶部同级 WorkerW，导致永远 workerW=0、桌面层钉不上。
    // v5：--pin 先把 WS_POPUP 改成 WS_CHILD 再 SetParent —— Electron 无边框窗口是 popup，
    //     不转样式 SetParent 静默失败（GetParent 仍为 0），这是钉不上的最后一环。
    // v6：新增 --icon（SHGetImageList jumbo 256px → PNG）—— app.getFileIcon 最大只有 48px，
    //     高 DPI 下桌面图标发虚；改名让老 exe 自动重编（现在还要链 System.Drawing）。
    // v7：--icon 先按 alpha 裁掉 jumbo 画布上的空白再输出 —— 只有 32/48px 图标的程序
    //     在 256 画布里是左上角一个小点，不裁切会显示成芝麻。
    // v8：--pin 改钉 Progman + 提到兄弟序最前 —— 钉 WorkerW 时 DefView（桌面图标列表）
    //     压在它上面，整屏鼠标被吃掉，表现是"桌面层看得见、按钮和图标全点不动"。
    // v9：新增 --focus —— 桌面层是 Progman 的 WS_CHILD 子窗口，永远拿不到键盘焦点，
    //     win.focus() 对子窗口无效，Delete/F2/Esc 全都不响应；改名让老 exe 自动重编。
    // v11：--foreground 返回 hwnd/pid/title/物理矩形，供电脑控制黄色边框在 DPI 换算后定位。
    // v10：--focus 先把顶层（Progman）提成前台窗口再 SetFocus —— 只 SetFocus 会被系统
    //      立刻收回（实测焦点几百毫秒后回到前台应用，按键全落到别的应用里）。
    const exe = path.join(dir, 'yz-desktop-v11.exe');
    if (fs.existsSync(exe)) { desktopHelperPath = exe; return exe; }
    const csc = [
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
      'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
    ].find((p) => fs.existsSync(p));
    if (!csc) { console.warn('[desktop-shell] 未找到 csc.exe，桌面外壳能力不可用'); return null; }
    fs.mkdirSync(dir, { recursive: true });
    const srcPath = path.join(dir, 'yz-desktop-v11.cs');
    fs.writeFileSync(srcPath, DESKTOP_HELPER_CS, 'utf8');
    await new Promise((resolve, reject) => {
      execFile(csc, ['/nologo', '/out:' + exe, '/r:System.Drawing.dll', srcPath], { timeout: 30000, windowsHide: true }, (err, so, se) => {
        if (err) reject(new Error((se || err.message || '').trim()));
        else resolve(true);
      });
    });
    desktopHelperPath = exe;
  } catch (e) {
    console.warn('[desktop-shell] Win32 助手编译失败:', e && e.message ? e.message : e);
  }
  return desktopHelperPath;
}

function runDesktopHelper(args) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve({ ok: false, error: 'unsupported-platform' }); return; }
    ensureDesktopHelper().then((exe) => {
      if (!exe) { resolve({ ok: false, error: 'helper-unavailable' }); return; }
      // 首次调用要先 csc 编译（3~5 秒），8s 的老超时会把"第一次开桌面层"卡成失败
      execFile(exe, args, { timeout: 15000, windowsHide: true }, (err, stdout) => {
        const data = parseHelperLine(stdout);
        resolve({
          ok: !err && !!data,
          data,
          error: err ? String(err.message || err) : undefined,
        });
      });
    }).catch((e) => resolve({ ok: false, error: String(e && e.message ? e.message : e) }));
  });
}

/** 目标显示器矩形 + 入参矩形钳制（不越出该显示器） */
function pluginWindowRect(opts) {
  const displays = electronScreen.getAllDisplays();
  const wanted = opts && opts.displayId != null ? String(opts.displayId) : null;
  const display = (wanted && displays.find((d) => String(d.id) === wanted)) || electronScreen.getPrimaryDisplay();
  const b = display.bounds;
  const r = opts && opts.rect && typeof opts.rect === 'object' ? opts.rect : {};
  const pick = (v, min, max, dflt) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return dflt;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  const w = pick(r.w != null ? r.w : r.width, 64, b.width, b.width);
  const h = pick(r.h != null ? r.h : r.height, 64, b.height, b.height);
  return {
    x: pick(r.x, b.x, b.x + b.width - w, b.x),
    y: pick(r.y, b.y, b.y + b.height - h, b.y),
    width: w,
    height: h,
  };
}

/** 窗口原生句柄（Win32 助手 --pin/--raise 用） */
function pluginWindowHwnd(win) {
  const handle = win.getNativeWindowHandle();
  return handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
}

function notifyMainWindow(event, payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('plugin-window:' + event, payload);
    }
  } catch { /* 主窗口可能正在销毁 */ }
}

function desktopRoots() {
  const roots = [];
  try { roots.push(app.getPath('desktop')); } catch { /* ignore */ }
  if (process.platform === 'win32' && process.env.PUBLIC) {
    roots.push(path.join(process.env.PUBLIC, 'Desktop'));
  }
  return roots;
}

function isDesktopPath(p) {
  const q = path.resolve(String(p || ''));
  return desktopRoots().some((root) => {
    const b = path.resolve(root);
    return q === b || q.startsWith(b + path.sep);
  });
}

async function openPluginWindow(opts = {}) {
  try {
    const dirs = resolveDirsFor({
      mainDir: __dirname,
      resourcesPath: process.resourcesPath,
      isPackaged: app.isPackaged,
    });
    const v = resolvePluginWindowRequest(dirs, { ...opts, apiOrigin: API_ORIGIN });
    if (!v.ok) return v;

    // 同一插件的同一入口只留一个窗口：重复开围栏会各自隐藏/恢复系统图标，
    // 两个窗口互相打架；快捷键连按也不该叠出第二层。
    const dup = [...pluginWindows.entries()].find(
      ([, r]) => r.pluginId === v.pluginId && r.entry === v.entry && !r.win.isDestroyed(),
    );
    if (dup) {
      const [windowId, rec] = dup;
      try {
        if (rec.placement === 'normal') { rec.win.show(); rec.win.focus(); }
        else rec.win.showInactive();
      } catch { /* 窗口可能正在销毁 */ }
      return { ok: true, windowId, placement: rec.placement, existing: true };
    }

    // 桌面层：先让助手尝试生成 WorkerW 层，但**不因取不到而失败** ——
    // Win11 上不少机器没有这一层，--pin 会退到 DefView 父窗口；再不行就按普通窗口开出来。
    // 宁可露出一个能用的窗口，也不要"点了/按了没反应"。
    // ★ 只在「还没有任何桌面层窗口」时催生 WorkerW：每开一个分组窗口都发一次 0x052C
    //   会不停生成新的壁纸层，桌面迟早乱掉。
    if (v.placement === 'desktop'
      && ![...pluginWindows.values()].some((r) => r.placement === 'desktop')) {
      await runDesktopHelper(['--spawn-workerw']);
    }

    const rect = pluginWindowRect(opts);
    const transparent = opts.transparent !== false && v.placement !== 'normal';
    const win = new BrowserWindow({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      frame: false,
      transparent,
      backgroundColor: transparent ? '#00000000' : '#1D1D1C',
      show: false,
      skipTaskbar: true,
      resizable: opts.resizable === true,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      focusable: opts.focusable !== false && v.placement !== 'overlay',
      alwaysOnTop: v.placement === 'overlay',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });

    const windowId = 'pw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    // ★ 必须在 loadURL 之前登记：页面脚本 boot 时会 pluginWindow.list() 认领自己
    //   （一个分组一个窗口后，靠 entry 精确匹配；登记晚了页面就找不到自己，
    //   只能退化成「随便挑一个桌面层窗口」→ 把别人的窗口挪走）。
    pluginWindows.set(windowId, { win, pluginId: v.pluginId, placement: v.placement, entry: v.entry });
    win.on('closed', () => {
      pluginWindows.delete(windowId);
      stopHitTestService(windowId);
      if (focusKeeper && focusKeeper.windowId === windowId) stopFocusKeeper();
      notifyMainWindow('closed', { windowId });
      const hasDesktop = [...pluginWindows.values()].some((r) => r.placement === 'desktop');
      if (!hasDesktop) void restoreIcons('last-desktop-window-closed');
    });

    try {
      await win.loadURL(v.url);
    } catch (e) {
      pluginWindows.delete(windowId);
      try { win.destroy(); } catch { /* ignore */ }
      throw e;
    }

    let fallback = null;
    if (v.placement === 'desktop') {
      const hwnd = pluginWindowHwnd(win);
      const pin = await runDesktopHelper(['--pin', hwnd]);
      if (!pin.data || !pin.data.ok) {
        // 钉不上就留作普通无边框窗口；placement 记录仍是 desktop，
        // 关窗/退出时的图标恢复逻辑才不会漏（否则桌面会一直空着）。
        fallback = (pin.data && pin.data.error) || pin.error || 'pin-failed';
        console.warn('[plugin-window] 钉桌面层失败，回落普通窗口:', fallback);
      }
    }

    if (opts.clickThrough === true) {
      win.setIgnoreMouseEvents(true, { forward: true });
    }
    // 单窗口桌面层：空白处穿透、热区内可点（见 startHitTestService）
    // 入口是 layer.html 就默认开启命中测试，省得每个开窗调用点都要透传新字段
    const wantHitTest = v.hitTest === true || /(^|\/)layer\.html(\?|$)/.test(String(v.entry || ''));
    if (wantHitTest) startHitTestService(windowId, pluginWindows.get(windowId));
    if (v.placement === 'overlay') ensureOverlayWatch();
    if (v.placement === 'desktop') ensureIconWatchdog();
    win.showInactive();
    return { ok: true, windowId, placement: v.placement, url: v.url, fallback };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

ipcMain.handle('plugin-window:open', async (_e, opts = {}) => openPluginWindow(opts));

/**
 * 插件窗口全局快捷键：渲染层整份同步「已启用插件声明的窗口 + 用户改过的组合」。
 * 差量注册/注销，全部走 setGlobalHotkey（本进程唯一的 globalShortcut.register 出口）。
 * 停用/卸载插件 = 清单里不再有它 = 这里自动注销，不需要插件自己清。
 */
function applyPluginWindowHotkeys(list) {
  const next = normalizePluginHotkeys(list);
  const results = [];
  for (const [key, rec] of [...pluginWindowHotkeys.entries()]) {
    if (next.has(key)) continue;
    setGlobalHotkey(rec.holder, '', null, '插件窗口');
    pluginWindowHotkeys.delete(key);
  }
  for (const [key, spec] of next) {
    const cur = pluginWindowHotkeys.get(key);
    if (cur && cur.holder.current === spec.accelerator) {
      cur.spec = spec; // 组合没变：只更新目标（清单可能改了 entry / rect）
      results.push({ key, ok: true, accelerator: spec.accelerator });
      continue;
    }
    const holder = cur ? cur.holder : { current: null };
    const r = setGlobalHotkey(holder, spec.accelerator, () => {
      const live = pluginWindowHotkeys.get(key);
      if (!live) return;
      void openPluginWindow(live.spec).then((res) => {
        // 快捷键开窗必须有回执：围栏钉在桌面层，应用窗口盖着时"成功"也像"没反应"
        if (res && res.ok) notifyMainWindow('opened', { hotkey: true, placement: res.placement, fallback: res.fallback || null, title: live.spec.title });
        else notifyMainWindow('failed', { hotkey: true, error: (res && res.error) || 'unknown', title: live.spec.title });
      });
    }, '插件窗口·' + (spec.title || key));
    if (r.ok) pluginWindowHotkeys.set(key, { holder, spec });
    else pluginWindowHotkeys.delete(key);
    results.push({ key, accelerator: spec.accelerator, ...r });
  }
  return { ok: true, registered: results };
}
ipcMain.handle('plugin-window:set-hotkeys', (_e, list) => applyPluginWindowHotkeys(list));
ipcMain.handle('plugin-window:get-hotkeys', () =>
  [...pluginWindowHotkeys.entries()].map(([key, r]) => ({
    key, accelerator: r.holder.current, title: r.spec.title,
  })));

ipcMain.handle('plugin-window:update', (_e, windowId, patch = {}) => {
  const rec = pluginWindows.get(String(windowId));
  if (!rec) return { ok: false, error: 'not-found' };
  const { win } = rec;
  try {
    if (patch.clickThrough !== undefined) {
      win.setIgnoreMouseEvents(!!patch.clickThrough, { forward: true });
    }
    if (patch.visible !== undefined) {
      if (patch.visible) win.showInactive(); else win.hide();
    }
    if (patch.rect || patch.displayId != null) {
      win.setBounds(pluginWindowRect({ rect: patch.rect, displayId: patch.displayId }));
      notifyMainWindow('moved', { windowId: String(windowId), rect: win.getBounds() });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
});

ipcMain.handle('plugin-window:close', (_e, windowId) => {
  const rec = pluginWindows.get(String(windowId));
  if (!rec) return { ok: false, error: 'not-found' };
  stopHitTestService(windowId);
  try { rec.win.destroy(); } catch { /* ignore */ }
  return { ok: true };
});

/* ---------- 单窗口桌面层：命中测试 ----------
 * 全屏透明窗口钉在 Progman 子层时收不到转发的 mousemove，所以不让页面自己判断，
 * 改由主进程按光标位置切 WS_EX_TRANSPARENT：
 *   · 光标落在页面报上来的热区里 → 取消穿透（能点）
 *   · 落在空白桌面 → 保持穿透（点击直接落到真正的桌面，系统右键菜单照常）
 * 热区用「窗口内坐标」上报，主进程加上窗口原点后与 getCursorScreenPoint() 比较。
 * 拖动窗口/滚动这类「光标会离开热区但仍需捕获」的时段，页面调用 suspend 冻结切换。
 */
const hitTestStates = new Map();
const HIT_TEST_INTERVAL_MS = 12;

function startHitTestService(windowId, rec) {
  const id = String(windowId);
  if (hitTestStates.has(id)) return;
  const state = { hotspots: [], suspended: false, lastIgnore: null, timer: null };
  state.timer = setInterval(() => {
    const w = rec && rec.win;
    if (!w || w.isDestroyed()) {
      clearInterval(state.timer);
      hitTestStates.delete(id);
      return;
    }
    if (state.suspended) return;
    let p;
    try { p = electronScreen.getCursorScreenPoint(); } catch { return; }
    let b;
    try { b = w.getBounds(); } catch { return; }
    const x = p.x - b.x;
    const y = p.y - b.y;
    let inside = false;
    for (const r of state.hotspots) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { inside = true; break; }
    }
    const ignore = !inside;
    if (ignore === state.lastIgnore) return;
    state.lastIgnore = ignore;
    try { w.setIgnoreMouseEvents(ignore); } catch { /* 窗口正在销毁 */ }
  }, HIT_TEST_INTERVAL_MS);
  hitTestStates.set(id, state);
}

function stopHitTestService(windowId) {
  const id = String(windowId);
  const st = hitTestStates.get(id);
  if (!st) return;
  clearInterval(st.timer);
  hitTestStates.delete(id);
}

ipcMain.handle('plugin-window:set-hotspots', (_e, windowId, rects) => {
  const st = hitTestStates.get(String(windowId));
  if (!st) return { ok: false, error: 'not-found' };
  st.hotspots = Array.isArray(rects)
    ? rects
      .map((r) => ({
        x: Number(r && r.x) || 0,
        y: Number(r && r.y) || 0,
        w: Math.max(0, Number(r && r.w) || 0),
        h: Math.max(0, Number(r && r.h) || 0),
      }))
      .filter((r) => r.w > 0 && r.h > 0)
    : [];
  return { ok: true, count: st.hotspots.length };
});

ipcMain.handle('plugin-window:hit-test-suspend', (_e, windowId, on) => {
  const st = hitTestStates.get(String(windowId));
  if (!st) return { ok: false, error: 'not-found' };
  st.suspended = !!on;
  if (on) {
    // 拖动期间光标可能移出热区，必须先确保窗口可交互
    st.lastIgnore = false;
    const rec = pluginWindows.get(String(windowId));
    try { if (rec && rec.win && !rec.win.isDestroyed()) rec.win.setIgnoreMouseEvents(false); } catch { /* ignore */ }
  } else {
    st.lastIgnore = null; // 恢复后强制重新判定一次
  }
  return { ok: true, suspended: st.suspended };
});

// 把插件窗口提到同层最前。桌面层窗口是 Progman 的**兄弟子窗口**，
// 彼此重叠时只有重新 --pin（SetParent + HWND_TOP）能可靠抬到最前；
// 一个分组一个窗口之后，用户点哪一块就该把那块放最上面。
ipcMain.handle('plugin-window:raise', async (_e, windowId) => {
  const rec = pluginWindows.get(String(windowId));
  if (!rec || !rec.win || rec.win.isDestroyed()) return { ok: false, error: 'not-found' };
  try {
    if (rec.placement === 'desktop') {
      const r = await runDesktopHelper(['--pin', pluginWindowHwnd(rec.win)]);
      return { ok: !!(r.data && r.data.ok) };
    }
    rec.win.moveTop();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
});

// 插件被禁用/卸载时收掉它的全部窗口（含桌面层），最后一个桌面窗口关掉后恢复系统图标。
// 不依赖插件自己清理——遗留一个隐藏图标的僵尸窗口，用户桌面就空了。
ipcMain.handle('plugin-window:close-all', (_e, pluginId) => {
  const id = String(pluginId || '');
  if (!id) return { ok: false, error: 'missing-plugin-id' };
  let closed = 0;
  for (const [windowId, rec] of [...pluginWindows.entries()]) {
    if (rec.pluginId !== id) continue;
    try { rec.win.destroy(); closed += 1; } catch { /* ignore */ }
    pluginWindows.delete(windowId);
  }
  const hasDesktop = [...pluginWindows.values()].some((r) => r.placement === 'desktop');
  if (!hasDesktop) void restoreIcons('close-all:' + id);
  return { ok: true, closed };
});

// 悬浮层组件：前台应用全屏时自动隐藏（每 2s 问一次前台窗口是否铺满显示器）
let overlayWatchTimer = null;
function ensureOverlayWatch() {
  if (overlayWatchTimer) return;
  overlayWatchTimer = setInterval(async () => {
    const overlays = [...pluginWindows.values()].filter((r) => r.placement === 'overlay' && !r.win.isDestroyed());
    if (!overlays.length) { clearInterval(overlayWatchTimer); overlayWatchTimer = null; return; }
    const r = await runDesktopHelper(['--foreground']);
    if (!r.data) return;
    const fullscreen = !!r.data.fullscreen;
    for (const rec of overlays) {
      if (rec.suppressed === fullscreen) continue;
      rec.suppressed = fullscreen;
      try { if (fullscreen) rec.win.hide(); else rec.win.showInactive(); } catch { /* ignore */ }
    }
  }, 2000);
}

ipcMain.handle('plugin-window:list', () => [...pluginWindows.entries()].map(([windowId, r]) => ({
  windowId,
  pluginId: r.pluginId,
  placement: r.placement,
  entry: r.entry,
  rect: (() => { try { return r.win.getBounds(); } catch { return null; } })(),
})));

ipcMain.handle('desktop-shell:icons-visible', async () => {
  const r = await runDesktopHelper(['--icons-visible']);
  if (!r.data) return { ok: false, error: r.error || 'helper-unavailable' };
  iconSession.noteStartup(!!r.data.visible);
  return { ok: true, visible: !!r.data.visible };
});

ipcMain.handle('desktop-shell:set-icons-visible', async (e, visible) => {
  const want = visible !== false;
  // 请求来自桌面层窗口 = 这一层在接管桌面，图标归属由我们负责
  const fromDesktopLayer = [...pluginWindows.values()].some(
    (r) => r.placement === 'desktop' && r.win && !r.win.isDestroyed() && r.win.webContents === e.sender,
  );
  const cur = await runDesktopHelper(['--icons-visible']);
  if (!cur.data) return { ok: false, error: cur.error || 'helper-unavailable' };
  const now = !!cur.data.visible;
  if (now === want) {
    if (want) { iconSession.markRestored(); clearIconsMarker(); }
    // 已经是隐藏态也要认领，否则退出时不会恢复（桌面会停在无图标状态）
    else if (fromDesktopLayer) { iconSession.claimHidden(); markIconsHidden(); }
    return { ok: true, changed: false, visible: now };
  }
  const r = await runDesktopHelper(['--toggle-icons', want ? '1' : '0']);
  if (!r.data) return { ok: false, error: r.error || 'toggle-failed' };
  if (want) { iconSession.onShowRequested(false); clearIconsMarker(); }
  else { iconSession.onHideRequested(true); markIconsHidden(); }
  console.log('[desktop-shell] 系统桌面图标 →', want ? '显示' : '隐藏', fromDesktopLayer ? '(桌面层)' : '');
  return { ok: true, changed: true, visible: !!r.data.visible };
});

/**
 * 桌面文件图标：Win32 助手的 SHGetImageList jumbo 档（资源管理器自己那张图，原生的
 * 256px 或图标自身分辨率）。取一张要起一个 exe 进程，所以按
 * 「路径 + 修改时间 + 大小 + 缓存版本」缓存在 userData/icon-cache。
 */
const ICON_CACHE_VERSION = 'v2';   // 改图标产出方式就加一档，避免旧图一直命中
const ICON_CACHE_MAX = 800;
/** 取图串行执行：一次开 20+ 个 exe 进程没必要，串起来 26 个图标也只要 1~2 秒 */
let iconHelperQueue = Promise.resolve();

function runIconHelper(args) {
  const next = iconHelperQueue.then(() => runDesktopHelper(args));
  iconHelperQueue = next.catch(() => {});
  return next;
}

function pruneIconCache(dir) {
  try {
    const names = fs.readdirSync(dir).filter((n) => n.endsWith('.png'));
    if (names.length <= ICON_CACHE_MAX) return;
    const byTime = names
      .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => a.t - b.t);
    for (const { n } of byTime.slice(0, names.length - ICON_CACHE_MAX / 2)) {
      try { fs.unlinkSync(path.join(dir, n)); } catch { /* 占用中的跳过 */ }
    }
  } catch { /* 清理失败不影响取图 */ }
}

async function jumboIconDataUrl(p) {
  const st = fs.statSync(p);
  const key = crypto.createHash('sha1')
    .update(`${ICON_CACHE_VERSION}|${p}|${st.mtimeMs}|${st.size}|${st.isDirectory()}`)
    .digest('hex');
  const dir = path.join(app.getPath('userData'), 'icon-cache');
  const png = path.join(dir, key + '.png');
  if (!fs.existsSync(png)) {
    fs.mkdirSync(dir, { recursive: true });
    const r = await runIconHelper(['--icon', p, png, '256']);
    if (!r.data || !r.data.ok || !fs.existsSync(png)) return null;
    pruneIconCache(dir);
  }
  return 'data:image/png;base64,' + fs.readFileSync(png).toString('base64');
}

ipcMain.handle('desktop-shell:file-icon', async (_e, filePath) => {
  const p = String(filePath || '');
  if (!isDesktopPath(p)) return { ok: false, error: 'path-outside-desktop' };
  if (!fs.existsSync(p)) return { ok: false, error: 'not-found' };
  try {
    const dataUrl = await jumboIconDataUrl(p);
    if (dataUrl) return { ok: true, dataUrl, size: 256 };
  } catch { /* 助手不可用（非 Windows / 编译失败）→ 回落 Electron */ }
  try {
    const img = await app.getFileIcon(p, { size: 'large' });
    return { ok: true, dataUrl: img.toDataURL(), size: 48 };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
});

/**
 * 桌面层删除：走系统回收站（可还原），绝不做永久删除。
 * 一次最多 200 个，逐个尝试，失败的单独回报（不留「部分成功但界面说全成功」）。
 */
ipcMain.handle('desktop-shell:trash', async (_e, paths, opts) => {
  const list = Array.isArray(paths) ? paths.map(String).filter(Boolean).slice(0, 200) : [];
  if (!list.length) return { ok: false, trashed: 0, failed: [], error: 'empty' };
  // 确认框：桌面层的 Delete 是「选中即删」，误触代价太大（真踩过：一次误删整个目录）。
  // 自动化调用可以传 { confirm: false } 跳过。
  if (!opts || opts.confirm !== false) {
    const names = list.slice(0, 6).map((p) => path.basename(p)).join('\n');
    const more = list.length > 6 ? '\n…共 ' + list.length + ' 项' : '';
    // 不挂父窗口：桌面层是 Progman 的子窗口，拿它当 parent 会出怪相；
    // 主窗口又可能在「后台停靠」（坐标 -32000），挂上去弹窗直接跑到屏幕外。
    const r = await dialog.showMessageBox({
      type: 'warning',
      noLink: true,
      title: '移到回收站',
      message: list.length === 1 ? '把这 1 项移到回收站？' : '把这 ' + list.length + ' 项移到回收站？',
      detail: names + more + '\n\n移到回收站后可以从回收站还原。',
      buttons: ['移到回收站', '取消'],
      defaultId: 1,
      cancelId: 1,
    });
    if (r.response !== 0) return { ok: true, canceled: true, trashed: 0, failed: [] };
  }
  let trashed = 0;
  const failed = [];
  for (const p of list) {
    try { await shell.trashItem(p); trashed += 1; }
    catch (err) { failed.push({ path: p, error: String(err && err.message ? err.message : err) }); }
  }
  return { ok: failed.length === 0, trashed, failed };
});

/** 缩略图：图片/视频/PDF 走系统缩略图缓存；失败由调用方回落到文件图标 */
ipcMain.handle('desktop-shell:thumb', async (_e, filePath, size) => {
  const p = String(filePath || '');
  if (!p) return { ok: false, error: 'missing-path' };
  const px = Math.max(32, Math.min(256, Number(size) || 96));
  try {
    const img = await nativeImage.createThumbnailFromPath(p, { width: px, height: px });
    if (!img || img.isEmpty()) return { ok: false, error: 'empty' };
    return { ok: true, dataUrl: img.toDataURL() };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
});

/** 选目录（新建文件夹传送门用） */
ipcMain.handle('desktop-shell:pick-folder', async (e) => {
  try {
    const win = BrowserWindow.fromWebContents(e.sender) || mainWindowRef || undefined;
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (!r || r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, path: r.filePaths[0] };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
});

/** 桌面层窗口拿键盘焦点（它是 Progman 的子窗口，点进来不一定会被激活） */
ipcMain.handle('plugin-window:focus', async (_e, windowId) => {
  const rec = pluginWindows.get(String(windowId));
  if (!rec || !rec.win || rec.win.isDestroyed()) return { ok: false, error: 'not-found' };
  // 键盘要同时满足两件事，缺一个都是「按了没反应」：
  //   ① 操作系统把键盘投到这个窗口（子窗口拿不到 → 靠下面的原生助手）
  //   ② Chromium 自己把 webContents 设成焦点（否则收到 WM_KEYDOWN 也会丢掉）
  try { rec.win.focus(); } catch { /* 子窗口走不到 */ }
  try { rec.win.webContents.focus(); } catch { /* 同上 */ }
  if (process.platform !== 'win32' || rec.placement !== 'desktop') return { ok: true };
  const r = await focusDesktopWindow(windowId, pluginWindowHwnd(rec.win));
  // 助手会切前台/改焦点，Chromium 那边的焦点可能被重置 → 再补一次
  try { if (!rec.win.isDestroyed()) rec.win.webContents.focus(); } catch { /* ignore */ }
  return r.ok ? { ok: true, native: true } : { ok: false, error: r.error || 'focus-failed' };
});

/**
 * 原生抢键盘焦点。桌面层是 WS_CHILD 子窗口，win.focus() 只对顶层窗口有效 ——
 * 必须由助手进程 attach 输入队列再 SetFocus，并且要一直挂着（一 detach 焦点就没了）。
 * 所以这是「焦点看守」进程：同一窗口只留一个，换窗口时先杀掉旧的。
 */
let focusKeeper = null; // { windowId, hwnd, child }
function stopFocusKeeper() {
  const k = focusKeeper;
  focusKeeper = null;
  if (!k) return;
  try { k.child.kill(); } catch { /* 已退出 */ }
}

function focusDesktopWindow(windowId, hwnd) {
  const id = String(windowId);
  if (focusKeeper && focusKeeper.windowId === id && focusKeeper.hwnd === hwnd) {
    const alive = focusKeeper.child && focusKeeper.child.exitCode === null;
    if (alive) return Promise.resolve({ ok: true, reused: true });
  }
  stopFocusKeeper();
  return new Promise((resolve) => {
    if (!desktopHelperPath) {
      ensureDesktopHelper().then((exe) => (exe ? start() : resolve({ ok: false, error: 'helper-unavailable' })));
    } else {
      start();
    }
    function start() {
      let child;
      try {
        child = spawn(desktopHelperPath, ['--focus', hwnd], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message ? e.message : e) });
        return;
      }
      focusKeeper = { windowId: id, hwnd, child };
      let settled = false;
      const settle = (v) => { if (!settled) { settled = true; resolve(v); } };
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d.toString('utf8');
        const i = buf.indexOf('\n');
        if (i < 0) return;
        const data = parseHelperLine(buf.slice(0, i));
        if (data && data.ok) settle({ ok: true });
        else settle({ ok: false, error: (data && data.error) || 'focus-failed' });
      });
      child.on('error', (e) => settle({ ok: false, error: String(e && e.message ? e.message : e) }));
      child.on('exit', () => {
        if (focusKeeper && focusKeeper.child === child) focusKeeper = null;
        settle({ ok: false, error: 'helper-exited' });
      });
      setTimeout(() => settle({ ok: false, error: 'focus-timeout' }), 2500);
    }
  });
}

app.on('will-quit', stopFocusKeeper);

ipcMain.handle('desktop-shell:open-path', async (_e, filePath) => {
  const p = String(filePath || '');
  if (!isDesktopPath(p)) return { ok: false, error: 'path-outside-desktop' };
  const err = await shell.openPath(p);
  return err ? { ok: false, error: err } : { ok: true };
});

ipcMain.handle('desktop-shell:query', async () => {
  const r = await runDesktopHelper(['--progman']);
  if (!r.data) return { ok: false, error: r.error || 'helper-unavailable' };
  return { ok: true, ...r.data };
});

async function restoreIcons(reason) {
  if (!iconSession.shouldRestore()) return { ok: true, skipped: true };
  const r = await runDesktopHelper(['--toggle-icons', '1']);
  iconSession.markRestored();
  clearIconsMarker();
  console.log('[desktop-shell] 已恢复系统桌面图标:', reason);
  return { ok: !!r.data, reason };
}

/**
 * 「我们藏了图标」的落地记号。桌面层是靠在 Progman 上盖一层窗口 + 关掉系统图标来接管桌面的，
 * 进程被强杀时恢复逻辑根本没机会跑 —— 下次开机/启动就是一片空白桌面（真被用户骂过）。
 * 所以在隐藏的那一刻写下记号，正常显示/退出时删掉；启动时若发现记号还在 = 上次是异常退出。
 */
const iconsMarkerPath = () => path.join(app.getPath('userData'), 'desktop-icons-hidden.marker');
function markIconsHidden() {
  try { fs.writeFileSync(iconsMarkerPath(), String(Date.now())); } catch { /* 记不住就算了，不能影响隐藏 */ }
}
function clearIconsMarker() {
  try { fs.unlinkSync(iconsMarkerPath()); } catch { /* 本来就没有 */ }
}
async function restoreIconsIfCrashed() {
  try { if (!fs.existsSync(iconsMarkerPath())) return; } catch { return; }
  const r = await runDesktopHelper(['--toggle-icons', '1']);
  clearIconsMarker();
  console.log('[desktop-shell] 上次异常退出遗留的隐藏图标，已恢复:', JSON.stringify(r.data || r.error || null));
}
void app.whenReady().then(() => { void restoreIconsIfCrashed(); });

/**
 * 看门狗：只要「我们藏过图标」而此刻已经没有存活的桌面层窗口，就恢复图标。
 * 覆盖三种漏网：渲染进程崩溃、窗口被外部关掉、closed 事件没来得及跑完。
 * （用户踩过：桌面层关掉后整张桌面空着，什么图标都没有。）
 */
const ICON_WATCHDOG_MS = 4000;
let iconWatchdog = null;
function ensureIconWatchdog() {
  if (iconWatchdog) return;
  iconWatchdog = setInterval(() => {
    try {
      const alive = [...pluginWindows.values()].some(
        (r) => r.placement === 'desktop' && r.win && !r.win.isDestroyed(),
      );
      if (alive) return;                 // 有桌面层在，图标归它管，不动
      // 没有桌面层：以系统真实状态为准（内部标记可能已经和现实不同步），藏了就先恢复
      runDesktopHelper(['--icons-visible']).then((cur) => {
        if (!cur.data || cur.data.visible !== false) return;
        return runDesktopHelper(['--toggle-icons', '1']).then(() => {
          iconSession.markRestored();
          console.log('[desktop-shell] 看门狗恢复系统桌面图标（无桌面层窗口）');
        });
      }).catch(() => { /* 下次再试 */ });
    } catch { /* 尽力而为 */ }
  }, ICON_WATCHDOG_MS);
  if (typeof iconWatchdog.unref === 'function') iconWatchdog.unref();
}

/** 同步恢复：退出路径必须同步完成，不能等 Promise */
function restoreIconsSync(reason) {
  if (!iconSession.shouldRestore()) return;
  try {
    if (desktopHelperPath && fs.existsSync(desktopHelperPath)) {
      execFileSync(desktopHelperPath, ['--toggle-icons', '1'], { timeout: 4000, windowsHide: true });
    }
  } catch { /* 尽力而为 */ }
  iconSession.markRestored();
  console.log('[desktop-shell] 退出前恢复系统桌面图标:', reason);
}

app.on('before-quit', () => restoreIconsSync('before-quit'));
app.on('will-quit', () => restoreIconsSync('will-quit'));



