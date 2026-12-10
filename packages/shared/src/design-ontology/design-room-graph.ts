// 智造设计 · 房间关系图（AI 生成链路的中介产物）。
//
// 链路（交接文档第五节 4）：
//   需求 + 基地 + 环境 + 江西规则 + 户型库 → AI 输出房间关系图 → 规则校验 → 平面求解器 → 用户审阅
// AI 只输出"房间有哪些、彼此什么关系"，**不输出任何墙顶点坐标**；几何由求解器与轮廓拉伸负责。

import type {
  JiangxiOrientation,
  JiangxiRoomKind,
  JiangxiRuralPlanInput,
  JiangxiRuralRoomInput,
  JiangxiHomesteadLandType,
} from './jiangxi-rules';

export const DESIGN_ROOM_KINDS: readonly JiangxiRoomKind[] = [
  'living',
  'bedroom',
  'elderBedroom',
  'dining',
  'kitchen',
  'bathroom',
  'storage',
  'farmTool',
  'corridor',
  'stair',
  'terrace',
];

export const DESIGN_ORIENTATIONS: readonly JiangxiOrientation[] = [
  'south',
  'north',
  'east',
  'west',
  'southeast',
  'southwest',
  'northeast',
  'northwest',
];

/** 相邻=可共用墙；连通=有门洞/开敞相连；分离=应隔开（脏净分区、动静分区） */
export type DesignRoomRelation = 'adjacent' | 'connected' | 'separated';

export type DesignRoomDaylight = 'single' | 'double' | 'none';

export interface DesignRoomGraphNode {
  id: string;
  kind: JiangxiRoomKind;
  name?: string;
  /** 楼层序号，从 1 开始 */
  floor: number;
  targetAreaM2?: number;
  orientation?: JiangxiOrientation;
  daylight?: DesignRoomDaylight;
  /** 挑空（如挑高客厅）：为 true 时该房间占据的平面区域，其上部楼层需保持为空（不叠楼板/房间） */
  void?: boolean;
}

export interface DesignRoomGraphEdge {
  from: string;
  to: string;
  relation: DesignRoomRelation;
  note?: string;
}

export interface DesignRoomGraph {
  floors: number;
  nodes: DesignRoomGraphNode[];
  edges: DesignRoomGraphEdge[];
  notes?: string[];
}

export type DesignRoomGraphIssueSeverity = 'error' | 'warning';

export interface DesignRoomGraphIssue {
  id: string;
  severity: DesignRoomGraphIssueSeverity;
  message: string;
  nodeIds?: string[];
}

export interface DesignRoomGraphValidation {
  graph: DesignRoomGraph | null;
  issues: DesignRoomGraphIssue[];
}

export const MAX_DESIGN_FLOORS = 6;

const KIND_SET = new Set<string>(DESIGN_ROOM_KINDS);
const ORIENTATION_SET = new Set<string>(DESIGN_ORIENTATIONS);
const RELATION_SET = new Set<string>(['adjacent', 'connected', 'separated']);
const DAYLIGHT_SET = new Set<string>(['single', 'double', 'none']);

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function issue(
  id: string,
  severity: DesignRoomGraphIssueSeverity,
  message: string,
  nodeIds?: string[],
): DesignRoomGraphIssue {
  return nodeIds?.length ? { id, severity, message, nodeIds } : { id, severity, message };
}

/**
 * 校验并归一化 AI（或户型库）给出的房间关系图。
 * 只要存在 error，graph 仍会返回（便于前端展示问题），但调用方必须以 issues 判定是否放行。
 */
