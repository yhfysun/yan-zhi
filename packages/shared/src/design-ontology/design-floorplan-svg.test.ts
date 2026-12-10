import { describe, expect, it } from 'vitest';
import {
  floorplanInputFromSvg,
  parseFloorplanSvg,
  svgRoomsToRoomGraph,
} from './design-floorplan-svg';
import { validateDesignFloorplanInput } from './design-floorplan-library';
import { roomGraphToJiangxiPlanInput, validateDesignRoomGraph } from './design-room-graph';
import { solveDesignPlan } from './design-plan-solver';
import { validateJiangxiRuralPlan } from './jiangxi-rules';

const SVG = `
<svg viewBox="0 0 1200 1050" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="1200" height="1050" fill="none" stroke="#000" />
  <rect id="room-living" data-kind="living" x="0" y="0" width="600" height="500" />
  <rect id="room-kitchen" data-kind="kitchen" data-name="厨房" x="600" y="0" width="400" height="300" />
  <rect id="room-bath" data-kind="bathroom" x="600" y="300" width="400" height="200" />
  <rect id="room-bed1" data-kind="bedroom" data-floor="2" x="0" y="500" width="600" height="400" />
  <text data-for="room-living">客厅</text>
</svg>
`;

describe('parseFloorplanSvg', () => {
  it('解析房间矩形、语义与尺寸', () => {
    const parse = parseFloorplanSvg(SVG, { scaleMmPerUnit: 10 });
    expect(parse.rooms).toHaveLength(4);
    expect(parse.rooms[0]).toMatchObject({ id: 'room-living', kind: 'living', name: '客厅' });
    expect(parse.rooms[0].floor).toBeUndefined();
    expect(parse.rooms[1]).toMatchObject({ id: 'room-kitchen', kind: 'kitchen', name: '厨房' });
    expect(parse.rooms[3]).toMatchObject({ id: 'room-bed1', kind: 'bedroom', floor: 2 });
    expect(parse.widthMm).toBe(10000); // 最右：厨房/卫生间 x=600+400
    expect(parse.depthMm).toBe(9000); // 最下：卧室 y=500+400
    expect(parse.floors).toBe(2);
    expect(parse.issues).toEqual([]);
  });

  it('跳过没有房间标记的矩形（图框、外包框）', () => {
    const parse = parseFloorplanSvg(SVG);
    expect(parse.rooms.some((room) => room.width === 1200 && room.height === 1050)).toBe(false);
  });

  it('无 data-kind 时按面积启发式并记入 issues', () => {
    const parse = parseFloorplanSvg('<svg><rect id="room-a" x="0" y="0" width="500" height="400" /></svg>');
    expect(parse.rooms[0].kind).toBe('living'); // 500*10 × 400*10 = 20㎡
    expect(parse.issues.some((item) => item.includes('启发式'))).toBe(true);
  });

  it('内嵌位图与 transform 分组给出明确 issue', () => {
    const withImage = parseFloorplanSvg('<svg><image href="a.png" /></svg>');
    expect(withImage.issues.some((item) => item.includes('<image>'))).toBe(true);

    const withTransform = parseFloorplanSvg('<svg><g transform="translate(10,10)"><rect id="room-a" width="10" height="10" /></g></svg>');
    expect(withTransform.issues.some((item) => item.includes('transform'))).toBe(true);
  });

  it('空内容与无房间矩形都拒绝', () => {
    expect(parseFloorplanSvg('').issues[0]).toContain('为空');
    expect(parseFloorplanSvg('<svg><rect width="10" height="10" /></svg>').issues
      .some((item) => item.includes('没有解析到房间矩形'))).toBe(true);
  });

  it('房间矩形缺宽高时记 issue 并跳过', () => {
    const parse = parseFloorplanSvg('<svg><rect id="room-a" x="0" y="0" /></svg>');
    expect(parse.rooms).toHaveLength(0);
    expect(parse.issues.some((item) => item.includes('缺少有效宽高'))).toBe(true);
  });
});

