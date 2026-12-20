/**
 * 电商带货视频流水线：确定性逻辑单测（2026-12-19）。
 *
 * 只测无网络/无 DB 的纯函数：带货形式标签、素材检索词、商品锁定 prompt、ClipProject 产出（含 AIGC 标识）。
 */
import { describe, it, expect } from 'vitest';
import {
  SELLING_MODE_LABELS, buildAssetQuery, buildImagePrompt, buildClipProject,
  type GeneratedScript, type PipelineConfig, type ScriptSegment,
} from '../src/services/video-commerce-pipeline.js';

const baseConfig: PipelineConfig = {
  sellingMode: 'smart_recommend',
  composeTier: 'free',
  aspectRatio: '9:16',
  voiceGender: 'female',
};

const seg = (role: ScriptSegment['role'], text: string, durationSec: number): ScriptSegment => ({
  id: `s-${role}`, role, text, durationSec,
});

describe('带货形式（C4）', () => {
  it('四种形式都有中文标签', () => {
    expect(Object.keys(SELLING_MODE_LABELS)).toEqual(
      expect.arrayContaining(['smart_recommend', 'talking_head', 'scenario_drama', 'image_text_mix']),
    );
    expect(SELLING_MODE_LABELS.talking_head).toBe('真人口播');
  });
});

describe('buildAssetQuery', () => {
  it('优先用分类，回退商品名', () => {
    expect(buildAssetQuery({ name: '咖啡', category: '饮品' })).toBe('饮品');
    expect(buildAssetQuery({ name: '咖啡' })).toBe('咖啡');
  });
});

describe('buildImagePrompt — 商品本体锁定（C5）', () => {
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

describe('buildClipProject — 工程产出 + AIGC 标识（C8）', () => {
  const script: GeneratedScript = {
    title: '测试种草',
    segments: [seg('钩子', '开头', 3), seg('演示', '中间', 5)],
    totalDurationSec: 8,
    sellingMode: 'smart_recommend',
    aigcLabel: true,
  };
  const clips = [{ id: 'c1', file: '/a.jpg' }, { id: 'c2', file: '/b.jpg' }];
  const timeline = [
    { segId: 's-钩子', start: 0, duration: 3, text: '开头', mediaFile: '/a.jpg' },
    { segId: 's-演示', start: 3, duration: 5, text: '中间', mediaFile: '/b.jpg' },
  ];

  it('竖屏 9:16 默认产出 1080x1920', () => {
    const proj = buildClipProject(script, baseConfig, clips, [], timeline) as any;
    expect(proj.output.size).toBe('1080x1920');
    expect(proj.version).toBe(2);
    expect(proj.clips).toHaveLength(2);
  });

  it('aigcLabel=true 时追加 AI生成 角标图层', () => {
    const texts: any[] = [];
    buildClipProject(script, baseConfig, clips, texts, timeline);
    const aigc = texts.find((t) => t.text?.content === 'AI生成');
    expect(aigc).toBeTruthy();
    // 角标覆盖全片时长
    expect(aigc.text.duration).toBeCloseTo(8, 5);
  });

  it('aigcLabel=false 时不加角标', () => {
    const texts: any[] = [];
    buildClipProject({ ...script, aigcLabel: false }, baseConfig, clips, texts, timeline);
    expect(texts.find((t) => t.text?.content === 'AI生成')).toBeFalsy();
  });

  it('切 1:1 平台规格', () => {
    const proj = buildClipProject(script, { ...baseConfig, aspectRatio: '1:1' }, clips, [], timeline) as any;
    expect(proj.output.size).toBe('1080x1080');
  });
});
