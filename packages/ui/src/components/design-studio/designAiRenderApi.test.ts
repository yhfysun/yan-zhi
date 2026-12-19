import { describe, it, expect, vi, beforeEach } from 'vitest';

const postMock = vi.fn();
vi.mock('../../api/client', () => ({
  api: { post: (...args: any[]) => postMock(...args) },
}));

import { renderDesignImage } from './designAiRenderApi';

describe('designAiRenderApi · AI 效果图客户端', () => {
  beforeEach(() => postMock.mockReset());

  it('★★★ 把 imageDataUrl + stylePreset 原样发给后端', async () => {
    postMock.mockResolvedValue({ data: { images: [{ url: '/x.png' }], model: 'gpt-image-2', prompt: 'p' } });
    const payload = { imageDataUrl: 'data:image/png;base64,AAA', stylePreset: 'chinese-courtyard' as const };
    const result = await renderDesignImage(payload);
    expect(postMock).toHaveBeenCalledWith('/api/design/ai-render', payload);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.images[0].url).toBe('/x.png');
  });

  it('错误响应转成可读 message，不抛异常', async () => {
    postMock.mockResolvedValue({ error: 'AI 效果图生成失败：额度不足' });
    const result = await renderDesignImage({ imageDataUrl: 'data:image/png;base64,AAA', prompt: '画' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('AI 效果图生成失败：额度不足');
  });

  it('空响应给兜底文案', async () => {
    postMock.mockResolvedValue({});
    const result = await renderDesignImage({ imageDataUrl: 'data:image/png;base64,AAA', prompt: '画' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('AI 效果图生成失败');
  });

  it('新表达链路原样发送 promptConfig、表达类型和尺寸', async () => {
    postMock.mockResolvedValue({
      data: { images: [{ url: '/new.png' }], model: 'gpt-image-2', prompt: 'compiled', expressionKind: 'render-3d' },
    });
    const payload = {
      imageDataUrl: 'data:image/png;base64,AAA',
      expressionKind: 'render-3d' as const,
      promptConfig: {
        presetId: 'modern-villa',
        sourceType: 'line-art' as const,
        fidelity: 'strict' as const,
      },
      promptOverride: '用户编辑后的完整提示词',
      size: '1536x1024' as const,
    };
    const result = await renderDesignImage(payload);
    expect(postMock).toHaveBeenCalledWith('/api/design/ai-render', payload);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.expressionKind).toBe('render-3d');
  });
});
