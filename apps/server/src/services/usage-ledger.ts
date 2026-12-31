/**
 * 费用账本（2026-10-17）—— 会话累计 + 逐次明细的**唯一写入口**。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ★★★ 两条铁律
 *
 * ① **累加必须是原子的**（`INSERT ... ON CONFLICT DO UPDATE SET cost = cost + excluded.cost`）。
 *    不要"先读再写"：多端/多任务并发操作同一会话时会**丢账**。
 *    丢账的表现是"金额偶尔变少"，极难复现。
 *
 * ② **判定读库，不读内存**。见 `conversation_usage` 建表注释：内存累计会在进程重启后归零，
 *    让阈值被绕过。本模块提供 `getConversationUsage()` 作为判定的**唯一事实来源**。
 *
 * ---
 * ## 明细表 `usage_event` 为什么要有 `price_snapshot_json`
 *
 * 平台/模型被删、或用户改了单价之后，历史费用就**无法解释**了
 * （"为什么这条调用是 ¥0.8？现在这个模型明明是 ¥0.2"）。
 * 每次调用把**当时的单价快照**存下来，历史才经得起追问。
 */

import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  UPSERT_CONVERSATION_USAGE,
  INSERT_USAGE_EVENT,
  UPDATE_NOTICE_STATE,
  SET_NOTICE_MUTE,
} from '../usage-ledger-sql.js';
import {
  addUsageDetail,
  emptyUsageDetail,
  normalizePricing,
  computeCost,
  computeMediaCost,
  resolvePresetPricing,
  maybeNoticeCost,
  DEFAULT_COST_BUDGET,
  DEFAULT_TASK_BUDGET,
  type TaskBudgetConfig,
  estimateTokens,
  isMissingUsage,
  type TokenUsageDetail,
  type ModelPricing,
  type CostBudgetConfig,
  type CostNoticeState,
} from '@yan-zhi/shared';
import { normalizeRequestMonitorFields } from './request-log-fields.js';
import { recordQuotaUsage } from '../enterprise/quota.js';

/** 明细里的调用来源（与方案 §3.1 口径一致） */
export type UsageSource = 'main' | 'sub_agent' | 'summary' | 'judge' | 'probe' | 'gateway' | 'external_cli';

/** 计费种类：`token` 按 token；`image` 按张；`video` 按秒。 */
export type UsageKind = 'token' | 'image' | 'video' | 'audio';

export interface RecordUsageInput {
  conversationId: string;
  taskId?: string;
  agentJobId?: string;
  agentRunId?: string;
  userId?: string;
  platformId?: string;
  modelId?: string;
  source: UsageSource;
  kind?: UsageKind;
  units?: number;
  detail?: TokenUsageDetail;
  pricing?: ModelPricing | undefined;
  /** 汇率（美元平台用）；不传走默认 */
  usdToCny?: number;
  estimated?: boolean;
  /** 请求监控埋点：首字延迟 ms / HTTP 状态码 / 来源应用 / 总耗时 ms */
  firstTokenMs?: number | null;
  statusCode?: number | null;
  app?: string | null;
  latencyMs?: number | null;
}

export interface ConversationUsage {
  conversationId: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costCny: number;
  unpricedCalls: number;
  costNoticedUnits: number;
  costWarnedAt: number;
  /** 「本会话不再提醒」（2026-12-31）：true = 本会话提醒彻底静默（记账照旧） */
  costNoticeMuted: boolean;
}

/**
 * 解析模型单价 —— **唯一实现**（用户配置优先，否则内置参考价）。
 *
 * ★ 为什么内置价必须存在：计价对"未配价"的处置是 `unpriced:true, cny=0`。
 *   若只有用户配置而没有内置价 ⇒ 所有模型都是"未知" ⇒ **费用恒 ¥0 ⇒ 阈值永不触发**。
 */
export function resolveModelPricing(modelId: string, rawPricing?: unknown): ModelPricing | undefined {
  const manual = normalizePricing(rawPricing);
  if (manual && manual.configured) return manual;
  const preset = resolvePresetPricing(modelId);
  return preset?.pricing;
}

