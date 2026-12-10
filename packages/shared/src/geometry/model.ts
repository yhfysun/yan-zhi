// ygeo · 模型/零件/约束/观测的数据模型。
//
// 关键约定（对应方案硬约束 2）：任何对外产物都必须带 `geometryOnly: true`。
// 内核只保证**几何事实**（尺寸、体积、拓扑、间隙），不提供公差、工艺、
// 结构复核或可制造性判断 —— 文案与 prompt 里不得出现这些说法。

import { type Mesh, cloneMesh } from './mesh';
import type { Vec3 } from './vec';

export interface Material {
  name: string;
  /** RGB，0~1 */
  color: Vec3;
  metallic: number;
  roughness: number;
}

export interface HoleFeature {
  kind: 'hole';
  /** 孔轴方向（单位向量，指向入口面外法线） */
  axis: Vec3;
  /** 入口圆心 */
  center: Vec3;
  radius: number;
  depth: number;
  through: boolean;
  // ★ 故意不存面下标：后续特征会重建面，存下来的下标必然失效。
  //   需要定位孔壁/孔底时用 features.ts 的 locateHoleFaces 按几何判据重新找。
}

export interface BevelFeature {
  kind: 'bevel';
  width: number;
  segments: number;
  /** 被倒角的边数量 */
  edgeCount: number;
}

export interface ShellFeature {
  kind: 'shell';
  thickness: number;
  /** 是否开了口（开口抽壳 vs 封闭空腔） */
  open: boolean;
  // ★ 同上：不存开口面下标，避免重建后失效。
}

export type PartFeature = HoleFeature | BevelFeature | ShellFeature;

export interface Part {
  name: string;
  /** 世界坐标下的网格（变换已烘进顶点，测量/接触/蓝图都在同一坐标系里算） */
  mesh: Mesh;
  material: Material | null;
  features: PartFeature[];
}

export interface SourceSpan {
  line: number;
  column: number;
}

export type Constraint =
  | { kind: 'minWallThickness'; value: number; parts: string[]; source: SourceSpan }
  | { kind: 'minClearance'; value: number; parts: string[]; source: SourceSpan }
  | { kind: 'requireWatertight'; parts: string[]; source: SourceSpan }
  | { kind: 'maxBoundingBox'; value: Vec3; parts: string[]; source: SourceSpan };

export type ContactRelation = 'INTERSECTING' | 'CONTACT' | 'NEAR_GAP' | 'DISJOINT';

export interface ContactPair {
  a: string;
  b: string;
  relation: ContactRelation;
  distance: number;
}

export type Observation =
  | { kind: 'section'; part: string; z: number; loops: number; area: number }
  | { kind: 'clearance'; a: string; b: string; distance: number }
  | { kind: 'contact'; pairs: ContactPair[] };

export interface Model {
  /** 长度单位：mm / cm / m / in（默认 m） */
  units: string;
  parts: Part[];
  constraints: Constraint[];
  observations: Observation[];
  /** 脚本里显式声明的输出请求（模型侧只记录，产物由工具层落盘） */
  requestedOutputs: string[];
}

/** 产物与摘要上一律带这个标记，防止下游把几何事实说成工程结论 */
export const GEOMETRY_ONLY = true as const;

export function emptyModel(units = 'm'): Model {
  return { units, parts: [], constraints: [], observations: [], requestedOutputs: [] };
}

export function clonePart(p: Part): Part {
  return {
    name: p.name,
    mesh: cloneMesh(p.mesh),
    material: p.material ? { ...p.material, color: [...p.material.color] as Vec3 } : null,
    features: p.features.map((f) => ({ ...f })),
  };
}

export function cloneModel(m: Model): Model {
  return {
    units: m.units,
    parts: m.parts.map(clonePart),
    constraints: m.constraints.map((c) => ({ ...c })),
    observations: m.observations.map((o) => ({ ...o })),
    requestedOutputs: m.requestedOutputs.slice(),
  };
}

export function findPart(m: Model, name: string): Part | undefined {
  return m.parts.find((p) => p.name === name);
}

export function requirePart(m: Model, name: string, span?: SourceSpan): Part {
  const p = findPart(m, name);
  if (!p) {
    const where = span ? `（第 ${span.line} 行）` : '';
    throw new Error(`未定义的部件 "${name}"${where}；已定义：${m.parts.map((x) => x.name).join('、') || '(无)'}`);
  }
  return p;
}

/** 单位换算到米（GLB 按米存储；.3mf 等格式携带原始单位） */
export const UNIT_TO_METER: Record<string, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048,
};

export function unitToMeter(units: string): number {
  const k = UNIT_TO_METER[units];
  if (k === undefined) {
    throw new Error(`不支持的单位 "${units}"（可选：${Object.keys(UNIT_TO_METER).join(' / ')}）`);
  }
  return k;
}
