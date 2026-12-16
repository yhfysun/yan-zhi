import { db } from '../db.js';
import { ensureWorkcellSchema, listWorkcells } from './workcell-manager.js';

export type ExecutionGraphNodeType =
  | 'goal'
  | 'plan'
  | 'agent'
  | 'tool'
  | 'file'
  | 'artifact'
  | 'workcell'
  | 'verification'
  | 'route';

export interface ExecutionGraphNode {
  id: string;
  type: ExecutionGraphNodeType;
  label: string;
  status: string;
  detail?: string;
  startedAt?: number | null;
  finishedAt?: number | null;
  evidence?: unknown[];
  metadata?: Record<string, unknown>;
}

export interface ExecutionGraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind?: string;
}

export interface ExecutionGraph {
  conversationId: string;
  latestTask: Record<string, unknown> | null;
  nodes: ExecutionGraphNode[];
  edges: ExecutionGraphEdge[];
  generatedAt: number;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function addEdge(edges: ExecutionGraphEdge[], source: string, target: string, kind: string, label?: string) {
  const id = `${kind}:${source}->${target}`;
  if (edges.some((edge) => edge.id === id)) return;
  edges.push({ id, source, target, kind, ...(label ? { label } : {}) });
}

export function buildExecutionGraph(userId: string, conversationId: string): ExecutionGraph {
  const conv = db.prepare(
    'SELECT id, title, mode, space_id, task_plan_json FROM conversation WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).get(conversationId, userId) as any;
  if (!conv) throw new Error('会话不存在或不属于当前用户');

  const nodes: ExecutionGraphNode[] = [];
  const edges: ExecutionGraphEdge[] = [];
  const latestTask = db.prepare(
    `SELECT id, status, step, error, created_at, updated_at
       FROM llm_task WHERE conversation_id = ? AND user_id = ?
      ORDER BY created_at DESC LIMIT 1`,
  ).get(conversationId, userId) as Record<string, any> | undefined || null;

  const goalId = 'goal';
  nodes.push({
    id: goalId,
    type: 'goal',
    label: String(conv.title || '任务目标'),
    status: String(latestTask?.status || 'pending'),
    detail: `模式：${conv.mode || 'office'}${conv.space_id ? ` · 空间：${conv.space_id}` : ''}`,
    startedAt: latestTask?.created_at ? Number(latestTask.created_at) : null,
    finishedAt: latestTask?.updated_at ? Number(latestTask.updated_at) : null,
    metadata: { mode: conv.mode || 'office', spaceId: conv.space_id || null },
  });

  const toolToAgent = new Map<string, string>();
  const agentNodes = new Map<string, string>();
  try {
    const messageRows = db.prepare(
      `SELECT id, role, tool_calls_json, parent_tool_call_id, sub_agent_id, sub_agent_name, created_at
         FROM message
        WHERE conversation_id = ? AND (sub_agent_id IS NOT NULL OR tool_calls_json IS NOT NULL)
        ORDER BY created_at ASC LIMIT 260`,
    ).all(conversationId) as any[];
    for (const row of messageRows) {
      if (row.sub_agent_id) {
        const parentTool = String(row.parent_tool_call_id || 'root');
        const agentId = `agent:${parentTool}:${row.sub_agent_id}`;
        if (!agentNodes.has(agentId)) {
          agentNodes.set(agentId, agentId);
          nodes.push({
            id: agentId,
            type: 'agent',
            label: String(row.sub_agent_name || row.sub_agent_id),
            status: 'recorded',
            detail: `子智能体 ${row.sub_agent_id}`,
            startedAt: Number(row.created_at) || null,
            metadata: { agentId: String(row.sub_agent_id), parentToolCallId: String(row.parent_tool_call_id || '') },
          });
          addEdge(edges, goalId, agentId, 'delegates', '委派');
        }
        if (row.parent_tool_call_id) toolToAgent.set(String(row.parent_tool_call_id), agentId);
      }
      const calls = parseJson<Array<any>>(row.tool_calls_json, []);
      for (let index = 0; index < calls.length; index += 1) {
        const call = calls[index] || {};
        const callId = String(call.id || `${row.id}:tool:${index}`);
        const toolNodeId = `tool:${row.id}:${index}`;
        const name = String(call.function?.name || call.name || 'tool');
        nodes.push({
          id: toolNodeId,
          type: 'tool',
          label: name,
          status: 'recorded',
          detail: String(call.function?.arguments || call.arguments || '').slice(0, 500),
          startedAt: Number(row.created_at) || null,
          metadata: { callId, messageId: String(row.id), role: String(row.role) },
        });
        const parentAgent = agentNodes.get(`agent:${callId}:${String(row.sub_agent_id || '')}`)
          || (row.parent_tool_call_id ? toolToAgent.get(String(row.parent_tool_call_id)) : undefined);
        addEdge(edges, parentAgent || goalId, toolNodeId, 'calls', name);
      }
    }
  } catch { /* 旧库/极简环境无消息工具明细时继续生成其它节点 */ }

  try {
    const planItems = db.prepare(
      'SELECT * FROM task_plan_item WHERE conversation_id = ? ORDER BY plan_id ASC, seq ASC',
    ).all(conversationId) as any[];
    const planSeen = new Map<string, string>();
    for (const item of planItems) {
      const nodeId = `plan:${item.id}`;
      const itemKey = String(item.item_key || `step-${item.seq}`);
      planSeen.set(itemKey, nodeId);
      nodes.push({
        id: nodeId,
        type: 'plan',
        label: `${itemKey} ${item.title || ''}`.trim(),
        status: String(item.status || 'pending'),
        detail: `执行者：${item.agent_id || '未指定'} · 尝试 ${item.attempts || 0} 次${item.error_summary ? ` · ${item.error_summary}` : ''}`,
        startedAt: item.created_at ? Number(item.created_at) : null,
        finishedAt: item.updated_at ? Number(item.updated_at) : null,
        evidence: parseJson(item.evidence_json, []),
        metadata: {
          planId: String(item.plan_id || ''),
          itemKey,
          agentId: item.agent_id || null,
          dependencies: parseJson(item.depends_on_json, []),
          resultBrief: item.result_brief || null,
          verify: parseJson(item.verify_json, null),
        },
      });
      const deps = parseJson<string[]>(item.depends_on_json, []);
      if (deps.length) {
        for (const dep of deps) {
          const source = planSeen.get(dep);
          if (source) addEdge(edges, source, nodeId, 'depends_on', '依赖');
        }
      } else {
        addEdge(edges, goalId, nodeId, 'plans', '拆解');
      }
    }
  } catch { /* plan 表缺失时跳过 */ }

  try {
    const routes = db.prepare(
      'SELECT id, mode, action, selected_agent_ids_json, reason_summary, source, status, created_at FROM agent_route_decision WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 60',
    ).all(conversationId) as any[];
    for (const route of routes) {
      const nodeId = `route:${route.id}`;
      const selected = parseJson<string[]>(route.selected_agent_ids_json, []);
      nodes.push({
        id: nodeId,
        type: 'route',
        label: selected.length ? `路由 → ${selected.join(' / ')}` : `路由：${route.action}`,
        status: String(route.status || 'selected'),
        detail: `${route.source || 'auto'} · ${route.reason_summary || route.action || ''}`,
        startedAt: Number(route.created_at) || null,
        metadata: { selected, source: route.source, mode: route.mode },
      });
      addEdge(edges, goalId, nodeId, 'routes', '选择执行者');
    }
  } catch { /* 路由表缺失时跳过 */ }

  try {
    const changes = db.prepare(
      'SELECT id, path, tool, status, step, created_at FROM file_change WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 160',
    ).all(conversationId) as any[];
    for (const change of changes) {
      const nodeId = `file:${change.id}`;
      nodes.push({
        id: nodeId,
        type: 'file',
        label: String(change.path || '文件变更'),
        status: String(change.status || 'pending'),
        detail: `${change.tool || 'file'}${change.step ? ` · 第 ${change.step} 步` : ''}`,
        startedAt: Number(change.created_at) || null,
        metadata: { path: change.path, tool: change.tool, step: change.step },
      });
      addEdge(edges, goalId, nodeId, 'changes', '修改');
    }
  } catch { /* 文件变更表缺失时跳过 */ }

  try {
    const files = db.prepare(
      'SELECT id, name, path, category, mime_type, size, created_at FROM conversation_file WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC LIMIT 160',
    ).all(conversationId, userId) as any[];
    for (const file of files) {
      const nodeId = `artifact:${file.id}`;
      nodes.push({
        id: nodeId,
        type: 'artifact',
        label: String(file.name || file.path || '产物'),
        status: 'available',
        detail: `${file.category || 'file'} · ${file.path || ''}`,
        startedAt: Number(file.created_at) || null,
        metadata: { path: file.path, category: file.category, mimeType: file.mime_type, size: file.size },
      });
      addEdge(edges, goalId, nodeId, 'produces', '产出');
    }
  } catch { /* ignore */ }

  try {
    ensureWorkcellSchema();
    const workcells = listWorkcells({ conversationId });
    for (const cell of workcells) {
      const nodeId = `workcell:${cell.id}`;
      nodes.push({
        id: nodeId,
        type: 'workcell',
        label: `Workcell · ${cell.branch || cell.id}`,
        status: cell.status,
        detail: `${cell.worktree_path}${cell.base_revision ? ` · base ${cell.base_revision.slice(0, 8)}` : ''}`,
        startedAt: Number(cell.created_at) || null,
        finishedAt: Number(cell.updated_at) || null,
        metadata: { branch: cell.branch, worktreePath: cell.worktree_path, repoRoot: cell.repo_root },
      });
      addEdge(edges, goalId, nodeId, 'works_in', '隔离执行');
    }
  } catch { /* workcell 未启用时跳过 */ }

  try {
    const taskIds = latestTask?.id ? [String(latestTask.id)] : [];
    if (taskIds.length) {
      const evidenceRows = db.prepare(
        'SELECT * FROM task_evidence WHERE task_id = ? ORDER BY created_at ASC LIMIT 120',
      ).all(taskIds[0]) as any[];
      for (const item of evidenceRows) {
        const nodeId = `evidence:${item.id}`;
        nodes.push({
          id: nodeId,
          type: 'verification',
          label: String(item.label || item.kind || '证据'),
          status: String(item.status || 'unknown'),
          detail: `${item.kind || 'evidence'}${item.ref ? ` · ${item.ref}` : ''}`,
          startedAt: Number(item.created_at) || null,
          metadata: { workcellId: item.workcell_id, digest: item.digest, payload: parseJson(item.payload_json, {}) },
        });
        const source = item.workcell_id && nodes.some((node) => node.id === `workcell:${item.workcell_id}`)
          ? `workcell:${item.workcell_id}`
          : goalId;
        addEdge(edges, source, nodeId, 'verifies', '验证');
      }
    }
  } catch { /* evidence 表未启用时跳过 */ }

  return {
    conversationId,
    latestTask: latestTask ? {
      id: latestTask.id,
      status: latestTask.status,
      step: latestTask.step,
      error: latestTask.error || null,
      createdAt: latestTask.created_at,
      updatedAt: latestTask.updated_at,
    } : null,
    nodes,
    edges,
    generatedAt: Date.now(),
  };
}
