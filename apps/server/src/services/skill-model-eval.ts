/**
 * Skill 模型端到端评测（后端）。
 *
 * 只在用户显式调用时运行，不在保存 Skill 时自动烧模型额度。
 * 每轮受题数上限、费用上限和模型定价约束；结果持久化并绑定 Skill 包摘要，
 * Skill 正文或子文件一旦变化，旧结果会自动标记 stale。
 */
import { randomUUID } from 'node:crypto';
import {
  computeCost,
  estimateTokens,
  emptyUsageDetail,
  type TokenUsageDetail,
} from '@yan-zhi/shared';
import { db } from '../db.js';
import { parseSkillFiles } from './skill-files.js';
import {
  parseSkillManifest,
  runModelSkillEvals,
  skillPackageDigest,
  type SkillModelEvalResult,
} from './skill-eval.js';
import { chatViaRow, type PlatformModelRow } from './llm-call.js';
import {
  getCostBudgetConfig,
  recordStandaloneUsage,
  resolveModelPricing,
} from './usage-ledger.js';

export interface SkillEvalModelRow extends PlatformModelRow {
  model_row_id?: string;
  pricing_json?: string | null;
}

export interface SkillModelEvalRun {
  id: string;
  skillId: string;
  userId: string;
  platformId: string;
  modelId: string;
  packageDigest: string;
  status: SkillModelEvalResult['status'];
  result: SkillModelEvalResult;
  costCny: number;
  tokens: number;
  createdAt: number;
  stale: boolean;
}

let schemaReady = false;

