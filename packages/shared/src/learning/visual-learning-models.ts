// 视觉学习 · 教学模型（ygeo 内核）。
//
// 定位：让模型按知识点**现场生成**，不必预先囤一整套 GLB 资产库。
// 脚本即真相源：同一 sceneId 必然生成同一模型（可复现、可 diff、可审阅）。
//
// ★ 遵守 docs/学习模式设计准则.md：模型属于**沉浸学习台的当前步骤内容**，
//   不得退化成筛选器或科目页签；浏览导航与学习内容分层。
// ★ 硬约束 2：只表达几何事实，不含公差、工艺与结构复核。

import * as ygeo from '../geometry/index';

export interface VisualLearningModelParam {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** 缺省值 */
  value: number;
  /** 数值后的单位提示（如 mm） */
  unit?: string;
}

export interface VisualLearningModelSpec {
  /** 对应 visual-learning-scenes 的 sceneId */
  sceneId: string;
  label: string;
  /**
   * YGeo-Pipe 脚本。`{{key}}` 是参数占位符，由 params 替换。
   * ★ 脚本即真相源：同一 sceneId + 同一参数必然生成同一模型（可复现、可 diff）。
   */
  script: string;
  /** 该模型在当前步骤里要学生看什么（沉浸学习台的 observe 文案） */
  observe: string;
  /** 可调参数（缺省 = 不可调） */
  params?: readonly VisualLearningModelParam[];
}

/** 机械结构：带孔的支架 + 两个销轴（讲「孔与轴的配合」） */
export const BRACKET_MODEL: VisualLearningModelSpec = {
  sceneId: 'mechanical-fit',
  label: '孔与轴配合',
  script: [
    'units("mm")',
    'bracket = box(120, 60, 10)',
    '  | mat("aluminium", color=(0.74, 0.76, 0.78), metallic=0.85, roughness=0.35)',
    '  | hole({{holeRadius}}, at=[(-40, 0, 5), (40, 0, 5)], segs=32)',
    '  | bevel(outer_rim, 1)',
    'local pin = cyl({{pinRadius}}, 24, segs=32)',
    '  | mat("steel", color=(0.5, 0.52, 0.55), metallic=0.9, roughness=0.3)',
    'pin_left = pin | translate((-40, 0, 5))',
    'pin_right = pin | translate((40, 0, 5))',
    'constraint("requireWatertight")',
    'clearance(bracket, pin_left)',
    'contact()',
  ].join('\n'),
  observe: '观察孔与轴的间隙：孔半径 10mm、轴半径 9.5mm，单边间隙 0.5mm。',
  params: [
    { key: 'holeRadius', label: '孔半径', min: 6, max: 14, step: 0.5, value: 10, unit: 'mm' },
    { key: 'pinRadius', label: '轴半径', min: 4, max: 13, step: 0.5, value: 9.5, unit: 'mm' },
  ],
};

/** 几何体：正棱柱与它的内切/外接关系 */
export const PRISM_MODEL: VisualLearningModelSpec = {
  sceneId: 'prism-geometry',
  label: '正棱柱与外接圆',
  script: [
    'units("mm")',
    'prism = prism({{sides}}, {{circumRadius}}, 40)',
    '  | mat("acrylic", color=(0.45, 0.7, 0.85), metallic=0.0, roughness=0.25)',
    '  | bevel(outer_rim, 1.5)',
    'ring = pipe({{circumRadius}}, {{ringInner}}, 6, segs=48) | translate((0, 0, -28))',
    '  | mat("brass", color=(0.8, 0.65, 0.3), metallic=0.85, roughness=0.4)',
    'constraint("requireWatertight")',
  ].join('\n'),
  observe: '观察正六棱柱的外接圆：外接圆半径等于棱柱外接圆半径 30mm。',
  params: [
    { key: 'sides', label: '边数', min: 3, max: 12, step: 1, value: 6 },
    { key: 'circumRadius', label: '外接圆半径', min: 15, max: 45, step: 1, value: 30, unit: 'mm' },
    // ★ 独立参数而不是 `{{circumRadius}} - 4`：DSL 不支持算术表达式，
    //   代入后会解析失败。两者关系由内核的 pipe() 校验（内半径必须小于外半径）。
    { key: 'ringInner', label: '圆环内半径', min: 5, max: 40, step: 1, value: 26, unit: 'mm' },
  ],
};

export const VISUAL_LEARNING_MODELS: readonly VisualLearningModelSpec[] = [
  BRACKET_MODEL,
  PRISM_MODEL,
];

export function findVisualLearningModel(sceneId: string): VisualLearningModelSpec | undefined {
  return VISUAL_LEARNING_MODELS.find((m) => m.sceneId === sceneId);
}

/** 把 `{{key}}` 换成参数值；未提供的参数用 spec 里的缺省值 */
export function renderVisualLearningModelScript(
  spec: VisualLearningModelSpec,
  params: Record<string, number> = {},
): string {
  let script = spec.script;
  for (const p of spec.params ?? []) {
    const raw = params[p.key];
    const value = Number.isFinite(raw) ? raw : p.value;
    script = script.split(`{{${p.key}}}`).join(String(value));
  }
  // 残留的占位符说明 spec 写错了 —— 直接报错，不让 `{{x}}` 进 DSL
  if (/\{\{\w+\}\}/.test(script)) {
    const left = script.match(/\{\{\w+\}\}/g) ?? [];
    throw new Error(`教学模型 ${spec.sceneId} 的脚本残留未替换的占位符：${left.join(', ')}`);
  }
  return script;
}

/** 按 sceneId 构建教学模型（确定性：同 sceneId + 同参数必然得到同一模型） */
export function buildVisualLearningModel(
  sceneId: string,
  params: Record<string, number> = {},
): ygeo.KernelAsset | null {
  const spec = findVisualLearningModel(sceneId);
  if (!spec) return null;
  return ygeo.buildKernelAsset(renderVisualLearningModelScript(spec, params), spec.label);
}

/** 教学模型的几何事实（给沉浸学习台的讲解用；不含网格数据） */
export function visualLearningModelFacts(
  sceneId: string,
  params: Record<string, number> = {},
): ygeo.KernelAssetFacts[] {
  const asset = buildVisualLearningModel(sceneId, params);
  return asset ? asset.facts : [];
}