describe('svgRoomsToRoomGraph', () => {
  it('生成节点、面积与共边关系', () => {
    const parse = parseFloorplanSvg(SVG, { scaleMmPerUnit: 10 });
    const graph = svgRoomsToRoomGraph(parse);

    const living = graph.nodes.find((n) => n.id === 'room-living');
    expect(living?.targetAreaM2).toBe(30); // 6000×5000mm
    expect(graph.floors).toBe(2);

    // 客厅与厨房共边（x=600 处贴边）→ adjacent
    expect(graph.edges).toContainEqual({ from: 'room-living', to: 'room-kitchen', relation: 'adjacent' });
    // 厨房与卫生间共边 → adjacent（同类脏区）
    expect(graph.edges.some((e) => e.from === 'room-kitchen' && e.to === 'room-bath' && e.relation === 'adjacent')).toBe(true);
    // 卫生间与卧室同层才建关系；卧室在 2 层 → 不建
    expect(graph.edges.some((e) => e.from === 'room-bath' && e.to === 'room-bed1')).toBe(false);
  });

  it('脏净共边标为 separated 并带复核说明', () => {
    const parse = parseFloorplanSvg(
      '<svg><rect id="room-k" data-kind="kitchen" x="0" y="0" width="300" height="300" />'
      + '<rect id="room-b" data-kind="bedroom" x="300" y="0" width="400" height="300" /></svg>',
    );
    const graph = svgRoomsToRoomGraph(parse);
    const edge = graph.edges.find((e) => e.from === 'room-k' && e.to === 'room-b');
    expect(edge?.relation).toBe('separated');
    expect(edge?.note).toContain('脏净分区');
  });

  it('不共边的房间之间不建关系', () => {
    const parse = parseFloorplanSvg(
      '<svg><rect id="room-a" data-kind="living" x="0" y="0" width="300" height="300" />'
      + '<rect id="room-b" data-kind="bedroom" x="900" y="900" width="300" height="300" /></svg>',
    );
    expect(svgRoomsToRoomGraph(parse).edges).toEqual([]);
  });

  it('产出的关系图能通过结构校验', () => {
    const parse = parseFloorplanSvg(SVG);
    const { issues } = validateDesignRoomGraph(svgRoomsToRoomGraph(parse));
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('floorplanInputFromSvg', () => {
  it('生成可直接入库的请求体，并保留授权与预览', () => {
    const { input, issues } = floorplanInputFromSvg(SVG, {
      name: '示例户型',
      license: 'CC BY 4.0',
      reference: 'https://example.com/plan',
      tags: ['三居'],
    });
    expect(issues).toEqual([]);
    expect(input).toMatchObject({
      name: '示例户型',
      widthMm: 10000,
      depthMm: 9000,
      floors: 2,
      source: { kind: 'svg', license: 'CC BY 4.0', reference: 'https://example.com/plan' },
    });
    expect(String(input?.preview)).toContain('<svg');

    const { record, issues: recordIssues } = validateDesignFloorplanInput(input);
    expect(recordIssues).toEqual([]);
    expect(record?.graph.nodes).toHaveLength(4);
  });

  it('解析失败时返回 null，不产出半成品记录', () => {
    const { input, issues } = floorplanInputFromSvg('<svg></svg>', { name: 'x', license: '自绘' });
    expect(input).toBeNull();
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe('栅格识别输出 → 结构化 → 求解 → 江西复核（确定性链路）', () => {
  // 视觉模型被约束成"毫米单位、轴对齐、可带 data-floor"的 SVG；
  // 这条用例用一张贴近真实的双层户型矢量化输出，端到端验证栅格入库之后的全链路。
  const RASTER_SVG = `
    <svg xmlns="http://www.w3.org/2000/svg">
      <rect id="r-living"  data-kind="living"   data-floor="1" x="0"    y="0"    width="6000" height="3000" />
      <rect id="r-dining"  data-kind="dining"   data-floor="1" x="6000" y="0"    width="3000" height="3000" />
      <rect id="r-kitchen" data-kind="kitchen"  data-floor="1" x="9000" y="0"    width="3000" height="3000" />
      <rect id="r-stair"   data-kind="stair"    data-floor="1" x="0"    y="3000" width="3000" height="3000" />
      <rect id="r-bath"    data-kind="bathroom" data-floor="1" x="3000" y="3000" width="3000" height="3000" />
      <rect id="r-bed1"    data-kind="bedroom"  data-floor="2" x="0"    y="0"    width="6000" height="3000" />
      <rect id="r-bed2"    data-kind="bedroom"  data-floor="2" x="6000" y="0"    width="3000" height="3000" />
      <rect id="r-stair2"  data-kind="stair"    data-floor="2" x="0"    y="3000" width="3000" height="3000" />
      <rect id="r-terrace" data-kind="terrace"  data-floor="2" x="3000" y="3000" width="6000" height="3000" />
    </svg>`;

  it('解析出房间 data-kind / 面积 / 层数，且不绕过确定性解析器', () => {
    const parse = parseFloorplanSvg(RASTER_SVG, { scaleMmPerUnit: 1 });
    expect(parse.issues).toEqual([]);
    expect(parse.widthMm).toBe(12000);
    expect(parse.depthMm).toBe(6000);
    expect(parse.floors).toBe(2);
    expect(parse.rooms).toHaveLength(9);
    expect(parse.rooms.every((r) => r.kind)).toBe(true);
    expect(parse.rooms.filter((r) => r.floor === 2)).toHaveLength(4);
    // 客厅面积 6000×3000 = 18㎡
    const living = parse.rooms.find((r) => r.id === 'r-living');
    expect((living!.width * living!.height) / 1_000_000).toBeCloseTo(18, 3);
  });

  it('结构化关系图 → 求解：矩形在界内、无越界，且楼梯井跨层对齐', () => {
    const graph = svgRoomsToRoomGraph(parseFloorplanSvg(RASTER_SVG, { scaleMmPerUnit: 1 }));
    const { graph: validated } = validateDesignRoomGraph(graph);
    expect(validated).not.toBeNull();
    const solved = solveDesignPlan({
      graph: validated!,
      footprintWidthMm: 12000,
      footprintDepthMm: 6000,
    });
    expect(solved.rooms.length).toBeGreaterThan(0);
    for (const room of solved.rooms) {
      expect(room.xMm).toBeGreaterThanOrEqual(0);
      expect(room.yMm).toBeGreaterThanOrEqual(0);
      expect(room.xMm + room.widthMm).toBeLessThanOrEqual(12000);
      expect(room.yMm + room.depthMm).toBeLessThanOrEqual(6000);
      expect(room.widthMm).toBeGreaterThan(0);
      expect(room.depthMm).toBeGreaterThan(0);
    }
    // 两层都有房间
    expect(new Set(solved.rooms.map((r) => r.floor))).toEqual(new Set([1, 2]));
    // 楼梯井上下对齐到同一片矩形
    const stairs = solved.rooms.filter((r) => r.kind === 'stair');
    expect(stairs.length).toBeGreaterThanOrEqual(2);
    for (const s of stairs) {
      expect(s.xMm).toBe(stairs[0].xMm);
      expect(s.yMm).toBe(stairs[0].yMm);
      expect(s.widthMm).toBe(stairs[0].widthMm);
      expect(s.depthMm).toBe(stairs[0].depthMm);
    }
    // 任何非楼梯房间都不占用楼梯井
    const well = stairs[0];
    for (const room of solved.rooms) {
      if (room.kind === 'stair') continue;
      const overlap = room.xMm < well.xMm + well.widthMm
        && well.xMm < room.xMm + room.widthMm
        && room.yMm < well.yMm + well.depthMm
        && well.yMm < room.yMm + room.depthMm;
      expect(overlap).toBe(false);
    }
  });

  it('求解前关系图可投影进江西规则并产出复核结论', () => {
    const graph = svgRoomsToRoomGraph(parseFloorplanSvg(RASTER_SVG, { scaleMmPerUnit: 1 }));
    const { graph: validated } = validateDesignRoomGraph(graph);
    const planInput = roomGraphToJiangxiPlanInput(validated!, {
      landType: 'villageVacant',
      plotAreaM2: 72,
      buildingAreaM2: 72,
    });
    const review = validateJiangxiRuralPlan(planInput);
    expect(review.region).toBe('jiangxi');
    expect(Array.isArray(review.findings)).toBe(true);
    expect(typeof review.summary.errors).toBe('number');
    expect(typeof review.summary.warnings).toBe('number');
    expect(typeof review.summary.blocked).toBe('boolean');
  });
});
