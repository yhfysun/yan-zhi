export type VoiceControlMode = 'guide' | 'dry-run' | 'background' | 'drive';
export type VoiceTaskStatus =
  | 'observing'
  | 'planning'
  | 'acting'
  | 'awaiting-confirm'
  | 'completed'
  | 'completed-unknown'
  | 'stopped'
  | 'failed';

export interface VoicePlanAction {
  kind: 'click_element' | 'set_value' | 'type' | 'press_key' | 'scroll';
  description: string;
  effect: 'read' | 'local_write' | 'external_send' | 'destructive' | 'financial' | 'security_or_auth' | 'unknown';
  ref?: string;
  text?: string;
  value?: string;
  keys?: string[];
  deltaY?: number;
}

export interface VoicePlanStep {
  title: string;
  detail?: string;
  ref?: string;
  highlight?: VoiceGuideHighlight;
}

export interface VoiceGuideHighlight {
  /** Absolute physical desktop pixels; the desktop overlay converts to DIP. */
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  ref: string;
}

export interface VoicePlanModelResult {
  summary: string;
  steps: VoicePlanStep[];
}

export interface VoiceWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VoiceTargetWindow {
  id: string;
  app: string;
  pid?: number;
  title: string;
  rect?: VoiceWindowRect;
}

export interface VoiceUiNode {
  ref: string;
  name?: string;
  automationId?: string;
  controlType?: string;
  enabled?: boolean;
  focused?: boolean;
  depth?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  bounds?: Partial<VoiceWindowRect>;
}

export interface VoiceTask {
  id: string;
  epoch: number;
  userId: string;
  deviceId: string;
  mode: VoiceControlMode;
  status: VoiceTaskStatus;
  transcript: string;
  target?: { app: string; title: string; pid?: number };
  controlSessionId?: string;
  summary?: string;
  steps: VoicePlanStep[];
  highlight?: VoiceGuideHighlight;
  currentStep?: string;
  history: Array<{ title: string; status: 'ok' | 'failed' | 'unknown' }>;
  verification?: 'satisfied' | 'unsatisfied' | 'unknown';
  pendingConfirmation?: {
    id: string;
    title: string;
    detail: string;
    effect: VoicePlanAction['effect'];
  };
  pendingAction?: VoicePlanAction;
  errorCode?: string;
  approvalRequired?: VoiceApprovalRequired;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface VoiceApprovalRequired {
  appId: string;
  displayName: string;
  title?: string;
}

export class VoiceControlError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'VoiceControlError';
  }
}

const STOP_PHRASES = new Set([
  '停', '停下', '停一下', '停止', '停止操作', '别动', '别点了', '取消', '等等',
  'stop', 'cancel', 'wait', 'stopnow',
]);

function normalizeStopText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s,，。.!！?？、;；:：'"“”‘’()（）[\]【】]/g, '');
}

/** Conservative exact-match stop words; ambiguous compound sentences keep planning. */
export function isVoiceStopPhrase(text: string): boolean {
  return STOP_PHRASES.has(normalizeStopText(text));
}

/** High-confidence, reversible navigation commands that do not need a model round trip. */
export function parseInstantVoiceCommand(text: string): VoicePlanAction | null {
  const normalized = normalizeStopText(text)
    .replace(/^(请|帮我|麻烦|please)/, '');
  if (!normalized) return null;
  if (['向下滚动', '往下滚', '往下滚动', '下滑', 'scrolldown'].includes(normalized)) {
    return { kind: 'scroll', description: '向下滚动', effect: 'read', deltaY: -600 };
  }
  if (['向上滚动', '往上滚', '往上滚动', '上滑', 'scrollup'].includes(normalized)) {
    return { kind: 'scroll', description: '向上滚动', effect: 'read', deltaY: 600 };
  }
  if (['下一页', '下一屏', 'pagedown'].includes(normalized)) {
    return { kind: 'press_key', description: '下一页', effect: 'read', keys: ['pagedown'] };
  }
  if (['上一页', '上一屏', 'pageup'].includes(normalized)) {
    return { kind: 'press_key', description: '上一页', effect: 'read', keys: ['pageup'] };
  }
  if (['回到顶部', '顶部', '到顶部', 'gototop', 'top'].includes(normalized)) {
    return { kind: 'press_key', description: '回到顶部', effect: 'read', keys: ['home'] };
  }
  if (['到底部', '底部', '回到底部', 'gotobottom', 'bottom'].includes(normalized)) {
    return { kind: 'press_key', description: '到底部', effect: 'read', keys: ['end'] };
  }
  return null;
}

