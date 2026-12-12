import { describe, it, expect } from 'vitest';
import { createMarkdownIt, renderMarkdownDoc } from './markdown';

const sample = [
  '# 标题一',
  '## 小节 A',
  '> [!NOTE] 这是说明块',
  '> 第二行',
  '- [ ] 未完成任务',
  '- [x] 已完成任务',
  '行内公式 $E=mc^2$ 结束',
  '$$\\int_0^1 x^2 dx$$',
  '| 列1 | 列2 |',
  '| --- | --- |',
  '| a | b |',
  '```js',
  'const x = 1;',
  '```',
  '```mermaid',
  'graph TD; A-->B;',
  '```',
  '<script>alert(1)</script>',
  '[bad](javascript:alert(1))',
].join('\n');

describe('markdown factory', () => {
  it('任务清单 → 复选框', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt(), sample);
    expect(html).toContain('md-task-check');
    expect(html).toMatch(/<input type="checkbox"[^>]*checked/);
  });
  it('callout → 语义卡片', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt(), sample);
    expect(html).toContain('md-callout-note');
    expect(html).toContain('md-callout-title');
  });
  it('KaTeX 渲染为公式标记（非转义源码）', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt(), sample);
    expect(html).toContain('katex');
    expect(html).toContain('md-katex-block');
  });
  it('代码块高亮未被二次转义（关键回归）', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt({ langLabel: true }), sample);
    expect(html).toContain('<span class="hljs-keyword">');
    expect(html).not.toContain('&lt;span class=\"hljs-');
    expect(html).toContain('md-code-lang');
  });
  it('mermaid 围栏 → 占位 div', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt({ mermaid: true }), sample);
    expect(html).toContain('md-mermaid');
    expect(html).toContain('data-src');
  });
  it('安全：script 转义、javascript: 链接不落地', () => {
    const { html } = renderMarkdownDoc(createMarkdownIt(), sample);
    expect(html).not.toContain('<script>');
    expect(html).not.toMatch(/href="javascript:/i);
  });
  it('大纲收集 + 锚点 id', () => {
    const { html, toc } = renderMarkdownDoc(createMarkdownIt({ idPrefix: 'h' }), sample);
    expect(toc.length).toBeGreaterThanOrEqual(2);
    expect(toc[0].id).toMatch(/^h-/);
    expect(html).toContain('id="' + toc[0].id + '"');
  });
});
