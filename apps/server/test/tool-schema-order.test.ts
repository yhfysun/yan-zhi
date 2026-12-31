/**
 * 工具面顺序稳定守门（2027-01-01，提示词前缀缓存断点 P2）。
 *
 * 背景：DeepSeek/Anthropic 的前缀缓存按「请求体最长公共字节前缀」命中。
 * tools 段在请求体最前面，只要数组顺序变了，后面整段缓存全部失效。
 * 约束：
 *   1. buildToolsForBackend 返回的 tools 按工具名码点序排序（与来源顺序无关）；
 *   2. 相同入参连续调用两次，tools 的 JSON 序列化逐字节相同；
 *   3. 命名空间签名与激活顺序无关（LRU touch 只改顺序不改集合 → 不应触发整块重装）。
 */
import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-tool-order-'));
});

const CONV = 'tool-order-conv-a';
const CONV_B = 'tool-order-conv-b';

async function ensureConversation(id: string): Promise<void> {
  const now = Date.now();
  const { db } = await import('../src/db.js');
  db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('guest', 'guest', 'test', ?)").run(now);
  db.prepare('INSERT OR IGNORE INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, 'guest', 'tool order test', now, now);
}

describe('工具面顺序稳定（缓存断点 P2）', () => {
  it('buildToolsForBackend 返回的 tools 按名称码点序排序', async () => {
    await ensureConversation(CONV);
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');
    const names = buildToolsForBackend('a_default_assistant', 'guest', { conversationId: CONV })
      .map((t: any) => String(t.function.name));
    expect(names.length).toBeGreaterThan(0);
    const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(names).toEqual(sorted);
  });

  it('连续两次调用 tools 段逐字节一致（相同入参）', async () => {
    await ensureConversation(CONV);
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');
    const a = JSON.stringify(buildToolsForBackend('a_default_assistant', 'guest', { conversationId: CONV }));
    const b = JSON.stringify(buildToolsForBackend('a_default_assistant', 'guest', { conversationId: CONV }));
    expect(a).toBe(b);
  });

  it('pageAgent 工具面同样稳定排序', async () => {
    await ensureConversation(CONV);
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');
    const names = buildToolsForBackend('a_builtin_page_agent', 'guest', { conversationId: CONV })
      .map((t: any) => String(t.function.name));
    const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(names).toEqual(sorted);
  });

  it('命名空间签名与激活顺序无关（只认集合）', async () => {
    await ensureConversation(CONV);
    await ensureConversation(CONV_B);
    const { activateConversationToolNamespace, getActiveToolNamespaceSignature } = await import('../src/services/conversation-tool-state.js');
    activateConversationToolNamespace(CONV, 'media');
    activateConversationToolNamespace(CONV, 'notes');
    activateConversationToolNamespace(CONV_B, 'notes');
    activateConversationToolNamespace(CONV_B, 'media');
    const sigA = getActiveToolNamespaceSignature(CONV);
    const sigB = getActiveToolNamespaceSignature(CONV_B);
    expect(sigA).toBe(sigB);
    expect(sigA).toContain('media');
    expect(sigA).toContain('notes');
  });
});
