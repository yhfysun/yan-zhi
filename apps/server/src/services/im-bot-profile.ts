import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { normalizePermissionMode, type PermissionMode } from '../tool-permission.js';
import { isRuntimeMode } from '../plugins/runtime-modes.js';
import { aclExistsSql } from './resource-acl.js';
import { modelPriorityOrderSql } from './model-ranking.js';

export const IM_BOT_PROFILE_MODES = [
  'office',
  'dev',
  'ops',
  'sec',
  'wf',
  'rpa',
  'clip',
  'shop',
  'learning',
] as const;

export type ImBotMessagePolicy = 'queue' | 'steer';
export type ImBotPathGuard = 'ask' | 'strict' | 'off';
export type ImBotReasoningEffort = 'auto' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface ImBotProfile {
  id: string;
  connectorId: string;
  mode: string;
  agentId: string;
  platformId: string | null;
  modelId: string | null;
  reasoningEffort: ImBotReasoningEffort;
  spaceId: string | null;
  permissionMode: PermissionMode;
  pathGuard: ImBotPathGuard;
  taskType: string | null;
  messagePolicy: ImBotMessagePolicy;
  createdAt: number;
  updatedAt: number;
}

export interface ImBotProfileInput {
  mode?: string;
  agentId?: string;
  platformId?: string | null;
  modelId?: string | null;
  reasoningEffort?: string;
  spaceId?: string | null;
  permissionMode?: string;
  pathGuard?: string;
  taskType?: string | null;
  messagePolicy?: string;
}

export interface ImBotExecution {
  mode: string;
  agentId: string;
  platformId: string;
  modelId: string;
  reasoningEffort: ImBotReasoningEffort;
  spaceId: string | null;
  permissionMode: PermissionMode;
  pathGuard: ImBotPathGuard;
}

export class ImBotProfileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ImBotProfileError';
  }
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function nullableId(value: unknown, max = 160): string | null {
  const next = clean(value, max);
  return next || null;
}

