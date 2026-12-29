const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createVoiceCompanion, clampHeight } = require('../voice-companion.cjs');
const { startVoicePttListener, startVoiceDriveWatch } = require('../voice-ptt-listener.cjs');

class FakeWebContents extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
  }

  send(channel, payload) {
    this.sent.push([channel, payload]);
  }
}

class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
    this.webContents = new FakeWebContents();
    this.visible = false;
    this.destroyed = false;
    this.alwaysOnTop = null;
  }

  async loadFile(file) {
    this.loadedFile = file;
  }

  setAlwaysOnTop(value, level) {
    this.alwaysOnTop = { value, level };
  }

  setVisibleOnAllWorkspaces() {}

  showInactive() {
    this.visible = true;
  }

  hide() {
    this.visible = false;
  }

  isVisible() {
    return this.visible;
  }

  setBounds(bounds) {
    this.bounds = { ...bounds };
  }

  getBounds() {
    return { ...this.bounds };
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }
}

function createHarness() {
  const windows = [];
  const BrowserWindow = class extends FakeWindow {
    constructor(options) {
      super(options);
      windows.push(this);
    }
  };
  const screen = {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getCursorScreenPoint: () => ({ x: 200, y: 200 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  };
  const controller = createVoiceCompanion({
    BrowserWindow,
    screen,
    htmlFile: 'C:/tmp/voice-companion.html',
    preloadFile: 'C:/tmp/voice-companion-preload.cjs',
  });
  return { controller, windows };
}

test('voice companion is an inactive always-on-top toolbar that reuses one window', async () => {
  const h = createHarness();
  const first = h.controller.toggle();
  assert.equal(first.pending, true);
  assert.equal(h.windows.length, 1);
  const win = h.windows[0];
  assert.equal(win.options.focusable, false);
  assert.equal(win.options.skipTaskbar, true);
  assert.equal(win.options.alwaysOnTop, true);
  assert.equal(win.options.transparent, true);
  assert.equal(win.alwaysOnTop.level, 'screen-saver');
  assert.equal(win.visible, false, 'window stays hidden until its renderer is ready');

  win.webContents.emit('did-finish-load');
  assert.equal(win.visible, true);
  assert.deepEqual(win.webContents.sent[0], ['voice:event', { type: 'voice:hotkey' }]);

  const second = h.controller.toggle();
  assert.equal(second.pending, false);
  assert.equal(h.windows.length, 1);
  assert.deepEqual(win.webContents.sent[1], ['voice:event', { type: 'voice:hotkey' }]);
});

test('voice companion clamps height and anchors to the bottom of the active display', () => {
  assert.equal(clampHeight(10), 168);
  assert.equal(clampHeight(999), 720);
  const h = createHarness();
  h.controller.toggle();
  const win = h.windows[0];
  win.webContents.emit('did-finish-load');
  h.controller.setHeight(999);
  assert.equal(win.bounds.height, 720);
  assert.equal(win.bounds.y, 900 - 720 - 24);
  assert.equal(win.bounds.x, Math.round((1440 - 440) / 2));
});

test('hide emits a renderer cleanup event and releases visibility', () => {
  const h = createHarness();
  h.controller.toggle();
  const win = h.windows[0];
  win.webContents.emit('did-finish-load');
  h.controller.hide();
  assert.equal(win.visible, false);
  assert.deepEqual(win.webContents.sent.at(-1), ['voice:event', { type: 'voice:hide' }]);
});

test('push-to-talk uses key-down and key-up events through the same companion window', () => {
  const h = createHarness();
  h.controller.pttDown();
  const win = h.windows[0];
  win.webContents.emit('did-finish-load');
  assert.deepEqual(win.webContents.sent[0], ['voice:event', { type: 'voice:ptt-down' }]);
  h.controller.pttUp();
  assert.deepEqual(win.webContents.sent[1], ['voice:event', { type: 'voice:ptt-up' }]);
  assert.equal(h.windows.length, 1);
});

test('Windows push-to-talk listener emits held and released transitions', () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.exitCode = null;
  child.kill = () => { child.exitCode = 0; };
  const spawnCalls = [];
  const events = [];
  const handle = startVoicePttListener({
    allowNonWindows: true,
    spawnFn: (...args) => { spawnCalls.push(args); return child; },
    onDown: () => events.push('down'),
    onUp: () => events.push('up'),
    logger: { warn() {} },
  });
  assert.ok(handle);
  assert.equal(spawnCalls[0][0], 'powershell.exe');
  child.stdout.emit('data', Buffer.from('down\r\nup\r\n'));
  assert.deepEqual(events, ['down', 'up']);
  assert.equal(handle.isRunning(), true);
  handle.stop();
  assert.equal(handle.isRunning(), false);
});

test('Drive takeover watcher notifies once on real user input and can be stopped', () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.exitCode = null;
  child.kill = () => { child.exitCode = 0; };
  const events = [];
  const handle = startVoiceDriveWatch({
    allowNonWindows: true,
    spawnFn: () => child,
    onTakeover: (source) => events.push(source),
    logger: { warn() {} },
  });
  assert.ok(handle);
  child.stdout.emit('data', Buffer.from('ignored\r\nuser-input-mouse\r\nuser-input-keyboard\r\n'));
  assert.deepEqual(events, ['user-input-mouse']);
  handle.stop();
  assert.equal(handle.isRunning(), false);
});

test('voice companion assets enter every desktop package that loads main.cjs', () => {
  const desktopDir = path.resolve(__dirname, '..');
  const required = [
    'voice-companion.cjs',
    'voice-companion.html',
    'voice-companion.js',
    'voice-companion-preload.cjs',
    'voice-ptt-listener.cjs',
  ];
  const packages = [
    'electron-builder.full.yml',
    'electron-builder.lite.yml',
    'electron-builder.mac.yml',
    'electron-builder.slim.yml',
    'electron-builder.shell.yml',
  ];
  for (const name of packages) {
    const source = fs.readFileSync(path.join(desktopDir, name), 'utf8');
    for (const file of required) {
      assert.match(source, new RegExp(`- ${file.replace(/[.]/g, '\\.')}`), `${name} missing ${file}`);
    }
  }
});

test('voice companion exposes automation draft saving in its result panel', () => {
  const desktopDir = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(desktopDir, 'voice-companion.html'), 'utf8');
  const preload = fs.readFileSync(path.join(desktopDir, 'voice-companion-preload.cjs'), 'utf8');
  const renderer = fs.readFileSync(path.join(desktopDir, 'voice-companion.js'), 'utf8');
  assert.match(html, /id="saveDraftBtn"/);
  assert.match(preload, /saveDraft:/);
  assert.match(renderer, /saveCurrentDraft/);
  assert.match(renderer, /bootstrap\.allowDrive/);
});
