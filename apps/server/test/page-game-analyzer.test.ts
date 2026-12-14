// 网页游戏分析服务 —— 正式测试类（2026-12-13）。
// 只测纯逻辑（safeHostKey 路径安全）；LLM 调用走 mock，缓存读写用临时目录真跑。
import { describe, it, expect } from 'vitest';
import { safeHostKey } from '../src/services/page-game-analyzer.js';

describe('safeHostKey：host → 安全文件名（拒绝路径穿越）', () => {
  it('正常 host 小写保留', () => {
    expect(safeHostKey('Game.Example.com')).toBe('game.example.com');
  });

  it('路径穿越字符被剥离（不能写出工作目录）', () => {
    const evil = '../../etc/passwd';
    const key = safeHostKey(evil);
    expect(key).not.toContain('/');
    expect(key).not.toContain('..');
  });

  it('空/非法 host 回落 unknown', () => {
    expect(safeHostKey('')).toBe('unknown');
    expect(safeHostKey('!!!')).toBe('unknown');
  });

  it('超长 host 被截断（避免文件名过长）', () => {
    expect(safeHostKey('a'.repeat(500)).length).toBeLessThanOrEqual(120);
  });
});
