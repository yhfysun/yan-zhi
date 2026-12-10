import type { PendingConfirmation } from '../../stores/chat';

export const COMPUTER_USE_TOOL_NAMES = new Set([
  'computer_control_start',
  'computer_control_observe',
  'computer_control_act',
  'computer_control_handoff',
  'computer_control_end',
  'computer_control_app_approval',
  'computer_control_backend_status',
  'computer_control_verify',
  'computer_control_record_start',
  'computer_control_record_stop',
  'computer_control_save_draft',
]);

export type ComputerUseToolName =
  | 'computer_control_start'
  | 'computer_control_observe'
  | 'computer_control_act'
  | 'computer_control_handoff'
  | 'computer_control_end'
  | 'computer_control_app_approval'
  | 'computer_control_backend_status'
  | 'computer_control_verify'
  | 'computer_control_record_start'
  | 'computer_control_record_stop'
  | 'computer_control_save_draft';

export type ComputerUseStatus =
  | 'running'
  | 'foreground'
  | 'waiting-app'
  | 'waiting-action'
  | 'paused'
  | 'ended'
  | 'blocked'
  | 'failed';

export type ComputerUseActionStatus = 'running' | 'ok' | 'failed' | 'unknown' | 'waiting-confirmation';
export type ComputerUseVerifyStatus = 'satisfied' | 'unsatisfied' | 'unknown';

export interface ComputerUseToolEntry {
  id: string;
  toolName: string;
  args?: unknown;
  resultText?: string | null;
}

export interface ComputerUseWindowView {
  id?: string;
  appName: string;
  appPath: string;
  title: string;
  pid?: number;
}

export interface ComputerUseActionView {
  id: string;
  index: number;
  action: string;
  effect: string;
  label: string;
  status: ComputerUseActionStatus;
  highRisk: boolean;
  detail: string;
  at?: number;
  delivery?: 'background' | 'foreground';
  escalated?: boolean;
  screenshotUrl?: string;
}

export interface ComputerUseVerifyPredicateView {
  index: number;
  status: ComputerUseVerifyStatus;
  unknownReason?: string;
  message?: string;
}

export interface ComputerUseVerificationView {
  status: ComputerUseVerifyStatus;
  label: string;
  message: string;
  satisfied: boolean;
  predicates: ComputerUseVerifyPredicateView[];
  evidence: ComputerUseEvidenceView[];
}

export interface ComputerUseEvidenceView {
  id: string;
  kind: 'observation' | 'action' | 'verify' | 'record' | 'evidence' | 'handoff-take' | 'handoff-return' | 'draft' | 'end' | 'error';
  label: string;
  detail?: string;
  status?: string;
  at?: number;
  ref?: string;
}

export interface ComputerUseRecordingView {
  dir: string;
  actionsFile: string;
  videoFile: string;
  actionCount: number;
  redacted: boolean;
  warning: string;
}

export interface ComputerUseDraftView {
  draftId: string;
  name: string;
  steps: number;
  risky: number;
  draft: Record<string, unknown> | null;
  notes: string[];
  canPublishDirectly: false;
}

export interface ComputerUseGroup {
  key: string;
  sessionId: string;
  deviceId: string;
  phase: string;
  status: ComputerUseStatus;
  statusLabel: string;
  aiPaused: boolean;
  approvalRequired: boolean;
  needsConfirmation: boolean;
  appName: string;
  windowTitle: string;
  window: ComputerUseWindowView | null;
  screenshotUrl: string;
  actionCount: number;
  currentAction: ComputerUseActionView | null;
  actions: ComputerUseActionView[];
  events: ComputerUseEvidenceView[];
  verification: ComputerUseVerificationView | null;
  recording: ComputerUseRecordingView | null;
  draft: ComputerUseDraftView | null;
  error: string;
  lastActivityAt: number;
}

type JsonObject = Record<string, unknown>;

const HIGH_RISK_EFFECTS = new Set([
  'external_send',
  'destructive',
  'financial',
  'security_or_auth',
  'unknown',
]);

