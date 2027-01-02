// 园区人物行走状态：步态相位由实际位移速度驱动，转身平滑插值，杜绝「整体平移滑行」
export interface TowerWalkState {
  x: number;
  vx: number;
  /** 累计步态相位（弧度），与真实行走距离成正比；停下时不再增长 */
  stride: number;
  /** 平滑后的朝向（弧度） */
  yaw: number;
}

const WALK_OMEGA = 0.55;
/** 步态相位增速：按真实位移换算约 1.2~1.5 步/秒的自然步频（旧值 9 偏快会显得腿在空转） */
const STRIDE_PER_UNIT = 7.0;
const TURN_RATE = 6;

export function towerWalkState(
  t: number,
  baseX: number,
  span: number,
  phase: number,
  dt: number,
  prev?: Partial<TowerWalkState>,
): TowerWalkState {
  const u = t * WALK_OMEGA + phase;
  const x = baseX + Math.sin(u) * span;
  const vx = Math.cos(u) * span * WALK_OMEGA;
  const stride = (prev?.stride ?? 0) + Math.abs(vx) * dt * STRIDE_PER_UNIT;
  const desiredYaw = vx >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const prevYaw = prev?.yaw ?? desiredYaw;
  let diff = desiredYaw - prevYaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const yaw = prevYaw + diff * Math.min(1, dt * TURN_RATE);
  return { x, vx, stride, yaw };
}
