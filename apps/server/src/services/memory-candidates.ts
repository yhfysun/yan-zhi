// 记忆治理服务 —— 候选、决策、墓碑与自动化策略的唯一出口。
// 核心约束：正式记忆只能由候选决策或用户手动操作改变；删除必须先写墓碑。
import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { embedText } from './ollama-embed.js';
import { createLogger } from './logger.js';
import { verifyMemoryEvidence, type MemoryEvidenceMessage } from './memory-evidence.js';
import { classifySensitiveMemoryContent, redactSensitiveMemoryData } from './memory-sensitive.js';
import type { MemoryWriteItem } from './memory-service.js';

const logger = createLogger('memory-candidates');

export type MemoryGovernanceMode = 'strict' | 'balanced' | 'effortless';
export type MemoryCandidateStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type MemoryCandidateAction = 'add' | 'supersede' | 'merge' | 'promote' | 'delete' | 'archive';
export type MemoryCandidateRisk = 'low' | 'medium' | 'high';
export type MemoryCandidateSourceType =
  | 'user_statement'
  | 'assistant_inference'
  | 'dreaming'
  | 'flush'
  | 'manual'
  | 'tool'
  | 'workflow'
  | 'system';

export interface MemoryGovernanceConfig {
  mode: MemoryGovernanceMode;
  notifyThreshold: number;
  candidateExpireDays: number;
  restoreDays: number;
}

export interface MemoryCandidateInput {
  action: MemoryCandidateAction;
  memoryType: 'profile' | 'agent' | 'session' | 'daily';
  kind: string;
  scopeType: 'user' | 'agent' | 'session' | 'workspace';
  scopeId?: string | null;
  agentId?: string | null;
  conversationId?: string | null;
  title?: string;
  content: string;
  targetIds?: string[];
  source?: Record<string, unknown>;
  reasons?: string[];
  confidence?: number;
  risk?: MemoryCandidateRisk;
  sourceType?: MemoryCandidateSourceType;
  /** 仅由后端证据校验写入；模型不得自行决定自动批准。 */
  evidenceValidated?: boolean;
  idempotencyKey?: string;
}

export interface MemoryCandidateRow {
  id: string;
  user_id: string;
  agent_id: string | null;
  conversation_id: string | null;
  action: MemoryCandidateAction;
  memory_type: string;
  kind: string;
  scope_type: string;
  scope_id: string | null;
  title: string;
  content: string;
  target_ids_json: string;
  source_json: string;
  reasons_json: string;
  confidence: number;
  risk: MemoryCandidateRisk;
  status: MemoryCandidateStatus;
  idempotency_key: string | null;
  created_at: number;
  reviewed_at: number | null;
  reviewed_by: string | null;
  decision_note: string | null;
}

export interface MemoryDecisionRow {
  id: string;
  user_id: string;
  candidate_id: string | null;
  action: string;
  actor_type: string;
  actor_id: string | null;
  before_json: string;
  after_json: string;
  undoable: number;
  created_at: number;
}

const DEFAULT_CONFIG: MemoryGovernanceConfig = {
  mode: 'balanced',
  notifyThreshold: 3,
  candidateExpireDays: 30,
  restoreDays: 30,
};

export function getMemoryGovernanceConfig(): MemoryGovernanceConfig {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get('memory_governance_config') as any;
    if (!row?.value) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(row.value);
    return {
      mode: ['strict', 'balanced', 'effortless'].includes(parsed.mode) ? parsed.mode : DEFAULT_CONFIG.mode,
      notifyThreshold: clampInt(parsed.notifyThreshold, 1, 20, DEFAULT_CONFIG.notifyThreshold),
      candidateExpireDays: clampInt(parsed.candidateExpireDays, 1, 365, DEFAULT_CONFIG.candidateExpireDays),
      restoreDays: clampInt(parsed.restoreDays, 1, 365, DEFAULT_CONFIG.restoreDays),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function setMemoryGovernanceConfig(patch: Partial<MemoryGovernanceConfig>): MemoryGovernanceConfig {
  const current = getMemoryGovernanceConfig();
  const next: MemoryGovernanceConfig = {
    mode: patch.mode && ['strict', 'balanced', 'effortless'].includes(patch.mode) ? patch.mode : current.mode,
    notifyThreshold: clampInt(patch.notifyThreshold, 1, 20, current.notifyThreshold),
    candidateExpireDays: clampInt(patch.candidateExpireDays, 1, 365, current.candidateExpireDays),
    restoreDays: clampInt(patch.restoreDays, 1, 365, current.restoreDays),
  };
  db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)')
    .run('memory_governance_config', JSON.stringify(next), Date.now());
  return next;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return value ? JSON.parse(String(value)) : fallback;
  } catch {
    return fallback;
  }
}

