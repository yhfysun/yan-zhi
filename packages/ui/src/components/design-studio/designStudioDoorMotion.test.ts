import { describe, expect, it } from 'vitest';
import {
  DOOR_PASSABLE_PROGRESS,
  advanceDoorProgress,
  doorIsPassable,
  easeDoorOpening,
} from './designStudioDoorMotion';

describe('智造设计门扇动画', () => {
  it('门扇从关闭到打开连续推进，反向也使用同一状态', () => {
    let progress = 0;
    for (let index = 0; index < 20; index += 1) {
      progress = advanceDoorProgress(progress, true, 0.016);
    }
    expect(progress).toBeGreaterThan(0.35);
    expect(progress).toBeLessThan(1);
    const closing = advanceDoorProgress(progress, false, 0.016);
    expect(closing).toBeLessThan(progress);
  });

  it('门扇缓动曲线起止平滑，通行阈值晚于视觉刚开启阶段', () => {
    expect(easeDoorOpening(0)).toBe(0);
    expect(easeDoorOpening(0.5)).toBe(0.5);
    expect(easeDoorOpening(1)).toBe(1);
    expect(easeDoorOpening(0.25)).toBeCloseTo(0.0625);
    expect(doorIsPassable(DOOR_PASSABLE_PROGRESS - 0.01)).toBe(false);
    expect(doorIsPassable(DOOR_PASSABLE_PROGRESS)).toBe(true);
  });
});
