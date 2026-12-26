import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

describe('Skill 模型端到端评测入口', () => {
  it('本地商城显式触发评测，并展示费用、过期状态和失败归因', () => {
    const store = read('../stores/skill.ts');
    const market = read('./skill-market/LocalSkillMarket.vue');
    expect(store).toContain('/skills/${encodeURIComponent(skillId)}/model-evaluations');
    expect(store).toContain('loadModelEvalRuns');
    expect(store).toContain('runModelEval');
    expect(market).toContain('@click="openModelEval(s)"');
    expect(market).toContain('只在你点击后调用模型');
    expect(market).toContain('selectedModelEval.stale');
    expect(market).toContain('modelEvalFailureStage');
    expect(market).toContain('费用上限（元）');
  });
});
