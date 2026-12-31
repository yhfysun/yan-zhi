import { describe, expect, it, vi } from 'vitest';
import type { BackgroundJob, BackgroundJobEvent } from '../src/services/background-jobs.js';
import {
  buildBackgroundJobWakeText,
  wakeConversationForBackgroundJob,
  type BackgroundJobWakeDeps,
} from '../src/services/background-job-wake.js';

function job(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: 'job_bg_wake_1',
    idempotencyKey: 'wake:test',
    userId: 'u_wake',
    conversationId: 'conv_wake',
    taskId: 'task_original',
    toolCallId: 'call_original',
    parentGoalId: null,
    kind: 'browser_download',
    status: 'completed',
    wakePolicy: 'resume',
    title: '下载安装包',
    progress: 100,
    bytesDone: 2_400,
    bytesTotal: 2_400,
    speedBps: 0,
    etaMs: 0,
    etaAt: null,
    artifactPaths: ['D:/downloads/setup.zip'],
    result: { verified: true },
    error: null,
    checkpoint: null,
    spec: {},
    adapterRef: 'desktop-download:1',
    controlCapabilities: {},
    heartbeatAt: 1,
    lastProgressAt: 1,
    createdAt: 1,
    startedAt: 1,
    updatedAt: 2,
    terminalAt: 2,
    terminalVersion: 1,
    ...overrides,
  };
}

function event(overrides: Partial<BackgroundJobEvent> = {}): BackgroundJobEvent {
  return {
    id: 'jobevt_wake_1',
    jobId: 'job_bg_wake_1',
    type: 'job.completed',
    dedupeKey: 'terminal:job_bg_wake_1:1',
    payload: {},
    deliveryAttempts: 0,
    lastDeliveryError: null,
    createdAt: 2,
    deliveredAt: null,
    ...overrides,
  };
}

function deps(activeTaskId: string | null = null): BackgroundJobWakeDeps & Record<string, any> {
  return {
    findRunningTaskId: vi.fn(() => activeTaskId),
    enqueueRuntimeContextUpdate: vi.fn(() => ({ status: 'queued' as const, updateId: 'ctx_wake_1' })),
    insertMessage: vi.fn(() => 'msg_note'),
    emitConversationEvent: vi.fn(),
    getTaskRow: vi.fn(() => ({
      params_json: JSON.stringify({
        platformId: 'p1',
        modelId: 'm1',
        agentId: 'a1',
        workspaceDir: 'D:/workspace',
        permissionMode: 'default',
        pathGuard: 'ask',
        maxSteps: 120,
        modeFlags: { plan: true },
        toolEnv: {},
        ontologyIds: [],
      }),
    })),
    getLatestTaskRowForConversation: vi.fn(() => null),
    createTask: vi.fn(() => 'task_resume'),
  };
}

