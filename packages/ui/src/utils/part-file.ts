// model_eval 的产物（模型定义）与前端识别。
//
// 工具把模型写进 .ypart.json（+ GLB / SVG / OBJ / STL），并在结果文本里带一段
// [ypart]{...}[/ypart] 标记；前端从工具结果里解析标记直接渲染 —— 网格数据不经过模型上下文。
//
// 与 chart-file.ts 同构：类型在前端本地声明，不从 core 反向依赖。

export type ModelOutputFormat = 'glb' | 'svg' | 'obj' | 'stl';

export interface PartSummary {
  name: string;
  boundingBox: { min: number[]; max: number[]; size: number[] };
  volume: number;
  surfaceArea: number;
  watertight: boolean;
  eulerCharacteristic: number;
  components: number;
  wallThickness: { min: number; median: number };
}

export interface PartFile {
  version: 1;
  /** 只表达几何事实，不含公差/工艺/结构复核 */
  geometryOnly: true;
  name: string;
  units: string;
  partCount: number;
  partFile: string;
  outputs: Partial<Record<ModelOutputFormat, string>>;
  parts: PartSummary[];
  observations: unknown[];
  violations: string[];
  createdAt: number;
}

const FORMATS = new Set<ModelOutputFormat>(['glb', 'svg', 'obj', 'stl']);

/** 从工具结果文本解析模型定义（缺失/不合法返回 null） */
export function parsePartMarker(text: string): PartFile | null {
  const m = String(text || '').match(/\[ypart\]([\s\S]*?)\[\/ypart\]/);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[1]) as Partial<PartFile>;
    if (!raw || raw.version !== 1) return null;
    if (typeof raw.partFile !== 'string' || !raw.partFile.trim()) return null;
    const outputs: Partial<Record<ModelOutputFormat, string>> = {};
    const rawOutputs = (raw.outputs ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(rawOutputs)) {
      if (FORMATS.has(key as ModelOutputFormat) && typeof value === 'string' && value) {
        outputs[key as ModelOutputFormat] = value;
      }
    }
    return {
      version: 1,
      geometryOnly: true,
      name: String(raw.name || 'model'),
      units: String(raw.units || 'm'),
      partCount: Number(raw.partCount) || 0,
      partFile: raw.partFile,
      outputs,
      parts: Array.isArray(raw.parts) ? (raw.parts as PartSummary[]) : [],
      observations: Array.isArray(raw.observations) ? raw.observations : [],
      violations: Array.isArray(raw.violations) ? raw.violations.map(String) : [],
      createdAt: Number(raw.createdAt) || 0,
    };
  } catch {
    return null;
  }
}

/** 一轮回复里的多个工具结果 → 去重后的模型定义（同一 part_file 只渲染一次） */
export function collectParts(texts: Array<string | undefined | null>): PartFile[] {
  const seen = new Set<string>();
  const out: PartFile[] = [];
  for (const text of texts) {
    if (!text) continue;
    const part = parsePartMarker(text);
    if (!part || seen.has(part.partFile)) continue;
    seen.add(part.partFile);
    out.push(part);
  }
  return out;
}
