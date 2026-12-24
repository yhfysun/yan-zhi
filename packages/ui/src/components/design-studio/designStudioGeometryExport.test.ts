import { describe, expect, it } from 'vitest';
import {
  buildDesignGeometryConditions,
  compactRoomLayoutPrompt,
  geometryRoomColor,
  squareDesignPlanSvg,
} from './designStudioGeometryExport';
import { maskGeneratedPlanPixels } from './designStudioGeometryComposite';

function sampleInput() {
  const walls: any[] = [
    { id: 'w1', floor: 'floor1', x1: 0, y1: 0, x2: 6000, y2: 0, thickness: 240, kind: 'external' },
  ];
  const rooms: any[] = [
    {
      id: 'room-kitchen',
      roomId: 'kitchen',
      name: '厨房',
      floor: 'floor1',
      polygon: [[0, 0], [3000, 0], [3000, 2000], [0, 2000]],
    },
    {
      id: 'room-bedroom',
      roomId: 'bedroom',
      name: '卧室',
      floor: 'floor1',
      polygon: [[3000, 0], [6000, 0], [6000, 2000], [3000, 2000]],
    },
  ];
  const openings: any[] = [
    { id: 'o1', wallId: 'w1', kind: 'window', center: 1500, width: 1200, code: 'C1' },
  ];
  const furniture: any[] = [
    {
      id: 'f1', name: '灶台', floor: 'floor1', kind: 'cabinet', shape: 'rect',
      x: 400, y: 400, w: 600, h: 700, height: 850, rotation: 0,
    },
  ];
  return { walls, rooms, openings, furniture };
}

describe('智造设计几何结构化导出', () => {
  it('输出房间/门窗/家具条件并保持 mask 颜色与房间一一对应', () => {
    const input = sampleInput();
    const conditions = buildDesignGeometryConditions({
      floor: 'floor1',
      floorLabel: '1F',
      storeyCount: 1,
      widthMm: 6000,
      depthMm: 2000,
      walls: input.walls,
      openings: input.openings,
      rooms: input.rooms,
      furniture: input.furniture,
    });
    expect(conditions).toMatchObject({
      schema: 'yanzhi.design.geometry',
      storey_count: 1,
      width_mm: 6000,
      depth_mm: 2000,
    });
    expect(conditions.rooms.map((room) => room.name)).toEqual(['厨房', '卧室']);
    expect(conditions.rooms[0].areaM2).toBe(6);
    expect(conditions.rooms[0].maskColor).toBe(geometryRoomColor(0));
    expect(conditions.rooms[1].maskColor).toBe(geometryRoomColor(1));
    expect(conditions.rooms[0].maskColor).not.toBe(conditions.rooms[1].maskColor);
    expect(conditions.openings[0]).toMatchObject({ code: 'C1', kind: 'window', span: { a: [900, 0], b: [2100, 0] } });
    expect(conditions.furniture[0]).toMatchObject({ id: 'f1', roomId: 'kitchen', rotation: 0 });
  });

  it('短提示词保留房间语义与方位', () => {
    expect(compactRoomLayoutPrompt([
      '厨房：6㎡，位于西北角（图面左上角）',
      '卧室：8㎡，位于东北角（图面右上角）',
    ])).toBe('厨房位于西北角；卧室位于东北角');
  });

  it('导出 PNG 适配方形画布只补白边、不改宽高比', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" width="2000" height="1250"><rect/></svg>';
    const out = squareDesignPlanSvg(svg);
    expect(out).toContain('viewBox="0 -300 1600 1600"');
    expect(out).toContain('width="1024"');
    expect(out).toContain('height="1024"');
    expect(out).toContain('<rect/>');
  });

  it('mask 合成只保留房间内的模型像素，外部回填白色', () => {
    const generated = new Uint8ClampedArray([
      10, 20, 30, 255,
      40, 50, 60, 255,
    ]);
    const mask = new Uint8ClampedArray([
      255, 255, 255, 255,
      0, 0, 0, 255,
    ]);
    const out = maskGeneratedPlanPixels(generated, mask, 2);
    expect(Array.from(out.slice(0, 4))).toEqual([10, 20, 30, 255]);
    expect(Array.from(out.slice(4, 8))).toEqual([255, 255, 255, 255]);
  });
});
