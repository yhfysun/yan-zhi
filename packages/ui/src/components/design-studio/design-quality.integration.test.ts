import { describe, expect, it } from 'vitest';
import type { DesignSolvedRoom } from '@yan-zhi/shared';
import { buildPlanFromRoomRects } from './designStudioRoomRects';
import { checkFloorQuality } from './design-quality';
import { wallLength } from './designStudioGeometry';

function room(
  id: string,
  kind: DesignSolvedRoom['kind'],
  xMm: number,
  yMm: number,
  widthMm: number,
  depthMm: number,
): DesignSolvedRoom {
  return { id, kind, floor: 1, xMm, yMm, widthMm, depthMm, areaM2: (widthMm * depthMm) / 1e6, orientation: 'south' };
}

// 10000 × 6000，被 x=6000 处一道共用墙分成两间：闭合、可生成墙网
const twoRooms: DesignSolvedRoom[] = [
  room('A', 'living', 0, 0, 6000, 6000),
  room('B', 'bedroom', 6000, 0, 4000, 6000),
];

describe('栅格/矩形→墙网 的质检集成（反驳"无墙可查"与"误报打脸"）', () => {
  const plan = buildPlanFromRoomRects(twoRooms, 'floor1');
  const report = checkFloorQuality('floor1', plan.walls, plan.openings);

  it('矩形结果能推导出墙网（确有墙可查）', () => {
    expect(plan.walls.length).toBeGreaterThan(0);
    expect(report.checkedWalls).toBe(plan.walls.length);
  });

  it('不产生零长线 / 重复线 / 断口 误报', () => {
    expect(report.findings.filter((f) => f.kind === 'zero-length')).toEqual([]);
    expect(report.findings.filter((f) => f.kind === 'duplicate-wall')).toEqual([]);
    expect(report.findings.filter((f) => f.kind === 'dangling-end')).toEqual([]);
  });

  it('生成的门窗都落在有效墙段内（无挂空墙 / 越界）', () => {
    expect(report.findings.filter((f) => f.kind === 'opening-orphan')).toEqual([]);
    expect(report.findings.filter((f) => f.kind === 'opening-out-of-range')).toEqual([]);
    for (const opening of plan.openings) {
      const wall = plan.walls.find((w) => w.id === opening.wallId);
      expect(wall).toBeTruthy();
      if (wall) {
        const len = wallLength(wall);
        expect(opening.center + opening.width / 2).toBeLessThanOrEqual(len + 1);
      }
    }
  });

  it('共边房间只生成一道墙（合并未重复）', () => {
    const sharedAt6000 = plan.walls.filter((w) => w.x1 === 6000 && w.x2 === 6000);
    expect(sharedAt6000.length).toBe(1);
  });

  it('整体 error 数为 0（结构干净，仅可能有墙厚 advice）', () => {
    expect(report.errorCount).toBe(0);
  });
});
