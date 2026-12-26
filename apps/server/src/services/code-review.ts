/**
 * 独立代码审查（2026-12-05 · Selune-Agent工程机制接入方案 §5.3）
 *
 * ★ 为什么要"独立"：编码者自写自审最容易漏掉回归与安全问题（方案 §2.2）。
 *   所以审查 Agent **看不到编码过程**，只读需求 + diff + 验证证据 + 代码图子图。
 *
 * ★ 三条不可协商的规则（方案 §5.3「审查原则」）：
 *   ① 阻断项必须对应具体代码位置或证据缺口 —— 没有位置的"我觉得不行"不算阻断项；
 *   ② 审查 Agent 默认只读 —— 由 `hard-readonly-gate` 在工具层强制，不靠提示词；
 *   ③ 修复由原编码 Agent 完成 —— 审查者不同时当实现者，避免"自己改到自己满意"。
 *
 * ★ 这个模块只放**判定与解析**的纯逻辑：
 *   - 解析审查 Agent 的结构化输出（模型输出不可靠 ⇒ 必须容错解析 + 严格校验）
 *   - 判定阻断项是否有效（"有位置才算阻断"这条规则必须可测）
 *   - 决定是否打回（轮次上限）
 *   调用审查 Agent 的部分在 `code-reviewer.ts`（需要 DB 与 LLM 运行时）。
 */

import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { ensureWorkcellSchema } from './workcell-manager.js';
import { MAX_AUTO_REJECT_ROUNDS, canAutoReject } from './workcell-core.js';
// ★ ESM 里不能用 require（未定义，被 try/catch 静默吞 ⇒ 配置永远读不到）—— 顶层 import。
// 无循环依赖：reviewer-settings 路由只依赖 db，不回 import 本模块。
import { getReviewerSettings } from '../routes/reviewer-settings.js';

export type ReviewStatus = 'passed' | 'changes_requested' | 'blocked' | 'pending';

/* ------------------------------------------------------------------ *
 * 审查员的模型配置（2026-12-05 用户拍板：可配置化，默认跟主智能体一样）
 * ------------------------------------------------------------------ */

export interface ReviewerModelConfig {
  platformId?: string;
  modelId?: string;
}

/**
 * 解析审查员用哪个模型。
 *
 * ★ 用户口径（2026-12-05）：「设计里面或者别的地方加个表单」—— 主入口是
 *   设置页表单（`/api/reviewer-settings`，存 app_config），**不是环境变量**。
 *   优先级：显式传参 > 设置页表单 > 环境变量（仅 dev 兜底）> **不指定**。
 *   「不指定」传给 runSubAgent 时缺省沿用调用方（主智能体）当前模型 ——
 *   这正是"默认跟主智能体一样"的落地方式：什么都不配就是主智能体的模型。
 */
export function resolveReviewerModel(
  explicit?: { platformId?: string | null; modelId?: string | null } | null,
): ReviewerModelConfig {
  // 设置页表单（主入口）；读库失败时静默回落，不让配置查询拖垮审查流程
  let formPlatform = '';
  let formModel = '';
  try {
    const settings = getReviewerSettings();
    formPlatform = settings.platformId;
    formModel = settings.modelId;
  } catch { /* 设置不可读时回落 env */ }

  const envPlatform = process.env.YANZHI_REVIEWER_PLATFORM_ID?.trim();
  const envModel = process.env.YANZHI_REVIEWER_MODEL_ID?.trim();
  const platformId = explicit?.platformId?.trim() || formPlatform || envPlatform || undefined;
  const modelId = explicit?.modelId?.trim() || formModel || envModel || undefined;
  return {
    ...(platformId ? { platformId } : {}),
    ...(modelId ? { modelId } : {}),
  };
}

/**
 * 审查门禁是否应当触发。
 *
 * ★ 用户口径（2026-12-05）：「审查门禁不是强制的」—— 编码完成后**不自动**跑审查。
 *   只有设置页开启（`reviewer_settings.enabled`）或用户/编排者在任务里显式要求时才跑。
 *   本函数只回答"设置开了没"；显式触发由调用方直接调用，不经过这里。
 */
export function isReviewGateEnabled(): boolean {
  try {
    return getReviewerSettings().enabled === true;
  } catch {
    return false;   // 读不到设置 = 不强制（fail-open 到用户拍板的默认）
  }
}

export interface BlockingFinding {
  title: string;
  file?: string;
  line?: number;
  reason: string;
  /** 这个问题不放会怎样，帮助审查结论直接进入人工决策。 */
  impact?: string;
  /** 建议的最小修复方向；审查员仍不修改代码。 */
  fix?: string;
  suggestedCheck?: string;
}

export interface ReviewResult {
  status: ReviewStatus;
  blockingFindings: BlockingFinding[];
  nonBlockingFindings: string[];
  missingTests: string[];
  evidenceGaps: string[];
}

export interface ReviewRow {
  id: string;
  workcell_id: string;
  revision: string | null;
  reviewer_agent_id: string | null;
  status: ReviewStatus;
  findings_json: string;
  created_at: number;
}

