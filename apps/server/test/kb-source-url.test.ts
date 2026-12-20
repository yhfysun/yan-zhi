/**
 * P2 · 引用原文 URL 透传（融入 Gemini Skills 的 article_url 思路）。
 * 命门：引用/检索结果带**可点的原文地址**，且 URL 由系统从 knowledge_doc 元数据带出，
 * 绝不让大模型自己拼（易编错）。用真库断言 validateQaCitations 与 searchAllKnowledgeBases 带 sourceUrl。
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import { ensureKnowledgeWorkbenchSchema, captureSource } from '../src/services/knowledge-workbench.js';
import { resolveDocSourceUrl, searchAllKnowledgeBases, addKnowledgeDoc } from '../src/services/kb.js';
import { validateQaCitations, type QaAnswer } from '../src/services/knowledge-qa.js';

const USER = 'u_src_url';
const BASE = 'src_url_base';

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)').run(USER, 'u_src_url', '!x');
  db.prepare('INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(BASE, USER, 'URL透传测试库', '', Date.now(), Date.now());
});
afterEach(() => {
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

describe('resolveDocSourceUrl（纯逻辑）', () => {
  it('metadata.url 优先，其次 http 的 source_path，都没有→null', () => {
    expect(resolveDocSourceUrl({ source_path: null, metadata_json: JSON.stringify({ url: 'https://a.com/x' }) })).toBe('https://a.com/x');
    expect(resolveDocSourceUrl({ source_path: 'https://b.com/y', metadata_json: '{}' })).toBe('https://b.com/y');
    expect(resolveDocSourceUrl({ source_path: '/local/path/file.md', metadata_json: '{}' })).toBeNull();
    expect(resolveDocSourceUrl({ source_path: null, metadata_json: null })).toBeNull();
  });
});

describe('带出处问答引用带 sourceUrl（真库）', () => {
  it('浏览器收录的文档：有效引用带原文 URL', async () => {
    const content = '线程池核心线程数 5，最大 10，队列容量 100。超出会新建线程执行。';
    const url = 'https://example.com/thread-pool';
    const cap = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: '线程池', content, url });
    const answer: QaAnswer = {
      answer: 'x', facts: [], inferences: [], conflicts: [], gaps: [],
      citations: [{ claimId: 'c1', sourceDocId: cap.docId, sourceVersion: 1, quote: '线程池核心线程数 5，最大 10，队列容量 100。' }],
    };
    const v = validateQaCitations(answer);
    expect(v.citations.length).toBe(1);
    expect(v.citations[0].sourceUrl).toBe(url);
  });

  it('无 URL 的本地文档：sourceUrl 为 null（不硬造链接）', async () => {
    const content = '纯手工录入的一段资料，没有出处地址。';
    const doc = await addKnowledgeDoc(USER, BASE, { name: '本地资料', content });
    const answer: QaAnswer = {
      answer: 'x', facts: [], inferences: [], conflicts: [], gaps: [],
      citations: [{ claimId: 'c1', sourceDocId: doc.doc.id, sourceVersion: 1, quote: '纯手工录入的一段资料，没有出处地址。' }],
    };
    // addKnowledgeDoc 不写 source_version，需补一版才能回查通过
    db.prepare(
      'INSERT INTO knowledge_source_version (id, doc_id, version, content_hash, raw_content, captured_at) VALUES (?, ?, 1, ?, ?, ?)',
    ).run('sv_local_' + doc.doc.id, doc.doc.id, 'h', content, Date.now());
    const v = validateQaCitations(answer);
    expect(v.citations.length).toBe(1);
    expect(v.citations[0].sourceUrl).toBeNull();
  });

  it('升级前无版本链的 v1 文档仍按正文回查，高版本保持拒绝', async () => {
    const content = '旧版公版书导入留下的章节正文。';
    const doc = await addKnowledgeDoc(USER, BASE, { name: '旧版公版书 · 第一章', content });
    const baseAnswer: QaAnswer = {
      answer: 'x', facts: [], inferences: [], conflicts: [], gaps: [],
      citations: [{ claimId: 'c1', sourceDocId: doc.doc.id, sourceVersion: 1, quote: '旧版公版书导入留下的章节正文。' }],
    };
    const v1 = validateQaCitations(baseAnswer);
    expect(v1.citations).toHaveLength(1);
    expect(v1.invalidCitations).toHaveLength(0);

    const v2 = validateQaCitations({
      ...baseAnswer,
      citations: [{ ...baseAnswer.citations[0], sourceVersion: 2 }],
    });
    expect(v2.citations).toHaveLength(0);
    expect(v2.invalidCitations[0].reason).toBe('来源版本不存在');
  });
});

describe('检索结果带 sourceUrl（真库）', () => {
  it('searchAllKnowledgeBases 命中项带原文 URL', async () => {
    const content = 'Redis 持久化 RDB 与 AOF 的区别。';
    await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: 'Redis', content, url: 'https://example.com/redis' });
    const hits = searchAllKnowledgeBases(USER, 'Redis 持久化', 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].sourceUrl).toBe('https://example.com/redis');
  });
});
