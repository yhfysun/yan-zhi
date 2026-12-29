import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { summarizeModelingProjectDocument } from './modeling-project-diff.js';

export type ModelingProjectProposalStatus = 'pending' | 'accepted' | 'rejected';

export interface ModelingProjectRow {
  id: string;
  userId: string;
  projectId: string;
  revision: number;
  name: string;
  documentJson: string;
  summaryJson: string;
  createdAt: number;
}

export interface ModelingProjectProposalRow {
  id: string;
  userId: string;
  projectId: string;
  baseRevision: number;
  documentJson: string;
  diffJson: string;
  status: ModelingProjectProposalStatus;
  note: string;
  createdAt: number;
  decidedAt: number | null;
}

export function ensureModelingProjectSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS modeling_project (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      name TEXT NOT NULL,
      document_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_modeling_project_revision
      ON modeling_project(user_id, project_id, revision DESC);

    CREATE TABLE IF NOT EXISTS modeling_project_proposal (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      base_revision INTEGER NOT NULL,
      document_json TEXT NOT NULL,
      diff_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_modeling_project_proposal
      ON modeling_project_proposal(user_id, project_id, created_at DESC);
  `);
}

function toProjectRow(row: Record<string, unknown>): ModelingProjectRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    name: String(row.name),
    documentJson: String(row.document_json),
    summaryJson: String(row.summary_json),
    createdAt: Number(row.created_at),
  };
}

function toProposalRow(row: Record<string, unknown>): ModelingProjectProposalRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    baseRevision: Number(row.base_revision),
    documentJson: String(row.document_json),
    diffJson: String(row.diff_json),
    status: String(row.status) as ModelingProjectProposalStatus,
    note: String(row.note ?? ''),
    createdAt: Number(row.created_at),
    decidedAt: row.decided_at == null ? null : Number(row.decided_at),
  };
}

export function getCurrentModelingProject(
  userId: string,
  projectId: string,
): ModelingProjectRow | null {
  const row = db.prepare(
    `SELECT * FROM modeling_project
      WHERE user_id = ? AND project_id = ?
      ORDER BY revision DESC LIMIT 1`,
  ).get(userId, projectId) as Record<string, unknown> | undefined;
  return row ? toProjectRow(row) : null;
}

export function listModelingProjectRevisions(
  userId: string,
  projectId: string,
): ModelingProjectRow[] {
  const rows = db.prepare(
    `SELECT * FROM modeling_project
      WHERE user_id = ? AND project_id = ?
      ORDER BY revision DESC`,
  ).all(userId, projectId) as Array<Record<string, unknown>>;
  return rows.map(toProjectRow);
}

export function listModelingProjects(userId: string): ModelingProjectRow[] {
  const rows = db.prepare(
    `SELECT p.* FROM modeling_project p
      INNER JOIN (
        SELECT project_id, MAX(revision) AS revision
        FROM modeling_project
        WHERE user_id = ?
        GROUP BY project_id
      ) latest
        ON latest.project_id = p.project_id AND latest.revision = p.revision
      WHERE p.user_id = ?
      ORDER BY p.created_at DESC`,
  ).all(userId, userId) as Array<Record<string, unknown>>;
  return rows.map(toProjectRow);
}

export function createModelingProjectRevision(input: {
  userId: string;
  projectId: string;
  name: string;
  documentJson: string;
  summaryJson: string;
}): ModelingProjectRow {
  const current = getCurrentModelingProject(input.userId, input.projectId);
  if (current) {
    throw new Error(`建模项目 ${input.projectId} 已存在（当前 rev ${current.revision}）；请提交新 revision`);
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO modeling_project
      (id, user_id, project_id, revision, name, document_json, summary_json, created_at)
     VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    input.userId,
    input.projectId,
    input.name,
    input.documentJson,
    input.summaryJson,
    now,
  );
  return getCurrentModelingProject(input.userId, input.projectId)!;
}

/**
 * 手动保存创建新的不可变 revision。AI 变更不得调用本函数，必须走 propose/accept。
 */
export function commitModelingProjectRevision(input: {
  userId: string;
  projectId: string;
  expectedRevision: number;
  name: string;
  documentJson: string;
  summaryJson: string;
}): ModelingProjectRow {
  const current = getCurrentModelingProject(input.userId, input.projectId);
  if (!current) {
    return createModelingProjectRevision({
      userId: input.userId,
      projectId: input.projectId,
      name: input.name,
      documentJson: input.documentJson,
      summaryJson: input.summaryJson,
    });
  }
  if (current.revision !== input.expectedRevision) {
    throw new Error(
      `基准 revision 已变（期望 rev ${input.expectedRevision}，当前 rev ${current.revision}）；请刷新后再保存`,
    );
  }
  const nextRevision = current.revision + 1;
  const now = Date.now();
  db.prepare(
    `INSERT INTO modeling_project
      (id, user_id, project_id, revision, name, document_json, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    input.userId,
    input.projectId,
    nextRevision,
    input.name,
    input.documentJson,
    input.summaryJson,
    now,
  );
  return getCurrentModelingProject(input.userId, input.projectId)!;
}

export function createModelingProjectProposal(input: {
  userId: string;
  projectId: string;
  baseRevision: number;
  documentJson: string;
  diffJson: string;
  note?: string;
}): ModelingProjectProposalRow {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO modeling_project_proposal
      (id, user_id, project_id, base_revision, document_json, diff_json, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    id,
    input.userId,
    input.projectId,
    input.baseRevision,
    input.documentJson,
    input.diffJson,
    input.note ?? '',
    Date.now(),
  );
  return getModelingProjectProposal(input.userId, id)!;
}

export function getModelingProjectProposal(
  userId: string,
  proposalId: string,
): ModelingProjectProposalRow | null {
  const row = db.prepare(
    'SELECT * FROM modeling_project_proposal WHERE id = ? AND user_id = ?',
  ).get(proposalId, userId) as Record<string, unknown> | undefined;
  return row ? toProposalRow(row) : null;
}

export function listModelingProjectProposals(
  userId: string,
  projectId: string,
): ModelingProjectProposalRow[] {
  const rows = db.prepare(
    `SELECT * FROM modeling_project_proposal
      WHERE user_id = ? AND project_id = ?
      ORDER BY created_at DESC`,
  ).all(userId, projectId) as Array<Record<string, unknown>>;
  return rows.map(toProposalRow);
}

export function acceptModelingProjectProposal(
  userId: string,
  proposalId: string,
): { proposal: ModelingProjectProposalRow; project: ModelingProjectRow } {
  const proposal = getModelingProjectProposal(userId, proposalId);
  if (!proposal) throw new Error('提案不存在或无权访问');
  if (proposal.status !== 'pending') {
    throw new Error(`提案已是 ${proposal.status} 状态，不能重复接受`);
  }
  const current = getCurrentModelingProject(userId, proposal.projectId);
  if (current && current.revision !== proposal.baseRevision) {
    throw new Error(
      `基准 revision 已变（提案基于 rev ${proposal.baseRevision}，当前 rev ${current.revision}）；请重新 propose`,
    );
  }
  const nextRevision = (current?.revision ?? 0) + 1;
  const now = Date.now();
  const document = JSON.parse(proposal.documentJson) as Record<string, unknown>;
  const name = typeof document.name === 'string' && document.name.trim()
    ? document.name.trim().slice(0, 120)
    : '未命名工程';
  const summaryJson = JSON.stringify(summarizeModelingProjectDocument(document));
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE modeling_project_proposal
          SET status = 'accepted', decided_at = ?
        WHERE id = ? AND user_id = ?`,
    ).run(now, proposalId, userId);
    db.prepare(
      `INSERT INTO modeling_project
        (id, user_id, project_id, revision, name, document_json, summary_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      userId,
      proposal.projectId,
      nextRevision,
      name,
      proposal.documentJson,
      summaryJson,
      now,
    );
  });
  tx();
  return {
    proposal: getModelingProjectProposal(userId, proposalId)!,
    project: getCurrentModelingProject(userId, proposal.projectId)!,
  };
}

export function rejectModelingProjectProposal(
  userId: string,
  proposalId: string,
  note = '',
): ModelingProjectProposalRow {
  const proposal = getModelingProjectProposal(userId, proposalId);
  if (!proposal) throw new Error('提案不存在或无权访问');
  if (proposal.status !== 'pending') {
    throw new Error(`提案已是 ${proposal.status} 状态，不能再拒绝`);
  }
  db.prepare(
    `UPDATE modeling_project_proposal
        SET status = 'rejected', decided_at = ?, note = ?
      WHERE id = ? AND user_id = ?`,
  ).run(Date.now(), note || proposal.note, proposalId, userId);
  return getModelingProjectProposal(userId, proposalId)!;
}
