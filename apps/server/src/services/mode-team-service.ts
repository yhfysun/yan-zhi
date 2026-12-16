import {
  BUILTIN_MODE_TEAMS,
  modeTeamDefinition,
  type AgentSearchCandidateView,
  type ModeTeamMemberSource,
  type ModeTeamMemberView,
  type ModeTeamView,
  type ModeTeamRoleDefinition,
} from '@yan-zhi/shared';
import { db } from '../db.js';
import { aclExistsSql } from './resource-acl.js';

export type {
  AgentSearchCandidateView as AgentSearchCandidate,
  ModeTeamMemberSource,
  ModeTeamMemberView,
  ModeTeamView,
} from '@yan-zhi/shared';

interface VisibleAgentRow {
  id: string;
  name: string;
  description: string | null;
  avatar: string | null;
  type: string | null;
  agent_kind: string | null;
  config_json: string | null;
  is_builtin: number | null;
  is_public: number | null;
  user_id: string | null;
  category: string | null;
  shared: number | null;
}

interface StoredTeamRow {
  agent_id: string;
  role_label: string | null;
  priority?: number | null;
  source?: string | null;
}

const FALLBACK_MODE = 'office';

function parseMode(raw: string | null | undefined): string {
  try {
    const cfg = JSON.parse(raw || '{}');
    return typeof cfg?.mode === 'string' && cfg.mode ? cfg.mode : FALLBACK_MODE;
  } catch {
    return FALLBACK_MODE;
  }
}

function keywords(text: string): string[] {
  const normalized = String(text || '').toLowerCase();
  const parts = normalized.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter((item) => item.length >= 2);
  const cjkBigrams: string[] = [];
  for (const sequence of normalized.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    for (let i = 0; i + 1 < sequence.length; i++) cjkBigrams.push(sequence.slice(i, i + 2));
  }
  return [...new Set([...parts, ...cjkBigrams])];
}

function loadVisibleAgents(userId: string): VisibleAgentRow[] {
  try {
    return db.prepare(
      `SELECT a.id, a.name, a.description, a.avatar, a.type, a.agent_kind, a.config_json,
              a.is_builtin, a.is_public, a.user_id, a.category,
              CASE WHEN a.user_id = ? THEN 0 ELSE 1 END AS shared
         FROM agent a
        WHERE (a.user_id = ? OR a.is_public = 1 OR ${aclExistsSql('agent', 'a.id')})`,
    ).all(userId, userId, userId, userId, userId) as VisibleAgentRow[];
  } catch {
    // 单测/极简运行环境可能尚未加载 RBAC 表；退化为 owner ∪ public，不阻断团队读取。
    try {
      return db.prepare(
        `SELECT a.id, a.name, a.description, a.avatar, a.type, a.agent_kind, a.config_json,
                a.is_builtin, a.is_public, a.user_id, a.category,
                CASE WHEN a.user_id = ? THEN 0 ELSE 1 END AS shared
           FROM agent a
          WHERE a.user_id = ? OR a.is_public = 1`,
      ).all(userId, userId) as VisibleAgentRow[];
    } catch {
      return [];
    }
  }
}

function visibleMap(userId: string): Map<string, VisibleAgentRow> {
  return new Map(loadVisibleAgents(userId).map((row) => [String(row.id), row]));
}

function loadUserTeamRows(userId: string, mode: string): StoredTeamRow[] {
  try {
    return db.prepare(
      `SELECT agent_id, role_label, priority
         FROM mode_team_member
        WHERE user_id = ? AND mode = ?
        ORDER BY priority DESC, created_at ASC`,
    ).all(userId, mode) as StoredTeamRow[];
  } catch {
    return [];
  }
}

function loadSpaceTeamRows(userId: string, spaceId: string): StoredTeamRow[] {
  if (!spaceId) return [];
  try {
    return db.prepare(
      `SELECT agent_id, role_label
         FROM space_team_member
        WHERE user_id = ? AND space_id = ?
        ORDER BY created_at ASC`,
    ).all(userId, spaceId) as StoredTeamRow[];
  } catch {
    return [];
  }
}

function loadConversationTeamRows(userId: string, conversationId: string): StoredTeamRow[] {
  if (!conversationId) return [];
  try {
    return db.prepare(
      `SELECT agent_id, role_label, source
         FROM conversation_team_member
        WHERE user_id = ? AND conversation_id = ?
        ORDER BY created_at ASC`,
    ).all(userId, conversationId) as StoredTeamRow[];
  } catch {
    return [];
  }
}

