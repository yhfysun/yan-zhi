// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function annotationBootstrap(): (config?: Record<string, unknown>) => any {
  const file = path.resolve(process.cwd(), '../../apps/desktop/main.cjs');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('function yzAnnotationBootstrap(config)');
  expect(start).toBeGreaterThanOrEqual(0);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  expect(end).toBeGreaterThan(braceStart);
  return new Function(`return ${source.slice(start, end).replace(/^function yzAnnotationBootstrap\(config\)/, 'function (config)')}`)();
}

afterEach(() => {
  try { (window as any).__yzAnnotation?.teardown?.(); } catch { /* ignore */ }
  document.documentElement.innerHTML = '<head></head><body></body>';
});

describe('Codex-style browser annotation bootstrap', () => {
  it('captures semantic target ids and exposes mode/suspend/focus controls', () => {
    document.body.innerHTML = `
      <article data-yz-annotate-id="lesson-card" data-yz-annotate-label="课程卡">
        <button id="start">开始本节</button>
      </article>
    `;
    const button = document.getElementById('start') as HTMLButtonElement;
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [button],
    });

    const boot = annotationBootstrap();
    boot({ mode: 'element', items: [] });
    expect((window as any).__yzAnnotation.getMode()).toBe('element');

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    const host = document.getElementById('__yz_annotation_host') as HTMLElement;
    const textarea = host.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    textarea.value = '按钮文案需要改';
    const save = host.shadowRoot?.querySelector('[data-act="save"]') as HTMLButtonElement;
    save.click();

    const items = (window as any).__yzAnnotation.take();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'element',
      label: '课程卡',
      comment: '按钮文案需要改',
    });
    expect(items[0].anchor.targetId).toBe('lesson-card');
    expect(items[0].anchor.selector).toContain('data-yz-annotate-id');

    expect((window as any).__yzAnnotation.setMode('text').mode).toBe('text');
    expect((window as any).__yzAnnotation.suspend()).toBe(true);
    expect((window as any).__yzAnnotation.resume()).toBe(true);
  });

  it('restores a saved annotation by selector', () => {
    document.body.innerHTML = '<section><p id="target">位置、速度与加速度</p></section>';
    const boot = annotationBootstrap();
    const saved = {
      id: 'saved-1',
      type: 'text',
      label: '文本「位置、速度与加速度」',
      comment: '这里需要补图',
      pageUrl: location.href,
      createdAt: 1,
      rect: { x: 0, y: 0, w: 10, h: 10 },
      anchor: {
        selector: '#target',
        rect: { x: 0, y: 0, w: 10, h: 10 },
      },
    };
    const result = boot({ mode: 'text', items: [saved] });
    expect(result).toMatchObject({ ok: true, version: 2, mode: 'text', restored: 1 });
    expect((window as any).__yzAnnotation.focus(saved).ok).toBe(true);
  });

  it('captures selected text with quote, offsets and surrounding context', async () => {
    document.body.innerHTML = '<article><p id="copy">本节学习位置、速度与加速度三个概念。</p></article>';
    const textNode = document.getElementById('copy')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 4);
    range.setEnd(textNode, 13);
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [{ width: 100, height: 20, left: 10, top: 20, right: 110, bottom: 40 }],
    });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ width: 100, height: 20, left: 10, top: 20, right: 110, bottom: 40 }),
    });
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const boot = annotationBootstrap();
    boot({ mode: 'text', items: [] });
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 10, clientY: 20 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const host = document.getElementById('__yz_annotation_host') as HTMLElement;
    const textarea = host.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    textarea.value = '这段需要拆成两步';
    (host.shadowRoot?.querySelector('[data-act="save"]') as HTMLButtonElement).click();

    const items = (window as any).__yzAnnotation.take();
    expect(items[0]).toMatchObject({
      type: 'text',
      comment: '这段需要拆成两步',
      anchor: {
        text: {
          quote: '位置、速度与加速度',
          start: 4,
          end: 13,
        },
      },
    });
    expect(items[0].anchor.text.prefix).toContain('本节学习');
    expect(items[0].anchor.text.suffix).toContain('三个概念');
  });
});

