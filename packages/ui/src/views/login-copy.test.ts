import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('登录页文案', () => {
  it('默认登录区保持简短，不展示多余的系统说明', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./Login.vue', import.meta.url)),
      'utf8',
    );
    expect(source).not.toContain('跨设备同步');
    expect(source).not.toContain('输入账号和密码，登录到当前言智实例');
    expect(source).toContain("placeholder=\"选择账号，自动填入\"");
  });
});
