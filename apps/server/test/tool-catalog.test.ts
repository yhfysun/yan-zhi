import { describe, it, expect } from 'vitest';
import {
  TOOL_CATEGORIES, classifyToolCategory, buildToolCatalog, filterCatalogByMounts, TOOL_CATALOG_DEF,
} from '../src/services/tool-catalog.js';
import { TOOL_ROUTE_CORE, TOOL_ROUTE_THRESHOLD, dynamicToolRoute } from '../src/services/tool-router.js';

const sample = [
  { name: 'file_read', description: '读取本地文件' },
  { name: 'cmd_exec', description: '执行命令' },
  { name: 'api_memory_search', description: '检索长期记忆' },
  { name: 'api_skill_get', description: '读取技能正文' },
  { name: 'browser_navigate', description: '打开网页' },
  { name: 'plugin_computer-use__click', description: '点击桌面元素' },
  { name: 'mail_send', description: '发送邮件' },
  { name: 'call_agent', description: '委派子智能体' },
  { name: 'custom_abc123_mytool', description: '用户自建工具' },
];

describe('B1-3 · 单一功能分类工具目录', () => {
  it('按功能分类归档，未知工具落 other', () => {
    expect(classifyToolCategory('file_read').id).toBe('files');
    expect(classifyToolCategory('api_memory_search').id).toBe('memory');
    expect(classifyToolCategory('plugin_computer-use__click').id).toBe('browser');
    expect(classifyToolCategory('call_agent').id).toBe('orchestration');
    expect(classifyToolCategory('totally_unknown').id).toBe('other');
    expect(TOOL_CATEGORIES.length).toBeGreaterThanOrEqual(6);
  });

  it('categories 输出分类数与查询指引', () => {
    const r = buildToolCatalog(sample, { action: 'categories' });
    expect(r.count).toBeGreaterThan(0);
    expect(r.text).toContain('files（文件与执行）');
    expect(r.text).toContain('action=detail&toolName');
  });

  it('list+category 只列该类工具，未知分类给出可用列表', () => {
    const r = buildToolCatalog(sample, { action: 'list', category: 'memory' });
    expect(r.text).toContain('api_memory_search');
    expect(r.text).toContain('api_skill_get');
    expect(r.text).not.toContain('file_read');
    expect(buildToolCatalog(sample, { action: 'list', category: 'nope' }).text).toContain('未知分类');
  });

  it('search 按关键词命中名称或描述', () => {
    const r = buildToolCatalog(sample, { action: 'search', query: '邮件' });
    expect(r.count).toBe(1);
    expect(r.text).toContain('mail_send');
  });

  it('detail 返回单工具说明，缺名给可恢复提示', () => {
    expect(buildToolCatalog(sample, { action: 'detail', toolName: 'file_read' }).text).toContain('读取本地文件');
    expect(buildToolCatalog(sample, { action: 'detail', toolName: 'nope' }).text).toContain('action=search');
  });

  it('挂载即边界：分类目录与激活只暴露当前智能体挂载的工具', () => {
    const mounted = new Set(['file_read', 'mail_send', 'call_agent']);
    const rows = filterCatalogByMounts(sample, mounted);
    expect(rows.map((x) => x.name)).toEqual(['file_read', 'mail_send', 'call_agent']);
    const r = buildToolCatalog(rows, { action: 'list', category: 'office' });
    expect(r.text).toContain('mail_send');
    expect(r.text).not.toContain('plugin_computer-use__click');
    expect(r.text).not.toContain('api_memory_search');
  });

  it('固定 schema：单一常驻入口含 categories/list/search/detail/activate', () => {
    expect(TOOL_CATALOG_DEF.name).toBe('tool_catalog');
    expect(TOOL_CATALOG_DEF.inputSchema.properties.action.enum).toEqual([
      'categories', 'list', 'search', 'detail', 'activate',
    ]);
  });

  it('常驻核心集用 tool_catalog 替代 4 个元工具，且阈值留出动态名额', () => {
    expect(TOOL_ROUTE_CORE.has('tool_catalog')).toBe(true);
    for (const old of ['tool_list', 'tool_search', 'tool_detail', 'tool_activate']) {
      expect(TOOL_ROUTE_CORE.has(old)).toBe(false);
    }
    expect(TOOL_ROUTE_THRESHOLD).toBeGreaterThan(TOOL_ROUTE_CORE.size);
    // 超阈值时无关工具被裁，但常驻 tool_catalog 保留（被裁工具仍可按需找回）
    const noise = Array.from({ length: 12 }, (_, i) => ({ function: { name: `plugin_misc_${i}`, description: '无关' } }));
    const r = dynamicToolRoute(
      [...[...TOOL_ROUTE_CORE].map((n) => ({ function: { name: n, description: '' } })), ...noise],
      '随便',
    );
    expect(r.tools.some((t) => t.function.name === 'tool_catalog')).toBe(true);
    expect(r.dropped.length).toBeGreaterThan(0);
    expect(r.dropped.every((n) => n.startsWith('plugin_misc_'))).toBe(true);
  });
});
