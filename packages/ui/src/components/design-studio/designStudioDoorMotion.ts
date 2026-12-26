export const DOOR_OPEN_SECONDS = 0.48;
export const DOOR_PASSABLE_PROGRESS = 0.72;

export function advanceDoorProgress(
  current: number,
  open: boolean,
  deltaSeconds: number,
): number {
  const from = Math.max(0, Math.min(1, Number(current) || 0));
  const target = open ? 1 : 0;
  const dt = Math.max(0, Math.min(0.05, Number(deltaSeconds) || 0));
  if (dt <= 0 || from === target) return target;
  const alpha = 1 - Math.exp(-dt * (5.8 / DOOR_OPEN_SECONDS));
  const next = from + (target - from) * alpha;
  return Math.abs(next - target) < 0.001 ? target : next;
}

export function easeDoorOpening(progress: number): number {
  const value = Math.max(0, Math.min(1, Number(progress) || 0));
  return value < 0.5
    ? 4 * value * value * value
    : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

export function doorIsPassable(progress: number): boolean {
  return (Number(progress) || 0) >= DOOR_PASSABLE_PROGRESS;
}
