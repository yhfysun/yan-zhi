/**
 * 用户手编知识页的守门测试（2026-12-05 用户实报「不能编辑知识？」）
 *
 * ★ 方案默认口径：允许手编，**走修订记录** —— 手编也是一版历史，不是覆盖。
 * ★ 铁律：只动 knowledge_page，绝不触碰 knowledge_doc（原始资料恒只读）。
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureKnowledgeWorkbenchSchema,
  captureSource,
  editKnowledgePage,
} from '../src/services/knowledge-workbench.js';
import {
  createProposalFromInbox,
  registerCompilerDeps,
  approveProposal,
  applyProposal,
} from '../src/services/knowledge-compile.js';

const USER = 'u_wb_edit';
const BASE = 'wb_edit_base';

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
  ).run(USER, 'u_wb_edit', '!x');
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE, USER, '手编测试库', '', Date.now(), Date.now());
});

afterEach(() => {
  db.prepare('DELETE FROM knowledge_citation WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_page_revision WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_page WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_proposal WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

async function seedPage(): Promise<{ pageId: string; docId: string; docContent: string }> {
  const content = '初始页面内容：快照以占位符引用。';
  const cap = await captureSource({
    baseId: BASE, userId: USER, sourceKind: 'browser_page', title: '来源', content, url: 'https://x.com/edit',
  });
  registerCompilerDeps({
    runCompilerAgent: async () => JSON.stringify({
      action: 'create_page', targetPath: '概念/手编页', title: '手编页', contentMd: content,
      citations: [{ claimId: 'c1', sourceDocId: cap.docId, sourceVersion: 1, quote: content }],
      links: [], risks: [], summary: '',
    }),
  });
  const { proposal } = await createProposalFromInbox(USER, cap.inboxId);
  const applied = applyProposal(USER, proposal.id, approveProposal(USER, proposal.id).token);
  const doc = db.prepare('SELECT content FROM knowledge_doc WHERE id = ?').get(cap.docId) as any;
  return { pageId: applied.pageId, docId: cap.docId, docContent: doc.content };
}

describe('★ 手编走修订记录', () => {
  it('编辑 → revision+1，旧内容在历史里保留', async () => {
    const { pageId } = await seedPage();
    const r = editKnowledgePage(USER, pageId, { title: '手编页（改）', contentMd: '手编后的新内容。' });
    expect(r.revision).toBe(2);   // 建页时 rev1，手编 = rev2

    const page = db.prepare('SELECT * FROM knowledge_page WHERE id = ?').get(pageId) as any;
    expect(page.content_md).toBe('手编后的新内容。');
    expect(page.title).toBe('手编页（改）');

    const revs = db.prepare('SELECT revision, content_md, proposal_id FROM knowledge_page_revision WHERE page_id = ? ORDER BY revision').all(pageId) as any[];
    expect(revs.length).toBe(2);
    expect(revs[0].content_md).toBe('初始页面内容：快照以占位符引用。');   // ★ 旧版保留
    expect(revs[1].proposal_id).toBeNull();                              // 手编无提案
  });

  it('★ 原始资料零改动：手编后 doc 的 content/hash/版本链原样', async () => {
    const { pageId, docId, docContent } = await seedPage();
    editKnowledgePage(USER, pageId, { contentMd: '怎么改页面都不影响原文。' });
    const doc = db.prepare('SELECT content, content_hash, is_readonly FROM knowledge_doc WHERE id = ?').get(docId) as any;
    expect(doc.content).toBe(docContent);        // 原文原样
    expect(doc.is_readonly).toBe(1);
    const vers = db.prepare('SELECT COUNT(*) c FROM knowledge_source_version WHERE doc_id = ?').get(docId).c;
    expect(vers).toBe(1);                        // 版本链没动
  });

  it('空内容 / 已归档页面 / 他人操作都拒绝', async () => {
    const { pageId } = await seedPage();
    expect(() => editKnowledgePage(USER, pageId, { contentMd: '   ' })).toThrow(/内容不能为空/);
    db.prepare("UPDATE knowledge_page SET status = 'archived' WHERE id = ?").run(pageId);
    expect(() => editKnowledgePage(USER, pageId, { contentMd: 'x' })).toThrow(/已归档/);
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
    ).run('u_wb_edit_other', 'other', '!x');
    db.prepare("UPDATE knowledge_page SET status = 'active' WHERE id = ?").run(pageId);
    expect(() => editKnowledgePage('u_wb_edit_other', pageId, { contentMd: 'x' })).toThrow(/无权/);
  });

  it('不存在的页面拒绝', () => {
    expect(() => editKnowledgePage(USER, 'kp_missing', { contentMd: 'x' })).toThrow(/不存在/);
  });
});