describe('background-job-wake', () => {
  it('唤醒摘要只带终态、产物、大小和继续指令，不回灌日志', () => {
    const text = buildBackgroundJobWakeText(job(), event());

    expect(text).toContain('[后台任务完成]');
    expect(text).toContain('job_bg_wake_1');
    expect(text).toContain('D:/downloads/setup.zip');
    expect(text).toContain('2.3 KB');
    expect(text).toContain('从原任务断点继续');
    expect(text).not.toContain('stdout.log');
  });

  it('silent 不插入消息也不创建任务', () => {
    const d = deps();
    wakeConversationForBackgroundJob(job({ wakePolicy: 'silent' }), event(), d);

    expect(d.insertMessage).not.toHaveBeenCalled();
    expect(d.enqueueRuntimeContextUpdate).not.toHaveBeenCalled();
    expect(d.createTask).not.toHaveBeenCalled();
    expect(emitCalled(d)).toBe(true);
  });

  it('★ notify 零聊天文案：只发面板事件，不写任何消息（2026-12-31 用户实报）', () => {
    const d = deps();
    wakeConversationForBackgroundJob(job({ wakePolicy: 'notify' }), event(), d);

    expect(d.insertMessage).not.toHaveBeenCalled();
    expect(d.enqueueRuntimeContextUpdate).not.toHaveBeenCalled();
    expect(d.createTask).not.toHaveBeenCalled();
    expect(emitCalled(d), '面板事件照发（用户侧唯一通知面）').toBe(true);
  });

  it('★ resume 且原任务运行中：走运行时上下文队列（kind=background-job），聊天流零痕迹', () => {
    const d = deps('task_live');
    wakeConversationForBackgroundJob(job(), event(), d);

    expect(d.enqueueRuntimeContextUpdate).toHaveBeenCalledTimes(1);
    expect(d.enqueueRuntimeContextUpdate).toHaveBeenCalledWith(
      'conv_wake',
      'u_wake',
      expect.objectContaining({
        kind: 'background-job',
        clientId: 'wake:job_bg_wake_1:1',
        content: expect.stringContaining('后台任务完成'),
      }),
    );
    expect(d.insertMessage, '不落用户/助手消息').not.toHaveBeenCalled();
    expect(d.createTask).not.toHaveBeenCalled();
  });

  it('★ resume 且队列返回 no-task（任务刚结束的竞态）⇒ 回落到续跑新任务', () => {
    const d = deps('task_live');
    (d.enqueueRuntimeContextUpdate as any).mockReturnValue({ status: 'no-task' });
    wakeConversationForBackgroundJob(job(), event(), d);

    expect(d.enqueueRuntimeContextUpdate).toHaveBeenCalledTimes(1);
    expect(d.createTask).toHaveBeenCalledTimes(1);
  });

  it('★ resume 原任务已结束时：唤醒全文挂系统提示词附录，聊天流零痕迹（无用户气泡）', () => {
    const d = deps(null);
    wakeConversationForBackgroundJob(job(), event(), d);

    expect(d.createTask).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: 'conv_wake',
      userId: 'u_wake',
      platformId: 'p1',
      modelId: 'm1',
      agentId: 'a1',
      workspaceDir: 'D:/workspace',
      origin: 'background_job',
      maxSteps: 120,
    }));
    const params = (d.createTask as any).mock.calls[0][0];
    // ★ 不传 userContent ⇒ createTask 不落用户消息、不发 message:added
    expect(params.userContent, '用户侧零文案').toBeUndefined();
    const appendix = String(params.systemPromptAppendix);
    expect(appendix, '机器唤醒全文进系统层').toContain('[后台任务完成]');
    expect(appendix).toContain('D:/downloads/setup.zip');
    expect(appendix, '声明非用户发言、禁止复述元数据').toContain('非用户发言');
    expect(d.insertMessage).not.toHaveBeenCalled();
  });

  it('★ 无可继承模型配置 ⇒ 不续跑也不写任何聊天文案（面板即通知面）', () => {
    const d = deps(null);
    (d.getTaskRow as any).mockReturnValue(null);
    (d.getLatestTaskRowForConversation as any).mockReturnValue(null);
    wakeConversationForBackgroundJob(job(), event(), d);

    expect(d.createTask).not.toHaveBeenCalled();
    expect(d.insertMessage).not.toHaveBeenCalled();
    expect(emitCalled(d)).toBe(true);
  });

  it('★ 用户取消（cancelled）：不受 wakePolicy 限制，运行中任务必须被通知（2026-12-31 用户要求）', () => {
    // silent 档也必须通知 —— 取消是显式的人为动作，智能体不能蒙在鼓里
    const d = deps('task_live');
    wakeConversationForBackgroundJob(job({ status: 'cancelled', wakePolicy: 'silent' }), event({ type: 'job.cancelled' }), d);
    expect(d.enqueueRuntimeContextUpdate).toHaveBeenCalledTimes(1);
    expect(d.enqueueRuntimeContextUpdate).toHaveBeenCalledWith(
      'conv_wake', 'u_wake',
      expect.objectContaining({
        kind: 'background-job',
        clientId: 'wake:job_bg_wake_1:1',
        content: expect.stringContaining('后台任务已取消'),
      }),
    );
    expect(d.insertMessage).not.toHaveBeenCalled();
    expect(d.createTask, '已取消的任务绝不自动续跑').not.toHaveBeenCalled();
  });

  it('★ 用户取消且无运行中任务 ⇒ 通知无从谈起也不续跑（不复活被取消的任务）', () => {
    const d = deps(null);
    wakeConversationForBackgroundJob(job({ status: 'cancelled', wakePolicy: 'resume' }), event({ type: 'job.cancelled' }), d);
    expect(d.enqueueRuntimeContextUpdate).not.toHaveBeenCalled();
    expect(d.createTask).not.toHaveBeenCalled();
    expect(d.insertMessage).not.toHaveBeenCalled();
    expect(emitCalled(d)).toBe(true);
  });
});

function emitCalled(d: ReturnType<typeof deps>): boolean {
  return (d.emitConversationEvent as any).mock.calls.length > 0;
}
