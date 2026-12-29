import { describe, expect, it } from 'vitest';
import {
  buildCncGeometry,
  geometryVolumeCm3,
  measureCncGeometry,
  serializeCncAsciiStl,
} from './cncStudioGeometry';
import { createDefaultCadDocument } from './cad/cadDocument';
import { createFreeModelDocument } from '../free-modeling/freeModelDocument';
import {
  CNC_DEFAULT_PRINTER_KEY,
  CNC_TEMPLATES,
  createCncProjectSnapshot,
  createCncProposal,
  defaultCncParams,
  estimateCncPrint,
  normalizeCncParams,
  parseCncProjectSnapshot,
  placedDimensionsMm,
  printerPreset,
  validateCncPrint,
} from './cncStudioModel';

const defaultPrinter = printerPreset(CNC_DEFAULT_PRINTER_KEY);

describe('数控工作室参数与打印检查', () => {
  it('四个起始模板在默认桌面机上都能通过检查并生成估算', () => {
    for (const template of CNC_TEMPLATES) {
      const params = defaultCncParams(template.key);
      const checks = validateCncPrint(params, defaultPrinter);
      expect(checks.filter((item) => item.status === 'error'), template.label).toEqual([]);
      const estimate = estimateCncPrint(params, defaultPrinter);
      expect(estimate.effectiveVolumeCm3).toBeGreaterThan(0);
      expect(estimate.materialGrams).toBeGreaterThan(0);
      expect(estimate.layerCount).toBeGreaterThan(1);
      expect(estimate.printMinutes).toBeGreaterThan(1);
      expect(estimate.costCny).toBeGreaterThan(0);
    }
  });

  it('薄壁会被阻断，参数提案只把壁厚修到喷嘴安全下限', () => {
    const params = normalizeCncParams({ ...defaultCncParams('organizer'), wallMm: 0.6 });
    const checks = validateCncPrint(params, defaultPrinter);
    expect(checks.find((item) => item.id === 'wall')?.status).toBe('error');
    const proposal = createCncProposal(params, defaultPrinter);
    expect(proposal).toBeTruthy();
    expect(proposal!.changes.some((item) => item.key === 'wallMm')).toBe(true);
    expect(proposal!.nextParams.wallMm).toBeGreaterThanOrEqual(1);
    expect(validateCncPrint(proposal!.nextParams, defaultPrinter).some((item) => item.id === 'wall' && item.status === 'error')).toBe(false);
    expect(proposal!.riskAfter).toBeLessThan(proposal!.riskBefore);
  });

  it('超出构建空间时提案会先尝试换方向，仍放不下则等比缩放', () => {
    const compact = printerPreset('compact-180');
    const params = normalizeCncParams({
      ...defaultCncParams('organizer'),
      widthMm: 240,
      depthMm: 110,
      heightMm: 70,
    });
    expect(validateCncPrint(params, compact).some((item) => item.id === 'fit' && item.status === 'error')).toBe(true);
    const proposal = createCncProposal(params, compact);
    expect(proposal).toBeTruthy();
    expect(proposal!.changes.length).toBeGreaterThan(0);
    const fixed = validateCncPrint(proposal!.nextParams, compact);
    expect(fixed.some((item) => item.id === 'fit' && item.status === 'error')).toBe(false);
  });

  it('侧放花瓶会触发高悬垂风险，提案优先改回直立', () => {
    const params = normalizeCncParams({ ...defaultCncParams('vase'), orientation: 'side' });
    expect(validateCncPrint(params, defaultPrinter).find((item) => item.id === 'overhang')?.status).toBe('error');
    const proposal = createCncProposal(params, defaultPrinter);
    expect(proposal?.nextParams.orientation).toBe('upright');
    expect(validateCncPrint(proposal!.nextParams, defaultPrinter).find((item) => item.id === 'overhang')?.status).not.toBe('error');
  });

  it('填充率变化会改变估算耗材与时间，但不改变摆放尺寸', () => {
    const base = defaultCncParams('organizer');
    const light = normalizeCncParams({ ...base, infillPercent: 10 });
    const heavy = normalizeCncParams({ ...base, infillPercent: 80 });
    const a = estimateCncPrint(light, defaultPrinter);
    const b = estimateCncPrint(heavy, defaultPrinter);
    expect(b.effectiveVolumeCm3).toBeGreaterThan(a.effectiveVolumeCm3);
    expect(b.materialGrams).toBeGreaterThan(a.materialGrams);
    expect(b.printMinutes).toBeGreaterThan(a.printMinutes);
    expect(placedDimensionsMm(heavy)).toEqual(placedDimensionsMm(light));
  });

  it('项目快照可往返解析，并拒绝未知格式', () => {
    const params = normalizeCncParams({ ...defaultCncParams('phone-stand'), widthMm: 91.4, color: '#e96b43' });
    const snapshot = createCncProjectSnapshot('手机支架 v2', 7, 'studio-300', params);
    const restored = parseCncProjectSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored).toMatchObject({
      format: 'yanzhi.cnc-studio.project',
      version: 1,
      title: '手机支架 v2',
      revision: 7,
      printerKey: 'studio-300',
    });
    expect(restored?.params).toEqual(params);
    expect(parseCncProjectSnapshot({ format: 'other', version: 1 })).toBeNull();
  });

  it('手动建模项目使用 v2 快照并携带 CAD 特征文档', () => {
    const cad = createDefaultCadDocument();
    const snapshot = createCncProjectSnapshot(
      '手动支架',
      3,
      'desktop-256',
      defaultCncParams('organizer'),
      cad,
    );
    expect(snapshot.version).toBe(2);
    expect(snapshot.modelMode).toBe('manual');
    const restored = parseCncProjectSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored?.version).toBe(2);
    expect(restored?.modelMode).toBe('manual');
    expect(restored?.cad?.features).toEqual(cad.features);
  });

  it('自由建模项目使用 v3 快照并携带共享网格文档', () => {
    const freeModel = createFreeModelDocument('print');
    const snapshot = createCncProjectSnapshot(
      '自由打印件',
      4,
      'desktop-256',
      defaultCncParams('organizer'),
      null,
      freeModel,
    );
    expect(snapshot.version).toBe(3);
    expect(snapshot.modelMode).toBe('free');
    const restored = parseCncProjectSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored?.version).toBe(3);
    expect(restored?.modelMode).toBe('free');
    expect(restored?.freeModel?.objects).toHaveLength(freeModel.objects.length);
  });
});

