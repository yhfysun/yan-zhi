const { ipcRenderer, contextBridge, webUtils } = require('electron');

/**
 * 本实例的后端 API 端口 + 基址。
 *
 * ★★★ 必须由主进程下发（additionalArguments），**不在渲染层硬编码端口**。
 *   原因：端口是"实例级"配置（正式版 3001 / dev 3002，数据库共用但端口必须错开）；
 *   若前端写死，实例切换时界面会去请求**另一个实例的后端**（数据串台、看着像"软件自己在变"）。
 *
 * 取值顺序：主进程下发的 `--yz-api-port=<n>` → 环境变量 → 3001（兜底）。
 * process.argv 在 preload（有 node 能力）里可读；渲染层拿不到 env，只能走 contextBridge。
 */
function resolveApiPort() {
  try {
    const hit = (process.argv || []).find((a) => a.startsWith('--yz-api-port='));
    if (hit) {
      const n = Number(hit.split('=')[1]);
      if (Number.isInteger(n) && n > 0 && n < 65536) return n;
    }
  } catch { /* ignore */ }
  const envPort = Number(process.env.YANZHI_API_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) return envPort;
  return 3001;
}
const API_PORT = resolveApiPort();

/**
 * 内置远程后端地址（轻量壳模式，2026-11-01）。
 * 主进程从 resources/server-base.json 读出后经 `--yz-server-base=<url>` 下发；
 * 未内置（完整版 / 用户未配置）为空串。渲染层 localStorage yz_server_base 可覆盖。
 */
