import { describe, it, expect } from 'vitest';
import {
  DESIGN_RENDER_PRESETS,
  getDesignRenderPreset,
  buildDesignRenderPrompt,
} from './design-render-presets';

describe('建筑效果图提示词预设（design-render-presets）', () => {
  it('两套预设齐全，id/label/prompt 都不空', () => {
    expect(DESIGN_RENDER_PRESETS.map((p) => p.id)).toEqual(['modern-villa', 'chinese-courtyard']);
    for (const preset of DESIGN_RENDER_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.prompt.length).toBeGreaterThan(80);
      expect(preset.notes.length).toBeGreaterThan(0);
    }
  });

  it('★★★ 构图锚点必须在：漏了「严格保持」就会图跑偏（用户试一下午的教训）', () => {
    for (const preset of DESIGN_RENDER_PRESETS) {
      expect(preset.prompt).toContain('严格保持');
      expect(preset.prompt).toContain('角度');
    }
  });

  it('质量词齐全：照片级/超写实/光线追踪/物理反射', () => {
    for (const preset of DESIGN_RENDER_PRESETS) {
      expect(preset.prompt).toContain('照片级');
      expect(preset.prompt).toContain('超写实');
      expect(preset.prompt).toContain('光线追踪');
      expect(preset.prompt).toContain('物理反射');
    }
  });

  it('现代套有玻璃栏杆锚点，中式套有瓦/铝合金窗框锚点（风格区分不能丢）', () => {
    const modern = getDesignRenderPreset('modern-villa')!;
    const chinese = getDesignRenderPreset('chinese-courtyard')!;
    expect(modern.prompt).toContain('玻璃栏杆');
    expect(chinese.prompt).toContain('铝合金窗框');
  });

  it('未知 id 返回 undefined', () => {
    expect(getDesignRenderPreset('not-a-preset')).toBeUndefined();
  });

  it('★★★ buildDesignRenderPrompt 拼装：预设全文在前，补充要求在后', () => {
    const out = buildDesignRenderPrompt('modern-villa', '加个泳池');
    const preset = getDesignRenderPreset('modern-villa')!;
    expect(out.startsWith(preset.prompt)).toBe(true);
    expect(out).toContain('补充要求：加个泳池');
  });

  it('无补充时只返回预设全文', () => {
    const out = buildDesignRenderPrompt('modern-villa');
    expect(out).toBe(getDesignRenderPreset('modern-villa')!.prompt);
    expect(buildDesignRenderPrompt('modern-villa', '  ')).toBe(out);
  });

  it('★★★ 未知 id 降级：不静默丢图，原样返回用户提示词', () => {
    expect(buildDesignRenderPrompt('hallucinated-id', '随手画的图')).toBe('随手画的图');
    expect(buildDesignRenderPrompt('hallucinated-id')).toBe('');
  });
});
