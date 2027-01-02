// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { LearningV2VideoRef } from '@yan-zhi/shared/learning/v2-types';

const childWindowState = vi.hoisted(() => ({
  putPayload: vi.fn(),
  openChildWindow: vi.fn(async () => true),
  setFullScreen: vi.fn(),
}));
vi.mock('../../../utils/childWindow', () => ({
  putChildWindowPayload: childWindowState.putPayload,
  openChildWindow: childWindowState.openChildWindow,
  setSelfFullScreen: childWindowState.setFullScreen,
  isChildWindowContext: () => false,
}));

// #29 编辑态换成块编辑器（BlockNoteEditor：文本段所见即所得 + 导图段常驻画布）。
// jsdom 里 Vditor / simple-mind-map 不渲染 → 桩成保留同样契约的 textarea + 导图块占位，
// v-model + 智能续行（共享 smartEnter）+ 暴露 insert，使既有断言继续有效。
vi.mock('../../notes/BlockNoteEditor.vue', async () => {
  const { h: hh, ref: rref, watch } = await import('vue');
  const { smartEnter } = await import('../../../utils/editor-behavior');
  const { joinNoteBlocks, splitNoteBlocks, updateNoteBlock } = await import('../../../utils/mind-blocks');
  return {
    default: {
      name: 'BlockNoteEditor',
      props: { modelValue: { type: String, default: '' }, placeholder: String, compact: Boolean },
      emits: ['update:modelValue', 'jump'],
      setup(props: any, { emit, expose }: any) {
        const blocks = rref(splitNoteBlocks(props.modelValue));
        const editingId = rref(blocks.value.find((x: any) => x.type === 'text' && !x.md.trim())?.id || '');
        const areas: Record<string, HTMLTextAreaElement> = {};
        watch(() => props.modelValue, (md: string) => {
          if (md !== joinNoteBlocks(blocks.value)) blocks.value = splitNoteBlocks(md);
        });
        const commit = (next: any[]) => { blocks.value = next; emit('update:modelValue', joinNoteBlocks(next)); };
        const renderPill = (md: string) => md.replace(/⏱(\d{1,2}(?::\d{1,2}){1,2})/g, (_m, t) => {
          const p = t.split(':').map(Number);
          const sec = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
          return `<a class="yz-ts-pill" href="#t=${sec}">⏱${t}</a>`;
        });
        expose({
          focus: () => Object.values(areas)[0]?.focus(),
          insert: (text: string) => {
            const b = blocks.value.find((x: any) => x.type === 'text');
            if (!b) return false;
            editingId.value = b.id;
            const area = areas[b.id];
            const cur = b.md || '';
            if (!area) { commit(updateNoteBlock(blocks.value, b.id, cur + text)); return true; }
            const s = area.selectionStart ?? cur.length;
            const e = area.selectionEnd ?? s;
            commit(updateNoteBlock(blocks.value, b.id, cur.slice(0, s) + text + cur.slice(e)));
            return true;
          },
        });
        return () => hh('div', { class: 'bne' }, blocks.value.map((b: any) => b.type === 'text'
          ? (editingId.value === b.id
            ? hh('textarea', {
                ref: (el: any) => { if (el) areas[b.id] = el; },
                class: 'lvp-editor',
                value: b.md,
                placeholder: props.placeholder,
                onFocusout: () => { editingId.value = ''; },
                onInput: (ev: Event) => commit(updateNoteBlock(blocks.value, b.id, (ev.target as HTMLTextAreaElement).value)),
                onKeydown: (ev: KeyboardEvent) => {
                  smartEnter(ev, (v: string) => commit(updateNoteBlock(blocks.value, b.id, v)));
                },
              })
            : hh('div', {
                class: 'bne-text-render',
                'data-block-type': 'text',
                innerHTML: renderPill(b.md),
                onClick: (ev: MouseEvent) => {
                  const pill = (ev.target as HTMLElement)?.closest?.('a.yz-ts-pill');
                  if (pill) { ev.preventDefault(); emit('jump', Number(pill.getAttribute('href')?.slice(3) || 0)); return; }
                  editingId.value = b.id;
                },
              }))
          : hh('div', { class: 'bne-mind-stub', 'data-block-type': 'mind', 'data-md': b.md })));
      },
    },
  };
});

