import { describe, expect, it } from 'vitest';
import {
  freshGeneratedImageSources,
  isFingerprintNearDuplicate,
} from '../src/services/web-session-image-detect.js';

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

  it('换 URL、缩尺寸或重新编码后的参考图仍会被内容指纹拦住', () => {
    const reference = [
      255, 255, 255, 255, 20, 20, 20, 255, 147, 197, 253, 255, 255, 255, 255, 255,
    ];
    const compressedCopy = [
      254, 255, 254, 255, 22, 21, 23, 255, 145, 194, 251, 255, 253, 254, 252, 255,
    ];
    const distinctRender = [
      51, 65, 85, 255, 190, 140, 90, 255, 30, 100, 200, 255, 240, 240, 240, 255,
    ];

    expect(isFingerprintNearDuplicate(reference, compressedCopy)).toBe(true);
    expect(isFingerprintNearDuplicate(reference, distinctRender)).toBe(false);
  });
});
