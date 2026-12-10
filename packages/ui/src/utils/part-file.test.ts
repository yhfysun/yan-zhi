import { describe, expect, it } from 'vitest';
import { collectParts, parsePartMarker, type PartFile } from './part-file';

const PART: PartFile = {
  version: 1,
  geometryOnly: true,
  name: '法兰盘',
  units: 'mm',
  partCount: 1,
  partFile: '/ws/法兰盘_ab12cd34.ypart.json',
  outputs: {
    glb: '/ws/法兰盘_ab12cd34.glb',
    svg: '/ws/法兰盘_ab12cd34.svg',
  },
  parts: [
    {
      name: 'flange',
      boundingBox: { min: [-60, -40, -6], max: [60, 40, 6], size: [120, 80, 12] },
      volume: 112000,
      surfaceArea: 23200,
      watertight: true,
      eulerCharacteristic: 2,
      components: 1,
      wallThickness: { min: 12, median: 12 },
    },
  ],
  observations: [],
  violations: [],
  createdAt: 1,
};

const marker = (p: PartFile): string => `已生成模型\n[ypart]${JSON.stringify(p)}[/ypart]`;

describe('parsePartMarker', () => {
  it('解析 [ypart] 定义', () => {
    const parsed = parsePartMarker(marker(PART));
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('法兰盘');
    expect(parsed!.units).toBe('mm');
    expect(parsed!.geometryOnly).toBe(true);
    expect(parsed!.outputs.glb).toBe('/ws/法兰盘_ab12cd34.glb');
    expect(parsed!.parts[0].watertight).toBe(true);
  });

  it('普通文本返回 null', () => {
    expect(parsePartMarker('普通文本')).toBeNull();
    expect(parsePartMarker('')).toBeNull();
  });

  it('JSON 坏了返回 null，不抛', () => {
    expect(parsePartMarker('[ypart]{oops}[/ypart]')).toBeNull();
  });

  it('缺 part_file 返回 null（不能渲染一张空卡片）', () => {
    expect(parsePartMarker(`[ypart]${JSON.stringify({ version: 1, name: 'x' })}[/ypart]`)).toBeNull();
  });

  it('版本不是 1 返回 null', () => {
    expect(parsePartMarker(`[ypart]${JSON.stringify({ ...PART, version: 2 })}[/ypart]`)).toBeNull();
  });

  it('outputs 里的非法格式被丢弃', () => {
    const parsed = parsePartMarker(
      `[ypart]${JSON.stringify({ ...PART, outputs: { glb: '/a.glb', step: '/a.step', svg: 123 } })}[/ypart]`,
    );
    expect(parsed!.outputs.glb).toBe('/a.glb');
    expect((parsed!.outputs as Record<string, unknown>).step).toBeUndefined();
    expect(parsed!.outputs.svg).toBeUndefined();
  });

  it('violations 归一为字符串数组', () => {
    const parsed = parsePartMarker(`[ypart]${JSON.stringify({ ...PART, violations: ['a', 1] })}[/ypart]`);
    expect(parsed!.violations).toEqual(['a', '1']);
  });
});

describe('collectParts', () => {
  it('同一 part_file 只渲染一次', () => {
    const out = collectParts([marker(PART), marker(PART)]);
    expect(out).toHaveLength(1);
  });

  it('不同 part_file 都保留', () => {
    const other: PartFile = { ...PART, partFile: '/ws/other.ypart.json' };
    const out = collectParts([marker(PART), marker(other)]);
    expect(out).toHaveLength(2);
  });

  it('空 / undefined 文本被跳过', () => {
    expect(collectParts([undefined, null, '', '普通文本'])).toEqual([]);
  });
});
