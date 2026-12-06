import { describe, expect, it } from 'vitest';
import { applyLayoutPlan, parseLayoutJson } from './designStudioAiLayout';
import { furnitureItems } from './designStudioFurnitureStore';
import { setPreset } from './designStudioPlanStore';

describe('AI 布局：LLM JSON 解析', () => {
  it('parseLayoutJson 剥围栏 + 截取 JSON', () => {
    const raw = '好的，以下是布局方案：\n```json\n{"items":[{"templateId":"sofa","x":3400,"y":4200,"rotation":90}]}\n```';
    expect(parseLayoutJson(raw)).toEqual([{ templateId: 'sofa', x: 3400, y: 4200, rotation: 90 }]);
  });

  it('parseLayoutJson 拒绝非 JSON / 缺 items', () => {
    expect(() => parseLayoutJson('我觉得应该放个沙发')).toThrow();
    expect(() => parseLayoutJson('{"reason":"no"}')).toThrow();
  });
});

describe('AI 布局：落位校验（越界/重叠/穿墙/未知品类）', () => {
  it('合法项落位、非法项按原因拒绝', () => {
    setPreset('villa118');
    // 客厅中心附近合法放置
    const result = applyLayoutPlan([
      { templateId: 'sofa', x: 3600, y: 4600, rotation: 0 },
      { templateId: 'coffee-table', x: 3600, y: 5600, rotation: 0 },
      { templateId: 'bed-double', x: 3600, y: 8200, rotation: 0 },   // 越界（超出墙网北缘）
      { templateId: 'sofa', x: 3600, y: 4600, rotation: 0 },        // 与已放置沙发重叠
      { templateId: 'jacuzzi', x: 3600, y: 6600 },                  // 家具库没有该品类
    ], 'floor1');
    expect(result.placed.length).toBe(2);
    const reasons = result.rejected.map((item) => item.reason);
    expect(reasons).toContain('超出户型范围');
    expect(reasons).toContain('与其他家具重叠');
    expect(reasons).toContain('家具库没有该品类');
    expect(furnitureItems('floor1').length).toBe(2);
    // 全部有效（穿墙项已剔除，检查器无红色告警）
    expect(furnitureItems('floor1').every((item) => !item.invalid)).toBe(true);
  });

  it('穿墙的 LLM 坐标被拒绝', () => {
    setPreset('villa118');
    // 紧贴南外墙（y 120 内墙厚 240 → 外缘 y=0），沙发中心 y=700 必然穿墙
    const result = applyLayoutPlan([
      { templateId: 'sofa', x: 3400, y: 650, rotation: 0 },
    ], 'floor1');
    expect(result.placed.length).toBe(0);
    expect(result.rejected[0]?.reason).toBe('穿墙');
    expect(furnitureItems('floor1').length).toBe(0);
  });
});
