/**
 * Web 前端资源布局守门。
 *
 * 完整版只保留 resources/server/web-dist 一份：
 *  · Electron 窗口直接 loadFile 这份本地目录；
 *  · 本机后端也 express.static 同一份目录，供局域网/移动端访问。
 *
 * 轻量壳主工作台从远程加载，安装包里只保留远控辅助页的 shell-dist。
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP = path.resolve(__dirname, '..');
const MAIN = fs.readFileSync(path.join(DESKTOP, 'main.cjs'), 'utf8');
const FULL = fs.readFileSync(path.join(DESKTOP, 'electron-builder.full.yml'), 'utf8');
const LITE = fs.readFileSync(path.join(DESKTOP, 'electron-builder.lite.yml'), 'utf8');
const MAC = fs.readFileSync(path.join(DESKTOP, 'electron-builder.mac.yml'), 'utf8');
const SHELL = fs.readFileSync(path.join(DESKTOP, 'electron-builder.shell.yml'), 'utf8');

function ymlFilesSection(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^files:\s*$/.test(line));
  assert.notEqual(start, -1, '缺少 files: 段');
  const items = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[A-Za-z_]/.test(line)) break;
    const match = line.match(/^\s*-\s+(.+?)\s*$/);
    if (match && !match[1].startsWith('#')) items.push(match[1].replace(/^['"]|['"]$/g, ''));
  }
  return items;
}

describe('web-dist 单一副本', () => {
  test('完整版优先解析 resources/server/web-dist', () => {
    const { resolveWebDistDir } = require('../web-dist.cjs');
    const resourcesPath = path.resolve('C:/Program Files/yan-zhi/resources');
    const external = path.join(resourcesPath, 'server', 'web-dist');
    const resolved = resolveWebDistDir({
      isPackaged: true,
      mainDir: path.join(resourcesPath, 'app.asar'),
      resourcesPath,
      existsSync: (file) => file === path.join(external, 'index.html'),
    });
    assert.equal(resolved, external);
  });

  test('轻量壳没有外部 web-dist 时回退 app.asar/dist', () => {
    const { resolveWebDistDir } = require('../web-dist.cjs');
    const mainDir = path.resolve('C:/Program Files/yan-zhi/resources/app.asar');
    const resolved = resolveWebDistDir({
      isPackaged: true,
      mainDir,
      resourcesPath: path.dirname(mainDir),
      existsSync: () => false,
    });
    assert.equal(resolved, path.join(mainDir, 'dist'));
  });

  test('开发态不被陈旧 resources/server/web-dist 劫持', () => {
    const { resolveWebDistDir } = require('../web-dist.cjs');
    const mainDir = path.resolve('C:/repo/apps/desktop');
    const resolved = resolveWebDistDir({
      isPackaged: false,
      mainDir,
      resourcesPath: path.resolve('C:/stale/resources'),
      existsSync: () => true,
    });
    assert.equal(resolved, path.join(mainDir, 'dist'));
  });

  test('main.cjs 的所有页面加载都统一走 WEB_DIST_DIR', () => {
    assert.match(MAIN, /resolveWebDistDir/);
    assert.match(MAIN, /const WEB_DIST_DIR = resolveWebDistDir/);
    assert.doesNotMatch(MAIN, /path\.join\(__dirname,\s*['"]dist['"]/);
  });

  test('full/lite/mac/shell 都不把整份 dist 打进 app.asar，壳包只保留辅助页', () => {
    for (const source of [FULL, LITE, MAC]) {
      assert.equal(ymlFilesSection(source).includes('dist/**/*'), false);
      assert.match(source, /from:\s*dist\s*\n\s*to:\s*server\/web-dist/);
    }
    assert.equal(ymlFilesSection(SHELL).includes('dist/**/*'), false);
    assert.equal(ymlFilesSection(SHELL).includes('shell-dist/**/*'), true);
  });

  test('web-dist.cjs 在四份打包配置 source 文件清单中都登记', () => {
    for (const source of [FULL, LITE, MAC, SHELL]) {
      assert.equal(ymlFilesSection(source).includes('web-dist.cjs'), true);
    }
  });
});
