import { describe, expect, it } from 'vitest';
import {
  matchesDesignFloorplanQuery,
  validateDesignFloorplanInput,
} from './design-floorplan-library';

function baseInput() {
  return {
    name: '赣南三居带前院',
    widthMm: 12000,
    depthMm: 10500,
    floors: 2,
    tags: ['三居', '前院'],
    source: { kind: 'manual', license: '自绘', author: '设计组' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', floor: 1, targetAreaM2: 24 },
        { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 15 },
      ],
      edges: [{ from: 'living', to: 'bed1', relation: 'connected' }],
    },
  };
}

describe('validateDesignFloorplanInput', () => {
  it('合法记录归一化并生成 id', () => {
    const { record, issues } = validateDesignFloorplanInput(baseInput(), 1000);
    expect(issues).toEqual([]);
    expect(record?.id).toMatch(/^fp_/);
    expect(record?.tags).toEqual(['三居', '前院']);
    expect(record?.source).toEqual({ kind: 'manual', license: '自绘', author: '设计组' });
    expect(record?.createdAt).toBe(1000);
    expect(record?.updatedAt).toBe(1000);
    expect(record?.graph.nodes).toHaveLength(2);
  });

  it('缺授权字段报错（来源授权必须登记）', () => {
    const input = baseInput();
    (input.source as Record<string, unknown>).license = '';
    const { record, issues } = validateDesignFloorplanInput(input);
    expect(record).toBeNull();
    expect(issues.some((item) => item.includes('source.license'))).toBe(true);
  });

  it('尺寸非法、名称为空都报错', () => {
    const { issues } = validateDesignFloorplanInput({ ...baseInput(), name: ' ', widthMm: 0 });
    expect(issues.some((item) => item.includes('name'))).toBe(true);
    expect(issues.some((item) => item.includes('widthMm'))).toBe(true);
  });

  it('关系图有 error 时并入 issues 并拒绝入库', () => {
    const input = baseInput();
    (input.graph as Record<string, unknown>).edges = [{ from: 'living', to: 'ghost', relation: 'adjacent' }];
    const { record, issues } = validateDesignFloorplanInput(input);
    expect(record).toBeNull();
    expect(issues.some((item) => item.startsWith('graph:'))).toBe(true);
  });

  it('标签去重且忽略空标签', () => {
    const { record } = validateDesignFloorplanInput({ ...baseInput(), tags: ['三居', '三居', '  ', '前院'] });
    expect(record?.tags).toEqual(['三居', '前院']);
  });

  it('非对象请求体报错', () => {
    expect(validateDesignFloorplanInput(null).record).toBeNull();
  });
});

describe('matchesDesignFloorplanQuery', () => {
  const record = validateDesignFloorplanInput(baseInput(), 1000).record!;

  it('无条件时命中', () => {
    expect(matchesDesignFloorplanQuery(record, {})).toBe(true);
  });

  it('关键词匹配名称与标签，不区分大小写', () => {
    expect(matchesDesignFloorplanQuery(record, { keyword: '三居' })).toBe(true);
    expect(matchesDesignFloorplanQuery(record, { keyword: '赣南' })).toBe(true);
    expect(matchesDesignFloorplanQuery(record, { keyword: '四合院' })).toBe(false);
  });

  it('尺寸区间过滤', () => {
    expect(matchesDesignFloorplanQuery(record, { minWidthMm: 11000, maxWidthMm: 13000 })).toBe(true);
    expect(matchesDesignFloorplanQuery(record, { minWidthMm: 13000 })).toBe(false);
    expect(matchesDesignFloorplanQuery(record, { maxDepthMm: 9000 })).toBe(false);
  });

  it('层数与标签必须全部命中', () => {
    expect(matchesDesignFloorplanQuery(record, { floors: 2 })).toBe(true);
    expect(matchesDesignFloorplanQuery(record, { floors: 3 })).toBe(false);
    expect(matchesDesignFloorplanQuery(record, { tags: ['三居', '前院'] })).toBe(true);
    expect(matchesDesignFloorplanQuery(record, { tags: ['三居', '后院'] })).toBe(false);
  });
});
