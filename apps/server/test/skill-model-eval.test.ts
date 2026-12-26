import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  __resetSkillModelEvalSchemaForTest,
  currentSkillPackageDigest,
  listSkillModelEvalRuns,
  runSkillModelEvaluation,
} from '../src/services/skill-model-eval.js';
import skillsRouter from '../src/routes/skills.js';

const SKILL = 'skill_model_eval_test';
const USER = 'u_model_eval_test';

function cleanup(): void {
  __resetSkillModelEvalSchemaForTest();
  try { db.prepare('DELETE FROM skill_model_eval_run WHERE skill_id = ?').run(SKILL); } catch { /* table missing */ }
}

const manifest = {
  schemaVersion: 1,
  sources: [{ id: 'S1', title: '内部规则', version: '1', license: '内部' }],
  evidencePolicy: 'required',
  unknownResponse: '当前资料未覆盖',
  coverage: ['规则 A'],
  notCovered: ['规则 B'],
  retrieval: { mode: 'none', idField: 'id', textFields: ['title', 'content'], topK: 3 },
  evals: [
    { id: 'hit', input: '规则 A 怎么说', expect: { mustInclude: ['规则 A'] }, critical: true },
    { id: 'unknown', input: '规则 B 怎么说', expect: { unknown: true }, critical: true },
  ],
};
const files = [{ path: 'skill.manifest.json', content: JSON.stringify(manifest) }];

describe('Skill 模型端到端评测持久化', () => {
  beforeAll(cleanup);
  afterAll(cleanup);

  it('运行受控模型评测、持久化结果并在 Skill 内容变化后标记 stale', async () => {
    const run = await runSkillModelEvaluation({
      userId: USER,
      skillId: SKILL,
      body: '按资料回答；不知道就回答当前资料未覆盖。',
      filesJson: JSON.stringify(files),
      maxCases: 2,
      costLimitCny: 1,
      maxTokens: 128,
      resolveModel: () => ({
        platform_id: 'p1',
        model_id: 'deepseek-v4-flash',
        api_url: 'http://127.0.0.1/mock',
      }),
      invokeModel: async (_row, _messages, _opts) => {
        const prompt = String(_messages[1]?.content || '');
        const content = prompt.endsWith('规则 B 怎么说') ? '当前资料未覆盖' : '规则 A 要求先检查输入。';
        return {
          content,
          tokens: 100,
          usageDetail: {
            inputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 20,
          },
        };
      },
      recordUsage: () => ({ costCny: 0.0002, unpriced: false, usageEventId: 'usage-test' }),
    });
    expect(run.result).toMatchObject({ status: 'pass', attempted: 2, passed: 2, costLimitCny: 1 });
    expect(run.costCny).toBeCloseTo(0.0004);

    const digest = currentSkillPackageDigest({ body: '按资料回答；不知道就回答当前资料未覆盖。', files_json: JSON.stringify(files) });
    expect(listSkillModelEvalRuns(SKILL, digest)).toEqual([
      expect.objectContaining({ id: run.id, stale: false }),
    ]);
    expect(listSkillModelEvalRuns(SKILL, 'sha256:changed')[0]).toMatchObject({ stale: true });
  });

  it('Skills 路由同时提供结果查询和显式触发入口', () => {
    const stack = (skillsRouter as any).stack as Array<{ route?: { path?: string; methods?: Record<string, boolean> } }>;
    expect(stack.some((layer) =>
      layer.route?.path === '/:id/model-evaluations' && layer.route.methods?.get)).toBe(true);
    expect(stack.some((layer) =>
      layer.route?.path === '/:id/model-evaluations' && layer.route.methods?.post)).toBe(true);
  });
});
