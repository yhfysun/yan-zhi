const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  buildUpdateNoticeHtml,
  resolveNoticeBounds,
  createDesktopUpdateNotice,
  NOTICE_WIDTH,
  NOTICE_HEIGHT,
} = require('../desktop-update-notice.cjs');
const { createDesktopUpdaterController } = require('../desktop-updater.cjs');

describe('桌面端应用内更新提示卡片', () => {
  test('卡片呈现「新版本已就绪 + 版本号 + 查看详情/开始更新」层次', () => {
    const html = buildUpdateNoticeHtml({
      title: '新版本已就绪',
      version: '0.1.3',
      secondaryText: '查看详情',
      primaryText: '开始更新',
    });
    assert.match(html, /新版本已就绪<span class="version">0\.1\.3<\/span>/);
    assert.match(html, /data-action="secondary"[^>]*>查看详情<\/button>/);
    assert.match(html, /data-action="primary"[^>]*>开始更新<\/button>/);
    assert.match(html, /data-action="dismiss"/);
    assert.match(html, /yzUpdateNotice\.action/);
    assert.match(html, /border-radius: 12px/);
    assert.doesNotMatch(html, /https?:\/\//);
  });

  test('版本号与文案做 HTML 转义，防更新源注入', () => {
    const html = buildUpdateNoticeHtml({
      title: '<img src=x onerror=alert(1)>',
      version: '0.1.3" onclick="alert(2)',
    });
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /onclick="alert\(2\)"/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /&quot; onclick=&quot;alert\(2\)/);
  });

  test('卡片贴在父窗口右下角，且被显示工作区裁剪不会出现到屏幕外', () => {
    const parent = { x: 100, y: 80, width: 1024, height: 700 };
    const display = { x: 0, y: 0, width: 1440, height: 900 };
    assert.deepEqual(resolveNoticeBounds(parent, display), {
      x: 100 + 1024 - NOTICE_WIDTH - 20,
      y: 80 + 700 - NOTICE_HEIGHT - 20,
      width: NOTICE_WIDTH,
      height: NOTICE_HEIGHT,
    });
    const tiny = { x: 0, y: 0, width: 200, height: 100 };
    const clamped = resolveNoticeBounds(tiny, display);
    assert.equal(clamped.x, 20);
    assert.equal(clamped.y, 20);
  });

  test('点击主按钮回传 primary 并关闭卡片，无按钮点击时关闭回传 dismiss', async () => {
    const ipcMain = new EventEmitter();
    const created = [];
    class FakeWindow extends EventEmitter {
      constructor(options) {
        super();
        this.options = options;
        this.isDestroyed = () => false;
        this.setMenuBarVisibility = () => {};
        this.webContents = new EventEmitter();
        this.close = () => { this.closed = true; this.emit('closed'); };
        this.loadURL = (url) => {
          this.loadedUrl = url;
          this.webContents.emit('did-finish-load');
        };
        this.show = () => { this.shown = true; };
        created.push(this);
      }
    }
    const notice = createDesktopUpdateNotice({
      BrowserWindow: FakeWindow,
      ipcMain,
      screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
      getMainWindow: () => ({ getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), isDestroyed: () => false }),
    });
    try {
      const pending = notice.show({ title: '新版本已就绪', version: '0.1.3', primaryText: '开始更新' });
      assert.equal(created.length, 1);
      assert.equal(created[0].shown, true);
      assert.equal(created[0].options.frame, false);
      assert.ok(created[0].options.alwaysOnTop);
      assert.match(created[0].loadedUrl, /data:text\/html;charset=utf-8,/);
      assert.match(decodeURIComponent(created[0].loadedUrl), /新版本已就绪/);
      ipcMain.emit('desktop-update-notice:action', {}, 'primary');
      assert.equal(await pending, 'primary');
      assert.equal(created[0].closed, true);

      const pending2 = notice.show({ title: '新版本已就绪', version: '0.1.3' });
      created[1].emit('closed');
      assert.equal(await pending2, 'dismiss');
    } finally {
      notice.dispose();
    }
  });
});

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.installed = 0;
  }
  setFeedURL() {}
  async checkForUpdates() {
    this.emit('checking-for-update');
    this.emit('update-available', { version: '0.1.3', releaseNotes: '新版本' });
    return { updateInfo: { version: '0.1.3' } };
  }
  async downloadUpdate() {
    this.emit('update-downloaded', { version: '0.1.3' });
    return ['/tmp/update.exe'];
  }
  quitAndInstall() { this.installed += 1; }
}