describe('数控工作室几何与 STL', () => {
  it('四个模板都能生成非空几何并导出 ASCII STL', () => {
    for (const template of CNC_TEMPLATES) {
      const params = defaultCncParams(template.key);
      const geometry = buildCncGeometry(params);
      const stats = measureCncGeometry(geometry);
      const placed = placedDimensionsMm(params);
      expect(stats.triangles, template.label).toBeGreaterThan(10);
      expect(stats.y, template.label).toBeGreaterThan(0.5);
      expect(stats.x * 10, template.label).toBeLessThanOrEqual(placed[0] + 0.8);
      expect(stats.y * 10, template.label).toBeLessThanOrEqual(placed[1] + 0.8);
      expect(stats.z * 10, template.label).toBeLessThanOrEqual(placed[2] + 0.8);
      expect(geometryVolumeCm3(geometry), template.label).toBeGreaterThan(0.1);
      const stl = serializeCncAsciiStl(geometry, template.key);
      expect(stl).toMatch(/^solid /);
      expect(stl).toContain('facet normal');
      expect(stl).toContain('endsolid');
      expect((stl.match(/facet normal/g) || []).length).toBe(stats.triangles);
      geometry.dispose();
    }
  });

  it('导出几何遵循同一条旋转与居中规则', () => {
    const upright = defaultCncParams('organizer');
    const side = normalizeCncParams({ ...upright, orientation: 'side' });
    const a = measureCncGeometry(buildCncGeometry(upright));
    const b = measureCncGeometry(buildCncGeometry(side));
    expect(b.x).toBeCloseTo(a.y, 3);
    expect(b.y).toBeCloseTo(a.x, 3);
    expect(b.z).toBeCloseTo(a.z, 3);
  });
});