import VideoLessonPane from './VideoLessonPane.vue';

const apps: { unmount: () => void; container: HTMLElement }[] = [];

function setNativeValue(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el.constructor.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function mountPane(
  video: LearningV2VideoRef,
  storageKey = 'test:course',
  defaultTitle = '第 1 课',
  standalone = false,
  notesOnly = false,
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const exported = ref<{ md: string; title: string } | null>(null);
  const closed = ref(0);
  const app = createApp({
    render: () => h(VideoLessonPane, {
      video,
      storageKey,
      defaultTitle,
      standalone,
      notesOnly,
      onExportNotes: (md: string, title: string) => { exported.value = { md, title }; },
      onClose: () => { closed.value += 1; },
    }),
  });
  app.mount(container);
  apps.push({ unmount: () => app.unmount(), container });
  return { container, exported, closed };
}

beforeEach(() => {
  childWindowState.putPayload.mockClear();
  childWindowState.openChildWindow.mockClear();
  childWindowState.setFullScreen.mockClear();
});

afterEach(() => {
  while (apps.length) {
    const { unmount, container } = apps.pop()!;
    unmount();
    container.remove();
  }
  localStorage.clear();
});

describe('VideoLessonPane', () => {
  it('web 环境的 browser 通道降级为外链卡片，不渲染 webview', () => {
    const { container } = mountPane({ channel: 'browser', platform: 'bilibili', url: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD', title: '测试视频课' });
    expect(container.querySelector('.lvp-fallback')).toBeTruthy();
    expect(container.querySelector('webview')).toBeNull();
    expect(container.querySelector('.lvp-head')?.textContent).toContain('测试视频课');
  });

  it('local 通道渲染原生 <video>', () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/lesson.mp4' });
    const videoEl = container.querySelector('video.lvp-native');
    expect(videoEl).toBeTruthy();
    expect(videoEl?.getAttribute('src')).toBe('https://cdn.example.com/lesson.mp4');
  });

  it('单一状态：无「编辑/预览」切换按钮，编辑画布常驻且直接可写', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/a.mp4' });
    await nextTick();
    expect(container.querySelectorAll('.lvp-doc-tab').length).toBe(1);
    expect(container.querySelector('.lvp-modes')).toBeNull();
    expect(container.querySelector('.lvp-preview')).toBeNull();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    expect(editor).toBeTruthy();
    expect(editor.tagName).toBe('TEXTAREA');
    setNativeValue(editor, '# 标题\n- 要点');
    await nextTick();
    // 写完后仍是同一画布，没有第二态
    expect(container.querySelector('.lvp-modes')).toBeNull();
    expect(container.querySelector('.lvp-preview')).toBeNull();
  });

  it('时间点按钮插入纯文本 ⏱ 并持久化；存入产出整篇 markdown', async () => {
    const { container, exported } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/a.mp4' }, 'subj:courseX', '配方法');
    await nextTick();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    setNativeValue(editor, '今天讲配方法');
    await nextTick();
    editor.setSelectionRange(0, 0);
    const tsBtn = [...container.querySelectorAll('.lvp-note-toolbar button')].find((b) => b.textContent?.includes('时间点')) as HTMLButtonElement;
    tsBtn.click();
    await nextTick();
    const stored = JSON.parse(localStorage.getItem('yz.learning.v2.video-docs.v1') || '{}');
    expect(stored['subj:courseX'][0].content).toContain('⏱0:00');
    expect(stored['subj:courseX'][0].content).not.toContain('](#t=');

    const exportBtn = container.querySelector('.lvp-export') as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(false);
    exportBtn.click();
    await nextTick();
    expect(exported.value?.md).toContain('今天讲配方法');
    expect(exported.value?.md).toContain('# ');
    expect(exported.value?.title).toContain('配方法');
  });

  it('智能回车：有序列表自动续编号，空项回车退出列表', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/ol.mp4' }, 'subj:ol');
    await nextTick();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    setNativeValue(editor, '1. 第一项');
    await nextTick();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
    let stored = JSON.parse(localStorage.getItem('yz.learning.v2.video-docs.v1') || '{}');
    expect(stored['subj:ol'][0].content).toBe('1. 第一项\n2. ');
    // 在空的 "2. " 上再按回车 → 清掉标记
    editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
    stored = JSON.parse(localStorage.getItem('yz.learning.v2.video-docs.v1') || '{}');
    expect(stored['subj:ol'][0].content).toBe('1. 第一项\n');
  });

  it('编辑内容实时写回文档', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/e.mp4' }, 'subj:edit');
    await nextTick();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    setNativeValue(editor, '# 我的标题\n- 要点一');
    await nextTick();
    const stored = JSON.parse(localStorage.getItem('yz.learning.v2.video-docs.v1') || '{}');
    expect(stored['subj:edit'][0].content).toContain('要点一');
  });

  it('新建文档增加 tab，多于一个时可关闭', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/f.mp4' });
    (container.querySelector('.lvp-doc-new') as HTMLButtonElement).click();
    await nextTick();
    expect(container.querySelectorAll('.lvp-doc-tab').length).toBe(2);
    expect(container.querySelectorAll('.lvp-doc-x').length).toBe(2);
    (container.querySelectorAll('.lvp-doc-x')[1] as HTMLElement).click();
    await nextTick();
    expect(container.querySelectorAll('.lvp-doc-tab').length).toBe(1);
  });

  it('思维导图按钮：#29 渲染即编辑——存储仍是 ```mind 围栏，编辑态只见导图块不见围栏源码', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/g.mp4' }, 'subj:mm');
    await nextTick();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    setNativeValue(editor, '- ⏱5:01 第一条要点');
    await nextTick();
    const mindBtn = [...container.querySelectorAll('.lvp-note-toolbar button')].find((b) => b.textContent?.includes('思维导图')) as HTMLButtonElement;
    expect(mindBtn).toBeTruthy();
    mindBtn.click();
    await nextTick();
    // 笔记文档正文里出现 ```mind 围栏（导图是笔记的一部分，存储格式不变）
    const stored = JSON.parse(localStorage.getItem('yz.learning.v2.video-docs.v1') || '{}');
    expect(stored['subj:mm'][0].content).toContain('```mind');
    expect(stored['subj:mm'][0].content).toContain('第一条要点');
    expect(stored['subj:mm'][0].content).not.toContain('```markmap');
    // 编辑态直接渲染导图块，围栏源码不露出，也不强制切预览
    expect(container.querySelector('[data-block-type="mind"]')).toBeTruthy();
    expect(container.querySelector('.lvp-preview')).toBeNull();
    expect([...container.querySelectorAll('.lvp-editor')].map((e) => (e as HTMLTextAreaElement).value).join('')).not.toContain('```mind');
    expect([...container.querySelectorAll('.lvp-rail-tabs button')].some((b) => b.textContent?.includes('导图'))).toBe(false);
  });

  it('独立窗口入口：主窗显示「独立窗口」按钮；standalone 形态隐藏独立窗按钮与内置关闭×', async () => {
    const main = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/d.mp4' });
    await nextTick();
    expect(main.container.querySelector('.lvp-detach')?.textContent).toContain('独立窗口');
    expect(main.container.querySelector('.lvp-close')).toBeTruthy();
    const solo = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/d.mp4' }, 'test:solo', '第 1 课', true);
    await nextTick();
    expect(solo.container.querySelector('.lvp-detach')).toBeNull();
    expect(solo.container.querySelector('.lvp-close')).toBeNull();
  });

  it('★ 独立窗挂载即写关窗合并载荷：webview 未 dom-ready 时不得抛异常打断同步', async () => {
    const video: LearningV2VideoRef = { channel: 'browser', platform: 'bilibili', url: 'https://www.bilibili.com/', title: '测试视频课' };
    // 模拟 Electron webview 尚未 dom-ready 时 getURL() 抛错（真机根因）
    const original = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, ...rest: any[]) => {
      const el = original(tag, ...rest);
      if (tag === 'webview') (el as any).getURL = () => { throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.'); };
      return el;
    }) as typeof document.createElement);
    try {
      mountPane(video, 'test:merge', '第 1 课', true);
      await nextTick();
    } finally {
      spy.mockRestore();
    }
    expect(childWindowState.putPayload).toHaveBeenCalledWith('learning-video-state', expect.objectContaining({
      video: expect.objectContaining({ url: video.url }),
      storageKey: 'test:merge',
    }));
  });

  it('拖拽分栏：分隔条存在且拖动改变笔记栏宽度', async () => {
    localStorage.removeItem('yz.learning.v2.video-notes-w.v1');
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/sp.mp4' });
    await nextTick();
    const split = container.querySelector('.lvp-split') as HTMLElement;
    expect(split).toBeTruthy();
    const aside = container.querySelector('.lvp-notes') as HTMLElement;
    expect(aside.style.width).toBe('480px'); // 初始默认宽
    // 模拟拖动（jsdom 无 PointerEvent，用 MouseEvent 派发同名类型；无布局 rect 全 0 → clamp 到下限 320px）
    split.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 800 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700 }));
    window.dispatchEvent(new MouseEvent('pointerup', {}));
    await nextTick();
    expect(aside.style.width).toBe('320px');
  });
  it('单一渲染态：纯文本 ⏱ 时间戳升级为可点回跳 pill，不污染源码', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/ts.mp4' }, 'subj:ts');
    await nextTick();
    const editor = container.querySelector('.lvp-editor') as HTMLTextAreaElement;
    setNativeValue(editor, '- ⏱0:00 带时间点的笔记');
    editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await nextTick();
    const pill = container.querySelector('.bne-text-render a.yz-ts-pill, .bne-text-render a[href^="#t="]');
    expect(pill).toBeTruthy();
    expect(pill?.textContent).toContain('⏱0:00');
    expect(pill?.getAttribute('href')).toBe('#t=0');
    // 点渲染结果就地编辑，源码里没有 [..](#t=..) 链接语法噪音
    (container.querySelector('.bne-text-render') as HTMLElement).click();
    await nextTick();
    expect((container.querySelector('.lvp-editor') as HTMLTextAreaElement).value).not.toContain('](#t=');
  });

  it('无内容时存入按钮禁用', () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/b.mp4' });
    expect((container.querySelector('.lvp-export') as HTMLButtonElement).disabled).toBe(true);
  });

  it('关闭按钮触发 close 事件', async () => {
    const { container, closed } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/c.mp4' });
    (container.querySelector('.lvp-close') as HTMLButtonElement).click();
    await nextTick();
    expect(closed.value).toBe(1);
  });

  it('P1：右栏三页签 + 看懂这一帧按钮 + 字幕/账号面板切换', async () => {
    const { container } = mountPane({ channel: 'local', platform: 'local', url: 'https://cdn.example.com/p1.mp4' });
    await nextTick();
    const tabs = [...container.querySelectorAll('.lvp-rail-tabs button')].map((b) => b.textContent?.trim());
    expect(tabs.some((t) => t?.includes('笔记'))).toBe(true);
    expect(tabs.some((t) => t?.includes('字幕'))).toBe(true);
    expect(tabs.some((t) => t?.includes('账号'))).toBe(true);
    // 工具栏有「看懂这一帧」
    expect([...container.querySelectorAll('.lvp-toolbar button')].some((b) => b.textContent?.includes('看懂这一帧'))).toBe(true);
    // 切字幕页签 → 字幕面板与操作条渲染（按钮态随服务端进度变化，只断言结构）
    const subsTab = [...container.querySelectorAll('.lvp-rail-tabs button')].find((b) => b.textContent?.includes('字幕')) as HTMLButtonElement;
    subsTab.click();
    await nextTick();
    expect(container.querySelector('.lvp-subs')).toBeTruthy();
    expect(container.querySelector('.lvp-sub-bar')).toBeTruthy();
    // 切账号页签 → 有保存/一键登录（未存时登录禁用）
    const acctTab = [...container.querySelectorAll('.lvp-rail-tabs button')].find((b) => b.textContent?.includes('账号')) as HTMLButtonElement;
    acctTab.click();
    await nextTick();
    expect(container.querySelector('[data-acct-save]')).toBeTruthy();
    expect((container.querySelector('[data-acct-fill]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelectorAll('.lvp-acct input').length).toBe(2);
  });

  it('★「独立窗口」= 笔记本独立，视频仍留在主窗继续播', async () => {
    const video: LearningV2VideoRef = { channel: 'local', platform: 'local', url: 'https://cdn.example.com/n.mp4' };
    const { container, closed } = mountPane(video, 'test:notes-detach', '第 1 课');
    await nextTick();
    (container.querySelector('[data-notes-detach]') as HTMLElement).click();
    await vi.waitFor(() => expect(childWindowState.openChildWindow).toHaveBeenCalled());
    expect(childWindowState.openChildWindow).toHaveBeenCalledWith(expect.objectContaining({
      key: 'learning-video-notes',
      route: '/standalone/video-notes',
      width: 560,
      height: 820,
      payload: expect.objectContaining({ storageKey: 'test:notes-detach' }),
    }));
    expect(closed.value).toBe(0);
    expect(container.querySelector('.lvp-stage')).toBeTruthy();
  });

  it('★ 视频全屏 / 笔记全屏：切换单区占满并同步 OS 全屏，Esc 先退全屏不关窗', async () => {
    const video: LearningV2VideoRef = { channel: 'local', platform: 'local', url: 'https://cdn.example.com/f.mp4' };
    const { container, closed } = mountPane(video, 'test:focus');
    await nextTick();
    (container.querySelector('[data-video-fullscreen]') as HTMLElement).click();
    await nextTick();
    expect(container.querySelector('.is-focus-video')).toBeTruthy();
    expect(childWindowState.setFullScreen).toHaveBeenCalledWith(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(container.querySelector('.is-focus-video')).toBeNull();
    expect(childWindowState.setFullScreen).toHaveBeenLastCalledWith(false);
    expect(closed.value).toBe(0);

    (container.querySelector('[data-notes-fullscreen]') as HTMLElement).click();
    await nextTick();
    expect(container.querySelector('.is-focus-notes')).toBeTruthy();
    expect(childWindowState.setFullScreen).toHaveBeenCalledWith(true);
    (container.querySelector('[data-notes-fullscreen]') as HTMLElement).click();
    await nextTick();
    expect(container.querySelector('.is-focus-notes')).toBeNull();
  });

  it('★ 笔记独立窗：只渲染笔记区，同步主窗播放进度并可回跳主窗视频', async () => {
    const video: LearningV2VideoRef = { channel: 'local', platform: 'local', url: 'https://cdn.example.com/s.mp4' };
    const { container } = mountPane(video, 'test:sync', '第 1 课', false, true);
    await nextTick();
    expect(container.querySelector('.is-notes-only')).toBeTruthy();
    expect(container.querySelector('.lvp-stage')).toBeNull();
    expect(container.querySelector('.lvp-split')).toBeNull();
    expect(container.querySelector('[data-notes-detach]')).toBeNull();
    expect(container.querySelector('.lvp-notes')).toBeTruthy();

    // 主窗播放进度写入 → 独立笔记窗读到真实时间点
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'yz.learning.v2.video-progress.v1',
      newValue: JSON.stringify({ 'test:sync': { lastSec: 125, watchedSec: 10 } }),
    }));
    await nextTick();
    expect(container.querySelector('.lvp-clock')?.textContent).toContain('2:05');

    // 独立笔记窗插时间点并点 pill → 通过 storage 请求主窗回跳
    (container.querySelector('.lvp-note-toolbar button') as HTMLElement).click();
    await nextTick();
    expect((container.querySelector('.lvp-editor') as HTMLTextAreaElement)?.value).toContain('⏱2:05');
    (container.querySelector('.lvp-editor') as HTMLElement).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await nextTick();
    const pill = container.querySelector('.yz-ts-pill') as HTMLElement;
    expect(pill).toBeTruthy();
    pill.click();
    await nextTick();
    const seek = JSON.parse(localStorage.getItem('yz.learning.v2.video-seek.v1') || '{}');
    expect(seek).toMatchObject({ storageKey: 'test:sync', sec: 125 });
  });
});