function conversationContext(userId: string, conversationId: string): {
  id: string;
  mode: string;
  agentId: string;
  spaceId: string;
} | null {
  if (!conversationId) return null;
  try {
    const row = db.prepare(
      'SELECT id, mode, agent_id, space_id FROM conversation WHERE id = ? AND user_id = ?',
    ).get(conversationId, userId) as {
      id: string;
      mode?: string | null;
      agent_id?: string | null;
      space_id?: string | null;
    } | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      mode: String(row.mode || FALLBACK_MODE),
      agentId: String(row.agent_id || ''),
      spaceId: String(row.space_id || ''),
    };
  } catch {
    return null;
  }
}

function fallbackSharedRoles(): readonly ModeTeamRoleDefinition[] {
  const make = (
    agentId: string,
    roleLabel: string,
    summary: string,
    priority: number,
  ): ModeTeamRoleDefinition => ({
    agentId,
    roleLabel,
    summary,
    priority,
    bestFor: [summary],
    avoidWhen: [],
    inputContract: '任务目标、当前上下文与验收条件',
    outputContract: '可验收的结论、真实证据与下一步',
    permissionNote: '遵守当前会话权限、工具子集和确认规则',
  });
  return [
    make('a_builtin_page_agent', '网页调研与操作', '检索、核实资料并在授权范围内操作页面。', 70),
    make('a_builtin_data_agent', '数据分析', '从项目数据、表格和业务口径中提取可核验结论。', 65),
    make('a_builtin_code_explorer', '代码与项目勘察', '定位文件、符号和调用关系，给实现与审查提供准确上下文。', 60),
    make('a_builtin_code_reviewer_agent', '独立审查', '只读复核改动、测试与证据，输出阻断项和缺口。', 55),
  ];
}

function defaultRoleContract(roleLabel: string, summary: string) {
  return {
    bestFor: [summary || roleLabel],
    avoidWhen: [] as string[],
    inputContract: '任务目标、当前上下文与验收条件',
    outputContract: '可验收的结论、真实证据与下一步',
    permissionNote: '遵守当前会话权限、工具子集和确认规则',
  };
}

function isRoutableAgent(row: VisibleAgentRow | undefined): row is VisibleAgentRow {
  return !!row && String(row.type || 'harness') !== 'workflow';
}

function toTeamMember(
  row: VisibleAgentRow,
  mode: string,
  roleLabel: string,
  summary: string,
  source: ModeTeamMemberSource,
  inConversationTeam: boolean,
  contract: Pick<
    ModeTeamMemberView,
    'bestFor' | 'avoidWhen' | 'inputContract' | 'outputContract' | 'permissionNote'
  >,
): ModeTeamMemberView {
  return {
    agentId: String(row.id),
    name: String(row.name || row.id),
    description: String(row.description || ''),
    avatar: row.avatar || null,
    roleLabel,
    summary: summary || String(row.description || ''),
    source,
    agentKind: String(row.agent_kind || 'main'),
    type: String(row.type || 'harness'),
    isBuiltin: !!row.is_builtin,
    shared: !!row.shared,
    mode,
    inTeam: true,
    inConversationTeam,
    ...contract,
  };
}

