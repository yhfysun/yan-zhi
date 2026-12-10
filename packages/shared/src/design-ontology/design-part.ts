// 智造设计 · 零件/装配语义对象与模型驱动入口。
//
// 背景：机械域此前是**硬编码演示** —— MechanicalDrawing.vue 里 MB-120 立板是写死的
// SVG 坐标，designStudioModel 的 mechanical 提案是静态文案，没有任何真实几何。
// 这里把「演示数据」升级成「演示脚本」：零件由 YGeo-Pipe 脚本确定性生成，
// 图纸、DXF、检查结果都从同一份模型算出来。
//
// ★ 硬约束：这里的产物只表达**几何事实**。不得出现可制造/可施工/结构复核结论 ——
//   那需要公差、工艺与结构专业判断，不在内核范围。

// ★ 命名空间导入：shared 内部的模块之间不走 src/index.ts 的 `export * as ygeo`，
//   直接 `import * as ygeo` 才能同时拿到值与类型（ygeo.Model / ygeo.runPipe）。
import * as ygeo from '../geometry/index';

export interface DesignPartFacts {
  /** 稳定对象 ID（部件名；AI 变更必须引用它） */
  partId: string;
  /** 包围盒尺寸（x × y × z，单位同模型） */
  size: [number, number, number];
  volume: number;
  surfaceArea: number;
  watertight: boolean;
  minWallThickness: number;
  /** 构造期记录的特征数（孔 / 倒角 / 抽壳） */
  featureCount: number;
}

export interface DesignPartDefinition {
  id: string;
  name: string;
  /** 图号 */
  drawingNo: string;
  revision: string;
  material: string;
  units: string;
  /** YGeo-Pipe 脚本：模型的唯一真相源（确定性，可复现） */
  script: string;
  /** 该零件声明的约束（脚本里也会写，这里只做说明用） */
  notes?: string;
}

export interface DesignPartBuild {
  definition: DesignPartDefinition;
  model: ygeo.Model;
  violations: string[];
  facts: DesignPartFacts[];
}

/** MB-120 立板组件：240×240×12 基板 + Ø32 主轴承孔 + 4×Ø9 安装孔 + 三条加强筋 */
export const MB120_BRACKET: DesignPartDefinition = {
  id: 'part-mb120-bracket',
  name: 'MB-120 立板组件',
  drawingNo: 'MB120-02',
  revision: 'rev 08',
  material: '6061-T6',
  units: 'mm',
  script: [
    'units("mm")',
    '',
    '# 基板：240 × 240 × 12，主轴承孔 Ø32，四角 4 × Ø9 通孔，顶缘 2mm 倒角',
    'plate = box(240, 240, 12)',
    '  | mat("6061-T6", color=(0.72, 0.75, 0.74), metallic=0.85, roughness=0.35)',
    '  | hole(16, at=[(0, 0, 6)], segs=48)',
    '  | hole(4.5, at=[(-95, -95, 6), (95, -95, 6), (-95, 95, 6), (95, 95, 6)], segs=24)',
    '  | bevel(outer_rim, 2)',
    '',
    '# 加强筋：100 × 8 × 12，贴在基板背面',
    '# ★ 用 local：只定义形状、不产出部件 —— 否则基件会作为幽灵部件留在模型里',
    'local rib = box(100, 8, 12) | mat("6061-T6", color=(0.66, 0.69, 0.68), metallic=0.85, roughness=0.4)',
    'rib1 = rib | translate((0, -60, -12))',
    'rib2 = rib | translate((0, 0, -12))',
    'rib3 = rib | translate((0, 60, -12))',
    '',
    'constraint("requireWatertight")',
    'contact()',
  ].join('\n'),
  notes: '评审演示零件：尺寸与孔位来自图号 MB120-02 的演示数据，不含公差与工艺。',
};

/** 法兰盘：4 孔阵列 + 中心孔 + 外缘倒角 */
export const FLANGE_PLATE: DesignPartDefinition = {
  id: 'part-flange-plate',
  name: '法兰盘',
  drawingNo: 'FL-200-01',
  revision: 'rev 03',
  material: '45 钢',
  units: 'mm',
  script: [
    'units("mm")',
    'flange = box(200, 200, 20)',
    '  | mat("45钢", color=(0.55, 0.57, 0.6), metallic=0.9, roughness=0.3)',
    '  | hole(30, at=[(0, 0, 10)], segs=48)',
    '  | hole(9, at=[(-70, -70, 10), (70, -70, 10), (-70, 70, 10), (70, 70, 10)], segs=24)',
    '  | bevel(outer_rim, 3)',
    'constraint("requireWatertight")',
    'constraint("minWallThickness", 8, parts=["flange"])',
  ].join('\n'),
};

/** 开口壳体：抽壳 + 顶面开口 + 侧面散热孔 */
export const ENCLOSURE: DesignPartDefinition = {
  id: 'part-enclosure',
  name: '开口壳体',
  drawingNo: 'EN-120-01',
  revision: 'rev 01',
  material: 'ABS',
  units: 'mm',
  script: [
    'units("mm")',
    'box = box(120, 80, 60)',
    '  | mat("ABS", color=(0.82, 0.83, 0.84), metallic=0.0, roughness=0.55)',
    '  | shell(3, open=top)',
    'constraint("requireWatertight")',
    'constraint("minWallThickness", 2, parts=["box"])',
  ].join('\n'),
};