export function normalizeVoiceMode(value: unknown): VoiceControlMode | null {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'guide' || mode === 'dry-run' || mode === 'background' || mode === 'drive') return mode;
  return null;
}

export function validateVoiceTaskId(value: unknown): string | null {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{8,96}$/.test(id) ? id : null;
}

function clipText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function finiteNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function nodeRect(node: VoiceUiNode): VoiceWindowRect | null {
  const x = finiteNumber(node.x, node.bounds?.x);
  const y = finiteNumber(node.y, node.bounds?.y);
  const width = finiteNumber(node.width, node.bounds?.width);
  const height = finiteNumber(node.height, node.bounds?.height);
  if (x == null || y == null || width == null || height == null) return null;
  if (width < 2 || height < 2) return null;
  return { x, y, width, height };
}

/**
 * Planner context intentionally excludes values. Names/roles/rectangles are enough
 * for pointing and avoid forwarding typed secrets from editable controls.
 */
export function buildVoiceUiContext(nodes: VoiceUiNode[], maxChars = 14_000): string {
  const compact = (Array.isArray(nodes) ? nodes : [])
    .filter((node) => node && typeof node.ref === 'string' && node.ref)
    .map((node) => {
      const rect = nodeRect(node);
      const item: Record<string, unknown> = {
        ref: clipText(node.ref, 120),
        role: clipText(node.controlType || '', 40),
        name: clipText(node.name || node.automationId || '', 120),
      };
      if (node.automationId) item.automationId = clipText(node.automationId, 80);
      if (node.focused) item.focused = true;
      if (node.enabled === false) item.disabled = true;
      if (rect) item.rect = rect;
      return item;
    })
    .filter((item) => item.name || item.automationId || item.focused)
    .slice(0, 260);
  let text = JSON.stringify(compact);
  if (text.length <= maxChars) return text;
  while (compact.length > 40 && text.length > maxChars) {
    compact.splice(Math.floor(compact.length * 0.75));
    text = JSON.stringify(compact);
  }
  return text.slice(0, maxChars);
}

export function buildVoicePlanPrompt(input: {
  transcript: string;
  mode: VoiceControlMode;
  window: { app: string; title: string; rect?: VoiceWindowRect };
  nodes: VoiceUiNode[];
}): { system: string; user: string } {
  const system = [
    '你是言智语音电脑操控的只读规划器。',
    '你只能解释或规划，绝不能声称已经点击、输入、发送、删除或修改任何内容。',
    '请根据目标窗口截图和 UIA 控件列表回答用户。',
    '只输出一个 JSON 对象，不要 Markdown，不要代码围栏：',
    '{"summary":"一句话结论","steps":[{"title":"短步骤标题","detail":"怎么做或将要检查什么","ref":"可选，必须来自控件列表"}]}',
    'steps 最多 5 条。只有能确认目标控件时才填写 ref；不确定时省略 ref。不得编造 ref、坐标或控件。',
    '如果无法从画面或控件确定，steps 可以为空，并在 summary 中明确说需要用户提供更具体的位置。',
  ].join('\n');
  const rect = input.window.rect
    ? `目标窗口矩形(物理像素): x=${Math.round(input.window.rect.x)}, y=${Math.round(input.window.rect.y)}, width=${Math.round(input.window.rect.width)}, height=${Math.round(input.window.rect.height)}`
    : '目标窗口矩形: 未知';
  const user = [
    `模式: ${input.mode === 'guide' ? '指南（只标不点）' : '预演（只列计划，不执行）'}`,
    `用户请求: ${clipText(input.transcript, 500)}`,
    `目标窗口: ${clipText(input.window.title || input.window.app, 180)}`,
    `进程: ${clipText(input.window.app, 180)}`,
    rect,
    'UIA 控件（不含输入值）:',
    buildVoiceUiContext(input.nodes),
  ].join('\n');
  return { system, user };
}