export function validateDesignRoomGraph(value: unknown): DesignRoomGraphValidation {
  const issues: DesignRoomGraphIssue[] = [];
  if (!value || typeof value !== 'object') {
    return { graph: null, issues: [issue('RG-FORMAT-01', 'error', '房间关系图不是对象')] };
  }
  const raw = value as Record<string, unknown>;

  const floors = Number(raw.floors);
  if (!Number.isInteger(floors) || floors < 1 || floors > MAX_DESIGN_FLOORS) {
    issues.push(issue('RG-FLOORS-01', 'error', `楼层数必须是 1 到 ${MAX_DESIGN_FLOORS} 的整数`));
  }

  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : null;
  if (!rawNodes) issues.push(issue('RG-NODES-01', 'error', 'nodes 必须是数组'));

  const nodes: DesignRoomGraphNode[] = [];
  const nodeIds = new Set<string>();
  if (rawNodes) {
    for (const item of rawNodes) {
      if (!item || typeof item !== 'object') {
        issues.push(issue('RG-NODE-01', 'error', '节点必须是对象'));
        continue;
      }
      const node = item as Record<string, unknown>;
      const id = text(node.id);
      if (!id) {
        issues.push(issue('RG-NODE-02', 'error', '节点缺少 id'));
        continue;
      }
      if (nodeIds.has(id)) {
        issues.push(issue('RG-NODE-03', 'error', `节点 id 重复：${id}`, [id]));
        continue;
      }
      const kind = text(node.kind);
      if (!KIND_SET.has(kind)) {
        issues.push(issue('RG-NODE-04', 'error', `节点 ${id} 的 kind 非法：${kind || '(空)'}`, [id]));
        continue;
      }
      const floor = Number(node.floor);
      if (!Number.isInteger(floor) || floor < 1 || (Number.isInteger(floors) && floor > floors)) {
        issues.push(issue('RG-NODE-05', 'error', `节点 ${id} 的 floor 超出 1~${floors} 范围`, [id]));
        continue;
      }
      const normalized: DesignRoomGraphNode = { id, kind: kind as JiangxiRoomKind, floor };
      const name = text(node.name);
      if (name) normalized.name = name;
      const area = Number(node.targetAreaM2);
      if (Number.isFinite(area) && area > 0) normalized.targetAreaM2 = area;
      else if (node.targetAreaM2 != null) {
        issues.push(issue('RG-NODE-06', 'warning', `节点 ${id} 的 targetAreaM2 无效，已忽略`, [id]));
      }
      const orientation = text(node.orientation);
      if (ORIENTATION_SET.has(orientation)) normalized.orientation = orientation as JiangxiOrientation;
      const daylight = text(node.daylight);
      if (DAYLIGHT_SET.has(daylight)) normalized.daylight = daylight as DesignRoomDaylight;
      if (node.void === true) normalized.void = true;

      nodeIds.add(id);
      nodes.push(normalized);
    }
  }

  if (rawNodes && nodes.length === 0) {
    issues.push(issue('RG-NODES-02', 'error', '房间关系图没有任何有效节点'));
  }

  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];
  const edges: DesignRoomGraphEdge[] = [];
  const edgeKeys = new Set<string>();
  for (const item of rawEdges) {
    if (!item || typeof item !== 'object') {
      issues.push(issue('RG-EDGE-01', 'error', '关系必须是对象'));
      continue;
    }
    const edge = item as Record<string, unknown>;
    const from = text(edge.from);
    const to = text(edge.to);
    const relation = text(edge.relation);
    if (!nodeIds.has(from) || !nodeIds.has(to)) {
      issues.push(issue('RG-EDGE-02', 'error', `关系引用了不存在的节点：${from} → ${to}`));
      continue;
    }
    if (from === to) {
      issues.push(issue('RG-EDGE-03', 'error', `关系不能自环：${from}`, [from]));
      continue;
    }
    if (!RELATION_SET.has(relation)) {
      issues.push(issue('RG-EDGE-04', 'error', `关系 ${from} → ${to} 的 relation 非法：${relation || '(空)'}`));
      continue;
    }
    const key = [from, to].sort().join('::') + '::' + relation;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    const normalized: DesignRoomGraphEdge = {
      from,
      to,
      relation: relation as DesignRoomRelation,
    };
    const note = text(edge.note);
    if (note) normalized.note = note;
    edges.push(normalized);
  }

  // 软提示：缺功能房间不阻断，但要让用户看见
  const kinds = new Set(nodes.map((n) => n.kind));
  if (nodes.length) {
    if (!kinds.has('living')) issues.push(issue('RG-HINT-01', 'warning', '没有客厅，公共活动区可能缺失'));
    if (!kinds.has('bedroom') && !kinds.has('elderBedroom')) {
      issues.push(issue('RG-HINT-02', 'warning', '没有卧室，居住功能不完整'));
    }
    if (!kinds.has('bathroom')) issues.push(issue('RG-HINT-03', 'warning', '没有卫生间'));
    if (!kinds.has('kitchen')) issues.push(issue('RG-HINT-04', 'warning', '没有厨房'));
    if (floors >= 2 && !kinds.has('stair')) {
      issues.push(issue('RG-HINT-05', 'warning', '多层方案缺少楼梯，竖向交通不连续'));
    }
    const stairFloors = new Set(nodes.filter((n) => n.kind === 'stair').map((n) => n.floor));
    if (stairFloors.size >= 2) {
      issues.push(issue('RG-HINT-06', 'warning', '多层楼梯将由求解器上下对齐为同一楼梯井，竖向交通落位请复核', [
        ...nodes.filter((n) => n.kind === 'stair').map((n) => n.id),
      ]));
    }
    if (nodes.some((n) => n.void)) {
      issues.push(issue('RG-HINT-07', 'warning', '存在挑空房间，其上部楼层将保持为空（不叠楼板/房间），请复核结构', [
        ...nodes.filter((n) => n.void).map((n) => n.id),
      ]));
    }
  }

  if (issues.some((item) => item.severity === 'error')) {
    return { graph: { floors: Number.isInteger(floors) ? floors : 1, nodes, edges }, issues };
  }

  const notes = Array.isArray(raw.notes)
    ? raw.notes.map((item) => text(item)).filter(Boolean)
    : [];
  const graph: DesignRoomGraph = {
    floors,
    nodes,
    edges,
    ...(notes.length ? { notes } : {}),
  };
  return { graph, issues };
}

