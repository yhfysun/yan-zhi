/**
 * workforce-nebula-physics.ts — 模式星云耗散物理（纯函数，无 WebGL 依赖）
 *
 * 契约（docs/太阳系干活指挥台方案-2027-01-01.md §5）：
 * - 低速持续漂移：恒定切向微驱动 + 全局阻尼平衡出 ~0.16 稳态速度，永不完全静止；
 * - 真实球面接触分离与动量交换（恢复系数 0.45，最小弹开冲量），同对 0.5s 冷却避免重复计数；
 * - 椭球边界反弹，只在真正触壁时反弹；
 * - 6 子步进积分避免高速隧穿；初始布局按投影分离避免星球互相覆盖；不绘制任何连线/线框。
 */
import { WORKFORCE_ZONES, type WorkforceModeMeta } from './workforce-modes';

export interface Vec3 { x: number; y: number; z: number }
export interface NebulaBody {
  key: string;
  tier: 1 | 2 | 3;
  pos: Vec3;
  vel: Vec3;
  radius: number;
  phase: number;
  homeR: number;
}

export interface NebulaPhysicsState {
  collisions: number;
  boundaryBounces: number;
  lastCollision: string;
  settled: boolean;
  cooldown: Map<string, number>;
}

export interface NebulaStepResult {
  collisions: number;
  boundaryBounces: number;
  avgSpeed: number;
  settled: boolean;
  lastCollision: string;
}

export const NEBULA_BOUND: Vec3 = { x: 27, y: 12, z: 19 };
const RESTITUTION = 0.45;
const DAMPING = 0.55;
const DRIFT_DRIVE = 0.09;
const MIN_IMPULSE = 0.12;
const SUBSTEPS = 6;
const PAIR_COOLDOWN = 0.5;
const SETTLED_SPEED = 0.25;

function v3(x = 0, y = 0, z = 0): Vec3 { return { x, y, z }; }
function length(v: Vec3): number { return Math.hypot(v.x, v.y, v.z); }

export function createNebulaBodies(
  modes: WorkforceModeMeta[],
  activeCounts: Record<string, number> = {},
): NebulaBody[] {
  const radii = modes.map((m, i) => {
    const base = m.tier === 1 ? 1.72 : m.tier === 2 ? 1.24 : 0.88;
    const cnt = activeCounts[m.key] || 0;
    return base + (cnt >= 3 ? 0.14 : cnt === 2 ? 0.08 : 0) + ((i * 3) % 4) * 0.03;
  });
  const positions: Vec3[] = new Array(modes.length);
  const buckets: Record<1 | 2 | 3, number[]> = { 1: [], 2: [], 3: [] };
  modes.forEach((m, i) => buckets[m.tier].push(i));
  ([1, 2, 3] as const).forEach((tier) => {
    const idxs = buckets[tier];
    const n = idxs.length || 1;
    idxs.forEach((mi, k) => {
      const a = (k / n) * Math.PI * 2 + tier * 0.55 + Math.sin(mi * 1.9) * 0.16;
      const r = WORKFORCE_ZONES[tier].radius + ((k % 3) - 1) * 1.2;
      const y = (k % 2 === 0 ? 1 : -1) * (3.2 + tier * 2.3) + Math.cos(mi * 2.7) * 1.2;
      positions[mi] = v3(Math.cos(a) * r, y, Math.sin(a) * r * 0.8);
    });
  });
  // 排斥松弛：3D 球面 + XZ 平面 + 默认相机屏幕投影三重分离，避免斜视角下星球互相覆盖
  // 默认相机 theta=0.25, phi=0.22 → 屏幕水平基 (0.969,0,-0.247)、垂直基 (-0.054,0.976,-0.213)
  for (let iter = 0; iter < 200; iter++) {
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i], b = positions[j];
        const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
        const d = Math.hypot(dx, dy, dz) || 0.001;
        const dXZ = Math.hypot(dx, dz) || 0.001;
        const sx = dx * 0.969 - dz * 0.247;
        const sy = dy * 0.976 - dx * 0.054 - dz * 0.213;
        const dScr = Math.hypot(sx, sy) || 0.001;
        const min3d = radii[i] + radii[j] + 2.6;
        const minXZ = radii[i] + radii[j] + 1.8;
        const minScr = radii[i] + radii[j] + 1.4;
        const push3d = d < min3d ? (min3d - d) * 0.5 / d : 0;
        const pushXZ = dXZ < minXZ ? (minXZ - dXZ) * 0.5 / dXZ : 0;
        const pushScr = dScr < minScr ? (minScr - dScr) * 0.5 / dScr : 0;
        const psx = (sx / dScr) * pushScr, psy = (sy / dScr) * pushScr;
        const px = dx * push3d + (dx / dXZ) * pushXZ + psx * 0.969 - psy * 0.054;
        const py = dy * push3d + psy * 0.976;
        const pz = dz * push3d + (dz / dXZ) * pushXZ - psx * 0.247 - psy * 0.213;
        a.x += px; a.y += py; a.z += pz;
        b.x -= px; b.y -= py; b.z -= pz;
      }
    }
    for (const p of positions) {
      const bx = NEBULA_BOUND.x * 0.88, by = NEBULA_BOUND.y * 0.88, bz = NEBULA_BOUND.z * 0.88;
      const e = (p.x / bx) ** 2 + (p.y / by) ** 2 + (p.z / bz) ** 2;
      if (e > 1) { const s = 1 / Math.sqrt(e); p.x *= s; p.y *= s; p.z *= s; }
    }
  }
  return modes.map((m, i) => {
    const p = positions[i];
    return {
      key: m.key,
      tier: m.tier,
      pos: { ...p },
      vel: v3(),
      radius: radii[i],
      phase: i * 1.7,
      homeR: WORKFORCE_ZONES[m.tier].radius,
    };
  });
}