export function getModeTeamView(
  userId: string,
  modeInput: string,
  conversationId = '',
  runtimePrimaryId = '',
): ModeTeamView {
  const agents = visibleMap(userId);
  const conv = conversationContext(userId, conversationId);
  const mode = String(modeInput || conv?.mode || FALLBACK_MODE);
  const definition = modeTeamDefinition(mode);
  const primaryAgentId = conv?.agentId
    || runtimePrimaryId
    || definition?.primaryAgentId
    || BUILTIN_MODE_TEAMS[FALLBACK_MODE].primaryAgentId;
  const builtinRoles = definition?.members?.length ? definition.members : fallbackSharedRoles();
  const userRows = loadUserTeamRows(userId, mode);
  const projectRows = loadSpaceTeamRows(userId, conv?.spaceId || '');
  const conversationRows = loadConversationTeamRows(userId, conversationId);
  const conversationIds = new Set(conversationRows.map((row) => row.agent_id));
  const members: ModeTeamMemberView[] = [];
  const seen = new Set<string>([primaryAgentId]);

  for (const roleDef of builtinRoles) {
    if (seen.has(roleDef.agentId)) continue;
    const row = agents.get(roleDef.agentId);
    if (!isRoutableAgent(row)) continue;
    seen.add(roleDef.agentId);
    members.push(toTeamMember(
      row,
      mode,
      roleDef.roleLabel,
      roleDef.summary,
      'builtin',
      conversationIds.has(roleDef.agentId),
      roleDef,
    ));
  }

  for (const stored of userRows) {
    const agentId = String(stored.agent_id || '');
    if (!agentId || seen.has(agentId)) continue;
    const row = agents.get(agentId);
    if (!isRoutableAgent(row)) continue;
    seen.add(agentId);
    members.push(toTeamMember(
      row,
      mode,
      String(stored.role_label || row.category || '模式专家'),
      String(row.description || ''),
      'user-default',
      conversationIds.has(agentId),
      defaultRoleContract(String(stored.role_label || row.category || '模式专家'), String(row.description || '')),
    ));
  }

  for (const stored of projectRows) {
    const agentId = String(stored.agent_id || '');
    if (!agentId || seen.has(agentId)) continue;
    const row = agents.get(agentId);
    if (!isRoutableAgent(row)) continue;
    seen.add(agentId);
    members.push(toTeamMember(
      row,
      mode,
      String(stored.role_label || row.category || '项目专家'),
      String(row.description || ''),
      'project',
      conversationIds.has(agentId),
      defaultRoleContract(String(stored.role_label || row.category || '项目专家'), String(row.description || '')),
    ));
  }

  for (const stored of conversationRows) {
    const agentId = String(stored.agent_id || '');
    if (!agentId || seen.has(agentId)) continue;
    const row = agents.get(agentId);
    if (!isRoutableAgent(row)) continue;
    seen.add(agentId);
    members.push(toTeamMember(
      row,
      mode,
      String(stored.role_label || row.category || '会话专家'),
      String(row.description || ''),
      'conversation',
      true,
      defaultRoleContract(String(stored.role_label || row.category || '会话专家'), String(row.description || '')),
    ));
  }

  return {
    mode,
    label: definition?.label || mode,
    description: definition?.description || '由主智能体按当前模式调用共享专家与系统能力。',
    primaryAgentId,
    members,
    count: members.length,
  };
}

