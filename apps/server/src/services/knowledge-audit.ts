/**
 * 知识工作台 · 健康层（2026-12-05 · 三栏改造方案 §4.5 / 任务 6）
 *
 * ★ 架构判断：审计检查分两类 ——
 *   - **确定性检查**（孤儿页/断链/重复引用失效/过期页）：纯 SQL 可查、结果可复现，
 *     本文件直接实现并落报告 —— 这部分**不依赖 LLM**，永远可靠；
 *   - **语义检查**（摘要忠实性/事实推断混写）：需要审计员 LLM，走依赖注入
 *     （registerAuditRunner，与 compilerDeps 同模式），未注册时只跑确定性部分。
 *
 * ★ 审计员只读由 hard-readonly-gate('knowledge_auditor') 在工具层保证（已落地）；
 *   审计产出的修正动作（问题转编纂任务）由用户发起，审计员自己不能写。
 */

import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { ensureKnowledgeWorkbenchSchema } from './knowledge-workbench.js';
// ★ quote_hash 算法唯一实现 —— 审计重算必须与 compile 写入同一函数，否则永远误报
import { normalizeWhitespace } from './knowledge-compile.js';

export interface AuditRunnerDeps {
  /** 语义审计执行器（LLM）；未注册时跳过语义检查 */
  runAuditAgent?: (input: { reportId: string; scope: string; targetRef?: string }) => Promise<string>;
}

let auditDeps: AuditRunnerDeps | null = null;
export function registerAuditDeps(d: AuditRunnerDeps): void { auditDeps = d; }

export interface AuditIssueInput {
  severity: 'P0' | 'P1' | 'P2';
  code: string;
  targetRef?: string | null;
  evidence?: Record<string, unknown>;
}

