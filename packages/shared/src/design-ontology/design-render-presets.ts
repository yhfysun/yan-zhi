/**
 * 建筑效果图 AI 出图提示词预设（单一真相源）。
 *
 * 来源：实拍 2026-12-10，Banana Pro（web-session 通道 nano-banana）试了一下午后
 * 收敛出的两套稳定提示词。现代简约那一套构图/天空占比稳定、风格可复现；
 * 中式合院那一套形制细节仍容易被 AI 画歪（比例问题见 presets[].notes），
 * 需配合线稿参考图做两段式出图（见②）。
 *
 * ★ 为什么要固化成代码常量而不是让用户每次手写：
 *   - 提示词是「锚点 + 材质 + 光影 + 质量词」的固定组合，手写极易漏「严格保持构图」
 *     这类关键锚点，漏了就会图跑偏；
 *   - 工具 description 再长模型也只会挑关键词传，完整长提示词必须由服务端拼；
 *   - 两套预设放一处，改一次全局生效，测试和 UI 共用同一份。
 */

export type DesignRenderPresetId = 'modern-villa' | 'chinese-courtyard';

export interface DesignRenderPreset {
  id: DesignRenderPresetId;
  label: string;
  /** 场景形制，决定后续两段式出图的形体约束策略 */
  scene: 'modern' | 'chinese';
  /** 完整提示词：构图锚点 + 材质 + 光影 + 质量词，原样保真 */
  prompt: string;
  /** 已知风险与使用建议，仅给模型/开发者看，不拼进 prompt */
  notes: string;
}

/** 现代简约住宅 —— 风格稳了这一套（图2 Banana Pro 出图效果） */
const MODERN_VILLA_PROMPT =
  '把这张图片变成可视化风格的商业摄影图像。照片级超写实顶级表现。严格保持原构图、天空占比和角度，' +
  '补齐周边环境及庭院，增加玻璃的窗框及玻璃栏杆立柱。住宅建筑，光影追求绚丽与戏剧性。强调材料的视觉冲击力和可塑性。' +
  '建筑表面真实反射，有局部高光，提高真实摄影质感，少量人群和真实植物，明亮的MIR可视化风格，真实阳光，中性偏冷色调，' +
  '竞赛级建筑可视化，大师级构图与色彩，8K分辨率，光线追踪质感，极高细节与精确的物理反射。';

/** 中式合院 —— 一次出图容易被 AI 画歪，配合线稿两段式使用 */
const CHINESE_COURTYARD_PROMPT =
  '把这张图片变成可视化风格的商业摄影图像。照片级超写实顶级表现。严格保持原有场景的构图和角度，' +
  '增加玻璃的铝合金窗框。住宅建筑，光影追求绚丽与戏剧性。采用玻璃、金属板、石材等各类新型复合材料，' +
  '强调材料的视觉冲击力和可塑性。建筑表面真实反射，有局部高光，提高真实摄影质感，少量人群和真实植物，' +
  '明亮的MIR可视化风格，真实阳光，中性偏冷色调，竞赛级建筑可视化，大师级构图与色彩，' +
  '8K分辨率，光线追踪质感，极高细节与精确的物理反射。';

export const DESIGN_RENDER_PRESETS: ReadonlyArray<DesignRenderPreset> = [
  {
    id: 'modern-villa',
    label: '现代简约住宅',
    scene: 'modern',
    prompt: MODERN_VILLA_PROMPT,
    notes: '风格稳定，可直接出图。构图/天空占比用「严格保持原构图」锚定，配参考图效果更好。',
  },
  {
    id: 'chinese-courtyard',
    label: '中式合院',
    scene: 'chinese',
    prompt: CHINESE_COURTYARD_PROMPT,
    notes: '形制细节（瓦垄、屋脊起翘、层高比例）纯文字压不住，一次出图比例易歪。建议先出线稿定体块，再用本预设叠材质光影。',
  },
];

/** 按 id 取预设，找不到返回 undefined（由调用方决定报错还是忽略） */
export function getDesignRenderPreset(id: string): DesignRenderPreset | undefined {
  return DESIGN_RENDER_PRESETS.find((preset) => preset.id === id);
}

/**
 * 拼出最终出图提示词：预设全文在前，用户补充要求在后。
 * 传了未知 presetId 时（模型编造的 id）降级用原始 userPrompt，不静默丢图。
 */
export function buildDesignRenderPrompt(presetId: string, userPrompt?: string): string {
  const preset = getDesignRenderPreset(presetId);
  const extra = typeof userPrompt === 'string' ? userPrompt.trim() : '';
  if (!preset) return extra;
  return extra ? `${preset.prompt}\n补充要求：${extra}` : preset.prompt;
}
