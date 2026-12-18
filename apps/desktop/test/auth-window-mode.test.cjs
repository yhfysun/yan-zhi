const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = resolve(__dirname, '..');
const MAIN = readFileSync(resolve(ROOT, 'main.cjs'), 'utf8');
const PRELOAD = readFileSync(resolve(ROOT, 'preload.cjs'), 'utf8');
const APP = readFileSync(resolve(ROOT, 'src/App.vue'), 'utf8');

test('桌面登录/初始化页收成居中小窗，并跳过紧凑尺寸落盘', () => {
  assert.match(MAIN, /const AUTH_WIN_W = 500/);
  assert.match(MAIN, /const AUTH_WIN_H = 680/);
  assert.match(MAIN, /function setMainWindowAuthMode\(enabled\)/);
  assert.match(MAIN, /if \(authWindowMode\) return;\s*\/\/ 后台停靠/);
  assert.match(MAIN, /ipcMain\.handle\('window-set-auth-mode'/);
  assert.match(MAIN, /win\.setResizable\(false\)/);
  assert.match(MAIN, /win\.setMaximizable\(false\)/);
  assert.match(MAIN, /win\.setFullScreenable\(false\)/);
  assert.match(MAIN, /win\.setFullScreenable\(true\)/);
});

test('渲染层进入/离开登录页时同步窗口模式', () => {
  assert.match(PRELOAD, /setAuthWindowMode:\s*\(enabled\) => ipcRenderer\.invoke\('window-set-auth-mode'/);
  assert.match(APP, /const isAuthRoute = computed\(\(\) => route\.name === 'login' \|\| route\.name === 'setup'\)/);
  assert.match(APP, /electronAPI\?\.setAuthWindowMode\?\.\(true\)/);
  assert.match(APP, /yz-auth-window-compact/);
  assert.match(APP, /authWindowCompact\.value = compact/);
});