export function ensureSkillModelEvalSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS skill_model_eval_run (
      id TEXT PRIMARY KEY,
      skill_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      package_digest TEXT NOT NULL,
      status TEXT NOT NULL,
      result_json TEXT NOT NULL,
      cost_cny REAL NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_skill_model_eval_skill
      ON skill_model_eval_run(skill_id, created_at DESC);
  `);
  schemaReady = true;
}

function modelQuery(userId: string, platformId?: string, modelId?: string): SkillEvalModelRow | null {
  const where = [
    'm.user_id = ?',
    'm.enabled = 1',
    "m.type = 'llm'",
    'm.visible = 1',
    'p.llm_enabled = 1',
    "p.protocol IN ('openai','anthropic','openai-responses','gemini')",
  ];
  const params: unknown[] = [userId];
  if (platformId) {
    where.push('p.id = ?');
    params.push(platformId);
  }
  if (modelId) {
    where.push('(m.id = ? OR m.model_id = ?)');
    params.push(modelId, modelId);
  }
  const row = db.prepare(
    `SELECT m.id AS model_row_id, m.model_id, m.pricing_json,
            p.id AS platform_id, p.name AS platform_name, p.api_url, p.api_key_enc,
            p.protocol, p.headers_json
       FROM model m JOIN platform p ON p.id = m.platform_id
      WHERE ${where.join(' AND ')}
      ORDER BY
        CASE WHEN m.is_default = 1 AND p.is_builtin = 0 THEN 0
             WHEN m.is_default = 1 THEN 1 ELSE 2 END,
        m.created_at ASC
      LIMIT 1`,
  ).get(...params) as SkillEvalModelRow | undefined;
  return row || null;
}

function estimateCallCost(
  model: SkillEvalModelRow,
  prompt: string,
  maxTokens: number,
): number {
  const modelId = String(model.model_id || '');
  const pricing = resolveModelPricing(modelId, model.pricing_json);
  if (!pricing) throw new Error(`模型 ${modelId} 未配置可用定价，无法启用费用上限`);
  const detail: TokenUsageDetail = {
    ...emptyUsageDetail(),
    inputTokens: estimateTokens(prompt),
    outputTokens: maxTokens,
    estimated: true,
  };
  const computed = computeCost(detail, pricing, { usdToCny: getCostBudgetConfig().usdToCny });
  if (computed.unpriced) throw new Error(`模型 ${modelId} 的定价不可计算，无法启用费用上限`);
  return Math.max(0, computed.cny);
}

function mapRun(row: any, currentDigest: string): SkillModelEvalRun {
  let result: SkillModelEvalResult;
  try {
    result = JSON.parse(String(row.result_json || '{}')) as SkillModelEvalResult;
  } catch {
    result = {
      status: 'fail',
      total: 0,
      attempted: 0,
      passed: 0,
      failed: 0,
      criticalFailed: 0,
      stoppedByBudget: false,
      costCny: 0,
      costLimitCny: 0,
      tokens: 0,
      packageDigest: String(row.package_digest || ''),
      cases: [],
      detail: '评测结果无法解析',
    };
  }
  return {
    id: String(row.id),
    skillId: String(row.skill_id),
    userId: String(row.user_id),
    platformId: String(row.platform_id),
    modelId: String(row.model_id),
    packageDigest: String(row.package_digest || ''),
    status: String(row.status || 'fail') as SkillModelEvalResult['status'],
    result,
    costCny: Number(row.cost_cny) || 0,
    tokens: Number(row.tokens) || 0,
    createdAt: Number(row.created_at) || 0,
    stale: String(row.package_digest || '') !== currentDigest,
  };
}

export function listSkillModelEvalRuns(
  skillId: string,
  currentDigest: string,
  limit = 20,
): SkillModelEvalRun[] {
  ensureSkillModelEvalSchema();
  const rows = db.prepare(
    `SELECT * FROM skill_model_eval_run
      WHERE skill_id = ?
      ORDER BY created_at DESC
      LIMIT ?`,
  ).all(skillId, Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)))) as any[];
  return rows.map((row) => mapRun(row, currentDigest));
}

export function currentSkillPackageDigest(input: {
  body?: unknown;
  files_json?: unknown;
}): string {
  return skillPackageDigest(
    String(input.body || ''),
    parseSkillFiles(input.files_json),
  );
}

export async function runSkillModelEvaluation(input: {
  userId: string;
  skillId: string;
  body: unknown;
  filesJson: unknown;
  platformId?: unknown;
  modelId?: unknown;
  maxCases?: unknown;
  costLimitCny?: unknown;
  maxTokens?: unknown;
  resolveModel?: (userId: string, platformId?: string, modelId?: string) => SkillEvalModelRow | null;
  invokeModel?: typeof chatViaRow;
  recordUsage?: typeof recordStandaloneUsage;
}): Promise<SkillModelEvalRun> {
  ensureSkillModelEvalSchema();
  const body = String(input.body || '');
  const files = parseSkillFiles(input.filesJson);
  const parsed = parseSkillManifest(files);
  if (!parsed.found || !parsed.manifest) throw new Error('Skill 缺少可解析的 skill.manifest.json');
  if (parsed.errors.length) throw new Error(`Skill 清单无效：${parsed.errors.join('；')}`);

  const platformId = String(input.platformId || '').trim();
  const modelId = String(input.modelId || '').trim();
  const model = (input.resolveModel || modelQuery)(
    input.userId,
    platformId || undefined,
    modelId || undefined,
  );
  if (!model) throw new Error('没有可用的 LLM 模型，请先在模型平台配置并启用');
  if (modelId && String(model.model_id) !== modelId && String(model.model_row_id) !== modelId) {
    throw new Error(`指定模型不可用：${modelId}`);
  }

  const maxCases = Math.max(
    1,
    Math.min(20, Math.floor(Number(input.maxCases) || parsed.manifest.evals.length || 1)),
  );
  const requestedLimit = Number(input.costLimitCny);
  const costLimitCny = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(100, requestedLimit)
    : 1;
  const maxTokens = Math.max(64, Math.min(2048, Math.floor(Number(input.maxTokens) || 512)));
  const runId = `smer_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const result = await runModelSkillEvals({
    body,
    files,
    manifest: parsed.manifest,
    maxCases,
    costLimitCny,
    maxTokens,
    estimateNextCost: (prompt) => estimateCallCost(model, prompt, maxTokens),
    callModel: async (messages) => {
      const called = await (input.invokeModel || chatViaRow)(model, messages, { maxTokens, temperature: 0 });
      const detail = called.usageDetail || {
        ...emptyUsageDetail(),
        inputTokens: estimateTokens(messages.map((item) => item.content).join('\n')),
        outputTokens: estimateTokens(called.content),
        estimated: true,
      };
      const recorded = (input.recordUsage || recordStandaloneUsage)({
        conversationId: '',
        userId: input.userId,
        platformId: String(model.platform_id || ''),
        modelId: String(model.model_id || ''),
        source: 'probe',
        detail,
        inputText: messages.map((item) => item.content).join('\n'),
        outputText: called.content,
      });
      return {
        content: called.content,
        tokens: detail.inputTokens + detail.cacheReadTokens + detail.cacheWriteTokens + detail.outputTokens,
        costCny: recorded.costCny,
      };
    },
  });

  const now = Date.now();
  db.prepare(
    `INSERT INTO skill_model_eval_run
      (id, skill_id, user_id, platform_id, model_id, package_digest, status,
       result_json, cost_cny, tokens, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    runId,
    input.skillId,
    input.userId,
    String(model.platform_id || ''),
    String(model.model_id || ''),
    result.packageDigest,
    result.status,
    JSON.stringify(result),
    result.costCny,
    result.tokens,
    now,
  );
  return mapRun(db.prepare('SELECT * FROM skill_model_eval_run WHERE id = ?').get(runId), result.packageDigest);
}

export function __resetSkillModelEvalSchemaForTest(): void {
  schemaReady = false;
}
