// 行内富文本样式往返单测：颜色/字号/字体/删除线可保留，XSS 与危险属性一律剥离。
import { describe, it, expect } from 'vitest';
import { sanitizeRichHtml, richHtmlToRuns, htmlHasMarkup, richHtmlToText } from './rich-text';

describe('rich-text 样式白名单', () => {
  it('保留 b/i/u/s 与 span 的颜色/字号/字体/背景，重排为规范串', () => {
    const out = sanitizeRichHtml('<span style="color:#FF0000;font-size:14px">红</span><b>粗</b><s>删</s>');
    expect(out).toContain('color:#ff0000');
    expect(out).toContain('font-size:10.5pt'); // 14px * 0.75
    expect(out).toContain('<b>粗</b>');
    expect(out).toContain('<s>删</s>');
  });

  it('剥掉 script/img、事件处理器、未知标签，但保留其文本（防 XSS）', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(1)</script><span onclick="x()" style="color:#ff0000;position:absolute">A</span>';
    const out = sanitizeRichHtml(evil);
    expect(out).not.toMatch(/script/i);
    expect(out).not.toMatch(/onclick/i);
    expect(out).not.toMatch(/onerror/i);
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toMatch(/position/i); // 非白名单样式属性被丢弃
    expect(out).toContain('color:#ff0000');
    expect(out).toContain('A');
  });

  it('url() / expression() 等危险值一律拒绝', () => {
    const out = sanitizeRichHtml('<span style="background:url(javascript:1);color:#ff0000">z</span>');
    expect(out).not.toMatch(/url\(/i);
    expect(out).toContain('color:#ff0000');
  });

  it('richHtmlToRuns 解析出逐字颜色与字号', () => {
    const runs = richHtmlToRuns('<span style="color:#0000ff;font-size:18pt"><b>Hi</b></span> plain');
    const hi = runs.find((r) => r.text === 'Hi');
    expect(hi).toBeTruthy();
    expect(hi!.color).toBe('#0000ff');
    expect(hi!.size).toBe(18);
    expect(hi!.bold).toBe(true);
    const plain = runs.find((r) => r.text.includes('plain'));
    expect(plain?.color).toBeUndefined();
  });

  it('仅字色（无 b/i/u）也算富标记，不会被误判为纯文本', () => {
    expect(htmlHasMarkup('<span style="color:#123456">x</span>')).toBe(true);
    expect(htmlHasMarkup('<span>x</span>')).toBe(false);
    expect(htmlHasMarkup('plain')).toBe(false);
  });

  it('纯文本往返不丢字符，实体被正确解码', () => {
    expect(richHtmlToText('<span style="color:#ff0000">a &amp; b &lt;c&gt;</span>')).toBe('a & b <c>');
  });
});
