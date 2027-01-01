/**
 * 费用预算与账单查询（2026-10-17 方案 §3.5.1 / §3.4 的 HTTP 面）。
 *
 * 两个端点：
 *   GET/PUT /api/cost-budget            —— 全局预算配置（设置 → 通用「费用预算」块）
 *   GET /api/cost-budget/conversation/:id/usage —— 会话费用（会话头金额 + 明细弹层）
 *
 * ★ 为什么查询读**库**而不是前端累加事件：刷新页面后事件不重放（任务结束就连不上），
 *   而 conversation_usage 是每次调用原子累加的 ⇒ 刷新后金额不丢（验收标准 9）。
 *   运行中由 task:cost 事件做增量刷新，两者不冲突（事件值本身就是库累计）。
 */
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  getCostBudgetConfig, getConversationUsage, summarizeByModel, summarizeBySource, listUsageEvents,
  getTaskBudgetConfig, setConversationNoticeMuted,
} from '../services/usage-ledger.js';
import { db } from '../db.js';
import { getLocalUsageWindows } from '../services/usage-windows.js';
import { computeFreeTierSavings } from '../services/free-tier-savings.js';
import type { CostBudgetConfig, TaskBudgetConfig } from '@yan-zhi/shared';

const router = Router();
router.use(authMiddleware);

/** 配置清洗：**只认白名单字段**，坏值回落默认（绝不把 NaN 写进 app_config） */
function sanitizeConfig(input: unknown): CostBudgetConfig {
  const d = getCostBudgetConfig();
  const v = (input ?? {}) as Record<string, unknown>;
  const num = (x: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(x);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : d.enabled,
    limitCny: num(v.limitCny, d.limitCny, 0, 1e9), // 0 = 关闭提醒（仍统计）
    warnRatio: num(v.warnRatio, d.warnRatio, 0.01, 1),
    hardStopCny: num(v.hardStopCny, d.hardStopCny, 0, 1e9), // 0 = 永不停（D4 出厂值）
    usdToCny: num(v.usdToCny, d.usdToCny, 0.01, 1000),
    persistWarningInChat: typeof v.persistWarningInChat === 'boolean' ? v.persistWarningInChat : d.persistWarningInChat,
  };
}

// GET /api/cost-budget —— 当前配置（缺失时回落默认，前端直接渲染）
router.get('/', (_req: Request, res: Response) => {
  res.json({ data: getCostBudgetConfig() });
});

// PUT /api/cost-budget —— 保存（设置页「保存」一步到位；判定前现读，改了下轮即生效）
router.put('/', (req: Request, res: Response) => {
  const cfg = sanitizeConfig(req.body);
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run('cost_budget', JSON.stringify(cfg), Date.now());
  res.json({ data: cfg });
});

// ── 任务预算（2026-12-15）：就一个金额 ¥，全局默认层，默认 0=不自动停 ──
function sanitizeTaskBudget(input: unknown): TaskBudgetConfig {
  const d = getTaskBudgetConfig();
  const n = Number((input as any)?.maxCostCny);
  return { maxCostCny: Number.isFinite(n) ? Math.min(1e9, Math.max(0, n)) : d.maxCostCny };
}

// GET /api/cost-budget/task-budget —— 全局任务预算配置
router.get('/task-budget', (_req: Request, res: Response) => {
  res.json({ data: getTaskBudgetConfig() });
});

// PUT /api/cost-budget/task-budget —— 保存（判定前现读，改了下轮即生效）
router.put('/task-budget', (req: Request, res: Response) => {
  const cfg = sanitizeTaskBudget(req.body);
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run('task_budget', JSON.stringify(cfg), Date.now());
  res.json({ data: cfg });
});

// GET /api/cost-budget/usage-windows —— 当前用户本机滚动用量。
// 这是本地 usage_event 的历史统计，不是模型供应商账号额度；官方额度只在供应商明确返回时另行展示。
router.get('/usage-windows', (req: Request, res: Response) => {
  res.json({
    data: {
      source: 'local-usage-ledger',
      officialQuota: false,
      generatedAt: Date.now(),
      windows: getLocalUsageWindows(req.user!.userId),
    },
  });
});

// GET /api/cost-budget/conversation/:id/usage —— 会话费用明细
router.get('/conversation/:id/usage', (req: Request, res: Response) => {
  const convId = String(req.params.id || '');
  const usage = getConversationUsage(convId);
  res.json({
    data: {
      conversationId: convId,
      costCny: usage?.costCny || 0,
      unpricedCalls: usage?.unpricedCalls || 0,
      inputTokens: usage?.inputTokens || 0,
      cacheReadTokens: usage?.cacheReadTokens || 0,
      cacheWriteTokens: usage?.cacheWriteTokens || 0,
      outputTokens: usage?.outputTokens || 0,
      byModel: summarizeByModel(convId),
      bySource: summarizeBySource(convId),
      recent: listUsageEvents(convId, 20).map((r) => ({
        id: r.id,
        modelId: r.model_id,
        source: r.source,
        kind: r.kind,
        costCny: Number(r.cost_cny) || 0,
        estimated: !!r.estimated,
        createdAt: r.created_at,
      })),
      notice: { noticedUnits: usage?.costNoticedUnits || 0, warned: (usage?.costWarnedAt || 0) > 0 },
      noticeMuted: !!usage?.costNoticeMuted,
    },
  });
});

// PUT /api/cost-budget/conversation/:id/notice-mute —— 「本会话不再提醒」（2026-12-31）
// 落库持久化：后端 checkAndSaveNotice 直接静默，前端只是把当前条收起。
router.put('/conversation/:id/notice-mute', (req: Request, res: Response) => {
  const convId = String(req.params.id || '');
  if (!convId) return res.status(400).json({ error: 'conversationId required' });
  const muted = Boolean((req.body as any)?.muted);
  setConversationNoticeMuted(convId, muted);
  return res.json({ data: { conversationId: convId, noticeMuted: muted } });
});

// GET /api/cost-budget/free-tier-savings —— 官方免费额度省钱账（2026-12-31 方案 P0）。
// 2027-01-01 主线内建「免费 Token 中心」恢复只读路由：插件 free-ai-quota 被 edition 排除，
// 打包版不能只依赖插件侧 stats。复用仍在的 computeFreeTierSavings，零 schema 迁移。
router.get('/free-tier-savings', (_req: Request, res: Response) => {
  res.json({ data: computeFreeTierSavings(_req.user!.userId) });
});

export default router;
