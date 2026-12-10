import { describe, expect, it } from 'vitest';
import { MAX_DRAWING_HTML_CHARS, renderHtmlToPdf } from '../src/services/design-drawing-pdf.js';

describe('服务端图集直出 PDF（renderHtmlToPdf）', () => {
  it('渲染含中文的 HTML 得到真实 %PDF 字节', async () => {
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head>'
      + '<body style="font-family:sans-serif"><h1>智造设计 农房图集</h1>'
      + '<div style="border:1px solid #333;width:120mm;height:60mm">平面 A3</div></body></html>';
    const pdf = await renderHtmlToPdf(html, { format: 'A3', landscape: true });
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  }, 90_000);

  it('空 HTML 直接拒绝，不启动渲染', async () => {
    await expect(renderHtmlToPdf('   ')).rejects.toThrow('为空');
  });

  it('超大 HTML 拒绝', async () => {
    const huge = '<html>' + 'x'.repeat(MAX_DRAWING_HTML_CHARS + 10) + '</html>';
    await expect(renderHtmlToPdf(huge)).rejects.toThrow('过大');
  });

  it('非法 format 回落 A3 仍可出图', async () => {
    const pdf = await renderHtmlToPdf('<html><body><p>hi</p></body></html>', { format: 'A99' as never });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 90_000);
});