export function resolveNodeHighlight(
  ref: string,
  nodes: VoiceUiNode[],
  window: VoiceTargetWindow,
  label: string,
): VoiceGuideHighlight | undefined {
  if (!window.rect || !ref) return undefined;
  const node = (Array.isArray(nodes) ? nodes : []).find((item) => item.ref === ref);
  const rect = node ? nodeRect(node) : null;
  if (!node || !rect) return undefined;
  const win = window.rect;
  const tolerance = 3;
  if (rect.x < win.x - tolerance || rect.y < win.y - tolerance
    || rect.x + rect.width > win.x + win.width + tolerance
    || rect.y + rect.height > win.y + win.height + tolerance) {
    return undefined;
  }
  const x = Math.max(win.x, Math.min(rect.x, win.x + win.width));
  const y = Math.max(win.y, Math.min(rect.y, win.y + win.height));
  const right = Math.max(x, Math.min(rect.x + rect.width, win.x + win.width));
  const bottom = Math.max(y, Math.min(rect.y + rect.height, win.y + win.height));
  const width = Math.round(right - x);
  const height = Math.round(bottom - y);
  if (width < 4 || height < 4) return undefined;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width,
    height,
    label: clipText(label || node.name || '目标控件', 48),
    ref,
  };
}

/**
 * Model output is untrusted. Keep bounded text, retain only refs from the current
 * observation, and resolve highlights from UIA rectangles rather than model coords.
 */
export function parseVoicePlan(
  raw: unknown,
  nodes: VoiceUiNode[],
  window: VoiceTargetWindow,
): VoicePlanModelResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const summary = clipText(source.summary, 600);
  const knownRefs = new Set(
    (Array.isArray(nodes) ? nodes : []).map((node) => String(node?.ref || '')).filter(Boolean),
  );
  const rawSteps = Array.isArray(source.steps) ? source.steps.slice(0, 5) : [];
  const steps: VoicePlanStep[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== 'object') continue;
    const step = item as Record<string, unknown>;
    const title = clipText(step.title, 120);
    if (!title) continue;
    const detail = clipText(step.detail, 360);
    const ref = typeof step.ref === 'string' && knownRefs.has(step.ref) ? step.ref : undefined;
    const highlight = ref ? resolveNodeHighlight(ref, nodes, window, title) : undefined;
    steps.push({
      title,
      ...(detail ? { detail } : {}),
      ...(ref ? { ref } : {}),
      ...(highlight ? { highlight } : {}),
    });
  }
  if (!summary && steps.length === 0) return null;
  return {
    summary: summary || (steps.length ? `已整理 ${steps.length} 个只读步骤。` : '暂时无法确定具体操作位置。'),
    steps,
  };
}

const RISK_WORDS: Array<{ effect: VoicePlanAction['effect']; pattern: RegExp }> = [
  { effect: 'financial', pattern: /支付|付款|购买|下单|转账|充值|pay\b|purchase|checkout/i },
  { effect: 'destructive', pattern: /删除|清空|移除|覆盖|格式化|卸载|delete|remove|erase|format/i },
  { effect: 'external_send', pattern: /发送|提交|发布|分享|邮寄|send|submit|publish|share/i },
  { effect: 'security_or_auth', pattern: /登录|密码|验证码|凭据|授权|签名|login|password|credential|authorize|sign/i },
];

export function inferVoiceActionEffect(
  effect: unknown,
  action: { description?: string; text?: string; value?: string },
  targetNode?: VoiceUiNode,
): VoicePlanAction['effect'] {
  const allowed: VoicePlanAction['effect'][] = [
    'read', 'local_write', 'external_send', 'destructive', 'financial', 'security_or_auth', 'unknown',
  ];
  const declared = allowed.includes(effect as VoicePlanAction['effect'])
    ? effect as VoicePlanAction['effect']
    : 'unknown';
  const haystack = `${action.description || ''} ${action.text || ''} ${action.value || ''} ${targetNode?.name || ''}`;
  for (const rule of RISK_WORDS) {
    if (rule.pattern.test(haystack)) return rule.effect;
  }
  return declared;
}

