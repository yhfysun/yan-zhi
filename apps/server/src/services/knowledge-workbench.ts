/**
 * 知识工作台服务（2026-12-05 · 知识工作台三栏改造实施方案）
 *
 * 本文件按方案 §七 任务分解逐块落地；任务 1 先落 schema 收口：
 *   - 9 张新表（收录层 KB_CAPTURE_DDL / 编译层 KB_COMPILE_DDL / 健康层 KB_AUDIT_DDL）
 *   - knowledge_doc 只读标记列迁移
 *
 * ★ 服务端不跑 initSchema（schema 一直是客户端启动时建的）⇒ 服务端必须按需建表，
 *   照 workcell-manager.ensureWorkcellSchema() 的模式（幂等 + schemaReady 标志）。
 *   只写进 SCHEMA_SQL ⇒ 接口 500 且只在真机上暴露。
 */

import { randomUUID, createHash } from 'node:crypto';
import { db } from '../db.js';
import { KB_CAPTURE_DDL, KB_COMPILE_DDL, KB_AUDIT_DDL } from '@yan-zhi/core';
import { addKnowledgeDoc, getKnowledgeBase, resolveDocSourceUrl } from './kb.js';

let schemaReady = false;

/** 幂等建表（服务端唯一入口；路由加载与各服务函数共用） */
export function ensureKnowledgeWorkbenchSchema(): void {
  if (schemaReady) return;
  db.exec(KB_CAPTURE_DDL);
  db.exec(KB_COMPILE_DDL);
  db.exec(KB_AUDIT_DDL);
  schemaReady = true;
}

// ══════════════════════════════════════════════════════════════════
// 收录（capture）—— 方案 §4.1 / 任务 2
//
// ★ 三条铁律（方案 §5.1 规则）：
//   ① 同库同内容哈希 ⇒ **关联不重建**（不重复建来源，也不建重复版本）；
//   ② 同源（URL/文件路径相同）内容变化 ⇒ 新版本，**旧版本只追加不覆盖**；
//   ③ 原始资料只读 —— 收录落库即 is_readonly=1，编辑入口不存在，修订走版本链。
// ══════════════════════════════════════════════════════════════════

export type KbSourceKind = 'browser_page' | 'markdown_file' | 'chat_message' | 'paste_text';

export interface CaptureSourceInput {
  baseId: string;
  userId: string;
  sourceKind: KbSourceKind;
  title: string;
  content: string;
  /** browser_page 的来源 URL（也用于同源判定） */
  url?: string;
  /** markdown_file 的文件路径（也用于同源判定） */
  sourcePath?: string;
  author?: string;
}

export interface CaptureResult {
  inboxId: string;
  docId: string;
  /** 该 doc 当前最新版本号 */
  version: number;
  /** true = 同库已有相同内容，本次是关联不是新建 */
  duplicate: boolean;
  /** true = 同源内容变化，加了新版本（旧版本保留） */
  versioned: boolean;
}

