// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import LearningBookReader from './LearningBookReader.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('LearningBookReader', () => {
  it('loads bundled book text, renders the current chapter and keeps progress in the app', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(LearningBookReader, {
      book: {
        id: 'classics-three-kingdoms',
        title: '三国演义',
        author: '罗贯中',
        language: 'zh-Hant',
        readingMode: 'builtin',
        assetKey: 'three-kingdoms',
        sourceName: '内置公版全文',
        license: '公版',
        annotations: [{ term: '荆州', gloss: '古代九州之一，也是三国争夺要地。' }],
      },
    });
    app.mount(host);
    await vi.waitFor(() => {
      expect(host.textContent).toContain('三国演义');
      expect(host.querySelector('[data-reader-content]')).toBeTruthy();
    });

    expect(host.querySelector('[data-reader-chapters]')).toBeTruthy();
    expect(host.textContent).toContain('注释');
    expect(host.textContent).not.toContain('去来源阅读');

    (host.querySelector('[aria-label="阅读设置"]') as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelectorAll('.lbr-theme-grid button')).toHaveLength(5);
    expect(host.textContent).toContain('行距');
    expect(host.textContent).toContain('字间距');
    expect(host.textContent).toContain('护眼模式');
    expect(host.textContent).toContain('关灯模式');

    const green = [...host.querySelectorAll('.lbr-theme-grid button')]
      .find((button) => button.textContent?.includes('护眼')) as HTMLButtonElement;
    green.click();
    await nextTick();
    expect(host.querySelector('.learning-book-reader')?.classList.contains('theme-green')).toBe(true);
    expect(localStorage.getItem('yz.learning.v2.reader.preferences.v1')).toContain('"theme":"green"');
  });

  it('loads a rule-source directory and current chapter in the native reader without embedding the website', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/library/source/book')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              title: '斗破苍穹',
              author: '天蚕土豆',
              bookUrl: 'https://books.example.com/book/42',
              chapters: [
                { title: '第一章 陨落的天才', url: 'https://books.example.com/chapter/1' },
                { title: '第二章 斗气大陆', url: 'https://books.example.com/chapter/2' },
              ],
            },
          }),
        } as Response;
      }
      if (url.includes('/library/source/content')) {
        const request = JSON.parse(String(init?.body || '{}'));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: request.chapterUrl.endsWith('/1')
              ? { paragraphs: ['第一章 陨落的天才', '“斗之力，三段！”'] }
              : { paragraphs: ['第二章 斗气大陆', '这里是斗气大陆。'] },
          }),
        } as Response;
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(LearningBookReader, {
      book: {
        id: 'source-book:custom-rule-source:42',
        title: '斗破苍穹',
        author: '天蚕土豆',
        language: 'zh-Hans',
        readingMode: 'source',
        sourceId: 'custom-rule-source',
        source: {
          id: 'custom-rule-source',
          name: '规则书源',
          url: 'https://books.example.com/',
          category: 'web-novel',
          access: 'authorized-platform',
          license: '测试授权来源',
          description: '支持规则搜索',
          rule: {
            searchUrl: '/search?q={{key}}',
            ruleSearch: { bookList: '.book-item', name: '.title@text', bookUrl: 'a@href' },
            ruleToc: { chapterList: '#toc li', chapterName: 'a@text', chapterUrl: 'a@href' },
            ruleContent: { content: '#content' },
          },
        },
        bookUrl: 'https://books.example.com/book/42',
        sourceName: '规则书源',
        license: '测试授权来源',
        annotations: [],
      },
    });
    app.mount(host);

    await vi.waitFor(() => {
      expect(host.textContent).toContain('第一章 陨落的天才');
      expect(host.textContent).toContain('“斗之力，三段！”');
    });
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('[data-reader-chapters]')?.textContent).toContain('第二章 斗气大陆');

    const next = [...host.querySelectorAll('.lbr-paper footer button')]
      .find((button) => button.textContent?.includes('下一章')) as HTMLButtonElement;
    next.click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('这里是斗气大陆。');
    });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/source/content'))).toHaveLength(2);
  });

  it('reads an immutable novel-studio publication snapshot in the native reader', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes('/plugin/novel-studio/library/publications/publication-1')) {
        throw new Error(`unexpected request: ${url}`);
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          snapshot: {
            projectId: 'story-1',
            publication: {
              id: 'publication-1',
              libraryBookId: 'library-1',
              revision: 2,
              sourceRevision: 8,
              visibility: 'public',
              status: 'published',
              title: '潮汐来信',
              synopsis: '一封来自退潮线的信。',
              tags: ['悬疑'],
              author: '林砚',
              rightsDeclaration: { confirmedByUser: true, basis: 'original' },
              allowDerivativeAdaptation: false,
              updatedAt: Date.now(),
            },
            chapters: [{
              id: 'chapter-1',
              no: 1,
              title: '第一章 退潮',
              content: '雨停以后，林砚第一次看见那张船票。',
              wordCount: 18,
            }],
          },
        }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(LearningBookReader, {
      book: {
        id: 'publication:publication-1',
        title: '潮汐来信',
        author: '林砚',
        language: 'zh-Hans',
        readingMode: 'publication',
        publicationId: 'publication-1',
        sourceName: '小说工作室',
        license: '已发布图书馆修订',
        annotations: [],
      },
    });
    app.mount(host);

    await vi.waitFor(() => {
      expect(host.textContent).toContain('第一章 退潮');
      expect(host.textContent).toContain('林砚第一次看见那张船票');
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('collapses the chapter and annotation panels from their close buttons', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(LearningBookReader, {
      book: {
        id: 'collapse-check',
        title: '折叠测试',
        author: '测试',
        language: 'zh-Hans',
        readingMode: 'builtin',
        assetKey: 'three-kingdoms',
        sourceName: '内置公版全文',
        license: '公版',
        annotations: [{ term: '荆州', gloss: '古代九州之一。' }],
      },
    });
    app.mount(host);
    await vi.waitFor(() => expect(host.querySelector('[data-reader-content]')).toBeTruthy());

    const body = host.querySelector('.lbr-body') as HTMLElement;
    expect(body.classList.contains('chapters-closed')).toBe(false);
    expect(body.classList.contains('notes-closed')).toBe(false);

    (host.querySelector('.lbr-chapters header [aria-label="关闭目录"]') as HTMLButtonElement).click();
    await nextTick();
    expect(body.classList.contains('chapters-closed')).toBe(true);

    (host.querySelector('.lbr-notes header [aria-label="关闭注释"]') as HTMLButtonElement).click();
    await nextTick();
    expect(body.classList.contains('notes-closed')).toBe(true);
    expect(document.documentElement).toBeTruthy();
  });

  it('collapses side panels by zeroing grid columns instead of display:none so the body text stays in the 1fr column', () => {
    // 2026-11-23 实报：关目录用 display:none 会让面板退出 grid 流，正文 main 补进被压成 0 宽的第 1 列 → 正文消失。
    // 契约：关闭态列宽归零，但面板保留在流内（visibility/overflow 隐藏），正文始终占 minmax(0,1fr) 中间列。
    const css = readFileSync(resolve(__dirname, 'learning-book-reader.css'), 'utf8');
    expect(css).toMatch(/\.lbr-body\.chapters-closed \{ grid-template-columns: 0 minmax\(0, 1fr\) 286px; \}/);
    expect(css).toMatch(/\.lbr-body\.notes-closed \{ grid-template-columns: 238px minmax\(0, 1fr\) 0; \}/);
    const collapseRule = css.match(/\.lbr-body\.chapters-closed \.lbr-chapters,[\s\S]*?\n\}/)?.[0] || '';
    expect(collapseRule).toContain('visibility: hidden');
    expect(collapseRule).toContain('overflow: hidden');
    expect(collapseRule).not.toMatch(/display:\s*none/);
    // 2fr 中间列在两种关闭组合下都保留
    expect(css).toMatch(/\.lbr-body\.chapters-closed\.notes-closed \{ grid-template-columns: 0 minmax\(0, 1fr\) 0; \}/);
  });

  it('mounts the knowledge-base picker dialog to a non-empty teleport target', () => {
    // 裸 append-to 会被 Vue 编译成空字符串，ElDialog 的 Teleport 随后执行
    // document.querySelector('')，导致打开任何源书阅读器时整棵 LearningV2 更新中断。
    const source = readFileSync(resolve(__dirname, 'LearningBookReader.vue'), 'utf8');
    expect(source).toContain('append-to="body"');
    expect(source).not.toMatch(/\bappend-to(?:\s|\/?>)/);
  });

  it('keeps the book source URL when importing a bundled public-domain book into a knowledge base', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/kb/kb-test/book-import')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        expect(payload.bookName).toBe("Alice's Adventures in Wonderland");
        expect(payload.chapters[0].url).toBe('https://www.gutenberg.org/ebooks/11');
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { docCount: 1 } }),
        } as Response;
      }
      if (url.endsWith('/kb')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'kb-test', name: '公版书验收库' }] }),
        } as Response;
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const DialogStub = defineComponent({
      props: { modelValue: Boolean, title: String, appendTo: [String, Object] },
      setup(props, { slots }) {
        return () => props.modelValue
          ? h('div', { class: 'test-kb-dialog' }, [slots.default?.(), slots.footer?.()])
          : null;
      },
    });
    const SelectStub = defineComponent({
      props: { modelValue: String },
      emits: ['update:modelValue'],
      setup(props, { slots, emit }) {
        return () => h('select', {
          value: props.modelValue,
          onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLSelectElement).value),
        }, slots.default?.());
      },
    });
    const OptionStub = defineComponent({
      props: { label: String, value: String },
      setup(props) {
        return () => h('option', { value: props.value }, props.label);
      },
    });
    const ButtonStub = defineComponent({
      inheritAttrs: false,
      setup(_, { slots, attrs }) {
        return () => h('button', { ...attrs, type: attrs.type || 'button' }, slots.default?.());
      },
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(LearningBookReader, {
      book: {
        id: 'classics-alice',
        title: "Alice's Adventures in Wonderland",
        author: 'Lewis Carroll',
        language: 'en',
        readingMode: 'builtin',
        assetKey: 'alice-wonderland',
        url: 'https://www.gutenberg.org/ebooks/11',
        sourceName: '内置 Project Gutenberg 公版全文',
        license: '公版',
        annotations: [],
      },
    });
    app.component('el-dialog', DialogStub);
    app.component('el-select', SelectStub);
    app.component('el-option', OptionStub);
    app.component('el-button', ButtonStub);
    app.mount(host);

    await vi.waitFor(() => expect(host.querySelector('[data-reader-content]')).toBeTruthy());
    (host.querySelector('[aria-label="加入知识库"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('.test-kb-dialog select')).toBeTruthy());

    const importButton = [...host.querySelectorAll('.test-kb-dialog button')]
      .find((button) => button.textContent?.includes('开始导入')) as HTMLButtonElement;
    await vi.waitFor(() => expect(importButton.disabled).toBe(false));
    importButton.click();
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/kb/kb-test/book-import'))).toBe(true);
    });
  });
});
