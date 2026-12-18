// 几何内核工具的共用层：产物落盘、.ypart.json 读写、[ypart] 标记。
//
// 范式对齐 build_chart_dsl：
//   模型只给参数 → 工具写产物文件 → 结果里带一段 [ypart]{...}[/ypart] 标记，
//   前端拦截标记直接渲染，**网格数据不进模型上下文**。
//
// 硬约束：
//   · 产物路径只走 artifactPath(workspaceDir, ...)；
//   · 产物与摘要一律带 geometryOnly 标记，文案不得出现可制造/可施工/结构复核；
//   · 输出体积由 tool/registry.ts 的 capToolOutput 统一收口，这里不逐工具调。

import fs from 'node:fs';
import path from 'node:path';
import { ygeo } from '@yan-zhi/shared';
import { artifactPath } from './data-artifact';
import { getToolFs } from './tool-fs';

export type ModelOutputFormat = 'glb' | 'svg' | 'obj' | 'stl';

export const MODEL_OUTPUT_FORMATS: readonly ModelOutputFormat[] = ['glb', 'svg', 'obj', 'stl'];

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
  /** 硬约束 2：只表达几何事实 */
  geometryOnly: true;
  name: string;
  units: string;
  partCount: number;
  /** .ypart.json 绝对路径（model_inspect / model_tx 从这里读回模型） */
  partFile: string;
  /** 产物绝对路径，key 为格式 */
  outputs: Partial<Record<ModelOutputFormat, string>>;
  parts: PartSummary[];
  observations: unknown[];
  violations: string[];
  createdAt: number;
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function summarizeParts(model: ygeo.Model): PartSummary[] {
  return model.parts.map((part) => {
    const m = ygeo.measurePart(part.mesh);
    return {
      name: part.name,
      boundingBox: {
        min: m.boundingBox.min.map(round),
        max: m.boundingBox.max.map(round),
        size: m.boundingBox.size.map(round),
      },
      volume: round(m.volume),
      surfaceArea: round(m.surfaceArea),
      watertight: m.manifold.watertight,
      eulerCharacteristic: m.manifold.eulerCharacteristic,
      components: m.manifold.components,
      wallThickness: {
        min: round(m.wallThickness.min),
        median: round(m.wallThickness.median),
      },
    };
  });
}

export interface WriteArtifactsResult {
  partFile: string;
  outputs: Partial<Record<ModelOutputFormat, string>>;
}

/**
 * 把模型落盘：一定写 .ypart.json（供后续工具读回），其余格式按需。
 * 所有路径都经 artifactPath，不接受模型传入的任意路径。
 */
export function writeModelArtifacts(
  workspaceDir: string,
  name: string,
  model: ygeo.Model,
  formats: readonly ModelOutputFormat[],
): WriteArtifactsResult {
  const ws = String(workspaceDir || '').trim();
  if (!ws) throw new Error('没有会话工作目录，无法落盘模型产物');
  fs.mkdirSync(ws, { recursive: true });

  const outputs: Partial<Record<ModelOutputFormat, string>> = {};
  for (const format of formats) {
    const target = artifactPath(ws, name, format);
    if (format === 'glb') {
      fs.writeFileSync(target, Buffer.from(ygeo.exportGlb(model)));
    } else if (format === 'svg') {
      fs.writeFileSync(target, ygeo.renderBlueprint(model), 'utf-8');
    } else if (format === 'obj') {
      fs.writeFileSync(target, ygeo.exportObj(model), 'utf-8');
    } else {
      fs.writeFileSync(target, Buffer.from(ygeo.exportStlBinary(model)));
    }
    outputs[format] = target;
  }

  const partFile = artifactPath(ws, name, 'ypart.json');
  fs.writeFileSync(partFile, JSON.stringify(ygeo.serializeModel(model)), 'utf-8');
  return { partFile, outputs };
}