async function waitUntil(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('等待更新提示回调超时');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeController(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-updater-notice-'));
  const fake = new FakeUpdater();
  const dialogs = [];
  const controller = createDesktopUpdaterController({
    autoUpdater: fake,
    app: { isPackaged: true, getVersion: () => '0.1.2' },
    dialog: { showMessageBox: async (...args) => { dialogs.push(args); return { response: 1 }; } },
    configPath: path.join(dir, 'desktop-update.json'),
    editionConfig: { edition: 'pro', releaseChannel: 'local-personal' },
    hasLocalBackend: true,
    env: {},
    platform: 'win32',
    broadcast: () => {},
    getMainWindow: () => null,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    ...overrides,
  });
  return { controller, fake, dialogs, cleanup: () => { controller.dispose(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

describe('更新控制器接入应用内卡片', () => {
  test('自动检查发现新版本 → 卡片主按钮触发下载；下载完成后的卡片文案为「新版本已就绪」', async () => {
    const notices = [];
    let details = 0;
    const { controller, fake, dialogs, cleanup } = makeController({
      showUpdateNotice: async (options) => {
        notices.push(options);
        return 'primary';
      },
      onUpdateDetails: () => { details += 1; },
    });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => notices.length >= 2 && fake.installed === 1);
      assert.equal(notices.length, 2);
      assert.equal(notices[0].title, '发现新版本');
      assert.equal(notices[0].version, '0.1.3');
      assert.equal(notices[0].primaryText, '下载更新');
      // 自动下载完成后 promptOnDownloaded=true 会再弹就绪卡片
      assert.equal(notices.length, 2);
      assert.equal(notices[1].title, '新版本已就绪');
      assert.equal(notices[1].secondaryText, '查看详情');
      assert.equal(notices[1].primaryText, '开始更新');
      assert.equal(fake.installed, 1);
      assert.equal(dialogs.length, 0);
      assert.equal(details, 0);
    } finally {
      cleanup();
    }
  });

  test('「查看详情」打开详情链接而非下载安装', async () => {
    let details = 0;
    const notices = [];
    const { controller, fake, cleanup } = makeController({
      showUpdateNotice: async (options) => {
        notices.push(options);
        return 'secondary';
      },
      onUpdateDetails: () => { details += 1; },
    });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => details === 1);
      assert.equal(notices.length, 1);
      assert.equal(notices[0].title, '发现新版本');
      assert.equal(fake.installed, 0);
    } finally {
      cleanup();
    }
  });

  test('下载完成后「关闭」不安装更新', async () => {
    const actions = ['primary', 'dismiss'];
    const notices = [];
    const { controller, fake, cleanup } = makeController({
      showUpdateNotice: async (options) => {
        notices.push(options);
        return actions.shift() || 'dismiss';
      },
    });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => notices.length >= 2);
      assert.equal(notices[1].title, '新版本已就绪');
      assert.equal(fake.installed, 0);
      assert.equal(controller.getState().installPendingOnQuit, false);
    } finally {
      cleanup();
    }
  });

  test('应用内卡片异常时回退原生对话框，不吞掉更新提示', async () => {
    const { controller, dialogs, cleanup } = makeController({
      showUpdateNotice: async () => { throw new Error('notice window failed'); },
    });
    try {
      controller.initialize();
      await controller.checkUpdate({ manual: false });
      await waitUntil(() => dialogs.length >= 1);
      const options = dialogs[0].find((a) => a && a.title);
      assert.equal(options.title, '发现新版本');
    } finally {
      cleanup();
    }
  });
});
