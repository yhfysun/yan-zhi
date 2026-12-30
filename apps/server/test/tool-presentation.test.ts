import { describe, expect, it } from 'vitest';
import {
  activateToolNamespace,
  applyToolPresentation,
  containsSensitiveFactValue,
  formatWorkingContext,
  namespaceOfTool,
  removeWorkingFact,
  touchToolNamespace,
  upsertWorkingFact,
  type NamespaceActivation,
  type WorkingFact,
} from '../src/services/tool-presentation.js';

const t = (name: string, description = '') => ({ function: { name, description } });

describe('tool namespace mapping', () => {
  it('maps high-fan-out tool families and keeps control tools resident', () => {
    expect(namespaceOfTool('browser_click')).toBe('browser');
    expect(namespaceOfTool('mcp_abcd1234__search')).toBe('mcp:abcd1234');
    expect(namespaceOfTool('mail_send_reply')).toBe('office');
    expect(namespaceOfTool('contact_add')).toBe('office');
    expect(namespaceOfTool('news_get_feed')).toBe('news');
    expect(namespaceOfTool('api_board_issue_list')).toBe('task-board');
    expect(namespaceOfTool('custom_abcd1234_lookup')).toBe('custom');
    // 插件按插件 id 分命名空间；computer-use 常驻不分页
    expect(namespaceOfTool('plugin_ops-shell__ssh_exec')).toBe('plugin:ops-shell');
    expect(namespaceOfTool('plugin_computer-use__computer_screenshot')).toBeNull();
    expect(namespaceOfTool('tool_activate')).toBeNull();
    expect(namespaceOfTool('fact_register')).toBeNull();
    expect(namespaceOfTool('file_read')).toBeNull();
  });
});

describe('tool namespace paging', () => {
  const noise = Array.from({ length: 40 }, (_, i) => t(`resident_tool_${i}`, 'resident'));
  const browser = [
    t('browser_navigate'),
    t('browser_click'),
    t('browser_type'),
    t('browser_screenshot'),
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
    const result = applyToolPresentation([...noise, ...browser, t('tool_activate')], {
      mode: 'auto',
      activatedNamespaces: [],
    });
    expect(result.pageApplied).toBe(true);
    expect(result.hiddenNamespaces).toEqual(['browser']);
    expect(result.tools.map((item) => item.function.name)).not.toContain('browser_click');
    expect(result.tools.map((item) => item.function.name)).toContain('tool_activate');
    expect(result.estimatedTokensAfter).toBeLessThan(result.estimatedTokensBefore);
  });

  it('restores only activated namespace tools', () => {
    const result = applyToolPresentation([...noise, ...browser, t('news_get_feed')], {
      mode: 'paged',
      activatedNamespaces: ['browser'],
    });
    const names = result.tools.map((item) => item.function.name);
    expect(names).toContain('browser_click');
    expect(names).not.toContain('news_get_feed');
    expect(result.hiddenNamespaces).toEqual(['news']);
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

