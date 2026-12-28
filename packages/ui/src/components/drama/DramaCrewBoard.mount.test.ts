// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createSeedDramaProjects } from '@yan-zhi/shared';
import DramaCrewBoard from './DramaCrewBoard.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

describe('DramaCrewBoard · 岗位卡流水线看板', () => {
  it('渲染六个岗位卡：岗位、模型、状态、派活入口齐全', async () => {
    const onDispatch = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(DramaCrewBoard, {
      project: createSeedDramaProjects()[0],
      modelLabel: '豆包 Seed',
      onDispatch,
    });
    app.mount(host);
    await nextTick();

    const cards = [...host.querySelectorAll('.dcb-card')] as HTMLButtonElement[];
    expect(cards).toHaveLength(6);
    expect(cards.map((c) => c.querySelector('.dcb-label')?.textContent))
      .toEqual(['选题', '剧本', '分镜', '图像', '视频', '配音']);
    expect(host.textContent).toContain('豆包 Seed');
    expect(host.textContent).toContain('派活');
    expect(host.textContent).toContain('已完成');

    const image = host.querySelector('[data-crew="image"]') as HTMLButtonElement;
    expect(image).toBeTruthy();
    image.click();
    await nextTick();
    expect(onDispatch).toHaveBeenCalledWith(expect.objectContaining({
      key: 'image', label: '图像', targetStage: 'episodes',
    }));
  });

  it('building 布局渲染 3 层楼（3F 统筹层 / 2F 创作层 / 1F 制作层）与 6 个岗位站', async () => {
    const onDispatch = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(DramaCrewBoard, {
      project: createSeedDramaProjects()[0],
      layout: 'building',
      onDispatch,
    });
    app.mount(host);
    await nextTick();

    expect(host.querySelector('.dcb-scene')).toBeTruthy();
    const floors = [...host.querySelectorAll('.dcb-floor')];
    expect(floors).toHaveLength(3);
    expect(host.textContent).toContain('3F 统筹层');
    expect(host.textContent).toContain('2F 创作层');
    expect(host.textContent).toContain('1F 制作层');
    expect(host.querySelectorAll('.dcb-station')).toHaveLength(6);

    const video = host.querySelector('[data-crew="video"]') as HTMLButtonElement;
    video.click();
    await nextTick();
    expect(onDispatch).toHaveBeenCalledWith(expect.objectContaining({
      key: 'video', label: '视频', targetStage: 'episodes',
    }));
  });
});
