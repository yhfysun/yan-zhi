import { describe, expect, it } from 'vitest';
import { buildHouseRenderPrompt } from './designStudioHouseRenderPrompt';
import { buildPlanSpatialNarrative } from './designStudioPlanNarrative';
import type { PlanRoom, PlanWall } from './designStudioGeometry';

const walls: PlanWall[] = [
  { id: 'south', floor: 'floor1', x1: 0, y1: 0, x2: 12240, y2: 0, thickness: 240, kind: 'external' },
  { id: 'north', floor: 'floor1', x1: 0, y1: 10240, x2: 12240, y2: 10240, thickness: 240, kind: 'external' },
];
const rooms: PlanRoom[] = [
  { id: 'living', roomId: 'living', name: '客厅', floor: 'floor1', polygon: [[6000, 0], [12240, 0], [12240, 6000], [6000, 6000]] },
  { id: 'kitchen', roomId: 'kitchen', name: '厨房', floor: 'floor1', polygon: [[0, 6000], [5000, 6000], [5000, 10240], [0, 10240]] },
];
const narrative = buildPlanSpatialNarrative({ rooms, walls, openings: [], furniture: [] });

function input(overrides: Partial<Parameters<typeof buildHouseRenderPrompt>[0]> = {}) {
  return {
    floors: 1,
    widthMm: 12240,
    depthMm: 10240,
    floorLabel: '1F',
    floorAreaM2: 118.6,
    roomInventory: ['客厅 53.2㎡', '厨房 12.4㎡', '卧室 18.2㎡', '卫生间 6.1㎡', '卧室 16.8㎡'],
    spatialNarrative: narrative,
    inputLabel: '1F 平面效果图 · nano-banana',
    ...overrides,
  };
}

describe('完整房屋图提示词', () => {
  it('一层方案把单层、楼层数、占地与面积放在最高优先级', () => {
    const prompt = buildHouseRenderPrompt(input());
    expect(prompt).toContain('当前方案共 1 层');
    expect(prompt).toContain('单层住宅（只有 1F）');
    expect(prompt).toContain('严禁出现 2 层及以上');
    expect(prompt).toContain('公寓楼');
    expect(prompt).toContain('面宽约 12.24 m、进深约 10.24 m');
    expect(prompt).toContain('建筑占地约 125.3㎡');
    expect(prompt).toContain('当前楼层室内净面积合计约 118.6㎡');
    expect(prompt).toContain('共 5 个室内空间');
    expect(prompt).toContain('客厅 53.2㎡');
    expect(prompt).toContain('檐口高度约 3.3–4.5 m');
    expect(prompt).toContain('画面中只能看到 1 层外墙和 1 个屋顶');
  });

  it('单层提示词不再出现“各楼层”这类多层暗示，并要求脱离俯视构图', () => {
    const prompt = buildHouseRenderPrompt(input());
    expect(prompt).not.toContain('各楼层');
    expect(prompt).toContain('输出不得保留俯视视角、平面构图');
    expect(prompt).toContain('建筑外观效果图（不是俯视图、不是户型图）');
  });

  it('多层方案按实际楼层数生成，不误套单层约束', () => {
    const prompt = buildHouseRenderPrompt(input({ floors: 2, floorLabel: '1F' }));
    expect(prompt).toContain('当前方案共 2 层');
    expect(prompt).toContain('整栋建筑必须正好 2 层');
    expect(prompt).toContain('各楼层窗墙关系');
    expect(prompt).not.toContain('这是单层住宅');
    expect(prompt).not.toContain('严禁出现 2 层及以上');
  });
});
