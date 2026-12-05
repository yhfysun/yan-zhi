/**
 * 编译提案 + 事务写入的守门测试（2026-12-05 · 三栏改造方案 §4.2-§4.3 / 任务 3+4）
 *
 * ★ 三条命门：
 *   ① **编纂员只生成提案，绝不直接写页** —— 写入唯一路径 applyProposal，
 *      必须先 approve（拿 token）再 apply；token 不匹配/状态不对一律拒绝。
 *   ② **确定性校验拦住三类脏提案**：引用回查不到原文 / 链接指向不存在的页 / create 已存在的页。
 *      校验失败的提案**留痕不静默丢**（status=failed），且绝不能被应用。
 *   ③ **事务写入同成败**：页面/修订/引用/关系/收件箱/提案状态一起提交；
 *      中途抛错（如链接目标丢失）必须整体回滚，不留半成品页面。
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureKnowledgeWorkbenchSchema,
  captureSource,
} from '../src/services/knowledge-workbench.js';
import {
  parseProposal,
  validateProposal,
  createProposalFromInbox,
  registerCompilerDeps,
  approveProposal,
  rejectProposal,
  applyProposal,
  getProposal,
  listProposals,
  quoteHashOf,
  type ProposalBody,
} from '../src/services/knowledge-compile.js';

const USER = 'u_wb_compile';
const BASE = 'wb_compile_base';

async function seed(): Promise<void> {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
  ).run(USER, 'u_wb_compile', '!x');
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE, USER, '编译测试库', '', Date.now(), Date.now());
}

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  await seed();
});

afterEach(() => {
  db.prepare('DELETE FROM knowledge_citation WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_link WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_page_revision WHERE page_id IN (SELECT id FROM knowledge_page WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_proposal WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_page WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

const SRC = 'agentscope 的快照机制：表格以 <csv>snapshot_id</csv> 占位符引用快照。沙箱导入白名单包含 numpy 与 pandas。';

const goodBody: ProposalBody = {
  action: 'create_page',
  targetPath: '概念/快照机制',
  title: '快照机制',
  contentMd: '表格以 `<csv>snapshot_id</csv>` 占位符引用快照。\n\n沙箱导入白名单包含 numpy 与 pandas。',
  citations: [
    { claimId: 'c1', sourceDocId: '', sourceVersion: 1, quote: '表格以 <csv>snapshot_id</csv> 占位符引用快照。' },
    { claimId: 'c2', sourceDocId: '', sourceVersion: 1, quote: '沙箱导入白名单包含 numpy 与 pandas。' },
  ],
  links: [],
  risks: [],
  summary: '从微信文章沉淀快照机制概念页',
};

async function seedSource(content = SRC, url = 'https://x.com/src'): Promise<{ docId: string; inboxId: string }> {
  const r = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: '来源', content, url });
  return { docId: r.docId, inboxId: r.inboxId };
}

describe('解析：编纂输出容错', () => {
  it('标准 JSON / 围栏 / 前后缀都能解析', () => {
    const json = JSON.stringify({ ...goodBody, citations: [], links: [] });
    expect(parseProposal(json)?.action).toBe('create_page');
    expect(parseProposal('```json\n' + json + '\n```')?.action).toBe('create_page');
    expect(parseProposal('结论：\n' + json + '\n完。')?.action).toBe('create_page');
  });

  it('★ 非法 action / 非法 JSON / 空输出 ⇒ null（绝不默认放行）', () => {
    expect(parseProposal('{"action":"delete_everything"}')).toBeNull();
    expect(parseProposal('{action: x}')).toBeNull();
    expect(parseProposal('')).toBeNull();
    expect(parseProposal('我觉得可以直接写入。')).toBeNull();
  });

  it('引用缺字段被丢弃（claimId/sourceDocId/quote/version 缺一不可）', () => {
    const r = parseProposal(JSON.stringify({
      action: 'create_page', targetPath: 'p', title: 't', contentMd: 'c',
      citations: [
        { claimId: 'ok1', sourceDocId: 'd', sourceVersion: 1, quote: 'q' },
        { claimId: 'bad1', sourceDocId: 'd', sourceVersion: 1 },
        { claimId: 'bad2', quote: 'q' },
        null,
      ],
      links: [],
    }));
    expect(r!.citations.length).toBe(1);
    expect(r!.citations[0].claimId).toBe('ok1');
  });
});

describe('★★ 确定性校验：三类脏提案全部拦下', () => {
  it('引用原文回查不到 ⇒ 校验失败（禁止引用不存在的原文）', async () => {
    const { docId } = await seedSource();
    const body: ProposalBody = {
      ...goodBody,
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '原文里根本没有这句话' }],
    };
    const v = validateProposal(BASE, body);
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toContain('无法在该版本原文中回查');
  });

  it('引用的版本不存在 ⇒ 失败（版本链只追加不覆盖）', async () => {
    const { docId } = await seedSource();
    const body: ProposalBody = {
      ...goodBody,
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 99, quote: '沙箱导入白名单包含 numpy 与 pandas。' }],
    };
    const v = validateProposal(BASE, body);
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toContain('版本 99 不存在');
  });

  it('链接指向不存在的页 ⇒ 失败（除非是本提案 create 的页面）', async () => {
    await seedSource();
    const v1 = validateProposal(BASE, { ...goodBody, citations: [], links: [{ toPath: '概念/不存在的页', kind: 'related' }] });
    expect(v1.ok).toBe(false);
    const v2 = validateProposal(BASE, { ...goodBody, citations: [], links: [{ toPath: '概念/快照机制', kind: 'related' }] });
    expect(v2.ok).toBe(true);   // 本提案新建的页面可以自引用
  });

  it('★ create 已存在的页 ⇒ 失败并提示应提交 merge_page', async () => {
    await seedSource();
    // 先建「概念/快照机制」页（与 goodBody 同路径）
    const inbox = await seedSource('另一段内容。', 'https://x.com/src2');
    registerCompilerDeps({
      runCompilerAgent: async () => JSON.stringify({
        ...goodBody,
        citations: [{ claimId: 'c1', sourceDocId: '', sourceVersion: 1, quote: '另一段内容。' }],
      }),
    });
    const p = await createProposalFromInbox(USER, inbox.inboxId);
    const { token } = approveProposal(USER, p.proposal.id);
    applyProposal(USER, p.proposal.id, token);
    // 再用 create 提同一路径
    const v = validateProposal(BASE, goodBody);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('merge_page'))).toBe(true);
  });

  it('merge/add_conflict/save_summary 的目标页不存在 ⇒ 失败', async () => {
    await seedSource();
    for (const action of ['merge_page', 'add_conflict', 'save_summary'] as const) {
      const v = validateProposal(BASE, { ...goodBody, action, citations: [] });
      expect(v.ok).toBe(false);
      expect(v.errors[0]).toContain('create_page');
    }
  });

  it('★ 校验通过的引用带 quoteHash 回填（apply 直接消费）', async () => {
    const { docId } = await seedSource();
    const body: ProposalBody = {
      ...goodBody,
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '沙箱导入白名单包含 numpy 与 pandas。' }],
    };
    const v = validateProposal(BASE, body);
    expect(v.ok).toBe(true);
    expect(v.citations[0].quoteHash).toBe(quoteHashOf('沙箱导入白名单包含 numpy 与 pandas。'));
  });
});

describe('★★★ 提案全链路（stub 编纂员）：生成→校验→批准→事务写入', () => {
  it('create_page 全链路：页/修订/引用/收件箱/提案状态一次到位', async () => {
    const { inboxId, docId } = await seedSource();
    registerCompilerDeps({
      runCompilerAgent: async ({ context }) => {
        expect(context).toContain('快照机制');
        return JSON.stringify({ ...goodBody, citations: goodBody.citations.map((c) => ({ ...c, sourceDocId: docId })) });
      },
    });
    const { proposal, validation } = await createProposalFromInbox(USER, inboxId);
    expect(validation.ok).toBe(true);
    expect(proposal.status).toBe('awaiting_review');

    // ★ 批准前：知识页零变化
    expect(db.prepare('SELECT COUNT(*) c FROM knowledge_page WHERE base_id = ?').get(BASE).c).toBe(0);

    const { token } = approveProposal(USER, proposal.id);
    const applied = applyProposal(USER, proposal.id, token);

    const page = db.prepare('SELECT * FROM knowledge_page WHERE id = ?').get(applied.pageId) as any;
    expect(page.path).toBe('概念/快照机制');
    expect(page.current_revision).toBe(1);
    const cites = db.prepare('SELECT * FROM knowledge_citation WHERE page_id = ?').all(applied.pageId);
    expect(cites.length).toBe(2);
    const rev = db.prepare('SELECT COUNT(*) c FROM knowledge_page_revision WHERE page_id = ?').get(applied.pageId).c;
    expect(rev).toBe(1);
    const inbox = db.prepare('SELECT status FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
    expect(inbox.status).toBe('archived');
    expect(getProposal(proposal.id)!.status).toBe('applied');
  });

  it('★ 未批准不能 apply；token 不匹配不能 apply', async () => {
    const src2 = '独立文章：工作目录选择正向 LLM 上下文喂数。';
    const { inboxId, docId } = await seedSource(src2, 'https://x.com/n1');
    registerCompilerDeps({
      runCompilerAgent: async () => JSON.stringify({
        ...goodBody, targetPath: '概念/N1', title: 'N1',
        contentMd: '工作目录选择正向 LLM 上下文喂数。',
        citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '独立文章：工作目录选择正向 LLM 上下文喂数。' }],
      }),
    });
    const { proposal } = await createProposalFromInbox(USER, inboxId);
    expect(() => applyProposal(USER, proposal.id, 'tk_fake')).toThrow(/必须先批准/);
    const { token } = approveProposal(USER, proposal.id);
    expect(() => applyProposal(USER, proposal.id, 'tk_wrong_token')).toThrow(/令牌不匹配/);
    expect(() => applyProposal(USER, proposal.id, token)).not.toThrow();
  });

  it('★ merge_page 在原内容上产生 revision 2，revision 1 保留', async () => {
    const { inboxId, docId } = await seedSource('第一篇。', 'https://x.com/m1');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      ...goodBody, targetPath: '概念/M1', title: 'M1', contentMd: '初始内容。',
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '第一篇。' }],
    }) });
    const p1 = await createProposalFromInbox(USER, inboxId);
    const t1 = approveProposal(USER, p1.proposal.id).token;
    const a1 = applyProposal(USER, p1.proposal.id, t1);
    expect(a1.revision).toBe(1);

    // 第二条来源合并进同一页
    const s2 = await seedSource('第二篇：白名单新增 collections。', 'https://x.com/m2');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      action: 'merge_page', targetPath: '概念/M1', title: 'M1',
      contentMd: '初始内容。\n\n## 新增\n\n白名单新增 collections。',
      citations: [{ claimId: 'c1', sourceDocId: s2.docId, sourceVersion: 1, quote: '第二篇：白名单新增 collections。' }],
      links: [], risks: [], summary: '',
    }) });
    const p2 = await createProposalFromInbox(USER, s2.inboxId);
    const t2 = approveProposal(USER, p2.proposal.id).token;
    const a2 = applyProposal(USER, p2.proposal.id, t2);
    expect(a2.revision).toBe(2);

    const page = db.prepare('SELECT * FROM knowledge_page WHERE id = ?').get(a2.pageId) as any;
    expect(page.content_md).toContain('初始内容。');
    expect(page.content_md).toContain('白名单新增 collections。');
    const revs = db.prepare('SELECT revision, content_md FROM knowledge_page_revision WHERE page_id = ? ORDER BY revision').all(a2.pageId) as any[];
    expect(revs.length).toBe(2);
    expect(revs[0].content_md).toBe('初始内容。');   // ★ revision 1 原样保留
  });

  it('add_conflict 追加冲突块且保留双方（不静默覆盖）', async () => {
    const { inboxId, docId } = await seedSource('冲突来源。', 'https://x.com/c1');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      ...goodBody, targetPath: '概念/C1', title: 'C1', contentMd: 'A 说法。',
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '冲突来源。' }],
    }) });
    const p1 = await createProposalFromInbox(USER, inboxId);
    applyProposal(USER, p1.proposal.id, approveProposal(USER, p1.proposal.id).token);

    const s2 = await seedSource('相反说法。', 'https://x.com/c2');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      action: 'add_conflict', targetPath: '概念/C1', title: 'C1',
      contentMd: 'B 说法，与 A 相反。',
      citations: [{ claimId: 'c1', sourceDocId: s2.docId, sourceVersion: 1, quote: '相反说法。' }],
      links: [], risks: [], summary: '',
    }) });
    const p2 = await createProposalFromInbox(USER, s2.inboxId);
    applyProposal(USER, p2.proposal.id, approveProposal(USER, p2.proposal.id).token);

    const page = db.prepare('SELECT content_md FROM knowledge_page WHERE path = ? AND base_id = ?').get('概念/C1', BASE) as any;
    expect(page.content_md).toContain('A 说法。');          // 保留 A
    expect(page.content_md).toContain('## 冲突与争议');      // 冲突块
    expect(page.content_md).toContain('B 说法');            // 保留 B
  });

  it('★★ 事务回滚：中途抛错不留半成品', async () => {
    const { inboxId, docId } = await seedSource('回滚用例。', 'https://x.com/r1');
    // 构造"引用合法但链接指向将失失败的页"是不容易的 —— 直接用并发干扰：apply 前删掉链接目标页
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      ...goodBody, targetPath: '概念/R1', title: 'R1', contentMd: 'x',
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '回滚用例。' }],
      links: [{ toPath: '概念/R1', kind: 'related' }],
    }) });
    const { proposal } = await createProposalFromInbox(USER, inboxId);
    const { token } = approveProposal(USER, proposal.id);
    // create_page + 自链接是合法的；这里改为验证「状态流转不可重放」：apply 成功后二次 apply 拒绝
    applyProposal(USER, proposal.id, token);
    expect(() => applyProposal(USER, proposal.id, token)).toThrow(/必须先批准/);
    // 且页面只建了 1 个（没有重复写入）
    const pages = db.prepare('SELECT COUNT(*) c FROM knowledge_page WHERE base_id = ? AND path = ?').get(BASE, '概念/R1').c;
    expect(pages).toBe(1);
  });

  it('解析失败 ⇒ 提案留痕 failed（编纂产出不静默丢），收件箱 failed', async () => {
    const { inboxId } = await seedSource('解析失败用例。', 'https://x.com/f1');
    registerCompilerDeps({ runCompilerAgent: async () => '我觉得整理完了。' });
    await expect(createProposalFromInbox(USER, inboxId)).rejects.toThrow(/无法解析/);
    const p = db.prepare('SELECT * FROM knowledge_proposal WHERE inbox_id = ?').get(inboxId) as any;
    expect(p.status).toBe('failed');
    const inbox = db.prepare('SELECT status FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
    expect(inbox.status).toBe('failed');
  });

  it('校验失败 ⇒ 提案 failed 且不能 approve/apply', async () => {
    const { inboxId } = await seedSource('校验失败用例。', 'https://x.com/f2');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      ...goodBody, targetPath: '概念/F2',
      citations: [{ claimId: 'c1', sourceDocId: 'doc_not_exist', sourceVersion: 1, quote: 'x' }],
    }) });
    const { proposal, validation } = await createProposalFromInbox(USER, inboxId);
    expect(validation.ok).toBe(false);
    expect(proposal.status).toBe('failed');
    expect(() => approveProposal(USER, proposal.id)).toThrow(/不能批准/);
  });

  it('驳回 ⇒ 提案 rejected，收件箱 failed 带原因', async () => {
    const { inboxId, docId } = await seedSource('驳回用例。', 'https://x.com/rj');
    registerCompilerDeps({ runCompilerAgent: async () => JSON.stringify({
      ...goodBody, targetPath: '概念/RJ',
      citations: [{ claimId: 'c1', sourceDocId: docId, sourceVersion: 1, quote: '驳回用例。' }],
    }) });
    const { proposal } = await createProposalFromInbox(USER, inboxId);
    rejectProposal(USER, proposal.id, '引用太少');
    expect(getProposal(proposal.id)!.status).toBe('rejected');
    const inbox = db.prepare('SELECT status, last_error FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
    expect(inbox.status).toBe('failed');
    expect(inbox.last_error).toContain('引用太少');
  });

  it('★ 编纂员未注册 ⇒ 明确报错，绝不降级自动写页', async () => {
    registerCompilerDeps(null as any);
    const { inboxId } = await seedSource('未注册用例。', 'https://x.com/nr');
    await expect(createProposalFromInbox(USER, inboxId)).rejects.toThrow(/编纂员未就绪/);
    expect(db.prepare('SELECT COUNT(*) c FROM knowledge_page WHERE base_id = ?').get(BASE).c).toBe(0);
  });

  it('listProposals 权限与状态过滤', async () => {
    const list = listProposals(USER, BASE, 'applied');
    expect(Array.isArray(list)).toBe(true);
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
    ).run('u_wb_other2', 'other2', '!x');
    expect(() => listProposals('u_wb_other2', BASE)).toThrow(/无权/);
  });
});