/* ------------------------------------------------------------------ *
 * 解析模型输出
 * ------------------------------------------------------------------ */

/**
 * 从审查 Agent 的自由文本里抽取结构化结论。
 *
 * ★ 为什么要容错解析：模型可能输出 ```json 围栏、可能前后带解释文字、
 *   可能用中文冒号。直接 JSON.parse 会在最需要它的时候失败。
 * ★ 为什么要严格校验：解析出来也不能直接信 —— 阻断项必须真的有位置（见下）。
 */
export function parseReviewResult(raw: string): ReviewResult {
  const fallback: ReviewResult = {
    status: 'blocked',
    blockingFindings: [],
    nonBlockingFindings: [],
    missingTests: [],
    evidenceGaps: [],
  };
  const text = String(raw || '').trim();
  if (!text) return fallback;

  const json = extractJsonBlock(text);
  if (!json) {
    // 解析不出来 ⇒ 按"证据不足"处理，不能默认通过（方案 §5.3 规则①）
    fallback.evidenceGaps.push('审查输出无法解析为结构化结果，无法确认是否通过');
    return fallback;
  }

  let obj: any;
  try {
    obj = JSON.parse(json);
  } catch {
    fallback.evidenceGaps.push('审查输出不是合法 JSON，无法确认是否通过');
    return fallback;
  }

  const status = normalizeStatus(obj?.status);
  const blocking: unknown[] = Array.isArray(obj?.blockingFindings) ? obj.blockingFindings : [];
  const nonBlocking: unknown[] = Array.isArray(obj?.nonBlockingFindings) ? obj.nonBlockingFindings : [];

  return {
    status,
    blockingFindings: blocking.map((f) => normalizeFinding(f)).filter((f): f is BlockingFinding => f !== null),
    nonBlockingFindings: nonBlocking.map((x: unknown) => String(x)).filter(Boolean).slice(0, 50),
    missingTests: Array.isArray(obj?.missingTests) ? obj.missingTests.map((x: unknown) => String(x)).filter(Boolean).slice(0, 50) : [],
    evidenceGaps: Array.isArray(obj?.evidenceGaps) ? obj.evidenceGaps.map((x: unknown) => String(x)).filter(Boolean).slice(0, 50) : [],
  };
}

