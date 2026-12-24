import { describe, expect, it } from 'vitest';
import { buildPlanSpatialNarrative } from './designStudioPlanNarrative';
import type { PlanFurniture, PlanOpening, PlanRoom, PlanWall } from './designStudioGeometry';

const walls: PlanWall[] = [
  { id: 'south', floor: 'floor1', x1: 0, y1: 0, x2: 10000, y2: 0, thickness: 240, kind: 'external' },
  { id: 'north', floor: 'floor1', x1: 0, y1: 8000, x2: 10000, y2: 8000, thickness: 240, kind: 'external' },
  { id: 'west', floor: 'floor1', x1: 0, y1: 0, x2: 0, y2: 8000, thickness: 240, kind: 'external' },
  { id: 'east', floor: 'floor1', x1: 10000, y1: 0, x2: 10000, y2: 8000, thickness: 240, kind: 'external' },
  { id: 'inner', floor: 'floor1', x1: 5000, y1: 3000, x2: 5000, y2: 8000, thickness: 120, kind: 'internal' },
];

const rooms: PlanRoom[] = [
  { id: 'kitchen', roomId: 'kitchen', name: '厨房', floor: 'floor1', polygon: [[0, 5500], [4000, 5500], [4000, 8000], [0, 8000]] },
  { id: 'bed-north', roomId: 'bed', name: '卧室', floor: 'floor1', polygon: [[6000, 5500], [10000, 5500], [10000, 8000], [6000, 8000]] },
  { id: 'bath', roomId: 'bath', name: '卫生间', floor: 'floor1', polygon: [[0, 3500], [3000, 3500], [3000, 5000], [0, 5000]] },
  { id: 'bed-south', roomId: 'bed', name: '卧室', floor: 'floor1', polygon: [[0, 0], [4000, 0], [4000, 2500], [0, 2500]] },
  { id: 'living', roomId: 'living', name: '客厅', floor: 'floor1', polygon: [[5000, 0], [10000, 0], [10000, 5000], [5000, 5000]] },
];

const openings: PlanOpening[] = [
  { id: 'entry', wallId: 'south', kind: 'door', center: 5000, width: 1600, double: true },
  { id: 'inner-door', wallId: 'inner', kind: 'door', center: 1000, width: 900 },
];

const furniture: PlanFurniture[] = [
  {
    id: 'bed', name: '床', floor: 'floor1', kind: 'bed', shape: 'rect',
    x: 6200, y: 6900, w: 1800, h: 2000, height: 450, rotation: 90,
  },
  {
    id: 'sofa', name: '沙发', floor: 'floor1', kind: 'seating', shape: 'rect',
    x: 5200, y: 300, w: 2200, h: 900, height: 760,
  },
];

describe('平面方位文字描述', () => {
  it('按图面方位逐间描述房间位置，并保留重名房间', () => {
    const narrative = buildPlanSpatialNarrative({ rooms, walls, openings, furniture });
    const kitchen = narrative.roomLines.find((line) => line.startsWith('厨房：'));
    const bathroom = narrative.roomLines.find((line) => line.startsWith('卫生间：'));
    const living = narrative.roomLines.find((line) => line.startsWith('客厅：'));
    expect(kitchen).toContain('西北角（图面左上角）');
    expect(bathroom).toContain('西侧中部（图面左侧居中）');
    expect(living).toContain('东南角（图面右下角）');
    expect(narrative.roomLines.filter((line) => line.startsWith('卧室：'))).toHaveLength(2);
    expect(narrative.roomLines.join('')).toContain('东北角（图面右上角）');
    expect(narrative.roomLines.join('')).toContain('西南角（图面左下角）');
  });

  it('描述外门所在墙面与图面位置，不把内门当出入口', () => {
    const narrative = buildPlanSpatialNarrative({ rooms, walls, openings, furniture });
    expect(narrative.entranceLine).toContain('主入口（双开门）位于南墙中部（图面下方）');
    expect(narrative.entranceLine).not.toContain('inner');
  });

  it('把家具映射到所在房间内的相对方位，供模型逐件核对', () => {
    const narrative = buildPlanSpatialNarrative({ rooms, walls, openings, furniture });
    const bed = narrative.furnitureLines.find((line) => line.startsWith('床：'));
    const sofa = narrative.furnitureLines.find((line) => line.startsWith('沙发：'));
    expect(bed).toContain('位于卧室西北角（图面左上角）');
    expect(bed).toContain('平面旋转 90°');
    expect(sofa).toContain('位于客厅');
  });

  it('完整文本包含方位基准与数量约束，可直接注入提示词', () => {
    const narrative = buildPlanSpatialNarrative({ rooms, walls, openings, furniture });
    expect(narrative.text).toContain('图面上方为北、下方为南、左侧为西、右侧为东');
    expect(narrative.text).toContain('不得增减、合并、改名或调换位置');
    expect(narrative.text).toContain('家具与设备位置');
    expect(narrative.roomText).not.toContain('家具与设备位置');
  });

  it('空平面不生成虚假方位描述', () => {
    const narrative = buildPlanSpatialNarrative({ rooms: [], walls, openings, furniture });
    expect(narrative.text).toBe('');
    expect(narrative.roomText).toBe('');
  });
});
