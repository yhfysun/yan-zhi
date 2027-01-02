import { describe, it, expect } from 'vitest';
import { towerWalkState } from './workforce-tower-walk';

const dt = 1 / 60;

describe('园区人物行走状态', () => {
  it('步态相位随真实位移增长，速度过零时停止增长（不滑步）', () => {
    let prev = towerWalkState(0, 3.6, 1.4, 0, dt);
    for (let i = 1; i <= 20; i++) {
      prev = towerWalkState(i * dt, 3.6, 1.4, 0, dt, prev);
    }
    expect(prev.stride).toBeGreaterThan(0);
    const atTurn = towerWalkState(Math.PI / 2 / 0.55, 3.6, 1.4, 0, dt, prev);
    expect(Math.abs(atTurn.vx)).toBeLessThan(0.05);
    const after = towerWalkState(Math.PI / 2 / 0.55 + dt, 3.6, 1.4, 0, dt, atTurn);
    expect(after.stride - atTurn.stride).toBeLessThan(0.01);
  });

  it('折返时朝向平滑插值，不会瞬间 90° 翻转', () => {
    const tTurn = Math.PI / 2 / 0.55;
    let s = towerWalkState(tTurn - 0.05, 0, 1.4, 0, dt);
    expect(s.yaw).toBeCloseTo(Math.PI / 2, 2);
    for (let i = 0; i < 12; i++) {
      s = towerWalkState(tTurn + i * dt, 0, 1.4, 0, dt, s);
    }
    expect(s.yaw).toBeLessThan(Math.PI / 2);
    expect(s.yaw).toBeGreaterThan(-Math.PI / 2);
    for (let i = 0; i < 90; i++) {
      s = towerWalkState(tTurn + (12 + i) * dt, 0, 1.4, 0, dt, s);
    }
    expect(s.yaw).toBeCloseTo(-Math.PI / 2, 2);
  });

  it('步频足够快，1 秒内累计相位超过 0.8 rad（肉眼可见双腿交替）', () => {
    let s = towerWalkState(0, 0, 1.4, 0, dt);
    for (let i = 1; i <= 60; i++) s = towerWalkState(i * dt, 0, 1.4, 0, dt, s);
    expect(s.stride).toBeGreaterThan(0.8);
  });

  it('x 位移与 vx 导数一致', () => {
    const t = 1.3;
    const a = towerWalkState(t, 2, 1.6, 0.7, dt);
    const b = towerWalkState(t + dt, 2, 1.6, 0.7, dt);
    expect((b.x - a.x) / dt).toBeCloseTo(a.vx, 1);
  });
});