/** 全文 sha256（不截断 —— 摘要不用于判定，判定必须基于完整内容） */
export function contentHashOf(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/** 某个 doc 的当前最新版本号（无版本记录时为 0） */
function latestVersionOf(docId: string): number {
  const row = db.prepare(
    'SELECT MAX(version) v FROM knowledge_source_version WHERE doc_id = ?',
  ).get(docId) as any;
  return Number(row?.v) || 0;
}

/** 按内容哈希在同库内找已有来源（重复判定①） */
function findDocByHash(baseId: string, hash: string): { docId: string } | null {
  const row = db.prepare(
    `SELECT sv.doc_id
       FROM knowledge_source_version sv
       JOIN knowledge_doc d ON d.id = sv.doc_id
      WHERE d.base_id = ? AND sv.content_hash = ?
      LIMIT 1`,
  ).get(baseId, hash) as any;
  return row ? { docId: row.doc_id } : null;
}

/** 按同源标识（URL / 文件路径）在同库内找已有 doc（版本判定②） */
function findDocBySourceRef(baseId: string, sourcePath: string): { docId: string; currentHash: string | null } | null {
  const row = db.prepare(
    'SELECT id, content_hash FROM knowledge_doc WHERE base_id = ? AND source_path = ? ORDER BY created_at DESC LIMIT 1',
  ).get(baseId, sourcePath) as any;
  return row ? { docId: row.id, currentHash: row.content_hash ?? null } : null;
}

function insertSourceVersion(docId: string, version: number, hash: string, rawContent: string): void {
  db.prepare(
    `INSERT INTO knowledge_source_version (id, doc_id, version, content_hash, raw_content, captured_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(`sv_${randomUUID().replace(/-/g, '').slice(0, 16)}`, docId, version, hash, rawContent, Date.now());
}

/** 为直接写入 knowledge_doc 的文档补齐可回查的初始原文版本（已有版本时保持不变）。 */
export function ensureSourceVersion(docId: string, rawContent: string): number {
  const existing = latestVersionOf(docId);
  if (existing > 0) return existing;
  insertSourceVersion(docId, 1, contentHashOf(rawContent), rawContent);
  return 1;
}

function insertInboxItem(input: {
  baseId: string; sourceKind: KbSourceKind; title: string;
  payload: Record<string, unknown>; docId: string | null;
}): string {
  const id = `ib_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO knowledge_inbox (id, base_id, source_kind, title, payload_json, doc_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(id, input.baseId, input.sourceKind, input.title.slice(0, 300),
    JSON.stringify(input.payload), input.docId, now, now);
  return id;
}

/**
 * 收录一条来源进知识工作台。
 *
 * ★ 判定顺序（先重复后同源）：同哈希优先 —— 同哈希必然同内容，
 *   无论来源标识是否相同都不重建（粘贴同一段文字两次 = 第二次只是关联）。
 *   同源（URL/路径相同）但哈希不同 ⇒ 内容变化 ⇒ 新版本。
 */
export async function captureSource(input: CaptureSourceInput): Promise<CaptureResult> {
  ensureKnowledgeWorkbenchSchema();
  if (!input.baseId) throw new Error('目标知识库必填');
  if (!input.title?.trim()) throw new Error('来源标题必填');
  if (!input.content?.trim()) throw new Error('来源内容为空，不收录空来源');
  // 权限与库存在性复用 kb 服务（addKnowledgeDoc 内部也会再查一次，这里是前置明确报错）
  getKnowledgeBase(input.userId, input.baseId);

  const hash = contentHashOf(input.content);
  const sourcePath = input.url || input.sourcePath || null;

  // ① 同库同哈希 ⇒ 关联不重建
  const dup = findDocByHash(input.baseId, hash);
  if (dup) {
    const inboxId = insertInboxItem({
      baseId: input.baseId, sourceKind: input.sourceKind, title: input.title,
      payload: { url: input.url, author: input.author, duplicateOf: dup.docId },
      docId: dup.docId,
    });
    return { inboxId, docId: dup.docId, version: latestVersionOf(dup.docId), duplicate: true, versioned: false };
  }

  // ② 同源（URL/路径相同）内容变化 ⇒ 新版本
  let docId: string;
  let version: number;
  let versioned = false;
  const existing = sourcePath ? findDocBySourceRef(input.baseId, sourcePath) : null;
  if (existing) {
    docId = existing.docId;
    version = latestVersionOf(docId) + 1;
    versioned = true;
    // doc 行 = 当前投影（与 knowledge_page/page_revision 同构：历史在版本链，不覆盖）
    db.prepare(
      'UPDATE knowledge_doc SET content = ?, content_hash = ?, updated_at = ? WHERE id = ?',
    ).run(input.content, hash, Date.now(), docId);
    insertSourceVersion(docId, version, hash, input.content);
  } else {
    // 新来源：复用 addKnowledgeDoc（分片 + 后台向量化），补收录标记列
    const added = await addKnowledgeDoc(input.userId, input.baseId, {
      name: input.title,
      content: input.content,
      sourcePath: sourcePath || undefined,
      metadata: { sourceKind: input.sourceKind, author: input.author || null, capturedVia: 'workbench' },
    });
    docId = added.doc.id;
    version = 1;
    db.prepare(
      'UPDATE knowledge_doc SET content_hash = ?, source_kind = ?, is_readonly = 1 WHERE id = ?',
    ).run(hash, input.sourceKind, docId);
    insertSourceVersion(docId, 1, hash, input.content);
  }

  const inboxId = insertInboxItem({
    baseId: input.baseId, sourceKind: input.sourceKind, title: input.title,
    payload: { url: input.url, author: input.author, sourcePath: input.sourcePath, contentHash: hash },
    docId,
  });
  return { inboxId, docId, version, duplicate: false, versioned };
}

// ── 收件箱 ────────────────────────────────────────────────────────

export interface InboxRow {
  id: string;
  base_id: string;
  source_kind: string;
  title: string;
  payload_json: string;
  doc_id: string | null;
  status: string;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export function listKnowledgeInbox(userId: string, baseId: string, status?: string): InboxRow[] {
  ensureKnowledgeWorkbenchSchema();
  getKnowledgeBase(userId, baseId);   // 权限
  const rows = status
    ? db.prepare('SELECT * FROM knowledge_inbox WHERE base_id = ? AND status = ? ORDER BY created_at DESC')
        .all(baseId, status)
    : db.prepare('SELECT * FROM knowledge_inbox WHERE base_id = ? ORDER BY created_at DESC').all(baseId);
  return rows as InboxRow[];
}

export function archiveInboxItem(userId: string, inboxId: string): void {
  ensureKnowledgeWorkbenchSchema();
  const row = db.prepare('SELECT * FROM knowledge_inbox WHERE id = ?').get(inboxId) as any;
  if (!row) throw new Error('收件箱条目不存在');
  getKnowledgeBase(userId, row.base_id);   // 权限
  db.prepare("UPDATE knowledge_inbox SET status = 'archived', updated_at = ? WHERE id = ?")
    .run(Date.now(), inboxId);
}

// ── 知识页（编译层读取面）────────────────────────────────────────

export interface KbPageRow {
  id: string;
  base_id: string;
  path: string;
  title: string;
  content_md: string;
  status: string;
  current_revision: number;
  created_at: number;
  updated_at: number;
}

export function listKnowledgePages(userId: string, baseId: string): KbPageRow[] {
  ensureKnowledgeWorkbenchSchema();
  getKnowledgeBase(userId, baseId);
  return db.prepare(
    "SELECT id, base_id, path, title, content_md, status, current_revision, created_at, updated_at FROM knowledge_page WHERE base_id = ? AND status = 'active' ORDER BY path",
  ).all(baseId) as KbPageRow[];
}

/** 页面详情 + 引用锚点（前端「可回查原文」引用卡） */
export function getKnowledgePage(userId: string, pageId: string): { page: KbPageRow; citations: any[] } {
  ensureKnowledgeWorkbenchSchema();
  const page = db.prepare('SELECT * FROM knowledge_page WHERE id = ?').get(pageId) as any;
  if (!page) throw new Error('知识页不存在');
  getKnowledgeBase(userId, page.base_id);
  const rows = db.prepare(
    `SELECT c.id, c.claim_id, c.source_doc_id, c.source_version, c.chunk_id, c.quote, c.quote_hash, c.created_at,
            d.source_path AS doc_source_path, d.metadata_json AS doc_meta
       FROM knowledge_citation c
       LEFT JOIN knowledge_doc d ON d.id = c.source_doc_id
      WHERE c.page_id = ? ORDER BY c.created_at ASC`,
  ).all(pageId) as any[];
  const citations = rows.map((r) => ({ ...r, sourceUrl: resolveDocSourceUrl({ source_path: r.doc_source_path, metadata_json: r.doc_meta }) }));
  return { page, citations };
}

/**
 * 用户手编知识页（方案默认口径：允许手编，**走修订记录** —— 手编也是一版历史，不是覆盖）。
 * ★ 与提案写入同构：revision+1 + 旧内容保留；差异只是 proposal_id 为空 + 来源标 manual。
 * ★ 原始资料仍然只读 —— 本函数只动 knowledge_page，绝不触碰 knowledge_doc。
 */
export function editKnowledgePage(
  userId: string,
  pageId: string,
  input: { title?: string; contentMd: string },
): { pageId: string; revision: number } {
  ensureKnowledgeWorkbenchSchema();
  const page = db.prepare('SELECT * FROM knowledge_page WHERE id = ?').get(pageId) as any;
  if (!page) throw new Error('知识页不存在');
  getKnowledgeBase(userId, page.base_id);
  if (page.status !== 'active') throw new Error('页面已归档，不能编辑');
  if (!input.contentMd?.trim()) throw new Error('内容不能为空');
  if (input.title !== undefined && !String(input.title).trim()) throw new Error('标题不能为空');

  const now = Date.now();
  const nextRevision = Number(page.current_revision) + 1;
  const run = db.transaction((): { pageId: string; revision: number } => {
    db.prepare(
      `INSERT INTO knowledge_page_revision (id, page_id, revision, content_md, proposal_id, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
    ).run(`kr_${Math.random().toString(36).slice(2, 12)}`, pageId, nextRevision, input.contentMd, now);
    db.prepare(
      `UPDATE knowledge_page SET content_md = ?, title = ?, current_revision = ?, updated_at = ? WHERE id = ?`,
    ).run(input.contentMd, input.title !== undefined ? String(input.title).trim() : page.title, nextRevision, now, pageId);
    return { pageId, revision: nextRevision };
  });
  return run();
}
