import { describe, expect, it } from 'vitest';
import { guardRasterSvg, unwrapModelSvg } from '../src/services/design-raster-svg.js';

describe('unwrapModelSvg（剥大模型脏外壳）', () => {
  it('纯 SVG 原样透传', () => {
    const svg = '<svg><rect data-kind="living" x="0" y="0" width="100" height="100"/></svg>';
    expect(unwrapModelSvg(svg)).toBe(svg);
  });

  it('去掉 ```svg / ``` 代码围栏', () => {
    const wrapped = '```svg\n<svg><rect x="0" y="0" width="10" height="10"/></svg>\n```';
    const out = unwrapModelSvg(wrapped);
    expect(out).toBe('<svg><rect x="0" y="0" width="10" height="10"/></svg>');
    expect(out).not.toContain('```');
  });

  it('去掉 ```json 围栏与首尾空白', () => {
    const wrapped = '```json\n<svg></svg>\n```';
    expect(unwrapModelSvg(wrapped)).toBe('<svg></svg>');
  });

  it('剥离 <?xml?> 声明与 <!DOCTYPE>', () => {
    const decl = '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">\n<svg><rect/></svg>';
    const out = unwrapModelSvg(decl);
    expect(out).not.toContain('<?xml');
    expect(out).not.toContain('DOCTYPE');
    expect(out).toContain('<svg><rect/></svg>');
  });

  it('非字符串 → 空串', () => {
    expect(unwrapModelSvg(undefined)).toBe('');
    expect(unwrapModelSvg(123)).toBe('');
    expect(unwrapModelSvg(null)).toBe('');
  });
});

describe('guardRasterSvg（入库前护栏，绝不绕过确定性解析器）', () => {
  it('合法含 <rect> 的 SVG 放行', () => {
    const guard = guardRasterSvg('<svg><rect data-kind="bedroom" x="0" y="0" width="3000" height="4000"/></svg>');
    expect(guard.ok).toBe(true);
    expect(guard.message).toBe('');
  });

  it('空内容拒绝', () => {
    expect(guardRasterSvg('   ').ok).toBe(false);
  });

  it('内嵌位图 <image> 拒绝', () => {
    const guard = guardRasterSvg('<svg><image href="data:image/png;base64,AAA"/><rect/></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('位图');
  });

  it('带 transform 的分组拒绝', () => {
    const guard = guardRasterSvg('<svg><g transform="translate(1 2)"><rect/></g></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('transform');
  });

  it('没有任何房间矩形拒绝', () => {
    const guard = guardRasterSvg('<svg><path d="M0 0 L1 1"/></svg>');
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('矩形');
  });

  it('拆壳后再校验：围栏内藏位图仍被拒', () => {
    const wrapped = '```svg\n<svg><image href="x.png"/><rect/></svg>\n```';
    const guard = guardRasterSvg(unwrapModelSvg(wrapped));
    expect(guard.ok).toBe(false);
    expect(guard.message).toContain('位图');
  });

  it('拆壳后再校验：围栏内合法矩形通过', () => {
    const wrapped = '```svg\n<svg><rect x="0" y="0" width="100" height="100"/></svg>\n```';
    expect(guardRasterSvg(unwrapModelSvg(wrapped)).ok).toBe(true);
  });
});
