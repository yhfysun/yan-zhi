// @vitest-environment jsdom
// 方案 §5.1 执行引擎选择：未连接显示「未连接」+ 一键 OAuth，配方展示来自 engineRecipe。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import DramaEngineSelector from './DramaEngineSelector.vue';
import type { DramaProject } from '@yan-zhi/shared';

vi.mock('../../api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

function makeProject(engineRecipe?: Record<string, unknown>): DramaProject {
  return {
    id: 'p-1',
    title: '夜行者',
    genre: '悬疑',
    artStyle: '写实',
    aspect: '9:16',
    activeStage: 'proposal',
    proposalLocked: false,
    selectedEpisodeId: '',
    selectedShotId: '',
    selectedCharacterId: '',
    selectedProposalId: 'prop-1',
    episodes: [],
    scenes: [],
    characters: [],
    proposals: [{
      id: 'prop-1',
      tier: 'balanced',
      title: '均衡方案',
      description: '',
      estimatedCost: 20,
      estimatedMinutes: 8,
      recommended: true,
      status: 'ready',
      recipe: {
        imageModel: 'img-a', videoModel: 'vid-a', voiceEngine: 'tts-a',
        sampleEpisodes: 1, draftFirst: true,
        ...(engineRecipe ? { engineRecipe } : {}),
      },
    }],
  } as unknown as DramaProject;
}

function mount(project: DramaProject, connected: boolean) {
  const onSelectEngine = vi.fn();
  const onConnect = vi.fn();
  app = createApp(DramaEngineSelector, {
    project,
    isConnected: connected,
    connectionDetail: connected ? '已授权' : '未连接。',
    onSelectEngine,
    onConnectLibtv: onConnect,
  });
  app.mount(host!);
  return { onSelectEngine, onConnect };
}

const button = (label: string) => [...host!.querySelectorAll('button')]
  .find((item) => item.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe('DramaEngineSelector', () => {
  it('默认原生通道：显示两个引擎选项，无连接行', () => {
    mount(makeProject(), false);
    expect(host!.textContent).toContain('言智原生');
    expect(host!.textContent).toContain('LibTV 连接器');
    expect(host!.querySelector('[aria-label="执行引擎选择"]')).toBeTruthy();
    expect(host!.textContent).not.toContain('未连接');
  });

  it('选 LibTV 且未连接 → 显示「未连接」与一键授权按钮，点击触发 connect-libtv', async () => {
    const { onConnect } = mount(makeProject({ engine: 'libtv' }), false);
    expect(host!.textContent).toContain('未连接');
    await button('连接 LibTV')!.click();
    await nextTick();
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('选 LibTV 且已连接 → 显示已连接与配方（模型/时长/参考上限/音频/语言）', () => {
    mount(makeProject({
      engine: 'libtv',
      maxDurationSec: 10,
      maxReferences: 6,
      nativeAudio: true,
      supportedLanguages: ['zh'],
    }), true);
    expect(host!.textContent).toContain('已连接');
    expect(host!.textContent).toContain('10 秒');
    expect(host!.textContent).toContain('支持');
    expect(host!.textContent).toContain('zh');
  });

  it('点击引擎选项 emits select-engine', async () => {
    const { onSelectEngine } = mount(makeProject(), false);
    await button('LibTV 连接器')!.click();
    await nextTick();
    expect(onSelectEngine).toHaveBeenCalledWith('libtv');
    await button('言智原生')!.click();
    await nextTick();
    expect(onSelectEngine).toHaveBeenCalledWith('native');
  });
});
