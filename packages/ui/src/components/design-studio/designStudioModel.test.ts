import { describe, expect, it } from 'vitest';
import {
  buildProjectSnapshot,
  createMechanicalSvg,
  createPlanSvg,
  nextRevision,
  planRoomsForFloor,
  presentationForDomain,
  roomById,
} from './designStudioModel';

describe('智造设计项目模型', () => {
  it('切换专业域时落在对应的有效视图', () => {
    expect(presentationForDomain('architecture')).toBe('exterior');
    expect(presentationForDomain('interior')).toBe('cutaway');
    expect(presentationForDomain('structure')).toBe('frame');
    expect(presentationForDomain('mechanical')).toBe('drawing');
  });

  it('版本只向前递增，审计标签稳定', () => {
    expect(nextRevision(8)).toBe(9);
    expect(nextRevision(99)).toBe(100);
  });

  it('二层房间仍能回到正确楼层与相机定义', () => {
    const room = roomById('master');
    expect(room?.floor).toBe('floor2');
    expect(room?.camera.length).toBe(3);
    expect(room?.look.length).toBe(3);
  });

  it('平面和机械图纸导出为独立 SVG 文本', () => {
    expect(createPlanSvg('floor1')).toContain('<svg');
    expect(createPlanSvg('floor1')).toContain('一层平面');
    expect(createPlanSvg('floor4')).toContain('四层平面');
    expect(createMechanicalSvg()).toContain('<svg');
    expect(createMechanicalSvg()).toContain('演示数据');
  });

  it('二维平面房间与三维房间使用同一组稳定语义 ID', () => {
    expect(planRoomsForFloor('floor1').map((room) => room.roomId)).toEqual([
      'living',
      'dining',
      'entry',
      'entry',
    ]);
    expect(planRoomsForFloor('floor2').map((room) => room.roomId)).toContain('master');
    expect(planRoomsForFloor('floor2').map((room) => room.roomId)).toContain('study');
  });

  it('项目快照记录 schema、单位和稳定对象 ID', () => {
    const snapshot = buildProjectSnapshot({
      projectId: 'design-yunqi-118',
      projectTitle: '云栖 118㎡ 三居',
      domain: 'architecture',
      presentation: 'exterior',
      revision: 8,
      selectedObjectId: 'wall-living-south',
      savedAt: '2026-12-04T10:00:00.000Z',
    });

    expect(snapshot.schema).toBe('yanzhi.design-studio.project');
    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.units).toBe('mm');
    expect(snapshot.objects[0]?.id).toBe('wall-living-south');
  });
});