/** 从可能带围栏/前后缀的文本里抠出 JSON 主体 */
function extractJsonBlock(text: string): string | null {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

function normalizeStatus(value: unknown): ReviewStatus {
  const s = String(value || '').trim().toLowerCase();
  if (s === 'passed' || s === 'pass' || s === '通过') return 'passed';
  if (s === 'changes_requested' || s === 'changes-requested' || s === '打回' || s === 'changes requested') return 'changes_requested';
  if (s === 'blocked' || s === '阻断') return 'blocked';
  return 'pending';
}

/**
 * 规范化单条阻断项。
 * ★ 关键：**没有文件位置 ⇒ 这条不算阻断项**（降级为建议）。
 *   方案 §5.3 规则③「阻断项必须对应具体代码位置或证据缺口」。
 *   没有位置的阻断项会让审查 Agent 变成"泛泛吐槽机器"，反而淹没真问题。
 */
function normalizeFinding(raw: any): BlockingFinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  const reason = String(raw.reason || '').trim();
  if (!title && !reason) return null;

  const file = raw.file ? String(raw.file).trim() : undefined;
  const line = Number.isFinite(Number(raw.line)) ? Number(raw.line) : undefined;

  // 既没有文件位置，也没有证据缺口描述 ⇒ 降级为非阻断建议
  if (!file && !raw.evidenceGap) return null;

  return {
    title: title || '未命名问题',
    ...(file ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    reason: reason || '（未说明原因）',
    ...(raw.impact ? { impact: String(raw.impact).trim().slice(0, 1000) } : {}),
    ...(raw.fix ? { fix: String(raw.fix).trim().slice(0, 1000) } : {}),
    ...(raw.suggestedCheck ? { suggestedCheck: String(raw.suggestedCheck) } : {}),
  };
}

/* ------------------------------------------------------------------ *
 * 结论落库
 * ------------------------------------------------------------------ */

export function recordReview(input: {
  workcellId: string;
  revision?: string | null;
  reviewerAgentId?: string | null;
  result: ReviewResult;
}): ReviewRow {
  ensureWorkcellSchema();
  const id = `rv_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO code_review (id, workcell_id, revision, reviewer_agent_id, status, findings_json, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(
    id, input.workcellId, input.revision ?? null, input.reviewerAgentId ?? null,
    input.result.status, JSON.stringify(input.result), Date.now(),
  );
  return getReview(id)!;
}

export function getReview(id: string): ReviewRow | null {
  ensureWorkcellSchema();
  return (db.prepare('SELECT * FROM code_review WHERE id = ?').get(id) as any) || null;
}

export function listWorkcellReviews(workcellId: string): ReviewRow[] {
  ensureWorkcellSchema();
  return db
    .prepare('SELECT * FROM code_review WHERE workcell_id = ? ORDER BY created_at ASC')
    .all(workcellId) as ReviewRow[];
}

/** 某个 workcell 的最新一次审查结论 */
export function latestReview(workcellId: string): ReviewResult | null {
  const rows = listWorkcellReviews(workcellId);
  if (!rows.length) return null;
  try {
    return JSON.parse(rows[rows.length - 1].findings_json) as ReviewResult;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * 打回判定
 * ------------------------------------------------------------------ */

export interface RejectDecision {
  /** 是否应当打回原执行者修复 */
  shouldReject: boolean;
  /** 是否已超过自动打回上限，需要人工介入 */
  needsHuman: boolean;
  reason: string;
  /** 修复轮次计数（下一轮的编号） */
  nextRound: number;
}

/**
 * 决定是否打回。
 *
 * ★ 规则（方案 §5.3 + §11 建议口径）：
 *   - 审查 passed ⇒ 不打回；
 *   - 有有效阻断项 ⇒ 打回原编码 Agent（修复者 ≠ 审查者）；
 *   - 同一轮最多自动打回 2 次，超过转人工（用户已确认）；
 *   - 证据不足（解析不出结构化结论）⇒ 视为阻断，且同样计入轮次 —— 不能因为
 *     "审查 Agent 挂了"就放行代码。
 */
export function decideReject(input: {
  result: ReviewResult;
  rejectCount: number;
}): RejectDecision {
  const count = Number(input.rejectCount) || 0;
  const { result } = input;

  if (result.status === 'passed' && result.blockingFindings.length === 0) {
    return { shouldReject: false, needsHuman: false, reason: '审查通过', nextRound: count };
  }

  const needsHuman = !canAutoReject(count);
  if (needsHuman) {
    return {
      shouldReject: false,
      needsHuman: true,
      reason: `已达到自动打回上限（${MAX_AUTO_REJECT_ROUNDS} 次），转人工处理`,
      nextRound: count,
    };
  }

  const detail = result.blockingFindings.length
    ? `${result.blockingFindings.length} 条阻断项`
    : '证据不足（审查结论无法确认通过）';
  return {
    shouldReject: true,
    needsHuman: false,
    reason: `打回修复：${detail}`,
    nextRound: count + 1,
  };
}

/**
 * 构造给审查 Agent 的结构化上下文包。
 *
 * ★ 方案 §5.3「实现方式」：输入通过结构化上下文包生成，**不直接把整仓库塞进提示词**。
 *   —— 这是上下文膨胀的主要来源，必须在构造时就裁剪。
 */
export interface ReviewContextInput {
  requirement: string;
  baseRevision: string | null;
  branch: string | null;
  diff?: string | null;
  changedFiles?: string[];
  verificationSummary?: string | null;
  codeGraphHints?: string[];
  knownRisks?: string[];
}

export function buildReviewContext(input: ReviewContextInput): string {
  const files = (input.changedFiles || []).slice(0, 200);
  const diff = (input.diff || '').slice(0, 120_000);
  const hints = (input.codeGraphHints || []).slice(0, 30);

  return [
    '# 审查输入（结构化上下文包）',
    '',
    '## 用户需求与验收标准',
    input.requirement || '（未提供）',
    '',
    '## 基线信息',
    `- base revision：${input.baseRevision || '（未知）'}`,
    `- 分支：${input.branch || '（未知）'}`,
    '',
    '## 变更文件',
    files.length ? files.map((f) => `- ${f}`).join('\n') : '（无文件清单）',
    '',
    '## diff',
    diff ? diff : '（无 diff）',
    '',
    '## 验证结果摘要',
    input.verificationSummary || '（无验证证据）',
    '',
    '## 相关代码图线索',
    hints.length ? hints.map((h) => `- ${h}`).join('\n') : '（无）',
    '',
    '## 已知风险与未覆盖项',
    (input.knownRisks || []).length
      ? (input.knownRisks || []).map((r) => `- ${r}`).join('\n')
      : '（无）',
    '',
    '## 你要输出的结构',
    '严格输出一个 JSON 对象（不要加任何解释文字、不要加代码围栏）：',
    '{',
    '  "status": "passed | changes_requested | blocked",',
    '  "blockingFindings": [',
    '    { "title": "...", "file": "相对路径", "line": 123, "reason": "代码现在做什么、为什么会错", "impact": "不修会发生什么", "fix": "最小修复方向", "suggestedCheck": "建议补什么检查" }',
    '  ],',
    '  "nonBlockingFindings": ["..."],',
    '  "missingTests": ["..."],',
    '  "evidenceGaps": ["..."]',
    '}',
    '',
    '硬性要求：',
    '- 每条 blockingFindings 必须给出 file（相对路径）；拿不准位置就不要列为阻断项，放进 nonBlockingFindings。',
    '- 阻断项必须同时说明代码现状、错误机制、影响和最小修复方向；不得只写一句主观评价。',
    '- 除 diff 外，沿调用方、未改动文件、测试和验证证据检查回归；验证证据跟随代码版本变化时视为过期。',
    '- 不要因为代码风格不同而阻断。',
    '- 只找真实缺陷、回归、安全问题和缺失测试。',
    '- 你只能读取与报告，不能修改任何代码。',
  ].join('\n');
}
