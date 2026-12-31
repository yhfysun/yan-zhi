const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const {
  inferVersion,
  remoteInstallScript,
  normalizeChannel,
} = require('../release-desktop-update.cjs');

describe('桌面更新发布脚本：Windows exe 与 macOS zip 双模式', () => {
  test('inferVersion 支持 NSIS exe 与 macOS arm64 zip 命名', () => {
    assert.equal(
      inferVersion('/tmp/yan-zhi-Setup-0.1.3-x64-local-personal.exe', ''),
      '0.1.3',
    );
    assert.equal(
      inferVersion('/tmp/yan-zhi-0.1.3-arm64-mac.zip', ''),
      '0.1.3',
    );
    assert.equal(inferVersion('/tmp/yan-zhi-0.1.3-arm64-mac.zip', 'v0.1.4'), '0.1.4');
    assert.throws(() => inferVersion('/tmp/unknown.zip', ''), /推断版本/);
  });

  test('macOS zip 远端脚本不引用 BLOCKMAP，Windows exe 保留 blockmap 原子替换', () => {
    const macScript = remoteInstallScript('/opt/yan-zhi-server', 'desktop-pro', '/tmp/stage', 'yan-zhi-0.1.3-arm64-mac.zip', '');
    assert.match(macScript, /yan-zhi-0\.1\.3-arm64-mac\.zip/);
    assert.doesNotMatch(macScript, /BLOCKMAP/);
    assert.match(macScript, /chmod 644 "\$DEST\/\$FILE" "\$DEST\/release\.json"/);
    // 2027-01-01：清理远端临时目录前先校验路径形态，拒绝删除非常规临时目录
    assert.match(macScript, /case "\$TMP" in\n  \/tmp\/yan-zhi-desktop-update-\*\) rm -rf -- "\$TMP"/);
    assert.match(macScript, /拒绝删除非常规临时目录/);

    const winScript = remoteInstallScript('/opt/yan-zhi-server', 'local-personal', '/tmp/stage', 'yan-zhi-Setup-0.1.3-x64-local-personal.exe', 'yan-zhi-Setup-0.1.3-x64-local-personal.exe.blockmap');
    assert.match(winScript, /BLOCKMAP=/);
    assert.match(winScript, /mv -f "\$TMP\/\$BLOCKMAP"/);
    assert.match(winScript, /chmod 644 "\$DEST\/\$FILE" "\$DEST\/\$BLOCKMAP" "\$DEST\/release\.json"/);
  });

  test('渠道别名归一化仍生效', () => {
    assert.equal(normalizeChannel('personal'), 'local-personal');
    assert.equal(normalizeChannel('enterprise'), 'local-enterprise');
    assert.equal(normalizeChannel('shell'), 'network');
    assert.equal(normalizeChannel('desktop-pro'), 'desktop-pro');
  });
});
