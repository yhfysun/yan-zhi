// @vitest-environment jsdom
/**
 * 浮动笔记编辑器（学习页「写一条笔记」）单一渲染态守门测试（2026-12-30 全端统一）：
 * 与笔记页、视频课共用 BlockNoteEditor，不再有「编辑/预览」双态和裸 textarea。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import NoteFloatingEditor from './NoteFloatingEditor.vue';

const { apiPost, resetApi } = vi.hoisted(() => {
  const apiPost = vi.fn(async () => ({ data: { id: 'n_new' } }));
  const resetApi = () => { apiPost.mockClear(); };
  return { apiPost, resetApi };
});

vi.mock('../../api/client', () => ({
  api: { post: apiPost },
  isElectron: false,
  isCapacitor: false,
}));

vi.mock('./BlockNoteEditor.vue', () => ({
  default: {
    name: 'BlockNoteEditor',
    props: { modelValue: { type: String, default: '' }, placeholder: String, compact: Boolean },
    emits: ['update:modelValue'],
    setup(props: any, { emit }: any) {
      return () => {
        return h('div', { class: 'bne' }, [
          h('textarea', {
            class: 'nfe-block-editor',
            value: props.modelValue || '',
            placeholder: props.placeholder,
            onInput: (ev: Event) => emit('update:modelValue', (ev.target as HTMLTextAreaElement).value),
          }),
        ]);
      };
    },
  },
}));

const mounted: Array<{ host: HTMLElement; unmount: () => void }> = [];
async function mountFloating(standalone = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(NoteFloatingEditor as unknown as App, {
    visible: true,
    title: '课程心得',
    content: '',
    categoryName: '学习',
    standalone,
    onSaved: vi.fn(),
    'onUpdate:visible': vi.fn(),
  });
  app.use(createPinia());
  app.mount(host);
  mounted.push({ host, unmount: () => { try { app.unmount(); } catch { /* ignore */ } } });
  await nextTick();
  return host;
}

beforeEach(resetApi);
afterEach(() => {
  for (const m of mounted) m.unmount();
  mounted.length = 0;
  document.body.innerHTML = '';
});

describe('浮动笔记编辑器 · 单一渲染态', () => {
  it('★ 无「编辑/预览」切换按钮、无裸 textarea 与独立预览区；正文为统一块编辑器，带思维导图，无内嵌「独立窗口」按钮', async () => {
    await mountFloating();
    const buttons = [...document.querySelectorAll('.nfe-tools button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['思维导图']);
    expect(document.querySelector('.nfe-detach')).toBeNull();
    expect(document.querySelector('.nfe-preview')).toBeNull();
    expect(document.querySelector('.nfe-editor')).toBeNull();
    expect(document.querySelector('.nfe-body-block .bne .nfe-block-editor')).toBeTruthy();
  });

  it('★ 点「思维导图」：把正文大纲转成 mind 围栏块插入块编辑器（不露源码）', async () => {
    await mountFloating();
    const editor = document.querySelector('.nfe-block-editor') as HTMLTextAreaElement;
    editor.value = '- 第一条\n- 第二条';
    editor.dispatchEvent(new Event('input'));
    await nextTick();
    (document.querySelector('.nfe-mind-btn') as HTMLElement).click();
    await nextTick();
    expect((document.querySelector('.nfe-block-editor') as HTMLTextAreaElement).value).toContain('```mind');
  });

  it('★ 独立窗形态：不 Teleport、不画浮层拖拽条；仍保留思维导图与统一编辑器', async () => {
    const host = await mountFloating(true);
    expect(host.querySelector('.nfe-win.nfe-standalone')).toBeTruthy();
    expect(host.querySelector('.nfe-bar')).toBeNull();
    expect(host.querySelector('.nfe-detach')).toBeNull();
    expect(host.querySelector('.nfe-mind-btn')).toBeTruthy();
    expect(host.querySelector('.nfe-body-block .bne')).toBeTruthy();
    expect((host.querySelector('.nfe-title') as HTMLInputElement).value).toBe('课程心得');
  });

  it('★ 正文就地改写后保存：POST /notes/notes 带内容与学习来源', async () => {
    await mountFloating();
    const editor = document.querySelector('.nfe-block-editor') as HTMLTextAreaElement;
    editor.value = '# 课堂笔记\n- 第一条';
    editor.dispatchEvent(new Event('input'));
    await nextTick();
    (document.querySelector('.nfe-save') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(apiPost).toHaveBeenCalled();
    });
    const [url, body] = apiPost.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(url).toBe('/notes/notes');
    expect(body).toMatchObject({ title: '课程心得', content: '# 课堂笔记\n- 第一条', categoryName: '学习', source: 'learning' });
  });
});
