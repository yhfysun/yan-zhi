const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createDesktopUpdaterController } = require('../desktop-updater.cjs');

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.downloads = 0;
    this.installs = 0;
    this.feed = null;
  }
  setFeedURL(feed) { this.feed = feed; }
  async checkForUpdates() {
    this.emit('checking-for-update');
    this.emit('update-available', { version: '0.1.3', releaseNotes: '新功能' });
    return { updateInfo: { version: '0.1.3' } };
  }
  async downloadUpdate() {
    this.downloads += 1;
    this.emit('update-downloaded', { version: '0.1.3' });
    return ['/tmp/update.zip'];
  }
  quitAndInstall() { this.installs += 1; }
}

async function waitUntil(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('等待更新提示回调超时');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeController(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-updater-mac-'));
  const fake = new FakeUpdater();
  const dialogs = [];
  const controller = createDesktopUpdaterController({
    autoUpdater: fake,
    app: { isPackaged: true, getVersion: () => '0.1.2' },
    dialog: { showMessageBox: async (...args) => { dialogs.push(args); return { response: 1 }; } },
    configPath: path.join(dir, 'desktop-update.json'),
    editionConfig: { edition: 'pro', releaseChannel: 'desktop-pro' },
    hasLocalBackend: true,
    env: {},
    platform: 'darwin',
    broadcast: () => {},
    getMainWindow: () => null,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    ...overrides,
  });
  return {
    controller,
    fake,
    dialogs,
    cleanup: () => { controller.dispose(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

describe('macOS 更新提示卡片（B：引导下载回退模式）', () => {
  test('manual 模式：支持检查与弹卡片，但不提供自动下载/安装', () => {
    const { controller, cleanup } = makeController({ updateMode: 'manual' });
    try {
      const state = controller.getState();
      assert.equal(state.supported, true);
      assert.equal(state.downloadMode, 'manual');
      assert.equal(state.status, 'idle');
      assert.equal(state.error, '');
      assert.equal(state.canCheck, true);
      assert.equal(state.canDownload, false);
      assert.equal(state.canInstall, false);
      assert.equal(state.channel, 'desktop-pro');
    } finally {
      cleanup();
    }
  });

  test('发现新版本弹同款卡片，主按钮「前往下载」打开推广页而不触发 autoUpdater 下载', async () => {
    const notices = [];
    let details = 0;
    const { controller, fake, dialogs, cleanup } = makeController({
      updateMode: 'manual',
      showUpdateNotice: async (options) => {
        notices.push(options);
        return 'primary';
      },
      onUpdateDetails: () => { details += 1; },
    });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => notices.length >= 1);
      assert.equal(notices.length, 1, 'B 模式不自动下载，不应出现「新版本已就绪」第二张卡片');
      assert.equal(notices[0].title, '发现新版本');
      assert.equal(notices[0].version, '0.1.3');
      assert.equal(notices[0].primaryText, '前往下载');
      assert.equal(notices[0].secondaryText, '稍后');
      assert.equal(details, 1);
      assert.equal(fake.downloads, 0);
      assert.equal(fake.installs, 0);
      assert.equal(dialogs.length, 0);
    } finally {
      cleanup();
    }
  });

  test('manual 模式下 downloadUpdate / installUpdate 明确拒绝并提示手动安装', async () => {
    const { controller, fake, cleanup } = makeController({ updateMode: 'manual' });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      const dl = await controller.downloadUpdate();
      assert.equal(dl.ok, false);
      assert.match(dl.error, /引导下载模式/);
      const ins = controller.installUpdate();
      assert.equal(ins.ok, false);
      assert.match(ins.error, /引导下载模式/);
      assert.equal(fake.downloads, 0);
      assert.equal(fake.installs, 0);
    } finally {
      cleanup();
    }
  });

  test('Windows 默认仍为 auto 模式，下载完成后弹「新版本已就绪」并自动安装', async () => {
    const notices = [];
    const { controller, fake, cleanup } = makeController({
      platform: 'win32',
      editionConfig: { edition: 'pro', releaseChannel: 'local-enterprise' },
      showUpdateNotice: async (options) => {
        notices.push(options);
        return 'primary';
      },
    });
    try {
      controller.initialize();
      assert.equal(controller.getState().downloadMode, 'auto');
      assert.equal(controller.getState().canCheck, true);
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => notices.length >= 2 && fake.installs === 1);
      assert.equal(notices[0].primaryText, '下载更新');
      assert.equal(notices[1].title, '新版本已就绪');
      assert.equal(notices[1].primaryText, '开始更新');
    } finally {
      cleanup();
    }
  });

  test('非 Windows/macOS 平台禁用，文案同时列出两个平台', () => {
    const { controller, cleanup } = makeController({ platform: 'linux' });
    try {
      const state = controller.getState();
      assert.equal(state.supported, false);
      assert.equal(state.downloadMode, 'unsupported');
      assert.equal(state.status, 'disabled');
      assert.match(state.error, /Windows \/ macOS/);
    } finally {
      cleanup();
    }
  });
});

describe('macOS 自动更新（A：zip 下载 + Squirrel.Mac + 失败降级）', () => {
  test('darwin 默认 auto：弹「发现新版本」→ 下载 zip → 弹「新版本已就绪」→ 重启安装', async () => {
    const notices = [];
    const { controller, fake, cleanup } = makeController({
      showUpdateNotice: async (options) => {
        notices.push(options);
        return 'primary';
      },
    });
    try {
      const state = controller.getState();
      assert.equal(state.downloadMode, 'auto');
      assert.equal(state.canCheck, true);
      assert.equal(state.manualFallback, false);
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => notices.length >= 2 && fake.installs === 1);
      assert.equal(notices[0].primaryText, '下载更新');
      assert.equal(notices[1].title, '新版本已就绪');
      assert.equal(notices[1].version, '0.1.3');
      assert.equal(notices[1].primaryText, '开始更新');
      assert.equal(fake.downloads, 1);
      assert.equal(controller.getState().manualFallback, false);
    } finally {
      cleanup();
    }
  });

  test('macOS 下载失败时调用引导下载降级，保留真实错误并标记 manualFallback', async () => {
    const fallbacks = [];
    const { controller, fake, cleanup } = makeController({
      showUpdateNotice: async () => 'primary',
      onUpdateFallback: (payload) => { fallbacks.push(payload); },
    });
    fake.downloadUpdate = async () => { throw new Error('Squirrel.Mac signature mismatch'); };
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => fallbacks.length >= 1);
      assert.equal(fallbacks[0].version, '0.1.3');
      assert.match(fallbacks[0].error, /signature mismatch/);
      const state = controller.getState();
      assert.equal(state.status, 'error');
      assert.equal(state.manualFallback, true);
      assert.match(state.error, /signature mismatch/);
    } finally {
      cleanup();
    }
  });

  test('YZ_MAC_AUTO_UPDATE=0 可强制回退引导下载模式', () => {
    const { controller, cleanup } = makeController({ env: { YZ_MAC_AUTO_UPDATE: '0' } });
    try {
      assert.equal(controller.getState().downloadMode, 'manual');
      assert.equal(controller.getState().canDownload, false);
    } finally {
      cleanup();
    }
  });
});