const ACTION_LABELS: Record<string, string> = {
  click: '点击',
  move: '移动',
  scroll: '滚动',
  drag: '拖拽',
  type: '输入文本',
  press_key: '按下按键',
  click_element: '点击控件',
  set_value: '填写控件',
};

const EFFECT_LABELS: Record<string, string> = {
  read: '读取',
  local_write: '本地写入',
  external_send: '外部发送',
  destructive: '删除或破坏',
  financial: '财务操作',
  security_or_auth: '安全或登录',
  unknown: '未知风险',
};

export function isComputerUseToolName(name: string): name is ComputerUseToolName {
  return COMPUTER_USE_TOOL_NAMES.has(String(name || ''));
}

function asObject(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function asString(value: unknown): string {
  if (value == null) return '';
  return String(value);
}

function asNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function parseResult(text: string | null | undefined): JsonObject | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string') {
      try { return asObject(JSON.parse(parsed)); } catch { return { message: parsed }; }
    }
    const object = asObject(parsed);
    if (!object) return null;
    if (typeof object.content === 'string') {
      try { return asObject(JSON.parse(object.content)) || object; } catch { return object; }
    }
    return object;
  } catch {
    return { message: raw };
  }
}

function basename(path: string): string {
  return String(path || '').split(/[\\/]/).filter(Boolean).pop() || '';
}

function screenshotUrlOf(file: string): string {
  const name = basename(file);
  return name ? `/api/plugin/computer-use/screenshots/${encodeURIComponent(name)}` : '';
}

function windowOf(value: unknown): ComputerUseWindowView | null {
  const object = asObject(value);
  if (!object) return null;
  const appPath = asString(object.app || object.exePath || object.process || object.processName);
  const title = asString(object.title || object.windowTitle);
  const appName = basename(appPath) || appPath || '当前应用';
  if (!appPath && !title) return null;
  return {
    id: asString(object.id) || undefined,
    appName,
    appPath,
    title,
    pid: asNumber(object.pid),
  };
}

function createGroup(key: string): ComputerUseGroup {
  return {
    key,
    sessionId: '',
    deviceId: '',
    phase: '',
    status: 'running',
    statusLabel: '准备中',
    aiPaused: false,
    approvalRequired: false,
    needsConfirmation: false,
    appName: '',
    windowTitle: '',
    window: null,
    screenshotUrl: '',
    actionCount: 0,
    currentAction: null,
    actions: [],
    events: [],
    verification: null,
    recording: null,
    draft: null,
    error: '',
    lastActivityAt: 0,
  };
}

function addEvent(group: ComputerUseGroup, event: ComputerUseEvidenceView, at?: number): void {
  group.events.push(event);
  const ts = Number(at);
  if (Number.isFinite(ts) && ts > group.lastActivityAt) group.lastActivityAt = ts;
}

function applySession(group: ComputerUseGroup, sessionValue: unknown): void {
  const session = asObject(sessionValue);
  if (!session) return;
  const id = asString(session.id);
  if (id) group.sessionId = id;
  group.deviceId = asString(session.deviceId) || group.deviceId;
  group.phase = asString(session.phase) || group.phase;
  const window = windowOf(session.window);
  if (window) {
    group.window = window;
    group.appName = window.appName;
    group.windowTitle = window.title;
  }
  const observation = asObject(session.observation);
  const shot = asString(observation?.screenshotId);
  if (shot) group.screenshotUrl = screenshotUrlOf(shot);
  else if (group.phase === 'handoff') group.screenshotUrl = '';
  const at = asNumber(observation?.createdAt) || asNumber(session.lastActivityAt);
  if (at) group.lastActivityAt = at;
  if (group.phase === 'handoff') group.aiPaused = true;
  else if (group.phase === 'ended') group.aiPaused = false;
}