function resolveBakedServerBase() {
  try {
    const hit = (process.argv || []).find((a) => a.startsWith('--yz-server-base='));
    if (hit) {
      const base = hit.split('=').slice(1).join('='); // URL 含 '=' 时保真
      if (/^https?:\/\//i.test(base)) return base;
    }
  } catch { /* ignore */ }
  return '';
}
const BAKED_SERVER_BASE = resolveBakedServerBase();

/**
 * 运行形态标记（2026-11-08，共享服务设置页门控用）。
 * 主进程经 additionalArguments 下发：--yz-shell-mode=1（壳模式）/ --yz-local-backend=1（有本机后端）。
 * 两者互斥（壳 = 无本机后端）；都缺省 = Web/移动端等非 Electron 环境。
 */
function argvFlag(name) {
  try { return (process.argv || []).includes(`--${name}=1`); } catch { return false; }
}
const IS_SHELL_MODE = argvFlag('yz-shell-mode');
const HAS_LOCAL_BACKEND = argvFlag('yz-local-backend');

// ★ 渲染层心跳已删除（2026-10-27）：定时器会被 Chromium 节流（窗口被遮挡/切后台），
//   拿它当"主线程卡死"的判据会自己和自己打架。现在由主进程主动 executeJavaScript 探活。

// 通过 contextBridge 安全地暴露 API 到渲染进程
contextBridge.exposeInMainWorld('electronAPI', {
  // 本实例后端端口 / 基址（含 /api 前缀）—— 所有前端请求地址都从这里取，禁止再写 3001
  apiPort: API_PORT,
  apiBase: 'http://127.0.0.1:' + API_PORT + '/api',
  apiOrigin: 'http://127.0.0.1:' + API_PORT,
  // 轻量壳内置的远程后端地址（'' = 未内置；渲染层 localStorage yz_server_base 优先级更高）
  serverBase: BAKED_SERVER_BASE,
  // 运行形态（共享服务页门控）：壳模式 / 有本机后端（完整版与 dev）
  isShellMode: IS_SHELL_MODE,
  hasLocalBackend: HAS_LOCAL_BACKEND,
  // 原生右键菜单（2027-01-02）：renderer 传受限 items，主进程弹系统菜单并回传选中 id
  contextMenu: {
    show: (payload) => ipcRenderer.invoke('context-menu:show', payload || {}),
  },
  // 共享服务（2026-11-08）：multi 模式切换 + 导出壳安装包
  sharedServer: {
    info: () => ipcRenderer.invoke('shared-server:info'),
    setMode: (mode) => ipcRenderer.invoke('shared-server:set-mode', String(mode || '')),
    pickExportDir: () => ipcRenderer.invoke('shell-export:pick-dir'),
    exportShell: (opts) => ipcRenderer.invoke('shell-export:start', opts || {}),
    openExported: (p) => ipcRenderer.invoke('shell-export:open-path', String(p || '')),
    firewallStatus: () => ipcRenderer.invoke('shared-server:firewall-status'),
    firewallAllow: () => ipcRenderer.invoke('shared-server:firewall-allow'),
    onExportProgress: (cb) => {
      const listener = (_e, p) => { try { cb(p); } catch { /* 回调异常不阻断 */ } };
      ipcRenderer.on('shell-export:progress', listener);
      return () => ipcRenderer.removeListener('shell-export:progress', listener);
    },
  },
  // 桌面端在线更新：默认请求内置官方域名；设置页可改成 IP:端口/URI。
  updater: {
    getState: () => ipcRenderer.invoke('desktop-updater:get-state'),
    check: () => ipcRenderer.invoke('desktop-updater:check'),
    download: () => ipcRenderer.invoke('desktop-updater:download'),
    install: () => ipcRenderer.invoke('desktop-updater:install'),
    setServerUrl: (url) => ipcRenderer.invoke('desktop-updater:set-server-url', String(url || '')),
    resetServerUrl: () => ipcRenderer.invoke('desktop-updater:reset-server-url'),
    onState: (cb) => {
      const handler = (_event, state) => {
        try { cb(state || {}); } catch { /* 回调异常不阻断主进程事件 */ }
      };
      ipcRenderer.on('desktop-updater:state', handler);
      return () => ipcRenderer.removeListener('desktop-updater:state', handler);
    },
  },
  // 轻量壳本机能力服务：远控 host 必须使用壳所在机器的 origin/token
  localCapabilityInfo: () => ipcRenderer.invoke('local-capabilities:info'),
  localCapabilityRotateCode: () => ipcRenderer.invoke('local-capabilities:rotate-code'),
  // 远程 AI 后端的 browser/computer-use RPC 出站桥（仅主窗口，主进程兜底校验）
  desktopCapabilityBridge: {
    start: (options) => ipcRenderer.invoke('desktop-capability:start', options || {}),
    stop: () => ipcRenderer.invoke('desktop-capability:stop'),
  },
  // 是否开发实例（界面可据此区分标题，避免与安装版窗口混淆）
  isDevInstance: (process.argv || []).includes('--yz-dev-instance'),
  // 窗口控制
  minimize: () => ipcRenderer.send('window-minimize'),
  // 渲染层挂载完成信号：主进程据此才 show 主窗 + 销毁 splash（否则 dev 依赖预构建期间是黑窗）
  notifyUiReady: () => ipcRenderer.send('ui-ready'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  // 桌面登录/初始化页：主窗口收成只包住卡片的紧凑小窗，离开该路由后恢复原尺寸。
  setAuthWindowMode: (enabled) => ipcRenderer.invoke('window-set-auth-mode', !!enabled),
  // 浏览器「全屏实况」：渲染层展开为纯画面时把窗口置为 OS 全屏（隐藏任务栏），收起还原
  setFullScreen: (fs) => ipcRenderer.invoke('window-set-fullscreen', !!fs),
  // 界面刷新（顶栏刷新按钮）：由主进程执行 reloadIgnoringCache，界面卡住时的自救出口
  reload: () => ipcRenderer.send('window-reload'),
  // 远程控制隐私屏（remote-control 插件）：true=所有显示器铺全黑点击穿透窗，false=撤掉
  rcPrivacy: (on) => ipcRenderer.invoke('rc:privacy', !!on),
  // 远控多显示器：枚举本机显示器（物理像素 bounds + 桌面采集源名）与选择采集目标
  rcDisplays: () => ipcRenderer.invoke('rc:displays'),
  rcSetCaptureDisplay: (id) => ipcRenderer.invoke('rc:set-capture-display', String(id == null ? '' : id)),
  // 实际采集到的显示器（选屏可能被回退）：渲染层据此回正下拉框与坐标几何
  rcCapturedDisplay: () => ipcRenderer.invoke('rc:captured-display'),
  // 远控采集窗口（阶段 1）：隐藏窗口加载完成后上报就绪
  rcCaptureReady: (info) => ipcRenderer.invoke('rc:capture-ready', info || {}),
  // 采集窗口存活/崩溃次数/是否已降级到 JPEG（诊断与 UI 提示用）
  rcCaptureStatus: () => ipcRenderer.invoke('rc:capture-status'),
  // 阶段 1 第 3 步：采集窗口持有信令，确认弹窗在主窗口 —— 两次跨进程往返
  rcNeedConfirm: (req) => ipcRenderer.invoke('rc:need-confirm', req || {}),
  rcConfirmResult: (id, result) => ipcRenderer.invoke('rc:confirm-result', id, result || {}),
  // 控制端撤回请求时由采集窗口调用：主窗口据此关掉还开着的确认弹窗
  rcCancelConfirm: (confirmId) => ipcRenderer.invoke('rc:cancel-confirm', String(confirmId || '')),
  // 主窗口侧订阅（返回取消函数，组件卸载时调用）
  onRcNeedConfirm: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('rc:need-confirm', h);
    return () => ipcRenderer.removeListener('rc:need-confirm', h);
  },
  onRcConfirmCancel: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('rc:confirm-cancel', h);
    return () => ipcRenderer.removeListener('rc:confirm-cancel', h);
  },
  // 远控明示原则：会话开始弹系统通知（渲染层轮询发现新会话时调用）
  rcNotify: (title, body) => ipcRenderer.invoke('rc:notify', String(title || ''), String(body || '')),
  // 远控托盘/悬浮卡片状态：上报「远控中」会话（托盘提示、菜单、被控端卡片随之更新）
  rcSessionState: (active, device, info) => ipcRenderer.invoke(
    'rc:session-state',
    !!active,
    String(device || ''),
    info && typeof info === 'object' ? { since: Number(info.since) || 0, via: String(info.via || '') } : {},
  ),
  // 被控端悬浮卡片（独立窗口）：状态订阅 / 一键断开 / 贴边收起
  rcCardState: () => ipcRenderer.invoke('rc:card-state'),
  rcCardDisconnect: () => ipcRenderer.invoke('rc:card-disconnect'),
  rcCardHide: () => ipcRenderer.invoke('rc:card-hide'),
  rcCardExpand: () => ipcRenderer.invoke('rc:card-expand'),
  onRcCardState: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('rc:card-state', h);
    return () => ipcRenderer.removeListener('rc:card-state', h);
  },
  onRcCardDock: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('rc:card-dock', h);
    return () => ipcRenderer.removeListener('rc:card-dock', h);
  },
  // 远控确认弹窗抬升：确认弹窗在主窗口，远控/二维码页是独立子窗口会压在它上面
  rcRaisePrompt: (on) => ipcRenderer.invoke('rc:raise', !!on),
  // 局域网入站端口：检查本机端口是否已在 Windows 防火墙放行 + 一键授权开放（UAC）
  rcPortStatus: () => ipcRenderer.invoke('rc:port-status'),
  rcPortOpen: () => ipcRenderer.invoke('rc:port-open'),
  // 托盘「一键断开」回调：主进程菜单点击 → 渲染层在 host WS 上发 session.stop {all:true}
  onRcDisconnectAll: (cb) => ipcRenderer.on('rc:disconnect-all', () => { try { cb(); } catch { /* ignore */ } }),
  // 平台标识
  platform: process.platform,
  isElectron: true,

  // 独立子窗口（diff / 冲突解决等「另开一个窗口」的场景）
  childWindow: {
    // 打开（或聚焦已有）子窗口；route 走应用内的 hash 路由
    open: (opts) => ipcRenderer.invoke('child-window:open', opts),
    // 打开受控本机页面（游戏工作室 Studio）；主进程只接受 loopback http(s)
    openUrl: (opts) => ipcRenderer.invoke('child-window:open-url', opts),
    isMaximized: () => ipcRenderer.invoke('child-window:is-maximized'),
    focusMain: () => ipcRenderer.invoke('child-window:focus-main'),
    // 置顶开关（P2，2026-10-29）：游戏窗默认**不**置顶 —— 用户实报"点别的应用它一直在前面"。
    setAlwaysOnTop: (on) => ipcRenderer.invoke('child-window:set-always-on-top', !!on),
    isAlwaysOnTop: () => ipcRenderer.invoke('child-window:is-always-on-top'),
    // 开窗前投递初始载荷（diff 文本 / 冲突路径等），子窗口就绪后取走
    putPayload: (key, payload) => ipcRenderer.invoke('child-window:put-payload', key, payload),
    takePayload: (key) => ipcRenderer.invoke('child-window:take-payload', key),
    // 视频学习独立窗关闭 → 主进程通知主窗自动合并回来
    onLearningVideoMergeBack: (cb) => {
      const h = (_e, payload) => cb(payload || null);
      ipcRenderer.on('learning-video:merge-back', h);
      return () => ipcRenderer.removeListener('learning-video:merge-back', h);
    },
  },

  // 插件桌面窗口（openspec/changes/desktop-manager P0-0）：通用能力，任何声明了
  // desktop-shell 权限的插件都能开「贴桌面层 / 置顶悬浮 / 普通」窗口。
  pluginWindow: {
    // opts: { pluginId, entry, placement: 'desktop'|'overlay'|'normal', rect?, displayId?, clickThrough?, focusable? }
    open: (opts) => ipcRenderer.invoke('plugin-window:open', opts),
    update: (windowId, patch) => ipcRenderer.invoke('plugin-window:update', String(windowId), patch),
    close: (windowId) => ipcRenderer.invoke('plugin-window:close', String(windowId)),
    // 提到同层最前（桌面层窗口互相重叠时靠它决定谁在上）
    raise: (windowId) => ipcRenderer.invoke('plugin-window:raise', String(windowId)),
    // 关掉某插件的全部窗口（插件被禁用/卸载时由宿主 UI 调用）
    closeAll: (pluginId) => ipcRenderer.invoke('plugin-window:close-all', String(pluginId || '')),
    list: () => ipcRenderer.invoke('plugin-window:list'),
    // 单窗口桌面层的命中测试：把「可交互区域」按窗口内坐标报给主进程，
    // 主进程按光标位置切穿透 —— 空白桌面点击直接落到系统，右键菜单照常。
    setHotspots: (windowId, rects) => ipcRenderer.invoke('plugin-window:set-hotspots', String(windowId), rects),
    // 拖动/滚动时冻结命中测试（否则光标移出热区会把窗口变穿透，打断鼠标捕获）
    suspendHitTest: (windowId, on) => ipcRenderer.invoke('plugin-window:hit-test-suspend', String(windowId), !!on),
    // 桌面层是 Progman 的子窗口，点进来不一定被激活 —— 需要键盘操作前主动要一次焦点
    focus: (windowId) => ipcRenderer.invoke('plugin-window:focus', String(windowId)),
    // 清单 contributes.windows[].accelerator 的注册通道：渲染层整份同步，
    // 主进程差量注册/注销（停用/卸载插件后自动失效）
    setHotkeys: (list) => ipcRenderer.invoke('plugin-window:set-hotkeys', list),
    getHotkeys: () => ipcRenderer.invoke('plugin-window:get-hotkeys'),
    // 事件：'moved' | 'closed'（返回取消订阅函数）
    on: (event, cb) => {
      const ch = 'plugin-window:' + String(event);
      const handler = (_e, payload) => { try { cb(payload); } catch { /* ignore */ } };
      ipcRenderer.on(ch, handler);
      return () => ipcRenderer.removeListener(ch, handler);
    },
  },

  // 桌面外壳（通用）：系统图标显隐 / 文件图标 / 打开路径
  desktopShell: {
    iconsVisible: () => ipcRenderer.invoke('desktop-shell:icons-visible'),
    setIconsVisible: (visible) => ipcRenderer.invoke('desktop-shell:set-icons-visible', visible !== false),
    fileIcon: (filePath, size) => ipcRenderer.invoke('desktop-shell:file-icon', String(filePath), size || 'normal'),
    openPath: (filePath) => ipcRenderer.invoke('desktop-shell:open-path', String(filePath)),
    // 删除 = 移到系统回收站（可还原），不做永久删除
    trash: (paths) => ipcRenderer.invoke('desktop-shell:trash', Array.isArray(paths) ? paths.map(String) : []),
    thumb: (filePath, size) => ipcRenderer.invoke('desktop-shell:thumb', String(filePath), size || 96),
    pickFolder: () => ipcRenderer.invoke('desktop-shell:pick-folder'),
    query: () => ipcRenderer.invoke('desktop-shell:query'),
  },

  // 宠物伴星（2026-10-28）：透明置顶宠物窗的生命周期、状态同步与穿透控制
  pet: {
    available: () => ipcRenderer.invoke('pet:available'),
    open: () => ipcRenderer.invoke('pet:open'),
    close: () => ipcRenderer.invoke('pet:close'),
    toggle: () => ipcRenderer.invoke('pet:toggle'),
    isOpen: () => ipcRenderer.invoke('pet:is-open'),
    // 宠物可以贴屏幕边（窗框空白在屏外）；开弹层前把整窗挪回可视区
    ensureInside: () => ipcRenderer.invoke('pet:ensure-inside'),
    // 方案 B：菜单/面板/输入条/气泡是独立小窗，由主进程按宠物位置摆放
    openPopup: (kind) => ipcRenderer.send('pet:popup-open', String(kind || '')),
    closePopup: (kind) => ipcRenderer.send('pet:popup-close', String(kind || '')),
    // 弹层渲染完第一帧再让主进程显示，避免先闪一个空白窗
    popupReady: (kind) => ipcRenderer.send('pet:popup-ready', String(kind || '')),
    // 弹层内部展开下拉（如输入条的智能体列表）时向上长高，底部锚点不动
    resizePopup: (kind, w, h) => ipcRenderer.send('pet:popup-resize', String(kind || ''), Number(w) || 0, Number(h) || 0),
    // 形象工坊：用户导入的 2D 形象（存在 userData/pet-packs，不随包分发）
    listPacks: () => ipcRenderer.invoke('pet:list-packs'),
    importPack: (payload) => ipcRenderer.invoke('pet:import-pack', payload || {}),
    readPackAsset: (id) => ipcRenderer.invoke('pet:read-pack-asset', String(id || '')),
    deletePack: (id) => ipcRenderer.invoke('pet:delete-pack', String(id || '')),
    // 弹层 → 宠物窗的动作命令（播放动作、换形象、缩放…）
    command: (cmd) => ipcRenderer.send('pet:command', cmd || {}),
    onCommand: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:cmd', h);
      return () => ipcRenderer.removeListener('pet:cmd', h);
    },
    // 主窗口 → 主进程 → 宠物窗：轻量任务视图（状态 / 标题 / 计数）
    sync: (payload) => ipcRenderer.send('pet:sync', payload || {}),
    // 设置变更（渲染器 / 形象 / 缩放）即时下发给宠物窗
    settings: (payload) => ipcRenderer.send('pet:settings', payload || {}),
    // 系统通知（完成 / 出错 / 等你输入）：主进程弹原生通知，点击前置主窗并跳会话
    notify: (payload) => ipcRenderer.send('pet:notify', payload || {}),
    // 通用「宠物说一句话」：插件（如桌面管理的待办提醒）让宠物弹气泡 + 响一声。
    // 宠物窗没开时返回 { ok:false, error:'pet-closed' }，调用方自行降级成本地提示。
    say: (payload) => ipcRenderer.invoke('pet:say', payload || {}),
    onSay: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:say', h);
      return () => ipcRenderer.removeListener('pet:say', h);
    },
    // 宠物窗刚加载完：主动要一次当前状态（主窗只在变化时推，重载后拿不到旧值）
    requestSync: () => ipcRenderer.send('pet:request-sync'),
    // 主窗侧订阅：宠物窗要数据时，把当前快照推一次
    onNeedSync: (cb) => {
      const h = () => cb();
      ipcRenderer.on('pet:need-sync', h);
      return () => ipcRenderer.removeListener('pet:need-sync', h);
    },
    // 宠物窗：指针命中宠物矩形时关穿透，离开时开穿透
    setInteractive: (on) => ipcRenderer.send('pet:set-interactive', !!on),
    // 宠物窗拖拽 = 移动窗口（渲染层只知道相对位移）
    moveBy: (dx, dy) => ipcRenderer.send('pet:move-by', Number(dx) || 0, Number(dy) || 0),
    // 沿屏幕底边踱步：{ on: true } 起走 / { on: false } 停下（位移由主进程算）
    walk: (payload) => ipcRenderer.send('pet:walk', payload || {}),
    // 代玩避让（2026-10-29）：进入/退出「缩到右下角」形态，渲染层据此缩放形象本体
    onDockState: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:dock-state', h);
      return () => ipcRenderer.removeListener('pet:dock-state', h);
    },
    // 3D 形象：选择 / 读取自定义 VRM；内置模型也从主进程读（打包版 file:// 不能 fetch）
    pickVrm: () => ipcRenderer.invoke('pet:pick-vrm'),
    readVrm: (filePath) => ipcRenderer.invoke('pet:read-vrm', filePath),
    readBuiltinVrm: (id) => ipcRenderer.invoke('pet:read-builtin-vrm', id || 'shino'),
    onWalkState: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:walk-state', h);
      return () => ipcRenderer.removeListener('pet:walk-state', h);
    },
    // 窗口可见 / 应用在前台：渲染层据此失焦降帧、隐藏即停渲染
    onWinState: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:win-state', h);
      return () => ipcRenderer.removeListener('pet:win-state', h);
    },
    // 宠物窗动作回传（点行跳会话等；P0 先留通道）
    action: (action) => ipcRenderer.send('pet:action', action || {}),
    onState: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:state', h);
      return () => ipcRenderer.removeListener('pet:state', h);
    },
    onSettings: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:settings', h);
      return () => ipcRenderer.removeListener('pet:settings', h);
    },
    // 主进程侧开关（托盘 / Alt+P）也要让设置页的开关跟着变
    onOpened: (cb) => {
      const h = () => cb();
      ipcRenderer.on('pet:opened', h);
      return () => ipcRenderer.removeListener('pet:opened', h);
    },
    onClosed: (cb) => {
      const h = () => cb();
      ipcRenderer.on('pet:closed', h);
      return () => ipcRenderer.removeListener('pet:closed', h);
    },
    onAction: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('pet:action', h);
      return () => ipcRenderer.removeListener('pet:action', h);
    },
  },

  // 桌面录屏（screen_record 工具执行端）：主进程 capturePage 定帧采样 + ffmpeg 编码 mp4
  // 主窗口当前会话上报（2026-10-29）：游戏窗点「交给智能体代玩」时，
  // 主进程缺省落到用户在主窗正在看的会话（游戏窗自己的 store 未必同步）。
  chatSession: {
    currentConv: (convId) => ipcRenderer.send('chat:current-conv', String(convId || '')),
  },

  // 笔记（docs/笔记功能方案-2026-11-14.md §4）：提醒通知点击 → 主窗跳 /notes 并定位
  notes: {
    onOpenRequest: (cb) => {
      const h = (_e, p) => cb(p || {});
      ipcRenderer.on('notes:open', h);
      return () => ipcRenderer.removeListener('notes:open', h);
    },
  },

  screenRecord: {
    // opts: { outPath, target?('task:<convId>'|''=主窗口), fps? } → { ok, recordId, outPath } | { ok:false, error }
    start: (opts) => ipcRenderer.invoke('screen-record:start', opts),
    // opts: { recordId } → { ok, outPath, durationMs, frames, bytes } | { ok:false, error }
    stop: (opts) => ipcRenderer.invoke('screen-record:stop', opts),
    // ★ 选区录屏（2026-10-26）：先指定选区所在显示器，下一次 getDisplayMedia 就抓这一块屏
    selectDisplay: (displayId) => ipcRenderer.invoke('screen-record:select-display', displayId),
    // ★ 直播录屏（2026-10-29）：下一次 getDisplayMedia 抓「本应用窗口」而不是整屏
    selectLiveWindow: () => ipcRenderer.invoke('screen-record:select-live-window'),
    // ★ 任务实录：下一次 getDisplayMedia 抓指定的窗口/屏幕源
    selectSource: (sourceId) => ipcRenderer.invoke('screen-record:select-source', sourceId),
    // 渲染层 MediaRecorder 产出的 webm 字节 → 落盘（能转 mp4 就转）：{ ok, file, ext } | { ok:false, error }
    saveBlob: (data, mime) => ipcRenderer.invoke('screen-record:save-blob', { data, mime }),
  },

  // 直播推流（2026-10-29）：webm 分片 → 主进程 ffmpeg → RTMP
  liveStream: {
    start: (opts) => ipcRenderer.invoke('live-stream:start', opts),
    chunk: (data) => ipcRenderer.send('live-stream:chunk', data),
    stop: () => ipcRenderer.invoke('live-stream:stop'),
    onStatus: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('live-stream:status', h);
      return () => ipcRenderer.removeListener('live-stream:status', h);
    },
  },

  // 直播工作区（2026-10-29）：可采集窗口/屏幕清单（主进程已排除本窗口）
  liveSources: {
    list: () => ipcRenderer.invoke('live:list-capture-sources'),
  },

  // 直播游戏画面（2026-10-29）：应用内浏览器当前页的 CDP 帧流（base64 JPEG）
  liveGame: {
    start: (opts) => ipcRenderer.invoke('live:game-start', opts),
    stop: () => ipcRenderer.invoke('live:game-stop'),
    onFrame: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('live:game-frame', h);
      return () => ipcRenderer.removeListener('live:game-frame', h);
    },
    onStatus: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('live:game-status', h);
      return () => ipcRenderer.removeListener('live:game-status', h);
    },
  },

  // 数据库
  db: {
    exec: (sql, params) => ipcRenderer.invoke('db:exec', sql, params),
    query: (sql, params) => ipcRenderer.invoke('db:query', sql, params),
  },

  // 文件系统
  fs: {
    readFile: (p) => ipcRenderer.invoke('fs:readFile', p),
    readFileBase64: (p) => ipcRenderer.invoke('fs:readFileBase64', p),
    writeFile: (p, content) => ipcRenderer.invoke('fs:writeFile', p, content),
    writeFileBase64: (p, b64) => ipcRenderer.invoke('fs:writeFileBase64', p, b64),
    exists: (p) => ipcRenderer.invoke('fs:exists', p),
    stat: (p) => ipcRenderer.invoke('fs:stat', p),
    homeDir: () => ipcRenderer.invoke('fs:homeDir'),
    mkdir: (p) => ipcRenderer.invoke('fs:mkdir', p),
    remove: (p) => ipcRenderer.invoke('fs:remove', p),
    readDir: (p) => ipcRenderer.invoke('fs:readDir', p),
    listDirEntries: (p) => ipcRenderer.invoke('fs:listDirEntries', p),
    // 带 size/mtime 的目录列举（SFTP 本地栏用）
    listDetailed: (p) => ipcRenderer.invoke('fs:listDetailed', p),
  },

  // Keyring
  keyring: {
    set: (key, value) => ipcRenderer.invoke('keyring:set', key, value),
    get: (key) => ipcRenderer.invoke('keyring:get', key),
    delete: (key) => ipcRenderer.invoke('keyring:delete', key),
  },

  // 原生对话框（选择目录 / 多选文件 / 保存）
  dialog: {
    showOpenDir: (options) => ipcRenderer.invoke('dialog:showOpenDir', options),
    // 多选文件（options 可选；返回绝对路径数组，取消返回 []）
    showOpenFiles: () => ipcRenderer.invoke('dialog:showOpenFiles'),
    // 系统保存框（媒体右键「另存为」）
    saveFile: (opts) => ipcRenderer.invoke('dialog:saveFile', opts),
  },

  // 文件路径解析：拖拽 / <input type=file> 得到的 File 转绝对路径（Electron 32+ 移除 File.path）
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },

  // 剪贴板
  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:readText'),
    writeText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
    // 写入图片（dataURL）——媒体预览右键「复制」用
    writeImage: (dataUrl) => ipcRenderer.invoke('clipboard:writeImage', dataUrl),
  },

  // 屏幕截图（框选）：invoke 挂起直到用户在框选窗确认（返回 { ok, dataUrl, width, height }）
  // 或取消（{ ok:false, cancelled:true }）。仅桌面端存在，渲染层据此决定是否显示截图按钮。
  screenshot: {
    capture: (opts) => ipcRenderer.invoke('screenshot:capture', opts),
    // 开新截图前先清理可能残留的旧会话（对未升级的主进程返回异常，调用处需静默）
    cancel: () => ipcRenderer.invoke('screenshot:cancel'),
    // 框选窗内「保存到本地」：主进程弹系统保存框并写 PNG，返回 { ok, path } | { ok:false, cancelled }
    save: (dataUrl) => ipcRenderer.invoke('snip:save', dataUrl),
    // 全局热键回调：可能来自任意前台应用，与主窗口按钮走同一条框选流程
    onHotkey: (callback) => {
      ipcRenderer.on('shortcut:screenshot', () => callback());
    },
    // 读取当前生效的热键（Electron accelerator 串，如 'Control+Alt+A'；空串=未注册/禁用）
    getAccelerator: () => ipcRenderer.invoke('shortcut:getScreenshot'),
    // 设置热键，返回 { ok, accelerator, error? }（被占用时 ok=false 并给出原因）
    setAccelerator: (accel) => ipcRenderer.invoke('shortcut:setScreenshot', accel),
    // ★ P1 贴图（2026-12-14）：贴图全局热键（把剪贴板图钉屏），读写同截图口径
    getPinAccelerator: () => ipcRenderer.invoke('shortcut:getPin'),
    setPinAccelerator: (accel) => ipcRenderer.invoke('shortcut:setPin', accel),
    // 贴图窗右键「问 AI」：主进程把该图 dataUrl 送回，渲染层塞进会话输入框
    onPinToChat: (callback) => {
      ipcRenderer.on('screenshot:pin-to-chat', (_e, info) => callback(info || {}));
    },
  },

  // AI 急停全局热键（computer-use 唯一安全阀）：★ 不可禁用，主进程对空值回退默认键
  panicHotkey: {
    // 读取当前生效的热键（Electron accelerator 串；主进程保证恒非空）
    get: () => ipcRenderer.invoke('shortcut:getPanic'),
    // 换键，返回 { ok, accelerator, error? }（被占用时 ok=false 并给出原因）
    set: (accel) => ipcRenderer.invoke('shortcut:setPanic', accel),
  },

  // 超级剪贴板（2026-10-29）：面板小窗 + 设置页共用。
  // 数据全在主进程（JSON + 图片资产），这里只做薄桥接，渲染层不碰文件系统。
  clipboardPanel: {
    list: () => ipcRenderer.invoke('clipboard:panel-list'),
    pin: (id) => ipcRenderer.invoke('clipboard:panel-pin', String(id || '')),
    remove: (id) => ipcRenderer.invoke('clipboard:panel-remove', String(id || '')),
    clear: () => ipcRenderer.invoke('clipboard:panel-clear'),
    // 写回系统剪贴板并收起面板（含富文本 HTML；图片/文件走各自格式）
    paste: (id) => ipcRenderer.invoke('clipboard:panel-paste', String(id || '')),
    // 只写纯文本（去掉富文本格式）
    plain: (id) => ipcRenderer.invoke('clipboard:panel-plain', String(id || '')),
    // 分组（2026-10-29）：分组定义与 item.groupId 同存 clipboard-history.json，删分组只解绑条目
    groupCreate: (name) => ipcRenderer.invoke('clipboard:panel-group-create', String(name || '')),
    groupRename: (id, name) => ipcRenderer.invoke('clipboard:panel-group-rename', String(id || ''), String(name || '')),
    groupRemove: (id) => ipcRenderer.invoke('clipboard:panel-group-remove', String(id || '')),
    setGroup: (id, groupId) => ipcRenderer.invoke('clipboard:panel-set-group', String(id || ''), String(groupId || '')),
    // 标签：主进程负责归一化（去 #、大小写不敏感去重、限 8 个 / 20 字）
    setTags: (id, tags) => ipcRenderer.invoke('clipboard:panel-set-tags', String(id || ''), Array.isArray(tags) ? tags.map(String) : []),
    // 单条快捷键：一键写回剪贴板并粘贴；冲突原因由主进程回传（与召唤键/截图/急停/其它条目）
    setHotkey: (id, accel) => ipcRenderer.invoke('clipboard:panel-set-hotkey', String(id || ''), String(accel || '')),
    // AI 处理：把条目内容 + 预设指令交给当前会话（主窗口切到 /chat 后由聊天输入区消费）
    aiAction: (id, action) => ipcRenderer.invoke('clipboard:panel-ai', String(id || ''), String(action || '')),
    // 多选合并：多条内容 → AI 合并整理（直接发送）/ 发送到会话（只填进输入框）
    aiMerge: (ids) => ipcRenderer.invoke('clipboard:panel-ai-merge', Array.isArray(ids) ? ids.map(String) : []),
    sendBatch: (ids) => ipcRenderer.invoke('clipboard:panel-send-batch', Array.isArray(ids) ? ids.map(String) : []),
    // 主窗口侧监听：收到 AI 请求 → 注入聊天输入区并发送
    onAiRequest: (callback) => {
      const h = (_e, payload) => callback(payload || {});
      ipcRenderer.on('clipboard:ai-request', h);
      return () => ipcRenderer.removeListener('clipboard:ai-request', h);
    },
    reveal: (id) => ipcRenderer.invoke('clipboard:panel-reveal', String(id || '')),
    // 图片/文件拖出：startDrag 必须在 dragstart 的同一用户手势里调用
    dragOut: (id) => ipcRenderer.invoke('clipboard:panel-drag-out', String(id || '')),
    hide: () => ipcRenderer.invoke('clipboard:panel-hide'),
    minimize: () => ipcRenderer.invoke('clipboard:panel-minimize'),
    toggle: () => ipcRenderer.invoke('clipboard:panel-toggle'),
    getBounds: () => ipcRenderer.invoke('clipboard:panel-get-bounds'),
    setBounds: (bounds) => ipcRenderer.send('clipboard:panel-set-bounds', bounds || {}),
    setPinned: (pinned) => ipcRenderer.invoke('clipboard:panel-set-pinned', !!pinned),
    getConfig: () => ipcRenderer.invoke('clipboard:panel-config'),
    // patch: { accelerator, capture:{text,image,file}, skipSensitive, maxItems }
    setConfig: (patch) => ipcRenderer.invoke('clipboard:panel-set-config', patch || {}),
    // 面板每次被召唤 + 历史变化时主动推送（面板隐藏时不刷新，省渲染）
    onShown: (callback) => {
      const h = () => callback();
      ipcRenderer.on('clipboard:shown', h);
      return () => ipcRenderer.removeListener('clipboard:shown', h);
    },
    onChanged: (callback) => {
      const h = () => callback();
      ipcRenderer.on('clipboard:changed', h);
      return () => ipcRenderer.removeListener('clipboard:changed', h);
    },
  },

  // 跨设备同步(2026-12-10,P0):设置页「剪贴板 → 跨设备同步」分区消费
  clipboardSync: {
    get: () => ipcRenderer.invoke('clipboard:sync-get'),
    // patch: { enabled, endpoint, pairToken, skipSensitive, deviceId, deviceName }
    set: (patch) => ipcRenderer.invoke('clipboard:sync-set', patch || {}),
    // 从本机后端取配对令牌(一键填充);对端场景由用户在对端 UI 查看后手动粘贴
    pair: () => ipcRenderer.invoke('clipboard:sync-pair'),
    resetToken: () => ipcRenderer.invoke('clipboard:sync-reset-token'),
    clear: () => ipcRenderer.invoke('clipboard:sync-clear'),
  },


  // 跨设备文件互传(2026-12-11,P1):互传页消费(接收落盘 + 条目拖出发送)
  transfer: {
    // bytes: Uint8Array(IPC 结构化克隆可直接传)
    save: (fileName, bytes) => ipcRenderer.invoke('transfer:save', { fileName, bytes }),
    dragOut: (filePath) => ipcRenderer.invoke('transfer:drag-out', filePath),
  },
  // Shell
  shell: {
    exec: (command, args, options) => ipcRenderer.invoke('shell:exec', command, args, options),
    openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
    showItemInFolder: (p) => ipcRenderer.invoke('shell:showItemInFolder', p),
  },


  // MCP
  mcp: {
    start: (command, args, env) => ipcRenderer.invoke('mcp:start', command, args, env),
    call: (childId, method, params) => ipcRenderer.invoke('mcp:call', childId, method, params),
    kill: (childId) => ipcRenderer.invoke('mcp:kill', childId),
  },

  // BrowserView：嵌入外部网页（多标签页，每个 tabId 对应独立 BrowserView）
  browserView: {
    // 浏览器下载目录：未设置时首次下载由应用内弹窗确认，确认后后续直接落盘
    getDownloadDir: () => ipcRenderer.invoke('browser-download:get-dir'),
    pickDownloadDir: () => ipcRenderer.invoke('browser-download:pick-dir'),
    clearDownloadDir: () => ipcRenderer.invoke('browser-download:clear-dir'),
    markDownloadDirUiReady: () => ipcRenderer.invoke('browser-download:ui-ready'),
    resolveDownloadDirPrompt: (requestId, dir) =>
      ipcRenderer.invoke('browser-download:resolve-dir-prompt', { requestId, dir }),
    onDownloadDirPrompt: (callback) => {
      const h = (_e, payload) => callback(payload);
      ipcRenderer.on('browser-download:dir-prompt', h);
      return () => ipcRenderer.removeListener('browser-download:dir-prompt', h);
    },
    onDownloadDirChanged: (callback) => {
      const h = (_e, dir) => callback(dir);
      ipcRenderer.on('browser-download:dir-changed', h);
      return () => ipcRenderer.removeListener('browser-download:dir-changed', h);
    },
    // ★ B5（2026-10-10）：查询桌面端支持哪些 action（单一真相源在主进程，
    //   渲染层据此推导映射，避免两份硬编码清单漂移 → "能力在、入口断"）。
    actions: () => ipcRenderer.invoke('browserView:actions'),
    createTab: (scope) => ipcRenderer.invoke('browserView:createTab', scope),
    listTabs: (scope) => ipcRenderer.invoke('browserView:listTabs', scope),
    closeTab: (tabId, fromUi) => ipcRenderer.invoke('browserView:closeTab', tabId, fromUi),
    // 关闭指定 scope 下的所有 tab（多会话隔离：切换会话/卸载 BrowserPanel 时调用，避免 tab 堆积）
    closeAllTabs: (scope, fromUi) => ipcRenderer.invoke('browserView:closeAllTabs', scope, fromUi),
    // 收尾自动收拾：关闭全部 agent 打开的 tab（agentOpened===true，用户手开的不动），返回 { closed: n }
    closeAgentTabs: () => ipcRenderer.invoke('browserView:closeAgentTabs'),
    // ★ 按**会话**关闭 agent 操作过的页面（「直连化」可见性契约）：桥档下渲染层不执行
    //   browser_* 工具 → 渲染层的 agentOpened 记账恒为空 → closeAgentTabs 关不掉东西。
    //   主进程按自己的 agentTouchedTabs 收口（不依赖渲染层）。
    closeConvTabs: (convId) => ipcRenderer.invoke('browserView:closeConvTabs', convId),
    // ★ P3-6 目标页锁定：页面对话任务开始时钉住"用户指的那一页"，任务期间不许换标签页。
    //   锁定语义与判定本体见 browser-target.cjs 的 createFlowPinRegistry / resolveTarget；
    //   这里只转发（幂等，任务异常结束时多调一次 unpin 也不会误伤别人）。
    pinTarget: (convId, flow, tabId) => ipcRenderer.invoke('browserView:pinTarget', convId, flow, tabId),
    unpinTarget: (convId, flow) => ipcRenderer.invoke('browserView:unpinTarget', convId, flow),
    // 显式移交（2026-10-29）：把游戏窗里这一页交给智能体代玩（见 main.cjs 的 browserView:handoff）
    handoff: (payload) => ipcRenderer.invoke('browserView:handoff', payload || {}),
    handoffRelease: (payload) => ipcRenderer.invoke('browserView:handoffRelease', payload || {}),
    getHandoff: () => ipcRenderer.invoke('browserView:getHandoff'),
    // 移交状态广播（on:true 开始 / on:false 收回或收尾），主窗宠物与游戏窗执行条共用
    onHandoff: (callback) => {
      const h = (_e, payload) => callback(payload);
      ipcRenderer.on('browserView:handoff', h);
      return () => ipcRenderer.removeListener('browserView:handoff', h);
    },
    activateTab: (tabId) => ipcRenderer.invoke('browserView:activateTab', tabId),
    // 截图当前页（用户从「更多」菜单触发）：落盘到图片目录，返回 { file }
    captureTab: (tabId) => ipcRenderer.invoke('browserView:captureTab', tabId),
    ensureActiveTab: (scope) => ipcRenderer.invoke('browserView:ensureActiveTab', scope),
    load: (tabId, url) => ipcRenderer.invoke('browserView:load', tabId, url),
    back: (tabId) => ipcRenderer.invoke('browserView:back', tabId),
    forward: (tabId) => ipcRenderer.invoke('browserView:forward', tabId),
    reload: (tabId, ignoreCache) => ipcRenderer.invoke('browserView:reload', tabId, ignoreCache),
    // 停止加载（刷新键在加载中变「✕」）
    stop: (tabId) => ipcRenderer.invoke('browserView:stop', tabId),
    // 清理缓存（只清 HTTP 缓存，登录态不动；语义边界见 main.cjs browser:clearCache）
    clearCache: (partition) => ipcRenderer.invoke('browser:clearCache', { partition }),
    // 页内查找（Chrome 同款 findInPage）：返回命中数与当前第几个
    findInPage: (tabId, text, opts) => ipcRenderer.invoke('browser:findInPage', tabId, text, opts),
    stopFind: (tabId) => ipcRenderer.invoke('browser:stopFind', tabId),
    // 右键菜单的剪贴板/全选（主进程 webContents 级实现，见 main.cjs browser:guestEdit）
    guestEdit: (tabId, op) => ipcRenderer.invoke('browser:guestEdit', tabId, op),
    resize: (tabId, x, y, width, height) => ipcRenderer.invoke('browserView:resize', tabId, x, y, width, height),
    hide: (tabId) => ipcRenderer.invoke('browserView:hide', tabId),
    getUrl: (tabId) => ipcRenderer.invoke('browserView:getUrl', tabId),
    canGoBack: (tabId) => ipcRenderer.invoke('browserView:canGoBack', tabId),
    canGoForward: (tabId) => ipcRenderer.invoke('browserView:canGoForward', tabId),
    setZoomFactor: (tabId, factor) => ipcRenderer.invoke('browserView:setZoomFactor', tabId, factor),
    getZoomFactor: (tabId) => ipcRenderer.invoke('browserView:getZoomFactor', tabId),
    setTheme: (tabId, theme) => ipcRenderer.invoke('browserView:setTheme', tabId, theme),
    action: (tabId, action, args) => ipcRenderer.invoke('browserView:action', tabId, action, args),
    // ★ 2026-10-23：任务收尾清编号层（主进程按自己的 tab 表逐个关，含已隐藏页面）
    highlightOffAll: () => ipcRenderer.invoke('browserView:highlightOffAll'),
    // ★ 2026-10-27：面板判定 pageAgent 已收工（45s 无动作）时告知主进程 —— 主进程据此清掉
    //   "最近有动作"的记账，最小化不再弹「浏览器任务运行中」（真有动作在途由 tabActionBusy 兜住）。
    agentIdle: () => ipcRenderer.send('browserView:agentIdle'),
    // 截图临时可见：非激活 webview 默认 visibility:hidden（省 CPU），截图前主进程临时点亮
    onCaptureVisible: (callback) => {
      const h = (_e, tabId, visible) => callback(tabId, visible);
      ipcRenderer.on('browser:wv:captureVisible', h);
      return () => ipcRenderer.removeListener('browser:wv:captureVisible', h);
    },
    // ★★★ 2026-10-11：所有 onXxx 改为**返回 unsubscribe 函数**。
    //   此前每个 onXxx 只 `ipcRenderer.on` 不注销 ⇒ 组件每次挂载都新增一份监听器
    //   ⇒ 实测 `MaxListenersExceededWarning: 11 browserView:tabCreated listeners added`
    //   ⇒ 内存泄漏 + 事件被旧回调重复消费（"一下开 5 个"类问题）。
    //   ★ 向后兼容：旧调用方忽略返回值照常工作（只是不注销）。
    onNavigated: (callback) => {
      const h = (_e, tabId, url) => callback(tabId, url);
      ipcRenderer.on('browserView:navigated', h);
      return () => ipcRenderer.removeListener('browserView:navigated', h);
    },
    // 页面 HTML 全屏广播（如 H5 游戏自带「全屏」按钮）：渲染层据此自动进入/退出「全屏实况」
    onHtmlFullscreen: (callback) => {
      const h = (_e, tabId, on) => callback(tabId, on);
      ipcRenderer.on('browserView:htmlFullscreen', h);
      return () => ipcRenderer.removeListener('browserView:htmlFullscreen', h);
    },
    // guest 持有键盘焦点时渲染层收不到按键：主进程把 Esc 原样转发，供全屏实况收起判断
    onHostEsc: (callback) => {
      const h = (_e, tabId) => callback(tabId);
      ipcRenderer.on('browserView:hostEsc', h);
      return () => ipcRenderer.removeListener('browserView:hostEsc', h);
    },
    // Chrome 化快捷键（2026-12-20）：主进程在 guest 上拦到按键后把**命令**转发过来，
    // 由 BrowserPanel 落到自己的标签表/scope（tabId 决定是哪个面板该响应，两实例不互抢）。
    onChromeShortcut: (callback) => {
      const h = (_e, tabId, cmd, detail) => callback(tabId, cmd, detail);
      ipcRenderer.on('browser:chromeShortcut', h);
      return () => ipcRenderer.removeListener('browser:chromeShortcut', h);
    },
    // 页内右键：主进程把 guest 的 context-menu 上下文（链接/图片/选区/可编辑态/坐标）转过来，
    // 由 BrowserPanel 用全局 .ctx-menu 基座渲染应用自己的右键菜单（对齐 Chrome + AI 入口）。
    onContextMenu: (callback) => {
      const h = (_e, tabId, ctx) => callback(tabId, ctx);
      ipcRenderer.on('browser:contextMenu', h);
      return () => ipcRenderer.removeListener('browser:contextMenu', h);
    },
    onLoaded: (callback) => {
      const h = (_e, tabId, url) => callback(tabId, url);
      ipcRenderer.on('browserView:loaded', h);
      return () => ipcRenderer.removeListener('browserView:loaded', h);
    },
    onCrashed: (callback) => {
      const h = (_e, tabId, reason) => callback(tabId, reason);
      ipcRenderer.on('browserView:crashed', h);
      return () => ipcRenderer.removeListener('browserView:crashed', h);
    },
    onLoadFailed: (callback) => {
      const h = (_e, tabId, error) => callback(tabId, error);
      ipcRenderer.on('browserView:loadFailed', h);
      return () => ipcRenderer.removeListener('browserView:loadFailed', h);
    },
    onTabActivated: (callback) => {
      const h = (_e, tabId) => callback(tabId);
      ipcRenderer.on('browserView:tabActivated', h);
      return () => ipcRenderer.removeListener('browserView:tabActivated', h);
    },
    // 主进程兜底自建 tab（ensureActiveTab 超时）时广播，渲染层补建 tab 壳，避免"导航黑洞"
    onTabCreated: (callback) => {
      // ★ 第 4 个参数 `background`（2026-10-15 后台标签页）：该页是**后台流**建的 ⇒ 渲染层不切过去。
      //   必须转发 —— 丢了它，两个 pageAgent 并行时用户正在看的页会被顶掉（验收口径 #2）。
      const h = (_e, tabId, url, scope, background) => callback(tabId, url, scope, background);
      ipcRenderer.on('browserView:tabCreated', h);
      return () => ipcRenderer.removeListener('browserView:tabCreated', h);
    },
    // tab 关闭广播（2026-10-09）：agent 关 tab / 收尾自动收拾 / closeAllTabs 时推送，渲染层幂等摘壳
    onTabClosed: (callback) => {
      const h = (_e, tabId) => callback(tabId);
      ipcRenderer.on('browserView:tabClosed', h);
      return () => ipcRenderer.removeListener('browserView:tabClosed', h);
    },
    // tab 休眠广播（2026-10-19）：内存回收不再关 tab，只销毁 guest 并保留壳与 url
    onTabSuspended: (callback) => {
      const h = (_e, tabId, url) => callback(tabId, url);
      ipcRenderer.on('browserView:tabSuspended', h);
      return () => ipcRenderer.removeListener('browserView:tabSuspended', h);
    },
    // tab 唤醒广播：agent 动作命中休眠 tab 时主进程请求渲染层重建 <webview>（不切可见）
    onTabResume: (callback) => {
      const h = (_e, tabId) => callback(tabId);
      ipcRenderer.on('browserView:tabResume', h);
      return () => ipcRenderer.removeListener('browserView:tabResume', h);
    },
    // 页面 title 变化推送，渲染层更新 tab 标题（真实网站名而非 URL）
    onTitleUpdated: (callback) => {
      const h = (_e, tabId, title) => callback(tabId, title);
      ipcRenderer.on('browserView:pageTitle', h);
      return () => ipcRenderer.removeListener('browserView:pageTitle', h);
    },
    // 渲染层重载完成后主进程通知"重认领"BrowserView（黑屏兜底，见 BrowserPanel onResync）
    onResync: (callback) => {
      const h = () => callback();
      ipcRenderer.on('browserView:resync', h);
      return () => ipcRenderer.removeListener('browserView:resync', h);
    },
    // Agent 虚拟鼠标广播：主进程在 browserView:action 完成后推送 guest 光标坐标（已按缩放换算）
    onCursor: (callback) => {
      const h = (_e, tabId, x, y, label, kind) => callback(tabId, x, y, label, kind);
      ipcRenderer.on('browserView:cursor', h);
      return () => ipcRenderer.removeListener('browserView:cursor', h);
    },
    // ★ 不提供 offAll()：BrowserPanel 可能**两个实例并存**（对话页 preview 面板 + /browser 独立页），
    //   一次性 removeAllListeners 会把另一实例的监听也清掉。故只暴露**精确的** unsubscribe
    //   （每个 onXxx 返回各自的 removeListener 闭包），由组件实例自己收集、卸载时逐个调用。
  },

  // webview 引擎：网页 window.open / target=_blank 统一转应用内新标签页
  onOpenTab: (callback) => {
    // scope：弹窗归属空间（preview/page），渲染层据此只让对应的面板接管，避免两边同时开 tab
    const h = (_e, url, scope) => callback(url, scope);
    ipcRenderer.on('browser:wv:openTab', h);
    return () => ipcRenderer.removeListener('browser:wv:openTab', h);
  },
  // webview 引擎：agent 首次 navigate 时主进程请求某 scope 的浏览器面板把 URL 作为当前页打开
  // （面板还停在主页/无 <webview> 时先由此建出 guest，浏览器才算真正"打开网址"）
  onForceOpen: (callback) => {
    const h = (_e, url, scope, tabId) => callback(url, scope, tabId);
    ipcRenderer.on('browser:wv:forceOpen', h);
    return () => ipcRenderer.removeListener('browser:wv:forceOpen', h);
  },

  // pageAgent 浏览器操作统一通道（IPC 直连 BrowserView，不依赖后端 Playwright）
  browser: {
    call: (action, args) => ipcRenderer.invoke('browser:call', action, args),
    // 引擎：'webview'（DOM 内嵌，浮层可覆盖）| 'browserview'（旧原生图层）
    engine: () => ipcRenderer.invoke('browser:engine'),
    setEngine: (engine) => ipcRenderer.invoke('browser:setEngine', engine),
    // webview 引擎：把 <webview> 的 guest webContentsId 注册到主进程
    wvRegister: (tabId, wcId, scope) => ipcRenderer.invoke('browser:wv:register', tabId, wcId, scope),
    wvUnregister: (tabId) => ipcRenderer.invoke('browser:wv:unregister', tabId),
    // 学习模式·视频课：对 VideoLessonPane 内嵌 webview 的播放器读控（固定模板脚本，见 main.cjs）
    learningVideoEval: (wcId, action, arg) => ipcRenderer.invoke('learning:video:eval', wcId, action, arg),
  },

  // 收藏夹：从本机 Chrome/Edge 只读导入（返回归一化书签树，id/合并由渲染层处理）
  bookmarks: {
    importChrome: () => ipcRenderer.invoke('bookmarks:importChrome'),
  },

  // 浏览器扩展（P1/P2）：安装/开关/卸载/打开扩展页面/商店白名单
  extensions: {
    list: () => ipcRenderer.invoke('ext:list'),
    mode: () => ipcRenderer.invoke('ext:mode'),
    installDir: () => ipcRenderer.invoke('ext:installDir'),
    installZip: () => ipcRenderer.invoke('ext:installZip'),
    toggle: (key, enabled) => ipcRenderer.invoke('ext:toggle', key, enabled),
    remove: (key) => ipcRenderer.invoke('ext:remove', key),
    openPage: (key, kind) => ipcRenderer.invoke('ext:openPage', key, kind),
    whitelist: () => ipcRenderer.invoke('ext:whitelist'),
    installStore: (idOrUrl) => ipcRenderer.invoke('ext:installStore', idOrUrl),
    update: () => ipcRenderer.invoke('ext:update'),
    actions: () => ipcRenderer.invoke('ext:actions'),
    actionClick: (key) => ipcRenderer.invoke('ext:actionClick', key),
    onActionUpdated: (callback) => {
      const handler = (_event, state) => callback(state);
      ipcRenderer.on('ext:action:updated', handler);
      return () => ipcRenderer.removeListener('ext:action:updated', handler);
    },
  },
});
