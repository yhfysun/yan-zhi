/**
 * 知识工作台建表的守门测试（2026-12-05 · 三栏改造方案 §三 / 任务 1）
 *
 * ★ 这个文件守两条命门（与 workcell-evidence.test.ts 同一套判据）：
 *   ① 服务端真能建表（不依赖客户端 initSchema）—— 9 张表 + knowledge_doc 迁移列全在；
 *   ② 外键/唯一约束真工作 —— 引用锚点挂在不存在的页上要被拒；
 *      同库同 path 的知识页重复创建要被拒（UNIQUE(base_id, path) 是"合并到已有页"判定的兜底）。
 * 用真 SQLite（better-sqlite3），mock 只能证明"调了 prepare"，证明不了约束真生效。
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureKnowledgeWorkbenchSchema,
} from '../src/services/knowledge-workbench.js';

const EXPECT_TABLES = [
  'knowledge_source_version',
  'knowledge_inbox',
  'knowledge_page',
  'knowledge_page_revision',
  'knowledge_citation',
  'knowledge_link',
  'knowledge_proposal',
  'knowledge_audit_report',
  'knowledge_audit_issue',
];

function tableNames(): string[] {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    .map((r: any) => r.name);
}

/**
 * 测试种子：补齐服务端实际表的 FK 链。
 * ★ 服务端实际建表比 core DDL 多 user_id NOT NULL REFERENCES user(id)
 *   （knowledge_base / knowledge_doc 都带）—— 缺列的 INSERT OR IGNORE 会**静默跳过**，
 *   后续所有 FK 插入全挂，表象是「FOREIGN KEY constraint failed」但根因在上游种子。
 */
const now = Date.now();
function ensureSeedBase(): void {
  db.prepare(
    "INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('u_wb_t', 'u_wb_test', '!x', 0)",
  ).run();
  db.prepare(
    "INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES ('wb_t1', 'u_wb_t', '测试库', '', ?, ?)",
  ).run(now, now);
  db.prepare(
    "INSERT OR IGNORE INTO knowledge_doc (id, base_id, user_id, name, content, created_at, updated_at) VALUES ('wb_doc1', 'wb_t1', 'u_wb_t', 'd1', '正文', ?, ?)",
  ).run(now, now);
}

beforeAll(() => {
  ensureKnowledgeWorkbenchSchema();
  ensureSeedBase();
});

describe('★ 建表：服务端必须自己能建（不依赖 initSchema）', () => {
  it('9 张新表全部存在', () => {
    const names = tableNames();
    for (const t of EXPECT_TABLES) {
      expect(names).toContain(t);
    }
  });

  it('knowledge_doc 迁移列存在（content_hash / source_kind / is_readonly）', () => {
    const cols = db.prepare('PRAGMA table_info(knowledge_doc)').all().map((r: any) => r.name);
    expect(cols).toContain('content_hash');
    expect(cols).toContain('source_kind');
    expect(cols).toContain('is_readonly');
  });

  it('is_readonly 默认 1（原文只读是默认值，不是可选项）', () => {
    // 种子由 beforeAll 的 ensureSeedBase() 提供（含 FK 链）
    const row = db.prepare('SELECT is_readonly, source_kind FROM knowledge_doc WHERE id = ?').get('wb_doc1') as any;
    expect(row.is_readonly).toBe(1);
    expect(row.source_kind).toBe('manual');
  });

  it('重复调用幂等（不报错、不多建）', () => {
    expect(() => { ensureKnowledgeWorkbenchSchema(); ensureKnowledgeWorkbenchSchema(); }).not.toThrow();
    const names = tableNames();
    for (const t of EXPECT_TABLES) {
      expect(names.filter((n) => n === t).length).toBe(1);
    }
  });
});

