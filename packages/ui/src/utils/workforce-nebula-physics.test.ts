import { describe, expect, it } from 'vitest';
import { ALL_WORKFORCE_MODES } from './workforce-modes';
import {
  createNebulaBodies,
  createNebulaPhysicsState,
  injectNebulaEnergy,
  stepNebulaPhysics,
  type NebulaBody,
} from './workforce-nebula-physics';

describe('模式星云初始布局', () => {
  it('22 个真实模式的星体在 3D、XZ 与默认相机屏幕投影上都不互相覆盖', () => {
    const bodies = createNebulaBodies(ALL_WORKFORCE_MODES);
    expect(bodies).toHaveLength(ALL_WORKFORCE_MODES.length);
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j];
        const dx = a.pos.x - b.pos.x, dy = a.pos.y - b.pos.y, dz = a.pos.z - b.pos.z;
        const d3 = Math.hypot(dx, dy, dz);
        const dxz = Math.hypot(dx, dz);
        const sx = dx * 0.969 - dz * 0.247;
        const sy = dy * 0.976 - dx * 0.054 - dz * 0.213;
        expect(d3, `${a.key} ↔ ${b.key} 3D 间距`).toBeGreaterThanOrEqual(a.radius + b.radius + 2.0);
        expect(dxz, `${a.key} ↔ ${b.key} XZ 投影间距`).toBeGreaterThanOrEqual(a.radius + b.radius + 1.3);
        expect(Math.hypot(sx, sy), `${a.key} ↔ ${b.key} 屏幕投影间距`)
          .toBeGreaterThanOrEqual(a.radius + b.radius + 1.1);
      }
    }
  });
});

describe('缓慢持续漂移', () => {
  it('注入动能后 30 秒仍保持低速移动，不归零静止', () => {
    const bodies = createNebulaBodies(ALL_WORKFORCE_MODES);
    injectNebulaEnergy(bodies);
    const state = createNebulaPhysicsState();
    const dt = 1 / 60;
    for (let frame = 0; frame < 1800; frame++) {
      const r = stepNebulaPhysics(bodies, state, dt, frame * dt);
      expect(r.avgSpeed, `第 ${frame} 帧静止`).toBeGreaterThan(0.08);
      expect(r.avgSpeed).toBeLessThan(6);
    }
    // 切向微驱动与全局阻尼平衡出缓慢漂移
    const final = stepNebulaPhysics(bodies, state, dt, 30);
    expect(final.avgSpeed).toBeGreaterThan(0.10);
    expect(final.avgSpeed).toBeLessThan(0.40);
  });
});

describe('碰撞返回与边界反弹', () => {
  it('对向接触后法向相对速度反向，碰撞计数递增', () => {
    const bodies: NebulaBody[] = [
      { key: 'a', tier: 1, pos: { x: -1, y: 0, z: 0 }, vel: { x: 1.2, y: 0, z: 0 }, radius: 1, phase: 0, homeR: 8.2 },
      { key: 'b', tier: 1, pos: { x: 1, y: 0, z: 0 }, vel: { x: -1.2, y: 0, z: 0 }, radius: 1, phase: 0, homeR: 8.2 },
    ];
    const state = createNebulaPhysicsState();
    const r = stepNebulaPhysics(bodies, state, 1 / 60, 0);
    expect(r.collisions).toBeGreaterThanOrEqual(1);
    expect(bodies[0].vel.x).toBeLessThan(0);
    expect(bodies[1].vel.x).toBeGreaterThan(0);
  });

  it('触椭球壁后速度朝内反弹', () => {
    const bodies: NebulaBody[] = [
      { key: 'edge', tier: 3, pos: { x: 26.99, y: 0, z: 0 }, vel: { x: 2, y: 0, z: 0 }, radius: 0.8, phase: 0, homeR: 18.8 },
    ];
    const state = createNebulaPhysicsState();
    const r = stepNebulaPhysics(bodies, state, 1 / 60, 0);
    expect(r.boundaryBounces).toBeGreaterThanOrEqual(1);
    expect(bodies[0].vel.x).toBeLessThan(0);
  });
});