function normalizeRisk(value: unknown): MemoryCandidateRisk {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'medium';
}

export function shouldAutoApproveMemoryCandidate(
  mode: MemoryGovernanceMode,
  input: Pick<MemoryCandidateInput, 'action' | 'risk' | 'confidence' | 'sourceType' | 'evidenceValidated'>,
): boolean {
  if (mode === 'strict') return false;
  if (input.risk === 'high') return false;
  if (!['add', 'promote', 'merge'].includes(input.action)) return false;
  if (input.action === 'merge' && input.risk !== 'low') return false;
  if (
    (input.sourceType === 'user_statement' || input.sourceType === 'assistant_inference')
    && input.evidenceValidated !== true
  ) {
    return false;
  }
  const confidence = Number(input.confidence ?? 0);
  if (mode === 'balanced') {
    return input.sourceType === 'user_statement' && input.risk === 'low' && confidence >= 0.85;
  }
  return input.risk === 'low' && confidence >= 0.78;
}

function validateCandidateEvidence(
  userId: string,
  input: MemoryCandidateInput,
): { source: Record<string, unknown>; evidenceValidated?: boolean; error?: string } {
  if (input.sourceType !== 'user_statement' && input.sourceType !== 'assistant_inference') {
    return { source: input.source || {} };
  }

  const source = { ...(input.source || {}) };
  const conversationId = String(input.conversationId || source.conversationId || '').trim();
  if (!conversationId) {
    return {
      source: { ...source, evidenceValidated: false, evidenceError: '缺少来源会话，无法校验引用' },
      evidenceValidated: false,
      error: '缺少来源会话，无法校验引用',
    };
  }

  let messages: MemoryEvidenceMessage[] = [];
  try {
    messages = db.prepare(
      `SELECT id, role, content FROM message
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC LIMIT 60`,
    ).all(conversationId, userId) as MemoryEvidenceMessage[];
  } catch {
    return {
      source: { ...source, evidenceValidated: false, evidenceError: '来源消息不可读，无法校验引用' },
      evidenceValidated: false,
      error: '来源消息不可读，无法校验引用',
    };
  }

  const rawSnapshotIds = source.snapshotMessageIds;
  const snapshotMessageIds = Array.isArray(rawSnapshotIds)
    ? rawSnapshotIds.map(String).filter(Boolean).slice(0, 80)
    : messages.map((m) => m.id);
  const validation = verifyMemoryEvidence({
    messageId: source.evidenceMessageId,
    quote: source.evidenceQuote,
    claimedUserStatement: input.sourceType === 'user_statement',
  }, messages, snapshotMessageIds);

  return {
    source: {
      ...source,
      evidenceMessageId: validation.messageId,
      evidenceQuote: validation.quote,
      evidenceRole: validation.actualRole,
      evidenceValidated: validation.valid,
      evidenceReason: validation.reason,
      ...(validation.valid ? {} : { evidenceError: validation.reason }),
    },
    evidenceValidated: validation.valid,
    ...(validation.valid ? {} : { error: validation.reason }),
  };
}

function candidateTitle(input: MemoryCandidateInput): string {
  if (input.title?.trim()) return input.title.trim();
  const labels: Record<MemoryCandidateAction, string> = {
    add: '建议记住',
    supersede: '建议更新旧记忆',
    merge: '建议合并重复记忆',
    promote: '建议提升为长期记忆',
    delete: '建议删除失效记忆',
    archive: '建议归档长期未使用记忆',
  };
  return `${labels[input.action]}：${input.content.slice(0, 30)}`;
}

