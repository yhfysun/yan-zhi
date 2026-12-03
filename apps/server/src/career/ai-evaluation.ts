import type {
  CareerClaim,
  CareerDimension,
  CareerEvaluation,
  CareerGate,
  CareerJob,
  CareerProfile,
  CareerRequirement,
  CareerRisk,
  CareerRiskSeverity,
} from '@yan-zhi/shared';

export const CAREER_AI_PROMPT_VERSION = 'career-ai-v1';

export interface CareerAiEvaluationContext {
  job: CareerJob;
  profile: CareerProfile;
  claims: readonly CareerClaim[];
  model?: string;
  now?: number;
}

export interface ParsedCareerAiEvaluation {
  evaluation: CareerEvaluation;
  raw: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, maxLength: number): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function score(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, Math.round(number))) : 0;
}

function bandFor(value: number): CareerEvaluation['band'] {
  if (value >= 80) return 'A';
  if (value >= 65) return 'B';
  if (value >= 50) return 'C';
  return 'D';
}

function recommendationFor(value: number): CareerEvaluation['recommendation'] {
  if (value >= 80) return 'invest';
  if (value >= 65) return 'consider';
  if (value >= 50) return 'observe';
  return 'skip';
}

function confidenceOf(value: unknown): CareerEvaluation['confidence'] {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'low';
}

function weightSourceOf(value: unknown): CareerDimension['weightSource'] {
  return value === 'jd-text' || value === 'jd-structure' || value === 'estimate'
    ? value
    : 'estimate';
}

function severityOf(value: unknown): CareerRiskSeverity {
  return value === 'high' || value === 'low' ? value : 'medium';
}

function stripJsonFence(value: string): string {
  const trimmed = String(value || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON 对象');
  return candidate.slice(start, end + 1);
}

export function careerEvaluationPrompt(context: CareerAiEvaluationContext): string {
  const { job, profile, claims } = context;
  const evidence = claims.slice(0, 60).map((claim) => ({
    id: claim.id,
    title: claim.title,
    detail: claim.detail,
    source: claim.source,
    strength: claim.strength,
  }));
  return [
    '你是求职者的岗位评估助手。只做可解释筛选，不替用户投递。',
    '必须使用真实履历证据；不得新增公司、职级、日期、工具、数字或职责。',
    '没有证据的要求标为 missing；部分证据标为 partial；只有直接可核查证据才能标 strong。',
    'requirements[].evidenceIds 只能引用下方 evidence 的 id。',
    '只返回一个 JSON 对象，不要 Markdown。',
    'JSON 结构：',
    '{"overall":0,"confidence":"low|medium|high","recommendation":"invest|consider|observe|skip",',
    '"summary":"","dimensions":[{"label":"","score":0,"weight":0.3,"weightSource":"jd-text|jd-structure|estimate"}],',
    '"gates":[{"label":"","pass":true,"detail":""}],',
    '"requirements":[{"requirement":"","evidenceIds":[],"strength":"strong|partial|missing","note":""}],',
    '"risks":[{"severity":"high|medium|low","label":"","detail":""}]}',
    `岗位：${job.company} · ${job.title}`,
    `地点/方式/薪资：${job.location} / ${job.workMode} / ${job.salary}`,
    `来源与核验：${job.source} / ${job.verifiedAt}`,
    `求职目标：${profile.targetRoles.join('、') || '未设置'}`,
    `目标地点：${profile.locations.join('、') || '未设置'}`,
    `薪资底线：${profile.salaryFloor ?? '未设置'} ${profile.currency}`,
    `目标能力：${profile.skills.join('、') || '未设置'}`,
    `排除条件：${profile.exclusions.join('、') || '无'}`,
    `岗位 JD：\n${String(job.jdText || '').slice(0, 24000)}`,
    `履历证据：\n${JSON.stringify(evidence)}`,
  ].join('\n');
}

export function parseCareerAiEvaluation(
  rawContent: string,
  context: CareerAiEvaluationContext,
): ParsedCareerAiEvaluation {
  let raw: Record<string, unknown>;
  try {
    raw = record(JSON.parse(stripJsonFence(rawContent)));
  } catch (error) {
    throw new Error(`AI 评估 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const knownClaimIds = new Set(context.claims.map((claim) => claim.id));
  const dimensions: CareerDimension[] = array(raw.dimensions)
    .slice(0, 10)
    .map((item) => record(item))
    .map((item) => ({
      label: text(item.label, 30),
      score: score(item.score),
      weight: Math.max(0, Math.min(1, Number(item.weight) || 0)),
      weightSource: weightSourceOf(item.weightSource),
    }))
    .filter((item) => item.label);
  if (!dimensions.length) throw new Error('AI 评估缺少有效维度');

  const weightTotal = dimensions.reduce((sum, item) => sum + (item.weight || 0), 0);
  const overall = Math.round(weightTotal > 0
    ? dimensions.reduce((sum, item) => sum + item.score * (item.weight || 0), 0) / weightTotal
    : dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length);

  const requirements: CareerRequirement[] = array(raw.requirements)
    .slice(0, 30)
    .map((item) => record(item))
    .map((item) => {
      const evidenceIds = [...new Set(array(item.evidenceIds).map((id) => text(id, 120)).filter(Boolean))];
      const unknown = evidenceIds.find((id) => !knownClaimIds.has(id));
      if (unknown) throw new Error(`AI 评估引用了不存在的履历证据：${unknown}`);
      const strength: CareerRequirement['strength'] = item.strength === 'strong' || item.strength === 'partial'
        ? item.strength
        : 'missing';
      if (strength === 'strong' && !evidenceIds.length) {
        throw new Error('AI 评估的强匹配缺少履历证据引用');
      }
      return {
        requirement: text(item.requirement, 240),
        evidenceIds,
        strength,
        note: text(item.note, 1200),
      };
    })
    .filter((item) => item.requirement);

  const gates: CareerGate[] = array(raw.gates)
    .slice(0, 20)
    .map((item) => record(item))
    .map((item) => ({
      label: text(item.label, 80),
      pass: item.pass === true,
      detail: text(item.detail, 800),
    }))
    .filter((item) => item.label);

  const risks: CareerRisk[] = array(raw.risks)
    .slice(0, 20)
    .map((item) => record(item))
    .map((item) => ({
      severity: severityOf(item.severity),
      label: text(item.label, 100),
      detail: text(item.detail, 1200),
    }))
    .filter((item) => item.label);

  const summary = text(raw.summary, 3000);
  if (!summary) throw new Error('AI 评估缺少结论摘要');
  const evaluatedAt = context.now ?? Date.now();
  const confidence = confidenceOf(raw.confidence);
  const evaluation: CareerEvaluation = {
    id: `career-eval-${context.job.id}-${evaluatedAt}`,
    jobId: context.job.id,
    overall,
    band: bandFor(overall),
    confidence,
    recommendation: recommendationFor(overall),
    summary,
    dimensions,
    gates,
    requirements,
    risks,
    evaluatedAt,
    source: 'ai',
    model: context.model,
    promptVersion: CAREER_AI_PROMPT_VERSION,
  };
  return { evaluation, raw };
}
