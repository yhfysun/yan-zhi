import { api } from '../../api/client';

export interface ComputerControlSessionSnapshot {
  id: string;
  deviceId: string;
  conversationId?: string;
  phase: string;
  window?: {
    id?: string;
    app?: string;
    title?: string;
    pid?: number;
  } | null;
}

export interface ComputerControlAuditRow {
  t?: number;
  op?: string;
  action?: string;
  ok?: boolean;
  detail?: Record<string, unknown>;
}

export interface ComputerBackendStatusItem {
  backend: string;
  available: boolean;
  platform?: string;
  driverVersion?: string;
  contractVersion?: string;
  capabilities?: string[];
  limitations?: string[];
  reason?: string;
  checkedAt?: number;
}

export interface ComputerBackendStatusSnapshot {
  ok?: boolean;
  choice?: string;
  selected?: string;
  activeBackend?: string;
  fallbackReason?: string;
  backends?: ComputerBackendStatusItem[];
  escalationPolicy?: {
    effects?: string[];
    mode?: string;
  };
}

export interface ComputerSaveDraftResult {
  ok: boolean;
  draftId: string;
  steps: number;
  risky?: number;
  notes?: string[];
  draft?: Record<string, unknown> | null;
  message?: string;
  error?: string;
}

export interface VoiceControlTaskSnapshot {
  id: string;
  epoch?: number;
  mode?: string;
  status?: string;
  transcript?: string;
  target?: { app?: string; title?: string; pid?: number };
  summary?: string;
  currentStep?: string;
  error?: string;
  confirmation?: { id?: string; title?: string; detail?: string; effect?: string };
  verification?: string;
  history?: Array<{ title?: string; status?: string }>;
}

export interface VoiceControlStatusSnapshot {
  enabled: boolean;
  active: VoiceControlTaskSnapshot | null;
}

function textFromToolData(data: unknown): string {
  if (typeof data === 'string') return data;
  const object = data && typeof data === 'object' && !Array.isArray(data)
    ? data as Record<string, unknown>
    : null;
  if (!object) return '';
  if (typeof object.content === 'string') return object.content;
  if (Array.isArray(object.content)) {
    return object.content
      .map((item) => {
        const block = item && typeof item === 'object' ? item as Record<string, unknown> : null;
        return block?.type === 'text' ? String(block.text || '') : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (object.type === 'text' && typeof object.text === 'string') return object.text;
  return '';
}

export function parseComputerToolData<T>(data: unknown): T {
  const text = textFromToolData(data);
  if (!text) {
    if (data && typeof data === 'object') return data as T;
    throw new Error('电脑操作工具没有返回可解析结果');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(text);
  }
}

export async function executeComputerUseTool<T>(
  name: string,
  args: Record<string, unknown> = {},
  conversationId?: string,
): Promise<T> {
  const response = await api.post<unknown>('/tools/builtin/execute', {
    name,
    args,
    ...(conversationId ? { conversationId } : {}),
  });
  if ('error' in response) throw new Error(response.error);
  return parseComputerToolData<T>(response.data);
}

export async function getComputerControlSessions(): Promise<ComputerControlSessionSnapshot[]> {
  const response = await api.get<{ sessions?: ComputerControlSessionSnapshot[] }>(
    '/plugin/computer-use/control-status',
  );
  if ('error' in response) throw new Error(response.error);
  return Array.isArray(response.data?.sessions) ? response.data.sessions : [];
}

export async function getComputerControlAudit(): Promise<ComputerControlAuditRow[]> {
  const response = await api.get<{ panic?: boolean; ops?: ComputerControlAuditRow[] }>(
    '/plugin/computer-use/audit',
  );
  if ('error' in response) throw new Error(response.error);
  return Array.isArray(response.data?.ops) ? response.data.ops : [];
}

export async function takeComputerControl(sessionId: string): Promise<void> {
  const response = await api.post<{ ok?: boolean; session?: ComputerControlSessionSnapshot }>(
    '/plugin/computer-use/control-handoff',
    { sessionId },
  );
  if ('error' in response) throw new Error(response.error);
}

export async function returnComputerControl(sessionId: string): Promise<void> {
  await executeComputerUseTool('computer_control_handoff', { sessionId, action: 'return' });
}

export async function stopComputerControl(conversationId?: string): Promise<number> {
  const response = await api.post<{ ok?: boolean; ended?: number }>(
    '/plugin/computer-use/control-end',
    conversationId ? { conversationId } : {},
  );
  if ('error' in response) throw new Error(response.error);
  return Number(response.data?.ended) || 0;
}

export async function saveComputerControlDraft(
  sessionId: string,
  name: string,
  conversationId?: string,
): Promise<ComputerSaveDraftResult> {
  return executeComputerUseTool<ComputerSaveDraftResult>(
    'computer_control_save_draft',
    { sessionId, name },
    conversationId,
  );
}

export async function getComputerBackendStatus(): Promise<ComputerBackendStatusSnapshot> {
  return executeComputerUseTool<ComputerBackendStatusSnapshot>('computer_control_backend_status');
}

export async function getVoiceControlStatus(): Promise<VoiceControlStatusSnapshot> {
  const response = await api.get<Partial<VoiceControlStatusSnapshot>>('/plugin/computer-use/voice/status');
  if ('error' in response) throw new Error(response.error);
  return {
    enabled: response.data?.enabled !== false,
    active: response.data?.active || null,
  };
}

export async function stopVoiceControlTask(taskId?: string): Promise<boolean> {
  const response = await api.post<{ stopped?: boolean }>(
    '/plugin/computer-use/voice/stop',
    taskId ? { taskId } : {},
  );
  if ('error' in response) throw new Error(response.error);
  return response.data?.stopped === true;
}
