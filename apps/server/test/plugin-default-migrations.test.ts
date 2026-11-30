import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const INDEX = readFileSync(resolve(__dirname, '../src/index.ts'), 'utf8');

describe('内置插件默认启用迁移', () => {
  it('用一次性的 v2 迁移恢复旧库中的 ops-shell，同时保留 v1 历史标记', () => {
    expect(INDEX).toContain("key: 'builtin_plugins_default_on_v1'");
    expect(INDEX).toContain("key: 'builtin_ops_shell_default_on_v2'");
    expect(INDEX).toContain("ids: ['ops-shell']");
  });
});