export const DESIGN_PART_LIBRARY: readonly DesignPartDefinition[] = [
  MB120_BRACKET,
  FLANGE_PLATE,
  ENCLOSURE,
];

export function findDesignPart(id: string): DesignPartDefinition | undefined {
  return DESIGN_PART_LIBRARY.find((p) => p.id === id);
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function designPartFacts(model: ygeo.Model): DesignPartFacts[] {
  return model.parts.map((part) => {
    const m = ygeo.measurePart(part.mesh);
    return {
      partId: part.name,
      size: [
        round(m.boundingBox.size[0]),
        round(m.boundingBox.size[1]),
        round(m.boundingBox.size[2]),
      ],
      volume: round(m.volume),
      surfaceArea: round(m.surfaceArea),
      watertight: m.manifold.watertight,
      minWallThickness: round(m.wallThickness.min),
      featureCount: part.features.length,
    };
  });
}

/**
 * 由零件定义构建模型。
 *
 * ★ 严格模式：脚本里声明的约束不满足就抛错，不返回半成品 ——
 *   评审工作台宁可显示「构建失败」也不能显示一个约束不成立的零件。
 */
export function buildDesignPart(definition: DesignPartDefinition): DesignPartBuild {
  const { model, violations } = ygeo.runPipe(definition.script, { strict: true });
  return {
    definition,
    model,
    violations: violations.map((v) => v.message),
    facts: designPartFacts(model),
  };
}

// ───────────────────────── AI 变更提案对比 ─────────────────────────

export type DesignPartChangeKind = 'added' | 'removed' | 'modified' | 'unchanged';

export interface DesignPartDelta {
  metric: string;
  before: number;
  after: number;
}

export interface DesignPartChange {
  /** 受影响稳定对象 ID */
  partId: string;
  kind: DesignPartChangeKind;
  before?: DesignPartFacts;
  after?: DesignPartFacts;
  deltas: DesignPartDelta[];
}

export interface DesignPartProposalDiff {
  changes: DesignPartChange[];
  /** 变更后的约束违反（空 = 检查全通过） */
  violations: string[];
  /** 变更后的接触图等观测 */
  observations: unknown[];
  /** 是否存在任何实质变更 */
  hasChanges: boolean;
}

const DELTA_METRICS: Array<{ key: keyof DesignPartFacts; label: string }> = [
  { key: 'volume', label: '体积' },
  { key: 'surfaceArea', label: '表面积' },
  { key: 'minWallThickness', label: '最小壁厚' },
  { key: 'featureCount', label: '特征数' },
];

/**
 * 对比变更前后的零件模型，产出**可审计**的变更提案。
 *
 * 对应 design-studio 的既有契约：任何 AI 变更必须先显示变更前、变更后、
 * 受影响稳定对象 ID、约束和检查结果；用户接受后才写入当前 revision。
 * 这里只负责把「变更前后 + 受影响 ID + 检查结果」算出来，不写任何 revision。
 */
export function diffDesignPartModels(
  before: ygeo.Model,
  after: ygeo.Model,
): DesignPartProposalDiff {
  const beforeFacts = new Map(designPartFacts(before).map((f) => [f.partId, f]));
  const afterFacts = new Map(designPartFacts(after).map((f) => [f.partId, f]));
  const ids = [...new Set([...beforeFacts.keys(), ...afterFacts.keys()])].sort();

  const changes: DesignPartChange[] = ids.map((partId) => {
    const b = beforeFacts.get(partId);
    const a = afterFacts.get(partId);
    if (!b && a) return { partId, kind: 'added', after: a, deltas: [] };
    if (b && !a) return { partId, kind: 'removed', before: b, deltas: [] };
    const deltas: DesignPartDelta[] = [];
    for (const { key, label } of DELTA_METRICS) {
      const bv = Number(b![key]);
      const av = Number(a![key]);
      if (Number.isFinite(bv) && Number.isFinite(av) && bv !== av) {
        deltas.push({ metric: label, before: bv, after: av });
      }
    }
    const sizeChanged = b!.size.some((v, i) => v !== a!.size[i]);
    const watertightChanged = b!.watertight !== a!.watertight;
    const kind: DesignPartChangeKind = deltas.length > 0 || sizeChanged || watertightChanged
      ? 'modified'
      : 'unchanged';
    return { partId, kind, before: b, after: a, deltas };
  });

  const violations = ygeo.checkConstraints(after).map((v) => v.message);
  return {
    changes,
    violations,
    observations: after.observations,
    hasChanges: changes.some((c) => c.kind !== 'unchanged'),
  };
}

/** 提案摘要（给评审 UI 与提示词用；不含网格数据） */
export function summarizeDesignPartDiff(diff: DesignPartProposalDiff): string[] {
  const lines: string[] = [];
  for (const c of diff.changes) {
    if (c.kind === 'unchanged') continue;
    lines.push(`对象 ${c.partId}：${c.kind}`);
    for (const d of c.deltas) {
      lines.push(`  ${d.metric}：${d.before} → ${d.after}`);
    }
    if (c.before && c.after) {
      lines.push(`  尺寸：${c.before.size.join(' × ')} → ${c.after.size.join(' × ')}`);
    }
  }
  if (diff.violations.length > 0) {
    lines.push(`约束违反 ${diff.violations.length} 条：`);
    for (const v of diff.violations) lines.push(`  ${v}`);
  } else {
    lines.push('约束检查：全部通过');
  }
  lines.push('几何事实口径：不含公差、工艺与结构复核');
  return lines;
}
