import { describe, expect, it } from 'vitest';
import {
  isRecommendedDesignFloorplan,
  isTrendingDesignFloorplan,
  matchDesignFloorplans,
} from './design-floorplan-matching';
import { validateDesignFloorplanInput } from './design-floorplan-library';
import type { DesignFloorplanRecord } from './design-floorplan-library';

function floorplanInput(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    widthMm: 12000,
    depthMm: 10500,
    floors: 2,
    tags: ['三居', '前院'],
    source: { kind: 'manual', license: '自绘', author: '设计组' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', floor: 1 },
        { id: 'bed1', kind: 'bedroom', floor: 2 },
        { id: 'kitchen', kind: 'kitchen', floor: 1 },
        { id: 'bath', kind: 'bathroom', floor: 1 },
      ],
      edges: [{ from: 'living', to: 'bed1', relation: 'connected' }],
    },
    ...overrides,
  };
}

function record(id: string, overrides: Record<string, unknown> = {}): DesignFloorplanRecord {
  const { record } = validateDesignFloorplanInput(floorplanInput(id, overrides), 1000);
  return record!;
}

describe('户型推荐与需求匹配', () => {
  it('按标签识别推荐图纸与网红案例', () => {
    const recommended = record('recommended', { tags: ['推荐', '三居'] });
    const trending = record('trending', { tags: ['网红案例', '新中式'] });

    expect(isRecommendedDesignFloorplan(recommended)).toBe(true);
    expect(isTrendingDesignFloorplan(trending)).toBe(true);
    expect(isRecommendedDesignFloorplan(trending)).toBe(false);
    expect(isTrendingDesignFloorplan(recommended)).toBe(false);
  });

  it('硬条件过滤后按层数、标签和房间覆盖度排序', () => {
    const good = record('good', { tags: ['三居', '前院', '老人房'] });
    const partial = record('partial', {
      graph: {
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1 },
          { id: 'bed1', kind: 'bedroom', floor: 2 },
        ],
        edges: [{ from: 'living', to: 'bed1', relation: 'connected' }],
      },
    });
    const wrongFloor = record('wrong-floor', { floors: 3 });
    (wrongFloor.graph as { floors: number }).floors = 3;

    const matches = matchDesignFloorplans([wrongFloor, partial, good], {
      floors: 2,
      minWidthMm: 11000,
      maxWidthMm: 13000,
      tags: ['三居', '前院'],
      requiredRoomKinds: ['living', 'bedroom', 'kitchen', 'bathroom'],
    });

    expect(matches.map((item) => item.record.id)).toEqual(['good', 'partial']);
    expect(matches[0].gaps).toEqual([]);
    expect(matches[0].score).toBeGreaterThan(matches[1].score);
    expect(matches[1].gaps.join('')).toContain('kitchen');
  });

  it('推荐和网红案例标签参与匹配加分', () => {
    const normal = record('normal');
    const featured = record('featured', { tags: ['三居', '前院', '推荐', '网红案例'] });

    const matches = matchDesignFloorplans([normal, featured], {
      floors: 2,
      tags: ['三居', '前院'],
    });

    expect(matches[0].record.id).toBe('featured');
    expect(matches[0].score).toBeGreaterThan(matches[1].score);
  });
});
