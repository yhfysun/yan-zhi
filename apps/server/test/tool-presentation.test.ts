import { describe, expect, it } from 'vitest';
import {
  activateToolNamespace,
  applyToolPresentation,
  containsSensitiveFactValue,
  formatWorkingContext,
  namespaceOfTool,
  namespacesForCategory,
  removeWorkingFact,
  touchToolNamespace,
  upsertWorkingFact,
  type NamespaceActivation,
  type WorkingFact,
} from '../src/services/tool-presentation.js';

const t = (name: string, description = '') => ({ function: { name, description } });

describe('tool namespace mapping', () => {
  it('maps high-fan-out tool families and keeps control tools resident', () => {
    // ★ 2026-12-31 pageAgent browser_* 细分：L0 → browser-core（永不分页），其余按功能族
    expect(namespaceOfTool('browser_click')).toBe('browser-core');
    expect(namespaceOfTool('browser_navigate')).toBe('browser-core');
    expect(namespaceOfTool('browser_fill_form')).toBe('browser-core');
    expect(namespaceOfTool('browser_get_dom')).toBe('browser-read');
    expect(namespaceOfTool('browser_run_script')).toBe('browser-work');
    expect(namespaceOfTool('browser_upload')).toBe('browser-work');
    expect(namespaceOfTool('browser_run_recipe')).toBe('browser-automation');
    // 未登记的 browser_* 走通用前缀兜底，不丢目录
    expect(namespaceOfTool('browser_future_tool')).toBe('browser');
    expect(namespaceOfTool('mcp_abcd1234__search')).toBe('mcp:abcd1234');
    expect(namespaceOfTool('mail_send_reply')).toBe('office');
    expect(namespaceOfTool('contact_add')).toBe('office');
    expect(namespaceOfTool('news_get_feed')).toBe('news');
    expect(namespaceOfTool('api_board_issue_list')).toBe('task-board');
    expect(namespaceOfTool('custom_abcd1234_lookup')).toBe('custom');
    // 插件按插件 id 分命名空间；computer-use 同样按需激活，不无条件常驻
    expect(namespaceOfTool('plugin_ops-shell__ssh_exec')).toBe('plugin:ops-shell');
    expect(namespaceOfTool('plugin_computer-use__computer_screenshot')).toBe('plugin:computer-use');
    expect(namespaceOfTool('tool_activate')).toBe('cat:admin');
    expect(namespaceOfTool('tool_catalog')).toBeNull();
    expect(namespaceOfTool('fact_register')).toBeNull();
    // L0 常驻底座不分页；其余裸名按功能分类归属命名空间
    expect(namespaceOfTool('file_read')).toBeNull();
    expect(namespaceOfTool('call_agent')).toBeNull();
    expect(namespaceOfTool('task_plan')).toBe('cat:orchestration');
    expect(namespaceOfTool('office_create')).toBe('cat:office');
    expect(namespaceOfTool('api_memory_search')).toBe('cat:memory');
  });

  it('按功能分类映射出可一次激活的命名空间集合', () => {
    const tools = [
      { name: 'office_create' }, { name: 'office_read' },
      { name: 'mail_send' }, { name: 'file_read' },
      { name: 'plugin_computer-use__computer_screenshot' },
    ];
    expect(namespacesForCategory('office', tools)).toEqual(['cat:office', 'office']);
    expect(namespacesForCategory('browser', tools)).toEqual(['plugin:computer-use']);
    expect(namespacesForCategory('不存在', tools)).toEqual([]);
  });
});

