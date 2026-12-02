// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

vi.mock('../chat/ChatMessageList.vue', () => ({
  default: {
    name: 'ChatMessageListStub',
    render: () => null,
  },
}));

vi.mock('../chat/ChatInputArea.vue', () => ({
  default: {
    name: 'ChatInputAreaStub',
    props: ['hideAgentBar'],
    render(this: { hideAgentBar?: boolean }) {
      return h('div', { class: 'chat-input-stub', 'data-hide-agent-bar': String(!!this.hideAgentBar) });
    },
  },
}));

import DirectorRunCanvas from './DirectorRunCanvas.vue';
import type { DirectorWorkbenchContext } from './directorMode';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
});

const context: DirectorWorkbenchContext = {
  projectId: 'drama-1',
  projectTitle: '雾隐镇的来客',
  posteredAt: 1,
  stage: 'proposal',
  progress: 0.42,
  episodeId: 'ep-1',
  episodeTitle: '第1集 雾中的车票',
  shotId: 'shot-7',
  shotTitle: '雨中站台',
  shotStatus: 'ready',
  shotDuration: 3.2,
  characterNames: ['沈砚', '司机'],
  characterCount: 2,
  sceneCount: 3,
  shotCount: 5,
  pendingShotCount: 3,
  previsCount: 2,
  approvedShotCount: 1,
  proposalLocked: true,
  productionStatus: '',
  shots: [
    { id: 'shot-7', title: '雨中站台', status: 'ready', duration: 3.2 },
    { id: 'shot-8', title: '沈砚回头', status: 'draft', duration: 2.4 },
    { id: 'shot-9', title: '车票特写', status: 'ready', duration: 1.8 },
  ],
};

describe('DirectorRunCanvas', () => {
  it('shows the current project, shot and plan instead of a generic welcome page', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(DirectorRunCanvas, { context });
    app.mount(host);
    await nextTick();

    expect(host.textContent).toContain('雾隐镇的来客');
    expect(host.textContent).toContain('雨中站台');
    expect(host.textContent).toContain('3D 预演');
    expect(host.textContent).toContain('批准并生成当前镜头');
    expect(host.querySelector('.drc-shot-list')).toBeNull();
  });

  it('emits takeover, approval, library and shot selection actions', async () => {
    const onTakeover = vi.fn();
    const onApprove = vi.fn();
    const onSelectShot = vi.fn();
    const onOpenLibrary = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(DirectorRunCanvas, {
      context,
      onTakeover,
      onApprove,
      onSelectShot,
      onOpenLibrary,
    });
    app.mount(host);
    await nextTick();

    const buttons = [...host.querySelectorAll('button')];
    buttons.find((button) => button.textContent?.includes('接管当前镜头'))?.click();
    buttons.find((button) => button.textContent?.includes('批准并生成当前镜头'))?.click();
    buttons.find((button) => button.textContent?.includes('作品库'))?.click();
    const select = host.querySelector('select[aria-label="选择当前镜头"]') as HTMLSelectElement;
    select.value = 'shot-8';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    expect(onTakeover).toHaveBeenCalledOnce();
    expect(onApprove).toHaveBeenCalledOnce();
    expect(onOpenLibrary).toHaveBeenCalledOnce();
    expect(onSelectShot).toHaveBeenCalledWith('shot-8');
  });
});
