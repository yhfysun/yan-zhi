import { describe, expect, it } from 'vitest';
import { VoiceControlController } from '../src/plugins/computer-use-voice/controller.js';
import {
  buildVoiceUiContext,
  inferVoiceActionEffect,
  isVoiceStopPhrase,
  parseInstantVoiceCommand,
  parseVoiceAction,
  parseVoicePlan,
  VoiceControlError,
  type VoiceTargetWindow,
} from '../src/plugins/computer-use-voice/policy.js';

const targetWindow: VoiceTargetWindow = {
  id: '101:导出 - 示例应用',
  app: 'sample.exe',
  pid: 101,
  title: '导出 - 示例应用',
  rect: { x: 100, y: 80, width: 900, height: 640 },
};

const nodes = [
  {
    ref: 'uia:1',
    name: '更多',
    controlType: 'Button',
    enabled: true,
    x: 820,
    y: 110,
    width: 90,
    height: 32,
  },
  {
    ref: 'uia:2',
    name: '导出为 PDF',
    controlType: 'MenuItem',
    x: 780,
    y: 170,
    width: 150,
    height: 30,
  },
  {
    ref: 'uia:outside',
    name: '越界节点',
    controlType: 'Button',
    x: 1_500,
    y: 100,
    width: 80,
    height: 30,
  },
];

