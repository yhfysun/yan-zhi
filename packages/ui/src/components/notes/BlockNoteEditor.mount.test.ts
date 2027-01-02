// @vitest-environment jsdom
/**
 * 块编辑器 Word 式能力守门测试（2027-01-01 重做）：
 * - 分组格式栏（图标 + 快捷键 tooltip + 激活/置灰态）、Word 快捷键；
 * - 选中文字浮动工具条 + Word 式按元素分支右键菜单；
 * - 块句柄重排、行首 `/` 斜杠菜单、导图/表格图表之后可继续输入。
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
  // 等 onMounted 里异步加载 MindEditor 的 chunk 落地，避免测试中途被额外重渲染打断
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
  await nextTick();
  return host;
}

function selectRenderedText(host: HTMLElement, text: string) {
  const p = host.querySelector('.bne-text-render p') || host.querySelector('.bne-text-render')!;
  const range = document.createRange();
  range.selectNodeContents(p);
  (range as any).getBoundingClientRect = () => ({
    top: 120, bottom: 140, left: 40, right: 200, width: 160, height: 20,
    x: 40, y: 120, toJSON: () => ({}),
  });
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  expect(range.toString()).toBe(text);
}

beforeEach(() => {
  state.focusLog.length = 0;
  state.execLog.length = 0;
  state.apiPost.mockClear();
  localStorage.clear();
});
afterEach(() => {
  window.getSelection()?.removeAllRanges();
  for (const m of mounted) m.unmount();
  mounted.length = 0;
  document.body.innerHTML = '';
});

describe('BlockNoteEditor · Word 式文档编辑', () => {
  it('单行分组格式栏：样式/字体/段落/插入/历史工具齐全且带快捷键提示', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]') as HTMLElement;
    expect(bar).toBeTruthy();
    for (const key of ['style', 'bold', 'italic', 'underline', 'strike', 'align-left', 'align-center', 'list', 'para', 'table', 'image', 'chart', 'draw', 'undo', 'redo', 'more']) {
      expect(bar.querySelector(`[data-fmt="${key}"]`), `缺少格式按钮 ${key}`).toBeTruthy();
    }
    expect(bar.querySelector('[data-fmt="bold"]')?.getAttribute('title')).toContain('Ctrl+B');
    expect(bar.querySelector('select[aria-label="字号"]')).toBeTruthy();
    expect(bar.querySelector('select[aria-label="字体"]')).toBeTruthy();
  });

  it('样式与加粗按钮驱动 Vditor 命令，Word 快捷键同样生效', async () => {
    const host = await mountEditor();
    const bar = host.querySelector('[data-format-bar]')!;
    (bar.querySelector('[data-fmt="style"]') as HTMLElement).click();
    await nextTick();
    (bar.querySelector('[data-fmt-pop="style"] [data-fmt="heading-h2"]') as HTMLElement).click();
    (bar.querySelector('[data-fmt="bold"]') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(state.execLog).toEqual(expect.arrayContaining([
        { cmd: 'heading', arg: 'h2' },
        { cmd: 'bold', arg: undefined },
      ]));
    });
    state.execLog.length = 0;
    const bne = host.querySelector('.bne') as HTMLElement;
    bne.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', ctrlKey: true, bubbles: true }));
    bne.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true }));
    bne.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true, altKey: true, bubbles: true }));
    await vi.waitFor(() => {
      expect(state.execLog).toEqual(expect.arrayContaining([
        { cmd: 'underline', arg: undefined },
        { cmd: 'heading', arg: 'h1' },
      ]));
    });
    expect(JSON.parse(localStorage.getItem('yz.note.paragraph-layout.v1') || '{}')).toBeTruthy();
  });

  it('居中对齐与高亮持久化到 localStorage，不污染 markdown', async () => {
    const host = await mountEditor('居中段落内容');
    (host.querySelector('.bne-text-render') as HTMLElement).click();
    await nextTick();
    const bar = host.querySelector('[data-format-bar]')!;
    (bar.querySelector('[data-fmt="align-center"]') as HTMLElement).click();
    await nextTick();
    const para = host.querySelector('.bne-text-edit p') as HTMLElement;
    expect(para.style.textAlign).toBe('center');
    const saved = JSON.parse(localStorage.getItem('yz.note.paragraph-layout.v1') || '{}');
    expect(saved['居中段落内容']?.a).toBe('center');
    (bar.querySelector('[data-fmt="highlight"]') as HTMLElement).click();
    expect(JSON.parse(localStorage.getItem('yz.note.paragraph-layout.v1') || '{}')['居中段落内容']?.bg).toBe('#fff2a8');
  });

  it('选中文字：Word 式浮动工具条 + 选中文字右键菜单（复制/字体/段落/样式）', async () => {
    const host = await mountEditor('选中这句话');
    selectRenderedText(host, '选中这句话');
    (host.querySelector('.bne') as HTMLElement).dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    await vi.waitFor(() => expect(document.querySelector('[data-selection-toolbar]')).toBeTruthy());
    const bar = document.querySelector('[data-selection-toolbar]')!;
    expect(bar.querySelector('[data-sel="bold"]')).toBeTruthy();

    (host.querySelector('.bne') as HTMLElement).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    await nextTick();
    const menu = document.querySelector('[data-note-ctx-menu]') as HTMLElement;
    expect(menu).toBeTruthy();
    expect([...menu.querySelectorAll('button')].map((b) => b.dataset.ctxAction)).toEqual(
      expect.arrayContaining(['copy', 'cut', 'clear', 'link', 'timestamp']),
    );
    expect(menu.querySelector('[data-ctx-menu="font"]')).toBeTruthy();
    expect(menu.querySelector('[data-ctx-menu="para"]')).toBeTruthy();
    expect(menu.querySelector('[data-ctx-menu="style"]')).toBeTruthy();
    (menu.querySelector('[data-ctx-action="copy"]') as HTMLElement).click();
    (bar.querySelector('[data-sel="bold"]') as HTMLElement).click();
    await vi.waitFor(() => expect(state.execLog).toEqual(expect.arrayContaining([{ cmd: 'bold', arg: undefined }])));

    // 选区浮动条可关（尊重键盘型用户）
    const fmt = host.querySelector('[data-format-bar]')!;
    (fmt.querySelector('[data-fmt="more"]') as HTMLElement).click();
    await nextTick();
    (fmt.querySelector('[data-fmt-toggle="selection-toolbar"]') as HTMLElement).click();
    expect(localStorage.getItem('yz.note.selection-toolbar.v1')).toBe('0');
  });

  it('空白右键插入表格；格式栏图表 hover 子菜单可插思维导图与折线/柱状/饼图', async () => {
    const host = await mountEditor();
    const bne = host.querySelector('.bne') as HTMLElement;
    bne.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    await nextTick();
    const menu = document.querySelector('[data-note-ctx-menu]') as HTMLElement;
    (menu.querySelector('[data-ctx-menu="chart"]') as HTMLElement).click();
    await nextTick();
    expect([...menu.querySelectorAll('button')].map((b) => b.dataset.ctxAction)).toEqual(
      expect.arrayContaining(['timestamp', 'table', 'mind', 'line', 'bar', 'pie', 'donut', 'image', 'draw']),
    );
    (menu.querySelector('[data-ctx-action="table"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-block-type="chart"]')).toBeTruthy();
    expect(JSON.parse(host.querySelector('.stub-note-chart')!.getAttribute('data-chart-json') || '{}').chart).toBe('table');

    const bar = host.querySelector('[data-format-bar]')!;
    (bar.querySelector('[data-fmt="chart"]') as HTMLElement).click();
    await vi.waitFor(() => expect(bar.querySelector('[data-fmt-pop="chart"]')).toBeTruthy());
    const sub = bar.querySelector('[data-fmt-pop="chart"]') as HTMLElement;
    expect([...sub.querySelectorAll('button')].map((b) => b.dataset.chartMenu)).toEqual(
      expect.arrayContaining(['mind', 'line', 'bar', 'pie', 'donut']),
    );
    (sub.querySelector('[data-chart-menu="mind"]') as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-block-type="mind"]')).toBeTruthy());
    expect(state.focusLog.length).toBeGreaterThan(0);

    (bar.querySelector('[data-fmt="chart"]') as HTMLElement).click();
    await vi.waitFor(() => expect(bar.querySelector('[data-fmt-pop="chart"]')).toBeTruthy());
    (bar.querySelector('[data-fmt-pop="chart"] [data-chart-menu="pie"]') as HTMLElement).click();
    await vi.waitFor(() => {
      const charts = [...host.querySelectorAll('[data-block-type="chart"] .stub-note-chart')];
      expect(JSON.parse(charts[charts.length - 1]?.getAttribute('data-chart-json') || '{}').chart).toBe('pie');
    });
  });

  it('表格图表块右键「切换图表」改当前块类型，不新增块', async () => {
    const host = await mountEditor('```chart\n{"chart":"table","columns":["列 1"],"rows":[["1"]]}\n```');
    const chartBlock = host.querySelector('[data-block-type="chart"]') as HTMLElement;
    chartBlock.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
    await nextTick();
    const menu = document.querySelector('[data-note-ctx-menu]') as HTMLElement;
    (menu.querySelector('[data-ctx-menu="chart"]') as HTMLElement).click();
    await nextTick();
    const pop = menu.querySelector('[data-ctx-pop="chart"]') as HTMLElement;
    await vi.waitFor(() => expect([...pop.querySelectorAll('button')].map((b) => b.textContent?.trim())).toContain('环形图'));
    [...pop.querySelectorAll('button')].find((b) => b.textContent?.trim() === '环形图')!.click();
    await nextTick();
    const charts = host.querySelectorAll('[data-block-type="chart"]');
    expect(charts).toHaveLength(1);
    expect(JSON.parse(charts[0].querySelector('.stub-note-chart')!.getAttribute('data-chart-json') || '{}').chart).toBe('donut');
  });

  it('块句柄可重排；手写画图上传后作为图片插入笔记', async () => {
    const host = await mountEditor('第一段\n\n```mind\n# 根\n```\n\n第二段');
    const handles = host.querySelectorAll('[data-block-handle]');
    expect(handles.length).toBeGreaterThan(1);
    (handles[1].querySelector('.bne-grip') as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-block-menu]')).toBeTruthy());
    const menu = host.querySelector('[data-block-menu]') as HTMLElement;
    expect(menu.querySelector('[data-block-act="up"]')).toBeTruthy();
    (menu.querySelector('[data-block-act="copy"]') as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelectorAll('[data-block-id]').length).toBe(4));

    const bar = host.querySelector('[data-format-bar]')!;
    (bar.querySelector('[data-fmt="draw"]') as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelector('.stub-draw-insert')).toBeTruthy());
    (host.querySelector('.stub-draw-insert') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await vi.waitFor(() => {
      expect(state.apiPost).toHaveBeenCalledWith('/notes/media', expect.objectContaining({ name: 'hand-draw.png' }));
      expect(host.innerHTML).toContain('![手写画图](/api/generated/images/hand.png)');
    });
  });
});
