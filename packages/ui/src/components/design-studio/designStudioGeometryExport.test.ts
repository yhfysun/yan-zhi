import { describe, expect, it } from 'vitest';
import {
  buildDesignGeometryConditions,
  buildDesignRenderPromptJson,
  geometryRoomColor,
} from './designStudioGeometryExport';
import { buildDesignGeometryPayload, maskGeneratedPlanPixels } from './designStudioGeometryComposite';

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
    expect(conditions.furniture[0]).toMatchObject({
      id: 'f1',
      roomId: 'kitchen',
      rotation: 0,
      center: [700, 750],
      w: 600,
      h: 700,
      height: 850,
    });
  });

  it('路径 B 载荷包含无文字线稿 SVG、类别 mask PNG 与结构化条件 JSON', () => {
    const input = sampleInput();
    const conditions = buildDesignGeometryConditions({
      floor: 'floor1',
      floorLabel: '1F 首层',
      storeyCount: 1,
      widthMm: 6000,
      depthMm: 2000,
      walls: input.walls,
      openings: input.openings,
      rooms: input.rooms,
      furniture: input.furniture,
    });
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const payload = buildDesignGeometryPayload({
      lineworkSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="M0 0"/></svg>',
      cleanPlanSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><text>卧室</text><rect/></svg>',
      cleanLineArtDataUrl: png,
      overlayDataUrl: png,
      wallMaskDataUrl: png,
      openingMaskDataUrl: png,
      roomMaskDataUrl: png,
      contourMaskDataUrl: png,
      furnitureMaskDataUrl: png,
      roomMaskPalette: { kitchen: '#ff3b30', bedroom: '#34c759' },
      conditions,
    });
    expect(payload.schema).toBe('yanzhi.design.geometry');
    expect(payload.conditions).toMatchObject({ storey_count: 1, width_mm: 6000, depth_mm: 2000 });
    expect(payload.conditions.rooms).toHaveLength(2);
    expect(payload.conditions.openings[0]).toMatchObject({ code: 'C1' });
    expect(payload.conditions.furniture[0].center).toEqual([700, 750]);
    expect(payload.assets.linework_svg).not.toContain('<text');
    expect(payload.assets.plan_svg).toContain('<text>卧室</text>');
    expect(payload.assets.wall_mask_png).toMatch(/^data:image\/png;base64,/);
    expect(payload.assets.opening_mask_png).toMatch(/^data:image\/png;base64,/);
    expect(payload.assets.room_mask_png).toMatch(/^data:image\/png;base64,/);
    expect(payload.assets.room_mask_palette).toEqual({ kitchen: '#ff3b30', bedroom: '#34c759' });
  });

  it('平面效果图提示词整段是合法 JSON，含房间/门窗/家具与门扇规则', () => {
    const input = sampleInput();
    const conditions = buildDesignGeometryConditions({
      floor: 'floor1',
      floorLabel: '1F 首层',
      storeyCount: 1,
      widthMm: 6000,
      depthMm: 2000,
      walls: input.walls,
      openings: [
        ...input.openings,
        { id: 'door1', wallId: 'w1', kind: 'door', center: 4000, width: 900, code: 'M1', double: false, swing: 1 },
      ],
      rooms: input.rooms,
      furniture: input.furniture,
    });
    const prompt = buildDesignRenderPromptJson(conditions);
    expect(prompt.startsWith('{') && prompt.endsWith('}')).toBe(true);
    const parsed = JSON.parse(prompt);
    expect(parsed.schema).toBe('yanzhi.design.render_request');
    expect(parsed.storey_count).toBe(1);
    expect(parsed.rooms[0]).toMatchObject({ name: '厨房', area_m2: 6, center: [1500, 1000] });
    expect(parsed.openings.find((item: any) => item.code === 'M1')).toMatchObject({
      kind: 'door',
      width: 900,
      double: false,
      swing: 1,
    });
    expect(parsed.furniture[0]).toMatchObject({
      name: '灶台',
      size_mm: { width: 600, depth: 700, height: 850 },
      center: [700, 750],
    });
    expect(parsed.door_rendering.lock).toContain('门锁与把手只放在门扇自由端');
  });

  it('提示词明确房间总数、床位数量、家具上下左右定位与房间四边距离', () => {
    const input = sampleInput();
    input.furniture = [
      ...input.furniture,
      {
        id: 'round-table',
        name: '圆餐桌',
        floor: 'floor1',
        kind: 'table',
        shape: 'circle',
        x: 5600,
        y: 1600,
        w: 700,
        h: 700,
        height: 750,
        rotation: 0,
      },
      {
        id: 'bed',
        name: '床',
        floor: 'floor1',
        kind: 'bed',
        shape: 'rect',
        x: 3300,
        y: 200,
        w: 1800,
        h: 2000,
        height: 550,
        rotation: 0,
      },
    ];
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
    const parsed = JSON.parse(buildDesignRenderPromptJson(conditions));
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.room_count).toBe(2);
    expect(parsed.layout_lock).toMatchObject({ room_count: 2, bed_count: 1 });
    expect(parsed.layout_lock.beds).toContain('床的总数必须严格等于 1');
    expect(parsed.rooms[0]).toMatchObject({
      id: 'kitchen',
      ref: 'R1',
      shape: '矩形独立房间',
      bounds_mm: { left: 0, right: 3000, bottom: 0, top: 2000 },
    });
    expect(parsed.rooms[1].furniture).toContain('圆餐桌(table)');
    expect(parsed.coordinate_system.image_direction).toContain('图面上方=北/上');
    const table = parsed.furniture.find((item: any) => item.name === '圆餐桌');
    expect(table).toMatchObject({
      room_ref: 'R2',
      room_name: '卧室',
      position_in_room: '上方偏右',
      center: [5600, 1600],
    });
    expect(table.distance_to_room_edges_mm).toEqual({ left: 2250, right: 50, bottom: 1250, top: 50 });
    expect(parsed.constraints.join('\n')).toContain('圆桌必须保持圆形并留在所属房间');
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

  it('彩色房间 mask 按最大通道完整保留，不把模型画面洗白', () => {
    const generated = new Uint8ClampedArray([
      10, 20, 30, 255,
      40, 50, 60, 255,
    ]);
    const coloredMask = new Uint8ClampedArray([
      255, 59, 48, 255,
      10, 132, 255, 255,
    ]);
    const out = maskGeneratedPlanPixels(generated, coloredMask, 2);
    expect(Array.from(out.slice(0, 4))).toEqual([10, 20, 30, 255]);
    expect(Array.from(out.slice(4, 8))).toEqual([40, 50, 60, 255]);
  });
});