/** Validate one executable planner action against the current observation. */
export function parseVoiceAction(raw: unknown, nodes: VoiceUiNode[]): VoicePlanAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const kind = String(source.kind || '').trim();
  const allowedKinds: VoicePlanAction['kind'][] = ['click_element', 'set_value', 'type', 'press_key', 'scroll'];
  if (!allowedKinds.includes(kind as VoicePlanAction['kind'])) return null;
  const known = new Map((Array.isArray(nodes) ? nodes : []).map((node) => [String(node.ref || ''), node]));
  const ref = typeof source.ref === 'string' && known.has(source.ref) ? source.ref : undefined;
  if (['click_element', 'set_value'].includes(kind) && !ref) return null;
  const description = clipText(source.description, 180) || '执行界面操作';
  const text = source.text == null ? undefined : clipText(source.text, 1000);
  const value = source.value == null ? undefined : clipText(source.value, 1000);
  if (kind === 'type' && !text) return null;
  if (kind === 'set_value' && value == null) return null;
  const keys = Array.isArray(source.keys) ? source.keys.map((key) => clipText(key, 24)).filter(Boolean).slice(0, 4) : undefined;
  if (kind === 'press_key' && !keys?.length) return null;
  const deltaY = Number(source.deltaY);
  if (kind === 'scroll' && !Number.isFinite(deltaY)) return null;
  const effect = inferVoiceActionEffect(source.effect, { description, text, value }, ref ? known.get(ref) : undefined);
  return {
    kind: kind as VoicePlanAction['kind'],
    description,
    effect,
    ...(ref ? { ref } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(keys?.length ? { keys } : {}),
    ...(kind === 'scroll' ? { deltaY: Math.max(-2400, Math.min(2400, Math.round(deltaY))) } : {}),
  };
}

export function requiresUiConfirmation(effect: VoicePlanAction['effect']): boolean {
  return effect !== 'read' && effect !== 'local_write';
}

export function buildVoiceActionResultPrompt(input: {
  transcript: string;
  history: Array<{ title: string; status: string }>;
  nodes: VoiceUiNode[];
}): { system: string; user: string } {
  const system = [
    '你是言智语音电脑操控的执行规划器。每次只决定下一步。',
    '只输出 JSON：{"state":"continue|done|blocked","summary":"当前进度","action":{"kind":"click_element|set_value|type|press_key|scroll","description":"动作","effect":"read|local_write|external_send|destructive|financial|security_or_auth|unknown","ref":"可选","text":"可选","value":"可选","keys":["可选"],"deltaY":0},"verify":[]}',
    'click_element/set_value 的 ref 必须来自当前控件列表。不能编造 ref。',
    '如果需要发送、删除、支付、登录或修改安全设置，effect 必须如实标成 external_send/destructive/financial/security_or_auth。',
    '完成时 state=done，并尽量给出 1~4 个现有 verify 谓词；不确定就留空。无法继续时 state=blocked。',
  ].join('\n');
  const user = [
    `目标: ${clipText(input.transcript, 500)}`,
    `已执行: ${JSON.stringify(input.history.slice(-8))}`,
    '当前控件（不含输入值）:',
    buildVoiceUiContext(input.nodes),
  ].join('\n');
  return { system, user };
}

export function parseVoiceActionDecision(
  raw: unknown,
  nodes: VoiceUiNode[],
): {
  state: 'continue' | 'done' | 'blocked';
  summary: string;
  action?: VoicePlanAction;
  verify?: unknown[];
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const nextState = String(source.state || '').toLowerCase();
  if (!['continue', 'done', 'blocked'].includes(nextState)) return null;
  const summary = clipText(source.summary, 500);
  const action = nextState === 'continue' ? parseVoiceAction(source.action, nodes) : undefined;
  if (nextState === 'continue' && !action) return null;
  return {
    state: nextState as 'continue' | 'done' | 'blocked',
    summary,
    ...(action ? { action } : {}),
    ...(Array.isArray(source.verify) ? { verify: source.verify.slice(0, 8) } : {}),
  };
}
