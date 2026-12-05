/**
 * 知识工作台 · 编译层（2026-12-05 · 三栏改造方案 §4.2-§4.3 / 任务 3+4）
 *
 * ★ 铁律（方案 §5.2/§5.3，破坏任何一条都是「知识库污染」）：
 *   ① 编纂员**只生成提案**，绝不直接写知识页 —— 写入唯一路径是 applyProposal，
 *      且必须带用户批准时签发的 approved_token；
 *   ② 提案先过**确定性校验**（引用存在/原文可回查/链接可解析）—— 校验失败不得进入待审核；
 *   ③ 确认写入 = **单事务**：页面修订 + 引用 + 关系 + 收件箱状态 + 提案状态同成败，
 *      不出现「页面写了但索引/收件箱没更新」的半成品。
 *
 * ★ 编纂员的 LLM 调用不在本文件（依赖注入与 planDeps 同模式）：
 *   调用方（路由/编排器）注册 runCompilerAgent 执行器；未注册时 createProposalFromInbox
 *   明确报「编纂员未就绪」，绝不降级为"自动写页"。
 */

import { randomUUID, createHash } from 'node:crypto';
import { db } from '../db.js';
import { ensureKnowledgeWorkbenchSchema } from './knowledge-workbench.js';

export type ProposalKind = 'create_page' | 'merge_page' | 'add_conflict' | 'save_summary' | 'no_action';

export interface ProposalCitation {
  claimId: string;
  sourceDocId: string;
  sourceVersion: number;
  chunkId?: string | null;
  /** 引用的原句（必须能在该版本的原文中回查到） */
  quote: string;
}

export interface ProposalLink {
  /** 目标页 path；须已存在，或在本提案 create_page 的 targetPath 中 */
  toPath: string;
  kind: 'related' | 'parent_of' | 'conflicts_with' | 'supersedes';
}

export interface ProposalBody {
  action: ProposalKind;
  targetPath: string;
  title: string;
  contentMd: string;
  citations: ProposalCitation[];
  links: ProposalLink[];
  /** 事实、推断、待核验标签：审核页展示，不参与校验 */
  labels?: Array<{ claimId: string; kind: 'fact' | 'inference' | 'unverified' }>;
  risks: string[];
  summary: string;
}

/* ------------------------------------------------------------------ *
 * 解析（照 parseReviewResult 的容错模式：围栏/前后缀/非法 JSON）
 * ------------------------------------------------------------------ */

/** 解析失败 ⇒ 返回 null（由调用方记为失败提案），**绝不默认当成 no_action 放行** */
export function parseProposal(raw: string): ProposalBody | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj: any;
  try {
    obj = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
  const action = String(obj?.action || '');
  if (!['create_page', 'merge_page', 'add_conflict', 'save_summary', 'no_action'].includes(action)) return null;
  return {
    action: action as ProposalKind,
    targetPath: String(obj?.targetPath || '').trim(),
    title: String(obj?.title || '').trim(),
    contentMd: String(obj?.contentMd ?? ''),
    citations: Array.isArray(obj?.citations) ? obj.citations.map(normalizeCitation).filter((c: any): c is ProposalCitation => c !== null) : [],
    links: Array.isArray(obj?.links) ? obj.links.map(normalizeLink).filter((l: any): l is ProposalLink => l !== null) : [],
    labels: Array.isArray(obj?.labels) ? obj.labels : [],
    risks: Array.isArray(obj?.risks) ? obj.risks.map((r: unknown) => String(r)).filter(Boolean) : [],
    summary: String(obj?.summary || ''),
  };
}

function normalizeCitation(raw: any): ProposalCitation | null {
  if (!raw || typeof raw !== 'object') return null;
  const claimId = String(raw.claimId || '').trim();
  const sourceDocId = String(raw.sourceDocId || '').trim();
  const quote = String(raw.quote || '').trim();
  const version = Number(raw.sourceVersion);
  if (!claimId || !sourceDocId || !quote || !Number.isFinite(version)) return null;
  return {
    claimId, sourceDocId, quote,
    sourceVersion: Math.max(1, Math.floor(version)),
    chunkId: raw.chunkId ? String(raw.chunkId) : null,
  };
}

function normalizeLink(raw: any): ProposalLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const toPath = String(raw.toPath || '').trim();
  const kind = String(raw.kind || 'related');
  if (!toPath) return null;
  if (!['related', 'parent_of', 'conflicts_with', 'supersedes'].includes(kind)) return null;
  return { toPath, kind: kind as ProposalLink['kind'] };
}

