import { describe, expect, it } from 'vitest';
import {
  designRoomGraphJsonContract,
  roomGraphToJiangxiPlanInput,
  validateDesignRoomGraph,
} from './design-room-graph';

function baseGraph() {
  return {
    floors: 2,
    nodes: [
      { id: 'living', kind: 'living', name: '客厅', floor: 1, targetAreaM2: 24, orientation: 'south', daylight: 'double' },
      { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 9, daylight: 'single' },
      { id: 'bath', kind: 'bathroom', floor: 1, targetAreaM2: 5 },
      { id: 'stair', kind: 'stair', floor: 1, targetAreaM2: 6 },
      { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 15, orientation: 'south' },
    ],
    edges: [
      { from: 'living', to: 'kitchen', relation: 'adjacent' },
      { from: 'living', to: 'stair', relation: 'connected' },
      { from: 'kitchen', to: 'bath', relation: 'separated' },
    ],
    notes: ['老人房待定'],
  };
}

describe('validateDesignRoomGraph', () => {
  it('合法关系图无 error，且保留可选字段', () => {
    const { graph, issues } = validateDesignRoomGraph(baseGraph());
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(graph?.floors).toBe(2);
    expect(graph?.nodes).toHaveLength(5);
    expect(graph?.edges).toHaveLength(3);
    expect(graph?.notes).toEqual(['老人房待定']);
    expect(graph?.nodes[0]).toMatchObject({ id: 'living', kind: 'living', orientation: 'south', daylight: 'double' });
  });

  it('楼层数越界报 error', () => {
    expect(validateDesignRoomGraph({ ...baseGraph(), floors: 0 }).issues
      .some((i) => i.id === 'RG-FLOORS-01' && i.severity === 'error')).toBe(true);
    expect(validateDesignRoomGraph({ ...baseGraph(), floors: 9 }).issues
      .some((i) => i.id === 'RG-FLOORS-01')).toBe(true);
  });

  it('节点 id 重复、kind 非法、楼层越界都报 error', () => {
    const duplicated = validateDesignRoomGraph({
      floors: 1,
      nodes: [
        { id: 'a', kind: 'living', floor: 1 },
        { id: 'a', kind: 'bedroom', floor: 1 },
      ],
      edges: [],
    });
    expect(duplicated.issues.some((i) => i.id === 'RG-NODE-03')).toBe(true);

    const badKind = validateDesignRoomGraph({
      floors: 1,
      nodes: [{ id: 'a', kind: 'garage', floor: 1 }],
      edges: [],
    });
    expect(badKind.issues.some((i) => i.id === 'RG-NODE-04')).toBe(true);

    const badFloor = validateDesignRoomGraph({
      floors: 1,
      nodes: [{ id: 'a', kind: 'living', floor: 2 }],
      edges: [],
    });
    expect(badFloor.issues.some((i) => i.id === 'RG-NODE-05')).toBe(true);
  });

  it('关系引用不存在节点、自环、非法关系都报 error', () => {
    const missing = validateDesignRoomGraph({
      ...baseGraph(),
      edges: [{ from: 'living', to: 'ghost', relation: 'adjacent' }],
    });
    expect(missing.issues.some((i) => i.id === 'RG-EDGE-02')).toBe(true);

    const selfLoop = validateDesignRoomGraph({
      ...baseGraph(),
      edges: [{ from: 'living', to: 'living', relation: 'adjacent' }],
    });
    expect(selfLoop.issues.some((i) => i.id === 'RG-EDGE-03')).toBe(true);

    const badRelation = validateDesignRoomGraph({
      ...baseGraph(),
      edges: [{ from: 'living', to: 'kitchen', relation: 'overlap' }],
    });
    expect(badRelation.issues.some((i) => i.id === 'RG-EDGE-04')).toBe(true);
  });

  it('缺功能房间只给 warning，不阻断', () => {
    const { issues } = validateDesignRoomGraph({
      floors: 1,
      nodes: [{ id: 'store', kind: 'storage', floor: 1 }],
      edges: [],
    });
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(issues.map((i) => i.id)).toEqual(
      expect.arrayContaining(['RG-HINT-01', 'RG-HINT-02', 'RG-HINT-03', 'RG-HINT-04']),
    );
  });

  it('重复关系去重', () => {
    const { graph } = validateDesignRoomGraph({
      ...baseGraph(),
      edges: [
        { from: 'living', to: 'kitchen', relation: 'adjacent' },
        { from: 'kitchen', to: 'living', relation: 'adjacent' },
      ],
    });
    expect(graph?.edges).toHaveLength(1);
  });

  it('非对象输入返回格式错误', () => {
    expect(validateDesignRoomGraph(null).graph).toBeNull();
    expect(validateDesignRoomGraph('x').issues[0].id).toBe('RG-FORMAT-01');
  });
});

describe('roomGraphToJiangxiPlanInput', () => {
  it('映射房间与单面采光标记', () => {
    const { graph } = validateDesignRoomGraph(baseGraph());
    const input = roomGraphToJiangxiPlanInput(graph!, {
      landType: 'villageVacant',
      plotAreaM2: 120,
    });
    expect(input.site).toEqual({ landType: 'villageVacant', plotAreaM2: 120 });
    expect(input.rooms).toHaveLength(5);
    expect(input.rooms[0]).toEqual({
      id: 'living', kind: 'living', floor: 1, areaM2: 24, orientation: 'south', isSingleSideLight: false,
    });
    expect(input.rooms[1]).toMatchObject({ id: 'kitchen', isSingleSideLight: true });
    expect(input.rooms[2]).toEqual({ id: 'bath', kind: 'bathroom', floor: 1, areaM2: 5 });
  });
});

describe('designRoomGraphJsonContract', () => {
  it('契约文本包含全部房间类型', () => {
    const contract = designRoomGraphJsonContract();
    expect(contract).toContain('elderBedroom');
    expect(contract).toContain('separated');
    expect(JSON.parse(contract)).toBeTruthy();
    expect(contract).toContain('void');
  });
});

describe('竖向特征：挑空与楼梯井提示', () => {
  it('保留节点上的 void 标记', () => {
    const { graph } = validateDesignRoomGraph({
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', floor: 1, targetAreaM2: 24, void: true },
        { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 15 },
      ],
      edges: [],
    });
    expect(graph?.nodes.find((n) => n.id === 'living')?.void).toBe(true);
    expect(graph?.nodes.find((n) => n.id === 'bed1')?.void).toBeUndefined();
  });

  it('多层各有楼梯时提示楼梯井对齐，存在挑空时提示', () => {
    const { issues } = validateDesignRoomGraph({
      floors: 3,
      nodes: [
        { id: 'stair1', kind: 'stair', floor: 1 },
        { id: 'stair2', kind: 'stair', floor: 2 },
        { id: 'living', kind: 'living', floor: 1, void: true },
      ],
      edges: [],
    });
    expect(issues.some((i) => i.id === 'RG-HINT-06')).toBe(true);
    expect(issues.some((i) => i.id === 'RG-HINT-07')).toBe(true);
  });
});
