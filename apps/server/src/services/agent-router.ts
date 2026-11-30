import { db } from '../db.js';

export interface RoutableAgent {
  id: string;
  name: string;
  description: string;
  type: string;
  agentKind: string;
  mode: string;
  isBuiltin?: boolean;
}

export interface RankedAgent extends RoutableAgent {
  score: number;
  reason: string;
}

const COMMON_CROSS_MODE = new Set([
  'a_default_assistant',
  'a_builtin_page_agent',
  'a_builtin_data_agent',
]);

function keywords(text: string): string[] {
  const normalized = String(text || '').toLowerCase();
  const parts = normalized.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter((item) => item.length >= 2);
  const cjkBigrams: string[] = [];
  for (const sequence of normalized.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    for (let i = 0; i + 1 < sequence.length; i++) cjkBigrams.push(sequence.slice(i, i + 2));
  }
  return [...new Set([...parts, ...cjkBigrams])];
}

/** 纯函数：按当前模式和任务文本排序智能体候选。 */
export function rankAgentCandidates(
  agents: RoutableAgent[],
  query: string,
  mode: string,
  limit = 5,
  excludeAgentId?: string,
): RankedAgent[] {
  const q = keywords(query);
  const activeMode = mode || 'office';
  return agents
    .filter((agent) => agent.id !== excludeAgentId)
    .filter((agent) => agent.type !== 'workflow' && agent.agentKind !== 'sub')
    .map((agent) => {
      const name = agent.name.toLowerCase();
      const desc = agent.description.toLowerCase();
      let score = 0;
      let nameHits = 0;
      let descHits = 0;
      for (const keyword of q) {
        if (name.includes(keyword)) {
          score += 15;
          nameHits++;
        }
        if (desc.includes(keyword)) {
          score += 6;
          descHits++;
        }
      }
      if (agent.mode === activeMode) score += activeMode === 'office' ? 4 : 80;
      else if (COMMON_CROSS_MODE.has(agent.id)) score += 16;
      else if (activeMode === 'office') score += 4;
      else score -= 35;
      if (agent.id === 'a_default_assistant' && activeMode === 'office') score += 4;
      const reason = [
        nameHits ? `名称命中 ${nameHits}` : '',
        descHits ? `描述命中 ${descHits}` : '',
        agent.mode === activeMode ? `模式匹配 ${activeMode}` : '',
        COMMON_CROSS_MODE.has(agent.id) ? '公共跨域能力' : '',
      ].filter(Boolean).join('；') || '通用候选';
      return { ...agent, score, reason };
    })
    .sort((a, b) => b.score - a.score || Number(!!b.isBuiltin) - Number(!!a.isBuiltin) || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, Math.min(8, limit)));
}

function parseMode(raw: string | null | undefined): string {
  try {
    const cfg = JSON.parse(raw || '{}');
    return typeof cfg?.mode === 'string' && cfg.mode ? cfg.mode : 'office';
  } catch {
    return 'office';
  }
}

export function loadRoutableAgents(userId: string): RoutableAgent[] {
  const rows = db.prepare(
    `SELECT id, name, description, type, agent_kind, config_json, is_builtin
       FROM agent WHERE (user_id = ? OR is_public = 1)`,
  ).all(userId) as Array<{
    id: string;
    name: string;
    description: string | null;
    type: string | null;
    agent_kind: string | null;
    config_json: string | null;
    is_builtin: number | null;
  }>;
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || row.id),
    description: String(row.description || ''),
    type: String(row.type || 'harness'),
    agentKind: String(row.agent_kind || 'main'),
    mode: parseMode(row.config_json),
    isBuiltin: !!row.is_builtin,
  }));
}

export interface RouteDecision {
  mode: string;
  query: string;
  candidates: RankedAgent[];
  selected: RankedAgent | null;
  action: 'delegate' | 'no_match';
}

export function decideAgentRoute(opts: {
  userId: string;
  query: string;
  mode: string;
  excludeAgentId?: string;
  limit?: number;
}): RouteDecision {
  const candidates = rankAgentCandidates(
    loadRoutableAgents(opts.userId),
    opts.query,
    opts.mode,
    opts.limit ?? 5,
    opts.excludeAgentId,
  );
  const selected = candidates[0] || null;
  return {
    mode: opts.mode || 'office',
    query: opts.query,
    candidates,
    selected,
    action: selected ? 'delegate' : 'no_match',
  };
}

export function recordAgentRouteDecision(opts: {
  userId: string;
  conversationId: string;
  taskId?: string;
  decision: RouteDecision;
  source?: string;
}): void {
  try {
    const now = Date.now();
    db.prepare(
      `INSERT INTO agent_route_decision
       (id, user_id, conversation_id, task_id, mode, action, candidate_agent_ids_json,
        selected_agent_ids_json, confidence, reason_summary, source, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ard_${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      opts.userId,
      opts.conversationId,
      opts.taskId || null,
      opts.decision.mode,
      opts.decision.action,
      JSON.stringify(opts.decision.candidates.map((item) => item.id)),
      JSON.stringify(opts.decision.selected ? [opts.decision.selected.id] : []),
      opts.decision.selected ? Math.max(0, Math.min(1, opts.decision.selected.score / 150)) : 0,
      opts.decision.selected?.reason || '没有匹配候选',
      opts.source || 'auto',
      'selected',
      now,
    );
  } catch {
    // 路由观测不能阻断主任务。
  }
}
