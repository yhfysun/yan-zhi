/**
 * 智能模型路由：意图分类器单测（2026-12-19）。
 */
import { describe, it, expect } from 'vitest';
import { classifyIntent, pickModelByIntent, INTENT_LABELS } from '../src/services/intent-classifier.js';

describe('classifyIntent — 换槽类强信号', () => {
  it('图片附件 → vision 槽，高置信', () => {
    const s = classifyIntent('这是什么？', { hasImageAttachment: true });
    expect(s.slot).toBe('vision');
    expect(s.intent).toBe('vision');
    expect(s.confidence).toBeGreaterThan(0.9);
  });

  it('生成图片 → image 槽', () => {
    const s = classifyIntent('帮我画一张赛博朋克风格的猫');
    expect(s.slot).toBe('image');
    expect(s.intent).toBe('image_gen');
  });

  it('生成视频 → video 槽', () => {
    const s = classifyIntent('生成一个 10 秒的产品宣传视频');
    expect(s.slot).toBe('video');
    expect(s.intent).toBe('video_gen');
  });

  it('看图意图（无附件但文本指向图）→ vision 槽', () => {
    const s = classifyIntent('看下这张截图里写了什么');
    expect(s.slot).toBe('vision');
  });
});

describe('classifyIntent — 文本意图（llm 槽内档位）', () => {
  it('编码意图 → poolIndex 0（首选强模型）', () => {
    const s = classifyIntent('帮我实现一个防抖函数并写单元测试');
    expect(s.slot).toBe('llm');
    expect(s.intent).toBe('code_gen');
    expect(s.poolIndex).toBe(0);
  });

  it('推理意图 → llm 首选', () => {
    const s = classifyIntent('分析这两种架构方案的优劣并评估取舍');
    expect(s.intent).toBe('reasoning');
    expect(s.slot).toBe('llm');
    expect(s.poolIndex).toBe(0);
  });

  it('总结意图命中', () => {
    const s = classifyIntent('帮我总结这篇长报告的核心结论');
    expect(s.intent).toBe('summarize');
  });

  it('翻译意图命中', () => {
    const s = classifyIntent('把这段话翻译成英文');
    expect(s.intent).toBe('translate');
  });

  it('创作意图命中', () => {
    const s = classifyIntent('帮我写一首关于秋天的诗');
    expect(s.intent).toBe('creative');
    expect(s.slot).toBe('llm');
  });
});

describe('classifyIntent — 兜底', () => {
  it('空输入 → 轻量', () => {
    const s = classifyIntent('');
    expect(s.intent).toBe('quick_qa');
    expect(s.confidence).toBeLessThan(0.5);
  });

  it('短问句 → 轻量末选 poolIndex -1', () => {
    const s = classifyIntent('今天几号？');
    expect(s.intent).toBe('quick_qa');
    expect(s.poolIndex).toBe(-1);
  });

  it('无信号的长文本 → 默认 reasoning（宁强勿错）', () => {
    const s = classifyIntent('这块内容我想再讨论一下相关的背景和一些细节');
    expect(s.intent).toBe('reasoning');
    expect(s.slot).toBe('llm');
  });
});

describe('pickModelByIntent', () => {
  const ids = ['m-strong', 'm-mid', 'm-cheap'];
  it('poolIndex 0 → 首选', () => {
    expect(pickModelByIntent(ids, { poolIndex: 0 } as any)).toBe('m-strong');
  });
  it('poolIndex -1 → 末选(最省)', () => {
    expect(pickModelByIntent(ids, { poolIndex: -1 } as any)).toBe('m-cheap');
  });
  it('空池 → null', () => {
    expect(pickModelByIntent([], { poolIndex: 0 } as any)).toBeNull();
  });
});

describe('INTENT_LABELS', () => {
  it('每个意图都有中文标签', () => {
    const s = classifyIntent('分析方案');
    expect(typeof INTENT_LABELS[s.intent]).toBe('string');
    expect(INTENT_LABELS[s.intent].length).toBeGreaterThan(0);
  });
});
