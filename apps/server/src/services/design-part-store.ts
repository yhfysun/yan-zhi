// 智造设计 · 零件持久化与 revision。
//
// ★ 核心契约（沿用 design-studio 既有铁律）：
//   任何 AI 变更必须先显示变更前、变更后、受影响稳定对象 ID、约束和检查结果；
//   **用户接受后才写入当前 revision**。所以这里把「提案」和「写入」拆成两张表：
//     design_part_proposal  只读提案（pending / accepted / rejected）
//     design_part           已接受的 revision（每次接受写一条新 revision）
//   propose 永远不写 design_part；accept 才写。
//
// ★ 硬约束 2：存的是几何事实。不含公差、工艺、结构复核结论。

import { randomUUID } from 'node:crypto';
import { db } from '../db.js';

export type DesignPartProposalStatus = 'pending' | 'accepted' | 'rejected';

export interface DesignPartRow {
  id: string;
  userId: string;
  projectId: string;
  partRef: string;
  revision: number;
  script: string;
  units: string;
  /** ygeo.serializeModel 的结果 */
  modelJson: string;
  /** designPartFacts 的结果 */
  factsJson: string;
  createdAt: number;
}

export interface DesignPartProposalRow {
  id: string;
  userId: string;
  projectId: string;
  partRef: string;
  baseRevision: number;
  script: string;
  /** DesignPartProposalDiff 的 JSON */
  diffJson: string;
  /** 提案对应的模型（接受时原样写入 revision，避免二次执行产生偏差） */
  modelJson: string;
  factsJson: string;
  status: DesignPartProposalStatus;
  note: string;
  createdAt: number;
  decidedAt: number | null;
}

