import { describe, expect, it } from 'vitest';
import {
  createLocalFloorplanLineArt,
  thinBinaryMask,
  traceSkeletonToSvgPath,
} from './designStudioRasterLocalLineArt';

describe('图片转 2D 线稿 · 本地描线', () => {
  it('把二值墨线细化成中心线并输出描边 path', () => {
    const mask = new Uint8Array([
      0, 0, 0, 0, 0,
      1, 1, 1, 1, 1,
      0, 0, 0, 0, 0,
    ]);
    const skeleton = thinBinaryMask(mask, 5, 3);
    const path = traceSkeletonToSvgPath(skeleton, 5, 3);
    expect(path).toContain('M');
    expect(path).toContain('L');
    expect(path).not.toContain('Z');
    expect(path.length).toBeGreaterThan(8);
  });

  it('从带墙线的平面图片生成纯矢量 SVG（不嵌入位图）', () => {
    const width = 80;
    const height = 60;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const black = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    };
    for (let x = 10; x < 70; x += 1) {
      for (let t = 0; t < 2; t += 1) {
        black(x, 10 + t);
        black(x, 50 + t);
      }
    }
    for (let y = 10; y < 52; y += 1) {
      for (let t = 0; t < 2; t += 1) {
        black(10 + t, y);
        black(70 + t, y);
      }
    }
    for (let y = 10; y < 50; y += 1) black(42, y);
    const result = createLocalFloorplanLineArt({ data, width, height } as ImageData);
    expect(result).not.toBeNull();
    expect(result!.svg).toContain('<path d="M');
    expect(result!.svg).toContain('fill="none"');
    expect(result!.svg).toContain('stroke-width="1.8"');
    expect(result!.svg).not.toContain('fill-rule');
    expect(result!.svg).not.toContain('<image');
    expect(result!.inkPixels).toBeGreaterThan(100);
  });

  it('空白图返回 null，不伪造线稿', () => {
    const data = new Uint8ClampedArray(20 * 20 * 4).fill(255);
    expect(createLocalFloorplanLineArt({ data, width: 20, height: 20 } as ImageData)).toBeNull();
  });
});
