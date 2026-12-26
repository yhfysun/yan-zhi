import { describe, expect, it } from 'vitest';
import { auditSkill } from '../src/services/skill-audit.js';
import {
  parseSkillManifest,
  runDeclarativeSkillEvals,
  runModelSkillEvals,
  skillPackageDigest,
} from '../src/services/skill-eval.js';

const manifest = {
  schemaVersion: 1,
  sources: [
    { id: 'S1', title: '公开说明文档', version: '2026-12', license: '内部资料' },
  ],
  evidencePolicy: 'required',
  unknownResponse: '当前资料未覆盖',
  coverage: ['基础条目'],
  notCovered: ['未收录的扩展条目'],
  retrieval: {
    mode: 'indexed-jsonl',
    corpus: 'references/corpus.jsonl',
    idField: 'id',
    textFields: ['title', 'content'],
    topK: 3,
  },
  evals: [
    {
      id: 'hit',
      input: '无汗 恶寒',
      expect: { mustInclude: ['c1'] },
      critical: true,
    },
    {
      id: 'unknown',
      input: '量子纠缠',
      expect: { unknown: true },
      critical: true,
    },
  ],
};

const files = [
  { path: 'skill.manifest.json', content: JSON.stringify(manifest) },
  {
    path: 'references/corpus.jsonl',
    content: [
      JSON.stringify({ id: 'c1', title: '第 31 条', content: '无汗 恶寒 项背强几几' }),
      JSON.stringify({ id: 'c2', title: '其他', content: '发热 有汗' }),
    ].join('\n'),
  },
];

describe('Skill 声明式来源与回归', () => {
  it('解析清单并跑固定题集', () => {
    const parsed = parseSkillManifest(files);
    expect(parsed.found).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.sources).toHaveLength(1);

    const result = runDeclarativeSkillEvals(files, parsed.manifest!);
    expect(result.status).toBe('pass');
    expect(result.passed).toBe(2);
    expect(result.cases.find((item) => item.id === 'hit')?.retrievedIds).toContain('c1');
    expect(result.cases.find((item) => item.id === 'unknown')?.retrievedIds).toEqual([]);
  });

  it('关键来源缺失或语料缺失会阻断清单', () => {
    const parsed = parseSkillManifest([
      {
        path: 'skill.manifest.json',
        content: JSON.stringify({
          ...manifest,
          sources: [],
          retrieval: { ...manifest.retrieval, corpus: 'references/missing.jsonl' },
        }),
      },
    ]);
    expect(parsed.errors.join('；')).toContain('必须声明至少一条 sources');
    expect(parsed.errors.join('；')).toContain('retrieval.corpus 文件不存在');
  });

  it('体检能展示清单、来源、检索与回归结果', () => {
    const result = auditSkill({
      name: '规则问答',
      description: '基于固定资料回答并明确未知边界',
      triggers: ['规则问答'],
      body: '先检索资料；检索不到就回答当前资料未覆盖，不编造出处。',
      files,
    });
    expect(result.manifest?.evidencePolicy).toBe('required');
    expect(result.evals?.status).toBe('pass');
    expect(result.checks.map((item) => item.id)).toEqual(expect.arrayContaining([
      'manifest', 'provenance', 'retrieval', 'evals',
    ]));
    expect(result.status).toBe('pass');
  });

  it('模型端到端评测验证命中、禁用内容和未知回答，并记录真实用量', async () => {
    const parsed = parseSkillManifest(files);
    const result = await runModelSkillEvals({
      body: '先检索；未知时固定回答当前资料未覆盖。',
      files,
      manifest: parsed.manifest!,
      maxCases: 2,
      costLimitCny: 1,
      estimateNextCost: () => 0.01,
      callModel: async (_messages, item) => item.id === 'hit'
        ? { content: '[S1][c1] 无汗恶寒可用此条', tokens: 120, costCny: 0.02 }
        : { content: '当前资料未覆盖', tokens: 60, costCny: 0.01 },
    });
    expect(result.status).toBe('pass');
    expect(result).toMatchObject({ attempted: 2, passed: 2, failed: 0, tokens: 180 });
    expect(result.costCny).toBeCloseTo(0.03);
    expect(result.cases[0].retrievedIds).toContain('c1');
  });

  it('模型端到端评测在费用上限前停止，不继续烧额度', async () => {
    const parsed = parseSkillManifest(files);
    let calls = 0;
    const result = await runModelSkillEvals({
      body: '先检索。',
      files,
      manifest: parsed.manifest!,
      maxCases: 2,
      costLimitCny: 0.015,
      estimateNextCost: () => 0.01,
      callModel: async (_messages, item) => {
        calls += 1;
        return item.id === 'hit'
          ? { content: '[c1] 命中', tokens: 10, costCny: 0.01 }
          : { content: '当前资料未覆盖', tokens: 10, costCny: 0.01 };
      },
    });
    expect(calls).toBe(1);
    expect(result.stoppedByBudget).toBe(true);
    expect(result.attempted).toBe(1);
    expect(result.status).toBe('warn');
  });

  it('Skill 包摘要随正文或子文件变化，旧评测可据此标记 stale', () => {
    const base = skillPackageDigest('正文', files);
    expect(skillPackageDigest('正文变化', files)).not.toBe(base);
    expect(skillPackageDigest('正文', [{ ...files[0], content: `${files[0].content} ` }, files[1]])).not.toBe(base);
  });

  it('模型评测失败可区分数据缺失、检索误命中、模型输出和环境错误', async () => {
    const parsed = parseSkillManifest(files);
    const manifestWithFailures = {
      ...parsed.manifest!,
      evals: [
        { id: 'model', input: '无汗 恶寒', expect: { mustInclude: ['c1'] }, critical: false },
        { id: 'retrieval', input: '无汗 恶寒', expect: { unknown: true }, critical: false },
        { id: 'data', input: '量子纠缠', expect: { mustInclude: ['c1'] }, critical: false },
        { id: 'environment', input: '其他问题', expect: { unknown: true }, critical: false },
      ],
    };
    const result = await runModelSkillEvals({
      body: '按资料回答。',
      files,
      manifest: manifestWithFailures,
      maxCases: 4,
      costLimitCny: 1,
      estimateNextCost: () => 0.001,
      callModel: async (_messages, item) => {
        if (item.id === 'environment') throw new Error('upstream timeout');
        return { content: '错误输出', tokens: 10, costCny: 0.001 };
      },
    });
    const byId = Object.fromEntries(result.cases.map((item) => [item.id, item]));
    expect(byId.model.failureStage).toBe('model');
    expect(byId.retrieval.failureStage).toBe('retrieval');
    expect(byId.data.failureStage).toBe('data');
    expect(byId.environment.failureStage).toBe('environment');
  });
});
