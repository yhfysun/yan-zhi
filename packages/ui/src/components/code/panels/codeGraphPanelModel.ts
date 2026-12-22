export interface CodeGraphNode {
  id: string;
  label: string;
  kind: string;
  filePath: string;
  line: number;
  role: 'focus' | 'caller' | 'callee' | 'overview';
  weight?: number;
}

export interface CodeGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  label: string;
  weight?: number;
}

export interface CodeGraphPayload {
  mode: 'symbol' | 'overview' | 'empty';
  focusLabel: string;
  focusFilePath: string;
  nodes: CodeGraphNode[];
  edges: CodeGraphEdge[];
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
  message?: string;
}

export interface PendingChangeSummary {
  added: number;
  modified: number;
  removed: number;
  total: number;
}

export interface PositionedGraphNode {
  id: string;
  type: 'code';
  position: { x: number; y: number };
  data: CodeGraphNode;
  label: string;
}

export interface PositionedGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  data: CodeGraphEdge;
  type: 'smoothstep';
}

export function unwrapApiResponse(res: unknown): any {
  const value = res as any;
  return value?.data?.data ?? value?.data ?? value;
}

export function apiResponseError(res: unknown, fallback = ''): string {
  if (!res || typeof res !== 'object') return fallback;
  const value = res as { error?: unknown };
  if (typeof value.error === 'string' && value.error.trim()) return value.error.trim();
  const inner = unwrapApiResponse(res);
  if (inner && typeof inner === 'object' && (inner as any).ok === false) {
    return String((inner as any).error || fallback);
  }
  return '';
}

export function pendingChangeSummary(raw: unknown): PendingChangeSummary {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const total = Math.max(0, Math.floor(raw));
    return { added: total, modified: 0, removed: 0, total };
  }
  if (!raw || typeof raw !== 'object') return { added: 0, modified: 0, removed: 0, total: 0 };
  const source = raw as Record<string, unknown>;
  const count = (key: string): number => {
    const value = Number(source[key]);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  };
  const added = count('added');
  const modified = count('modified');
  const removed = count('removed');
  return { added, modified, removed, total: added + modified + removed };
}

export function pendingChangeText(raw: unknown): string {
  const value = pendingChangeSummary(raw);
  if (!value.total) return '';
  return `待同步：新增 ${value.added} · 修改 ${value.modified} · 删除 ${value.removed}`;
}

export function graphRoleLabel(role?: string): string {
  if (role === 'focus') return '当前符号';
  if (role === 'caller') return '调用方';
  if (role === 'callee') return '被调用';
  if (role === 'overview') return '文件';
  return '节点';
}

export function graphKindLabel(kind?: string): string {
  const labels: Record<string, string> = {
    component: '组件',
    function: '函数',
    method: '方法',
    class: '类',
    interface: '接口',
    route: '路由',
    file: '文件',
    constant: '常量',
    variable: '变量',
  };
  const key = String(kind || '');
  return labels[key] || key || '符号';
}

function flowEdge(nodeIds: Set<string>, edge: CodeGraphEdge): PositionedGraphEdge | null {
  if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return null;
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    data: edge,
    type: 'smoothstep',
  };
}

/** 紧凑布局：符号居上，调用方在左、被调用方在右；概览按层从左向右展开。 */
export function layoutCodeGraph(graph: CodeGraphPayload | null | undefined): {
  nodes: PositionedGraphNode[];
  edges: PositionedGraphEdge[];
} {
  if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length) return { nodes: [], edges: [] };
  const positions = new Map<string, { x: number; y: number }>();
  const nodeIds = new Set(graph.nodes.map((node) => node.id));

  if (graph.mode === 'symbol') {
    const focus = graph.nodes.find((node) => node.role === 'focus') || graph.nodes[0];
    const callers = graph.nodes.filter((node) => node.id !== focus.id && node.role === 'caller');
    const callees = graph.nodes.filter((node) => node.id !== focus.id && node.role === 'callee');
    positions.set(focus.id, { x: 88, y: 8 });
    callers.forEach((node, index) => {
      positions.set(node.id, { x: 4, y: 92 + index * 62 });
    });
    callees.forEach((node, index) => {
      positions.set(node.id, { x: 166, y: 92 + index * 62 });
    });
    let overflow = Math.max(callers.length, callees.length);
    for (const node of graph.nodes) {
      if (!positions.has(node.id)) {
        positions.set(node.id, { x: 86, y: 92 + overflow * 62 });
        overflow += 1;
      }
    }
  } else {
    const incoming = new Map<string, number>();
    const outgoing = new Map<string, string[]>();
    for (const id of nodeIds) {
      incoming.set(id, 0);
      outgoing.set(id, []);
    }
    for (const edge of graph.edges) {
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
      incoming.set(edge.target, (incoming.get(edge.target) || 0) + 1);
      outgoing.get(edge.source)!.push(edge.target);
    }
    const layer = new Map<string, number>();
    const roots = graph.nodes.filter((node) => (incoming.get(node.id) || 0) === 0);
    const queue: string[] = (roots.length ? roots : [graph.nodes[0]]).map((node) => node.id);
    for (const id of queue) layer.set(id, 0);
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      for (const target of outgoing.get(current) || []) {
        if (layer.has(target)) continue;
        layer.set(target, Math.min(3, (layer.get(current) || 0) + 1));
        queue.push(target);
      }
    }
    for (const node of graph.nodes) {
      if (!layer.has(node.id)) layer.set(node.id, 0);
    }
    const rows = new Map<number, number>();
    for (const node of graph.nodes) {
      const column = layer.get(node.id) || 0;
      const row = rows.get(column) || 0;
      positions.set(node.id, { x: 4 + column * 154, y: 8 + row * 60 });
      rows.set(column, row + 1);
    }
  }

  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: 'code',
      position: positions.get(node.id) || { x: 0, y: 0 },
      data: node,
      label: node.label,
    })),
    edges: graph.edges
      .map((edge) => flowEdge(nodeIds, edge))
      .filter((edge): edge is PositionedGraphEdge => !!edge),
  };
}
