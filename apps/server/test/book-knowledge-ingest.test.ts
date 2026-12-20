/**
 * 公版书章节接入知识库 RAG（第 4 项）。零网络：注入假 readChapter，真库断言入库 + 检索带出处 URL。
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import { ensureKnowledgeWorkbenchSchema } from '../src/services/knowledge-workbench.js';
import { ingestChaptersToKb } from '../src/learning/book-knowledge-ingest.js';
import { searchAllKnowledgeBases } from '../src/services/kb.js';

const USER = 'u_book_ingest';
const BASE = 'book_ingest_base';

beforeAll(() => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)').run(USER, 'u_book_ingest', '!x');
  db.prepare('INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(BASE, USER, '公版书接入测试库', '', Date.now(), Date.now());
});
afterEach(() => {
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

const chapters = [
  { title: '第一章', url: 'https://wikisource.org/book/ch1' },
  { title: '第二章', url: 'https://wikisource.org/book/ch2' },
  { title: '空章', url: 'https://wikisource.org/book/empty' },
];
const paras: Record<string, string[]> = {
  '第一章': ['从前有座山。', '山里有座庙，庙里老和尚在讲故事。'],
  '第二章': ['老僧讲的是一个关于因果的公案。'],
  '空章': [],
};

it('逐章入库、空章跳过、检索能带出章节原文 URL', async () => {
  const r = await ingestChaptersToKb({
    userId: USER, baseId: BASE, bookName: '测试公版书',
    chapters,
    readChapter: async (c) => ({ title: c.title, paragraphs: paras[c.title] || [] }),
  });
  expect(r.docCount).toBe(2);        // 空章不入库
  expect(r.skipped).toBe(1);
  expect(r.chunkCount).toBeGreaterThanOrEqual(2);

  const hits = searchAllKnowledgeBases(USER, '老和尚 讲故事', 5);
  expect(hits.length).toBeGreaterThan(0);
  const withUrl = hits.find((h) => h.sourceUrl);
  expect(withUrl).toBeTruthy();
  expect(withUrl!.sourceUrl).toMatch(/wikisource\.org\/book\/ch1$/);
});
