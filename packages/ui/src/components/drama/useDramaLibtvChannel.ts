/**
 * LibTV 融合 · 前端通道 composable。
 *
 * 职责：
 * 1. 内置 LibTV 连接器的授权状态与一键 OAuth（不把连接藏进设置深处）；
 * 2. 通过 POST /tools/builtin/execute 走 drama_project 的生产 op
 *    （production_confirm / external_render_* / review_evidence / batch_plan / cost_report），
 *    复用服务端已有工具实现，前端不做第二份业务逻辑。
 *
 * 安全：Token 由服务端加密持有，本文件只接触 ok/错误消息，绝不读取或存储凭证；
 * 外部任务返回的临时签名 URL 不写入项目 JSON，由服务端 external_render_complete 下载落盘。
 */
import { computed, ref } from 'vue';
import { api } from '../../api/client';
import type { DramaProductionConfirmPlan, DramaExternalBatchPlanItem, DramaExternalCostReport } from '@yan-zhi/shared';

export const LIBTV_CONNECTOR_ID = 'builtin-libtv';
/** 与 LIBTV_CONNECTOR_TEMPLATE.url 一致：连接行按 URL 匹配，避免重复建行。 */
export const LIBTV_CONNECTOR_URL = 'https://mcp.liblib.tv/mcp';

export interface LibtvConnectionState {
  status: 'unknown' | 'connected' | 'disconnected' | 'authorizing';
  detail: string;
}

export interface DramaEngineProbeState {
  engine: 'libtv' | 'happywan';
  status: 'not_installed' | 'not_connected' | 'needs_auth' | 'installed' | 'ready' | 'error';
  detail: string;
  guidance: string[];
  version?: string;
  loggedIn?: boolean;
  serverId?: string;
}

interface BuiltinExecResult {
  ok?: boolean;
  error?: string;
  message?: string;
  blocked?: boolean;
  issues?: Array<{ code: string; message: string; referenceId?: string }>;
  removableReferenceIds?: string[];
  [key: string]: unknown;
}

interface BuiltinExecEnvelope {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
  result?: unknown;
  [key: string]: unknown;
}

/** external_render_submit 被模型契约阻断时服务端返回的结构化错误。 */
export class DramaExternalRenderBlocked extends Error {
  readonly issues: Array<{ code: string; message: string; referenceId?: string }>;
  readonly removableReferenceIds: string[];
  constructor(message: string, issues: Array<{ code: string; message: string; referenceId?: string }>, removable: string[]) {
    super(message);
    this.name = 'DramaExternalRenderBlocked';
    this.issues = issues;
    this.removableReferenceIds = removable;
  }
}

/** 通道实例类型：由外壳创建后经 props 透传给提案/镜头工作面，避免多处重复建通道。 */
export type DramaLibtvChannel = ReturnType<typeof useDramaLibtvChannel>;

