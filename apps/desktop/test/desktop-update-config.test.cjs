const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  DEFAULT_UPDATE_SERVER_URL,
  normalizeUpdateServerUrl,
  buildDesktopUpdateFeedUrl,
  resolveDesktopReleaseChannel,
  readUpdateServerOverride,
  writeUpdateServerOverride,
} = require('../desktop-update-config.cjs');
const { createDesktopUpdaterController } = require('../desktop-updater.cjs');

describe('桌面端在线更新配置', () => {
  test('构建链路把网络版/个人版/企业版渠道写进 edition.json', () => {
    const setEdition = fs.readFileSync(path.join(__dirname, '../scripts/set-edition.cjs'), 'utf8');
    const packageLocal = fs.readFileSync(path.join(__dirname, '../../../scripts/package-desktop-local.cjs'), 'utf8');
    const shellEdition = JSON.parse(fs.readFileSync(path.join(__dirname, '../edition.shell.json'), 'utf8'));
    const shellYml = fs.readFileSync(path.join(__dirname, '../electron-builder.shell.yml'), 'utf8');
    expectSource(setEdition, 'releaseChannel: RELEASE_CHANNEL');
    expectSource(packageLocal, "'local-personal' : 'local-enterprise'");
    assert.equal(shellEdition.releaseChannel, 'network');
    assert.match(shellYml, /desktop-update-config\.cjs/);
    assert.match(shellYml, /desktop-updater\.cjs/);
  });

  test('默认内置官方域名', () => {
    assert.equal(DEFAULT_UPDATE_SERVER_URL, 'https://vigorduovex.xyz');
    assert.equal(normalizeUpdateServerUrl(''), DEFAULT_UPDATE_SERVER_URL);
  });

  test('支持 IP + 端口 + URI，并允许省略 http 协议', () => {
    assert.equal(
      normalizeUpdateServerUrl('192.168.1.20:8080/yanzhi/updates/'),
      'http://192.168.1.20:8080/yanzhi/updates',
    );
    assert.equal(
      normalizeUpdateServerUrl('https://updates.example.com:9443/custom/path///'),
      'https://updates.example.com:9443/custom/path',
    );
  });

  test('普通域名省略协议时默认 https', () => {
    assert.equal(normalizeUpdateServerUrl('updates.example.com/base'), 'https://updates.example.com/base');
  });

  test('拒绝非 http(s)、账号密码和 query/hash', () => {
    assert.throws(() => normalizeUpdateServerUrl('ftp://example.com'), /http/);
    assert.throws(() => normalizeUpdateServerUrl('https://u:p@example.com'), /账号密码/);
    assert.throws(() => normalizeUpdateServerUrl('https://example.com/x?y=1'), /查询参数/);
    assert.throws(() => normalizeUpdateServerUrl('https://example.com/x#top'), /查询参数/);
  });

  test('升级接口 URL 保留 URI 前缀并隔离渠道', () => {
    assert.equal(
      buildDesktopUpdateFeedUrl('http://10.0.0.8:3000/custom/uri', 'local-personal'),
      'http://10.0.0.8:3000/custom/uri/api/desktop-updates/local-personal',
    );
    assert.equal(
      buildDesktopUpdateFeedUrl('https://updates.example.com/custom/api/desktop-updates', 'network'),
      'https://updates.example.com/custom/api/desktop-updates/network',
    );
    assert.equal(
      buildDesktopUpdateFeedUrl('https://updates.example.com/custom/api/desktop-updates/network', 'network'),
      'https://updates.example.com/custom/api/desktop-updates/network',
    );
  });

  test('渠道优先取 edition.json 固化值，并兼容运行态兜底', () => {
    assert.equal(resolveDesktopReleaseChannel({
      editionConfig: { releaseChannel: 'local-enterprise', edition: 'pro' },
      hasLocalBackend: true,
      env: {},
    }), 'local-enterprise');
    assert.equal(resolveDesktopReleaseChannel({
      editionConfig: { edition: 'pro' },
      hasLocalBackend: false,
      env: {},
    }), 'network');
    assert.equal(resolveDesktopReleaseChannel({
      editionConfig: { edition: 'pro', productMode: 'personal' },
      hasLocalBackend: true,
      env: {},
    }), 'local-personal');
    assert.equal(resolveDesktopReleaseChannel({
      editionConfig: { edition: 'pro' },
      hasLocalBackend: true,
      env: { YZ_LOCAL_FLAVOR: 'enterprise' },
    }), 'local-enterprise');
  });

  test('用户覆盖地址持久化并可恢复默认', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-update-config-'));
    const configPath = path.join(dir, 'desktop-update.json');
    try {
      assert.equal(readUpdateServerOverride(configPath), '');
      assert.equal(
        writeUpdateServerOverride(configPath, '10.1.2.3:9000/updates'),
        'http://10.1.2.3:9000/updates',
      );
      assert.equal(readUpdateServerOverride(configPath), 'http://10.1.2.3:9000/updates');
      writeUpdateServerOverride(configPath, '');
      assert.equal(readUpdateServerOverride(configPath), '');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

function expectSource(source, needle) {
  assert.ok(source.includes(needle), `构建脚本缺少升级渠道约束: ${needle}`);
}

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.feed = null;
    this.autoDownload = true;
    this.autoInstallOnAppQuit = true;
  }

  setFeedURL(options) {
    this.feed = options;
  }

  async checkForUpdates() {
    this.emit('checking-for-update');
    this.emit('update-available', {
      version: '0.1.2',
      releaseDate: '2026-12-21T00:00:00.000Z',
      releaseNotes: '修复若干问题',
    });
    return { updateInfo: { version: '0.1.2' } };
  }

  async downloadUpdate() {
    this.emit('download-progress', { percent: 50, transferred: 50, total: 100, bytesPerSecond: 10 });
    this.emit('update-downloaded', { version: '0.1.2' });
    return ['/tmp/update.exe'];
  }
}

describe('桌面端在线更新控制器', () => {
  test('手工检查上报渠道与新版本，下载终态可进入待安装', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-updater-controller-'));
    const fake = new FakeUpdater();
    const events = [];
    const dialogs = [];
    const controller = createDesktopUpdaterController({
      autoUpdater: fake,
      app: { isPackaged: true, getVersion: () => '0.1.1' },
      dialog: { showMessageBox: async (...args) => { dialogs.push(args); return { response: 1 }; } },
      configPath: path.join(dir, 'desktop-update.json'),
      editionConfig: { edition: 'pro', releaseChannel: 'local-personal' },
      hasLocalBackend: true,
      env: {},
      platform: 'win32',
      broadcast: (channel, state) => events.push({ channel, state }),
      getMainWindow: () => null,
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    });
    try {
      controller.initialize();
      assert.deepEqual(fake.feed, {
        provider: 'generic',
        url: 'https://vigorduovex.xyz/api/desktop-updates/local-personal',
      });
      assert.equal(fake.autoDownload, false);
      assert.equal(fake.autoInstallOnAppQuit, false);

      const checked = await controller.checkUpdate({ manual: true });
      assert.equal(checked.ok, true);
      assert.equal(checked.state.status, 'available');
      assert.equal(checked.state.update.version, '0.1.2');
      assert.equal(dialogs.length, 0, '手工检查由设置页展示结果，不应额外弹原生框');

      const downloaded = await controller.downloadUpdate({ promptOnDownloaded: false });
      assert.equal(downloaded.ok, true);
      assert.equal(downloaded.state.status, 'downloaded');
      assert.equal(downloaded.state.canInstall, true);
      assert.equal(dialogs.length, 0);

      const changed = controller.setServerUrl('10.0.0.8:8080/custom/uri');
      assert.equal(changed.ok, true);
      assert.equal(fake.feed.url, 'http://10.0.0.8:8080/custom/uri/api/desktop-updates/local-personal');
      assert.equal(changed.state.isCustomServer, true);
      assert.ok(events.some((x) => x.channel === 'desktop-updater:state'));
    } finally {
      controller.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