function applyEvidence(group: ComputerUseGroup, raw: unknown): void {
  const list = Array.isArray(raw) ? raw : [];
  list.slice(0, 20).forEach((item, index) => {
    const object = asObject(item);
    const ref = asString(object?.ref || object?.path || (typeof item === 'string' ? item : ''));
    const summary = asString(object?.summary || object?.message || ref);
    if (!summary && !ref) return;
    addEvent(group, {
      id: `${group.key}-evidence-${group.events.length}-${index}`,
      kind: 'evidence',
      label: summary || '证据',
      detail: ref && ref !== summary ? ref : undefined,
      ref: ref || undefined,
    });
  });
}

function applyVerification(group: ComputerUseGroup, entryId: string, result: JsonObject): void {
  const verify = asObject(result.verify);
  const rawStatus = asString(verify?.status || result.status);
  const status: ComputerUseVerifyStatus = rawStatus === 'satisfied' || rawStatus === 'unsatisfied' ? rawStatus : 'unknown';
  const predicates = (Array.isArray(result.predicates) ? result.predicates : []).map((item, index) => {
    const object = asObject(item);
    const value = asString(object?.status);
    return {
      index: asNumber(object?.index) ?? index,
      status: value === 'satisfied' || value === 'unsatisfied' ? value : 'unknown',
      unknownReason: asString(object?.unknownReason) || undefined,
      message: asString(object?.message) || undefined,
    } as ComputerUseVerifyPredicateView;
  });
  group.verification = {
    status,
    label: verifyLabel(status),
    message: asString(verify?.message),
    satisfied: status === 'satisfied',
    predicates,
    evidence: [],
  };
  applyEvidence(group, result.evidence);
  group.verification.evidence = group.events.filter((event) => event.kind === 'evidence').slice(-20);
  addEvent(group, {
    id: `${entryId}-verify`,
    kind: 'verify',
    label: `验收：${verifyLabel(status)}`,
    detail: asString(verify?.message),
    status,
  });
}

function applyRecording(group: ComputerUseGroup, result: JsonObject): void {
  const recording = asObject(result.recording);
  if (!recording) return;
  group.recording = {
    dir: asString(recording.dir || recording.outputDir),
    actionsFile: asString(recording.actionsFile),
    videoFile: asString(recording.videoFile),
    actionCount: asNumber(recording.actionCount) || 0,
    redacted: recording.redacted === true,
    warning: asString(recording.warning || result.warning),
  };
  addEvent(group, {
    id: `${group.key}-record-${group.events.length}`,
    kind: 'record',
    label: group.recording.actionsFile ? '录制证据已登记' : '录制目录已建立',
    detail: group.recording.actionsFile || group.recording.dir,
    ref: group.recording.videoFile || undefined,
  });
}

function applyDraft(group: ComputerUseGroup, args: JsonObject, result: JsonObject): void {
  const draft = asObject(result.draft);
  group.draft = {
    draftId: asString(result.draftId),
    name: asString(args.name || draft?.name) || '电脑操作草稿',
    steps: asNumber(result.steps) || (Array.isArray(draft?.steps) ? draft.steps.length : 0),
    risky: asNumber(result.risky) || 0,
    draft,
    notes: Array.isArray(result.notes) ? result.notes.map(asString).filter(Boolean) : [],
    canPublishDirectly: false,
  };
  addEvent(group, {
    id: `${group.key}-draft`,
    kind: 'draft',
    label: '自动化草稿已生成',
    detail: `${group.draft.name} · ${group.draft.steps} 个动作`,
  });
}

function actionDetail(action: string, effect: string, args: JsonObject): string {
  const pieces = [ACTION_LABELS[action] || action];
  if (effect) pieces.push(EFFECT_LABELS[effect] || effect);
  if (action === 'type' && args.text != null) {
    const text = asString(args.text);
    pieces.push(text.length > 36 ? `${text.slice(0, 36)}…` : text);
  } else if (action === 'press_key' && Array.isArray(args.keys)) {
    pieces.push(args.keys.map(asString).join(' + '));
  } else if (action === 'set_value' && args.value != null) {
    pieces.push('填写控件值');
  } else if ((action === 'click' || action === 'click_element') && args.ref) {
    pieces.push(`控件 ${asString(args.ref).slice(0, 20)}`);
  }
  return pieces.filter(Boolean).join(' · ');
}

