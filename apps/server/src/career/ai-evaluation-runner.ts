import type { CareerJob } from '@yan-zhi/shared';
import {
  CAREER_AI_PROMPT_VERSION,
  careerEvaluationPrompt,
  parseCareerAiEvaluation,
} from './ai-evaluation.js';
import { callCareerModel } from './model-call.js';
import {
  getCareerJob,
  getCareerProfile,
  listCareerClaims,
  saveCareerEvaluation,
  upsertCareerJob,
} from './service.js';

export interface CareerAiInvoke {
  (userId: string, prompt: string): Promise<{ content: string; model: string }>;
}

export interface EvaluateCareerWithAiOptions {
  invoke?: CareerAiInvoke;
}

export async function evaluateCareerJobWithAi(
  userId: string,
  jobId: string,
  options: EvaluateCareerWithAiOptions = {},
): Promise<CareerJob> {
  const job = getCareerJob(userId, jobId);
  if (!job) throw new Error('岗位不存在');
  const profile = getCareerProfile(userId);
  const claims = listCareerClaims(userId);
  const prompt = careerEvaluationPrompt({ job, profile, claims });
  const result = options.invoke
    ? await options.invoke(userId, prompt)
    : await callCareerModel(userId, [
      { role: 'system', content: '你输出稳定、可校验的 JSON，不编造履历。' },
      { role: 'user', content: prompt },
    ]);
  const { evaluation } = parseCareerAiEvaluation(result.content, {
    job,
    profile,
    claims,
    model: result.model,
  });
  const saved = upsertCareerJob(userId, {
    ...job,
    score: evaluation.overall,
    confidence: evaluation.confidence,
    recommendation: evaluation.recommendation,
    summary: evaluation.summary,
    dimensions: evaluation.dimensions,
    gates: evaluation.gates,
    requirements: evaluation.requirements,
    risks: evaluation.risks,
    needsEvidence: evaluation.requirements.some((item) => item.strength !== 'strong'),
    evaluationVersion: CAREER_AI_PROMPT_VERSION,
    evaluationSource: 'ai',
    evaluationModel: evaluation.model,
  });
  saveCareerEvaluation(userId, evaluation);
  return saved;
}