describe('tool namespace paging', () => {
  const noise = Array.from({ length: 40 }, (_, i) => t(`resident_tool_${i}`, 'resident'));
  const browser = [
    t('browser_get_dom'),
    t('browser_run_script'),
    t('browser_run_recipe'),
  ];

  it('does not page a small tool surface in auto mode', () => {
    const result = applyToolPresentation([t('file_read'), t('browser_click'), t('mail_list')], {
      mode: 'auto',
      activatedNamespaces: [],
    });
    expect(result.pageApplied).toBe(false);
    expect(result.tools.map((item) => item.function.name)).toContain('browser_click');
  });

  it('pages inactive namespaces in auto mode once the surface is heavy enough', () => {
    const result = applyToolPresentation([...noise, ...browser, t('tool_catalog')], {
      mode: 'auto',
      activatedNamespaces: [],
    });
    expect(result.pageApplied).toBe(true);
    expect(result.hiddenNamespaces).toContain('browser-work');
    expect(result.tools.map((item) => item.function.name)).not.toContain('browser_run_script');
    expect(result.tools.map((item) => item.function.name)).toContain('tool_catalog');
    expect(result.estimatedTokensAfter).toBeLessThan(result.estimatedTokensBefore);
  });

  it('中文长 schema 在工具数未超 40 时也能触发 token 阈值自动分页', () => {
    const heavy = Array.from({ length: 8 }, (_, i) => ({
      function: { name: `resident_heavy_${i}`, description: '读取文件内容并自动识别编码'.repeat(120) },
    }));
    const lazy = [
      { function: { name: 'browser_run_script', description: '点击页面元素'.repeat(20) } },
      { function: { name: 'browser_get_dom', description: '输入文本'.repeat(20) } },
      { function: { name: 'browser_run_recipe', description: '截取当前页'.repeat(20) } },
    ];
    const result = applyToolPresentation([...heavy, ...lazy], {
      mode: 'auto',
      activatedNamespaces: [],
    });
    expect(result.tools.length).toBeLessThanOrEqual(40);
    expect(result.pageApplied).toBe(true);
    expect(result.hiddenNamespaces).toContain('browser-work');
  });

  it('restores only activated namespace tools', () => {
    const result = applyToolPresentation([...noise, ...browser, t('news_get_feed')], {
      mode: 'paged',
      activatedNamespaces: ['browser-work'],
    });
    const names = result.tools.map((item) => item.function.name);
    expect(names).toContain('browser_run_script');
    expect(names).not.toContain('news_get_feed');
    expect(result.hiddenNamespaces).toContain('news');
    expect(result.hiddenNamespaces).not.toContain('browser-work');
  });

  it('L0 常驻底座不被分页隐藏，激活分类后整批恢复', () => {
    const tools = [
      t('tool_catalog'), t('file_read'), t('call_agent'),
      t('office_create'), t('office_read'), t('office_write'),
      t('plugin_computer-use__computer_screenshot'),
    ];
    const hidden = applyToolPresentation(tools, { mode: 'paged', activatedNamespaces: [] });
    expect(hidden.tools.map((x) => x.function.name)).toEqual(['tool_catalog', 'file_read', 'call_agent']);
    const opened = applyToolPresentation(tools, {
      mode: 'paged',
      activatedNamespaces: [...namespacesForCategory('office', tools)],
    });
    expect(opened.tools.map((x) => x.function.name)).toContain('office_create');
    expect(opened.tools.map((x) => x.function.name)).toContain('office_write');
    expect(opened.tools.map((x) => x.function.name)).not.toContain('plugin_computer-use__computer_screenshot');
  });

  it('★ pageAgent residentNames 覆盖：L0 browser + support 永不分页，未激活族隐藏（2026-12-31）', () => {
    const resident = new Set([
      'browser_navigate', 'browser_click', 'browser_type', 'browser_fill_form',
      'browser_get_page_content', 'file_read', 'python_exec', 'task_plan',
    ]);
    const tools = [
      ...[...resident].map((n) => t(n)),
      t('browser_run_script'), t('browser_upload'), t('browser_run_recipe'),
    ];
    const result = applyToolPresentation(tools, {
      mode: 'paged',
      activatedNamespaces: [],
      residentNames: resident,
    });
    const names = result.tools.map((x) => x.function.name);
    // L0 + support 常驻：即使映射到族命名空间（browser-core）也不隐藏
    expect(names).toContain('browser_navigate');
    expect(names).toContain('browser_fill_form');
    expect(names).toContain('task_plan');
    // 未激活族隐藏
    expect(names).not.toContain('browser_run_script');
    expect(names).not.toContain('browser_upload');
    expect(names).not.toContain('browser_run_recipe');
    expect(result.hiddenNamespaces).toEqual(['browser-automation', 'browser-work']);
    // 激活 browser-work 后恢复
    const opened = applyToolPresentation(tools, {
      mode: 'paged',
      activatedNamespaces: ['browser-work'],
      residentNames: resident,
    });
    expect(opened.tools.map((x) => x.function.name)).toContain('browser_run_script');
    expect(opened.tools.map((x) => x.function.name)).not.toContain('browser_run_recipe');
  });
});

