import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('登录页文案', () => {
  it('不承诺当前未提供的跨设备同步能力', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./Login.vue', import.meta.url)),
      'utf8',
    );
    expect(source).not.toContain('跨设备同步');
    expect(source).toContain('登录到当前言智实例');
  });
});
