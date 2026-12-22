import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'WebTopBar.vue'), 'utf8');

describe('顶栏更多菜单归类', () => {
  it('平铺协作/扩展/管理项收进稳定分组', () => {
    expect(source).toContain("label: '协作与设备'");
    expect(source).toContain("label: '应用与扩展'");
    expect(source).toContain("label: '管理与授权'");
    expect(source).toContain("label: '授权管理', icon: Key, path: '/license-manage'");
    expect(source).not.toContain("key: 'divider-memory'");
    expect(source).not.toContain("key: 'divider-plugins'");
  });
});
