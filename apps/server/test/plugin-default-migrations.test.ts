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

  it('v4 一次性自愈可后装插件旧库 disabled 行（2026-12-31 默认都启动）', () => {
    expect(INDEX).toContain("key: 'builtin_optional_default_on_v4'");
    // 三端可选件两端都要拉起
    expect(INDEX).toContain("'free-ai-quota'");
    expect(INDEX).toContain("'personal-ledger'");
    // desktop-manager 仅桌面：MOBILE_MODE 分支不得包含它
    const v4Block = INDEX.slice(INDEX.indexOf("key: 'builtin_optional_default_on_v4'"));
    const mobileBranch = v4Block.slice(v4Block.indexOf('?'), v4Block.indexOf(':'));
    expect(mobileBranch).not.toContain('desktop-manager');
    expect(v4Block).toContain("'desktop-manager'");
  });
});
