/**
 * 公版书章节接入知识库 RAG（第 4 项）。零网络：注入假 readChapter，真库断言入库 + 检索带出处 URL。
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import { ensureKnowledgeWorkbenchSchema } from '../src/services/knowledge-workbench.js';
import { ingestChaptersToKb } from '../src/learning/book-knowledge-ingest.js';
import { searchAllKnowledgeBases } from '../src/services/kb.js';
import { buildQaContext, validateQaCitations } from '../src/services/knowledge-qa.js';

const USER = 'u_book_ingest';
const BASE = 'book_ingest_base';

beforeAll(() => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)').run(USER, 'u_book_ingest', '!x');
  db.prepare('INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(BASE, USER, '公版书接入测试库', '', Date.now(), Date.now());
});
afterEach(() => {
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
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

  const docs = db.prepare('SELECT id, name, content FROM knowledge_doc WHERE base_id = ? ORDER BY created_at ASC').all(BASE) as any[];
  expect(docs).toHaveLength(2);
  const versions = db.prepare(
    'SELECT doc_id, version, raw_content FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?) ORDER BY version ASC',
  ).all(BASE) as any[];
  expect(versions).toHaveLength(2);
  expect(versions.every((v) => v.version === 1 && v.raw_content.includes('#'))).toBe(true);

  const ctx = buildQaContext(BASE, '老和尚 讲故事');
  expect(ctx).toContain(`sourceDocId=${docs[0].id}`);
  expect(ctx).toContain('https://wikisource.org/book/ch1');
  expect(ctx).toContain('庙里老和尚在讲故事');

  const checked = validateQaCitations({
    answer: '庙里老和尚在讲故事（c1）',
    facts: ['老和尚在讲故事'],
    inferences: [],
    conflicts: [],
    gaps: [],
    citations: [{
      claimId: 'c1',
      sourceDocId: docs[0].id,
      sourceVersion: 1,
      quote: '庙里老和尚在讲故事。',
    }],
  });
  expect(checked.invalidCitations).toHaveLength(0);
  expect(checked.citations).toHaveLength(1);
  expect(checked.citations[0].sourceUrl).toBe('https://wikisource.org/book/ch1');
});

it('重复章节名按导入顺序读取各自正文，不把后续章节误映射成第一章', async () => {
  const duplicateChapters = [
    { title: 'CHAPTER I', url: 'https://gutenberg.org/ebooks/11' },
    { title: 'CHAPTER I', url: 'https://gutenberg.org/ebooks/11' },
  ];
  const bodies = ['第一份正文：White Rabbit。', '第二份正文：Mad Tea-Party。'];
  const result = await ingestChaptersToKb({
    userId: USER,
    baseId: BASE,
    bookName: '同名章节测试书',
    chapters: duplicateChapters,
    readChapter: async (chapter, index) => ({
      title: chapter.title,
      paragraphs: [bodies[index]],
    }),
  });
  expect(result.docCount).toBe(2);

  const docs = db.prepare(
    'SELECT name, content FROM knowledge_doc WHERE base_id = ? ORDER BY rowid ASC',
  ).all(BASE) as any[];
  expect(docs).toHaveLength(2);
  expect(docs[0].content).toContain(bodies[0]);
  expect(docs[1].content).toContain(bodies[1]);
});