export interface DesignRoomGraphSiteInput {
  landType: JiangxiHomesteadLandType;
  plotAreaM2: number;
  buildingAreaM2?: number;
}

/**
 * 把房间关系图投影成江西规则输入，供 `validateJiangxiRuralPlan` 复用。
 * 面积缺失的节点按 0 传入，由规则层给出提示，不在这里编造面积。
 */
export function roomGraphToJiangxiPlanInput(
  graph: DesignRoomGraph,
  site: DesignRoomGraphSiteInput,
): JiangxiRuralPlanInput {
  const rooms: JiangxiRuralRoomInput[] = graph.nodes.map((node) => ({
    id: node.id,
    kind: node.kind,
    floor: node.floor,
    areaM2: node.targetAreaM2 ?? 0,
    ...(node.orientation ? { orientation: node.orientation } : {}),
    ...(node.daylight && node.daylight !== 'none'
      ? { isSingleSideLight: node.daylight === 'single' }
      : {}),
  }));
  return {
    site: {
      landType: site.landType,
      plotAreaM2: site.plotAreaM2,
      ...(site.buildingAreaM2 != null ? { buildingAreaM2: site.buildingAreaM2 } : {}),
    },
    rooms,
  };
}

/** 生成给大模型的输出契约说明（服务端拼提示词时复用，避免提示词与校验器漂移） */
export function designRoomGraphJsonContract(): string {
  return JSON.stringify(
    {
      floors: '整数，1~6',
      nodes: [
        {
          id: '唯一字符串',
          kind: DESIGN_ROOM_KINDS.join('|'),
          name: '可选，中文房间名',
          floor: '整数，从 1 开始',
          targetAreaM2: '可选，正数',
          orientation: `可选，${DESIGN_ORIENTATIONS.join('|')}`,
          daylight: '可选，single|double|none',
          void: '可选，true 表示挑空（该房间上部楼层需保持为空）',
        },
      ],
      edges: [
        {
          from: '节点 id',
          to: '节点 id',
          relation: 'adjacent|connected|separated',
          note: '可选',
        },
      ],
      notes: ['可选，整体说明'],
    },
    null,
    2,
  );
}
