// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, type App } from 'vue';
import KbQaDialog from './KbQaDialog.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  localStorage.clear();
  delete (window as any).electronAPI;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('KbQaDialog', () => {
  it('asks with the selected base and renders a verified citation with an external source link', async () => {
    const openExternal = vi.fn();
    (window as any).electronAPI = { shell: { openExternal } };
    localStorage.setItem('yz.kb.qa.model', 'p-working::m-flash');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(_input);
      if (url.endsWith('/platforms')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'p-working', name: 'new-api', llm_enabled: 1 }] }),
        } as Response;
      }
      if (url.endsWith('/platforms/p-working/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{
              id: 'm-flash',
              model_id: 'deepseek-flash',
              type: 'llm',
              enabled: 1,
              visible: 1,
              is_default: 1,
            }],
          }),
        } as Response;
      }
      const body = JSON.parse(String(init?.body || '{}'));
      expect(body).toEqual({
        baseId: 'kb-book',
        question: 'Alice 在茶会上看到了什么？',
        platformId: 'p-working',
        modelId: 'm-flash',
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            answer: {
              answer: '她看到一只睡鼠正在讲故事（c1）。',
              facts: ['睡鼠在讲故事'],
              inferences: [],
              conflicts: [],
              gaps: [],
            },
            citations: [{
              claimId: 'c1',
              sourceDocId: 'doc-1',
              sourceVersion: 1,
              quote: 'a Dormouse was sitting between them',
              sourceUrl: 'https://www.gutenberg.org/ebooks/11',
              quoteHash: 'sha256:abc123',
            }],
            invalidCitations: [],
          },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const DialogStub = defineComponent({
      props: { modelValue: Boolean, title: String, appendTo: [String, Object] },
      setup(props, { slots }) {
        return () => props.modelValue
          ? h('div', { class: 'test-dialog' }, [slots.default?.(), slots.footer?.()])
          : null;
      },
    });
    const InputStub = defineComponent({
      props: { modelValue: String },
      emits: ['update:modelValue', 'keydown'],
      setup(props, { emit }) {
        return () => h('textarea', {
          value: props.modelValue,
          onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLTextAreaElement).value),
        });
      },
    });
    const ButtonStub = defineComponent({
      inheritAttrs: false,
      setup(_, { slots, attrs }) {
        return () => h('button', { ...attrs, type: 'button' }, slots.default?.());
      },
    });
    const AlertStub = defineComponent({
      props: { title: String },
      setup(props) {
        return () => h('div', { class: 'test-alert' }, props.title);
      },
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(KbQaDialog, {
      modelValue: true,
      baseId: 'kb-book',
      baseName: '公版书验收库',
    });
    app.component('el-dialog', DialogStub);
    app.component('el-input', InputStub);
    app.component('el-button', ButtonStub);
    app.component('el-alert', AlertStub);
    app.mount(host);

    const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'Alice 在茶会上看到了什么？';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();

    const ask = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('提问')) as HTMLButtonElement;
    await vi.waitFor(() => expect(ask.disabled).toBe(false));
    ask.click();

    await vi.waitFor(() => expect(host.textContent).toContain('她看到一只睡鼠正在讲故事'));
    expect(host.textContent).toContain('a Dormouse was sitting between them');
    const sourceLink = host.querySelector('.kb-qa-cite-link') as HTMLAnchorElement;
    expect(sourceLink).toBeTruthy();
    sourceLink.click();
    expect(openExternal).toHaveBeenCalledWith('https://www.gutenberg.org/ebooks/11');
  });
});
