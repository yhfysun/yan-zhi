/**
 * 桌面端在线更新控制器。
 *
 * 使用 electron-updater 的 generic provider，但 feed 指向言智自己的升级接口：
 *   <server>/api/desktop-updates/<channel>
 * 客户端根据 edition.json 固化渠道，避免个人版、企业版、网络版交叉升级。
 */
const {
  DEFAULT_UPDATE_SERVER_URL,
  buildDesktopUpdateFeedUrl,
  releaseChannelLabel,
  resolveDesktopReleaseChannel,
  resolveEffectiveUpdateServerUrl,
  writeUpdateServerOverride,
} = require('./desktop-update-config.cjs');

const AUTO_CHECK_DELAY_MS = 15 * 1000;
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function shortReleaseNotes(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.length > 1200 ? `${text.slice(0, 1197)}...` : text;
}

function safeErrorMessage(error) {
  const raw = error && error.message ? error.message : String(error || '');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 500) || '检查更新失败';
}

function createDesktopUpdaterController(deps) {
  const autoUpdater = deps.autoUpdater || null;
  const app = deps.app;
  const dialog = deps.dialog;
  const configPath = deps.configPath;
  const platform = deps.platform || process.platform;
  const env = deps.env || process.env;
  const log = deps.logger || console;
  const broadcast = typeof deps.broadcast === 'function' ? deps.broadcast : () => {};
  const getMainWindow = typeof deps.getMainWindow === 'function' ? deps.getMainWindow : () => null;
  const showUpdateNotice = typeof deps.showUpdateNotice === 'function' ? deps.showUpdateNotice : null;
  const onUpdateDetails = typeof deps.onUpdateDetails === 'function' ? deps.onUpdateDetails : null;
  const onUpdateFallback = typeof deps.onUpdateFallback === 'function' ? deps.onUpdateFallback : null;

  const isWin = platform === 'win32';
  const isMac = platform === 'darwin';
  // downloadMode:
  //   auto   = 下载 zip/exe 并自动安装（Windows 与 macOS 默认；macOS 失败会降级引导下载）
  //   manual = 仅弹更新提示卡片，主按钮引导用户到推广页下载 dmg（YZ_MAC_AUTO_UPDATE=0 可强制回退）
  //   unsupported = 平台不支持
  const macAuto = String(env.YZ_MAC_AUTO_UPDATE || '').trim() !== '0';
  const updateMode = deps.updateMode || (isWin ? 'auto' : isMac ? (macAuto ? 'auto' : 'manual') : 'unsupported');
  const autoUpdate = updateMode === 'auto';
  const supported = !!(autoUpdater && app && app.isPackaged && (isWin || isMac));
  const channel = resolveDesktopReleaseChannel({
    editionConfig: deps.editionConfig,
    hasLocalBackend: deps.hasLocalBackend,
    env,
  });
  const channelLabel = releaseChannelLabel(channel);

  let serverUrl = resolveEffectiveUpdateServerUrl(configPath, DEFAULT_UPDATE_SERVER_URL);
  let feedUrl = buildDesktopUpdateFeedUrl(serverUrl, channel);
  let status = supported ? 'idle' : 'disabled';
  let error = supported ? '' : ((isWin || isMac) ? '开发环境不执行在线更新' : '当前仅支持 Windows / macOS 桌面端在线更新');
  let checkedAt = 0;
  let updateInfo = null;
  let progress = null;
  let installPendingOnQuit = false;
  let activeCheckPromise = null;
  let activeDownloadPromise = null;
  let manualCheck = false;
  let promptOnDownloaded = false;
  let manualFallback = false;
  let autoCheckTimer = null;
  let autoCheckInterval = null;
  let disposed = false;
  const promptedVersions = new Set();
  const listeners = [];

  function refreshServerConfig() {
    serverUrl = resolveEffectiveUpdateServerUrl(configPath, DEFAULT_UPDATE_SERVER_URL);
    feedUrl = buildDesktopUpdateFeedUrl(serverUrl, channel);
  }

  function snapshot() {
    const version = updateInfo && updateInfo.version ? String(updateInfo.version) : '';
    return {
      supported,
      status,
      channel,
      channelLabel,
      downloadMode: updateMode,
      currentVersion: app && typeof app.getVersion === 'function' ? app.getVersion() : '',
      serverUrl,
      defaultServerUrl: DEFAULT_UPDATE_SERVER_URL,
      isCustomServer: serverUrl !== DEFAULT_UPDATE_SERVER_URL,
      feedUrl,
      update: version ? {
        version,
        releaseDate: String(updateInfo.releaseDate || ''),
        releaseNotes: shortReleaseNotes(updateInfo.releaseNotes),
      } : null,
      progress: progress ? {
        percent: Number(progress.percent) || 0,
        transferred: Number(progress.transferred) || 0,
        total: Number(progress.total) || 0,
        bytesPerSecond: Number(progress.bytesPerSecond) || 0,
      } : null,
      error: error || '',
      manualFallback,
      checkedAt,
      installPendingOnQuit,
      canCheck: supported && status !== 'checking' && status !== 'downloading',
      canDownload: supported && autoUpdate && status === 'available',
      canInstall: supported && autoUpdate && status === 'downloaded',
    };
  }

  function emitState() {
    if (disposed) return;
    try { broadcast('desktop-updater:state', snapshot()); } catch { /* ignore */ }
  }

  function setStatus(next, patch = {}) {
    status = next;
    if ('error' in patch) error = patch.error || '';
    if ('updateInfo' in patch) updateInfo = patch.updateInfo || null;
    if ('progress' in patch) progress = patch.progress || null;
    if ('checkedAt' in patch) checkedAt = patch.checkedAt || 0;
    if ('installPendingOnQuit' in patch) installPendingOnQuit = !!patch.installPendingOnQuit;
    emitState();
  }

  function configureUpdater() {
    refreshServerConfig();
    if (!supported) return;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.logger = {
      info: (...args) => { try { log.info('[updater]', ...args); } catch { /* ignore */ } },
      warn: (...args) => { try { log.warn('[updater]', ...args); } catch { /* ignore */ } },
      error: (...args) => { try { log.error('[updater]', ...args); } catch { /* ignore */ } },
      debug: (...args) => { try { log.debug && log.debug('[updater]', ...args); } catch { /* ignore */ } },
    };
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
  }

  function on(event, handler) {
    if (!autoUpdater || typeof autoUpdater.on !== 'function') return;
    autoUpdater.on(event, handler);
    listeners.push([event, handler]);
  }

  async function messageBox(options) {
    try {
      const owner = getMainWindow();
      if (owner && typeof owner.isDestroyed === 'function' && !owner.isDestroyed()) {
        return await dialog.showMessageBox(owner, options);
      }
      return await dialog.showMessageBox(options);
    } catch (e) {
      try { log.warn('[updater] 更新提示框打开失败:', safeErrorMessage(e)); } catch { /* ignore */ }
      return { response: 1 };
    }
  }

  async function noticeOrMessageBox(noticeOptions, messageOptions, fallbackActions) {
    if (showUpdateNotice) {
      try {
        const action = await showUpdateNotice(noticeOptions);
        if (action === 'primary' || action === 'secondary' || action === 'dismiss') return action;
      } catch (e) {
        try { log.warn('[updater] 应用内更新提示失败，回退系统对话框:', safeErrorMessage(e)); } catch { /* ignore */ }
      }
    }
    const result = await messageBox(messageOptions);
    return fallbackActions[result.response] || 'dismiss';
  }

  async function showAvailableDialog(info) {
    const version = String(info && info.version || '');
    if (!version || promptedVersions.has(version)) return;
    promptedVersions.add(version);
    const notes = shortReleaseNotes(info && info.releaseNotes);
    const primaryText = autoUpdate ? '下载更新' : '前往下载';
    const action = await noticeOrMessageBox(
      { title: '发现新版本', version, secondaryText: '稍后', primaryText, notes },
      {
        type: 'info',
        title: '发现新版本',
        message: `言智 ${version} 已发布`,
        detail: notes || (autoUpdate
          ? '新版本已经准备好，可以下载并在确认后安装。'
          : '新版本已发布，将前往下载页获取最新安装包。'),
        buttons: [primaryText, '稍后'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      },
      { 0: 'primary', 1: 'dismiss' },
    );
    if (action === 'primary') {
      if (autoUpdate) await downloadUpdate({ promptOnDownloaded: true });
      else if (onUpdateDetails) onUpdateDetails();
    } else if (action === 'secondary' && onUpdateDetails) onUpdateDetails();
  }

  async function showInstallDialog() {
    const version = updateInfo && updateInfo.version ? String(updateInfo.version) : '';
    const action = await noticeOrMessageBox(
      { title: '新版本已就绪', version, secondaryText: '查看详情', primaryText: '开始更新' },
      {
        type: 'info',
        title: '更新已下载',
        message: `言智 ${version || '新版本'} 已准备就绪`,
        detail: '现在重启会关闭当前窗口并安装更新；也可以退出时再安装。',
        buttons: ['立即重启安装', '退出时安装', '稍后'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      },
      { 0: 'primary', 1: 'secondary', 2: 'dismiss' },
    );
    if (action === 'primary') {
      installUpdate();
    } else if (action === 'secondary') {
      if (onUpdateDetails) onUpdateDetails();
      else {
        installPendingOnQuit = true;
        if (autoUpdater) autoUpdater.autoInstallOnAppQuit = true;
        emitState();
      }
    }
  }

  function fallbackToManual(reason, version) {
    if (!isMac || !autoUpdate) return;
    manualFallback = true;
    const message = safeErrorMessage(reason);
    try { log.warn('[updater] macOS 自动更新失败，回退引导下载:', message); } catch { /* ignore */ }
    try {
      if (onUpdateFallback) onUpdateFallback({ version: String(version || ''), error: message });
      else if (onUpdateDetails) onUpdateDetails();
    } catch (e) {
      try { log.warn('[updater] 回退引导下载打开失败:', safeErrorMessage(e)); } catch { /* ignore */ }
    }
    emitState();
  }

  async function checkUpdate(options = {}) {
    const manual = options.manual !== false;
    if (!supported) return { ok: false, state: snapshot(), error: error || '当前环境不支持在线更新' };
    if (status === 'downloading') return { ok: false, state: snapshot(), error: '更新正在下载，请稍候' };
    if (status === 'downloaded') return { ok: true, state: snapshot() };
    if (activeCheckPromise) {
      const state = await activeCheckPromise;
      return { ok: true, state };
    }

    manualCheck = manual;
    error = '';
    manualFallback = false;
    progress = null;
    installPendingOnQuit = false;
    if (autoUpdater) autoUpdater.autoInstallOnAppQuit = false;
    setStatus('checking', { updateInfo: null });

    activeCheckPromise = (async () => {
      try {
        const result = await autoUpdater.checkForUpdates();
        if (!result) {
          error = '当前环境未启用自动更新';
          setStatus('disabled', { error });
        } else if (status === 'checking') {
          // 极少数 provider 只返回结果不发事件，兜底落到“已是最新”。
          checkedAt = Date.now();
          setStatus('not-available', { checkedAt });
        }
        return snapshot();
      } catch (e) {
        error = safeErrorMessage(e);
        checkedAt = Date.now();
        setStatus('error', { error, checkedAt });
        return snapshot();
      } finally {
        manualCheck = false;
        activeCheckPromise = null;
      }
    })();

    const state = await activeCheckPromise;
    return { ok: state.status !== 'error' && state.status !== 'disabled', state, error: state.error };
  }

  async function downloadUpdate(options = {}) {
    if (!supported) return { ok: false, state: snapshot(), error: error || '当前环境不支持在线更新' };
    if (!autoUpdate) return { ok: false, state: snapshot(), error: '当前为引导下载模式，请前往下载页手动安装' };
    if (status === 'downloaded') return { ok: true, state: snapshot() };
    if (status !== 'available') return { ok: false, state: snapshot(), error: '当前没有可下载的更新' };
    if (activeDownloadPromise) {
      const state = await activeDownloadPromise;
      return { ok: true, state };
    }

    promptOnDownloaded = !!options.promptOnDownloaded;
    progress = { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 };
    setStatus('downloading', { progress });
    activeDownloadPromise = (async () => {
      try {
        await autoUpdater.downloadUpdate();
        if (status !== 'downloaded' && status !== 'error') {
          setStatus('downloaded', { checkedAt: Date.now(), progress: null });
        }
        return snapshot();
      } catch (e) {
        error = safeErrorMessage(e);
        setStatus('error', { error, checkedAt: Date.now(), progress: null });
        fallbackToManual(e, updateInfo && updateInfo.version);
        return snapshot();
      } finally {
        activeDownloadPromise = null;
      }
    })();

    const state = await activeDownloadPromise;
    return { ok: state.status === 'downloaded', state, error: state.error };
  }

  function installUpdate() {
    if (!supported) return { ok: false, state: snapshot(), error: error || '当前环境不支持在线更新' };
    if (!autoUpdate) return { ok: false, state: snapshot(), error: '当前为引导下载模式，请前往下载页手动安装' };
    if (status !== 'downloaded') return { ok: false, state: snapshot(), error: '更新尚未下载完成' };
    try {
      autoUpdater.quitAndInstall(false, true);
      return { ok: true, state: snapshot() };
    } catch (e) {
      error = safeErrorMessage(e);
      setStatus('error', { error, checkedAt: Date.now() });
      fallbackToManual(e, updateInfo && updateInfo.version);
      return { ok: false, state: snapshot(), error };
    }
  }

  function resetUpdateState(nextStatus = 'idle') {
    progress = null;
    updateInfo = null;
    installPendingOnQuit = false;
    manualFallback = false;
    error = '';
    checkedAt = 0;
    if (autoUpdater) autoUpdater.autoInstallOnAppQuit = false;
    configureUpdater();
    setStatus(nextStatus);
  }

  function setServerUrl(rawUrl) {
    try {
      const normalized = writeUpdateServerOverride(configPath, rawUrl);
      resetUpdateState('idle');
      return { ok: true, state: snapshot(), normalized };
    } catch (e) {
      error = safeErrorMessage(e);
      emitState();
      return { ok: false, state: snapshot(), error };
    }
  }

  function resetServerUrl() {
    try {
      writeUpdateServerOverride(configPath, '');
      resetUpdateState('idle');
      return { ok: true, state: snapshot() };
    } catch (e) {
      error = safeErrorMessage(e);
      emitState();
      return { ok: false, state: snapshot(), error };
    }
  }

  function initialize() {
    refreshServerConfig();
    configureUpdater();
    emitState();
    if (!supported || disposed) return;

    on('checking-for-update', () => {
      setStatus('checking', { error: '' });
    });
    on('update-not-available', () => {
      checkedAt = Date.now();
      setStatus('not-available', { error: '', updateInfo: null, progress: null, checkedAt });
    });
    on('update-available', (info) => {
      checkedAt = Date.now();
      setStatus('available', { error: '', updateInfo: info || {}, progress: null, checkedAt });
      if (!manualCheck) {
        void showAvailableDialog(info || {});
      }
    });
    on('download-progress', (info) => {
      progress = info || {};
      setStatus('downloading', { error: '', progress });
    });
    on('update-downloaded', (event) => {
      checkedAt = Date.now();
      updateInfo = {
        ...(updateInfo || {}),
        version: event && event.version ? event.version : (updateInfo && updateInfo.version),
        releaseDate: event && event.releaseDate ? event.releaseDate : (updateInfo && updateInfo.releaseDate),
        releaseNotes: event && event.releaseNotes ? event.releaseNotes : (updateInfo && updateInfo.releaseNotes),
      };
      setStatus('downloaded', { error: '', updateInfo, progress: null, checkedAt });
      if (promptOnDownloaded) {
        promptOnDownloaded = false;
        void showInstallDialog();
      }
    });
    on('error', (e) => {
      error = safeErrorMessage(e);
      checkedAt = Date.now();
      setStatus('error', { error, checkedAt });
    });

    autoCheckTimer = setTimeout(() => {
      if (!disposed) void checkUpdate({ manual: false });
    }, AUTO_CHECK_DELAY_MS);
    if (autoCheckTimer.unref) autoCheckTimer.unref();
    autoCheckInterval = setInterval(() => {
      if (!disposed) void checkUpdate({ manual: false });
    }, AUTO_CHECK_INTERVAL_MS);
    if (autoCheckInterval.unref) autoCheckInterval.unref();
  }

  function dispose() {
    disposed = true;
    if (autoCheckTimer) clearTimeout(autoCheckTimer);
    if (autoCheckInterval) clearInterval(autoCheckInterval);
    autoCheckTimer = null;
    autoCheckInterval = null;
    for (const [event, handler] of listeners) {
      try { autoUpdater?.removeListener?.(event, handler); } catch { /* ignore */ }
    }
    listeners.length = 0;
  }

  return {
    initialize,
    dispose,
    getState: snapshot,
    checkUpdate,
    downloadUpdate,
    installUpdate,
    setServerUrl,
    resetServerUrl,
  };
}

module.exports = {
  createDesktopUpdaterController,
  shortReleaseNotes,
  safeErrorMessage,
};
