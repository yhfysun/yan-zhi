// @vitest-environment jsdom
/**
 * 富文本复制回归用例（2026-12-12 编辑器/阅读器优化 · 复制粘贴收口）
 * 关注点：copyElementRich / copySelectionRich 把"带格式正文"复制时，
 * 必须把代码块里的「复制按钮」「语言角标」这类 UI 装饰剥掉，否则粘到 Word/飞书会带出"复制"字样。
 * 同时校验 ClipboardItem 缺失时降级为纯文本、绝不静默丢内容。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { stripCopyChrome, copyText, copyHtml } from './clipboard';

// 统一渲染管线产出的真实结构（含 .fp-copy-btn / .fp-code-lang 装饰），用于断言剥离
const sample = () => `
  <h2 id="h-标题">标题</h2>
  <p>正文含 <code>inline</code> 与 <a href="https://a.test">链接</a></p>
  <ul><li><input type="checkbox" checked disabled> 已完成项</li></ul>
  <pre class="hljs fp-md-pre">
    <span class="fp-code-lang">js</span>
    <button class="fp-copy-btn" data-code="Y29uc29sZS5sb2coMSk=">复制</button>
    <code><span class="hljs-keyword">const</span> x = 1</code>
  </pre>
  <table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>
`;

function box(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

describe('stripCopyChrome', () => {
  it('剥掉复制按钮与语言角标，但保留代码文本与其它内容', () => {
    const el = box(sample());
    stripCopyChrome(el, null);
    expect(el.querySelector('.fp-copy-btn')).toBeNull();
    expect(el.querySelector('.fp-code-lang')).toBeNull();
    expect(el.querySelector('code')).not.toBeNull();
    expect(el.innerHTML).toContain('const');
    expect(el.innerHTML).not.toContain('复制'); // 按钮文字不应残留
    expect(el.querySelector('a')).not.toBeNull();
    expect(el.querySelector('table')).not.toBeNull();
  });

  it('尊重 [data-no-copy] 标记，自定义装饰一并移除', () => {
    const el = box('<p>正文</p><span data-no-copy class="my-deco">行号</span><b>加粗</b>');
    stripCopyChrome(el, null);
    expect(el.querySelector('[data-no-copy]')).toBeNull();
    expect(el.textContent).toContain('正文');
    expect(el.textContent).toContain('加粗');
  });

  it('兼容 md-copy-btn / code-copy-btn 类名（对话与笔记端）', () => {
    const el = box('<pre><button class="md-copy-btn">复制</button><button class="code-copy-btn">复制</button><code>k</code></pre>');
    stripCopyChrome(el, null);
    expect(el.querySelectorAll('button').length).toBe(0);
    expect(el.querySelector('code')?.textContent).toBe('k');
  });
});

describe('copyText 降级', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('navigator.clipboard.writeText 可用时走现代 API', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    const ok = await copyText('hello', { toast: false });
    expect(ok).toBe(true);
    expect(write).toHaveBeenCalledWith('hello');
  });

  it('Clipboard API 不可用时降级 execCommand，不抛未捕获异常', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    (document as any).execCommand = vi.fn().mockReturnValue(true);
    const ok = await copyText('fallback', { toast: false });
    expect(ok).toBe(true);
    expect((document as any).execCommand).toHaveBeenCalledWith('copy');
  });
});

describe('copyHtml 富文本', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('支持 ClipboardItem 时同时写入 text/html 与 text/plain', async () => {
    const written: Record<string, any> = {};
    class FakeClipboardItem {
      types: string[];
      constructor(items: Record<string, Blob>) {
        this.types = Object.keys(items);
        for (const [k, v] of Object.entries(items)) written[k] = v;
      }
    }
    (window as any).ClipboardItem = FakeClipboardItem;
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
    const ok = await copyHtml('<b>hi</b>', 'hi', { toast: false });
    expect(ok).toBe(true);
    expect(write).toHaveBeenCalled();
    expect(written['text/html']).toBeDefined();
    expect(written['text/plain']).toBeDefined();
  });

  it('不支持 ClipboardItem 时降级为纯文本，绝不丢内容', async () => {
    (window as any).ClipboardItem = undefined;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const ok = await copyHtml('<b>hi</b>', 'hi', { toast: false });
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hi');
  });
});
