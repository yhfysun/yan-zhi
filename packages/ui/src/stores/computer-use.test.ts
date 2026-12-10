import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useComputerUseStore } from './computer-use';

function pausedGroup() {
  return {
    key: 'ctrl-1',
    sessionId: 'ctrl-1',
    deviceId: 'local',
    phase: 'handoff',
    status: 'paused' as const,
    statusLabel: '用户接管 · AI 已暂停',
    aiPaused: true,
    approvalRequired: false,
    needsConfirmation: false,
    appName: 'notepad.exe',
    windowTitle: '周报.txt',
    window: { appName: 'notepad.exe', appPath: 'notepad.exe', title: '周报.txt' },
    screenshotUrl: '',
    actionCount: 1,
    currentAction: null,
    actions: [],
    events: [],
    verification: null,
    recording: null,
    draft: null,
    error: '',
    lastActivityAt: 1,
  };
}

describe('computer-use store', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('接管状态按会话同步，输入区据此暂停发送', () => {
    const store = useComputerUseStore();
    store.syncGroups('conv-1', [pausedGroup()]);
    expect(store.isPaused('conv-1')).toBe(true);
    expect(store.isPaused('conv-2')).toBe(false);

    store.setSessionTakeover('conv-1', 'ctrl-1', false);
    expect(store.isPaused('conv-1')).toBe(false);
  });

  it('主动停止与全局急停落到同一个可读状态', () => {
    const store = useComputerUseStore();
    store.syncGroups('conv-1', [pausedGroup()]);
    store.markStopped('conv-1', 'ctrl-1', 'panic');
    expect(store.isPaused('conv-1')).toBe(false);
    expect(store.sessionState('conv-1', 'ctrl-1')).toMatchObject({
      status: 'blocked',
      stopReason: 'panic',
    });
    expect(store.statusText('conv-1', 'ctrl-1')).toContain('已停止');
  });

  it('草稿暂存只供自动化工作台消费一次', () => {
    const store = useComputerUseStore();
    const draft = {
      schemaVersion: 1 as const,
      name: '录入周报',
      kind: 'desktop' as const,
      params: [],
      steps: [],
    };
    store.stageAutomationDraft({
      draftId: 'draft-1',
      name: '录入周报',
      draft,
    });
    expect(store.takePendingDraft('draft-1')?.draft).toEqual(draft);
    expect(store.takePendingDraft('draft-1')).toBeNull();
  });
});
