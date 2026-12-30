/**
 * 桌面端「新版本已就绪」应用内提示卡片（双角色模块）。
 *
 * renderer/preload 角色：暴露 window.yzUpdateNotice.action(action)，
 *   让无边框提示卡片的按钮把动作回传给主进程。
 * main 角色：创建紧跟主窗口右下角的轻量悬浮卡片，替代系统原生
 *   dialog.showMessageBox —— 原生弹窗在系统深色/浅色主题下都显得突兀，
 *   应用内卡片能统一圆角、图标、主次按钮层次。
 *
 * 用同一个文件兼作 preload，避免再新增一个需登记进五份 electron-builder.yml
 * 的 .cjs（见 test/packaged-entry-modules.test.cjs 守门）。
 */
const electron = require('electron');
const path = require('node:path');

if (electron.ipcRenderer && electron.contextBridge && typeof electron.contextBridge.exposeInMainWorld === 'function') {
  electron.contextBridge.exposeInMainWorld('yzUpdateNotice', {
    action: (action) => electron.ipcRenderer.send('desktop-update-notice:action', String(action || 'dismiss')),
  });
} else {
  const NOTICE_WIDTH = 360;
  const NOTICE_HEIGHT = 114;
  const MARGIN = 20;
  const ACTION_CHANNEL = 'desktop-update-notice:action';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildUpdateNoticeHtml(options = {}) {
    const title = escapeHtml(options.title || '新版本已就绪');
    const version = escapeHtml(options.version || '');
    const primaryText = escapeHtml(options.primaryText || '开始更新');
    const secondaryText = escapeHtml(options.secondaryText || '查看详情');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; -webkit-font-smoothing: antialiased; }
  .card {
    width: 100%; height: 100%; padding: 12px 14px 14px;
    background: #ffffff; border: 1px solid rgba(15, 23, 42, 0.09); border-radius: 12px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.06);
    display: flex; flex-direction: column; justify-content: space-between; user-select: none;
  }
  .head { display: flex; align-items: center; gap: 9px; -webkit-app-region: drag; height: 28px; }
  .icon {
    width: 26px; height: 26px; flex: 0 0 26px; border-radius: 50%;
    background: #eaf3fb; color: #1e5b84; display: flex; align-items: center; justify-content: center;
  }
  .icon svg { width: 15px; height: 15px; }
  .label { flex: 1; font-size: 13.5px; font-weight: 600; color: #16212c; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0.1px; }
  .version { margin-left: 5px; font-weight: 600; }
  .close {
    -webkit-app-region: no-drag; width: 22px; height: 22px; flex: 0 0 22px;
    border: 0; border-radius: 6px; background: transparent; color: #8b98a5;
    font-size: 16px; line-height: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center;
  }
  .close:hover { background: #f1f5f9; color: #334155; }
  .actions { display: flex; gap: 8px; height: 34px; -webkit-app-region: no-drag; }
  button.act {
    height: 34px; border-radius: 8px; font-size: 12.5px; font-weight: 600;
    cursor: pointer; border: 1px solid transparent; transition: background 120ms ease, transform 80ms ease;
  }
  button.act:active { transform: translateY(1px); }
  .secondary { flex: 0 0 88px; background: #f1f5f9; color: #334155; border-color: #e6edf3; }
  .secondary:hover { background: #e7eef5; }
  .primary { flex: 1; background: #163f56; color: #ffffff; }
  .primary:hover { background: #1c4e6a; }
</style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div class="icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>
        </svg>
      </div>
      <div class="label">${title}<span class="version">${version}</span></div>
      <button class="close" data-action="dismiss" title="关闭" aria-label="关闭">&times;</button>
    </div>
    <div class="actions">
      <button class="act secondary" data-action="secondary">${secondaryText}</button>
      <button class="act primary" data-action="primary">${primaryText}</button>
    </div>
  </div>
  <script>
    document.querySelectorAll('[data-action]').forEach(function (el) {
      el.addEventListener('click', function () {
        window.yzUpdateNotice && window.yzUpdateNotice.action(el.getAttribute('data-action'));
      });
    });
  </script>
</body>
</html>`;
  }

  function resolveNoticeBounds(parentBounds, displayBounds, width = NOTICE_WIDTH, height = NOTICE_HEIGHT) {
    const workArea = displayBounds || parentBounds || { x: 0, y: 0, width: 1280, height: 720 };
    const anchor = parentBounds || workArea;
    const x = Math.min(
      Math.max(workArea.x + MARGIN, anchor.x + anchor.width - width - MARGIN),
      workArea.x + workArea.width - width - MARGIN,
    );
    const y = Math.min(
      Math.max(workArea.y + MARGIN, anchor.y + anchor.height - height - MARGIN),
      workArea.y + workArea.height - height - MARGIN,
    );
    return { x: Math.round(x), y: Math.round(y), width, height };
  }

  function createDesktopUpdateNotice(deps = {}) {
    const getMainWindow = typeof deps.getMainWindow === 'function' ? deps.getMainWindow : () => null;
    const screenApi = deps.screen || electron.screen;
    const BrowserWindowCtor = deps.BrowserWindow || electron.BrowserWindow;
    const ipc = deps.ipcMain || electron.ipcMain;
    let win = null;
    let activeResolve = null;
    let ipcRegistered = false;

    function settle(action) {
      if (!activeResolve) return;
      const done = activeResolve;
      activeResolve = null;
      close();
      done(action);
    }

    function close() {
      if (win && !win.isDestroyed()) {
        try { win.close(); } catch { /* ignore */ }
      }
      win = null;
    }

    function ensureIpc() {
      if (ipcRegistered || !ipc) return;
      ipcRegistered = true;
      ipc.on(ACTION_CHANNEL, (_event, action) => settle(String(action || 'dismiss')));
    }

    function show(options = {}) {
      ensureIpc();
      close();
      const parent = getMainWindow();
      const parentBounds = parent && typeof parent.getBounds === 'function' && !parent.isDestroyed()
        ? parent.getBounds() : null;
      let displayBounds = null;
      try {
        const center = parentBounds
          ? { x: parentBounds.x + parentBounds.width / 2, y: parentBounds.y + parentBounds.height / 2 }
          : null;
        displayBounds = screenApi && typeof screenApi.getDisplayMatching === 'function'
          ? screenApi.getDisplayMatching(center || { x: 0, y: 0 }).workArea
          : (screenApi && typeof screenApi.getPrimaryDisplay === 'function'
            ? screenApi.getPrimaryDisplay().workArea : null);
      } catch { /* 多屏/无显示器环境退回父窗口坐标 */ }
      const bounds = resolveNoticeBounds(parentBounds, displayBounds);

      win = new BrowserWindowCtor({
        ...bounds,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'desktop-update-notice.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });
      win.setMenuBarVisibility(false);
      win.on('closed', () => {
        win = null;
        if (activeResolve) settle('dismiss');
      });
      win.webContents.once('did-finish-load', () => {
        if (win && !win.isDestroyed()) win.show();
      });
      win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildUpdateNoticeHtml(options)));
      return new Promise((resolve) => { activeResolve = resolve; });
    }

    function dispose() {
      close();
      if (ipcRegistered && ipc) {
        try { ipc.removeAllListeners(ACTION_CHANNEL); } catch { /* ignore */ }
        ipcRegistered = false;
      }
    }

    return { show, close, dispose };
  }

  module.exports = {
    buildUpdateNoticeHtml,
    resolveNoticeBounds,
    createDesktopUpdateNotice,
    NOTICE_WIDTH,
    NOTICE_HEIGHT,
  };
}
