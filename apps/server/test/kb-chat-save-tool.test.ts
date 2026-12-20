import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { executeApiTool } from '../src/mcp/api-tool-executor.js';
import { createKnowledgeBase } from '../src/services/kb.js';
import { classifyToolAction } from '../src/tool-permission.js';

const USER = 'u_kb_chat_save_tool';
let baseId = '';

function payload(result: { content: Array<{ text?: string }>; isError?: boolean }): any {
  expect(result.isError).toBe(false);
  return JSON.parse(result.content[0]?.text || '{}');
}

beforeEach(() => {
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)')
    .run(USER, USER, '!x');
  baseId = createKnowledgeBase(USER, { name: `聊天沉淀测试-${Date.now()}` }).id;
});

afterEach(() => {
  if (baseId) {
    db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(baseId);
    db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(baseId);
    db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(baseId);
  }
  db.prepare('DELETE FROM user WHERE id = ?').run(USER);
});

describe('chat knowledge save tool', () => {
  it('keeps api_kb_document_add in the write-controlled knowledge permission class', () => {
    expect(classifyToolAction('api_kb_document_add')).toBe('write');
  });

  it('writes a structured chat answer into the target library with source metadata', async () => {
    const title = 'Alice 第四章问答 · 2026-12-20';
    const content = [
      '# Alice 第四章问答',
      '',
      '## 问题',
      '白兔把 Alice 当成了谁？',
      '',
      '## 答案',
      '白兔把 Alice 当成女仆 Mary Ann，并让她取一副手套和一把扇子。',
      '',
      '## 依据',
      '“Why, Mary Ann, what are you doing out here? … fetch me a pair of gloves and a fan!”',
    ].join('\n');

    const result = payload(await executeApiTool('api_kb_document_add', {
      baseId,
      name: title,
      content,
      sourceUrl: 'https://www.gutenberg.org/ebooks/11',
      metadata: { source: 'chat', question: '白兔把 Alice 当成了谁？' },
    }, USER));

    expect(result.doc.id).toBeTruthy();
    expect(result.chunkCount).toBeGreaterThan(0);

    const row = db.prepare('SELECT id, content, metadata_json FROM knowledge_doc WHERE id = ?')
      .get(result.doc.id) as any;
    expect(row.content).toContain('Mary Ann');
    const meta = JSON.parse(row.metadata_json || '{}');
    expect(meta).toMatchObject({
      source: 'chat',
      question: '白兔把 Alice 当成了谁？',
      url: 'https://www.gutenberg.org/ebooks/11',
    });

    const chunks = db.prepare('SELECT COUNT(*) AS n FROM knowledge_chunk WHERE doc_id = ?')
      .get(result.doc.id) as { n: number };
    expect(chunks.n).toBe(result.chunkCount);
  });
});