export function useDramaLibtvChannel() {
  const connection = ref<LibtvConnectionState>({ status: 'unknown', detail: '正在查询 LibTV 连接状态…' });
  const happywan = ref<DramaEngineProbeState>({
    engine: 'happywan',
    status: 'error',
    detail: '正在检测 HappyWan CLI…',
    guidance: [],
  });
  const lastError = ref('');

  const serverId = ref(LIBTV_CONNECTOR_ID);

  /**
   * OAuth 端点按用户自己的 mcp_server 行鉴权：先按模板 URL 找既有连接，
   * 没有就用内置模板一键建行（用户不用填地址与鉴权参数）。
   */
  async function ensureLibtvServer(): Promise<string> {
    const list = await api.get<Array<{ id: string; url?: string | null }>>('/mcp-servers');
    if ('error' in list) throw new Error(list.error || '连接列表读取失败');
    const existing = (list.data || []).find((item) => item.url === LIBTV_CONNECTOR_URL);
    if (existing) {
      serverId.value = existing.id;
      return existing.id;
    }
    const created = await api.post<{ id?: string }>('/mcp-servers', {
      name: 'LibTV',
      transport: 'http',
      url: LIBTV_CONNECTOR_URL,
      autoConnect: false,
    });
    if ('error' in created || !created.data?.id) {
      throw new Error(('error' in created && created.error) || 'LibTV 连接创建失败');
    }
    serverId.value = created.data.id;
    return created.data.id;
  }

  async function refreshConnection(): Promise<void> {
    try {
      await ensureLibtvServer();
    } catch (error) {
      connection.value = {
        status: 'unknown',
        detail: error instanceof Error ? error.message : 'LibTV 连接状态查询失败，可稍后重试。',
      };
      return;
    }
    const r = await api.get<{ status?: string; message?: string }>(
      `/mcp-servers/${serverId.value}/oauth/status`,
    );
    if ('error' in r) {
      connection.value = { status: 'unknown', detail: 'LibTV 连接状态查询失败，可稍后重试。' };
      return;
    }
    const status = String(r.data.status || '');
    if (status === 'authorized') {
      connection.value = { status: 'connected', detail: 'LibTV 已授权，模型能力运行时动态发现。' };
    } else if (status === 'expired' || status === 'reauthorization_required' || status === 'revoked') {
      connection.value = { status: 'disconnected', detail: r.data.message || '授权不可用，需要重新授权。' };
    } else {
      connection.value = { status: 'disconnected', detail: r.data.message || '未连接。LibTV 是可选执行引擎，需完成 OAuth 授权后使用。' };
    }
  }

  /** 一键授权：向服务端拿授权 URL，新窗口打开（回调由服务端处理）。 */
  async function startAuthorization(): Promise<boolean> {
    try {
      await ensureLibtvServer();
    } catch (error) {
      connection.value = {
        status: 'disconnected',
        detail: error instanceof Error ? error.message : 'LibTV 连接创建失败。',
      };
      return false;
    }
    connection.value = { status: 'authorizing', detail: '已打开授权窗口，完成后自动回连。' };
    const r = await api.post<{ authorizationUrl?: string }>(
      `/mcp-servers/${serverId.value}/oauth/start`,
      {},
    );
    if ('error' in r || !r.data?.authorizationUrl) {
      connection.value = { status: 'disconnected', detail: ('error' in r && r.error) || '授权发起失败，请稍后重试。' };
      return false;
    }
    window.open(r.data.authorizationUrl, '_blank', 'noopener');
    return true;
  }

  async function revokeAuthorization(): Promise<void> {
    await api.post(`/mcp-servers/${serverId.value}/oauth/revoke`, {});
    await refreshConnection();
  }

  /**
   * drama_project 通用通道。失败时抛出：
   * · blocked：生成前模型契约校验不过（含 issues / removableReferenceIds）；
   * · 其他：服务端 fail 消息。
   */
  async function callDramaProject<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    const r = await api.post<BuiltinExecEnvelope>(
      '/tools/builtin/execute',
      { name: 'drama_project', args },
    );
    if ('error' in r) throw new Error(r.error || 'drama_project 调用失败');
    const envelope = r.data || {};
    const contentText = Array.isArray(envelope.content)
      ? envelope.content.map((item) => item.text || '').filter(Boolean).join('\n')
      : '';
    const parsedContent = contentText ? safeParse(contentText) : null;
    const rawPayload = typeof envelope.result === 'string'
      ? (safeParse(envelope.result) || envelope.result)
      : (envelope.result ?? parsedContent ?? contentText ?? envelope);
    const payload = (typeof rawPayload === 'string'
      ? { message: rawPayload }
      : rawPayload) as BuiltinExecResult | null;
    if (!payload) throw new Error('drama_project 返回为空');
    if (payload.blocked) {
      throw new DramaExternalRenderBlocked(
        String(payload.message || '生成被模型契约阻断'),
        payload.issues || [],
        payload.removableReferenceIds || [],
      );
    }
    if (envelope.isError || payload.ok === false || payload.error) {
      const error = new Error(String(payload.error || payload.message || contentText || 'drama_project 执行失败')) as Error & {
        code?: string;
        outcomeUnknown?: boolean;
        traceId?: string;
        paywallUrl?: string;
        recovery?: unknown;
      };
      if (typeof payload.code === 'string') error.code = payload.code;
      if (typeof payload.outcomeUnknown === 'boolean') error.outcomeUnknown = payload.outcomeUnknown;
      if (typeof payload.traceId === 'string') error.traceId = payload.traceId;
      if (typeof payload.paywallUrl === 'string') error.paywallUrl = payload.paywallUrl;
      if (payload.recovery !== undefined) error.recovery = payload.recovery;
      throw error;
    }
    lastError.value = '';
    return payload as T;
  }

  function fetchConfirmPlan(args: Record<string, unknown>): Promise<{ plan: DramaProductionConfirmPlan }> {
    return callDramaProject<{ plan: DramaProductionConfirmPlan }>({ op: 'production_confirm', ...args });
  }

  function submitExternalRender(args: Record<string, unknown>): Promise<{ task?: Record<string, unknown>; resumed?: boolean }> {
    return callDramaProject({ op: 'external_render_submit', ...args });
  }

  function dispatchExternalRender(args: Record<string, unknown>): Promise<{
    task?: Record<string, unknown>;
    resumed?: boolean;
    dispatched?: boolean;
    provider?: Record<string, unknown>;
    project?: Record<string, unknown>;
  }> {
    return callDramaProject({ op: 'external_render_dispatch', ...args });
  }

  function refreshExternalRender(args: Record<string, unknown>): Promise<{
    refreshed?: number;
    completed?: number;
    errors?: string[];
    project?: Record<string, unknown>;
  }> {
    return callDramaProject({ op: 'external_render_refresh', ...args });
  }

  function reviewEvidence(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    return callDramaProject({ op: 'review_evidence', reviewer: 'user', ...args });
  }

  function fetchBatchPlan(args: Record<string, unknown>): Promise<{ items?: DramaExternalBatchPlanItem[] }> {
    return callDramaProject({ op: 'batch_plan', ...args });
  }

  function fetchCostReport(projectId: string): Promise<{ report: DramaExternalCostReport }> {
    return callDramaProject({ op: 'cost_report', projectId });
  }

  // ===== P2（方案 §9 P2）：多模型对比 / 变体矩阵 / 时间窗编辑 / 项目同步 / 批量队列 =====
  // 复用 callDramaProject 通用通道，前端不写第二份业务规则，服务端仍是权威。
  function modelCompare<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    return callDramaProject<T>({ op: 'model_compare', ...args });
  }

  function shotEdit<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    return callDramaProject<T>({ op: 'shot_edit', ...args });
  }

  function variantMatrix<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    return callDramaProject<T>({ op: 'variant_matrix', ...args });
  }

  function projectSync<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    return callDramaProject<T>({ op: 'project_sync', ...args });
  }

  function batchQueue<T = Record<string, unknown>>(args: Record<string, unknown>): Promise<T> {
    return callDramaProject<T>({ op: 'batch_queue', ...args });
  }

  /**
   * P2 多模型对比：经连接器通用通道调 search_models 动态发现模型能力。
   * 不写死任何模型名；返回结构由 normalizeDiscoveredModels 宽松归一。
   */
  async function searchModels(): Promise<unknown> {
    await ensureLibtvServer();
    const r = await api.post<{ result?: string; msg?: string }>(
      `/mcp-servers/${serverId.value}/call`,
      { toolName: 'search_models', args: {} },
    );
    if ('error' in r) throw new Error(r.error || 'search_models 调用失败');
    if (r.data && r.data.result !== undefined) return safeParse(String(r.data.result));
    throw new Error(r.data?.msg || 'search_models 返回为空');
  }

  async function refreshHappywanStatus(): Promise<DramaEngineProbeState> {
    try {
      const result = await callDramaProject<{ engines?: Record<string, DramaEngineProbeState> }>({
        op: 'engine_status',
        engine: 'happywan',
      });
      const next = result.engines?.happywan;
      if (!next) throw new Error('HappyWan 状态返回为空');
      happywan.value = next;
      return next;
    } catch (error) {
      const next: DramaEngineProbeState = {
        engine: 'happywan',
        status: 'error',
        detail: error instanceof Error ? error.message : 'HappyWan CLI 检测失败',
        guidance: ['可在终端运行 happywan --version 与 happywan whoami --json 排查。'],
      };
      happywan.value = next;
      return next;
    }
  }

  async function discoverEngineModels(
    engine: 'libtv' | 'happywan',
    available = false,
  ): Promise<unknown[]> {
    const result = await callDramaProject<{ models?: unknown[] }>({
      op: 'engine_models',
      engine,
      ...(available ? { available: true } : {}),
    });
    return Array.isArray(result.models) ? result.models : [];
  }

  const isConnected = computed(() => connection.value.status === 'connected');

  return {
    connection,
    isConnected,
    happywan,
    lastError,
    refreshConnection,
    refreshHappywanStatus,
    startAuthorization,
    revokeAuthorization,
    callDramaProject,
    fetchConfirmPlan,
    submitExternalRender,
    dispatchExternalRender,
    refreshExternalRender,
    reviewEvidence,
    fetchBatchPlan,
    fetchCostReport,
    modelCompare,
    shotEdit,
    variantMatrix,
    projectSync,
    batchQueue,
    searchModels,
    discoverEngineModels,
  };
}

function safeParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