function idempotencyKey(userId: string, input: MemoryCandidateInput): string {
  const raw = input.idempotencyKey
    || [userId, input.sourceType || 'system', input.action, input.memoryType, input.content.trim().replace(/\s+/g, ' ')].join('\u0000');
  return createHash('sha1').update(raw).digest('hex');
}

export async function submitMemoryCandidates(
  userId: string,
  inputs: MemoryCandidateInput[],
): Promise<{ created: number; autoApproved: number; pending: number; skippedSensitive: number; ids: string[] }> {
  const result = { created: 0, autoApproved: 0, pending: 0, skippedSensitive: 0, ids: [] as string[] };
  const cfg = getMemoryGovernanceConfig();

  // ★ Octop 对照优化 ③（2026-12-11）：候选落库整批原子化。
  //   阶段A 用同步事务插入所有 memory_candidate，任一条抛错即整轮回滚；调用方随后 failMemoryExtractJob
  //   不推进游标，杜绝「游标前移、候选半批可见」被 listMemoryCandidates 读到的幽灵状态。
  //   auto-approve 内含异步 embedText，故移到阶段B（事务外），逐条失败降级为待确认、不回滚候选。
  const toAutoApprove: Array<{ id: string; input: MemoryCandidateInput }> = [];
  db.transaction(() => {
  for (const raw of inputs) {
    const content = String(raw.content || '').trim();
    if (!content) continue;
    const sensitive = classifySensitiveMemoryContent(content);
    if (sensitive.sensitive) {
      result.skippedSensitive++;
      logger.warn(`[memory-candidate] 已拒绝敏感候选：${sensitive.category} / ${sensitive.reason}`);
      continue;
    }

    const evidence = validateCandidateEvidence(userId, raw);
    const input: MemoryCandidateInput = {
      ...raw,
      content,
      title: candidateTitle({ ...raw, content }),
      risk: evidence.evidenceValidated === false && normalizeRisk(raw.risk) === 'low'
        ? 'medium'
        : normalizeRisk(raw.risk),
      sourceType: evidence.evidenceValidated === false && raw.sourceType === 'user_statement'
        ? 'assistant_inference'
        : (raw.sourceType || 'assistant_inference'),
      source: redactSensitiveMemoryData(evidence.source),
      evidenceValidated: evidence.evidenceValidated,
      confidence: evidence.evidenceValidated === false
        ? Math.min(Math.max(0, Math.min(1, Number(raw.confidence ?? 0.7))), 0.6)
        : Math.max(0, Math.min(1, Number(raw.confidence ?? 0.7))),
      reasons: redactSensitiveMemoryData(
        evidence.error
          ? [...(raw.reasons || []), `证据校验未通过：${evidence.error}。为保证可追溯性，只能进入待确认。`]
          : (raw.reasons || []),
      ),
    };
    const key = idempotencyKey(userId, input);
    const id = `memcand_${randomUUID()}`;
    const info = db.prepare(
      `INSERT OR IGNORE INTO memory_candidate
       (id, user_id, agent_id, conversation_id, action, memory_type, kind, scope_type, scope_id,
        title, content, target_ids_json, source_json, reasons_json, confidence, risk, status,
        idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      id,
      userId,
      input.agentId || null,
      input.conversationId || null,
      input.action,
      input.memoryType,
      input.kind,
      input.scopeType,
      input.scopeId || null,
      input.title,
      input.content,
      JSON.stringify(input.targetIds || []),
      JSON.stringify({ ...(input.source || {}), sourceType: input.sourceType }),
      JSON.stringify(input.reasons || []),
      input.confidence,
      input.risk,
      key,
      Date.now(),
    ) as any;

    if (!info?.changes) continue;
    result.created++;
    result.ids.push(id);

    if (shouldAutoApproveMemoryCandidate(cfg.mode, input)) {
      toAutoApprove.push({ id, input });
    } else {
      result.pending++;
    }
  }
  })();

  // 阶段B：事务外异步 auto-approve；单条失败仅让该候选停在待确认，不回滚已提交的候选。
  for (const { id, input } of toAutoApprove) {
    try {
      await decideMemoryCandidate(userId, id, 'approve', `policy:${cfg.mode}`, 'policy', '状态满足当前记忆模式，自动生效');
      result.autoApproved++;
    } catch (e: any) {
      logger.warn('[memory-candidate] 自动生效失败，保留待确认:', e?.message || e);
      result.pending++;
    }
  }
  return result;
}

export function listMemoryCandidates(
  userId: string,
  opts: { status?: string; risk?: string; keyword?: string; limit?: number; offset?: number } = {},
): { rows: MemoryCandidateRow[]; total: number } {
  const cfg = getMemoryGovernanceConfig();
  expireCandidates(userId, cfg.candidateExpireDays);

  const status = String(opts.status || 'pending');
  const risk = String(opts.risk || '');
  const keyword = String(opts.keyword || '').trim();
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 100);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  let where = 'user_id = ?';
  const args: unknown[] = [userId];
  if (status && status !== 'all') {
    where += ' AND status = ?';
    args.push(status);
  }
  if (risk) {
    where += ' AND risk = ?';
    args.push(risk);
  }
  if (keyword) {
    where += ' AND (title LIKE ? OR content LIKE ? OR kind LIKE ?)';
    const like = `%${keyword}%`;
    args.push(like, like, like);
  }
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM memory_candidate WHERE ${where}`).get(...args) as any)?.c || 0;
  const rows = db.prepare(
    `SELECT * FROM memory_candidate WHERE ${where}
     ORDER BY CASE risk WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at DESC
     LIMIT ? OFFSET ?`,
  ).all(...args, limit, offset) as MemoryCandidateRow[];
  return { rows, total };
}

function expireCandidates(userId: string, days: number): void {
  try {
    db.prepare(
      `UPDATE memory_candidate SET status = 'expired', reviewed_at = ?
       WHERE user_id = ? AND status = 'pending' AND risk != 'high' AND created_at < ?`,
    ).run(Date.now(), userId, Date.now() - Math.max(1, days) * 86_400_000);
  } catch {}
}

export function getMemoryGovernanceStats(userId: string): {
  active: number; pending: number; autoThisWeek: number; restoreAvailable: number;
} {
  const active = (db.prepare(
    `SELECT COUNT(*) AS c FROM memory WHERE user_id = ? AND COALESCE(status, 'active') = 'active'`,
  ).get(userId) as any)?.c || 0;
  const pending = (db.prepare(
    `SELECT COUNT(*) AS c FROM memory_candidate WHERE user_id = ? AND status = 'pending'`,
  ).get(userId) as any)?.c || 0;
  const autoThisWeek = (db.prepare(
    `SELECT COUNT(*) AS c FROM memory_decision
     WHERE user_id = ? AND actor_type = 'policy' AND created_at >= ?`,
  ).get(userId, Date.now() - 7 * 86_400_000) as any)?.c || 0;
  const restoreAvailable = (db.prepare(
    `SELECT COUNT(*) AS c FROM memory_tombstone
     WHERE user_id = ? AND restored_at IS NULL AND restore_until > ?`,
  ).get(userId, Date.now()) as any)?.c || 0;
  return { active, pending, autoThisWeek, restoreAvailable };
}

export async function decideMemoryCandidate(
  userId: string,
  candidateId: string,
  decision: 'approve' | 'reject',
  actorId: string,
  actorType: 'human' | 'policy' = 'human',
  note = '',
  editedContent?: string,
): Promise<{ candidate: MemoryCandidateRow; decision: MemoryDecisionRow }> {
  const candidate = db.prepare(
    'SELECT * FROM memory_candidate WHERE id = ? AND user_id = ?',
  ).get(candidateId, userId) as MemoryCandidateRow | undefined;
  if (!candidate) throw new Error('记忆建议不存在');
  if (candidate.status !== 'pending') throw new Error('这条建议已经处理过了');
  const sensitive = classifySensitiveMemoryContent(editedContent || candidate.content);
  if (sensitive.sensitive) {
    throw new Error(`敏感内容不能写入记忆：${sensitive.reason}`);
  }
  if (editedContent?.trim()) {
    candidate.content = editedContent.trim();
    db.prepare('UPDATE memory_candidate SET content = ? WHERE id = ? AND user_id = ?')
      .run(candidate.content, candidate.id, userId);
  }

  const decisionId = `memdec_${randomUUID()}`;
  const before = captureCandidateTargets(userId, candidate);
  let after: Record<string, unknown> = { candidateId: candidate.id, decision };
  let undoable = false;

  if (decision === 'approve') {
    const applied = await applyCandidate(userId, candidate, decisionId);
    after = { ...after, ...applied };
    undoable = true;
  }

  db.prepare(
    `UPDATE memory_candidate
     SET status = ?, reviewed_at = ?, reviewed_by = ?, decision_note = ?
     WHERE id = ? AND user_id = ? AND status = 'pending'`,
  ).run(
    decision === 'approve' ? 'approved' : 'rejected',
    Date.now(),
    actorId,
    note || null,
    candidate.id,
    userId,
  );

  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    decisionId,
    userId,
    candidate.id,
    decision === 'approve' ? `approve:${candidate.action}` : 'reject',
    actorType,
    actorId,
    JSON.stringify(before),
    JSON.stringify(after),
    undoable ? 1 : 0,
    Date.now(),
  );

  const updated = db.prepare('SELECT * FROM memory_candidate WHERE id = ?').get(candidate.id) as MemoryCandidateRow;
  const decisionRow = db.prepare('SELECT * FROM memory_decision WHERE id = ?').get(decisionId) as MemoryDecisionRow;
  return { candidate: updated, decision: decisionRow };
}

async function applyCandidate(
  userId: string,
  candidate: MemoryCandidateRow,
  decisionId: string,
): Promise<Record<string, unknown>> {
  const targetIds = parseJson<string[]>(candidate.target_ids_json, []);
  const source = parseJson<Record<string, any>>(candidate.source_json, {});
  if (!targetIds.length && (candidate.action === 'supersede' || candidate.action === 'merge')) {
    const conflictText = String(source.conflictsWith || '').trim();
    if (conflictText) {
      const hit = db.prepare(
        `SELECT id FROM memory
         WHERE user_id = ? AND COALESCE(status, 'active') = 'active' AND content LIKE ?
         ORDER BY last_used_at DESC LIMIT 1`,
      ).get(userId, `%${conflictText.slice(0, 80)}%`) as any;
      if (hit?.id) targetIds.push(hit.id);
    }
  }
  if (candidate.action === 'delete' || candidate.action === 'archive') {
    const deleted: string[] = [];
    for (const id of targetIds) {
      if (softDeleteMemory(userId, id, decisionId)) deleted.push(id);
    }
    return { memoryIds: [], deletedMemoryIds: deleted };
  }

  const { writeMemoryItems, bumpMemoryCache } = await import('./memory-service.js');
  const memoryType = ['profile', 'agent', 'session', 'daily'].includes(candidate.memory_type)
    ? candidate.memory_type as MemoryWriteItem['type']
    : 'agent';
  const metadata = {
    ...((source.metadata as Record<string, unknown>) || {}),
    ...(candidate.memory_type === 'session' && candidate.conversation_id
      ? { conversationId: candidate.conversation_id }
      : {}),
    candidateId: candidate.id,
    candidateAction: candidate.action,
    sourceType: source.sourceType,
  };
  const write = await writeMemoryItems(
    userId,
    candidate.agent_id,
    [{
      type: memoryType,
      content: candidate.content,
      metadata,
      kind: candidate.kind,
      confidence: candidate.confidence,
      sourceJson: source,
      // ★ Octop 对照优化 ②：仅助召回的近义检索短语，落在 search_phrases 列，不并入 content
      phrases: Array.isArray(source.phrases) ? source.phrases.map(String) : undefined,
    }],
    'candidate',
  );
  const memoryId = write.ids[write.ids.length - 1] || null;
  // 记忆地图（2026-12-08）：候选带 nodeId 标记（经验卡等）时，批准写入正式记忆后立即挂到主题节点。
  // 不挂的话节点详情看不到这条记忆，目录化召回也筛不到它。
  if (memoryId && source.nodeId) {
    try {
      const { attachMemoryToNode } = await import('./memory-map.js');
      attachMemoryToNode(memoryId, String(source.nodeId), userId);
    } catch { /* 挂载失败不影响批准流程 */ }
  }
  const superseded: string[] = [];
  if ((candidate.action === 'merge' || candidate.action === 'supersede' || candidate.action === 'promote') && memoryId) {
    for (const targetId of targetIds) {
      if (!targetId || targetId === memoryId) continue;
      const row = db.prepare('SELECT id, metadata_json FROM memory WHERE id = ? AND user_id = ?')
        .get(targetId, userId) as any;
      if (!row) continue;
      const meta = parseJson<Record<string, unknown>>(row.metadata_json, {});
      const status = candidate.action === 'promote' ? 'superseded' : 'superseded';
      db.prepare(
        `UPDATE memory SET status = ?, superseded_at = ?,
         metadata_json = ? WHERE id = ? AND user_id = ?`,
      ).run(
        status,
        Date.now(),
        JSON.stringify({
          ...meta,
          superseded_by: memoryId,
          superseded_at: Date.now(),
          ...(candidate.action === 'promote' ? { promoted_to: memoryId } : {}),
        }),
        targetId,
        userId,
      );
      superseded.push(targetId);
    }
  }
  bumpMemoryCache(userId);
  return { memoryIds: memoryId ? [memoryId] : [], supersededMemoryIds: superseded };
}

function captureCandidateTargets(userId: string, candidate: MemoryCandidateRow): Record<string, unknown> {
  const targetIds = parseJson<string[]>(candidate.target_ids_json, []);
  if (!targetIds.length) return { memories: [] };
  const ph = targetIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM memory WHERE user_id = ? AND id IN (${ph})`)
    .all(userId, ...targetIds) as any[];
  return {
    memories: rows.map((row) => ({
      id: row.id,
      status: row.status || 'active',
      metadata_json: row.metadata_json,
      content: row.content,
    })),
  };
}

function softDeleteMemory(userId: string, memoryId: string, decisionId?: string): boolean {
  const row = db.prepare('SELECT * FROM memory WHERE id = ? AND user_id = ?')
    .get(memoryId, userId) as any;
  if (!row || (row.status && row.status !== 'active')) return false;
  const cfg = getMemoryGovernanceConfig();
  const snapshot = {
    id: row.id,
    user_id: row.user_id,
    agent_id: row.agent_id,
    content: row.content,
    tags_json: row.tags_json,
    metadata_json: row.metadata_json,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    type: row.type,
    use_count: row.use_count,
    kind: row.kind,
    status: row.status,
    confidence: row.confidence,
    source_json: row.source_json,
  };
  db.prepare(
    `INSERT INTO memory_tombstone
     (id, user_id, memory_id, decision_id, snapshot_json, deleted_at, restore_until)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `memtomb_${randomUUID()}`,
    userId,
    memoryId,
    decisionId || null,
    JSON.stringify(snapshot),
    Date.now(),
    Date.now() + cfg.restoreDays * 86_400_000,
  );
  db.prepare(`UPDATE memory SET status = 'deleted' WHERE id = ? AND user_id = ?`).run(memoryId, userId);
  return true;
}

