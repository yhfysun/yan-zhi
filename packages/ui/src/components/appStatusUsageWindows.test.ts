import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, './AppStatusBar.vue'), 'utf8');

describe('状态栏本机滚动用量', () => {
  it('在现有 Token 弹层内展示 5 小时和 7 天，并明确不是官方额度', () => {
    expect(source).toContain("'/cost-budget/usage-windows'");
    expect(source).toContain('本机滚动用量');
    expect(source).toContain('非账号官方额度');
    expect(source).toContain('usageWindows');
  });
});
