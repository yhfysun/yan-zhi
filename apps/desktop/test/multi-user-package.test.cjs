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

test('本地个人版与本地企业版使用独立应用身份和安装包名', () => {
  const LOCAL_PACKAGE = fs.readFileSync(path.join(ROOT, 'scripts', 'package-desktop-local.cjs'), 'utf8');
  const PROMO = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'public', 'promo', 'index.html'), 'utf8');
  assert.match(LOCAL_PACKAGE, /YZ_DESKTOP_FLAVOR\s*=\s*flavor/);
  assert.match(LOCAL_PACKAGE, /YZ_DEFAULT_LICENSE_EDITION/);
  assert.match(SET_EDITION, /productName:\s*'yan-zhi-personal'/);
  assert.match(SET_EDITION, /productName:\s*'yan-zhi-local-enterprise'/);
  assert.match(SET_EDITION, /apiPort:\s*3002/);
  assert.match(PROMO, /\/downloads\/yan-zhi-personal-Setup-0\.1\.1-x64\.exe/);
  assert.match(PROMO, /\/downloads\/yan-zhi-local-enterprise-Setup-0\.1\.1-x64\.exe/);
  assert.doesNotMatch(PROMO, /\/downloads\/yan-zhi-local-personal-Setup/);
});