/* ------------------------------------------------------------------ *
 * 确定性校验（引用回查 / 链接可解析）
 * ------------------------------------------------------------------ */

/** 空白归一化：模型抄原文常有换行/多空格差异，比对前压平 */
/** 空白归一化（导出供审计回查共用 —— 两处实现必然漂移） */
export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function quoteHashOf(quote: string): string {
  return `sha256:${createHash('sha256').update(normalizeWhitespace(quote), 'utf8').digest('hex')}`;
}

export interface ProposalValidation {
  ok: boolean;
  errors: string[];
  /** 校验通过后回填的规范化引用（含 quoteHash）—— apply 时直接消费 */
  citations: Array<ProposalCitation & { quoteHash: string }>;
}

/**
 * 确定性校验：
 *  - 引用存在：sourceDocId 在本库 + sourceVersion 在版本链 + quote 能在该版本原文中回查到；
 *  - 链接可解析：toPath 已存在，或等于本提案 create_page 的 targetPath；
 *  - merge/add_conflict/save_summary 的目标页必须已存在；create_page 的目标页必须不存在
 *    （存在 ⇒ 应该报 merge 而不是 create —— 防止编纂员"重复建页"）。
 */
export function validateProposal(baseId: string, body: ProposalBody): ProposalValidation {
  const errors: string[] = [];
  const out: Array<ProposalCitation & { quoteHash: string }> = [];

  if (body.action !== 'no_action' && !body.targetPath) {
    errors.push('缺少 targetPath');
  }

  for (const c of body.citations) {
    const doc = db.prepare(
      'SELECT id FROM knowledge_doc WHERE id = ? AND base_id = ?',
    ).get(c.sourceDocId, baseId) as any;
    if (!doc) { errors.push(`引用 ${c.claimId}：来源文档 ${c.sourceDocId} 不在本库`); continue; }
    const ver = db.prepare(
      'SELECT raw_content FROM knowledge_source_version WHERE doc_id = ? AND version = ?',
    ).get(c.sourceDocId, c.sourceVersion) as any;
    if (!ver) { errors.push(`引用 ${c.claimId}：版本 ${c.sourceVersion} 不存在（版本链只追加不覆盖）`); continue; }
    const raw = normalizeWhitespace(String(ver.raw_content || ''));
    const quote = normalizeWhitespace(c.quote);
    if (!raw.includes(quote)) {
      errors.push(`引用 ${c.claimId}：原句无法在该版本原文中回查（禁止引用不存在的原文）`);
      continue;
    }
    out.push({ ...c, quoteHash: quoteHashOf(c.quote) });
  }

  const existingPaths = new Set(
    (db.prepare('SELECT path FROM knowledge_page WHERE base_id = ? AND status = ?').all(baseId, 'active') as any[])
      .map((r) => r.path),
  );
  for (const l of body.links) {
    if (!existingPaths.has(l.toPath) && !(body.action === 'create_page' && l.toPath === body.targetPath)) {
      errors.push(`链接目标「${l.toPath}」不存在（也不是本提案新建的页面）`);
    }
  }

  if (body.action === 'create_page' && existingPaths.has(body.targetPath)) {
    errors.push(`页面「${body.targetPath}」已存在 —— 应提交 merge_page 而不是 create_page`);
  }
  if ((body.action === 'merge_page' || body.action === 'add_conflict' || body.action === 'save_summary')
    && !existingPaths.has(body.targetPath)) {
    errors.push(`页面「${body.targetPath}」不存在 —— 应提交 create_page`);
  }

  return { ok: errors.length === 0, errors, citations: out };
}

/* ------------------------------------------------------------------ *
 * 提案创建（编纂员出口）
 * ------------------------------------------------------------------ */

export interface ProposalRow {
  id: string;
  base_id: string;
  inbox_id: string | null;
  kind: string;
  proposal_json: string;
  validation_json: string;
  status: string;
  approved_token: string | null;
  applied_at: number | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}

export interface CompilerDeps {
  /** 编纂员执行器（LLM 调用由调用方注入，本模块不 import LLM 客户端） */
  runCompilerAgent: (input: { inboxId: string; context: string }) => Promise<string>;
}

let compilerDeps: CompilerDeps | null = null;
export function registerCompilerDeps(d: CompilerDeps): void { compilerDeps = d; }

