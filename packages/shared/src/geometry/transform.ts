// ygeo · 变换与阵列（纯函数，一律返回新网格，不改入参）。
//
// 返回新网格而不是原地改，是为了让 tx.ts 的快照/回滚只需要保留旧引用，
// 也让「同脚本同参数产出字节一致产物」这条硬约束不被共享可变状态破坏。

import {
  type Mesh,
  cloneMesh,
  mergeMeshes,
  reverseMesh,
  vertexCount,
  setVertex,
  vertex,
  boundingBox,
} from './mesh';
import { type Vec3, add, rotateAround, scale as vscale } from './vec';
import { MAX_PATTERN_COUNT } from './primitives';

function requireCount(name: string, count: number): void {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`${name} 数量必须是 ≥1 的整数，收到 ${count}`);
  }
  if (count > MAX_PATTERN_COUNT) {
    throw new Error(`${name} 数量 ${count} 超过上限 ${MAX_PATTERN_COUNT}（会耗尽内存）；请减小数量`);
  }
}

export type Axis = 'x' | 'y' | 'z';

export function axisVector(axis: Axis): Vec3 {
  return axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
}

export function translate(m: Mesh, offset: Vec3): Mesh {
  const out = cloneMesh(m);
  for (let i = 0; i < vertexCount(out); i++) {
    setVertex(out, i, add(vertex(out, i), offset));
  }
  return out;
}

/** 绕**过原点的**轴旋转；需要绕其它点时先 translate 再 rotate 再 translate 回去 */
export function rotate(m: Mesh, axis: Axis | Vec3, angleDeg: number): Mesh {
  if (!Number.isFinite(angleDeg)) throw new Error(`rotate 角度非法：${angleDeg}`);
  const dir = typeof axis === 'string' ? axisVector(axis) : axis;
  const rad = (angleDeg * Math.PI) / 180;
  const out = cloneMesh(m);
  for (let i = 0; i < vertexCount(out); i++) {
    setVertex(out, i, rotateAround(vertex(out, i), dir, rad));
  }
  return out;
}

/** 缩放；含负分量（镜像）时自动翻转面朝向，保持外法线一致 */
export function scaleMesh(m: Mesh, factor: number | Vec3): Mesh {
  const s: Vec3 = typeof factor === 'number' ? [factor, factor, factor] : factor;
  if (s[0] === 0 || s[1] === 0 || s[2] === 0) throw new Error('scale 因子不能为 0（会产生退化网格）');
  const out = cloneMesh(m);
  for (let i = 0; i < vertexCount(out); i++) {
    const p = vertex(out, i);
    // ★ 逐**分量**缩放：早期版本写成 s[i]（把顶点下标当分量下标），i ≥ 3 时拿到 undefined
    //   乘出 NaN，体积直接变 NaN —— 这类错不报错，只表现为产物坏掉，必须写测试钉住。
    setVertex(out, i, [p[0] * s[0], p[1] * s[1], p[2] * s[2]]);
  }
  const det = s[0] * s[1] * s[2];
  return det < 0 ? reverseMesh(out) : out;
}

/** 关于坐标平面镜像（axis 指定被翻转的轴） */
export function mirror(m: Mesh, axis: Axis): Mesh {
  const s: Vec3 = axis === 'x' ? [-1, 1, 1] : axis === 'y' ? [1, -1, 1] : [1, 1, -1];
  return scaleMesh(m, s);
}

/** 线性阵列：沿 axis 复制 count 份，间距 spacing；返回合并后的单个网格 */
export function patternLinear(m: Mesh, axis: Axis, count: number, spacing: number): Mesh {
  requireCount('pattern_linear', count);
  if (!Number.isFinite(spacing)) throw new Error(`pattern_linear 间距非法：${spacing}`);
  const dir = axisVector(axis);
  const copies: Mesh[] = [];
  for (let i = 0; i < count; i++) copies.push(translate(m, vscale(dir, spacing * i)));
  return mergeMeshes(copies);
}

/** 环形阵列：绕 axis 复制 count 份，总角度 totalAngleDeg（默认整圈） */
export function patternRadial(
  m: Mesh,
  axis: Axis | Vec3,
  count: number,
  totalAngleDeg = 360,
): Mesh {
  if (!Number.isInteger(count) || count < 1) throw new Error(`pattern_radial 数量必须是 ≥1 的整数，收到 ${count}`);
  requireCount('pattern_radial', count);
  const dir = typeof axis === 'string' ? axisVector(axis) : axis;
  const step = totalAngleDeg / count;
  const copies: Mesh[] = [];
  for (let i = 0; i < count; i++) copies.push(rotate(m, dir, step * i));
  return mergeMeshes(copies);
}

export type AlignMode = 'min' | 'center' | 'max';

/** 把包围盒在 axis 上的 min / center / max 对齐到 value */
export function align(m: Mesh, axis: Axis, mode: AlignMode, value: number): Mesh {
  if (!Number.isFinite(value)) throw new Error(`align 目标值非法：${value}`);
  const bb = boundingBox(m);
  const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const current = mode === 'min' ? bb.min[k] : mode === 'max' ? bb.max[k] : bb.center[k];
  const dir = axisVector(axis);
  return translate(m, vscale(dir, value - current));
}

/**
 * 叠放：把 m 的底面（包围盒 min z）放到 base 的顶面（包围盒 max z）上。
 * gap 为正时留缝，为负时压入。
 */
export function on(m: Mesh, base: Mesh, gap = 0): Mesh {
  if (!Number.isFinite(gap)) throw new Error(`on 间隙非法：${gap}`);
  const self = boundingBox(m);
  const target = boundingBox(base);
  return translate(m, [0, 0, target.max[2] - self.min[2] + gap]);
}

/** 位置列表放置：把 m 复制到每个位置（用于孔阵列等"同形状多实例"） */
export function placeAt(m: Mesh, positions: readonly Vec3[]): Mesh {
  if (positions.length === 0) throw new Error('place_at 至少需要一个位置');
  const base = boundingBox(m);
  const copies = positions.map((p) =>
    translate(m, [p[0] - base.center[0], p[1] - base.center[1], p[2] - base.center[2]]),
  );
  return mergeMeshes(copies);
}
