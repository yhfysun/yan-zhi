import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { executeApiTool } from '../src/mcp/api-tool-executor.js';
import {
  activateConversationToolNamespace,
  getConversationToolState,
  getConversationWorkingContext,
  registerConversationWorkingFact,
  resolveConversationWorkingFact,
} from '../src/services/conversation-tool-state.js';

const created: string[] = [];
const TEST_USER = 'test-tool-state-user';

function conversationId(label: string): string {
  const id = `test-tool-state-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  created.push(id);
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO user (id, username, password_hash, created_at)
     VALUES (?, ?, 'test', ?)`,
  ).run(TEST_USER, TEST_USER, now);
  db.prepare(
    `INSERT INTO conversation (id, user_id, title, created_at, updated_at)
     VALUES (?, ?, 'tool state test', ?, ?)`,
  ).run(id, TEST_USER, now, now);
  return id;
}

afterEach(() => {
  for (const id of created.splice(0)) {
    try {
      db.prepare('DELETE FROM conversation_tool_state WHERE conversation_id = ?').run(id);
      db.prepare('DELETE FROM conversation WHERE id = ?').run(id);
    } catch { /* 清理失败不影响断言 */ }
  }
});

describe('conversation-tool-state persistence', () => {
  it('persists activated namespaces and evicts the least recently used one', () => {
    const conv = conversationId('lru');
    activateConversationToolNamespace(conv, 'browser');
    activateConversationToolNamespace(conv, 'office');
    activateConversationToolNamespace(conv, 'notes');
    const fourth = activateConversationToolNamespace(conv, 'news');
    expect(fourth.evicted).toBe('browser');
    const namespaces = getConversationToolState(conv).activeNamespaces.map((item) => item.namespace);
    expect(namespaces).toContain('office');
    expect(namespaces).toContain('notes');
    expect(namespaces).toContain('news');
    expect(namespaces).not.toContain('browser');
  });

  it('round-trips working facts and removes resolved facts', () => {
    const conv = conversationId('facts');
    registerConversationWorkingFact(conv, {
      key: 'language',
      value: '回答保持中文',
      kind: 'constraint',
    });
    expect(getConversationWorkingContext(conv)).toContain('[constraint] language: 回答保持中文');
    expect(resolveConversationWorkingFact(conv, 'language').removed).toBe(true);
    expect(getConversationToolState(conv).facts).toEqual([]);
  });

  it('wires tool_activate and fact_register through the API executor', async () => {
    const conv = conversationId('executor');
    const activated = await executeApiTool(
      'tool_activate',
      { namespace: 'browser' },
      'guest',
      undefined,
      undefined,
      conv,
    );
    expect(JSON.parse(activated.content?.[0]?.text || '{}').activated).toEqual(['browser']);

    const fact = await executeApiTool(
      'fact_register',
      { key: 'language', value: '回答用中文', kind: 'constraint' },
      'guest',
      undefined,
      undefined,
      conv,
    );
    expect(JSON.parse(fact.content?.[0]?.text || '{}').registered).toBe('language');
    expect(getConversationWorkingContext(conv)).toContain('language: 回答用中文');
  });

  it('tool_catalog activate 回显已激活工具名并说明执行面本轮可直调', async () => {
    const conv = conversationId('catalog-activate');
    const res = await executeApiTool(
      'tool_catalog',
      { action: 'activate', namespace: 'browser' },
      'guest',
      undefined,
      undefined,
      conv,
    );
    const body = JSON.parse(res.content?.[0]?.text || '{}');
    expect(body.activated).toEqual(['browser']);
    expect(body.availableTools.length).toBeGreaterThan(0);
    expect(body.availableTools).toContain('browser_click');
    expect(body.hint).toContain('本轮即可直接调用');
  });
});

