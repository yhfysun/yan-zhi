import { normalizeDramaCameraSpec, type DramaCameraSpec } from './camera';

export type DramaCanvasNodeType =
  | 'input'
  | 'skill'
  | 'script'
  | 'camera'
  | 'image-process'
  | 'video-generate'
  | 'review'
  | 'output';

export type DramaCanvasNodeStatus = 'idle' | 'ready' | 'running' | 'done' | 'error';

export interface DramaCanvasNode {
  id: string;
  type: DramaCanvasNodeType;
  label: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
  status: DramaCanvasNodeStatus;
  output?: Record<string, unknown>;
  error?: string;
}

export interface DramaCanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

export interface DramaCreativeCanvasState {
  nodes: DramaCanvasNode[];
  edges: DramaCanvasEdge[];
  updatedAt: number;
}

export const DRAMA_CANVAS_NODE_META: Record<DramaCanvasNodeType, { label: string; description: string }> = {
  input: { label: '素材输入', description: '图片、视频、音频或文本' },
  skill: { label: 'Skill', description: '约束当前生产方法' },
  script: { label: '剧本', description: '提示词与分镜文本' },
  camera: { label: '镜头', description: '景别、角度、运镜和机位' },
  'image-process': { label: '图片处理', description: '去背景、局部修复、图层分离' },
  'video-generate': { label: '视频生成', description: '调用已连接媒体引擎' },
  review: { label: '审片', description: '七项镜头证据' },
  output: { label: '输出', description: '收集节点结果' },
};

const NODE_TYPES = new Set<DramaCanvasNodeType>(Object.keys(DRAMA_CANVAS_NODE_META) as DramaCanvasNodeType[]);
const NODE_STATUSES = new Set<DramaCanvasNodeStatus>(['idle', 'ready', 'running', 'done', 'error']);

export function normalizeDramaCreativeCanvas(input: unknown): DramaCreativeCanvasState | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = input as Partial<DramaCreativeCanvasState>;
  const nodes = Array.isArray(raw.nodes)
    ? raw.nodes
      .filter((node) => node && node.id && NODE_TYPES.has(node.type as DramaCanvasNodeType))
      .map((node) => ({
        id: String(node.id),
        type: node.type as DramaCanvasNodeType,
        label: String(node.label || DRAMA_CANVAS_NODE_META[node.type as DramaCanvasNodeType].label),
        position: {
          x: Number.isFinite(Number(node.position?.x)) ? Number(node.position?.x) : 0,
          y: Number.isFinite(Number(node.position?.y)) ? Number(node.position?.y) : 0,
        },
        config: node.config && typeof node.config === 'object' && !Array.isArray(node.config)
          ? node.config as Record<string, unknown>
          : {},
        status: NODE_STATUSES.has(node.status as DramaCanvasNodeStatus)
          ? node.status as DramaCanvasNodeStatus
          : 'idle',
        ...(node.output && typeof node.output === 'object' && !Array.isArray(node.output)
          ? { output: node.output as Record<string, unknown> }
          : {}),
        ...(node.error ? { error: String(node.error) } : {}),
      }))
    : [];
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = Array.isArray(raw.edges)
    ? raw.edges
      .filter((edge) => (
        edge
        && edge.id
        && edge.source
        && edge.target
        && edge.source !== edge.target
        && nodeIds.has(edge.source)
        && nodeIds.has(edge.target)
      ))
      .map((edge) => ({
        id: String(edge.id),
        source: String(edge.source),
        target: String(edge.target),
        ...(edge.sourceHandle ? { sourceHandle: String(edge.sourceHandle) } : {}),
        ...(edge.targetHandle ? { targetHandle: String(edge.targetHandle) } : {}),
        ...(edge.label ? { label: String(edge.label) } : {}),
      }))
    : [];
  if (!nodes.length) return undefined;
  return {
    nodes,
    edges,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : Date.now(),
  };
}

export function createDefaultDramaCanvas(shotId?: string): DramaCreativeCanvasState {
  const now = Date.now();
  return {
    nodes: [
      { id: 'input-1', type: 'input', label: '输入素材', position: { x: 40, y: 80 }, config: {}, status: 'idle' },
      { id: 'skill-1', type: 'skill', label: '制作 Skill', position: { x: 40, y: 270 }, config: { skillIds: [] }, status: 'idle' },
      { id: 'script-1', type: 'script', label: '镜头脚本', position: { x: 300, y: 80 }, config: { prompt: '' }, status: 'idle' },
      { id: 'camera-1', type: 'camera', label: '镜头控制', position: { x: 300, y: 270 }, config: { camera: normalizeDramaCameraSpec({}) }, status: 'idle' },
      { id: 'image-1', type: 'image-process', label: '图片处理', position: { x: 570, y: 80 }, config: { operation: 'remove-background' }, status: 'idle' },
      { id: 'video-1', type: 'video-generate', label: '视频生成', position: { x: 840, y: 80 }, config: {}, status: 'idle' },
      { id: 'review-1', type: 'review', label: '镜头验收', position: { x: 1110, y: 80 }, config: { shotId: shotId || '' }, status: 'idle' },
      { id: 'output-1', type: 'output', label: '输出', position: { x: 1370, y: 80 }, config: {}, status: 'idle' },
    ],
    edges: [
      { id: 'e-input-script', source: 'input-1', target: 'script-1' },
      { id: 'e-skill-script', source: 'skill-1', target: 'script-1' },
      { id: 'e-script-image', source: 'script-1', target: 'image-1' },
      { id: 'e-camera-video', source: 'camera-1', target: 'video-1' },
      { id: 'e-image-video', source: 'image-1', target: 'video-1' },
      { id: 'e-video-review', source: 'video-1', target: 'review-1' },
      { id: 'e-review-output', source: 'review-1', target: 'output-1' },
    ],
    updatedAt: now,
  };
}

export function topologicalDramaCanvasOrder(state: Pick<DramaCreativeCanvasState, 'nodes' | 'edges'>): DramaCanvasNode[] {
  const indegree = new Map(state.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of state.edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue;
    indegree.set(edge.target, (indegree.get(edge.target) || 0) + 1);
    const list = outgoing.get(edge.source) || [];
    if (!list.includes(edge.target)) list.push(edge.target);
    outgoing.set(edge.source, list);
  }
  const queue = state.nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const byId = new Map(state.nodes.map((node) => [node.id, node]));
  const out: DramaCanvasNode[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    const node = byId.get(id);
    if (node) out.push(node);
    for (const next of outgoing.get(id) || []) {
      const degree = (indegree.get(next) || 0) - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  if (out.length !== state.nodes.length) throw new Error('创作画布存在循环连线，无法执行。');
  return out;
}

export type DramaCanvasCameraConfig = { camera?: DramaCameraSpec };
