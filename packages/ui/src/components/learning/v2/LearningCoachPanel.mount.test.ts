// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import LearningCoachPanel from './LearningCoachPanel.vue';

const storeState = vi.hoisted(() => ({
  createConversation: vi.fn(async () => 'conv-1'),
  loadMessages: vi.fn(async () => {}),
  sendMessage: vi.fn(async () => {}),
  ensurePlatforms: vi.fn(async () => {}),
  ensureModels: vi.fn(async () => {}),
  chat: {
    messagesByConv: {} as Record<string, Array<{ id: string; role: string; content: string }>>,
    isConvStreaming: vi.fn(() => false),
  },
  platform: {
    models: [{ id: 'model-1', platformId: 'platform-1' }],
    platforms: [{ id: 'platform-1' }],
  },
}));

vi.mock('../../../stores', () => ({
  useChatStore: () => ({
    messagesByConv: storeState.chat.messagesByConv,
    isConvStreaming: storeState.chat.isConvStreaming,
    createConversation: storeState.createConversation,
    loadMessages: storeState.loadMessages,
    sendMessage: storeState.sendMessage,
  }),
  usePlatformStore: () => ({
    models: storeState.platform.models,
    platforms: storeState.platform.platforms,
    ensurePlatforms: storeState.ensurePlatforms,
    ensureModels: storeState.ensureModels,
  }),
}));

let app: App | null = null;

function mountPanel(subjectKey = 'party', subjectName = '党史') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(LearningCoachPanel, {
    subjectKey,
    subjectName,
    courseName: '遵义会议',
    opening: '先说说你对这次转折的理解。',
    prompts: ['帮我核对证据', '追问我一个关键点'],
    reference: '《中国共产党简史》',
  });
  app.mount(host);
  return host;
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  storeState.chat.messagesByConv = {};
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('LearningCoachPanel', () => {
  it('sends a real course-scoped conversation instead of leaving the prompt button inert', async () => {
    const host = mountPanel();
    const prompt = [...host.querySelectorAll('.lv2-coach-prompts button')]
      .find((button) => button.textContent?.includes('核对证据')) as HTMLButtonElement;
    prompt.click();

    await vi.waitFor(() => expect(storeState.sendMessage).toHaveBeenCalledTimes(1));
    expect(storeState.createConversation).toHaveBeenCalledWith('党史陪练', expect.objectContaining({
      agentId: 'a_builtin_learning_subject_coach',
      source: 'learning',
      sourceMeta: expect.objectContaining({
        learningSubject: '党史',
        learningCourseId: '遵义会议',
      }),
    }));
    const sent = storeState.sendMessage.mock.calls[0] as unknown[];
    expect(String(sent[0])).toContain('科目：党史');
    expect(String(sent[0])).toContain('课程：遵义会议');
    expect(localStorage.getItem('yz.learning.v2.coach.party.v1')).toBe('conv-1');
  });

  it('keeps specialized existing agents for traditional culture and Zhouyi', async () => {
    const host = mountPanel('zhouyi', '周易');
    (host.querySelector('.lv2-coach-prompts button') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(storeState.createConversation).toHaveBeenCalled());
    expect(storeState.createConversation).toHaveBeenLastCalledWith('周易陪练', expect.objectContaining({
      agentId: 'a_builtin_zhouyi_coach',
    }));
  });

  it('shows a visible error when no model is configured', async () => {
    storeState.platform.models.splice(0, storeState.platform.models.length);
    const host = mountPanel();
    (host.querySelector('.lv2-coach-prompts button') as HTMLButtonElement).click();
    await nextTick();

    await vi.waitFor(() => {
      expect(host.querySelector('.lv2-coach-error')?.textContent).toContain('还没有可用的 AI 模型');
    });
  });

  it('keeps the coach composer compact while filling the remaining workspace', () => {
    const css = readFileSync(resolve(__dirname, 'LearningCoachPanel.css'), 'utf8');
    const shellCss = readFileSync(resolve(__dirname, '../../../views/learning-v2.css'), 'utf8');
    const host = mountPanel();

    expect(host.querySelector('.lv2-coach-composer .lv2-coach-prompts')).toBeTruthy();
    expect(host.querySelector('.lv2-coach-compose textarea')?.getAttribute('rows')).toBe('1');
    expect(css).toMatch(/\.lv2-coach-panel \{[^}]*flex: 1 1 auto;[^}]*width: min\(1320px, 100%\);[^}]*min-height: 0;[^}]*padding: 0;/s);
    expect(css).toMatch(/\.lv2-coach-thread \{[^}]*flex: 1 1 auto;[^}]*min-height: 0;/s);
    expect(css).toMatch(/\.lv2-coach-prompts button \{[^}]*min-height: 30px;[^}]*font-size: 11px;/s);
    expect(css).toMatch(/\.lv2-coach-compose textarea \{[^}]*min-height: 44px;[^}]*max-height: 120px;[^}]*font-size: 13px;/s);
    expect(css).toMatch(/\.lv2-coach-compose button \{[^}]*min-width: 88px;[^}]*min-height: 44px;[^}]*font-size: 12px;/s);
    expect(shellCss).toMatch(/\.lv2\.study-embedded \.lv2-session-coach-surface \{[^}]*padding: 10px 16px 12px;/s);
    expect(shellCss).toMatch(/\.lv2\.study-full \.lv2-session-coach-surface \{[^}]*padding: 10px 16px 12px;/s);
  });
});
