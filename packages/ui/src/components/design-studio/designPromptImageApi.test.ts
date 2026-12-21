import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../api/client', () => ({
  api: {
    get: (...args: any[]) => getMock(...args),
    post: (...args: any[]) => postMock(...args),
  },
}));

import {
  generateDesignPromptImage,
  listDesignPromptImageOptions,
} from './designPromptImageApi';

describe('designPromptImageApi', () => {
  beforeEach(() => {
    getMock.mockReset();
    postMock.mockReset();
  });

  it('调用已带 /api 基址的客户端时不再重复拼接 /api', async () => {
    getMock.mockResolvedValue({ data: { models: [], needsToken: true, reason: 'Token' } });
    postMock.mockResolvedValue({
      data: {
        image: { url: '/api/generated/images/x.png', mediaType: 'image/png', model: 'img' },
        prompt: 'p',
        option: { id: 'p::m' },
      },
    });

    await listDesignPromptImageOptions();
    await listDesignPromptImageOptions('image-to-image');
    await generateDesignPromptImage({ prompt: '画一张图', optionId: 'p::m' });

    expect(getMock).toHaveBeenCalledWith('/design/prompt-image/options');
    expect(getMock).toHaveBeenCalledWith('/design/prompt-image/options?mode=image-to-image');
    expect(postMock).toHaveBeenCalledWith('/design/prompt-image/generate', {
      prompt: '画一张图',
      optionId: 'p::m',
    });
  });
});
