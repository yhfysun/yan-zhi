import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  freshGeneratedImageSources,
  isNearDuplicateImage,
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

  it('换 URL、缩尺寸或重新编码后的参考图仍会被内容指纹拦住', async () => {
    const lineArt = await sharp({
      create: {
        width: 96,
        height: 64,
        channels: 3,
        background: '#ffffff',
      },
    })
      .composite([
        {
          input: Buffer.from('<svg width="96" height="64"><rect x="12" y="10" width="72" height="44" fill="none" stroke="#111" stroke-width="4"/><rect x="28" y="22" width="16" height="12" fill="#93c5fd"/></svg>'),
        },
      ])
      .png()
      .toBuffer();
    const resizedCopy = await sharp(lineArt).resize(64, 43).jpeg({ quality: 72 }).toBuffer();
    const distinctRender = await sharp({
      create: { width: 96, height: 64, channels: 3, background: '#334155' },
    }).png().toBuffer();

    await expect(isNearDuplicateImage(lineArt, resizedCopy)).resolves.toBe(true);
    await expect(isNearDuplicateImage(lineArt, distinctRender)).resolves.toBe(false);
  });
});