/**
 * ★ 估算兜底的**唯一实现**（坑 #13，2026-10-18 收口）：上游没给 usage（或 usage 全 0
 *   且响应非空）= **没给**，不是"免费"。按内容估算并标 `estimated`。
 *
 * 此前这份逻辑只活在 `llm-task-manager.recordTaskUsage` 里；probe（llm-proxy）与
 * 手动压缩（compressConversationNow）也要记账后，再各抄一份必然漂移 ⇒ 收口到这里。
 */
export function estimateUsageDetail(o: { inputText?: string; outputText?: string }): TokenUsageDetail {
  const inputText = o.inputText || '';
  const outputText = o.outputText || '';
  return {
    inputTokens: inputText ? estimateTokens(inputText) : 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: estimateTokens(outputText),
    estimated: true,
  };
}

/** 从 `model` 表取用户手配的原始 pricing（用户行优先，回落平台级种子行；都没有 ⇒ undefined） */
export function loadModelPricingRaw(
  userId: string | undefined,
  platformId: string | undefined,
  modelId: string | undefined,
): unknown {
  if (!platformId || !modelId) return undefined;
  const row = (userId
    ? db.prepare(
        'SELECT pricing_json FROM model WHERE platform_id = ? AND model_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1',
      ).get(platformId, modelId, userId)
    : undefined)
    || db.prepare(
      'SELECT pricing_json FROM model WHERE platform_id = ? AND model_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(platformId, modelId);
  const raw = (row as any)?.pricing_json;
  return raw ? (() => { try { return JSON.parse(raw); } catch { return undefined; } })() : undefined;
}

/**
 * 记一笔**无任务上下文**的调用（2026-10-18）：probe（llm-proxy 转发的非流式测试请求）
 * 与手动压缩（`compressConversationNow`）没有 LlmTask，走不了 `recordTaskUsage`。
 *
 * ★ 与 recordTaskUsage 同一套语义：估算兜底（`estimateUsageDetail`）、单价解析
 *   （用户手配 > 内置参考价）、汇率按调用当时 —— 差别只在没有 task 可累加内存量。
 * ★ probe 的 `conversationId` 是 `''`（无会话）：明细进账本（对账完整），
 *   会话账单按会话查所以不显示它 —— 这是刻意的，别"顺手"把它挂到某个会话上。
 */
export function recordStandaloneUsage(input: {
  conversationId: string;
  agentJobId?: string;
  agentRunId?: string;
  userId?: string;
  platformId?: string;
  modelId?: string;
  source: UsageSource;
  detail?: TokenUsageDetail | undefined;
  /** detail 缺失时的估算原文 */
  inputText?: string;
  outputText?: string;
  firstTokenMs?: number | null;
  statusCode?: number | null;
  app?: string | null;
  latencyMs?: number | null;
}): { costCny: number; unpriced: boolean } {
  try {
    let d = input.detail;
    let estimated = false;
    if (!d || isMissingUsage(d)) {
      d = estimateUsageDetail({ inputText: input.inputText, outputText: input.outputText });
      estimated = true;
    }
    const { costCny, unpriced } = recordUsage({
      conversationId: input.conversationId,
      agentJobId: input.agentJobId,
      agentRunId: input.agentRunId,
      userId: input.userId,
      platformId: input.platformId,
      modelId: input.modelId,
      source: input.source,
      detail: d,
      pricing: resolveModelPricing(input.modelId || '', loadModelPricingRaw(input.userId, input.platformId, input.modelId)),
      usdToCny: getCostBudgetConfig().usdToCny,
      estimated,
      firstTokenMs: input.firstTokenMs,
      statusCode: input.statusCode,
      app: input.app,
      latencyMs: input.latencyMs,
    });
    return { costCny, unpriced };
  } catch {
    // 记账失败绝不影响调用方（probe 测试 / 手动压缩照常返回）
    return { costCny: 0, unpriced: true };
  }
}

/**
 * 记一次调用。
 *
 * ★ 调用方**只在一次调用结束后调用一次**：流式路径里 `usage` 会在多个 chunk 重复出现，
 *   在循环里逐 chunk 记会**重复计费**（金额翻倍且不报错）。
 */
export function recordUsage(input: RecordUsageInput): { costCny: number; unpriced: boolean; usageEventId: string } {
  const detail = input.detail || emptyUsageDetail(true);
  const kind = input.kind || 'token';
  let costCny = 0;
  let unpriced = false;

  if (kind === 'token') {
    const r = computeCost(detail, input.pricing, { usdToCny: input.usdToCny });
    costCny = r.cny;
    unpriced = r.unpriced;
  } else {
    const units = kind === 'image'
      ? { count: Math.max(0, Number(input.units) || 0) }
      : kind === 'video'
        ? { seconds: Math.max(0, Number(input.units) || 0) }
        : { count: 0, seconds: 0 };
    const r = computeMediaCost(input.pricing, units, { usdToCny: input.usdToCny });
    costCny = r.cny;
    unpriced = r.unpriced;
  }

  const now = Date.now();
  const id = randomUUID();
  const monitor = normalizeRequestMonitorFields({
    firstTokenMs: input.firstTokenMs,
    statusCode: input.statusCode === undefined ? 200 : input.statusCode,
    app: input.app === undefined ? '言智' : input.app,
    latencyMs: input.latencyMs,
  });

  db.prepare(INSERT_USAGE_EVENT).run(
    id,
    input.conversationId,
    input.taskId || null,
    input.userId || 'guest',
    input.platformId || null,
    input.modelId || null,
    input.source,
    kind,
    kind === 'token' ? null : (input.units ?? null),
    detail.inputTokens || 0,
    detail.cacheReadTokens || 0,
    detail.cacheWriteTokens || 0,
    detail.outputTokens || 0,
    costCny,
    input.pricing ? JSON.stringify(input.pricing) : null,
    input.estimated || detail.estimated ? 1 : 0,
    monitor.firstTokenMs,
    monitor.statusCode,
    monitor.app,
    monitor.latencyMs,
    now,
  );
  if (input.agentJobId || input.agentRunId) {
    db.prepare('UPDATE usage_event SET agent_job_id = ?, agent_run_id = ? WHERE id = ?').run(
      input.agentJobId || null,
      input.agentRunId || null,
      id,
    );
  }

  // ★ 原子累加：不读改写（并发安全）
  db.prepare(UPSERT_CONVERSATION_USAGE).run(
    input.conversationId,
    input.userId || 'guest',
    detail.inputTokens || 0,
    detail.cacheReadTokens || 0,
    detail.cacheWriteTokens || 0,
    detail.outputTokens || 0,
    costCny,
    unpriced ? 1 : 0,
    now,
  );

  // 企业周期额度是旁路账本：失败不能影响模型调用与主费用账本。
  try {
    recordQuotaUsage(input.userId, costCny, {
      type: 'usage_event',
      id,
      note: `${input.source}:${input.modelId || input.platformId || 'unknown'}`,
    });
  } catch {
    /* 额度旁路失败不影响主流程 */
  }

  return { costCny, unpriced, usageEventId: id };
}

function rowToUsage(row: any): ConversationUsage | undefined {
  if (!row) return undefined;
  return {
    conversationId: row.conversation_id,
    inputTokens: Number(row.input_tokens) || 0,
    cacheReadTokens: Number(row.cache_read_tokens) || 0,
    cacheWriteTokens: Number(row.cache_write_tokens) || 0,
    outputTokens: Number(row.output_tokens) || 0,
    costCny: Number(row.cost_cny) || 0,
    unpricedCalls: Number(row.unpriced_calls) || 0,
    costNoticedUnits: Number(row.cost_noticed_units) || 0,
    costWarnedAt: Number(row.cost_warned_at) || 0,
    /** 「本会话不再提醒」（2026-12-31）：true = 本会话提醒彻底静默（记账照旧） */
    costNoticeMuted: Number(row.cost_notice_muted) > 0,
  };
}

/** 读会话累计（**阈值判定的唯一事实来源**） */
export function getConversationUsage(conversationId: string): ConversationUsage | undefined {
  const row = db.prepare('SELECT * FROM conversation_usage WHERE conversation_id = ?').get(conversationId) as any;
  return rowToUsage(row);
}

/** 读提醒去重状态（落库值；勿放内存） */
export function getNoticeState(conversationId: string): CostNoticeState {
  const u = getConversationUsage(conversationId);
  return { noticedUnits: u?.costNoticedUnits || 0, warned: (u?.costWarnedAt || 0) > 0 };
}

/** 写回提醒去重状态 */
export function saveNoticeState(conversationId: string, next: CostNoticeState): void {
  const now = Date.now();
  db.prepare(UPDATE_NOTICE_STATE).run(conversationId, now, next.noticedUnits, next.warned ? now : 0);
}

/** 「本会话不再提醒」（2026-12-31）：静默标记落库，持久（刷新/换端/重启都不再弹） */
export function setConversationNoticeMuted(conversationId: string, muted: boolean): void {
  db.prepare(SET_NOTICE_MUTE).run(conversationId, Date.now(), muted ? 1 : 0);
}

/**
 * 判定「本次要不要提醒」并**顺手写回去重状态**。
 *
 * ★ 判定前**现读**配置（与 `liveMaxSteps()` 同口径）：用户在设置里调低阈值应当立即生效，
 *   若把配置在任务创建时快照，用户会以为"改了没反应"。
 */
export function checkAndSaveNotice(
  conversationId: string,
  cfg: CostBudgetConfig | undefined,
): ReturnType<typeof maybeNoticeCost> {
  const usage = getConversationUsage(conversationId);
  // 「本会话不再提醒」⇒ 静默（去重状态原样返回，不写库；记账不受影响）
  if (usage?.costNoticeMuted) {
    return { kind: null, next: getNoticeState(conversationId), units: usage.costNoticedUnits };
  }
  const used = usage?.costCny || 0;
  const state = getNoticeState(conversationId);
  const r = maybeNoticeCost(used, cfg, state);
  // 只有状态真的变了才写库（避免每轮无条件 UPDATE）
  if (r.next.noticedUnits !== state.noticedUnits || r.next.warned !== state.warned) {
    saveNoticeState(conversationId, r.next);
  }
  return r;
}

/** 会话明细（对账 / 报表用） */
export function listUsageEvents(conversationId: string, limit = 200): any[] {
  return db
    .prepare('SELECT * FROM usage_event WHERE conversation_id = ? ORDER BY created_at ASC LIMIT ?')
    .all(conversationId, limit) as any[];
}

/** 读取预算配置（`app_config` key `cost_budget`），缺失时给默认值 */
export function getCostBudgetConfig(): CostBudgetConfig {
  try {
    const row = db.prepare("SELECT value FROM app_config WHERE key = 'cost_budget'").get() as any;
    if (row?.value) {
      const v = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
      return { ...DEFAULT_COST_BUDGET, ...(v || {}) };
    }
  } catch {
    // 表未建 / JSON 坏 ⇒ 回落默认（默认 hardStopCny=0 ⇒ 永不停，符合 D4）
  }
  return { ...DEFAULT_COST_BUDGET };
}

/** 读取全局任务预算自动停配置（`app_config` key `task_budget`），缺失回落默认（默认不自动停） */
export function getTaskBudgetConfig(): TaskBudgetConfig {
  try {
    const row = db.prepare("SELECT value FROM app_config WHERE key = 'task_budget'").get() as any;
    if (row?.value) {
      const v = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
      return { ...DEFAULT_TASK_BUDGET, ...(v || {}) };
    }
  } catch {
    // 表未建 / JSON 坏 ⇒ 回落默认（autoStop=false ⇒ 不自动停）
  }
  return { ...DEFAULT_TASK_BUDGET };
}

/** 汇总明细（供"花费构成"展示） */
export function summarizeByModel(conversationId: string): Array<{ label: string; cny: number }> {
  const rows = db
    .prepare(
      `SELECT COALESCE(model_id, '(未知模型)') AS model_id, SUM(COALESCE(cost_cny, 0)) AS cny
       FROM usage_event WHERE conversation_id = ? GROUP BY model_id ORDER BY cny DESC`,
    )
    .all(conversationId) as any[];
  return rows.map((r) => ({ label: String(r.model_id), cny: Number(r.cny) || 0 }));
}

/** 按来源汇总（主循环 / 子智能体 / 总结 / 自评 —— 对账时能看出钱花在哪一环） */
export function summarizeBySource(conversationId: string): Array<{ source: string; cny: number; calls: number }> {
  const rows = db
    .prepare(
      `SELECT source, SUM(COALESCE(cost_cny, 0)) AS cny, COUNT(*) AS calls
       FROM usage_event WHERE conversation_id = ? GROUP BY source ORDER BY cny DESC`,
    )
    .all(conversationId) as any[];
  return rows.map((r) => ({ source: String(r.source), cny: Number(r.cny) || 0, calls: Number(r.calls) || 0 }));
}
