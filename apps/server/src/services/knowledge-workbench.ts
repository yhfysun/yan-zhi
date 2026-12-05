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

import { db } from '../db.js';
import { KB_CAPTURE_DDL, KB_COMPILE_DDL, KB_AUDIT_DDL } from '@yan-zhi/core';

let schemaReady = false;

/** 幂等建表（服务端唯一入口；路由加载与各服务函数共用） */
export function ensureKnowledgeWorkbenchSchema(): void {
  if (schemaReady) return;
  db.exec(KB_CAPTURE_DDL);
  db.exec(KB_COMPILE_DDL);
  db.exec(KB_AUDIT_DDL);
  schemaReady = true;
}
