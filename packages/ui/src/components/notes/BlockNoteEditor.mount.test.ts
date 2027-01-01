// @vitest-environment jsdom
/**
 * 块编辑器 Word 式能力守门测试（2027-01-01）：
 * - 导图之后始终可继续输入普通文本（且自动聚焦该空文本段）；
 * - 标题/字体属性/对齐/段落属性/表格/图片/图表/手写画图齐全；
 * - 右键菜单含插入表格、图表、图片、手写、时间点。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';

const state = vi.hoisted(() => ({
  focusLog: [] as string[],
  execLog: [] as Array<{ cmd: string; arg?: string }>,
  apiPost: vi.fn(async () => ({ url: '/api/generated/images/hand.png' })),
}));

vi.mock('../../api/client', () => ({ api: { post: state.apiPost } }));
vi.mock('../../utils/editor-behavior', () => ({ fileToBase64: vi.fn(async () => 'AAAA') }));

vi.mock('./RichNoteEditor.vue', () => ({
  default: {
    name: 'RichNoteEditorStub',
    props: {
      modelValue: String, placeholder: String, compact: Boolean,
      showToolbar: Boolean, autoFocus: Boolean, autoHeight: Boolean,
    },
    emits: ['update:modelValue', 'focus', 'ready'],
    setup(props: any, { emit, expose }: any) {
      const el = ref<HTMLElement | null>(null);
      expose({
        focus: () => { state.focusLog.push('focus'); },
        insert: (text: string) => { emit('update:modelValue', `${props.modelValue || ''}${text}`); return true; },
        exec: (cmd: string, arg?: string) => { state.execLog.push({ cmd, arg }); return true; },
        ready: () => true,
      });
      return () => h('div', { class: 'vditor-reset', ref: el }, [
        h('p', {}, props.modelValue || props.placeholder || ''),
        h('button', { class: 'stub-exec', onClick: () => emit('ready') }, 'ready'),
      ]);
    },
  },
}));

vi.mock('../mindmap/MindEditor.vue', () => ({
  default: {
    name: 'MindEditorStub',
    props: { modelValue: String, height: Number, readonly: Boolean, compact: Boolean },
    setup: () => () => h('div', { class: 'stub-mind-canvas' }, 'mind'),
  },
}));

vi.mock('./NoteChartBlock.vue', () => ({
  default: {
    name: 'NoteChartBlockStub',
    props: { modelValue: String },
    setup: (props: any) => () => h('div', { class: 'stub-note-chart', 'data-chart-json': props.modelValue }, 'chart'),
  },
}));

vi.mock('./NoteDrawPad.vue', () => ({
  default: {
    name: 'NoteDrawPadStub',
    props: { visible: Boolean },
    emits: ['close', 'insert'],
    setup(props: any, { emit }: any) {
      return () => props.visible
        ? h('button', { class: 'stub-draw-insert', onClick: () => emit('insert', 'data:image/png;base64,AAAA') }, '画好插入')
        : null;
    },
  },
}));

import BlockNoteEditor from './BlockNoteEditor.vue';

const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];
async function mountEditor(md = '# 标题\n- ⏱5:01 要点', extras: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(BlockNoteEditor as unknown as App, {
    modelValue: md,
    timestamp: () => '⏱5:01',
    'onUpdate:modelValue': vi.fn(),
    ...extras,
  });
  app.mount(host);
  mounted.push({ host, unmount: () => app.unmount() });
  await nextTick();
  await nextTick();
  return host;
}

beforeEach(() => {
  state.focusLog.length = 0;
  state.execLog.length = 0;
  state.apiPost.mockClear();
  localStorage.clear();
});
afterEach(() => {
  for (const m of mounted) m.unmount();
  mounted.length = 0;
  document.body.innerHTML = '';
});

describe('BlockNoteEditor · Word 式文档编辑', () => {
  it('格式栏提供标题、字体属性、段落对齐、表格、图表、手写画图', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]') as HTMLElement;
    expect(bar).toBeTruthy();
    const labels = [...bar.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['正文', 'H1', 'H2', 'H3', 'B', 'I', 'S', '左', '中', '右', '两端', '段落', '表格', '图片', '图表', '手写', '撤销', '重做']));
    expect(bar.querySelector('select[aria-label="字号"]')).toBeTruthy();
    expect(bar.querySelector('select[aria-label="字体"]')).toBeTruthy();
    expect(bar.querySelector('input[aria-label="文字颜色"]')).toBeTruthy();
  });

  it('标题与加粗按钮驱动 Vditor 命令', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]')!;
    ([...bar.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'H2') as HTMLElement).click();
    ([...bar.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'B') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(state.execLog).toEqual(expect.arrayContaining([
        { cmd: 'heading', arg: 'h2' },
        { cmd: 'bold', arg: undefined },
      ]));
    });
  });

  it('居中对齐与段落设置持久化到 localStorage，不污染 markdown', async () => {
    const host = await mountEditor('居中段落内容');
    // 先点渲染段落进入编辑态
    (host.querySelector('.bne-text-render') as HTMLElement).click();
    await nextTick();
    const bar = host.querySelector('[data-format-bar]')!;
    ([...bar.querySelectorAll('button')].find((b) => b.textContent?.trim() === '中') as HTMLElement).click();
    await nextTick();
    const para = host.querySelector('.bne-text-edit p') as HTMLElement;
    expect(para.style.textAlign).toBe('center');
    const saved = JSON.parse(localStorage.getItem('yz.note.paragraph-layout.v1') || '{}');
    expect(saved['居中段落内容']?.a).toBe('center');
  });

  it('右键菜单含时间点/表格/折线柱状饼图/思维导图/图片/手写，点表格插入可编辑表格块', async () => {
    const host = await mountEditor();
    const bne = host.querySelector('.bne') as HTMLElement;
    bne.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    await nextTick();
    const menu = document.querySelector('[data-note-ctx-menu]') as HTMLElement;
    expect(menu).toBeTruthy();
    expect([...menu.querySelectorAll('button')].map((b) => b.dataset.ctxAction)).toEqual(
      expect.arrayContaining(['timestamp', 'table', 'mind', 'line', 'bar', 'pie', 'image', 'draw']),
    );
    (menu.querySelector('[data-ctx-action="table"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-block-type="chart"]')).toBeTruthy();
    expect(JSON.parse(host.querySelector('.stub-note-chart')!.getAttribute('data-chart-json') || '{}').chart).toBe('table');
    expect(host.innerHTML).not.toContain('| --- | --- | --- |');
  });

  it('格式栏「图表」hover 子菜单可插入思维导图与折线/柱状/饼图，且之后可继续打字', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]')!;
    (bar.querySelector('.bne-menu-wrap') as HTMLElement).dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    const sub = bar.querySelector('[data-chart-submenu]') as HTMLElement;
    expect(sub).toBeTruthy();
    expect([...sub.querySelectorAll('button')].map((b) => b.dataset.chartMenu)).toEqual(
      expect.arrayContaining(['mind', 'line', 'bar', 'pie']),
    );
    (sub.querySelector('[data-chart-menu="mind"]') as HTMLElement).click();
    await nextTick();
    await nextTick();
    expect(host.querySelector('[data-block-type="mind"]')).toBeTruthy();
    const blocks = [...host.querySelectorAll('[data-block-type]')];
    expect(blocks[blocks.length - 1].getAttribute('data-block-type')).toBe('text');
    expect(host.querySelector('.bne-text-edit')).toBeTruthy();
    expect(state.focusLog.length).toBeGreaterThan(0);

    (bar.querySelector('.bne-menu-wrap') as HTMLElement).dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    (bar.querySelector('[data-chart-submenu] [data-chart-menu="pie"]') as HTMLElement).click();
    await nextTick();
    const chart = host.querySelector('[data-block-type="chart"] .stub-note-chart');
    expect(JSON.parse(chart!.getAttribute('data-chart-json') || '{}').chart).toBe('pie');
  });

  it('手写画图上传后作为图片插入笔记', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]')!;
    ([...bar.querySelectorAll('button')].find((b) => b.textContent?.trim() === '手写') as HTMLElement).click();
    await nextTick();
    (host.querySelector('.stub-draw-insert') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(state.apiPost).toHaveBeenCalledWith('/notes/media', expect.objectContaining({ name: 'hand-draw.png' }));
      expect(host.innerHTML).toContain('![手写画图](/api/generated/images/hand.png)');
    });
  });
});
