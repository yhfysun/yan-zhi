import { describe, expect, it } from 'vitest';
import {
  DESIGN_PROMPT_PRESETS,
  buildDesignPromptPack,
  defaultDesignPromptPresetId,
  formatDesignPromptPack,
  getDesignPromptPreset,
  inferDesignPromptDraft,
} from './design-prompt-compiler';

describe('智造设计提示词编译器', () => {
  it('首批包含建筑外观与室内两域，8 套预设 id 可检索', () => {
    expect(DESIGN_PROMPT_PRESETS).toHaveLength(8);
    expect(DESIGN_PROMPT_PRESETS.filter((item) => item.domain === 'exterior')).toHaveLength(4);
    expect(DESIGN_PROMPT_PRESETS.filter((item) => item.domain === 'interior')).toHaveLength(4);
    expect(defaultDesignPromptPresetId('exterior')).toBe('modern-villa');
    expect(defaultDesignPromptPresetId('interior')).toBe('modern-living-room');
    expect(getDesignPromptPreset('chinese-courtyard')?.label).toContain('新中式');
    expect(getDesignPromptPreset('minimal-kitchen')?.label).toContain('厨房');
  });

  it('严格保真会强制锁定几何与相机，并保留补充要求', () => {
    const pack = buildDesignPromptPack({
      presetId: 'modern-villa',
      sourceType: 'line-art',
      fidelity: 'strict',
      geometryLock: false,
      cameraLock: false,
      materialLock: true,
      requirement: '加一个浅水池',
      ratio: '16:9',
    });
    expect(pack.config.geometryLock).toBe(true);
    expect(pack.config.cameraLock).toBe(true);
    expect(pack.zh).toContain('严格保真');
    expect(pack.zh).toContain('锁定建筑体块');
    expect(pack.zh).toContain('纯线稿');
    expect(pack.zh).toContain('补充要求');
    expect(pack.zh).toContain('加一个浅水池');
    expect(pack.zh).toContain('画面比例：16:9');
    expect(pack.negativePrompt).toContain('不要生成任何人物');
  });

  it('同输入结果确定一致，中英文与 JSON 共享同一结构化事实', () => {
    const config = {
      presetId: 'modern-living-room',
      sourceType: 'viewport' as const,
      fidelity: 'balanced' as const,
      people: 'minimal' as const,
      targetModel: 'seedream' as const,
      language: 'json' as const,
    };
    const first = buildDesignPromptPack(config);
    const second = buildDesignPromptPack(config);
    expect(first).toEqual(second);
    expect(first.zh).toContain('少量比例自然');
    expect(first.en).toContain('naturally scaled people');
    expect(first.structured.positive.zh).toBe(first.structured.positive.zh.trim());
    expect(JSON.parse(first.json).schema).toBe('yanzhi.design.prompt.v1');
    expect(formatDesignPromptPack(first, 'zh')).toBe(first.zh);
    expect(formatDesignPromptPack(first, 'en')).toBe(first.en);
    expect(formatDesignPromptPack(first, 'json')).toBe(first.json);
  });

  it('风格化二维会使用媒介预设，并避免被当作照片级效果图', () => {
    const pack = buildDesignPromptPack({
      presetId: 'modern-villa',
      task: 'stylized-2d',
      stylizedPresetId: 'flat-vector',
      fidelity: 'strict',
    });
    expect(pack.config.task).toBe('stylized-2d');
    expect(pack.zh).toContain('风格化二维');
    expect(pack.zh).toContain('现代扁平矢量');
    expect(pack.negativePrompt).toContain('过度照片质感');
    expect(pack.structured.style).toContain('扁平矢量');
  });

  it('目标模型会改变指令语气，但不丢保真约束', () => {
    const gpt = buildDesignPromptPack({ presetId: 'modern-villa', targetModel: 'gpt-image-2' });
    const banana = buildDesignPromptPack({ presetId: 'modern-villa', targetModel: 'nano-banana' });
    const seedream = buildDesignPromptPack({ presetId: 'modern-villa', targetModel: 'seedream' });
    expect(gpt.zh).toContain('唯一设计基线');
    expect(banana.zh).toContain('请编辑输入图');
    expect(seedream.zh).toContain('方案汇报');
    for (const pack of [gpt, banana, seedream]) {
      expect(pack.zh).toContain('锁定建筑体块');
      expect(pack.structured.targetModel).toBe(pack.config.targetModel);
    }
  });

  it('未知预设回退首套，避免空提示词或运行时报错', () => {
    const pack = buildDesignPromptPack({ presetId: 'missing-preset' });
    expect(pack.preset.id).toBe('modern-villa');
    expect(pack.zh.length).toBeGreaterThan(120);
  });

  it('从中文需求确定性提取场景、光线、人物、画幅与保真倾向', () => {
    const draft = inferDesignPromptDraft('新中式客厅，黄昏开室内灯，严格保留原布局，不要人，16:9，雨后初晴');
    expect(draft).toMatchObject({
      presetId: 'new-chinese-living',
      domain: 'interior',
      lighting: 'dusk',
      people: 'none',
      ratio: '16:9',
      fidelity: 'strict',
      weather: '雨后初晴',
    });
    expect(inferDesignPromptDraft('')).toEqual({});
    expect(inferDesignPromptDraft('帮我看看')).toEqual({});
  });
});
