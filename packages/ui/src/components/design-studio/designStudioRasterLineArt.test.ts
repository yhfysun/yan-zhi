import { describe, expect, it } from 'vitest';
import type { DesignSvgRoomRect } from '@yan-zhi/shared';
import {
  buildRasterLineArtFloors,
  rasterRectsToSolvedRooms,
} from './designStudioRasterLineArt';

const RECTS: DesignSvgRoomRect[] = [
  { id: 'living', kind: 'living', name: '客厅', x: 0, y: 0, width: 6000, height: 4000, floor: 1 },
  { id: 'bedroom', kind: 'bedroom', name: '卧室', x: 6000, y: 0, width: 5000, height: 4000, floor: 1 },
  { id: 'study', kind: 'bedroom', name: '书房', x: 0, y: 0, width: 5000, height: 5000, floor: 2 },
];

describe('图片转 2D 线稿投影', () => {
  it('保留原图房间坐标与楼层，不重新做南北排布', () => {
    const rooms = rasterRectsToSolvedRooms(RECTS, 1);
    expect(rooms).toHaveLength(3);
    expect(rooms[0]).toMatchObject({
      id: 'living',
      floor: 1,
      xMm: 0,
      yMm: 0,
      widthMm: 6000,
      depthMm: 4000,
      areaM2: 24,
    });
    expect(rooms[1].xMm).toBe(6000);
    expect(rooms[2].floor).toBe(2);
  });

  it('每层生成可直接预览的 2D 线稿 SVG，含墙、门窗与房间名', () => {
    const floors = buildRasterLineArtFloors(rasterRectsToSolvedRooms(RECTS, 1));
    expect(floors.map((item) => item.floor)).toEqual([1, 2]);
    expect(floors[0].widthMm).toBe(11000);
    expect(floors[0].depthMm).toBe(4000);
    expect(floors[0].svg).toContain('<svg');
    expect(floors[0].svg).toContain('stroke="#111827"');
    expect(floors[0].svg).toContain('客厅');
    expect(floors[0].svg).toContain('24.0㎡');
    expect(floors[1].svg).toContain('书房');
  });

  it('空识别结果返回空映射，不伪造房间', () => {
    expect(rasterRectsToSolvedRooms([], 1)).toEqual([]);
    expect(buildRasterLineArtFloors([])).toEqual([]);
  });
});
