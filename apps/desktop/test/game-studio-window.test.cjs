const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const {
  normalizeGameStudioWindowUrl,
} = require('../game-studio-window.cjs');

describe('game-studio 独立窗口地址校验', () => {
  it('允许本机 http Studio 地址并去掉 fragment', () => {
    assert.equal(
      normalizeGameStudioWindowUrl('http://127.0.0.1:43123/game?gameId=tidebreaker#frag'),
      'http://127.0.0.1:43123/game?gameId=tidebreaker',
    );
    assert.equal(
      normalizeGameStudioWindowUrl('http://localhost:43123/game'),
      'http://localhost:43123/game',
    );
  });

  it('拒绝远程地址、非 http 协议和带凭据地址', () => {
    assert.equal(normalizeGameStudioWindowUrl('https://example.com/game'), null);
    assert.equal(normalizeGameStudioWindowUrl('file:///C:/game.html'), null);
    assert.equal(normalizeGameStudioWindowUrl('http://user:pass@127.0.0.1:43123/'), null);
  });
});
