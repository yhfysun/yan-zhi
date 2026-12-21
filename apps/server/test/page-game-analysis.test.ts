// 网页游戏分析纯逻辑 —— 正式测试类（2026-12-13）。
//
// 用户诉求：「让智能体针对不同游戏设计不同的挂机脚本，分析游戏模式，怎么搭配英雄」。
// 抽纯模块的意义：解析 LLM 输出 / 校验配方 / host 匹配是**行为**，错了会生成错误配方 →
// 玩家按错键且无报错。这里真跑纯函数，不靠静态断言。
import { describe, it, expect } from 'vitest';
import {
  parseGameAnalysis,
  buildGameAnalysisPrompt,
  parseRosterAdvice,
  buildRosterPrompt,
  recipeMatchesHost,
  buildIdleRecipe,
  validateRecipe,
  type PageGameAnalysis,
} from '@yan-zhi/shared';

describe('① 解析游戏分析：结构化 + 不臆造', () => {
  it('合法 JSON → 结构化分析，host 回填', () => {
    const raw = JSON.stringify({
      genre: 'idle',
      coreLoop: '每天登录领取资源，然后派英雄挂机刷图',
      resources: [{ name: '金币', source: '挂机产出' }, { name: '', source: 'x' }],
      interactables: [{ label: '每日签到' }, { label: '领取奖励' }],
      progress: '第 3 章',
    });
    const a = parseGameAnalysis(raw, 'game.example.com')!;
    expect(a.genre).toBe('idle');
    expect(a.coreLoop).toContain('挂机');
    expect(a.resources).toHaveLength(1);   // 空名字被过滤（不臆造）
    expect(a.interactables).toHaveLength(2);
    expect(a.host).toBe('game.example.com');
    expect(a.generatedAt).toBeGreaterThan(0);
  });

  it('非法 genre → 回落 unknown；缺 coreLoop → 返回 null', () => {
    expect(parseGameAnalysis(JSON.stringify({ genre: '???', coreLoop: 'x' }), 'h')!.genre).toBe('unknown');
    expect(parseGameAnalysis(JSON.stringify({ genre: 'idle' }), 'h')).toBeNull();
  });

  it('非 JSON / markdown 代码块 → 返回 null（不抛）', () => {
    expect(parseGameAnalysis('not json', 'h')).toBeNull();
    expect(parseGameAnalysis('```json\n{}\n```', 'h')).toBeNull();
  });

  it('提示词喂页面可见文本，且明令禁止臆造（2026-12-20 改为分层证据入参）', () => {
    const prompt = buildGameAnalysisPrompt({ pageText: '欢迎回来 每日签到', url: 'https://x.com/g' });
    expect(prompt).toContain('每日签到');
    // 旧文案是"不要臆造"，新版按证据分层重写为"禁止：编造…"，约束强度不降
    expect(prompt).toContain('禁止：编造');
    expect(prompt).toContain('严格 JSON');
  });
});

describe('② 阵容建议：recommended 必须引用 entries（防编造英雄）', () => {
  it('recommended 含不存在英雄 → 被过滤', () => {
    const raw = JSON.stringify({
      entries: [{ name: '英雄A', role: '坦克' }, { name: '英雄B', role: '输出' }],
      recommended: ['英雄A', '英雄B', '编造英雄X'],
      phase: '前期',
      basis: '页面可见的两名角色',
    });
    const r = parseRosterAdvice(raw, 'h')!;
    expect(r.entries).toHaveLength(2);
    expect(r.recommended).toEqual(['英雄A', '英雄B']);
    expect(r.recommended).not.toContain('编造英雄X');
  });

  it('空 entries → null；提示词禁止编造', () => {
    expect(parseRosterAdvice(JSON.stringify({ entries: [] }), 'h')).toBeNull();
    expect(buildRosterPrompt('英雄A', '页面文本')).toContain('禁止编造');
  });
});

describe('③ 配方生成与校验', () => {
  const analysis: PageGameAnalysis = {
    genre: 'idle',
    coreLoop: '领取+挂机',
    resources: [],
    interactables: [{ label: '每日签到' }, { label: '领取奖励' }, { label: '设置' }],
    host: 'game.example.com',
    generatedAt: Date.now(),
  };

  it('基于分析生成挂机骨架：只挑"领取类"可交互项', () => {
    const r = buildIdleRecipe(analysis);
    expect(r.id).toContain('game_example_com');
    expect(r.hosts).toContain('game.example.com');
    const texts = r.steps.flatMap((s: any) => s.texts || []);
    expect(texts).toContain('每日签到');
    expect(texts).toContain('领取奖励');
    expect(texts).not.toContain('设置');   // 非领取类不进挂机脚本
  });

  it('校验配方：合法 / 缺步骤 / 不支持的步骤类型', () => {
    expect(validateRecipe(buildIdleRecipe(analysis)).ok).toBe(true);
    expect(validateRecipe({ ...buildIdleRecipe(analysis), steps: [] }).ok).toBe(false);
    const bad = buildIdleRecipe(analysis);
    bad.steps = [{ kind: 'danger_delete_save' }];
    expect(validateRecipe(bad).ok).toBe(false);
  });

  it('host 匹配：精确 / 子域通配 / 不匹配', () => {
    const r = buildIdleRecipe(analysis);
    expect(recipeMatchesHost(r, 'https://game.example.com/play')).toBe(true);
    expect(recipeMatchesHost(r, 'https://other.com/')).toBe(false);
    const wild = { ...r, hosts: ['*.example.com'] };
    expect(recipeMatchesHost(wild, 'https://sub.example.com/x')).toBe(true);
  });
});
