import { describe, expect, it } from 'vitest';
import {
  buildComputerUseGroups,
  classifyComputerUseConfirmation,
  isComputerUseToolName,
} from './computer-use-ui';

function entry(
  id: string,
  toolName: string,
  args: Record<string, unknown>,
  result: Record<string, unknown> | null,
) {
  return {
    id,
    toolName,
    args,
    resultText: result ? JSON.stringify(result) : null,
  };
}

describe('computer-use-ui', () => {
  it('识别电脑操作工具并生成会话、动作序号与当前窗口', () => {
    const groups = buildComputerUseGroups([
      entry('start', 'computer_control_start', { pid: 42 }, {
        ok: true,
        session: {
          id: 'ctrl-1',
          deviceId: 'local',
          phase: 'observing',
          window: { id: '42:notepad', app: 'C:\\Windows\\notepad.exe', title: '无标题 - 记事本', pid: 42 },
          observation: null,
        },
      }),
      entry('observe', 'computer_control_observe', { sessionId: 'ctrl-1' }, {
        ok: true,
        session: {
          id: 'ctrl-1',
          phase: 'observing',
          window: { id: '42:notepad', app: 'C:\\Windows\\notepad.exe', title: '无标题 - 记事本', pid: 42 },
          observation: { version: 'obs-1', screenshotId: 'shot-1.png', refs: [] },
        },
        observation: { version: 'obs-1', screenshotId: 'shot-1.png', refs: [] },
        screenshot: { file: 'C:\\tmp\\shot-1.png', width: 800, height: 600 },
      }),
      entry('act', 'computer_control_act', {
        sessionId: 'ctrl-1',
        action: 'type',
        effect: 'local_write',
        text: '周报',
      }, {
        ok: true,
        receipt: { sessionId: 'ctrl-1', effect: 'local_write', status: 'ok', at: 1000 },
        session: {
          id: 'ctrl-1',
          phase: 'observing',
          window: { id: '42:notepad', app: 'C:\\Windows\\notepad.exe', title: '无标题 - 记事本', pid: 42 },
          observation: { version: 'obs-2', screenshotId: 'shot-2.png', refs: [] },
          lastReceipt: { status: 'ok', effect: 'local_write', at: 1000 },
        },
        observation: { version: 'obs-2', screenshotId: 'shot-2.png', refs: [] },
      }),
    ]);

    expect(isComputerUseToolName('computer_control_act')).toBe(true);
    expect(isComputerUseToolName('browser_click')).toBe(false);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      sessionId: 'ctrl-1',
      appName: 'notepad.exe',
      windowTitle: '无标题 - 记事本',
      status: 'running',
      actionCount: 1,
      screenshotUrl: '/api/plugin/computer-use/screenshots/shot-2.png',
    });
    expect(groups[0].actions[0]).toMatchObject({
      index: 1,
      action: 'type',
      effect: 'local_write',
      label: '输入文本',
      status: 'ok',
    });
  });

  it('应用未授权与高危动作都停在确认态，不会伪装成执行成功', () => {
    const groups = buildComputerUseGroups([
      entry('start', 'computer_control_start', { title: '记账' }, {
        ok: false,
        error: 'APP_APPROVAL_REQUIRED',
        appId: 'C:\\Finance\\ledger.exe',
        displayName: 'ledger.exe',
        target: { id: '7:ledger', app: 'C:\\Finance\\ledger.exe', title: '记账', pid: 7 },
      }),
      entry('start-ok', 'computer_control_start', { pid: 9 }, {
        ok: true,
        session: {
          id: 'ctrl-2',
          phase: 'observing',
          window: { id: '9:mail', app: 'C:\\Mail\\mail.exe', title: '写邮件', pid: 9 },
          observation: null,
        },
      }),
      entry('act-risk', 'computer_control_act', {
        sessionId: 'ctrl-2',
        action: 'click',
        effect: 'external_send',
        preapproved: false,
      }, {
        ok: false,
        error: 'ACTION_CONFIRMATION_REQUIRED',
        effect: 'external_send',
      }),
    ]);

    expect(groups.find(group => group.approvalRequired)?.status).toBe('waiting-app');
    const acting = groups.find(group => group.sessionId === 'ctrl-2');
    expect(acting?.status).toBe('waiting-action');
    expect(acting?.needsConfirmation).toBe(true);
    expect(acting?.actions[0]).toMatchObject({
      effect: 'external_send',
      status: 'waiting-confirmation',
      highRisk: true,
    });
  });

  it('用户确认后高危动作可恢复执行，应用授权成功后清除等待态', () => {
    const groups = buildComputerUseGroups([
      entry('start-denied', 'computer_control_start', { pid: 8 }, {
        ok: false,
        error: 'APP_APPROVAL_REQUIRED',
        appId: 'C:\\Mail\\mail.exe',
        displayName: 'mail.exe',
        target: { id: '8:mail', app: 'C:\\Mail\\mail.exe', title: '写邮件', pid: 8 },
      }),
      entry('allow', 'computer_control_app_approval', {
        action: 'allow',
        appId: 'C:\\Mail\\mail.exe',
        displayName: 'mail.exe',
        confirm: true,
      }, {
        ok: true,
        grant: { appId: 'C:\\Mail\\mail.exe', displayName: 'mail.exe' },
      }),
      entry('start-ok', 'computer_control_start', { pid: 8 }, {
        ok: true,
        session: {
          id: 'ctrl-8',
          phase: 'observing',
          window: { id: '8:mail', app: 'C:\\Mail\\mail.exe', title: '写邮件', pid: 8 },
          observation: null,
        },
      }),
      entry('risk-wait', 'computer_control_act', {
        sessionId: 'ctrl-8',
        action: 'click',
        effect: 'external_send',
        preapproved: false,
      }, {
        ok: false,
        error: 'ACTION_CONFIRMATION_REQUIRED',
      }),
      entry('risk-ok', 'computer_control_act', {
        sessionId: 'ctrl-8',
        action: 'click',
        effect: 'external_send',
        preapproved: true,
      }, {
        ok: true,
        receipt: { sessionId: 'ctrl-8', effect: 'external_send', status: 'ok', at: 2000 },
        session: {
          id: 'ctrl-8',
          phase: 'observing',
          window: { id: '8:mail', app: 'C:\\Mail\\mail.exe', title: '写邮件', pid: 8 },
          observation: { version: 'obs-2', refs: [] },
        },
      }),
    ]);

    expect(groups.find(group => group.key.startsWith('approval:'))).toBeUndefined();
    const acting = groups.find(group => group.sessionId === 'ctrl-8');
    expect(acting).toMatchObject({
      status: 'running',
      needsConfirmation: false,
      actionCount: 2,
    });
  });

  it('接管持续显示 AI 已暂停，交还后恢复；停止与 Ended 状态一致', () => {
    const taken = buildComputerUseGroups([
      entry('start', 'computer_control_start', { pid: 9 }, {
        ok: true,
        session: {
          id: 'ctrl-3',
          phase: 'observing',
          window: { id: '9:mail', app: 'C:\\Mail\\mail.exe', title: '写邮件', pid: 9 },
          observation: { version: 'obs-1', refs: [] },
        },
      }),
      entry('take', 'computer_control_handoff', { sessionId: 'ctrl-3', action: 'take' }, {
        ok: true,
        session: { id: 'ctrl-3', phase: 'handoff', window: { id: '9:mail', app: 'mail.exe', title: '写邮件' }, observation: null },
      }),
    ]);
    expect(taken[0]).toMatchObject({ status: 'paused', aiPaused: true });

    const returned = buildComputerUseGroups([
      entry('start', 'computer_control_start', { pid: 9 }, {
        ok: true,
        session: {
          id: 'ctrl-3',
          phase: 'observing',
          window: { id: '9:mail', app: 'mail.exe', title: '写邮件' },
          observation: { version: 'obs-1', refs: [] },
        },
      }),
      entry('take', 'computer_control_handoff', { sessionId: 'ctrl-3', action: 'take' }, {
        ok: true,
        session: { id: 'ctrl-3', phase: 'handoff', window: { id: '9:mail', app: 'mail.exe', title: '写邮件' }, observation: null },
      }),
      entry('return', 'computer_control_handoff', { sessionId: 'ctrl-3', action: 'return' }, {
        ok: true,
        session: { id: 'ctrl-3', phase: 'observing', window: { id: '9:mail', app: 'mail.exe', title: '写邮件' }, observation: null },
      }),
      entry('end', 'computer_control_end', { sessionId: 'ctrl-3' }, {
        ok: true,
        session: { id: 'ctrl-3', phase: 'ended', window: { id: '9:mail', app: 'mail.exe', title: '写邮件' }, observation: null },
      }),
    ]);
    expect(returned[0].events.map(event => event.kind)).toContain('handoff-return');
    expect(returned[0]).toMatchObject({ status: 'ended', aiPaused: false });
  });

  it('保留验收三态、证据与录制文件，unknown 明确不可当成功', () => {
    const groups = buildComputerUseGroups([
      entry('start', 'computer_control_start', { pid: 11 }, {
        ok: true,
        session: {
          id: 'ctrl-4',
          phase: 'observing',
          window: { id: '11:excel', app: 'excel.exe', title: '预算.xlsx', pid: 11 },
          observation: { version: 'obs-1', refs: [] },
        },
      }),
      entry('verify', 'computer_control_verify', { sessionId: 'ctrl-4', expect: [{ kind: 'window' }] }, {
        ok: true,
        verify: {
          status: 'unknown',
          satisfied: false,
          done: false,
          message: '无法判定完成',
        },
        predicates: [{ index: 0, status: 'unknown', unknownReason: 'untrusted_source' }],
        evidence: ['C:\\tmp\\shot.png'],
      }),
      entry('record-stop', 'computer_control_record_stop', { sessionId: 'ctrl-4' }, {
        ok: true,
        recording: {
          dir: 'C:\\work\\computer-control-record\\ctrl-4',
          actionsFile: 'C:\\work\\computer-control-record\\ctrl-4\\actions.json',
          videoFile: 'C:\\work\\computer-control-record\\ctrl-4\\video.webm',
          actionCount: 3,
          redacted: true,
          warning: '画面不会自动脱敏',
        },
      }),
    ]);

    expect(groups[0].verification).toMatchObject({
      status: 'unknown',
      label: '无法判定',
      satisfied: false,
    });
    expect(groups[0].verification?.predicates[0]).toMatchObject({
      status: 'unknown',
      unknownReason: 'untrusted_source',
    });
    expect(groups[0].recording).toMatchObject({
      actionCount: 3,
      actionsFile: 'C:\\work\\computer-control-record\\ctrl-4\\actions.json',
      videoFile: 'C:\\work\\computer-control-record\\ctrl-4\\video.webm',
    });
    expect(groups[0].events.some(event => event.kind === 'evidence')).toBe(true);
  });

  it('保存草稿只暴露草稿与跳转信息，不包含发布动作', () => {
    const draft = {
      schemaVersion: 1,
      name: '录入周报',
      kind: 'desktop',
      params: [],
      steps: [{ id: 'step-1', type: 'desktop.activateWindow', processName: 'notepad.exe' }],
    };
    const groups = buildComputerUseGroups([
      entry('start', 'computer_control_start', { pid: 3 }, {
        ok: true,
        session: {
          id: 'ctrl-5',
          phase: 'observing',
          window: { id: '3:notepad', app: 'notepad.exe', title: '周报.txt', pid: 3 },
          observation: { version: 'obs-1', refs: [] },
        },
      }),
      entry('draft', 'computer_control_save_draft', { sessionId: 'ctrl-5', name: '录入周报' }, {
        ok: true,
        draftId: 'draft-5',
        steps: 1,
        draft,
        notes: [],
        nextStep: '草稿已保存，可在自动化工作台打开试跑；模型不能直接发布。',
      }),
    ]);

    expect(groups[0].draft).toMatchObject({
      draftId: 'draft-5',
      name: '录入周报',
      steps: 1,
      canPublishDirectly: false,
    });
    expect(groups[0].draft?.draft).toEqual(draft);
  });

  it('区分应用授权确认与高风险动作确认，供确认卡给出明确提示', () => {
    expect(classifyComputerUseConfirmation({
      title: '电脑操作授权',
      pages: [{ question: '是否允许 AI 控制应用「记事本」？' }],
    })).toBe('app-approval');

    expect(classifyComputerUseConfirmation({
      title: '确认电脑操作：外部发送',
      pages: [{
        question: '确认向客户发送邮件？',
        description: '将提交外部数据，动作生效后无法撤回。',
      }],
    })).toBe('high-risk-action');

    expect(classifyComputerUseConfirmation({
      title: '确认删除',
      pages: [{ question: '是否删除这个普通资源？' }],
    })).toBeNull();

    expect(classifyComputerUseConfirmation({
      title: '普通确认',
      pages: [{ question: '是否继续？' }],
    })).toBeNull();
  });
});