export function ensureDesignPartSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS design_part (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      part_ref TEXT NOT NULL,
      revision INTEGER NOT NULL,
      script TEXT NOT NULL,
      units TEXT NOT NULL,
      model_json TEXT NOT NULL,
      facts_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_part_ref
      ON design_part(user_id, project_id, part_ref, revision DESC);

    CREATE TABLE IF NOT EXISTS design_part_proposal (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      part_ref TEXT NOT NULL,
      base_revision INTEGER NOT NULL,
      script TEXT NOT NULL,
      diff_json TEXT NOT NULL,
      model_json TEXT NOT NULL,
      facts_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_design_part_proposal_ref
      ON design_part_proposal(user_id, project_id, part_ref, created_at DESC);
  `);
}

function toPartRow(r: Record<string, unknown>): DesignPartRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    projectId: String(r.project_id),
    partRef: String(r.part_ref),
    revision: Number(r.revision),
    script: String(r.script),
    units: String(r.units),
    modelJson: String(r.model_json),
    factsJson: String(r.facts_json),
    createdAt: Number(r.created_at),
  };
}

function toProposalRow(r: Record<string, unknown>): DesignPartProposalRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    projectId: String(r.project_id),
    partRef: String(r.part_ref),
    baseRevision: Number(r.base_revision),
    script: String(r.script),
    diffJson: String(r.diff_json),
    modelJson: String(r.model_json),
    factsJson: String(r.facts_json),
    status: String(r.status) as DesignPartProposalStatus,
    note: String(r.note ?? ''),
    createdAt: Number(r.created_at),
    decidedAt: r.decided_at == null ? null : Number(r.decided_at),
  };
}

/** 当前 revision（没有则 null） */
export function getCurrentDesignPart(
  userId: string,
  projectId: string,
  partRef: string,
): DesignPartRow | null {
  const row = db.prepare(
    `SELECT * FROM design_part
      WHERE user_id = ? AND project_id = ? AND part_ref = ?
      ORDER BY revision DESC LIMIT 1`,
  ).get(userId, projectId, partRef) as Record<string, unknown> | undefined;
  return row ? toPartRow(row) : null;
}

export function listDesignPartRevisions(
  userId: string,
  projectId: string,
  partRef: string,
): DesignPartRow[] {
  const rows = db.prepare(
    `SELECT * FROM design_part
      WHERE user_id = ? AND project_id = ? AND part_ref = ?
      ORDER BY revision DESC`,
  ).all(userId, projectId, partRef) as Array<Record<string, unknown>>;
  return rows.map(toPartRow);
}

/** 写入第一条 revision（仅用于「新建零件」，不是 AI 变更） */
export function createDesignPartRevision(input: {
  userId: string;
  projectId: string;
  partRef: string;
  script: string;
  units: string;
  modelJson: string;
  factsJson: string;
}): DesignPartRow {
  const current = getCurrentDesignPart(input.userId, input.projectId, input.partRef);
  if (current) {
    throw new Error(`零件 ${input.partRef} 已存在（当前 rev ${current.revision}）；变更请走 propose → accept`);
  }
  const id = randomUUID();
  const revision = 1;
  db.prepare(
    `INSERT INTO design_part
      (id, user_id, project_id, part_ref, revision, script, units, model_json, facts_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, input.userId, input.projectId, input.partRef, revision,
    input.script, input.units, input.modelJson, input.factsJson, Date.now(),
  );
  return getCurrentDesignPart(input.userId, input.projectId, input.partRef)!;
}

export function createDesignPartProposal(input: {
  userId: string;
  projectId: string;
  partRef: string;
  baseRevision: number;
  script: string;
  diffJson: string;
  modelJson: string;
  factsJson: string;
  note?: string;
}): DesignPartProposalRow {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO design_part_proposal
      (id, user_id, project_id, part_ref, base_revision, script, diff_json, model_json, facts_json, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    id, input.userId, input.projectId, input.partRef, input.baseRevision,
    input.script, input.diffJson, input.modelJson, input.factsJson,
    input.note ?? '', Date.now(),
  );
  return getDesignPartProposal(input.userId, id)!;
}

export function getDesignPartProposal(
  userId: string,
  proposalId: string,
): DesignPartProposalRow | null {
  const row = db.prepare(
    'SELECT * FROM design_part_proposal WHERE id = ? AND user_id = ?',
  ).get(proposalId, userId) as Record<string, unknown> | undefined;
  return row ? toProposalRow(row) : null;
}

export function listDesignPartProposals(
  userId: string,
  projectId: string,
  partRef: string,
): DesignPartProposalRow[] {
  const rows = db.prepare(
    `SELECT * FROM design_part_proposal
      WHERE user_id = ? AND project_id = ? AND part_ref = ?
      ORDER BY created_at DESC`,
  ).all(userId, projectId, partRef) as Array<Record<string, unknown>>;
  return rows.map(toProposalRow);
}

/**
 * 接受提案 → 写入新 revision。
 *
 * ★ 事务里做三件事：校验 base_revision 没被抢先改、标记提案 accepted、写新 revision。
 *   任何一步失败都整体回滚，避免出现「提案已接受但 revision 没写」或反之。
 */
export function acceptDesignPartProposal(
  userId: string,
  proposalId: string,
): { proposal: DesignPartProposalRow; part: DesignPartRow } {
  const proposal = getDesignPartProposal(userId, proposalId);
  if (!proposal) throw new Error('提案不存在或无权访问');
  if (proposal.status !== 'pending') {
    throw new Error(`提案已是 ${proposal.status} 状态，不能重复接受`);
  }
  const current = getCurrentDesignPart(userId, proposal.projectId, proposal.partRef);
  if (current && current.revision !== proposal.baseRevision) {
    throw new Error(
      `基准 revision 已变（提案基于 rev ${proposal.baseRevision}，当前 rev ${current.revision}）；请重新 propose`,
    );
  }
  const nextRevision = (current?.revision ?? 0) + 1;
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE design_part_proposal SET status = 'accepted', decided_at = ? WHERE id = ? AND user_id = ?`,
    ).run(now, proposalId, userId);
    db.prepare(
      `INSERT INTO design_part
        (id, user_id, project_id, part_ref, revision, script, units, model_json, facts_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(), userId, proposal.projectId, proposal.partRef, nextRevision,
      proposal.script, JSON.parse(proposal.modelJson).units ?? 'm',
      proposal.modelJson, proposal.factsJson, now,
    );
  });
  tx();
  return {
    proposal: getDesignPartProposal(userId, proposalId)!,
    part: getCurrentDesignPart(userId, proposal.projectId, proposal.partRef)!,
  };
}

export function rejectDesignPartProposal(
  userId: string,
  proposalId: string,
  note = '',
): DesignPartProposalRow {
  const proposal = getDesignPartProposal(userId, proposalId);
  if (!proposal) throw new Error('提案不存在或无权访问');
  if (proposal.status !== 'pending') {
    throw new Error(`提案已是 ${proposal.status} 状态，不能再拒绝`);
  }
  db.prepare(
    `UPDATE design_part_proposal SET status = 'rejected', decided_at = ?, note = ? WHERE id = ? AND user_id = ?`,
  ).run(Date.now(), note || proposal.note, proposalId, userId);
  return getDesignPartProposal(userId, proposalId)!;
}