function verifyLabel(status: ComputerUseVerifyStatus): string {
  if (status === 'satisfied') return '已满足';
  if (status === 'unsatisfied') return '未满足';
  return '无法判定';
}

function statusLabel(status: ComputerUseStatus): string {
  switch (status) {
    case 'foreground': return '前台降级';
    case 'waiting-app': return '等待应用授权';
    case 'waiting-action': return '等待动作确认';
    case 'paused': return '用户接管 · AI 已暂停';
    case 'ended': return '已结束';
    case 'blocked': return '已停止';
    case 'failed': return '执行失败';
    default: return '后台执行';
  }
}

function finalizeGroup(group: ComputerUseGroup): ComputerUseGroup {
  if (group.phase === 'handoff') {
    group.aiPaused = true;
    if (!group.approvalRequired && !group.needsConfirmation) group.status = 'paused';
  } else if (group.phase === 'ended') {
    group.aiPaused = false;
    group.status = 'ended';
    group.screenshotUrl = '';
  } else if (group.phase === 'blocked') {
    group.status = 'blocked';
  } else if (group.approvalRequired) {
    group.status = 'waiting-app';
  } else if (group.needsConfirmation) {
    group.status = 'waiting-action';
  } else if (group.actions.some((action) => action.delivery === 'foreground' || action.escalated)) {
    group.status = 'foreground';
  } else if (group.actions.at(-1)?.status === 'failed') {
    group.status = 'failed';
  } else {
    group.status = 'running';
  }
  group.statusLabel = statusLabel(group.status);
  group.actionCount = Math.max(group.actions.length, group.actionCount || 0);
  group.currentAction = group.actions.at(-1) || group.currentAction || null;
  return group;
}

