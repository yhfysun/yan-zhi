import { describe, expect, it } from 'vitest';
import { buildQualityOverlayHtml, buildQualityOverlayDoc } from './design-quality-overlay';
import { checkFloorQuality } from './design-quality';
import type { PlanOpening, PlanWall } from './designStudioGeometry';

function wall(id: string, x1: number, y1: number, x2: number, y2: number, kind: 'external' | 'internal' = 'external', thickness = kind === 'external' ? 240 : 120): PlanWall {
  return { id, floor: 'floor1', x1, y1, x2, y2, kind, thickness };
}

const cleanWalls: PlanWall[] = [
  wall('bottom', 0, 0, 10000, 0),
  wall('top', 0, 5000, 10000, 5000),
  wall('left', 0, 0, 0, 5000),
  wall('right', 10000, 0, 10000, 5000),
];
const cleanOpenings: PlanOpening[] = [{ id: 'd1', wallId: 'bottom', kind: 'door', center: 2000, width: 900, code: 'M1' }];

describe('design-quality-overlay 单文件复核叠图', () => {
  it('干净平面：单文件 HTML、自包含、提示通过', () => {
    const report = checkFloorQuality('floor1', cleanWalls, cleanOpenings);
    const html = buildQualityOverlayHtml('floor1', cleanWalls, cleanOpenings, report);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<svg');
    expect(html).toContain('墙网通过复核');
    // 自包含：无外链资源（http src/href 指向远程素材/脚本）
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/src="https?:\/\//i);
    expect(html).not.toMatch(/<link\b/i);
  });

  it('确定性：同输入两次输出完全一致', () => {
    const report = checkFloorQuality('floor1', cleanWalls, cleanOpenings);
    const a = buildQualityOverlayHtml('floor1', cleanWalls, cleanOpenings, report, { generatedAt: 'X' });
    const b = buildQualityOverlayHtml('floor1', cleanWalls, cleanOpenings, report, { generatedAt: 'X' });
    expect(a).toBe(b);
  });

  it('有问题时：错误对象 id 与着色出现在 HTML 中', () => {
    const walls = [...cleanWalls, wall('float', 3000, 2000, 6000, 2000, 'internal')];
    const report = checkFloorQuality('floor1', walls, cleanOpenings);
    expect(report.errorCount).toBeGreaterThan(0);
    const html = buildQualityOverlayHtml('floor1', walls, cleanOpenings, report, { title: '云栖复核' });
    expect(html).toContain('云栖复核');
    expect(html).toContain('float'); // 断口墙 id 出现在清单 code 中
    expect(html).toContain('#e5484d'); // error 红
    expect(html).toContain('需修复');
  });

  it('advice 独立分栏（墙厚建议确认）', () => {
    const walls = [...cleanWalls, wall('mid', 0, 2500, 10000, 2500, 'internal', 300)];
    const report = checkFloorQuality('floor1', walls, cleanOpenings);
    expect(report.adviceCount).toBeGreaterThan(0);
    const html = buildQualityOverlayHtml('floor1', walls, cleanOpenings, report);
    expect(html).toContain('建议确认');
    expect(html).toContain('#e0a53a');
  });

  it('门窗越界：该门窗 id 被标注为 error 目标', () => {
    const walls = cleanWalls;
    const openings: PlanOpening[] = [{ id: 'wide', wallId: 'bottom', kind: 'window', center: 9800, width: 2000, code: 'C1' }];
    const report = checkFloorQuality('floor1', walls, openings);
    expect(report.findings.some((f) => f.kind === 'opening-out-of-range')).toBe(true);
    const html = buildQualityOverlayHtml('floor1', walls, openings, report);
    expect(html).toContain('wide');
    expect(html).toContain('门窗越界');
  });

  it('多楼层合并：单个自包含文件，含各层与总量徽标', () => {
    const f1 = checkFloorQuality('floor1', cleanWalls, cleanOpenings);
    const brokenWalls = [...cleanWalls, wall('float', 3000, 2000, 6000, 2000, 'internal')];
    const f2 = checkFloorQuality('floor2', brokenWalls, cleanOpenings);
    const html = buildQualityOverlayDoc(
      [
        { floor: 'floor1', label: '一层', walls: cleanWalls, openings: cleanOpenings, report: f1 },
        { floor: 'floor2', label: '二层', walls: brokenWalls, openings: cleanOpenings, report: f2 },
      ],
      { title: '整栋复核' },
    );
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('共 2 层');
    expect(html).toContain('一层');
    expect(html).toContain('二层');
    expect(html).toContain('float');
    expect(html).not.toMatch(/<script\b|<link\b|src="https?:\/\//i);
  });
});
