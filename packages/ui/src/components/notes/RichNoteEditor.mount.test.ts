// @vitest-environment jsdom
/**
 * 富笔记编辑器异步就绪守门测试（2027-01-01）：
 * 修复「点渲染文本后光标落空」「Vditor 内部 focusout 误拆编辑器」「格式命令在就绪前丢失」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const vditorState = vi.hoisted(() => ({
  ctorCount: 0,
  focusCount: 0,
  clicks: [] as string[],
  getValue: () => '',
  destroyCount: 0,
  reset: () => {
    vditorState.ctorCount = 0;
    vditorState.focusCount = 0;
    vditorState.clicks = [];
    vditorState.getValue = () => '';
    vditorState.destroyCount = 0;
  },
}));

vi.mock('vditor', () => {
  class VditorStub {
    vditor: any;
    constructor(_el: HTMLElement, options: any) {
      vditorState.ctorCount += 1;
      const toolbar = document.createElement('div');
      toolbar.innerHTML = `
        <button data-type="headings"></button>
        <button data-tag="h1"></button>
        <button data-tag="h2"></button>
        <button data-type="bold"></button>
        <button data-type="italic"></button>
        <button data-type="undo"></button>
      `;
      toolbar.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => vditorState.clicks.push(b.dataset.tag || b.dataset.type || '?'));
      });
      this.vditor = { toolbar: { element: toolbar } };
      queueMicrotask(() => options.after?.());
    }
    focus() { vditorState.focusCount += 1; }
    getValue() { return vditorState.getValue(); }
    setValue() { /* noop */ }
    insertValue() { /* noop */ }
    destroy() { vditorState.destroyCount += 1; }
  }
  return { default: VditorStub };
});
vi.mock('vditor/dist/index.css', () => ({}));

import RichNoteEditor from './RichNoteEditor.vue';

const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];
async function mountEditor(props: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(RichNoteEditor as unknown as App, {
    modelValue: '',
    showToolbar: false,
    ...props,
  });
  app.mount(host);
  mounted.push({ host, unmount: () => app.unmount() });
  await vi.waitFor(() => expect(vditorState.ctorCount).toBe(1));
  await nextTick();
  return host;
}

beforeEach(vditorState.reset);
afterEach(() => {
  for (const m of mounted) m.unmount();
  mounted.length = 0;
  document.body.innerHTML = '';
});

describe('RichNoteEditor · 异步就绪与格式命令', () => {
  it('autoFocus：Vditor 就绪后自动把光标放进正文', async () => {
    await mountEditor({ autoFocus: true });
    expect(vditorState.focusCount).toBe(1);
  });

  it('就绪前调用 focus / exec 会排队，after 后补齐而不丢命令', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(RichNoteEditor as unknown as App, { modelValue: '', showToolbar: false });
    const vm = app.mount(host) as any;
    mounted.push({ host, unmount: () => app.unmount() });
    vm.focus();
    vm.exec('heading', 'h2');
    await vi.waitFor(() => expect(vditorState.ctorCount).toBe(1));
    await nextTick();
    expect(vditorState.focusCount).toBe(1);
    expect(vditorState.clicks).toEqual(['h2']);
  });

  it('隐藏工具栏仍保留命令 DOM，exec 可驱动加粗/标题/正文', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(RichNoteEditor as unknown as App, { modelValue: '', showToolbar: false });
    const vm = app.mount(host) as any;
    mounted.push({ host, unmount: () => app.unmount() });
    await vi.waitFor(() => expect(vditorState.ctorCount).toBe(1));
    expect(vm.exec('bold')).toBe(true);
    expect(vm.exec('heading', 'h1')).toBe(true);
    expect(vm.exec('heading', '')).toBe(true);
    expect(vditorState.clicks).toEqual(['bold', 'h1', 'headings']);
  });
});
