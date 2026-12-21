import { describe, expect, it } from 'vitest';
import { freshGeneratedImageSources } from '../src/services/web-session-image-detect.js';

describe('网页会话图生图结果判定', () => {
  it('参考图预览延迟出现时不会把输入图误判成生成结果', () => {
    const reference = 'https://cdn.example/reference-lineart.png';
    expect(freshGeneratedImageSources({
      before: ['https://cdn.example/old-message.png'],
      reference: [reference],
      current: [
        'https://cdn.example/old-message.png',
        reference,
      ],
    })).toEqual([]);
  });

  it('只返回提交后新出现且不等于参考图的图片', () => {
    const reference = 'https://cdn.example/reference-lineart.png';
    expect(freshGeneratedImageSources({
      before: ['https://cdn.example/old-message.png'],
      reference: [reference],
      current: [
        'https://cdn.example/old-message.png',
        reference,
        'https://cdn.example/generated-render.jpg',
      ],
    })).toEqual(['https://cdn.example/generated-render.jpg']);
  });
});