function rowToProfile(row: any): ImBotProfile {
  return {
    id: row.id,
    connectorId: row.connector_id,
    mode: String(row.mode || 'office'),
    agentId: String(row.agent_id || 'a_default_assistant'),
    platformId: row.platform_id || null,
    modelId: row.model_id || null,
    reasoningEffort: normalizeReasoningEffort(row.reasoning_effort),
    spaceId: row.space_id || null,
    permissionMode: normalizePermissionMode(row.permission_mode),
    pathGuard: normalizePathGuard(row.path_guard),
    taskType: row.task_type || null,
    messagePolicy: normalizeMessagePolicy(row.message_policy),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function normalizeReasoningEffort(value: unknown): ImBotReasoningEffort {
  return ['minimal', 'low', 'medium', 'high', 'xhigh'].includes(String(value))
    ? String(value) as ImBotReasoningEffort
    : 'auto';
}

function normalizePathGuard(value: unknown): ImBotPathGuard {
  return value === 'strict' || value === 'off' ? value : 'ask';
}

function normalizeMessagePolicy(value: unknown): ImBotMessagePolicy {
  return value === 'steer' ? 'steer' : 'queue';
}

function validMode(mode: string): boolean {
  return IM_BOT_PROFILE_MODES.includes(mode as (typeof IM_BOT_PROFILE_MODES)[number])
    || isRuntimeMode(mode);
}

function requireConnector(userId: string, connectorId: string): any {
  const row = db.prepare(
    'SELECT * FROM im_connector WHERE id = ? AND user_id = ?',
  ).get(connectorId, userId) as any;
  if (!row) throw new ImBotProfileError('connector_not_found', '连接器不存在或无权访问');
  return row;
}

function defaultAgentId(userId: string): string {
  const preferred = db.prepare(
    `SELECT id FROM agent
     WHERE id = 'a_default_assistant'
       AND (user_id = ? OR is_public = 1)
       AND COALESCE(agent_kind, 'main') <> 'sub'
       AND COALESCE(type, 'harness') <> 'workflow'`,
  ).get(userId) as { id?: string } | undefined;
  if (preferred?.id) return preferred.id;
  const fallback = db.prepare(
    `SELECT id FROM agent
     WHERE (user_id = ? OR is_public = 1)
       AND COALESCE(agent_kind, 'main') <> 'sub'
       AND COALESCE(type, 'harness') <> 'workflow'
     ORDER BY is_default DESC, is_builtin DESC, created_at ASC
     LIMIT 1`,
  ).get(userId) as { id?: string } | undefined;
  if (fallback?.id) return fallback.id;
  throw new ImBotProfileError('agent_unavailable', '没有可用于 IM 机器人的主智能体');
}

function validateAgent(userId: string, agentId: string): void {
  const row = db.prepare(
    `SELECT id, name, type, agent_kind FROM agent
     WHERE id = ? AND (user_id = ? OR is_public = 1 OR ${aclExistsSql('agent', 'agent.id')})`,
  ).get(agentId, userId, userId, userId, userId) as { id: string; name?: string; type?: string; agent_kind?: string } | undefined;
  if (!row) throw new ImBotProfileError('agent_unavailable', '所选智能体不存在或无权使用');
  if (row.agent_kind === 'sub') {
    throw new ImBotProfileError('agent_is_sub', `「${row.name || agentId}」是子智能体，不能直接绑定机器人`);
  }
  if (row.type === 'workflow') {
    throw new ImBotProfileError('agent_is_workflow', `「${row.name || agentId}」是工作流智能体，不能直接作为会话智能体`);
  }
}

function validateSpace(userId: string, spaceId: string | null): void {
  if (!spaceId) return;
  const row = db.prepare(
    'SELECT id FROM space WHERE id = ? AND user_id = ?',
  ).get(spaceId, userId);
  if (!row) throw new ImBotProfileError('space_not_found', '所选工作区不存在或无权访问');
}

function validateModelPair(
  userId: string,
  platformId: string | null,
  modelId: string | null,
): void {
  if (!platformId && !modelId) return;
  if (!platformId || !modelId) {
    throw new ImBotProfileError('model_pair_required', '模型平台和模型必须同时选择');
  }
  const row = db.prepare(
    `SELECT m.id
     FROM model m
     JOIN platform p ON p.id = m.platform_id
     WHERE m.id = ?
       AND m.platform_id = ?
       AND COALESCE(m.enabled, 1) = 1
       AND COALESCE(m.visible, 1) = 1
       AND COALESCE(p.llm_enabled, 1) = 1
       AND (m.user_id = ? OR m.is_public = 1 OR p.user_id = ? OR p.is_public = 1
         OR ${aclExistsSql('model', 'm.id')})`,
  ).get(modelId, platformId, userId, userId, userId, userId, userId);
  if (!row) throw new ImBotProfileError('model_not_found', '所选模型不存在或无权使用');
}

function findDefaultModel(userId: string): { platformId: string; modelId: string } | null {
  const row = db.prepare(
    `SELECT m.id, m.platform_id
     FROM model m
     JOIN platform p ON p.id = m.platform_id
     WHERE (m.user_id = ? OR m.is_public = 1 OR p.user_id = ? OR p.is_public = 1
       OR ${aclExistsSql('model', 'm.id')})
       AND COALESCE(m.enabled, 1) = 1
       AND COALESCE(m.visible, 1) = 1
       AND COALESCE(p.llm_enabled, 1) = 1
     ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC
     LIMIT 1`,
  ).get(userId, userId, userId, userId, userId) as { id?: string; platform_id?: string } | undefined;
  return row?.id && row?.platform_id
    ? { platformId: row.platform_id, modelId: row.id }
    : null;
}

export function ensureImBotProfile(userId: string, connectorId: string): ImBotProfile {
  requireConnector(userId, connectorId);
  const existing = db.prepare(
    'SELECT * FROM im_bot_profile WHERE connector_id = ? AND user_id = ?',
  ).get(connectorId, userId) as any;
  if (existing) return rowToProfile(existing);

  const id = `imbp_${uuid()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO im_bot_profile (
       id, connector_id, user_id, mode, agent_id, platform_id, model_id, reasoning_effort,
       space_id, permission_mode, path_guard, task_type, message_policy, created_at, updated_at
     ) VALUES (?, ?, ?, 'office', ?, NULL, NULL, 'auto', NULL, 'readonly', 'ask', NULL, 'queue', ?, ?)`,
  ).run(id, connectorId, userId, defaultAgentId(userId), now, now);
  return rowToProfile(
    db.prepare('SELECT * FROM im_bot_profile WHERE id = ?').get(id),
  );
}

export function getImBotProfile(userId: string, connectorId: string): ImBotProfile {
  return ensureImBotProfile(userId, connectorId);
}

export function updateImBotProfile(
  userId: string,
  connectorId: string,
  input: ImBotProfileInput,
): ImBotProfile {
  const existing = ensureImBotProfile(userId, connectorId);
  const next = {
    mode: input.mode === undefined ? existing.mode : clean(input.mode, 64),
    agentId: input.agentId === undefined ? existing.agentId : clean(input.agentId, 160),
    platformId: input.platformId === undefined ? existing.platformId : nullableId(input.platformId),
    modelId: input.modelId === undefined ? existing.modelId : nullableId(input.modelId),
    reasoningEffort: input.reasoningEffort === undefined
      ? existing.reasoningEffort
      : normalizeReasoningEffort(input.reasoningEffort),
    spaceId: input.spaceId === undefined ? existing.spaceId : nullableId(input.spaceId),
    permissionMode: input.permissionMode === undefined
      ? existing.permissionMode
      : normalizePermissionMode(input.permissionMode),
    pathGuard: input.pathGuard === undefined
      ? existing.pathGuard
      : normalizePathGuard(input.pathGuard),
    taskType: input.taskType === undefined ? existing.taskType : nullableId(input.taskType, 80),
    messagePolicy: input.messagePolicy === undefined
      ? existing.messagePolicy
      : normalizeMessagePolicy(input.messagePolicy),
  };

  if (!validMode(next.mode)) {
    throw new ImBotProfileError('invalid_mode', '执行模式无效，请选择已启用的言智模式');
  }
  validateAgent(userId, next.agentId);
  validateSpace(userId, next.spaceId);
  validateModelPair(userId, next.platformId, next.modelId);

  db.prepare(
    `UPDATE im_bot_profile
     SET mode = ?, agent_id = ?, platform_id = ?, model_id = ?, reasoning_effort = ?,
         space_id = ?, permission_mode = ?, path_guard = ?, task_type = ?, message_policy = ?, updated_at = ?
     WHERE connector_id = ? AND user_id = ?`,
  ).run(
    next.mode,
    next.agentId,
    next.platformId,
    next.modelId,
    next.reasoningEffort,
    next.spaceId,
    next.permissionMode,
    next.pathGuard,
    next.taskType,
    next.messagePolicy,
    Date.now(),
    connectorId,
    userId,
  );
  return getImBotProfile(userId, connectorId);
}

export function resolveImBotExecution(userId: string, profile: ImBotProfile): ImBotExecution {
  if (!validMode(profile.mode)) {
    throw new ImBotProfileError('invalid_mode', '机器人执行模式已失效，请重新配置');
  }
  validateAgent(userId, profile.agentId);
  validateSpace(userId, profile.spaceId);

  let platformId = profile.platformId;
  let modelId = profile.modelId;
  if (platformId && modelId) {
    try {
      validateModelPair(userId, platformId, modelId);
    } catch {
      const fallback = findDefaultModel(userId);
      if (!fallback) throw new ImBotProfileError('model_not_found', '机器人绑定的模型不可用，且没有默认模型可回退');
      platformId = fallback.platformId;
      modelId = fallback.modelId;
    }
  } else {
    const fallback = findDefaultModel(userId);
    if (!fallback) throw new ImBotProfileError('model_not_found', '没有可用于 IM 机器人的默认模型');
    platformId = fallback.platformId;
    modelId = fallback.modelId;
  }

  return {
    mode: profile.mode,
    agentId: profile.agentId,
    platformId,
    modelId,
    reasoningEffort: profile.reasoningEffort,
    spaceId: profile.spaceId,
    permissionMode: profile.permissionMode,
    pathGuard: profile.pathGuard,
  };
}