export function buildComputerUseGroups(entries: ReadonlyArray<ComputerUseToolEntry>): ComputerUseGroup[] {
  const groups = new Map<string, ComputerUseGroup>();
  const order: string[] = [];

  const ensureGroup = (key: string): ComputerUseGroup => {
    let group = groups.get(key);
    if (!group) {
      group = createGroup(key);
      groups.set(key, group);
      order.push(key);
    }
    return group;
  };

  for (const entry of entries) {
    if (!isComputerUseToolName(entry.toolName)) continue;
    const args = asObject(entry.args) || {};
    const result = parseResult(entry.resultText);
    const session = asObject(result?.session);
    const resultError = asString(result?.error);
    const target = asObject(result?.target);
    const appId = asString(result?.appId || target?.app || target?.exePath || target?.process);
    const explicitSessionId = asString(args.sessionId || session?.id);

    let groupKey = explicitSessionId;
    if (!groupKey && resultError === 'APP_APPROVAL_REQUIRED') {
      groupKey = `approval:${appId || asString(result?.displayName) || entry.id}`;
    }
    if (!groupKey && entry.toolName === 'computer_control_app_approval' && args.appId) {
      groupKey = `approval:${asString(args.appId)}`;
    }
    if (entry.toolName === 'computer_control_backend_status') continue;
    groupKey ||= entry.id;

    const group = ensureGroup(groupKey);
    applySession(group, session);
    if (session?.id) group.sessionId = asString(session.id);
    else if (explicitSessionId) group.sessionId = explicitSessionId;
    if (asString(result?.backend)) group.phase ||= 'observing';

    if (!group.window && target) {
      const win = windowOf(target);
      if (win) {
        group.window = win;
        group.appName = win.appName;
        group.windowTitle = win.title;
      }
    }

    const at = asNumber(asObject(result?.receipt)?.at)
      || asNumber(asObject(result?.observation)?.createdAt)
      || asNumber(asObject(result?.session)?.lastActivityAt);
    if (at) group.lastActivityAt = at;

    if (resultError) group.error = resultError;

    switch (entry.toolName) {
      case 'computer_control_start': {
        if (resultError === 'APP_APPROVAL_REQUIRED') {
          group.approvalRequired = true;
          group.error = asString(result?.message) || '需要先确认应用授权';
          addEvent(group, {
            id: `${entry.id}-app-approval`,
            kind: 'error',
            label: '等待应用授权',
            detail: `${asString(result?.displayName) || group.appName || '目标应用'} 尚未获准由 AI 控制`,
            status: 'waiting-app',
            at,
          });
        } else if (result?.ok !== false) {
          addEvent(group, {
            id: `${entry.id}-start`,
            kind: 'observation',
            label: '已绑定目标窗口',
            detail: group.windowTitle || group.appName,
            at,
          });
        } else {
          addEvent(group, {
            id: `${entry.id}-start-error`,
            kind: 'error',
            label: '启动控制失败',
            detail: asString(result?.message || resultError),
            status: 'failed',
            at,
          });
        }
        break;
      }
      case 'computer_control_observe': {
        const observation = asObject(result?.observation);
        const screenshot = asObject(result?.screenshot);
        const shotFile = asString(screenshot?.file);
        if (shotFile) group.screenshotUrl = screenshotUrlOf(shotFile);
        const version = asString(observation?.version || group.screenshotUrl);
        addEvent(group, {
          id: `${entry.id}-observe`,
          kind: 'observation',
          label: '已观察目标窗口',
          detail: version ? `观察版本 ${version}` : '已刷新截图与控件',
          ref: group.screenshotUrl || undefined,
          at: asNumber(observation?.createdAt) || at,
        });
        break;
      }
      case 'computer_control_act': {
        const action = asString(args.action);
        const effect = asString(args.effect);
        const receipt = asObject(result?.receipt);
        const receiptStatus = asString(receipt?.status);
        const waitingConfirmation = resultError === 'ACTION_CONFIRMATION_REQUIRED';
        const actionStatus: ComputerUseActionStatus = waitingConfirmation
          ? 'waiting-confirmation'
          : receiptStatus === 'ok'
            ? 'ok'
            : receiptStatus === 'failed'
              ? 'failed'
              : receiptStatus === 'unknown' || resultError
                ? 'unknown'
                : result
                  ? 'unknown'
                  : 'running';
        const highRisk = HIGH_RISK_EFFECTS.has(effect);
        const view: ComputerUseActionView = {
          id: entry.id,
          index: group.actions.length + 1,
          action,
          effect,
          label: ACTION_LABELS[action] || action || '电脑动作',
          status: actionStatus,
          highRisk,
          detail: actionDetail(action, effect, args),
          at: asNumber(receipt?.at) || at,
          screenshotUrl: group.screenshotUrl || undefined,
        };
        group.actions.push(view);
        if (waitingConfirmation || (highRisk && args.preapproved !== true && actionStatus !== 'ok')) {
          group.needsConfirmation = true;
        } else if (actionStatus === 'ok') {
          group.needsConfirmation = false;
          group.error = '';
        }
        if (waitingConfirmation) {
          group.error = asString(result?.message) || '该动作需要用户确认后才能执行';
        }
        addEvent(group, {
          id: `${entry.id}-action`,
          kind: 'action',
          label: `动作 ${view.index} · ${view.detail}`,
          detail: waitingConfirmation ? '等待用户确认' : resultError || undefined,
          status: actionStatus,
          at: view.at,
          ref: view.screenshotUrl,
        });
        break;
      }
      case 'computer_control_handoff': {
        const action = asString(args.action);
        group.aiPaused = action === 'take';
        group.phase = action === 'take' ? 'handoff' : 'observing';
        addEvent(group, {
          id: `${entry.id}-handoff`,
          kind: action === 'take' ? 'handoff-take' : 'handoff-return',
          label: action === 'take' ? '用户接管 · AI 已暂停' : '已交还控制',
          detail: action === 'take' ? 'AI 输入已冻结，旧观察与坐标已失效' : 'AI 恢复控制，动作前必须重新观察',
          at,
        });
        if (action === 'return') group.screenshotUrl = '';
        break;
      }
      case 'computer_control_end': {
        group.phase = 'ended';
        group.aiPaused = false;
        addEvent(group, {
          id: `${entry.id}-end`,
          kind: 'end',
          label: '控制已结束',
          detail: asNumber(result?.traceSteps) != null ? `保留 ${asNumber(result?.traceSteps)} 个轨迹步骤` : undefined,
          at,
        });
        break;
      }
      case 'computer_control_app_approval': {
        const action = asString(args.action);
        addEvent(group, {
          id: `${entry.id}-approval`,
          kind: 'observation',
          label: action === 'allow' ? '应用已授权' : action === 'revoke' ? '应用授权已撤销' : '已读取应用授权',
          detail: asString(args.displayName || args.appId),
          at,
        });
        if (action === 'allow') group.approvalRequired = false;
        break;
      }
      case 'computer_control_verify': {
        if (result) applyVerification(group, entry.id, result);
        break;
      }
      case 'computer_control_record_start': {
        applyRecording(group, result || {});
        addEvent(group, {
          id: `${entry.id}-record-start`,
          kind: 'record',
          label: '开始记录证据',
          detail: asString(result?.warning),
          at,
        });
        break;
      }
      case 'computer_control_record_stop': {
        applyRecording(group, result || {});
        break;
      }
      case 'computer_control_save_draft': {
        if (result?.ok !== false) applyDraft(group, args, result || {});
        else {
          group.error = asString(result?.message || resultError);
          addEvent(group, {
            id: `${entry.id}-draft-error`,
            kind: 'error',
            label: '草稿未生成',
            detail: group.error,
            status: 'failed',
            at,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  return order
    .map((key) => finalizeGroup(groups.get(key)!))
    .filter((group) => !(group.key.startsWith('approval:') && !group.approvalRequired && !group.sessionId));
}

export function classifyComputerUseConfirmation(
  confirmation: Pick<PendingConfirmation, 'title' | 'pages'> | null | undefined,
): 'app-approval' | 'high-risk-action' | null {
  if (!confirmation) return null;
  const pageText = (confirmation.pages || [])
    .map((page) => `${page.question || ''} ${page.description || ''}`)
    .join(' ');
  const text = `${confirmation.title || ''} ${pageText}`;
  if (/允许.{0,16}(AI|模型).{0,16}控制|控制应用|应用授权|电脑操作授权|桌面控制授权/.test(text)) {
    return 'app-approval';
  }
  const computerContext = /电脑|桌面|窗口|鼠标|键盘|AI\s*控制|辅助功能|Cua/i.test(text);
  const riskyAction = /外部发送|发送邮件|提交外部|删除|销毁|支付|购买|财务|安全设置|登录|验证码|权限变更|不可撤回|高风险/.test(text);
  if (computerContext && riskyAction) {
    return 'high-risk-action';
  }
  return null;
}

export function applyComputerUseAudit(
  groups: ReadonlyArray<ComputerUseGroup>,
  ops: ReadonlyArray<ComputerUseToolEntry | JsonObject>,
): ComputerUseGroup[] {
  const actionOps = ops
    .map((item) => asObject(item))
    .filter((item): item is JsonObject => !!item)
    .filter((item) => asString(item.action || item.op).startsWith('computer_control_act:'));
  return groups.map((group) => {
    const actions = group.actions.map((action) => {
      if (!group.sessionId) return action;
      const match = [...actionOps].reverse().find((op) => asString(asObject(op.detail)?.sessionId) === group.sessionId);
      if (!match) return action;
      const detail = asObject(match.detail) || {};
      const delivery = asString(detail.delivery);
      return {
        ...action,
        delivery: delivery === 'foreground' ? 'foreground' : delivery === 'background' ? 'background' : action.delivery,
        escalated: detail.escalated === true || action.escalated,
      } as ComputerUseActionView;
    });
    return finalizeGroup({ ...group, actions });
  });
}
