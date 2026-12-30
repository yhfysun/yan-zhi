// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  IMAGE_LAYOUT_KEY,
  clampImageSize,
  imageLayoutStyle,
  loadImageLayouts,
  saveImageLayouts,
  WRAP_LABELS,
} from './note-image-layout';

afterEach(() => localStorage.clear());

describe('note-image-layout', () => {
  it('布局按图片 URL 存 localStorage，不写进 markdown 正文', () => {
    const url = '/api/generated/images/p.png';
    expect(loadImageLayouts()).toEqual({});
    saveImageLayouts({ [url]: { w: 280, h: 160, a: 'right', wr: 'around' } });
    expect(loadImageLayouts()[url]).toEqual({ w: 280, h: 160, a: 'right', wr: 'around' });
    expect(JSON.stringify(localStorage.getItem(IMAGE_LAYOUT_KEY))).not.toContain('```');
  });

  it('尺寸钳制在 40~2400px', () => {
    expect(clampImageSize(320)).toBe(320);
    expect(clampImageSize(10)).toBe(40);
    expect(clampImageSize(99999)).toBe(2400);
    expect(clampImageSize('abc')).toBeUndefined();
  });

  it('四周型按对齐方向浮动，文字环绕', () => {
    expect(imageLayoutStyle({ w: 200, a: 'right', wr: 'around' })).toMatchObject({ float: 'right', width: '200px' });
    expect(imageLayoutStyle({ a: 'left', wr: 'around' }).float).toBe('left');
  });

  it('五种环绕类型均有样式与中文标签', () => {
    for (const wr of Object.keys(WRAP_LABELS) as Array<keyof typeof WRAP_LABELS>) {
      const style = imageLayoutStyle({ wr, a: 'center' });
      expect(Object.keys(style).length).toBeGreaterThan(0);
    }
    expect(imageLayoutStyle({ wr: 'front' }).zIndex).toBe('3');
    expect(imageLayoutStyle({ wr: 'behind' }).zIndex).toBe('0');
    expect(imageLayoutStyle({ wr: 'topbottom' }).display).toBe('block');
    expect(imageLayoutStyle({ wr: 'inline', a: 'center' }).display).toBe('inline-block');
  });

  it('坏数据不炸', () => {
    localStorage.setItem(IMAGE_LAYOUT_KEY, '{oops');
    expect(loadImageLayouts()).toEqual({});
  });
});
