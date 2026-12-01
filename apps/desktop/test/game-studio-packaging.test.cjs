const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const root = path.resolve(__dirname, '../../..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'build/plugins.catalog.json'), 'utf8'));

describe('game-studio 只进入 Pro 且第三方运行时不随包', () => {
  it('插件只出现在 Pro 预设', () => {
    assert.ok(catalog.editionPresets.pro.includes('game-studio'));
    assert.equal(catalog.editionPresets.basic.includes('game-studio'), false);
    assert.equal(catalog.editionPresets.lite.includes('game-studio'), false);
  });

  it('安装包不再携带第三方 OpenGame 运行时（自研改造，Task 0.1）', () => {
    const full = fs.readFileSync(path.join(root, 'apps/desktop/electron-builder.full.yml'), 'utf8');
    assert.doesNotMatch(full, /resources\/game-studio\/runtime/);
    assert.doesNotMatch(full, /to:\s*game-studio\/runtime/);

    for (const edition of ['lite', 'mac', 'shell']) {
      const yml = fs.readFileSync(path.join(root, `apps/desktop/electron-builder.${edition}.yml`), 'utf8');
      assert.doesNotMatch(yml, /game-studio\/runtime/);
    }
  });

  it('打包链不再 stage/断言游戏运行时，也没有运行时准备脚本', () => {
    const builder = fs.readFileSync(path.join(root, 'apps/desktop/scripts/electron-build.cjs'), 'utf8');
    assert.doesNotMatch(builder, /stageGameStudioRuntime|restoreGameStudioRuntime/);
    const all = fs.readFileSync(path.join(root, 'apps/desktop/scripts/build-all-editions.cjs'), 'utf8');
    assert.doesNotMatch(all, /assertGameStudioRuntimeReady/);
    assert.equal(fs.existsSync(path.join(root, 'scripts/fetch-game-studio.mjs')), false);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts['game-studio:prepare'], undefined);
    assert.equal(pkg.scripts['game-studio:verify'], undefined);
  });

  it('参考源码保留为调研资料，且不被打包清单引用', () => {
    // build/game-studio/git-source 仅作移植参考；electron-builder 的实际打包条目（from:/to:）不得引用它
    const entryPattern = /^\s*-\s+(from|to):\s*.*(?:git-source|game-studio\/runtime)/m;
    for (const edition of ['full', 'lite', 'mac', 'shell']) {
      const yml = fs.readFileSync(path.join(root, `apps/desktop/electron-builder.${edition}.yml`), 'utf8');
      assert.doesNotMatch(yml, entryPattern);
    }
  });
});