describe('namespace activation LRU', () => {
  it('keeps the three most recently used namespaces', () => {
    let active: NamespaceActivation[] = [];
    active = activateToolNamespace(active, 'browser', 100).active;
    active = activateToolNamespace(active, 'office', 200).active;
    active = activateToolNamespace(active, 'notes', 300).active;
    const fourth = activateToolNamespace(active, 'news', 400);
    expect(fourth.active.map((item) => item.namespace)).toEqual(['office', 'notes', 'news']);
    expect(fourth.evicted).toBe('browser');
  });

  it('successful use refreshes recency but throttles writes inside one second', () => {
    const current: NamespaceActivation[] = [
      { namespace: 'browser', activatedAt: 100, lastUsedAt: 100 },
      { namespace: 'office', activatedAt: 200, lastUsedAt: 200 },
    ];
    expect(touchToolNamespace(current, 'browser', 500).changed).toBe(false);
    const touched = touchToolNamespace(current, 'browser', 1100);
    expect(touched.changed).toBe(true);
    expect(touched.active.map((item) => item.namespace)).toEqual(['office', 'browser']);
  });
});

describe('working facts', () => {
  it('overwrites the same key and evicts the oldest fact at the cap', () => {
    const first = upsertWorkingFact([], { key: 'language', value: '中文', kind: 'constraint' }, 100, 2).facts;
    const second = upsertWorkingFact(first, { key: 'db', value: 'SQLite', kind: 'decision' }, 200, 2).facts;
    const overwritten = upsertWorkingFact(second, { key: 'language', value: '只答中文', kind: 'constraint' }, 300, 2).facts;
    expect(overwritten).toHaveLength(2);
    expect(overwritten.find((item) => item.key === 'language')?.value).toBe('只答中文');
    const third = upsertWorkingFact(overwritten, { key: 'retry', value: '不要重试旧接口', kind: 'failed' }, 400, 2);
    expect(third.facts.map((item) => item.key)).toEqual(['language', 'retry']);
    expect(third.evictedKey).toBe('db');
  });

  it('rejects obvious secrets and invalid kinds', () => {
    expect(containsSensitiveFactValue('api_key=sk-1234567890abcdef')).toBe(true);
    expect(() => upsertWorkingFact([], {
      key: 'token',
      value: 'api_key=sk-1234567890abcdef',
      kind: 'constraint',
    })).toThrow(/不能保存/);
    expect(() => upsertWorkingFact([], {
      key: 'bad',
      value: 'x',
      kind: 'note' as never,
    })).toThrow(/kind/);
  });

  it('removes resolved facts and formats a compact working context', () => {
    const facts: WorkingFact[] = upsertWorkingFact([], {
      key: 'language',
      value: '回答用中文',
      kind: 'constraint',
    }, 100).facts;
    const context = formatWorkingContext(
      [{ namespace: 'browser', activatedAt: 1, lastUsedAt: 2 }],
      facts,
    );
    expect(context).toContain('active_tool_namespaces: browser');
    expect(context).toContain('- [constraint] language: 回答用中文');
    expect(removeWorkingFact(facts, 'language').facts).toEqual([]);
  });
});

