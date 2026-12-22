const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { findResourcesDir } = require('../../../scripts/verify-edition-contents.cjs');

test('macOS 模式包可在 mac-arm64 平台子目录下找到 .app 资源', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-edition-contents-'));
  try {
    const resources = path.join(
      root,
      'rpa',
      '0.1.1',
      'mac-arm64',
      'yan-zhi-rpa.app',
      'Contents',
      'Resources',
    );
    fs.mkdirSync(resources, { recursive: true });
    assert.equal(findResourcesDir(root, 'rpa'), resources);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('macOS .app 直接位于版本目录时仍兼容', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-edition-contents-'));
  try {
    const resources = path.join(root, 'shop', '0.1.1', 'yan-zhi-shop.app', 'Contents', 'Resources');
    fs.mkdirSync(resources, { recursive: true });
    assert.equal(findResourcesDir(root, 'shop'), resources);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
