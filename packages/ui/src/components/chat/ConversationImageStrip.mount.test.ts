// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// 灯箱入口用 spy 替掉（state 是模块私有的，断言函数被正确调用更直接）
const { openMediaViewerSpy } = vi.hoisted(() => ({ openMediaViewerSpy: vi.fn() }));
vi.mock('../../composables/useMediaPreview', async (orig) => {
  const m = await (orig as () => Promise<Record<string, unknown>>)();
  return { ...m, openMediaViewer: openMediaViewerSpy };
});
vi.mock('../../api/client', () => ({
  API_BASE: '',
  api: { get: vi.fn(async () => ({ data: [] })), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import { createApp, h, nextTick } from 'vue';
import ConversationImageStrip from './ConversationImageStrip.vue';

const FILES = [
  { id: 'f1', conversationId: 'c1', name: 'a.png', path: '/x/a.png', category: 'deliverable', mimeType: 'image/png', generatorModel: 'z-image-turbo', createdAt: 1 },
  { id: 'f2', conversationId: 'c1', name: 'b.jpg', path: '/x/b.jpg', category: 'deliverable', mimeType: 'image/jpeg', generatorModel: 'sdxl', createdAt: 2 },
  { id: 'f3', conversationId: 'c1', name: 'clip.mp4', path: '/x/clip.mp4', category: 'deliverable', mimeType: 'video/mp4', createdAt: 3 },
  { id: 'f4', conversationId: 'c1', name: 'doc.docx', path: '/x/doc.docx', category: 'deliverable', mimeType: '', createdAt: 4 },
] as any[];

async function settle(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

async function mount(files: any[]) {
  document.body.innerHTML = '';
  openMediaViewerSpy.mockClear();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(ConversationImageStrip as never, { files }) });
  app.mount(host);
  for (let i = 0; i < 6; i++) await nextTick();
  return { app, host };
}

describe('ConversationImageStrip', () => {
  it('只渲染图片，视频与文档不进带子；计数正确', async () => {
    const { app } = await mount(FILES);
    const cells = document.querySelectorAll('.cis-cell');
    expect(cells.length).toBe(2);
    expect((document.querySelector('.cis-count')?.textContent || '').trim()).toBe('2');
    expect(document.body.textContent).not.toContain('clip.mp4');
    expect(document.querySelector('.cis-model')?.textContent).toContain('z-image-turbo');
    app.unmount();
  });

  it('点击缩略图 → 该项进入选中态并打开灯箱', async () => {
    const { app } = await mount(FILES);
    const cells = Array.from(document.querySelectorAll<HTMLElement>('.cis-cell'));
    cells[1].click();
    for (let i = 0; i < 4; i++) await nextTick();

    expect(cells[1].className).toContain('on');
    expect(cells[0].className).not.toContain('on');
    expect(openMediaViewerSpy).toHaveBeenCalledTimes(1);
    const arg = openMediaViewerSpy.mock.calls[0][0] as any;
    expect(arg.kind).toBe('image');
    expect(String(arg.name)).toBe('b.jpg');
    expect(arg.model).toBe('sdxl');
    app.unmount();
  });

  it('没有图片时整条带子不渲染', async () => {
    const { app } = await mount(FILES.slice(2));
    expect(document.querySelector('.cis')).toBeFalsy();
    app.unmount();
  });

  it('图片文件已不在磁盘时：不摆破图格子；全部失效则整条带子直接不渲染', async () => {
    const { app } = await mount(FILES);
    expect(document.querySelectorAll('.cis-cell').length).toBe(2);

    // 部分失效 → 只渲染还在的，并给一句说明
    const first = document.querySelector<HTMLImageElement>('.cis-cell img')!;
    first.dispatchEvent(new Event('error'));
    await settle();
    expect(document.querySelectorAll('.cis-cell').length).toBe(1);
    expect(document.body.textContent).toContain('1 张图片文件已不在磁盘');

    // 全部失效 → 整条不渲染（不能硬留一个空框）
    const rest = document.querySelector<HTMLImageElement>('.cis-cell img')!;
    rest.dispatchEvent(new Event('error'));
    await settle();
    expect(document.querySelector('.cis')).toBeFalsy();
    app.unmount();
  });

  it('内嵌态（挂在某轮回复末尾）：标题是「本轮图片」、不渲染收起按钮、套 is-inline 无外框样式', async () => {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({ render: () => h(ConversationImageStrip as never, { files: FILES, inline: true }) });
    app.mount(host);
    for (let i = 0; i < 6; i++) await nextTick();

    const root = document.querySelector('.cis');
    expect(root).toBeTruthy();
    expect(root!.className).toContain('is-inline');
    expect((document.querySelector('.cis-title')?.textContent || '').trim()).toBe('本轮图片');
    expect(document.querySelector('.cis-toggle')).toBeFalsy();
    expect(document.querySelectorAll('.cis-cell').length).toBe(2);
    app.unmount();
  });
});