export function deleteMemoryWithRecovery(
  userId: string,
  memoryId: string,
  actorId: string,
  actorType: 'human' | 'tool' | 'policy' = 'human',
): { deleted: boolean; decisionId: string | null } {
  const row = db.prepare('SELECT * FROM memory WHERE id = ? AND user_id = ?')
    .get(memoryId, userId) as any;
  if (!row) throw new Error('记忆不存在或不属于当前用户');
  const decisionId = `memdec_${randomUUID()}`;
  const deleted = softDeleteMemory(userId, memoryId, decisionId);
  if (!deleted) throw new Error('记忆已经删除或不可用');
  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, NULL, 'manual:delete', ?, ?, ?, ?, 1, ?)`,
  ).run(
    decisionId,
    userId,
    actorType,
    actorId,
    JSON.stringify({ memories: [{ id: row.id, content: row.content, status: row.status || 'active' }] }),
    JSON.stringify({ deletedMemoryIds: [memoryId] }),
    Date.now(),
  );
  return { deleted: true, decisionId };
}

export function recordMemoryDecision(
  userId: string,
  action: string,
  actorType: 'human' | 'tool' | 'policy' | 'system' | 'workflow',
  actorId: string,
  memoryIds: string[],
  before: Record<string, unknown> = {},
  after: Record<string, unknown> = {},
): string {
  const id = `memdec_${randomUUID()}`;
  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    id,
    userId,
    action,
    actorType,
    actorId,
    JSON.stringify(before),
    JSON.stringify({ memoryIds, ...after }),
    Date.now(),
  );
  return id;
}

export function recordManualMemoryDecision(
  userId: string,
  action: 'manual:create' | 'manual:update',
  actorId: string,
  memoryIds: string[],
  before: Record<string, unknown> = {},
): string {
  return recordMemoryDecision(userId, action, 'human', actorId, memoryIds, before);
}

export type MemoryDecisionCategory =
  | 'all'
  | 'human'
  | 'automated'
  | 'manual'
  | 'rejected'
  | 'undo'
  | 'tool'
  | 'system';

export interface MemoryDecisionListOptions {
  limit?: number;
  offset?: number;
  category?: MemoryDecisionCategory | string;
  keyword?: string;
  from?: number;
  to?: number;
}

export function listMemoryDecisions(
  userId: string,
  options: MemoryDecisionListOptions = {},
): { rows: MemoryDecisionRow[]; total: number } {
  const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 100);
  const offset = Math.max(Number(options.offset) || 0, 0);
  let where = 'user_id = ?';
  const args: unknown[] = [userId];

  switch (String(options.category || 'all')) {
    case 'human':
      where += " AND actor_type = 'human'";
      break;
    case 'automated':
      where += " AND actor_type = 'policy'";
      break;
    case 'manual':
      where += " AND action LIKE 'manual:%'";
      break;
    case 'rejected':
      where += " AND action = 'reject'";
      break;
    case 'undo':
      where += " AND action LIKE 'undo:%'";
      break;
    case 'tool':
      where += " AND actor_type = 'tool'";
      break;
    case 'system':
      where += " AND actor_type IN ('tool','system','workflow')";
      break;
    default:
      break;
  }

  const keyword = String(options.keyword || '').trim();
  if (keyword) {
    const like = `%${keyword}%`;
    where += ' AND (action LIKE ? OR actor_id LIKE ? OR before_json LIKE ? OR after_json LIKE ?)';
    args.push(like, like, like, like);
  }
  if (Number.isFinite(Number(options.from))) {
    where += ' AND created_at >= ?';
    args.push(Number(options.from));
  }
  if (Number.isFinite(Number(options.to))) {
    where += ' AND created_at <= ?';
    args.push(Number(options.to));
  }

  const total = (db.prepare(`SELECT COUNT(*) AS c FROM memory_decision WHERE ${where}`).get(...args) as any)?.c || 0;
  const rows = db.prepare(
    `SELECT * FROM memory_decision WHERE ${where}
     ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  ).all(...args, limit, offset) as MemoryDecisionRow[];
  return { rows, total };
}