describe('browser annotation bootstrap · 样式微调模式', () => {
  it('点选元素打开样式面板，改属性实时生效，保存后 take() 带属性变更清单', () => {
    document.body.innerHTML = `
      <button id="btn" style="color: rgb(0, 0, 0); border-radius: 0px;">按钮</button>
    `;
    const button = document.getElementById('btn') as HTMLButtonElement;
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [button],
    });
    const boot = annotationBootstrap();
    boot({ mode: 'style', items: [] });
    expect((window as any).__yzAnnotation.getMode()).toBe('style');

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    const host = document.getElementById('__yz_annotation_host') as HTMLElement;
    const sty = host.shadowRoot?.querySelector('.sty') as HTMLElement;
    expect(sty.classList.contains('on')).toBe(true);

    const colorInput = sty.querySelector('input[data-sty="color"]') as HTMLInputElement;
    colorInput.value = '#ff0000';
    colorInput.dispatchEvent(new Event('input', { bubbles: true }));
    // 实时预览：inline style 已生效
    expect(button.style.getPropertyValue('color')).toContain('255');

    const radius = sty.querySelector('input[data-sty="border-radius"]') as HTMLInputElement;
    radius.value = '12';
    radius.dispatchEvent(new Event('input', { bubbles: true }));

    const saveBtn = sty.querySelector('[data-sty-act="save"]') as HTMLButtonElement;
    saveBtn.click();
    const taken = (window as any).__yzAnnotation.take() as any[];
    expect(taken.length).toBe(1);
    const edits = taken[0].styleEdits;
    expect(Array.isArray(edits)).toBe(true);
    expect(edits.length).toBe(2);
    expect(edits[0].prop).toBe('color');
    expect(edits[0].before).toContain('rgb(0, 0, 0)');
    expect(edits[0].after).toBe('#ff0000');
    expect(edits[1].prop).toBe('border-radius');
    expect(edits[1].after).toBe('12px');
    // 保存后保留预览样式（用户看到的效果即确认效果）
    expect(button.style.getPropertyValue('color')).not.toBe('');
  });

  it('页内提示气泡 + 按住空格临时穿透操作网页（对标 Codex）', () => {
    document.body.innerHTML = '<button id="b3">按钮</button>';
    const button = document.getElementById('b3') as HTMLButtonElement;
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [button],
    });
    const boot = annotationBootstrap();
    boot({ mode: 'element', items: [] });
    const host = document.getElementById('__yz_annotation_host') as HTMLElement;
    const tip = host.shadowRoot?.querySelector('.tip') as HTMLElement;
    // 开启即出现页内提示，且提示「空格」键位
    expect(tip.classList.contains('on')).toBe(true);
    expect(tip.querySelector('kbd')?.textContent).toContain('空格');

    // 按住空格 → 临时穿透：此时点选元素不应弹出批注评论框
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    const cmp = host.shadowRoot?.querySelector('.cmp') as HTMLElement;
    expect(cmp.classList.contains('on')).toBe(false);
    // 空格穿透不拦截事件：mousedown 未被 preventDefault
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 2, clientY: 2 });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);

    // 松开空格 → 恢复批注：再点选即弹出评论框
    document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    expect(cmp.classList.contains('on')).toBe(true);
  });

  it('取消时不保留 inline 样式', () => {
    document.body.innerHTML = `
      <button id="btn2">按钮</button>
    `;
    const button = document.getElementById('btn2') as HTMLButtonElement;
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [button],
    });
    annotationBootstrap()({ mode: 'style', items: [] });
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 2, clientY: 2 }));
    const host = document.getElementById('__yz_annotation_host') as HTMLElement;
    const sty = host.shadowRoot?.querySelector('.sty') as HTMLElement;
    const colorInput = sty.querySelector('input[data-sty="color"]') as HTMLInputElement;
    colorInput.value = '#00ff00';
    colorInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(button.style.getPropertyValue('color')).not.toBe('');
    (sty.querySelector('[data-sty-act="cancel"]') as HTMLButtonElement).click();
    expect(button.style.getPropertyValue('color')).toBe('');
    expect((window as any).__yzAnnotation.take().length).toBe(0);
  });
});

