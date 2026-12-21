import { describe, expect, it } from 'vitest';
import { parseFloorplanSvg, svgRoomsToRoomGraph, floorplanInputFromSvg } from '@yan-zhi/shared';
import {
  guardRasterSvg,
  rasterJsonToSvg,
  unwrapModelSvg,
} from '../src/services/design-raster-svg.js';

describe('unwrapModelSvg（剥大模型脏外壳）', () => {
  it('纯 SVG 原样透传', () => {
    const svg = '<svg><rect data-kind="living" x="0" y="0" width="100" height="100"/></svg>';
    expect(unwrapModelSvg(svg)).toBe(svg);
  });

  it('去掉 ```svg / ``` 代码围栏', () => {
    const wrapped = '```svg\n<svg><rect x="0" y="0" width="10" height="10"/></svg>\n```';
    const out = unwrapModelSvg(wrapped);
    expect(out).toBe('<svg><rect x="0" y="0" width="10" height="10"/></svg>');
    expect(out).not.toContain('```');
  });

  it('去掉 ```json 围栏与首尾空白', () => {
    const wrapped = '```json\n<svg></svg>\n```';
    expect(unwrapModelSvg(wrapped)).toBe('<svg></svg>');
  });

  it('剥离 <?xml?> 声明与 <!DOCTYPE>', () => {
    const decl = '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">\n<svg><rect/></svg>';
    const out = unwrapModelSvg(decl);
    expect(out).not.toContain('<?xml');
    expect(out).not.toContain('DOCTYPE');
    expect(out).toContain('<svg><rect/></svg>');
  });

  it('非字符串 → 空串', () => {
    expect(unwrapModelSvg(undefined)).toBe('');
    expect(unwrapModelSvg(123)).toBe('');
    expect(unwrapModelSvg(null)).toBe('');
  });
});

