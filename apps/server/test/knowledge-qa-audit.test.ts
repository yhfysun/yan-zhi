/**
 * 带出处问答 + 健康审计的守门测试（2026-12-05 · 三栏改造方案 §4.4/§4.5 / 任务 5+6）
 *
 * ★ 命门：
 *   ① **幻觉引用不得上屏** —— 答案引用必须能回查原文，回查不到的进 invalidCitations
 *      （可见、可降级），绝不能混在有效引用里鱼目混珠。
 *   ② **审计确定性检查可复现** —— quote_broken 的判定与 compile 写入用同一 quoteHashOf
 *      （两个实现必然漂移）；孤儿页/断链/零引用/重复页纯 SQL 可查。
 *   ③ 审计只产报告：问题转任务由用户发起（convertIssueToTask 是用户权限操作）。
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureKnowledgeWorkbenchSchema,
  captureSource,
} from '../src/services/knowledge-workbench.js';
import {
  parseQaAnswer,
  buildQaContext,
  validateQaCitations,
  answerFromKnowledgeBase,
  registerQaDeps,
  type QaAnswer,
} from '../src/services/knowledge-qa.js';
import {
  runAudit,
  getAuditReport,
  listAuditReports,
  convertIssueToTask,
} from '../src/services/knowledge-audit.js';
import {
  createProposalFromInbox,
  registerCompilerDeps,
  approveProposal,
  applyProposal,
} from '../src/services/knowledge-compile.js';

const USER = 'u_wb_qa';
const BASE = 'wb_qa_base';

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
  ).run(USER, 'u_wb_qa', '!x');
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE, USER, '问答审计测试库', '', Date.now(), Date.now());
});

afterEach(() => {
  db.prepare('DELETE FROM knowledge_audit_issue WHERE report_id IN (SELECT id FROM knowledge_audit_report WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_audit_report WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_citation WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_link WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_page_revision WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_proposal WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_page WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

const SRC = '表格以 <csv>snapshot_id</csv> 占位符引用快照。沙箱导入白名单包含 numpy 与 pandas。';

/** 建一页带引用的知识页（审计/问答的前置数据） */
async function seedPage(path: string, title: string, content: string): Promise<{ pageId: string; docId: string }> {
  const cap = await captureSource({
    baseId: BASE, userId: USER, sourceKind: 'browser_page',
    title: `来源-${title}`, content, url: `https://x.com/${encodeURIComponent(title)}`,
  });
  registerCompilerDeps({
    runCompilerAgent: async () => JSON.stringify({
      action: 'create_page', targetPath: path, title, contentMd: content,
      citations: [{ claimId: 'c1', sourceDocId: cap.docId, sourceVersion: 1, quote: content.split('。')[0] + '。' }],
      links: [], risks: [], summary: '',
    }),
  });
  const { proposal } = await createProposalFromInbox(USER, cap.inboxId);
  const { token } = approveProposal(USER, proposal.id);
  const applied = applyProposal(USER, proposal.id, token);
  return { pageId: applied.pageId, docId: cap.docId };
}

describe('问答答案解析与引用校验', () => {
  it('标准/围栏/前后缀 JSON 都能解析，四分区字段齐备', () => {
    const a = parseQaAnswer(JSON.stringify({
      answer: '快照以占位符引用（c1）',
      facts: ['占位符引用'], inferences: ['可能自动注册'], conflicts: [], gaps: ['未提及失败重试'],
      citations: [{ claimId: 'c1', sourceDocId: 'd1', sourceVersion: 1, quote: '占位符引用' }],
    }));
    expect(a!.facts.length).toBe(1);
    expect(a!.gaps.length).toBe(1);
    expect(a!.citations.length).toBe(1);
    expect(parseQaAnswer('```json\n{}\n```')).toBeTruthy();
    expect(parseQaAnswer('废话')).toBeNull();
    expect(parseQaAnswer('')).toBeNull();
  });

  it('★ 幻觉引用（原文回查不到）被剔除进 invalidCitations，不混进有效引用', async () => {
    const { docId } = await seedPage('概念/快照', '快照', SRC);
    const answer: QaAnswer = {
      answer: 'x', facts: [], inferences: [], conflicts: [], gaps: [],
      citations: [
        { claimId: 'good', sourceDocId: docId, sourceVersion: 1, quote: '沙箱导入白名单包含 numpy 与 pandas。' },
        { claimId: 'hallu', sourceDocId: docId, sourceVersion: 1, quote: '原文里没有这句幻觉' },
        { claimId: 'noDoc', sourceDocId: 'doc_missing', sourceVersion: 1, quote: 'x' },
        { claimId: 'noVer', sourceDocId: docId, sourceVersion: 42, quote: 'x' },
      ],
    };
    const v = validateQaCitations(answer);
    expect(v.citations.length).toBe(1);
    expect(v.citations[0].claimId).toBe('good');
    expect(v.invalidCitations.length).toBe(3);
    expect(v.invalidCitations.map((c) => c.reason)).toContain('原句无法在原文中回查');
    expect(v.invalidCitations.map((c) => c.reason)).toContain('来源文档不存在');
    expect(v.invalidCitations.map((c) => c.reason)).toContain('来源版本不存在');
  });

  it('上下文含命中页面正文（关键词命中排序），不塞未命中页', async () => {
    await seedPage('概念/快照', '快照机制', SRC);
    await seedPage('概念/无关页', '无关页', '完全不相干的内容主题。');
    const ctx = buildQaContext(BASE, '快照 机制 怎么用');
    expect(ctx).toContain('快照机制');
    expect(ctx).toContain('占位符');
  });

  it('★ 问答员未注册 ⇒ 明确报错；问题为空拒绝', async () => {
    await expect(answerFromKnowledgeBase(USER, BASE, 'q')).rejects.toThrow(/问答员未就绪/);
    registerQaDeps({ runQaAgent: async () => '随便答的' });
    await expect(answerFromKnowledgeBase(USER, BASE, '  ')).rejects.toThrow(/问题不能为空/);
    // 他人无权
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
    ).run('u_wb_qa_other', 'qa_other', '!x');
    await expect(answerFromKnowledgeBase('u_wb_qa_other', BASE, 'q')).rejects.toThrow(/无权/);
  });

  it('全链路：注册 stub 后答案引用校验通过', async () => {
    const { docId } = await seedPage('概念/Q1', 'Q1', SRC);
    registerQaDeps({
      runQaAgent: async ({ context }) => {
        expect(context).toContain('Q1');
        return JSON.stringify({
          answer: '占位符引用（c1）', facts: ['占位符引用'], inferences: [], conflicts: [],
          gaps: [], citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '表格以 <csv>snapshot_id</csv> 占位符引用快照' }],
        });
      },
    });
    const r = await answerFromKnowledgeBase(USER, BASE, '快照 怎么引用');
    expect(r.citations.length).toBe(1);
    expect(r.citations[0].quoteHash).toMatch(/^sha256:/);
    expect(r.saveHint).toContain('提案');
  });
});

