const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP = path.resolve(__dirname, '..');
const ROOT = path.resolve(DESKTOP, '..', '..');
const MAIN = fs.readFileSync(path.join(DESKTOP, 'main.cjs'), 'utf8');
const SET_EDITION = fs.readFileSync(path.join(DESKTOP, 'scripts', 'set-edition.cjs'), 'utf8');
const PACKAGE = fs.readFileSync(path.join(ROOT, 'scripts', 'package.cjs'), 'utf8');
const BUILD_ALL = fs.readFileSync(path.join(DESKTOP, 'scripts', 'build-all-editions.cjs'), 'utf8');
const ROOT_PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const DESKTOP_YMLS = ['electron-builder.full.yml', 'electron-builder.lite.yml'];

test('多用户发行配置随包固化，并由主进程注入后端', () => {
  assert.match(SET_EDITION, /authMode/);
  assert.match(SET_EDITION, /YZ_DEFAULT_AUTH_MODE/);
  assert.match(MAIN, /cfg\.authMode/);
  assert.match(MAIN, /function effectiveAuthMode/);
  assert.match(MAIN, /const mode = effectiveAuthMode\(\)/);
  assert.match(MAIN, /YZ_AUTH_MODE: mode/);
  // 体验账号只属于线上网络版：本地内嵌后端不种体验账号/体验空间
  assert.match(MAIN, /YZ_DEMO_ACCOUNTS: '0'/);
  assert.match(MAIN, /authModeLocked: editionDefaultAuthMode === 'multi'/);
});

test('打包入口支持显式多用户 Pro 包', () => {
  assert.match(PACKAGE, /--auth-mode/);
  assert.match(PACKAGE, /YZ_DEFAULT_AUTH_MODE/);
  assert.match(BUILD_ALL, /YZ_DEFAULT_AUTH_MODE/);
  assert.equal(
    ROOT_PKG.scripts['package:desktop:pro:multi'],
    'node scripts/package-desktop-pro.cjs --auth-mode=multi --name=pro-multi --yes',
  );
});

test('桌面正式打包默认固定为多用户', () => {
  assert.match(PACKAGE, /YZ_DEFAULT_AUTH_MODE \|\| 'multi'/);
  assert.match(BUILD_ALL, /YZ_DEFAULT_AUTH_MODE \|\| 'multi'/);
  assert.match(SET_EDITION, /YZ_DEFAULT_AUTH_MODE \|\| 'multi'/);
});

test('Windows 安装包文件名不追加档位或自定义用途后缀', () => {
  for (const name of DESKTOP_YMLS) {
    const source = fs.readFileSync(path.join(DESKTOP, name), 'utf8');
    assert.match(source, /artifactName: \$\{productName\}-Setup-\$\{version\}-\$\{arch\}\.\$\{ext\}/);
    assert.doesNotMatch(source, /artifactName:.*YZ_ARTIFACT_SUFFIX/);
  }
});

test('本地个人版与企业版统一为单一客户端身份，仅下载文件名区分', () => {
  const LOCAL_PACKAGE = fs.readFileSync(path.join(ROOT, 'scripts', 'package-desktop-local.cjs'), 'utf8');
  const ELECTRON_BUILD = fs.readFileSync(path.join(DESKTOP, 'scripts', 'electron-build.cjs'), 'utf8');
  const PROMO = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'public', 'promo', 'index.html'), 'utf8');
  // 入口仍按 flavor 固化运行期配置（productMode/authMode/license）与文件名用途后缀。
  assert.match(LOCAL_PACKAGE, /YZ_DESKTOP_FLAVOR\s*=\s*flavor/);
  assert.match(LOCAL_PACKAGE, /YZ_LOCAL_FLAVOR\s*=\s*flavor/);
  assert.match(LOCAL_PACKAGE, /YZ_DEFAULT_LICENSE_EDITION/);
  // ★ 单一客户端：set-edition 不再 mint 个人版/企业版各自的独立应用身份。
  assert.doesNotMatch(SET_EDITION, /productName:\s*'yan-zhi-personal'/);
  assert.doesNotMatch(SET_EDITION, /productName:\s*'yan-zhi-local-enterprise'/);
  assert.match(SET_EDITION, /const packageIdentity = modePackagePlan \? modePackagePlan\.identity : null/);
  // 区分只体现在下载文件名（electron-build 仅在 YZ_LOCAL_FLAVOR 下追加用途后缀，不改安装身份）。
  assert.match(ELECTRON_BUILD, /YZ_LOCAL_FLAVOR/);
  assert.match(ELECTRON_BUILD, /local-personal/);
  assert.match(ELECTRON_BUILD, /local-enterprise/);
  assert.match(ELECTRON_BUILD, /--config\.nsis\.artifactName=/);
  // promo 下载链必须与统一后的产物名一致。
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const v = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(PROMO, new RegExp(`/downloads/yan-zhi-Setup-${v}-x64-local-personal\\.exe`));
  assert.match(PROMO, new RegExp(`/downloads/yan-zhi-Setup-${v}-x64-local-enterprise\\.exe`));
  assert.doesNotMatch(PROMO, new RegExp(`/downloads/yan-zhi-personal-Setup-${v}-x64\\.exe`));
  assert.doesNotMatch(PROMO, new RegExp(`/downloads/yan-zhi-local-enterprise-Setup-${v}-x64\\.exe`));
});