export async function undoMemoryDecision(
  userId: string,
  decisionId: string,
  actorId: string,
): Promise<{ undone: boolean }> {
  const row = db.prepare('SELECT * FROM memory_decision WHERE id = ? AND user_id = ?')
    .get(decisionId, userId) as MemoryDecisionRow | undefined;
  if (!row) throw new Error('决策记录不存在');
  if (!row.undoable) throw new Error('这条操作不支持撤销');
  const undone = db.prepare(
    `SELECT id FROM memory_decision WHERE user_id = ? AND action = ? AND actor_id = ? LIMIT 1`,
  ).get(userId, `undo:${row.action}`, decisionId);
  if (undone) throw new Error('这条操作已经撤销过了');

  const before = parseJson<Record<string, any>>(row.before_json, {});
  const after = parseJson<Record<string, any>>(row.after_json, {});
  if (row.action === 'manual:delete' || row.action === 'approve:delete' || row.action === 'approve:archive') {
    const deletedIds: string[] = after.deletedMemoryIds || [];
    for (const memoryId of deletedIds) {
      const tomb = db.prepare(
        `SELECT * FROM memory_tombstone
         WHERE user_id = ? AND memory_id = ? AND decision_id = ? AND restored_at IS NULL
         ORDER BY deleted_at DESC LIMIT 1`,
      ).get(userId, memoryId, row.id) as any;
      if (tomb) await restoreTombstoneRow(userId, tomb);
    }
  } else {
    const createdIds: string[] = after.memoryIds || [];
    for (const memoryId of createdIds) {
      db.prepare(`UPDATE memory SET status = 'archived' WHERE id = ? AND user_id = ?`).run(memoryId, userId);
    }
    for (const memory of Array.isArray(before.memories) ? before.memories : []) {
      if (!memory?.id) continue;
      db.prepare(
        `UPDATE memory SET status = ?, content = COALESCE(?, content), metadata_json = COALESCE(?, metadata_json)
         WHERE id = ? AND user_id = ?`,
      ).run(memory.status || 'active', memory.content ?? null, memory.metadata_json ?? null, memory.id, userId);
    }
  }

  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, ?, ?, 'human', ?, ?, '{}', 0, ?)`,
  ).run(
    `memdec_${randomUUID()}`,
    userId,
    row.candidate_id,
    `undo:${row.action}`,
    decisionId,
    row.after_json,
    Date.now(),
  );
  const { bumpMemoryCache } = await import('./memory-service.js');
  bumpMemoryCache(userId);
  return { undone: true };
}

export function listMemoryTombstones(userId: string, limit = 50): any[] {
  return db.prepare(
    `SELECT * FROM memory_tombstone
     WHERE user_id = ? AND restored_at IS NULL AND restore_until > ?
     ORDER BY deleted_at DESC LIMIT ?`,
  ).all(userId, Date.now(), Math.min(Math.max(limit, 1), 100)) as any[];
}

async function restoreTombstoneRow(userId: string, tomb: any): Promise<{ memoryId: string }> {
  const snap = parseJson<Record<string, any>>(tomb.snapshot_json, {});
  if (!snap.id || !snap.content) throw new Error('恢复副本损坏');
  const embedding = await embedText(String(snap.content)).catch(() => null);
  const embeddingBytes = embedding?.length ? Buffer.from(new Float32Array(embedding).buffer) : null;
  const exists = db.prepare('SELECT id FROM memory WHERE id = ? AND user_id = ?').get(snap.id, userId);
  if (exists) {
    db.prepare(
      `UPDATE memory SET content = ?, tags_json = ?, metadata_json = ?, embedding = COALESCE(?, embedding),
       type = ?, kind = ?, status = 'active', confidence = ?, source_json = ?, last_used_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      snap.content,
      snap.tags_json || '[]',
      snap.metadata_json || '{}',
      embeddingBytes,
      snap.type || 'agent',
      snap.kind || 'fact',
      snap.confidence ?? 1,
      snap.source_json || null,
      Date.now(),
      snap.id,
      userId,
    );
  } else {
    db.prepare(
      `INSERT INTO memory
       (id, user_id, agent_id, content, tags_json, embedding, metadata_json, created_at,
        last_used_at, type, use_count, kind, status, confidence, source_json, superseded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL)`,
    ).run(
      snap.id,
      userId,
      snap.agent_id || null,
      snap.content,
      snap.tags_json || '[]',
      embeddingBytes,
      snap.metadata_json || '{}',
      snap.created_at || Date.now(),
      Date.now(),
      snap.type || 'agent',
      snap.use_count || 0,
      snap.kind || 'fact',
      snap.confidence ?? 1,
      snap.source_json || null,
    );
  }
  db.prepare('UPDATE memory_tombstone SET restored_at = ? WHERE id = ? AND user_id = ?')
    .run(Date.now(), tomb.id, userId);
  return { memoryId: snap.id };
}

export async function restoreMemoryTombstone(userId: string, tombstoneId: string, actorId: string): Promise<{ memoryId: string }> {
  const tomb = db.prepare(
    `SELECT * FROM memory_tombstone
     WHERE id = ? AND user_id = ? AND restored_at IS NULL AND restore_until > ?`,
  ).get(tombstoneId, userId, Date.now()) as any;
  if (!tomb) throw new Error('恢复副本不存在或已过期');
  const result = await restoreTombstoneRow(userId, tomb);
  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, NULL, 'manual:restore', 'human', ?, ?, ?, 0, ?)`,
  ).run(
    `memdec_${randomUUID()}`,
    userId,
    actorId,
    tomb.snapshot_json,
    JSON.stringify({ memoryIds: [result.memoryId] }),
    Date.now(),
  );
  const { bumpMemoryCache } = await import('./memory-service.js');
  bumpMemoryCache(userId);
  return result;
}
