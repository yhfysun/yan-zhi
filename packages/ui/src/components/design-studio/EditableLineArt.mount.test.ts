// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import EditableLineArt from './EditableLineArt.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400" width="800" height="400">
  <rect x="0" y="0" width="800" height="400" fill="#ffffff"/>
  <g fill="none" stroke="#111827" stroke-width="2">
    <line x1="100" y1="100" x2="300" y2="100"/>
  </g>
  <g fill="#111827" font-family="Arial, sans-serif" font-size="24">
    <text x="100" y="200">原标注</text>
  </g>
</svg>`;

function pointer(type: string, x: number, y: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
}

function mockSvgRect(root: HTMLElement): void {
  const svg = root.querySelector('.ela-canvas svg')!;
  svg.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 400,
    width: 800,
    height: 400,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
  document.body.innerHTML = '';
});

describe('EditableLineArt', () => {
  it('可拖动线段、双击改文字，并支持 Ctrl+Z / Ctrl+Y 撤销重做', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const changes: string[] = [];
    app = createApp(EditableLineArt, {
      svg: SAMPLE_SVG,
      snap: 5,
      onChange: (svg: string) => changes.push(svg),
    });
    app.mount(host);
    await nextTick();

    const editable = host.querySelectorAll('[data-la-editable="true"]');
    expect(editable).toHaveLength(2);
    expect(editable[0].getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expect(host.querySelector('svg > rect')!.hasAttribute('data-la-editable')).toBe(false);
    mockSvgRect(host);

    const line = host.querySelector<SVGLineElement>('line[data-la-editable="true"]')!;
    line.dispatchEvent(pointer('pointerdown', 150, 100));
    line.dispatchEvent(pointer('pointermove', 250, 100));
    line.dispatchEvent(pointer('pointerup', 250, 100));
    await nextTick();
    expect(changes).toHaveLength(1);
    expect(Number(host.querySelector('line')!.getAttribute('x1'))).toBe(200);
    expect(Number(host.querySelector('line')!.getAttribute('x2'))).toBe(400);

    host.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await nextTick();
    expect(Number(host.querySelector('line')!.getAttribute('x1'))).toBe(100);
    expect(Number(host.querySelector('line')!.getAttribute('x2'))).toBe(300);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    await nextTick();
    expect(Number(host.querySelector('line')!.getAttribute('x1'))).toBe(200);

    const text = host.querySelector<SVGTextElement>('text')!;
    text.dispatchEvent(pointer('pointerdown', 120, 200));
    text.dispatchEvent(pointer('pointerup', 120, 200));
    text.dispatchEvent(pointer('pointerdown', 120, 200));
    text.dispatchEvent(pointer('pointerup', 120, 200));
    await nextTick();
    const editor = host.querySelector<HTMLFormElement>('.ela-editor')!;
    expect(editor).toBeTruthy();
    const textInput = editor.querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(textInput.value).toBe('原标注');
    textInput.value = '新标注';
    textInput.dispatchEvent(new Event('input', { bubbles: true }));
    editor.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(host.querySelector('text')!.textContent).toBe('新标注');
  });
});
