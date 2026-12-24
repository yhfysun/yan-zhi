/**
 * 电商带货视频流水线：纯逻辑单测（2026-12-23 P0 升级）。
 *
 * 只测无网络/无 DB 的确定性逻辑：脚本标签、素材检索词、镜头 prompt、BGM 规格、
 * 实测配音时间线、合规 ClipProject（含字幕/音频层/BGM/AIGC 标识）。
 */
import { describe, it, expect } from 'vitest';
import {
  SELLING_MODE_LABELS,
  buildAssetQuery,
  buildBgmSpec,
  buildClipProject,
  buildImagePrompt,
  buildShotImagePrompt,
  computeTimedSegments,
  isProductShotForSegment,
  type GeneratedScript,
  type PipelineConfig,
  type ScriptSegment,
} from '../src/services/video-commerce-pipeline.js';

const baseConfig: PipelineConfig = {
  sellingMode: 'smart_recommend',
  composeTier: 'ai',
  aspectRatio: '9:16',
  voiceGender: 'female',
  bgm: true,
  motionMode: 'static',
};

const seg = (role: ScriptSegment['role'], text: string, durationSec: number): ScriptSegment => ({
  id: `s-${role}`, role, text, durationSec,
});

describe('带货形式', () => {
  it('四种形式都有中文标签，口播不冒充真人唇形同步', () => {
    expect(Object.keys(SELLING_MODE_LABELS)).toEqual(
      expect.arrayContaining(['smart_recommend', 'talking_head', 'scenario_drama', 'image_text_mix']),
    );
    expect(SELLING_MODE_LABELS.talking_head).toBe('口播带货');
  });
});

describe('buildAssetQuery', () => {
  it('优先用分类，回退商品名', () => {
    expect(buildAssetQuery({ name: '咖啡', category: '饮品' })).toBe('饮品');
    expect(buildAssetQuery({ name: '咖啡' })).toBe('咖啡');
  });
});

describe('buildImagePrompt — 商品本体锁定', () => {
  it('每条 prompt 都含"不改变商品外观"硬约束', () => {
    const p = buildImagePrompt(seg('演示', '看看这杯咖啡', 4), { name: '手冲咖啡' }, baseConfig);
    expect(p).toContain("DO NOT modify the product's shape, color, text, or packaging");
    expect(p).toContain('手冲咖啡');
  });
  it('不同带货形式给不同画面风格提示', () => {
    const th = buildImagePrompt(seg('钩子', 'x', 3), { name: 'A' }, { ...baseConfig, sellingMode: 'talking_head' });
    const sd = buildImagePrompt(seg('钩子', 'x', 3), { name: 'A' }, { ...baseConfig, sellingMode: 'scenario_drama' });
    expect(th).toContain('presenter holding product');
    expect(sd).toContain('cinematic lifestyle scene');
    expect(th).not.toBe(sd);
  });
});

describe('镜头计划 — 商品锁定判定与完整 prompt', () => {
  it('首镜与商品文案镜头锁商品，纯氛围剧情镜头可不锁', () => {
    const product = { name: '暖手托' };
    expect(isProductShotForSegment(seg('钩子', '冬天打字手冷', 3), 0, { ...baseConfig, sellingMode: 'scenario_drama' }, product)).toBe(true);
    expect(isProductShotForSegment(seg('演示', '小猫蜷在垫子上', 4), 1, { ...baseConfig, sellingMode: 'scenario_drama' }, product)).toBe(false);
    expect(isProductShotForSegment(seg('演示', '这款暖手托三秒发热', 4), 1, { ...baseConfig, sellingMode: 'scenario_drama' }, product)).toBe(true);
    expect(isProductShotForSegment(seg('演示', '任何文案', 4), 1, baseConfig, product)).toBe(true);
    // 非演示/未提商品的痛点/氛围镜头不锁商品，允许 AI 生成 B-roll 场景
    expect(isProductShotForSegment(seg('痛点', '上班族久坐疲惫', 4), 1, baseConfig, product)).toBe(false);
  });

  it('单镜 prompt 带镜头序号、画幅、卖点与禁止乱码/水印', () => {
    const p = buildShotImagePrompt(
      seg('演示', '桌面办公场景', 5), 1, 4,
      { name: '暖手托', category: '数码配件', sellingPoints: '三档恒温' },
      baseConfig,
    );
    expect(p).toContain('shot 2/4');
    expect(p).toContain('vertical 9:16');
    expect(p).toContain('三档恒温');
    expect(p).toContain('no gibberish text');
    expect(p).toContain('DO NOT modify the product');
  });
});