export function searchModeAgents(opts: {
  userId: string;
  query?: string;
  mode?: string;
  conversationId?: string;
  limit?: number;
}): AgentSearchCandidateView[] {
  const team = getModeTeamView(
    opts.userId,
    String(opts.mode || ''),
    opts.conversationId || '',
  );
  const mode = team.mode;
  const query = String(opts.query || '').trim();
  const tokens = keywords(query);
  const teamById = new Map(team.members.map((member) => [member.agentId, member]));
  const rows = loadVisibleAgents(opts.userId).filter(isRoutableAgent);
  const limit = Math.max(1, Math.min(12, Number(opts.limit) || 8));

  const scored: AgentSearchCandidateView[] = [];
  for (const row of rows) {
    if (row.id === team.primaryAgentId) continue;
    const teamMember = teamById.get(row.id);
    const agentMode = parseMode(row.config_json);
    const roleLabel = teamMember?.roleLabel || String(row.category || '系统专家');
    const summary = teamMember?.summary || String(row.description || '');
    const contract = teamMember
      ? {
          bestFor: teamMember.bestFor,
          avoidWhen: teamMember.avoidWhen,
          inputContract: teamMember.inputContract,
          outputContract: teamMember.outputContract,
          permissionNote: teamMember.permissionNote,
        }
      : defaultRoleContract(roleLabel, summary);
    const haystackName = String(row.name || row.id).toLowerCase();
    const haystackDesc = `${row.description || ''} ${roleLabel} ${summary}`.toLowerCase();
    let nameHits = 0;
    let detailHits = 0;
    let score = 0;
    for (const token of tokens) {
      if (haystackName.includes(token)) {
        nameHits++;
        score += 24;
      }
      if (haystackDesc.includes(token)) {
        detailHits++;
        score += 8;
      }
    }
    const queryMatched = tokens.length === 0 || nameHits + detailHits > 0;
    if (tokens.length > 0 && !queryMatched) continue;
    if (teamMember) score += 24;
    if (agentMode === mode) score += 12;
    if (row.is_builtin) score += 2;
    const reason = [
      nameHits ? `名称命中 ${nameHits}` : '',
      detailHits ? `职责命中 ${detailHits}` : '',
      teamMember ? `已在「${team.label}」团队` : '',
      agentMode === mode ? '当前模式可用' : '',
    ].filter(Boolean).join('；') || '可按当前任务进一步判断';
    scored.push({
      id: String(row.id),
      name: String(row.name || row.id),
      description: String(row.description || ''),
      avatar: row.avatar || null,
      roleLabel,
      summary,
      agentKind: String(row.agent_kind || 'main'),
      type: String(row.type || 'harness'),
      mode: agentMode,
      isBuiltin: !!row.is_builtin,
      shared: !!row.shared,
      source: row.is_builtin ? 'builtin' : (row.shared ? 'shared' : 'personal'),
      inTeam: !!teamMember,
      inConversationTeam: !!teamMember?.inConversationTeam,
      teamSource: teamMember?.source,
      score,
      reason,
      queryMatched,
      ...contract,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score || Number(b.isBuiltin) - Number(a.isBuiltin) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function decideModeTeamRoute(opts: {
  userId: string;
  query: string;
  mode: string;
  conversationId?: string;
  limit?: number;
}): {
  mode: string;
  query: string;
  candidates: Array<AgentSearchCandidateView & { reason: string }>;
  selected: (AgentSearchCandidateView & { reason: string }) | null;
  action: 'delegate' | 'no_match';
} {
  const candidates = searchModeAgents({
    userId: opts.userId,
    query: opts.query,
    mode: opts.mode,
    conversationId: opts.conversationId,
    limit: opts.limit ?? 5,
  }).filter((candidate) => candidate.inTeam && candidate.queryMatched);
  const selected = candidates[0] || null;
  return {
    mode: opts.mode || FALLBACK_MODE,
    query: opts.query,
    candidates,
    selected,
    action: selected ? 'delegate' : 'no_match',
  };
}

function assertVisibleRoutableAgent(userId: string, agentId: string): VisibleAgentRow {
  const row = visibleMap(userId).get(agentId);
  if (!isRoutableAgent(row)) {
    throw new Error('智能体不存在、无权访问或不是可调度的对话型智能体');
  }
  return row;
}

export function addModeTeamMember(
  userId: string,
  mode: string,
  agentId: string,
  roleLabel = '',
): ModeTeamView {
  const row = assertVisibleRoutableAgent(userId, agentId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO mode_team_member (user_id, mode, agent_id, role_label, priority, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, mode, agent_id) DO UPDATE SET
       role_label = excluded.role_label,
       updated_at = excluded.updated_at`,
  ).run(userId, mode, agentId, roleLabel || row.category || '模式专家', 50, now, now);
  return getModeTeamView(userId, mode);
}

export function removeModeTeamMember(userId: string, mode: string, agentId: string): boolean {
  const result = db.prepare(
    'DELETE FROM mode_team_member WHERE user_id = ? AND mode = ? AND agent_id = ?',
  ).run(userId, mode, agentId);
  return Number((result as { changes?: number }).changes || 0) > 0;
}

export function addConversationTeamMember(
  userId: string,
  conversationId: string,
  agentId: string,
  roleLabel = '',
): ModeTeamView {
  const conv = conversationContext(userId, conversationId);
  if (!conv) throw new Error('会话不存在或不属于当前用户');
  const row = assertVisibleRoutableAgent(userId, agentId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO conversation_team_member
       (conversation_id, agent_id, user_id, source, role_label, created_at)
     VALUES (?, ?, ?, 'user', ?, ?)
     ON CONFLICT(conversation_id, agent_id) DO UPDATE SET
       role_label = excluded.role_label`,
  ).run(conversationId, agentId, userId, roleLabel || row.category || '会话专家', now);
  return getModeTeamView(userId, conv.mode, conversationId);
}

export function removeConversationTeamMember(
  userId: string,
  conversationId: string,
  agentId: string,
): boolean {
  const result = db.prepare(
    'DELETE FROM conversation_team_member WHERE user_id = ? AND conversation_id = ? AND agent_id = ?',
  ).run(userId, conversationId, agentId);
  return Number((result as { changes?: number }).changes || 0) > 0;
}

export function addSpaceTeamMember(
  userId: string,
  spaceId: string,
  agentId: string,
  roleLabel = '',
): boolean {
  const space = db.prepare('SELECT id FROM space WHERE id = ? AND user_id = ?').get(spaceId, userId);
  if (!space) throw new Error('项目空间不存在或不属于当前用户');
  const row = assertVisibleRoutableAgent(userId, agentId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO space_team_member
       (space_id, agent_id, user_id, role_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(space_id, agent_id) DO UPDATE SET
       role_label = excluded.role_label,
       updated_at = excluded.updated_at`,
  ).run(spaceId, agentId, userId, roleLabel || row.category || '项目专家', now, now);
  return true;
}

export function removeSpaceTeamMember(userId: string, spaceId: string, agentId: string): boolean {
  const result = db.prepare(
    'DELETE FROM space_team_member WHERE user_id = ? AND space_id = ? AND agent_id = ?',
  ).run(userId, spaceId, agentId);
  return Number((result as { changes?: number }).changes || 0) > 0;
}

export function listModeTeamAgentIds(
  userId: string,
  mode: string,
  conversationId = '',
): string[] {
  return getModeTeamView(userId, mode, conversationId).members.map((member) => member.agentId);
}

export function listAllModeTeamDefinitions() {
  return Object.values(BUILTIN_MODE_TEAMS);
}
