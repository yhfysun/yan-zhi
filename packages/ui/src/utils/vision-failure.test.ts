import { describe, expect, it } from 'vitest';
import { isHomeTunnelOutage, summarizeVisionFailure } from './vision-failure';

describe('vision-failure', () => {
  it('家庭电脑本机模型 502 时点明隧道断开和真实错误，而不是只说 OCR 不可用', () => {
    const msg = summarizeVisionFailure([
      {
        model: '本机模型（llm）/qwen3.5-4b-vlm',
        message: 'vision 请求失败: 502 Bad Gateway <html>\n<head>502</head>',
        homeLocal: true,
      },
    ], {});

    expect(msg).toContain('本机模型（llm）/qwen3.5-4b-vlm');
    expect(msg).toContain('502 Bad Gateway');
    expect(msg).toContain('127.0.0.1:18099');
    expect(msg).toContain('反向隧道');
    expect(msg).not.toContain('\n');
  });

  it('云端视觉模型失败只报自身原因，不误报家庭隧道', () => {
    const msg = summarizeVisionFailure([
      { model: '云端/qwen-vl', message: 'vision 请求失败: 401 Unauthorized invalid api key' },
    ], {});

    expect(msg).toContain('云端/qwen-vl');
    expect(msg).toContain('401 Unauthorized');
    expect(msg).not.toContain('127.0.0.1:18099');
    expect(msg).not.toContain('反向隧道');
  });

  it('所有候选都在冷却/不支持时说明是跳过，不谎称已调用', () => {
    const msg = summarizeVisionFailure([], { skipped: 2 });
    expect(msg).toContain('跳过 2 个');
    expect(msg).not.toContain('已尝试的视觉模型都失败了');
  });

  it('没有任何视觉候选时给出可操作提示', () => {
    const msg = summarizeVisionFailure([], {});
    expect(msg).toContain('当前没有可用的视觉模型');
  });

  it('只有本机来源的网络/网关错误才算隧道故障', () => {
    expect(isHomeTunnelOutage({ message: 'HTTP 502 Bad Gateway', homeLocal: true })).toBe(true);
    expect(isHomeTunnelOutage({ message: 'fetch failed', homeLocal: true })).toBe(true);
    expect(isHomeTunnelOutage({ message: 'HTTP 502 Bad Gateway', homeLocal: false })).toBe(false);
    expect(isHomeTunnelOutage({ message: 'HTTP 400 image not supported', homeLocal: true })).toBe(false);
  });
});