export async function writeModelArtifactsOnSurface(
  workspaceDir: string,
  name: string,
  model: ygeo.Model,
  formats: readonly ModelOutputFormat[],
): Promise<WriteArtifactsResult> {
  const ws = String(workspaceDir || '').trim();
  if (!ws) throw new Error('没有会话工作目录，无法落盘模型产物');
  const fsp = getToolFs();
  await fsp.mkdir(ws);
  const outputs: Partial<Record<ModelOutputFormat, string>> = {};
  for (const format of formats) {
    const target = artifactPath(ws, name, format);
    if (format === 'glb') {
      await fsp.writeFileBase64(target, Buffer.from(ygeo.exportGlb(model)).toString('base64'));
    } else if (format === 'svg') {
      await fsp.writeFile(target, ygeo.renderBlueprint(model));
    } else if (format === 'obj') {
      await fsp.writeFile(target, ygeo.exportObj(model));
    } else {
      await fsp.writeFileBase64(target, Buffer.from(ygeo.exportStlBinary(model)).toString('base64'));
    }
    outputs[format] = target;
  }
  const partFile = artifactPath(ws, name, 'ypart.json');
  await fsp.writeFile(partFile, JSON.stringify(ygeo.serializeModel(model)));
  return { partFile, outputs };
}

/**
 * 硬约束 4：模型传来的路径必须落在会话工作目录内。
 *
 * part_file 是上一轮工具结果给的路径，模型可以改写它。
 * 不校验的话，model_tx 的 begin/rollback 就能把文件复制/覆盖到任意位置。
 */
export function assertInWorkspace(filePath: string, workspaceDir: string): void {
  const target = String(filePath || '').trim();
  if (!target) throw new Error('缺少模型文件路径');
  const ws = String(workspaceDir || '').trim();
  if (!ws) throw new Error('没有会话工作目录，无法校验模型文件路径');
  const api = /^[A-Za-z]:|^\\\\/.test(ws) ? path.win32 : path.posix;
  const resolvedTarget = api.resolve(target);
  const resolvedWs = api.resolve(ws);
  if (api.dirname(resolvedTarget) !== resolvedWs) {
    throw new Error(`模型文件必须落在会话工作目录内：${resolvedTarget}`);
  }
  if (!resolvedTarget.endsWith('.ypart.json')) {
    throw new Error(`模型文件必须是 .ypart.json：${resolvedTarget}`);
  }
}

export function readModelFile(partFile: string): ygeo.Model {
  const p = String(partFile || '').trim();
  if (!p) throw new Error('缺少 .ypart.json 路径');
  if (!fs.existsSync(p)) throw new Error(`模型文件不存在：${p}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch (e) {
    throw new Error(`模型文件不是合法 JSON：${e instanceof Error ? e.message : String(e)}`);
  }
  return ygeo.deserializeModel(parsed);
}

export async function readModelFileOnSurface(partFile: string): Promise<ygeo.Model> {
  const p = String(partFile || '').trim();
  if (!p) throw new Error('缺少 .ypart.json 路径');
  const fsp = getToolFs();
  if (!(await fsp.exists(p))) throw new Error(`模型文件不存在：${p}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fsp.readFile(p));
  } catch (e) {
    throw new Error(`模型文件不是合法 JSON：${e instanceof Error ? e.message : String(e)}`);
  }
  return ygeo.deserializeModel(parsed);
}

/** 标记文本：前端按这个格式拦截 */
export function formatPartMarker(file: PartFile): string {
  return `[ypart]${JSON.stringify(file)}[/ypart]`;
}

export function parsePartMarker(text: string): PartFile | null {
  const m = String(text || '').match(/\[ypart\]([\s\S]*?)\[\/ypart\]/);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]) as PartFile;
    if (!parsed || parsed.version !== 1 || !parsed.partFile) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 解析 out 参数：既接受数组也接受单个字符串；非法值直接报错 */
export function parseOutputFormats(raw: unknown): ModelOutputFormat[] {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  const out: ModelOutputFormat[] = [];
  for (const item of list) {
    const s = String(item).trim().toLowerCase();
    if (!MODEL_OUTPUT_FORMATS.includes(s as ModelOutputFormat)) {
      throw new Error(`不支持的产物格式 "${s}"（可选：${MODEL_OUTPUT_FORMATS.join(' / ')}）`);
    }
    if (!out.includes(s as ModelOutputFormat)) out.push(s as ModelOutputFormat);
  }
  return out;
}
