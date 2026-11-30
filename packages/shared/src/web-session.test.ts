import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEB_SESSION_SELECTORS,
  assertHttpsWebSessionUrl,
  normalizeWebSessionSelectors,
} from './web-session.js';

describe('网页会话配置', () => {
  it('只允许 HTTPS，本机调试地址除外', () => {
    expect(assertHttpsWebSessionUrl('https://example.com/', '站点地址')).toBe('https://example.com');
    expect(assertHttpsWebSessionUrl('http://127.0.0.1:3000/', '站点地址')).toBe('http://127.0.0.1:3000');
    expect(() => assertHttpsWebSessionUrl('http://example.com', '站点地址')).toThrow(/HTTPS/);
  });

  it('URL 不能夹带账号密码', () => {
    expect(() => assertHttpsWebSessionUrl('https://user:secret@example.com', '站点地址')).toThrow(/用户名或密码/);
  });

  it('选择器按白名单归一化并限制长度', () => {
    const selectors = normalizeWebSessionSelectors({
      assistant: `  ${'x'.repeat(700)}  `,
      input: '#prompt',
    });
    expect(selectors.input).toBe('#prompt');
    expect(selectors.assistant).toHaveLength(500);
    expect(selectors.send).toBe(DEFAULT_WEB_SESSION_SELECTORS.send);
  });
});
