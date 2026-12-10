// ygeo · 模型序列化（.ypart.json）。
//
// 工具层是无状态的：model_eval 把模型落盘成 .ypart.json，
// model_inspect / model_tx 再从文件读回来 —— 模型不需要在多轮对话里反复重传脚本。
//
// ★ 序列化的是**网格数据**（顶点 + 面 + 标签），不是文件句柄或运行时对象，
//   因此同一模型序列化两次必然得到同样的 JSON（确定性）。

import {
  type Constraint,
  type Material,
  type Model,
  type Observation,
  type Part,
  type PartFeature,
  emptyModel,
} from './model';

export const YPART_FORMAT = 'yanzhi.ypart';

export interface SerializedPart {
  name: string;
  positions: number[];
  faces: number[][];
  tags: string[];
  material: Material | null;
  features: PartFeature[];
}

export interface SerializedModel {
  format: typeof YPART_FORMAT;
  version: 1;
  /** 硬约束 2：产物必须带这个标记，防止下游把几何事实说成工程结论 */
  geometryOnly: true;
  units: string;
  parts: SerializedPart[];
  constraints: Constraint[];
  observations: Observation[];
  requestedOutputs: string[];
}

export function serializeModel(model: Model): SerializedModel {
  return {
    format: YPART_FORMAT,
    version: 1,
    geometryOnly: true,
    units: model.units,
    parts: model.parts.map((p) => ({
      name: p.name,
      positions: p.mesh.positions.slice(),
      faces: p.mesh.faces.map((f) => f.slice()),
      tags: p.mesh.tags.slice(),
      material: p.material
        ? { ...p.material, color: [...p.material.color] as [number, number, number] }
        : null,
      features: p.features.map((f) => ({ ...f })),
    })),
    constraints: model.constraints.map((c) => ({ ...c })),
    observations: model.observations.map((o) => ({ ...o })),
    requestedOutputs: model.requestedOutputs.slice(),
  };
}

/**
 * 读回模型；结构不合法直接抛错，不猜。
 *
 * ★ 早期只校验 format/version/parts 是数组：positions 里的 NaN、faces 的越界索引、
 *   tags 长度对不上都能静默通过，然后变成 NaN 几何或越界崩溃。
 *   model_tx rollback 还会把任意内容写回，所以坏文件必须在这里被拒绝。
 */
export function deserializeModel(raw: unknown): Model {
  const obj = (raw ?? {}) as Record<string, unknown>;
  if (obj.format !== YPART_FORMAT) {
    throw new Error(`不是 .ypart.json（format=${String(obj.format)}，应为 ${YPART_FORMAT}）`);
  }
  if (obj.version !== 1) {
    throw new Error(`不支持的 .ypart.json 版本 ${String(obj.version)}（当前只支持 1）`);
  }
  if (!Array.isArray(obj.parts)) throw new Error('.ypart.json 缺少 parts 数组');

  const model = emptyModel(typeof obj.units === 'string' ? obj.units : 'm');
  const parts: Part[] = (obj.parts as unknown[]).map((item, partIndex) => {
    const p = (item ?? {}) as Record<string, unknown>;
    const name = String(p.name ?? '');
    if (!Array.isArray(p.positions) || !Array.isArray(p.faces)) {
      throw new Error(`.ypart.json 的部件 #${partIndex}（${name}）缺少 positions / faces`);
    }
    const positions = (p.positions as unknown[]).map((v, i) => {
      const n = Number(v);
      if (!Number.isFinite(n)) {
        throw new Error(`.ypart.json 的部件 ${name} positions[${i}] 不是有限数（${String(v)}）`);
      }
      return n;
    });
    if (positions.length % 3 !== 0) {
      throw new Error(`.ypart.json 的部件 ${name} positions 长度不是 3 的倍数（${positions.length}）`);
    }
    const vertexCount = positions.length / 3;
    const faces = (p.faces as unknown[]).map((f, fi) => {
      if (!Array.isArray(f)) throw new Error(`.ypart.json 的部件 ${name} faces[${fi}] 不是数组`);
      const ring = (f as unknown[]).map((v, vi) => {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n >= vertexCount) {
          throw new Error(
            `.ypart.json 的部件 ${name} faces[${fi}][${vi}] 顶点索引 ${String(v)} 越界（顶点数 ${vertexCount}）`,
          );
        }
        return n;
      });
      if (ring.length < 3) throw new Error(`.ypart.json 的部件 ${name} faces[${fi}] 少于 3 个顶点`);
      return ring;
    });
    let tags: string[];
    if (p.tags === undefined) {
      tags = faces.map(() => '');
    } else {
      if (!Array.isArray(p.tags) || p.tags.length !== faces.length) {
        throw new Error(
          `.ypart.json 的部件 ${name} tags 长度与 faces 不一致（${Array.isArray(p.tags) ? p.tags.length : '非数组'} vs ${faces.length}）`,
        );
      }
      tags = (p.tags as unknown[]).map(String);
    }
    return {
      name,
      mesh: { positions, faces, tags },
      material: (p.material as Material | null) ?? null,
      features: Array.isArray(p.features) ? (p.features as PartFeature[]) : [],
    };
  });
  model.parts = parts;
  model.constraints = Array.isArray(obj.constraints) ? (obj.constraints as Constraint[]) : [];
  model.observations = Array.isArray(obj.observations) ? (obj.observations as Observation[]) : [];
  model.requestedOutputs = Array.isArray(obj.requestedOutputs)
    ? (obj.requestedOutputs as unknown[]).map(String)
    : [];
  return model;
}
