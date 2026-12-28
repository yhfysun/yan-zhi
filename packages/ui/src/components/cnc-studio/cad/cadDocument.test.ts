import { describe, expect, it } from 'vitest';
import {
  cadDocumentSummary,
  createCircleExtrude,
  createDefaultCadDocument,
  createRectangleExtrude,
  moveCadFeature,
  normalizeCadDocument,
  parseCadDocument,
  removeCadFeature,
  updateCadFeature,
} from './cadDocument';

describe('CAD 特征文档', () => {
  it('默认零件包含一个可重建的矩形拉伸特征', () => {
    const document = createDefaultCadDocument();
    expect(document.format).toBe('yanzhi.cnc-studio.cad');
    expect(document.version).toBe(1);
    expect(document.units).toBe('mm');
    expect(document.features).toHaveLength(1);
    expect(document.features[0]).toMatchObject({
      kind: 'extrude',
      operation: 'new',
      depthMm: 8,
    });
    expect(cadDocumentSummary(document)).toMatchObject({
      featureCount: 1,
      solidCount: 1,
      sketchCount: 1,
    });
  });

  it('可编辑、删除和调整特征顺序，且不修改原文档', () => {
    const base = createRectangleExtrude({ widthMm: 60, heightMm: 40, depthMm: 10 });
    const hole = createCircleExtrude({
      radiusMm: 6,
      depthMm: 10,
      offsetMm: 10,
      direction: 'reverse',
      operation: 'cut',
    });
    const original = {
      format: 'yanzhi.cnc-studio.cad' as const,
      version: 1 as const,
      units: 'mm' as const,
      features: [base, hole],
    };
    const changed = updateCadFeature(original, base.id, { depthMm: 16 });
    expect(changed.features[0]).toMatchObject({ id: base.id, depthMm: 16 });
    expect(original.features[0]).toMatchObject({ depthMm: 10 });
    expect(moveCadFeature(original, hole.id, -1).features[0].id).toBe(hole.id);
    expect(removeCadFeature(original, hole.id).features).toHaveLength(1);
  });

  it('项目导入会拒绝错误格式并修复重复 ID 和越界参数', () => {
    expect(parseCadDocument({ format: 'other', version: 1, features: [{}] })).toBeNull();
    const parsed = parseCadDocument({
      format: 'yanzhi.cnc-studio.cad',
      version: 1,
      units: 'mm',
      features: [
        { ...createRectangleExtrude(), id: 'same', depthMm: -10 },
        { ...createCircleExtrude({ operation: 'cut' }), id: 'same' },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.features[0].id).toBe('same');
    expect(parsed!.features[1].id).toBe('same_2');
    expect(parsed!.features[0]).toMatchObject({ depthMm: 0.01 });
  });

  it('空特征列表会恢复成可运行默认文档', () => {
    const normalized = normalizeCadDocument({
      format: 'yanzhi.cnc-studio.cad',
      version: 1,
      units: 'mm',
      features: [],
    });
    expect(normalized.features).toHaveLength(1);
  });
});
