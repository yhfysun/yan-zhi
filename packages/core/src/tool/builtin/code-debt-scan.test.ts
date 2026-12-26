import { describe, expect, it, vi } from 'vitest';
import { CodeDebtScanTool } from './code-debt-scan';

describe('code_debt_scan', () => {
  it('只收明确的 shortcut 标记并拆分限制与升级条件', async () => {
    const files: Record<string, string> = {
      'C:/repo/src/a.ts': [
        '// shortcut: 仅支持单进程, 需要横向扩容时改成数据库租约',
        'export const a = 1;',
      ].join('\n'),
      'C:/repo/src/b.vue': [
        '<script setup lang="ts">',
        '/** shortcut: 浏览器原生日期控件，需要展示房价时替换 */',
        '</script>',
      ].join('\n'),
      'C:/repo/README.md': 'shortcut: 文档里的示例不算债务',
    };
    const dirs: Record<string, Array<{ name: string; path: string; isDir: boolean }>> = {
      'C:/repo': [
        { name: 'README.md', path: 'C:/repo/README.md', isDir: false },
        { name: 'src', path: 'C:/repo/src', isDir: true },
      ],
      'C:/repo/src': [
        { name: 'a.ts', path: 'C:/repo/src/a.ts', isDir: false },
        { name: 'b.vue', path: 'C:/repo/src/b.vue', isDir: false },
      ],
    };
    const fs = {
      exists: vi.fn(async (p: string) => p === 'C:/repo'),
      listDirEntries: vi.fn(async (p: string) => dirs[p] || []),
      readFile: vi.fn(async (p: string) => files[p] || ''),
    };

    const result = await new CodeDebtScanTool().execute({}, {
      workspaceDir: 'C:/repo',
      workspaceFs: fs as any,
    });

    const items = (result as any)._meta?.codeDebt?.items || [];
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      path: 'src/a.ts',
      line: 1,
      limit: '仅支持单进程',
      upgradeWhen: '需要横向扩容时改成数据库租约',
    });
    expect(items[1]).toMatchObject({
      path: 'src/b.vue',
      limit: '浏览器原生日期控件',
      upgradeWhen: '需要展示房价时替换',
    });
    expect((result.content[0] as any).text).toContain('发现 2 条简化债务');
  });

  it('没有标记时返回明确的空结果', async () => {
    const fs = {
      exists: vi.fn(async () => true),
      listDirEntries: vi.fn(async () => [
        { name: 'a.ts', path: 'C:/repo/a.ts', isDir: false },
      ]),
      readFile: vi.fn(async () => '// TODO 普通待办不算 shortcut 债务'),
    };
    const result = await new CodeDebtScanTool().execute({}, {
      workspaceDir: 'C:/repo',
      workspaceFs: fs as any,
    });
    expect((result as any)._meta?.codeDebt?.items).toEqual([]);
    expect((result.content[0] as any).text).toContain('未发现');
  });
});