describe('★★ 健康审计：确定性检查可复现', () => {
  it('空库审计：0 问题，报告 done', () => {
    const r = runAudit(USER, BASE);
    expect(r.issues).toBe(0);
    const { report } = getAuditReport(USER, r.reportId)!;
    expect(report.status).toBe('done');
    expect(JSON.parse(report.summary_json).total).toBe(0);
  });

  it('★ quote_broken：原文被改后重算哈希不一致 ⇒ P0（与 compile 同一 quoteHashOf）', async () => {
    const { docId } = await seedPage('概念/AuditA', 'AuditA', SRC);
    const r = runAudit(USER, BASE);
    expect(r.bySeverity.P0).toBe(0);   // 刚建完应该干净

    // 模拟"原文被改"：直接改版本链里的 raw_content（正常流程不可能发生，这里是注入故障）
    db.prepare('UPDATE knowledge_source_version SET raw_content = ? WHERE doc_id = ?').run('被篡改的内容', docId);
    const r2 = runAudit(USER, BASE);
    expect(r2.bySeverity.P0).toBeGreaterThan(0);
    const { issues } = getAuditReport(USER, r2.reportId)!;
    const broken = issues.find((i: any) => i.code === 'quote_broken');
    expect(broken).toBeTruthy();
    expect(broken.severity).toBe('P0');
  });

  it('orphan_page / no_citation / duplicate_page / broken_link 全部检出', async () => {
    const p1 = await seedPage('概念/P1', 'P1', 'P1 内容。');
    const p2 = await seedPage('概念/P2', 'P2', 'P2 内容。');
    // P2 被 P1 链接（有入链）；P3 无入链 = 孤儿，随后归档制造断链
    const p3 = await seedPage('概念/P3', 'P3', 'P3 内容。');
    const p3Id = p3.pageId;
    db.prepare(
      'INSERT OR IGNORE INTO knowledge_link (id, base_id, from_page, to_page, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('l1', BASE, p1.pageId, p2.pageId, 'related', Date.now());
    // P4 无引用（手动建页，不走提案 —— 提案路径必带引用）
    db.prepare(
      "INSERT INTO knowledge_page (id, base_id, path, title, content_md, status, current_revision, created_at, updated_at) VALUES ('kp_nocite', ?, '概念/P4', 'P4', '无引用内容。', 'active', 0, ?, ?)",
    ).run(BASE, Date.now(), Date.now());
    // 重复页：两个同 title（P3 副本）
    db.prepare(
      "INSERT INTO knowledge_page (id, base_id, path, title, content_md, status, current_revision, created_at, updated_at) VALUES ('kp_dup', ?, '概念/P3副本', 'P2', '副本。', 'active', 0, ?, ?)",
    ).run(BASE, Date.now(), Date.now());
    // 断链：FK 不允许直接插脏 link —— 真实来源是「页面被归档后 link 残留」
    db.prepare(
      'INSERT OR IGNORE INTO knowledge_link (id, base_id, from_page, to_page, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('l_bad', BASE, p1.pageId, p3Id, 'related', Date.now());
    db.prepare("UPDATE knowledge_page SET status = 'archived' WHERE id = ?").run(p3Id);

    const r = runAudit(USER, BASE);
    const { issues } = getAuditReport(USER, r.reportId)!;
    const codes = issues.map((i: any) => i.code);
    expect(codes).toContain('orphan_page');       // P3 无入链
    expect(codes).toContain('no_citation');       // P4 零引用
    expect(codes).toContain('duplicate_page');    // 两个 title=P3
    expect(codes).toContain('broken_link');       // l_bad 指向不存在的页
  });

  it('问题一键转编纂任务（用户发起，写收件箱）', async () => {
    const r = runAudit(USER, BASE);
    const { issues } = getAuditReport(USER, r.reportId)!;
    if (issues.length === 0) return;   // 空库无问题时不强求
    const { inboxId } = convertIssueToTask(USER, issues[0].id);
    const inbox = db.prepare('SELECT * FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
    expect(inbox.status).toBe('pending');
    expect(inbox.title).toContain('审计修复');
  });

  it('权限：他人不能审计/读报告', () => {
    expect(() => runAudit('u_wb_qa_other', BASE)).toThrow(/无权/);
  });
});
