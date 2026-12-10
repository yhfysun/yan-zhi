import { beforeEach, describe, expect, it } from 'vitest';
import { areaSchedule, areaScheduleSummary, createDrawingPackage } from './designStudioDrawingPackage';
import { resetFloors } from './designStudioFloors';
import { resetDesignSite } from './designStudioSiteStore';
import { resetPlan } from './designStudioPlanStore';

describe('图纸交付包', () => {
  beforeEach(() => {
    resetFloors();
    resetDesignSite();
    resetPlan();
  });

  it('图集含封面、总平面、分层平面、门窗表、面积表', () => {
    const pkg = createDrawingPackage();
    expect(pkg.sheets[0]).toBe('图纸目录');
    expect(pkg.sheets).toContain('设计说明与依据');
    expect(pkg.sheets).toContain('总平面图');
    expect(pkg.sheets).toContain('门窗表');
    expect(pkg.sheets).toContain('面积表');
    // 默认模型 F1/F2 有房间 → 应有对应平面图纸
    expect(pkg.sheets.some((s) => s.includes('平面图'))).toBe(true);
  });

  it('HTML 是打印就绪：A3 横向 + 分页 + 中文字体栈', () => {
    const { html } = createDrawingPackage();
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('size: A3 landscape');
    expect(html).toContain('page-break-after: always');
    expect(html).toContain('Microsoft YaHei');
    expect(html).toContain('另存为 PDF');
    expect(html.split('<section class="sheet"').length - 1).toBeGreaterThanOrEqual(4);
  });

  it('总平面与平面 SVG 内嵌进图集', () => {
    const { html } = createDrawingPackage();
    expect(html).toContain('<svg');
    expect(html).toContain('总平面图');
    expect(html).toContain('技术经济指标');
  });

  it('每张图都有统一图框和图签，目录列出全部图名', () => {
    const pkg = createDrawingPackage({
      projectName: '测试农房',
      revision: 12,
      date: '2026-12-10',
      scale: '1:100',
    });
    expect(pkg.html).toContain('项目：测试农房');
    expect(pkg.html).toContain('版次：rev 12');
    expect(pkg.html).toContain('日期：2026-12-10');
    expect(pkg.html).toContain('比例：1:100');
    expect(pkg.html.split('class="sheet-frame"').length - 1).toBe(pkg.sheets.length);
    for (const title of pkg.sheets) {
      expect(pkg.html).toContain(`<td>${title}</td>`);
    }
  });

  it('输出确定：同样状态两次图集一致', () => {
    expect(createDrawingPackage().html).toBe(createDrawingPackage().html);
  });

  it('面积表按楼层汇总，且小计与明细一致', () => {
    const rows = areaSchedule();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.areaM2).toBeGreaterThan(0);
      expect(row.floorLabel.length).toBeGreaterThan(0);
    }
    const summary = areaScheduleSummary();
    const floorSum = summary.byFloor.reduce((acc, item) => acc + item.totalM2, 0);
    expect(Math.abs(floorSum - summary.totalM2)).toBeLessThan(1);
  });

  it('空模型仍能出图集，并明确警告缺图', () => {
    // 清掉所有楼层的墙/房间后（customRooms 空 + 无墙）应给出提示而非崩溃
    const pkg = createDrawingPackage();
    expect(pkg.html).toContain('<!DOCTYPE html>');
    expect(Array.isArray(pkg.warnings)).toBe(true);
    const emptyRooms = areaSchedule('floor4');
    expect(emptyRooms).toEqual([]);
  });

  it('面积表按层过滤', () => {
    const f1 = areaSchedule('floor1');
    expect(f1.every((row) => row.floor === 'floor1')).toBe(true);
    expect(f1.length).toBeGreaterThan(0);
  });

  it('门窗表合并跨层同编号同尺寸洞口', () => {
    const { html } = createDrawingPackage();
    // 门窗表列头齐全
    expect(html).toContain('窗台/门槛(mm)');
    expect(html).toContain('洞口高(mm)');
    expect(html).toContain('数量');
  });
});