export function injectNebulaEnergy(bodies: NebulaBody[]): void {
  bodies.forEach((b, i) => {
    const r = Math.hypot(b.pos.x, b.pos.z) || 0.001;
    b.vel = v3(
      (-b.pos.z / r) * 0.95 + Math.sin(i * 2.3) * 0.45,
      Math.cos(i * 1.7) * 0.35,
      (b.pos.x / r) * 0.95 + Math.cos(i * 2.3) * 0.45,
    );
  });
}

export function createNebulaPhysicsState(): NebulaPhysicsState {
  return { collisions: 0, boundaryBounces: 0, lastCollision: '', settled: false, cooldown: new Map() };
}

function bounceBoundary(pos: Vec3, vel: Vec3, state: NebulaPhysicsState, elapsed: number): boolean {
  const e = (pos.x / NEBULA_BOUND.x) ** 2 + (pos.y / NEBULA_BOUND.y) ** 2 + (pos.z / NEBULA_BOUND.z) ** 2;
  if (e <= 1) return false;
  const s = 1 / Math.sqrt(e);
  pos.x *= s; pos.y *= s; pos.z *= s;
  // 椭球外法线 ∝ (x/a², y/b², z/c²)
  const nx = pos.x / NEBULA_BOUND.x ** 2;
  const ny = pos.y / NEBULA_BOUND.y ** 2;
  const nz = pos.z / NEBULA_BOUND.z ** 2;
  const nl = Math.hypot(nx, ny, nz) || 1;
  const dot = (vel.x * nx + vel.y * ny + vel.z * nz) / nl;
  if (dot > 0) {
    const imp = (1 + RESTITUTION) * dot;
    vel.x -= (nx / nl) * imp;
    vel.y -= (ny / nl) * imp;
    vel.z -= (nz / nl) * imp;
  }
  state.boundaryBounces++;
  state.lastCollision = '边界反弹';
  state.cooldown.set('__boundary__', elapsed);
  return true;
}

export function stepNebulaPhysics(
  bodies: NebulaBody[],
  state: NebulaPhysicsState,
  dt: number,
  elapsed: number,
): NebulaStepResult {
  const sdt = Math.min(Math.max(dt, 0), 0.05) / SUBSTEPS;
  for (let step = 0; step < SUBSTEPS; step++) {
    const t = elapsed + step * sdt;
    for (const b of bodies) {
      const p = b.pos, v = b.vel;
      const r = Math.hypot(p.x, p.z) || 0.001;
      const dr = (b.homeR - r) * 0.01;
      v.x += (p.x / r) * dr * sdt;
      v.z += (p.z / r) * dr * sdt;
      v.y += -p.y * 0.015 * sdt;
      // 恒定切向微驱动与阻尼平衡出 ~0.16 稳态漂移速度：缓慢移动与碰撞返回持续可见
      v.x += (-p.z / r) * DRIFT_DRIVE * sdt;
      v.z += (p.x / r) * DRIFT_DRIVE * sdt;
      const damp = Math.max(0, 1 - DAMPING * sdt);
      v.x *= damp; v.y *= damp; v.z *= damp;
    }
    // 速度积分到位置：缺这一步则星球恒静止，漂移与碰撞永不发生
    for (const b of bodies) {
      b.pos.x += b.vel.x * sdt;
      b.pos.y += b.vel.y * sdt;
      b.pos.z += b.vel.z * sdt;
    }
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j];
        const pa = a.pos, pb = b.pos;
        const dx = pb.x - pa.x, dy = pb.y - pa.y, dz = pb.z - pa.z;
        const d = Math.hypot(dx, dy, dz);
        const min = a.radius + b.radius;
        if (d >= min || d < 0.0001) continue;
        const nx = dx / d, ny = dy / d, nz = dz / d;
        const overlap = (min - d) * 0.5;
        pa.x -= nx * overlap; pa.y -= ny * overlap; pa.z -= nz * overlap;
        pb.x += nx * overlap; pb.y += ny * overlap; pb.z += nz * overlap;
        const rel = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny + (b.vel.z - a.vel.z) * nz;
        if (rel >= 0) continue;
        // 最小弹开冲量：低速轻触也能看见「碰撞返回」，不黏连
        const imp = Math.max(-(1 + RESTITUTION) * rel * 0.5, MIN_IMPULSE);
        a.vel.x -= nx * imp; a.vel.y -= ny * imp; a.vel.z -= nz * imp;
        b.vel.x += nx * imp; b.vel.y += ny * imp; b.vel.z += nz * imp;
        const pairKey = `${a.key}|${b.key}`;
        const last = state.cooldown.get(pairKey) ?? -10;
        if (t - last >= PAIR_COOLDOWN) {
          state.cooldown.set(pairKey, t);
          state.collisions++;
          state.lastCollision = `${a.key} ↔ ${b.key}`;
        }
      }
    }
    for (const b of bodies) {
      bounceBoundary(b.pos, b.vel, state, t);
    }
  }
  let speedSum = 0;
  for (const b of bodies) speedSum += length(b.vel);
  const avg = bodies.length ? speedSum / bodies.length : 0;
  // settled 表示「已衰减回低速平稳漂移态」，不再速度归零
  state.settled = avg < SETTLED_SPEED;
  return {
    collisions: state.collisions,
    boundaryBounces: state.boundaryBounces,
    avgSpeed: bodies.length ? speedSum / bodies.length : 0,
    settled: state.settled,
    lastCollision: state.lastCollision,
  };
}
