// ygeo · 向量工具（纯函数，无依赖）。
//
// 内核统一使用**模型坐标系**：x 向右、y 向后、z 向上（CAD 惯例）。
// GLB 导出时再转成 glTF 的 Y-up（见 export-glb.ts）。

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

/** 几何判等容差（长度单位，随 units 缩放；内核只用于拓扑判据，不用于尺寸取舍） */
export const EPS = 1e-9;
/** 语义选择器用的方向容差（法向量夹角余弦） */
export const DIR_EPS = 1e-6;

export function v3(x: number, y: number, z: number): Vec3 {
  return [x, y, z];
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function addScaled(a: Vec3, b: Vec3, s: number): Vec3 {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** 归一化；零向量原样返回（调用方需自行判零，不要在这里吞掉退化） */
export function normalize(a: Vec3): Vec3 {
  const l = len(a);
  if (l < EPS) return [0, 0, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function isZero(a: Vec3, eps = EPS): boolean {
  return len(a) < eps;
}

/** 数值相等（逐分量绝对容差） */
export function approxEq(a: Vec3, b: Vec3, eps = 1e-7): boolean {
  return Math.abs(a[0] - b[0]) <= eps
    && Math.abs(a[1] - b[1]) <= eps
    && Math.abs(a[2] - b[2]) <= eps;
}

/** 方向相同（法向量比较用；零向量恒为 false） */
export function sameDir(a: Vec3, b: Vec3, cos = 1 - DIR_EPS): boolean {
  if (isZero(a) || isZero(b)) return false;
  return dot(normalize(a), normalize(b)) >= cos;
}

/** 方向相反 */
export function oppositeDir(a: Vec3, b: Vec3, cos = 1 - DIR_EPS): boolean {
  if (isZero(a) || isZero(b)) return false;
  return dot(normalize(a), normalize(b)) <= -cos;
}

/** 两条方向是否近似垂直 */
export function perpendicular(a: Vec3, b: Vec3, cos = 1e-6): boolean {
  if (isZero(a) || isZero(b)) return false;
  return Math.abs(dot(normalize(a), normalize(b))) <= cos;
}

/** 绕任意单位轴旋转（Rodrigues） */
export function rotateAround(p: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const k = normalize(axis);
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const kv = cross(k, p);
  const kd = dot(k, p) * (1 - c);
  return [
    p[0] * c + kv[0] * s + k[0] * kd,
    p[1] * c + kv[1] * s + k[1] * kd,
    p[2] * c + kv[2] * s + k[2] * kd,
  ];
}

/** 把向量投影到给定法向量的平面上 */
export function projectOnPlane(v: Vec3, planeNormal: Vec3): Vec3 {
  const n = normalize(planeNormal);
  const d = dot(v, n);
  return addScaled(v, n, -d);
}

/** 数值稳定的三点平面：返回单位法向量与偏移（n·p = offset） */
export interface Plane {
  normal: Vec3;
  offset: number;
}

export function planeFromPointNormal(point: Vec3, normal: Vec3): Plane {
  const n = normalize(normal);
  return { normal: n, offset: dot(n, point) };
}

/** 点到平面的有符号距离（正 = 在法向量一侧） */
export function signedDistanceToPlane(p: Vec3, plane: Plane): number {
  return dot(plane.normal, p) - plane.offset;
}