describe('voice control policy', () => {
  it('uses a conservative exact set for stop phrases', () => {
    expect(isVoiceStopPhrase('停止')).toBe(true);
    expect(isVoiceStopPhrase(' 停一下！ ')).toBe(true);
    expect(isVoiceStopPhrase('Stop')).toBe(true);
    expect(isVoiceStopPhrase('停止后改成按日期排序')).toBe(false);
    expect(isVoiceStopPhrase('取消这个筛选并重新排序')).toBe(false);
  });

  it('removes typed values and unknown model references from planner output', () => {
    const context = buildVoiceUiContext([
      { ...nodes[0], value: 'secret-password' } as any,
      { ref: 'uia:empty', name: '' },
    ]);
    expect(context).toContain('更多');
    expect(context).not.toContain('secret-password');
    expect(context).not.toContain('uia:empty');

    const plan = parseVoicePlan({
      summary: '先打开更多菜单',
      steps: [
        { title: '打开更多', detail: '点击窗口右上角更多菜单', ref: 'uia:1' },
        { title: '假引用', detail: '不应保留模型编造的引用', ref: 'uia:999' },
        { title: '越界', detail: '越界控件不得生成标记', ref: 'uia:outside' },
      ],
    }, nodes, targetWindow);
    expect(plan?.steps).toHaveLength(3);
    expect(plan?.steps[0].highlight).toEqual({
      x: 820,
      y: 110,
      width: 90,
      height: 32,
      label: '打开更多',
      ref: 'uia:1',
    });
    expect(plan?.steps[1].ref).toBeUndefined();
    expect(plan?.steps[2].ref).toBe('uia:outside');
    expect(plan?.steps[2].highlight).toBeUndefined();
  });

  it('upgrades risky wording and validates executable refs', () => {
    expect(inferVoiceActionEffect('local_write', { description: '点击发送邮件' }, { ref: 'uia:2', name: '发送' }))
      .toBe('external_send');
    expect(inferVoiceActionEffect('read', { value: '支付订单' }, undefined)).toBe('financial');
    const action = parseVoiceAction({
      kind: 'click_element',
      ref: 'uia:2',
      description: '点击发送',
      effect: 'local_write',
    }, nodes);
    expect(action).toMatchObject({ kind: 'click_element', ref: 'uia:2', effect: 'external_send' });
    expect(parseVoiceAction({ kind: 'click_element', ref: 'uia:fake' }, nodes)).toBeNull();
  });

  it('parses only high-confidence reversible instant commands', () => {
    expect(parseInstantVoiceCommand('请向下滚动')).toEqual({
      kind: 'scroll',
      description: '向下滚动',
      effect: 'read',
      deltaY: -600,
    });
    expect(parseInstantVoiceCommand('下一页')).toMatchObject({
      kind: 'press_key',
      keys: ['pagedown'],
      effect: 'read',
    });
    expect(parseInstantVoiceCommand('帮我点击发送')).toBeNull();
    expect(parseInstantVoiceCommand('删除这个文件')).toBeNull();
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 1_500): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for controller state');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('voice control controller', () => {
  it('completes one read-only guide task and annotates only a validated UIA highlight', async () => {
    const events: string[] = [];
    let annotated: any = null;
    let sessionClosed = false;
    const controller = new VoiceControlController({
      now: (() => {
        let now = 1_000;
        return () => ++now;
      })(),
      newId: () => 'task-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => {
        events.push('open');
        return 'voice-session';
      },
      observe: async () => ({ nodes, screenshot: { file: 'C:/tmp/shot.png', width: 900, height: 640 } }),
      plan: async () => ({
        summary: '先打开更多菜单，再选择导出为 PDF。',
        steps: [
          { title: '打开更多', detail: '窗口右上角', ref: 'uia:1' },
          { title: '选择导出', detail: '选择导出为 PDF', ref: 'uia:2' },
        ],
      }),
      annotate: async (input) => {
        events.push('annotate');
        annotated = input;
      },
      stopOverlay: async () => {},
      closeSession: async () => {
        events.push('close');
        sessionClosed = true;
      },
      audit: async (_task, event) => { events.push(`audit:${event}`); },
    });

    const task = await controller.start({
      taskId: 'voice-task-fixture',
      userId: 'guest',
      transcript: '导出 PDF 要点哪里？',
      mode: 'guide',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    expect(task.status).toBe('completed');
    expect(task.summary).toContain('导出为 PDF');
    expect(task.steps).toHaveLength(2);
    expect(task.highlightLabel).toBe('打开更多');
    expect(annotated).toEqual({
      sessionId: 'voice-session',
      mode: 'guide',
      highlight: {
        x: 820,
        y: 110,
        width: 90,
        height: 32,
        label: '打开更多',
        ref: 'uia:1',
      },
    });
    expect(sessionClosed).toBe(true);
    expect(events).toEqual(['audit:started', 'open', 'annotate', 'audit:completed', 'close']);
  });

  it('stops an in-flight planner and rejects its late result without annotating', async () => {
    let releasePlan!: (value: unknown) => void;
    let planStarted!: () => void;
    const started = new Promise<void>((resolve) => { planStarted = resolve; });
    let annotated = 0;
    const controller = new VoiceControlController({
      newId: () => 'race-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-race',
      observe: async () => ({ nodes }),
      plan: async () => {
        planStarted();
        return await new Promise((resolve) => { releasePlan = resolve; });
      },
      annotate: async () => { annotated += 1; },
      stopOverlay: async () => {},
      closeSession: async () => {},
    });

    const pending = controller.start({
      taskId: 'voice-race-fixture',
      transcript: '把文件按日期排序',
      mode: 'guide',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    await started;
    const stopped = await controller.stop('voice-race-fixture', false, 'guest');
    expect(stopped.stopped).toBe(true);
    releasePlan({
      summary: '迟到计划',
      steps: [{ title: '点击', ref: 'uia:1' }],
    });
    const task = await pending;
    expect(task.status).toBe('stopped');
    expect(task.summary).toBeUndefined();
    expect(annotated).toBe(0);
  });

  it('rejects unknown mode names before opening any control session', async () => {
    let opened = false;
    const controller = new VoiceControlController({
      listWindows: async () => [targetWindow],
      openSession: async () => {
        opened = true;
        return 'never';
      },
      observe: async () => ({ nodes }),
      plan: async () => ({}),
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    await expect(controller.start({
      transcript: '帮我点击发送',
      mode: 'live',
      target: { pid: 101, title: '导出 - 示例应用' },
    })).rejects.toThrow(/不支持的语音模式/);
    expect(opened).toBe(false);
  });

  it('surfaces required app approval and isolates task status by user', async () => {
    const controller = new VoiceControlController({
      newId: () => 'approval-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => {
        throw new VoiceControlError('APP_APPROVAL_REQUIRED', '需要先授权应用', {
          appId: 'sample.exe',
          displayName: 'sample.exe',
          title: targetWindow.title,
        });
      },
      observe: async () => ({ nodes }),
      plan: async () => ({}),
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    const task = await controller.start({
      taskId: 'voice-approval-fixture',
      userId: 'alice',
      transcript: '帮我看一下导出菜单',
      mode: 'guide',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    expect(task.status).toBe('failed');
    expect(task.errorCode).toBe('APP_APPROVAL_REQUIRED');
    expect(task.approvalRequired).toEqual({
      appId: 'sample.exe',
      displayName: 'sample.exe',
      title: '导出 - 示例应用',
    });
    expect(controller.status('bob')).toBeNull();
    expect(controller.status('alice')?.id).toBe('voice-approval-fixture');
  });

  it('runs a background action loop and only marks verified work as completed', async () => {
    let decisions = 0;
    const acts: any[] = [];
    const plannerScreenshots: unknown[] = [];
    let verified = false;
    const controller = new VoiceControlController({
      newId: () => 'background-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-background',
      observe: async () => ({
        nodes,
        screenshot: { file: 'C:/tmp/same-frame.png', width: 900, height: 640 },
        frameHash: 'same-content',
      }),
      plan: async () => ({}),
      planAction: async (input) => {
        decisions += 1;
        plannerScreenshots.push(input.screenshot);
        if (decisions === 1) {
          return {
            state: 'continue',
            summary: '打开更多菜单',
            action: { kind: 'click_element', ref: 'uia:1', description: '打开更多', effect: 'local_write' },
          };
        }
        return { state: 'done', summary: '已打开菜单', verify: [{ kind: 'element', ref: 'uia:2', exists: true }] };
      },
      act: async (input) => {
        acts.push(input);
        return { status: 'ok', delivery: input.delivery };
      },
      verify: async () => {
        verified = true;
        return 'satisfied';
      },
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    const started = await controller.start({
      taskId: 'voice-background-task',
      transcript: '打开更多菜单',
      mode: 'background',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    expect(started.status).toBe('observing');
    await waitFor(() => controller.status()?.status === 'completed');
    expect(controller.status()?.verification).toBe('satisfied');
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ preapproved: true, delivery: 'background' });
    expect(verified).toBe(true);
    expect(plannerScreenshots[0]).toBeTruthy();
    expect(plannerScreenshots[1]).toBeUndefined();
  });

  it('executes a safe navigation instant command without calling the planner', async () => {
    let plannerCalls = 0;
    const acts: any[] = [];
    const controller = new VoiceControlController({
      newId: () => 'instant-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-instant',
      observe: async () => ({ nodes }),
      plan: async () => ({}),
      planAction: async () => {
        plannerCalls += 1;
        return {};
      },
      act: async (input) => {
        acts.push(input);
        return { status: 'ok', delivery: input.delivery };
      },
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    await controller.start({
      taskId: 'voice-instant-task',
      transcript: '向下滚动',
      mode: 'background',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    await waitFor(() => controller.status()?.status === 'completed');
    expect(plannerCalls).toBe(0);
    expect(acts).toHaveLength(1);
    expect(acts[0].action).toMatchObject({
      kind: 'scroll',
      description: '向下滚动',
      effect: 'read',
      deltaY: -600,
    });
    expect(controller.status()?.history?.[0]).toMatchObject({ title: '向下滚动', status: 'ok' });
  });

  it('re-observes after planning and drops an action when the target screen changed', async () => {
    let observeCount = 0;
    let decisions = 0;
    let acted = 0;
    const controller = new VoiceControlController({
      newId: () => 'freshness-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-freshness',
      observe: async () => {
        observeCount += 1;
        return {
          nodes,
          frameHash: observeCount === 1 ? 'frame-before-change' : 'frame-after-change',
        };
      },
      plan: async () => ({}),
      planAction: async () => {
        decisions += 1;
        if (decisions === 1) {
          return {
            state: 'continue',
            action: { kind: 'click_element', ref: 'uia:1', description: '点击旧按钮', effect: 'read' },
          };
        }
        return { state: 'done', summary: '界面上已不存在该动作' };
      },
      act: async () => {
        acted += 1;
        return { status: 'ok', delivery: 'background' };
      },
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    await controller.start({
      taskId: 'voice-freshness-task',
      transcript: '点击那个按钮',
      mode: 'background',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    await waitFor(() => controller.status()?.status === 'completed-unknown');
    expect(acted).toBe(0);
    expect(decisions).toBe(2);
    expect(observeCount).toBe(3);
    expect(controller.status()?.summary).toContain('已不存在');
  });

  it('pauses risky actions for explicit UI confirmation and never executes before approval', async () => {
    const acts: any[] = [];
    let decisions = 0;
    const controller = new VoiceControlController({
      newId: () => 'confirm-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-confirm',
      observe: async () => ({ nodes }),
      plan: async () => ({}),
      planAction: async () => {
        decisions += 1;
        if (decisions === 1) {
          return {
            state: 'continue',
            action: { kind: 'click_element', ref: 'uia:2', description: '点击发送', effect: 'local_write' },
          };
        }
        return { state: 'done', summary: '已点击发送' };
      },
      act: async (input) => {
        acts.push(input);
        return { status: 'ok', delivery: input.delivery };
      },
      verify: async () => 'unknown',
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
    });
    const task = await controller.start({
      taskId: 'voice-confirm-task',
      userId: 'guest',
      transcript: '把邮件发出去',
      mode: 'drive',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    await waitFor(() => controller.status()?.status === 'awaiting-confirm');
    const confirmation = controller.status()?.confirmation;
    expect(confirmation?.effect).toBe('external_send');
    expect(acts).toHaveLength(0);

    expect(controller.confirm(task.id, confirmation!.id, false, 'other-user').handled).toBe(false);
    expect(controller.confirm(task.id, confirmation!.id, true, 'guest').handled).toBe(true);
    await waitFor(() => controller.status()?.status === 'completed-unknown');
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ preapproved: true, delivery: 'foreground' });
    expect(controller.status()?.verification).toBe('unknown');
  });

  it('saves completed voice actions as an automation draft through the shared draft service', async () => {
    let decisions = 0;
    const draftCalls: Array<Record<string, unknown>> = [];
    const controller = new VoiceControlController({
      newId: () => 'draft-fixture',
      listWindows: async () => [targetWindow],
      openSession: async () => 'voice-draft',
      observe: async () => ({ nodes }),
      plan: async () => ({}),
      planAction: async () => {
        decisions += 1;
        if (decisions === 1) {
          return {
            state: 'continue',
            action: { kind: 'click_element', ref: 'uia:1', description: '打开更多', effect: 'local_write' },
          };
        }
        return { state: 'done', summary: '已打开更多菜单', verify: [{ kind: 'window', exists: true }] };
      },
      act: async () => ({ status: 'ok', delivery: 'background' }),
      verify: async () => 'satisfied',
      annotate: async () => {},
      stopOverlay: async () => {},
      closeSession: async () => {},
      saveDraft: async (input) => {
        draftCalls.push(input as unknown as Record<string, unknown>);
        return { ok: true, draftId: 'draft-voice-1', steps: 1 };
      },
    });
    const task = await controller.start({
      taskId: 'voice-draft-task',
      userId: 'alice',
      transcript: '打开更多菜单',
      mode: 'background',
      target: { pid: 101, title: '导出 - 示例应用' },
    });
    await waitFor(() => controller.status()?.status === 'completed');
    const saved = await controller.saveDraft(task.id, 'alice', '更多菜单草稿');
    expect(saved).toMatchObject({
      ok: true,
      taskId: 'voice-draft-task',
      sessionId: 'voice-draft',
      name: '更多菜单草稿',
    });
    expect(draftCalls).toHaveLength(1);
    expect(draftCalls[0]).toMatchObject({ sessionId: 'voice-draft', name: '更多菜单草稿' });
    await expect(controller.saveDraft(task.id, 'bob')).rejects.toThrow(/不存在|无权/);
  });
});