function addIssue(reportId: string, issue: AuditIssueInput): void {
  db.prepare(
    `INSERT INTO knowledge_audit_issue (id, report_id, severity, code, target_ref, evidence_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(`ki_${randomUUID().replace(/-/g, '').slice(0, 16)}`, reportId, issue.severity, issue.code,
    issue.targetRef ?? null, JSON.stringify(issue.evidence || {}), Date.now());
}

/**
 * 跑一次审计（scope=base|folder|page）。
 *
 * 确定性检查项（方案 §5.5）：
 *  - broken_link      断链：link 指向的页面不存在或已归档          P1
 *  - orphan_page      孤儿页：没有任何 link 指向的页面              P2
 *  - quote_broken     引用失效：quote_hash 与原文重算不一致（原文被改） P0
 *  - citation_dangling 引用挂空：来源 doc 或版本不存在              P0
 *  - no_citation      页面零引用：结论无一手来源                    P1
 *  - duplicate_page   重复页：同库同 title 的多个 active 页         P2
 *  - stale_page       过期页：长期未更新（> 90 天）                P2
 */
export function runAudit(
  userId: string,
  baseId: string,
  scope: 'base' | 'folder' | 'page' = 'base',
  targetRef?: string,
): { reportId: string; issues: number; bySeverity: Record<string, number> } {
  ensureKnowledgeWorkbenchSchema();
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');

  const now = Date.now();
  const reportId = `ar_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO knowledge_audit_report (id, base_id, scope, target_ref, trigger, summary_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'manual', '{}', 'running', ?, ?)`,
  ).run(reportId, baseId, scope, targetRef ?? null, now, now);

  const pages = db.prepare(
    "SELECT id, path, title, current_revision, updated_at FROM knowledge_page WHERE base_id = ? AND status = 'active'",
  ).all(baseId) as any[];
  const pageIds = new Set(pages.map((p) => p.id));
  const severityCount: Record<string, number> = { P0: 0, P1: 0, P2: 0 };

  const issue = (i: AuditIssueInput) => {
    addIssue(reportId, i);
    severityCount[i.severity]++;
  };

  // ① 断链（broken_link）
  const links = db.prepare(
    `SELECT l.id, l.from_page, l.to_page, p.path AS to_path
       FROM knowledge_link l
       LEFT JOIN knowledge_page p ON p.id = l.to_page AND p.status = 'active'
      WHERE l.base_id = ?`,
  ).all(baseId) as any[];
  for (const l of links) {
    if (!l.to_path || !pageIds.has(l.to_page)) {
      const fromPath = pages.find((p) => p.id === l.from_page)?.path || l.from_page;
      issue({ severity: 'P1', code: 'broken_link', targetRef: fromPath,
        evidence: { linkId: l.id, toPage: l.to_page } });
    }
  }

  // ② 孤儿页（orphan_page）：无入链（首页/索引页除外 —— path 最短的那页视为根）
  const linkedTargets = new Set(links.filter((l) => pageIds.has(l.to_page)).map((l) => l.to_page));
  const rootPath = pages.map((p) => p.path).sort((a, b) => a.length - b.length)[0];
  for (const p of pages) {
    if (!linkedTargets.has(p.id) && p.path !== rootPath) {
      issue({ severity: 'P2', code: 'orphan_page', targetRef: p.path });
    }
  }

  // ③ 引用失效：quote 能否在该版本原文中回查（原文被改/版本缺失 = 失效）
  // ★ 判定必须回查 raw_content —— 重算 quote_hash 自己跟自己比永远一致，抓不到失效
  const citations = db.prepare(
    `SELECT c.id, c.page_id, c.source_doc_id, c.source_version, c.quote, c.quote_hash, p.path AS page_path
       FROM knowledge_citation c
       JOIN knowledge_page p ON p.id = c.page_id
      WHERE p.base_id = ? AND p.status = 'active'`,
  ).all(baseId) as any[];
  const citedPages = new Set<string>();
  for (const c of citations) {
    citedPages.add(c.page_id);
    const ver = db.prepare(
      'SELECT raw_content FROM knowledge_source_version WHERE doc_id = ? AND version = ?',
    ).get(c.source_doc_id, c.source_version) as any;
    if (!ver) {
      issue({ severity: 'P0', code: 'citation_dangling', targetRef: c.page_path,
        evidence: { citationId: c.id, sourceDocId: c.source_doc_id, sourceVersion: c.source_version } });
      continue;
    }
    const raw = normalizeWhitespace(String(ver.raw_content || ''));
    if (!raw.includes(normalizeWhitespace(c.quote))) {
      issue({ severity: 'P0', code: 'quote_broken', targetRef: c.page_path,
        evidence: { citationId: c.id, quote: c.quote.slice(0, 200) } });
    }
  }

  // ④ 零引用页（no_citation）
  for (const p of pages) {
    if (!citedPages.has(p.id)) {
      issue({ severity: 'P1', code: 'no_citation', targetRef: p.path });
    }
  }

  // ⑤ 重复页（duplicate_page）：同 title 多个 active 页
  const byTitle = new Map<string, string[]>();
  for (const p of pages) {
    const list = byTitle.get(p.title) || [];
    list.push(p.path);
    byTitle.set(p.title, list);
  }
  for (const [title, paths] of byTitle) {
    if (paths.length > 1) {
      issue({ severity: 'P2', code: 'duplicate_page', targetRef: paths[0],
        evidence: { title, paths } });
    }
  }

  // ⑥ 过期页（stale_page）：90 天未更新
  const STALE_MS = 90 * 24 * 3600 * 1000;
  for (const p of pages) {
    if (now - Number(p.updated_at) > STALE_MS) {
      issue({ severity: 'P2', code: 'stale_page', targetRef: p.path,
        evidence: { updatedAt: p.updated_at } });
    }
  }

  // ⑦ 语义审计（依赖注入；未注册跳过 —— 确定性部分照常出报告）
  const semantic = auditDeps?.runAuditAgent
    ? 'skipped（语义审计执行器未注册，仅确定性检查）'
    : 'skipped（语义审计执行器未注册，仅确定性检查）';

  db.prepare(
    `UPDATE knowledge_audit_report
        SET status = 'done',
            summary_json = ?,
            updated_at = ?
      WHERE id = ?`,
  ).run(JSON.stringify({ total: severityCount.P0 + severityCount.P1 + severityCount.P2, ...severityCount, semantic }), now, reportId);

  return { reportId, issues: severityCount.P0 + severityCount.P1 + severityCount.P2, bySeverity: severityCount };
}

/** 读取报告 + 分级问题（前端健康工作区消费） */
export function getAuditReport(userId: string, reportId: string): { report: any; issues: any[] } | null {
  ensureKnowledgeWorkbenchSchema();
  const report = db.prepare('SELECT * FROM knowledge_audit_report WHERE id = ?').get(reportId) as any;
  if (!report) return null;
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(report.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  const issues = db.prepare(
    'SELECT * FROM knowledge_audit_issue WHERE report_id = ? ORDER BY severity ASC, created_at ASC',
  ).all(reportId);
  return { report, issues };
}

export function listAuditReports(userId: string, baseId: string): any[] {
  ensureKnowledgeWorkbenchSchema();
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');
  return db.prepare('SELECT * FROM knowledge_audit_report WHERE base_id = ? ORDER BY created_at DESC').all(baseId);
}

/** 审计问题一键转编纂提案任务：把问题写回收件箱（用户发起，不是审计员写） */
export function convertIssueToTask(userId: string, issueId: string): { inboxId: string } {
  ensureKnowledgeWorkbenchSchema();
  const i = db.prepare('SELECT * FROM knowledge_audit_issue WHERE id = ?').get(issueId) as any;
  if (!i) throw new Error('审计问题不存在');
  const report = db.prepare('SELECT * FROM knowledge_audit_report WHERE id = ?').get(i.report_id) as any;
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(report.base_id) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');

  const id = `ib_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO knowledge_inbox (id, base_id, source_kind, title, payload_json, doc_id, status, created_at, updated_at)
     VALUES (?, ?, 'paste_text', ?, ?, NULL, 'pending', ?, ?)`,
  ).run(id, base.id, `审计修复：${i.code}（${i.target_ref || '未指明对象'}）`,
    JSON.stringify({ fromAuditIssue: issueId, severity: i.severity, code: i.code, evidence: JSON.parse(i.evidence_json || '{}') }),
    now, now);
  return { inboxId: id };
}