describe('buildBgmSpec — 本地免版权配乐规格', () => {
  it('按带货形式选风格与鼓型，bars 随时长增长且不超过 64', () => {
    const pop = buildBgmSpec(baseConfig, 24);
    expect(pop.style).toBe('pop');
    expect(pop.bars).toBeGreaterThanOrEqual(4);
    expect(pop.bars).toBeLessThanOrEqual(64);
    const long = buildBgmSpec(baseConfig, 600);
    expect(long.bars).toBe(64);
    const lofi = buildBgmSpec({ ...baseConfig, sellingMode: 'talking_head' }, 24);
    expect(lofi.style).toBe('lofi');
    expect(lofi.drums).toBe('lofi');
  });
});

describe('computeTimedSegments — 按实测配音排时间线', () => {
  it('中间镜头含段间留白，最后一段不额外留白', () => {
    const t = computeTimedSegments([
      { segId: 'a', text: '一', speechDurationSec: 3, gapSec: 0.25 },
      { segId: 'b', text: '二', speechDurationSec: 4.2, gapSec: 0.25 },
      { segId: 'c', text: '三', speechDurationSec: 2.5, gapSec: 0.5 },
    ]);
    expect(t[0]).toMatchObject({ start: 0, speechEnd: 3, end: 3.25, duration: 3.25 });
    expect(t[1]).toMatchObject({ start: 3.25, speechEnd: 7.45, end: 7.7, duration: 4.45 });
    expect(t[2]).toMatchObject({ start: 7.7, speechEnd: 10.2, end: 10.2, duration: 2.5 });
  });

  it('极短实测时长兜底到 0.6 秒，避免字幕/画面不可渲染', () => {
    const [t] = computeTimedSegments([{ segId: 'a', text: '嗯', speechDurationSec: 0 }]);
    expect(t.speechDurationSec).toBe(0.6);
    expect(t.end).toBe(0.6);
  });
});

describe('buildClipProject — 真正兼容 clip_project 的工程', () => {
  const script: GeneratedScript = {
    title: '测试种草',
    segments: [seg('钩子', '开头', 3), seg('演示', '中间', 5)],
    totalDurationSec: 8,
    sellingMode: 'smart_recommend',
    aigcLabel: true,
  };
  const clips = [
    { file: 'C:/a.jpg', label: '钩子-1', kenburns: { direction: 'in', duration: 3 } },
    { file: 'C:/b.jpg', label: '演示-2', kenburns: { direction: 'out', duration: 5 } },
  ];
  const timeline = [
    { segId: 's-钩子', start: 0, duration: 3, text: '开头', mediaFile: 'C:/a.jpg' },
    { segId: 's-演示', start: 3, duration: 5, text: '中间', mediaFile: 'C:/b.jpg' },
  ];
  const audioLayers = [
    { file: 'C:/voice-1.mp3', start: 0, end: 3, volume: 1 },
    { file: 'C:/voice-2.mp3', start: 3, end: 8, volume: 1 },
  ];

  it('竖屏 9:16 默认产出 1080x1920，片段/字幕/音频层齐全', () => {
    const proj = buildClipProject(script, baseConfig, clips, timeline, {
      audioLayers,
      bgmFile: 'C:/bgm.m4a',
    });
    expect(proj.output.size).toBe('1080x1920');
    expect(proj.output.encoder).toBe('cpu');
    expect(proj.clips).toHaveLength(2);
    expect(proj.clips[0].kenburns).toMatchObject({ direction: 'in', duration: 3 });
    expect(proj.audios).toHaveLength(2);
    expect(proj.audios?.[0].file).toBe('C:/voice-1.mp3');
    expect(proj.bgm).toMatchObject({ file: 'C:/bgm.m4a', duck: true });
    // 字幕用 ClipText 的扁平 text/start/end 结构（旧版 {text:{content}} 渲染读不到）
    const spoken = proj.texts.find((t) => t.text === '开头');
    expect(spoken).toBeTruthy();
    expect(spoken?.start).toBe(0);
    expect(spoken?.end).toBe(3);
    expect((spoken as any)?.text?.content).toBeUndefined();
  });

  it('aigcLabel=true 时追加全片 AI生成 角标', () => {
    const proj = buildClipProject(script, baseConfig, clips, timeline);
    const aigc = proj.texts.find((t) => t.text === 'AI生成');
    expect(aigc).toBeTruthy();
    expect(aigc?.start).toBe(0);
    expect(aigc?.end).toBeCloseTo(8, 3);
  });

  it('aigcLabel=false 时不加角标', () => {
    const proj = buildClipProject({ ...script, aigcLabel: false }, baseConfig, clips, timeline);
    expect(proj.texts.find((t) => t.text === 'AI生成')).toBeFalsy();
  });

  it('切 1:1 / 16:9 平台规格', () => {
    const square = buildClipProject(script, { ...baseConfig, aspectRatio: '1:1' }, clips, timeline);
    const wide = buildClipProject(script, { ...baseConfig, aspectRatio: '16:9' }, clips, timeline);
    expect(square.output.size).toBe('1080x1080');
    expect(wide.output.size).toBe('1920x1080');
  });
});