describe('★ 约束真工作（mock 证明不了的）', () => {
  const now = Date.now();

  it('来源版本链：同 doc 同 version 重复被拒（UNIQUE(doc_id, version)）', () => {
    db.prepare(
      "INSERT INTO knowledge_source_version (id, doc_id, version, content_hash, captured_at) VALUES ('sv1', 'wb_doc1', 1, 'hash_a', ?)",
    ).run(now);
    expect(() => db.prepare(
      "INSERT INTO knowledge_source_version (id, doc_id, version, content_hash, captured_at) VALUES ('sv2', 'wb_doc1', 1, 'hash_b', ?)",
    ).run(now)).toThrow();
  });

  it('知识页：同库同 path 重复被拒（UNIQUE(base_id, path)）', () => {
    db.prepare(
      "INSERT INTO knowledge_page (id, base_id, path, title, created_at, updated_at) VALUES ('pg1', 'wb_t1', '概念/快照机制', '快照机制', ?, ?)",
    ).run(now, now);
    expect(() => db.prepare(
      "INSERT INTO knowledge_page (id, base_id, path, title, created_at, updated_at) VALUES ('pg2', 'wb_t1', '概念/快照机制', '另一页', ?, ?)",
    ).run(now, now)).toThrow();
  });

  it('引用锚点挂在不存在的页上被拒（FK 生效）', () => {
    expect(() => db.prepare(
      `INSERT INTO knowledge_citation (id, page_id, claim_id, source_doc_id, source_version, quote, quote_hash, created_at)
       VALUES ('cite_bad', 'pg_not_exist', 'c1', 'wb_doc1', 1, '原句', 'qhash', ?)`,
    ).run(now)).toThrow();
  });

  it('引用锚点合法插入成功，且能按 page+claim 查回', () => {
    db.prepare(
      `INSERT INTO knowledge_citation (id, page_id, claim_id, source_doc_id, source_version, quote, quote_hash, created_at)
       VALUES ('cite1', 'pg1', 'claim_1', 'wb_doc1', 1, '快照以 csv 占位符引用', 'qhash_1', ?)`,
    ).run(now);
    const row = db.prepare(
      "SELECT * FROM knowledge_citation WHERE page_id = 'pg1' AND claim_id = 'claim_1'",
    ).get() as any;
    expect(row.quote_hash).toBe('qhash_1');
    expect(row.source_version).toBe(1);
  });

  it('知识页修订：revision 序列唯一（UNIQUE(page_id, revision)）', () => {
    db.prepare(
      "INSERT INTO knowledge_page_revision (id, page_id, revision, content_md, created_at) VALUES ('r1', 'pg1', 1, 'v1', ?)",
    ).run(now);
    expect(() => db.prepare(
      "INSERT INTO knowledge_page_revision (id, page_id, revision, content_md, created_at) VALUES ('r2', 'pg1', 1, '重复修订', ?)",
    ).run(now)).toThrow();
  });

  it('审计问题级联删除（删报告连带删 issues）', () => {
    db.prepare(
      "INSERT INTO knowledge_audit_report (id, base_id, scope, trigger, status, created_at, updated_at) VALUES ('ar1', 'wb_t1', 'base', 'manual', 'done', ?, ?)",
    ).run(now, now);
    db.prepare(
      "INSERT INTO knowledge_audit_issue (id, report_id, severity, code, created_at) VALUES ('ai1', 'ar1', 'P0', 'orphan_page', ?)",
    ).run(now);
    db.prepare('DELETE FROM knowledge_audit_report WHERE id = ?').run('ar1');
    const left = db.prepare('SELECT COUNT(*) c FROM knowledge_audit_issue WHERE report_id = ?').get('ar1') as any;
    expect(left.c).toBe(0);
  });

  it('提案状态机字段齐备（approved_token / applied_at 留痕）', () => {
    db.prepare(
      `INSERT INTO knowledge_proposal (id, base_id, kind, proposal_json, status, created_at, updated_at)
       VALUES ('pr1', 'wb_t1', 'create_page', '{}', 'awaiting_review', ?, ?)`,
    ).run(now, now);
    const row = db.prepare('SELECT * FROM knowledge_proposal WHERE id = ?').get('pr1') as any;
    expect(row.status).toBe('awaiting_review');
    expect(row.approved_token).toBeNull();
  });
});