/** 给编纂员的上下文包：待整理原文 + 库内已有页面索引（不塞整库正文） */
export function buildCompileContext(baseId: string, docId: string, docTitle: string, docContent: string): string {
  const pages = db.prepare(
    'SELECT path, title FROM knowledge_page WHERE base_id = ? AND status = ? ORDER BY path',
  ).all(baseId, 'active') as any[];
  const content = String(docContent || '').slice(0, 60_000);
  return [
    '# 编译任务（知识编纂员）',
    '',
    '## 待整理原文',
    `标题：${docTitle}`,
    content,
    '',
    '## 本库已有知识页（合并优先，勿重复建页）',
    pages.length ? pages.map((p) => `- ${p.path}（${p.title}）`).join('\n') : '（本库还没有知识页）',
    '',
    '## 你要输出的结构（严格只输出一个 JSON 对象，不要围栏、不要解释）',
    '{',
    '  "action": "create_page | merge_page | add_conflict | save_summary | no_action",',
    '  "targetPath": "概念/页面名",',
    '  "title": "页面标题",',
    '  "contentMd": "页面 Markdown 内容",',
    '  "citations": [ { "claimId": "c1", "sourceDocId": "来源doc id", "sourceVersion": 1, "quote": "支撑该结论的原文原句" } ],',
    '  "links": [ { "toPath": "概念/其它页", "kind": "related" } ],',
    '  "labels": [ { "claimId": "c1", "kind": "fact | inference | unverified" } ],',
    '  "risks": ["..."],',
    '  "summary": "一句话说明本提案做了什么"',
    '}',
    '',
    '## 硬性要求',
    '- contentMd 中的每个关键结论都要有 citation 支撑；quote 必须逐字摘自上方原文（可截取整句）。',
    '- 新资料优先合并已有页面（见上方索引），确实形成新概念才 create_page。',
    '- 原文与已有页面结论冲突时用 add_conflict，保留双方，不要静默覆盖。',
    '- 原文不值得沉淀时 action=no_action，contentMd 留空。',
    '- 你只能提交提案，不能直接写入知识页。',
  ].join('\n');
}

export interface CreateProposalResult {
  proposal: ProposalRow;
  validation: ProposalValidation;
}

/**
 * 从收件箱条目生成编纂提案。
 *
 * ★ 流程：inbox → 编纂员（依赖注入）→ 解析 → 确定性校验 → 落提案（awaiting_review）。
 *   校验失败也落提案（status=failed，errors 进 validation_json）——
 *   失败必须可见，不能静默丢掉编纂产出。
 */