describe('guardRasterSvg（入库前护栏，绝不绕过确定性解析器）', () => {
  it('合法含 <rect> 的 SVG 放行', () => {
    const guard = guardRasterSvg('<svg><rect data-kind="bedroom" x="0" y="0" width="3000" height="4000"/></svg>');
    expect(guard.ok).toBe(true);
    expect(guard.message).toBe('');
  });

  it('空内容拒绝', () => {
    expect(guardRasterSvg('   ').ok).toBe(false);
  });

  it('内嵌位图 <image> 拒绝', () => {
    const guard = guardRasterSvg('<svg><image href="data:image/png;base64,AAA"/><rect/></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('位图');
  });

  it('带 transform 的分组拒绝', () => {
    const guard = guardRasterSvg('<svg><g transform="translate(1 2)"><rect/></g></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('transform');
  });

  it('没有任何房间矩形拒绝', () => {
    const guard = guardRasterSvg('<svg><path d="M0 0 L1 1"/></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('矩形');
  });

  it('拆壳后再校验：围栏内藏位图仍被拒', () => {
    const wrapped = '```svg\n<svg><image href="x.png"/><rect/></svg>\n```';
    const guard = guardRasterSvg(unwrapModelSvg(wrapped));
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('位图');
  });

  it('拆壳后再校验：围栏内合法矩形通过', () => {
    const wrapped = '```svg\n<svg><rect x="0" y="0" width="100" height="100"/></svg>\n```';
    expect(guardRasterSvg(unwrapModelSvg(wrapped)).ok).toBe(true);
  });
});

describe('真实模型脏输出 → 剥壳 → 确定性解析器（串接，不绕过解析器）', () => {
  // 模拟视觉模型真实会吐的脏输出：```svg 代码围栏 + <?xml?> 声明 + 多层 data-floor，
  // 单位 1=mm 量级（房间尺寸控制在 ≤6m 开间以免触发江西开间 error）。
  const dirty = [
    '```svg',
    '<?xml version="1.0"?>',
    '<svg viewBox="0 0 11000 9000" xmlns="http://www.w3.org/2000/svg">',
    '  <rect x="0" y="0" width="11000" height="9000" fill="none" stroke="#000"/>',
    '  <rect id="room-living" data-kind="living" x="0" y="0" width="4500" height="5000"/>',
    '  <rect id="room-kitchen" data-kind="kitchen" x="4500" y="0" width="3500" height="3000"/>',
    '  <rect id="room-bath" data-kind="bathroom" x="4500" y="3000" width="3500" height="2000"/>',
    '  <rect id="room-stair" data-kind="stair" x="8000" y="0" width="1500" height="2500"/>',
    '  <rect id="room-bed" data-kind="bedroom" data-floor="2" x="0" y="5000" width="4500" height="4000"/>',
    '  <rect id="room-stair2" data-kind="stair" data-floor="2" x="8000" y="0" width="1500" height="2500"/>',
    '</svg>',
    '```',
  ].join('\n');

  it('脏围栏输出剥壳后通过入库护栏，并交给解析器解析出多层 data-kind', () => {
    const svg = unwrapModelSvg(dirty);
    expect(svg).not.toContain('```');
    expect(svg).not.toContain('<?xml');
    const guard = guardRasterSvg(svg);
    expect(guard.ok).toBe(true);

    const parse = parseFloorplanSvg(svg, { scaleMmPerUnit: 1 });
    expect(parse.rooms.length).toBeGreaterThanOrEqual(6);
    expect(parse.floors).toBe(2);
    const kinds = new Set(parse.rooms.map((r) => r.kind));
    expect(kinds.has('living')).toBe(true);
    expect(kinds.has('stair')).toBe(true);
    // 没有绕过解析器：房间几何由确定性解析器产出，含 id/kind/尺寸
    const living = parse.rooms.find((r) => r.kind === 'living');
    expect(living?.width).toBe(4500);
  });

  it('剥壳后的脏输出仍可投影为可入库的结构化关系图', () => {
    const svg = unwrapModelSvg(dirty);
    const graph = svgRoomsToRoomGraph(parseFloorplanSvg(svg, { scaleMmPerUnit: 1 }));
    expect(graph.nodes.length).toBeGreaterThanOrEqual(6);
    const built = floorplanInputFromSvg(svg, { name: '栅格识别', license: '自绘', scaleMmPerUnit: 1 });
    expect(built.input).not.toBeNull();
    expect(built.issues.filter((i) => /越界|非法/.test(i))).toEqual([]);
  });

  it('脏输出里藏位图 → 在入库护栏处拒绝，绝不进入解析器', () => {
    const withBitmap = '```svg\n<svg><image href="data:image/png;base64,AA"/><rect data-kind="living" x="0" y="0" width="3000" height="4000"/></svg>\n```';
    const svg = unwrapModelSvg(withBitmap);
    const guard = guardRasterSvg(svg);
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('位图');
  });
});

describe('rasterJsonToSvg（弱视觉模型适配）', () => {
  const roomsJson = {
    floors: [{
      floor: 1,
      width: 1000,
      depth: 800,
      rooms: [
        { name: '客厅', kind: 'living', x: 0, y: 0, w: 550, h: 420 },
        { name: '主卧', kind: '卧室', x: 0, y: 420, w: 400, h: 380 },
        { name: '阳台', kind: 'terrace', x: 800, y: 420, w: 200, h: 380 },
      ],
    }],
  };

  it('把归一化房间 JSON 转成毫米 SVG，并交给现有确定性解析器', () => {
    const result = rasterJsonToSvg(roomsJson, 1);
    expect(result).not.toBeNull();
    expect(result!.svg).toContain('data-kind="living"');
    expect(result!.svg).toContain('data-name="客厅"');
    expect(result!.svg).toContain('data-floor="1"');
    const parse = parseFloorplanSvg(result!.svg, { scaleMmPerUnit: 1 });
    expect(parse.rooms).toHaveLength(3);
    expect(parse.widthMm).toBe(12000);
    expect(parse.depthMm).toBe(9600);
    expect(parse.issues.filter((item) => /启发式/.test(item))).toEqual([]);
  });

  it('兼容顶层 rooms、w/h 简写和未知 kind，并对重叠给出提示', () => {
    const result = rasterJsonToSvg({
      width: 1000,
      depth: 600,
      rooms: [
        { name: '书房', kind: 'study', x: 0, y: 0, w: 600, h: 600 },
        { name: '未知空间', kind: 'other', x: 300, y: 0, w: 500, h: 600 },
      ],
    }, 1);
    expect(result).not.toBeNull();
    expect(result!.svg).toContain('data-kind="storage"');
    expect(result!.warnings.join('')).toContain('重叠');
  });

  it('空房间或非法模型输出返回 null，不伪造结果', () => {
    expect(rasterJsonToSvg({ floors: [{ rooms: [] }] })).toBeNull();
    expect(rasterJsonToSvg({ svg: { rooms: [] } })).toBeNull();
    expect(rasterJsonToSvg(null)).toBeNull();
  });
});
