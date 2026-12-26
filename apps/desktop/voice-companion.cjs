'use strict';

const path = require('path');

const DEFAULT_WIDTH = 440;
const MIN_HEIGHT = 168;
const MAX_HEIGHT = 720;
const EDGE_MARGIN = 24;

function clampHeight(value) {
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(Number(value) || MIN_HEIGHT)));
}

function createVoiceCompanion(options = {}) {
  const BrowserWindow = options.BrowserWindow;
  const screen = options.screen;
  const htmlFile = options.htmlFile || path.join(__dirname, 'voice-companion.html');
  const preloadFile = options.preloadFile || path.join(__dirname, 'voice-companion-preload.cjs');
  const log = options.log || (() => {});
  if (!BrowserWindow) throw new Error('BrowserWindow is required');
  if (!screen || typeof screen.getPrimaryDisplay !== 'function') throw new Error('screen is required');

  let win = null;
  let loaded = false;
  let pendingHotkey = false;
  let pendingEvent = null;
  let height = 228;

  function targetDisplay() {
    try {
      if (typeof screen.getCursorScreenPoint === 'function' && typeof screen.getDisplayNearestPoint === 'function') {
        return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      }
    } catch { /* fall back to primary */ }
    return screen.getPrimaryDisplay();
  }

  function boundsFor(nextHeight) {
    const area = targetDisplay().workArea || targetDisplay().bounds || { x: 0, y: 0, width: 1280, height: 800 };
    const width = Math.min(DEFAULT_WIDTH, Math.max(320, area.width - 32));
    const h = Math.min(clampHeight(nextHeight), Math.max(MIN_HEIGHT, area.height - 32));
    return {
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + area.height - h - EDGE_MARGIN),
      width,
      height: h,
    };
  }

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;
    const initial = boundsFor(height);
    win = new BrowserWindow({
      ...initial,
      title: '言智语音电脑操控',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      type: 'toolbar',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
        preload: preloadFile,
      },
    });
    loaded = false;
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
    } catch { /* platform best effort */ }
    win.on('closed', () => {
      win = null;
      loaded = false;
      pendingHotkey = false;
      pendingEvent = null;
    });
    win.webContents.on('did-finish-load', () => {
      loaded = true;
      if (!win || win.isDestroyed()) return;
      try { win.showInactive(); } catch { /* ignore */ }
      if (pendingEvent) {
        const eventType = pendingEvent;
        pendingHotkey = false;
        pendingEvent = null;
        send(eventType, {});
      }
    });
    win.webContents.on('render-process-gone', () => {
      log('[voice-companion] renderer gone');
      hide();
    });
    win.loadFile(htmlFile).catch((err) => {
      log(`[voice-companion] load failed: ${String(err && err.message || err)}`);
    });
    return win;
  }

  function send(type, payload = {}) {
    if (!win || win.isDestroyed()) return false;
    try {
      win.webContents.send('voice:event', { type, ...payload });
      return true;
    } catch {
      return false;
    }
  }

  function openWithEvent(eventType) {
    const current = ensureWindow();
    if (!loaded) {
      pendingHotkey = true;
      pendingEvent = eventType;
      return { ok: true, pending: true };
    }
    height = clampHeight(height);
    const bounds = boundsFor(height);
    try {
      current.setBounds(bounds);
      current.showInactive();
    } catch { /* ignore */ }
    send(eventType, {});
    return { ok: true, pending: false };
  }

  function toggle() {
    return openWithEvent('voice:hotkey');
  }

  function pttDown() {
    return openWithEvent('voice:ptt-down');
  }

  function pttUp() {
    if (!win || win.isDestroyed()) return { ok: true };
    return { ok: send('voice:ptt-up', {}) };
  }

  function hide() {
    pendingHotkey = false;
    pendingEvent = null;
    if (!win || win.isDestroyed()) return { ok: true };
    send('voice:hide', {});
    try { win.hide(); } catch { /* ignore */ }
    return { ok: true };
  }

  function setHeight(value) {
    height = clampHeight(value);
    if (!win || win.isDestroyed()) return { ok: true, height };
    try {
      win.setBounds(boundsFor(height));
    } catch { /* ignore */ }
    return { ok: true, height };
  }

  function ownsWebContents(contents) {
    return !!win && !win.isDestroyed() && win.webContents === contents;
  }

  function dispose() {
    const current = win;
    win = null;
    loaded = false;
    pendingHotkey = false;
    pendingEvent = null;
    if (current && !current.isDestroyed()) {
      try { current.hide(); } catch { /* ignore */ }
      try { current.destroy(); } catch { /* ignore */ }
    }
  }

  function state() {
    return {
      exists: !!win && !win.isDestroyed(),
      visible: !!win && !win.isDestroyed() && (typeof win.isVisible === 'function' ? win.isVisible() : true),
      loaded,
      pendingHotkey,
      pendingEvent,
      height,
    };
  }

  return { toggle, pttDown, pttUp, hide, setHeight, send, ownsWebContents, dispose, state };
}

module.exports = {
  createVoiceCompanion,
  clampHeight,
  DEFAULT_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
};