export async function createProposalFromInbox(userId: string, inboxId: string): Promise<CreateProposalResult> {
  ensureKnowledgeWorkbenchSchema();
  if (!compilerDeps) throw new Error('编纂员未就绪（执行器未注册），不能自动编译');

  const inbox = db.prepare('SELECT * FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
  if (!inbox) throw new Error('收件箱条目不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(inbox.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  if (!inbox.doc_id) throw new Error('该收件箱条目尚未关联来源文档');

  const doc = db.prepare('SELECT * FROM knowledge_doc WHERE id = ?').get(inbox.doc_id) as any;
  if (!doc) throw new Error('来源文档不存在');

  db.prepare("UPDATE knowledge_inbox SET status = 'compiling', updated_at = ? WHERE id = ?").run(Date.now(), inboxId);

  let raw = '';
  try {
    raw = await compilerDeps.runCompilerAgent({
      inboxId,
      context: buildCompileContext(inbox.base_id, doc.id, doc.name, doc.content || ''),
    });
  } catch (e: any) {
    db.prepare("UPDATE knowledge_inbox SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?")
      .run(String(e?.message || e).slice(0, 500), Date.now(), inboxId);
    throw e;
  }

  return finishProposal(inbox.base_id, inboxId, raw);
}

/**
 * 手动编译：前端把编纂员产出的 JSON 直接提交（方案 Phase 0 的手工样例路径，
 * 也兼容用户用任意智能体生成后粘贴）。走与 agent 模式**同一条**解析+校验+落库链。
 */
export function createProposalManual(userId: string, inboxId: string, raw: string): CreateProposalResult {
  ensureKnowledgeWorkbenchSchema();
  const inbox = db.prepare('SELECT * FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
  if (!inbox) throw new Error('收件箱条目不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(inbox.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  db.prepare("UPDATE knowledge_inbox SET status = 'compiling', updated_at = ? WHERE id = ?").run(Date.now(), inboxId);
  return finishProposal(inbox.base_id, inboxId, String(raw || ''));
}

/** 解析 → 校验 → 落提案（agent 与 manual 共用；失败留痕不静默丢） */
function finishProposal(baseId: string, inboxId: string, raw: string): CreateProposalResult {
  const body = parseProposal(raw);
  const now = Date.now();
  const id = `pr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

  if (!body) {
    // 解析失败也留痕（status=failed），编纂产出不静默丢弃
    db.prepare(
      `INSERT INTO knowledge_proposal (id, base_id, inbox_id, kind, proposal_json, validation_json, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?, ?)`,
    ).run(id, baseId, inboxId, 'no_action', JSON.stringify({ raw: raw.slice(0, 8000) }),
      JSON.stringify({ ok: false, errors: ['编纂输出无法解析为结构化提案'] }), 'kb_compiler', now, now);
    db.prepare("UPDATE knowledge_inbox SET status = 'failed', last_error = '提案解析失败', updated_at = ? WHERE id = ?")
      .run(now, inboxId);
    throw new Error('编纂输出无法解析为结构化提案');
  }

  const validation = validateProposal(baseId, body);
  const status = validation.ok ? 'awaiting_review' : 'failed';
  db.prepare(
    `INSERT INTO knowledge_proposal (id, base_id, inbox_id, kind, proposal_json, validation_json, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, baseId, inboxId, body.action, JSON.stringify(body),
    JSON.stringify({ ok: validation.ok, errors: validation.errors }), status, 'kb_compiler', now, now);
  db.prepare(
    `UPDATE knowledge_inbox SET status = ?, last_error = ?, updated_at = ? WHERE id = ?`,
  ).run(validation.ok ? 'awaiting_review' : 'failed',
    validation.ok ? null : '提案校验未通过', now, inboxId);

  const proposal = getProposal(id)!;
  return { proposal, validation: { ...validation, citations: validation.citations } };
}

export function getProposal(id: string): ProposalRow | null {
  ensureKnowledgeWorkbenchSchema();
  return (db.prepare('SELECT * FROM knowledge_proposal WHERE id = ?').get(id) as any) || null;
}

export function listProposals(userId: string, baseId: string, status?: string): ProposalRow[] {
  ensureKnowledgeWorkbenchSchema();
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  return (status
    ? db.prepare('SELECT * FROM knowledge_proposal WHERE base_id = ? AND status = ? ORDER BY created_at DESC').all(baseId, status)
    : db.prepare('SELECT * FROM knowledge_proposal WHERE base_id = ? ORDER BY created_at DESC').all(baseId)) as ProposalRow[];
}

/* ------------------------------------------------------------------ *
 * 批准 + 事务写入（任务 4）
 * ------------------------------------------------------------------ */

/** 用户批准：签发 approved_token（apply 时凭 token 写入，防止提案被篡改后仍可应用） */
export function approveProposal(userId: string, proposalId: string): { token: string } {
  ensureKnowledgeWorkbenchSchema();
  const p = getProposal(proposalId);
  if (!p) throw new Error('提案不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(p.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  if (p.status !== 'awaiting_review') throw new Error(`提案状态为 ${p.status}，不能批准`);
  const token = `tk_${randomUUID().replace(/-/g, '')}`;
  db.prepare("UPDATE knowledge_proposal SET status = 'approved', approved_token = ?, updated_at = ? WHERE id = ?")
    .run(token, Date.now(), proposalId);
  return { token };
}

export function rejectProposal(userId: string, proposalId: string, reason?: string): void {
  ensureKnowledgeWorkbenchSchema();
  const p = getProposal(proposalId);
  if (!p) throw new Error('提案不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(p.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  if (p.status === 'applied') throw new Error('提案已应用，不能驳回');
  db.prepare("UPDATE knowledge_proposal SET status = 'rejected', updated_at = ? WHERE id = ?")
    .run(Date.now(), proposalId);
  if (p.inbox_id) {
    db.prepare("UPDATE knowledge_inbox SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?")
      .run(`提案被驳回：${reason || '用户拒绝'}`.slice(0, 500), Date.now(), p.inbox_id);
  }
}

/** 组装 contentMd 的新修订内容（merge/conflict/summary 在原内容上追加，create 直接用） */
function buildNextContent(action: ProposalKind, current: string, incoming: string): string {
  if (action === 'create_page') return incoming;
  const base = current.trim();
  const addition = incoming.trim();
  if (!addition) return base;
  if (action === 'add_conflict') {
    return `${base ? base + '\n\n' : ''}## 冲突与争议\n\n${addition}\n`;
  }
  if (action === 'save_summary') {
    return `${base ? base + '\n\n' : ''}## 补充摘要\n\n${addition}\n`;
  }
  return addition || base;   // merge_page：编纂员给出的合并后完整内容
}

/**
 * 事务写入（写入的**唯一路径**）。
 *
 * ★ 单事务：页面/修订/引用/关系/收件箱/提案 同成败 —— 任一步抛错整体回滚。
 * ★ 原始资料修改数为 0：本函数不触碰 knowledge_doc / knowledge_source_version。
 */
export function applyProposal(userId: string, proposalId: string, token: string): { pageId: string; revision: number } {
  ensureKnowledgeWorkbenchSchema();
  const p = getProposal(proposalId);
  if (!p) throw new Error('提案不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(p.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  if (p.status !== 'approved') throw new Error(`提案状态为 ${p.status}，必须先批准`);
  if (!p.approved_token || p.approved_token !== token) throw new Error('批准令牌不匹配，拒绝写入');
  if (p.inbox_id) {
    const inbox = db.prepare('SELECT status FROM knowledge_inbox WHERE id = ?').get(p.inbox_id) as any;
    if (inbox && inbox.status === 'failed') throw new Error('收件箱条目已失败，不能应用该提案');
  }

  const body = parseProposal(p.proposal_json);
  if (!body) throw new Error('提案内容无法解析，拒绝写入');
  const validation = validateProposal(p.base_id, body);
  if (!validation.ok) throw new Error(`提案校验未通过：${validation.errors[0]}`);

  const now = Date.now();
  const run = db.transaction((): { pageId: string; revision: number } => {
    let pageId: string;
    let nextRevision: number;
    let currentContent = '';

    const existing = db.prepare(
      'SELECT id, content_md, current_revision FROM knowledge_page WHERE base_id = ? AND path = ?',
    ).get(p.base_id, body.targetPath) as any;

    if (body.action === 'create_page') {
      pageId = `kp_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      nextRevision = 1;
      db.prepare(
        `INSERT INTO knowledge_page (id, base_id, path, title, content_md, status, current_revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
      ).run(pageId, p.base_id, body.targetPath, body.title || body.targetPath, body.contentMd, now, now);
    } else {
      if (!existing) throw new Error(`页面「${body.targetPath}」不存在`);
      pageId = existing.id;
      nextRevision = Number(existing.current_revision) + 1;
      currentContent = String(existing.content_md || '');
      const nextContent = buildNextContent(body.action, currentContent, body.contentMd);
      db.prepare(
        `INSERT INTO knowledge_page_revision (id, page_id, revision, content_md, proposal_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(`kr_${randomUUID().replace(/-/g, '').slice(0, 16)}`, pageId, nextRevision, nextContent, proposalId, now);
      db.prepare(
        'UPDATE knowledge_page SET content_md = ?, current_revision = ?, updated_at = ? WHERE id = ?',
      ).run(nextContent, nextRevision, now, pageId);
    }

    // create_page 也要留 revision 1（历史从第一版就开始）
    if (body.action === 'create_page') {
      db.prepare(
        `INSERT INTO knowledge_page_revision (id, page_id, revision, content_md, proposal_id, created_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
      ).run(`kr_${randomUUID().replace(/-/g, '').slice(0, 16)}`, pageId, body.contentMd, proposalId, now);
    }

    for (const c of validation.citations) {
      db.prepare(
        `INSERT INTO knowledge_citation (id, page_id, claim_id, source_doc_id, source_version, chunk_id, quote, quote_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(`kc_${randomUUID().replace(/-/g, '').slice(0, 16)}`, pageId, c.claimId,
        c.sourceDocId, c.sourceVersion, c.chunkId ?? null, c.quote, c.quoteHash, now);
    }

    for (const l of body.links) {
      const to = db.prepare(
        'SELECT id FROM knowledge_page WHERE base_id = ? AND path = ? AND status = ?',
      ).get(p.base_id, l.toPath, 'active') as any;
      if (!to) throw new Error(`链接目标页「${l.toPath}」解析失败`);
      db.prepare(
        `INSERT OR IGNORE INTO knowledge_link (id, base_id, from_page, to_page, kind, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(`kl_${randomUUID().replace(/-/g, '').slice(0, 16)}`, p.base_id, pageId, to.id, l.kind, now);
    }

    if (p.inbox_id) {
      db.prepare("UPDATE knowledge_inbox SET status = 'archived', updated_at = ? WHERE id = ?").run(now, p.inbox_id);
    }
    db.prepare("UPDATE knowledge_proposal SET status = 'applied', applied_at = ?, updated_at = ? WHERE id = ?")
      .run(now, now, proposalId);
    return { pageId, revision: nextRevision };
  });

  return run();
}
