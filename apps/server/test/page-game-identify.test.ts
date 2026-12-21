// 游戏识别 / 容错解析 / 缓存隔离（2026-12-20）。
//
// 用户报的是行为问题，不是样式问题：「除了分析图片，url 也可以分析出是什么游戏，然后百度啊
// 各种网站搜索资源信息去了解这个游戏，现在啥都分析不了」。
// 三条根因都能被纯函数测出来，所以这里真跑实现，不做静态断言：
//   ① 旧解析是裸 JSON.parse → 模型包一层 ```json 就 null → 永远"分析不出结果"；
//   ② 旧提示词只吃页面可见文本 → canvas 小游戏正文为空 → 无解；
//   ③ 旧缓存按 host → 同一小游戏站点的两款游戏共用一份分析。
import { describe, it, expect } from 'vitest';
import {
  identifyGame,
  filterRelevantSources,
  guessGenreHints,
  buildGenreRecipeSkeleton,
  validateRecipe,
  extractJsonObject,
  normalizeSources,
  parseGameAnalysis,
  buildGameAnalysisPrompt,
} from '@yan-zhi/shared';
import { cacheKeyFor } from '../src/services/page-game-analyzer.js';

describe('① URL / 标题识别游戏身份', () => {
  it('书名号优先（最接近官方名）', () => {
    const r = identifyGame({ url: 'https://x.com/play', title: '游戏中心', pageText: '《咸鱼之王》每日任务' });
    expect(r.name).toBe('咸鱼之王');
    expect(r.confidence).toBeGreaterThan(0.8);
    expect(r.evidence.join()).toContain('书名号');
  });

  it('标题去掉站点后缀', () => {
    const r = identifyGame({ url: 'https://x.com/y', title: '疯狂骑士团-微信小游戏' });
    expect(r.name).toBe('疯狂骑士团');
  });

  it('URL 查询参数', () => {
    const r = identifyGame({ url: 'https://x.com/play?gameName=口袋奇兵' });
    expect(r.name).toBe('口袋奇兵');
  });

  it('★ 路径 slug 只给低置信并标明是代号（不能拿 sc33t 冒充中文名去搜）', () => {
    const r = identifyGame({ url: 'https://wanyiwan.top/game/sc33t', title: '', pageText: '' });
    expect(r.name).toBe('sc33t');
    expect(r.confidence).toBeLessThan(0.5);
    expect(r.evidence.join()).toContain('代号');
  });

  it('什么都认不出时返回空名（上层据此提示用户手填，而不是硬编）', () => {
    const r = identifyGame({ url: 'https://example.com/', title: '', pageText: '' });
    expect(r.name).toBe('');
    expect(r.confidence).toBe(0);
  });
});

describe('② 模型输出容错解析（"啥都分析不了"的第一根因）', () => {
  it('裸 JSON 能解析', () => {
    const r = parseGameAnalysis('{"coreLoop":"收菜升级","genre":"idle"}', 'a.com');
    expect(r?.coreLoop).toBe('收菜升级');
  });

  it('★★★ 包在 ```json 代码块里也能解析（旧实现这里直接 null）', () => {
    const r = parseGameAnalysis('```json\n{"coreLoop":"收菜升级","genre":"idle"}\n```', 'a.com');
    expect(r, '★ 代码围栏又解析失败了').not.toBeNull();
    expect(r?.genre).toBe('idle');
  });

  it('★★★ 前后带说明文字也能解析（模型最爱这么干）', () => {
    const r = parseGameAnalysis('好的，以下是分析结果：\n{"coreLoop":"推图挂机","genre":"idle"}\n希望有帮助。', 'a.com');
    expect(r?.coreLoop).toBe('推图挂机');
  });

  it('缺核心循环仍然判失败（不给没价值的产物）', () => {
    expect(parseGameAnalysis('{"genre":"idle"}', 'a.com')).toBeNull();
  });

  it('extractJsonObject 对嵌套/字符串内花括号不误切', () => {
    expect(extractJsonObject('x {"a":"{不是结束}","b":2} y')).toEqual({ a: '{不是结束}', b: 2 });
  });

  it('解析结果带上身份与攻略字段', () => {
    const id = { name: '咸鱼之王', confidence: 0.85, evidence: ['书名号'] };
    const r = parseGameAnalysis('{"coreLoop":"推图","guides":["每日先领体力"],"basis":"mixed"}', 'a.com', id);
    expect(r?.game?.name).toBe('咸鱼之王');
    expect(r?.guides).toEqual(['每日先领体力']);
    expect(r?.basis).toBe('mixed');
  });
});

describe('③ 提示词分层证据（canvas 小游戏不再无解）', () => {
  it('正文为空时明确告知模型"这是 canvas，正常"，并允许用联网资料', () => {
    const p = buildGameAnalysisPrompt({
      pageText: '', url: 'https://wanyiwan.top/game/sc33t', title: '',
      identity: { name: 'sc33t', confidence: 0.35, evidence: ['URL 代号'] },
      webResults: [{ title: 'sc33t 攻略', url: 'https://g.com/a', snippet: '开局先升级' }],
    });
    expect(p).toContain('canvas/WebGL');
    expect(p).toContain('sc33t 攻略');
    expect(p).toContain('页面实测文本 > 联网资料 > URL/标题推断');
    expect(p).toContain('guides');
  });

  it('没联网资料时也照样给得出提示（不崩、不假装查过）', () => {
    const p = buildGameAnalysisPrompt({ pageText: '每日签到', url: 'https://a.com', title: 'A' });
    expect(p).toContain('本次没有外部资料');
  });
});

describe('⑥ 类型分派：塔防 / 射击 / 卡牌不再套同一套"签到收菜"（2026-12-20 用户点名）', () => {
  const mk = (genre: string, labels: string[]): PageGameAnalysis => ({
    genre: genre as any, coreLoop: 'x', resources: [],
    interactables: labels.map(l => ({ label: l })), generatedAt: Date.now(), host: 'g.com',
  });

  it('★ 类型先验能从标题/URL 里命中（只作线索）', () => {
    const h = guessGenreHints({ title: '王国守卫战2 塔防', url: 'https://x/g', pageText: '' });
    expect(h.some((z) => z.genre === 'tower-defense')).toBe(true);
    expect(guessGenreHints({ title: '卡牌召唤师', url: '', pageText: '' }).some(z => z.genre === 'card')).toBe(true);
    expect(guessGenreHints({ title: '', url: 'https://x/shooter-arena', pageText: '' }).some(z => z.genre === 'action')).toBe(true);
    expect(guessGenreHints({ title: '普通页面', url: 'https://x', pageText: '' })).toEqual([]);
  });

  it('★★★ 塔防骨架含"开局/建造/升级/下一波"，不含收菜', () => {
    const r = buildGenreRecipeSkeleton(mk('tower-defense', ['开始闯关', '建造箭塔', '升级', '每日签到']));
    const flat = JSON.stringify(r.steps);
    expect(flat).toContain('开始闯关');
    expect(flat).toContain('建造箭塔');
    expect(flat).toContain('下一波');           // 波次推进语义
    expect(r.id).toContain('tower-defense');
    expect(validateRecipe(r).ok).toBe(true);
  });

  it('★★★ 卡牌骨架是"出牌 → 结束回合"的回合循环', () => {
    const r = buildGenreRecipeSkeleton(mk('card', ['出牌', '结束回合', '签到']));
    const flat = JSON.stringify(r.steps);
    expect(flat).toContain('出牌');
    expect(flat).toContain('结束回合');
  });

  it('★★★ 动作/射击给通用键位循环（canvas 没 DOM 时唯一可行形态）', () => {
    const r = buildGenreRecipeSkeleton(mk('action', []));
    const keys = r.steps.filter((s: any) => s.kind === 'key').map((s: any) => s.key);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys).toContain('Space');
  });

  it('★ 放置类仍走签到/领取（老行为不回退）', () => {
    const r = buildGenreRecipeSkeleton(mk('idle', ['每日签到', '领取奖励', '开始战斗']));
    const flat = JSON.stringify(r.steps);
    expect(flat).toContain('每日签到');
    expect(flat).toContain('领取奖励');
  });

  it('★ 不同类型产出的骨架必须不同（防"万物皆收菜"回归）', () => {
    const td = JSON.stringify(buildGenreRecipeSkeleton(mk('tower-defense', ['建造', '开始'])).steps);
    const card = JSON.stringify(buildGenreRecipeSkeleton(mk('card', ['出牌', '结束回合'])).steps);
    const act = JSON.stringify(buildGenreRecipeSkeleton(mk('action', [])).steps);
    expect(td).not.toBe(card);
    expect(act).not.toBe(td);
  });

  it('★ 提示词带上类型先验且声明"仅线索"', () => {
    const p = buildGameAnalysisPrompt({
      pageText: '', url: 'https://x/td', title: '守卫战',
      genreHints: [{ genre: 'tower-defense', word: '塔防' }],
    });
    expect(p).toContain('类型先验');
    expect(p).toContain('tower-defense');
  });
});

describe('⑤ 抓取型搜索源的相关性闸（真机实测：必应把"咸鱼之王"召回成"闲鱼"）', () => {

  it('★ 不含游戏名的结果一律丢弃（宁缺毋滥，防模型顺垃圾编玩法）', () => {
    const src = [
      { title: '咸鱼之王攻略大全', url: 'https://a.com/1', snippet: '开局先升级' },
      { title: '闲鱼电脑版网页版入口', url: 'https://b.com/2', snippet: '二手交易' },
      { title: 'goofish 搜索', url: 'https://c.com/3', snippet: '' },
    ];
    const kept = filterRelevantSources('咸鱼之王', src);
    expect(kept.map(k => k.url)).toEqual(['https://a.com/1']);
  });

  it('空白/超短名不设闸（避免把一切过滤光）', () => {
    const src = [{ title: 'x', url: 'https://a.com' }];
    expect(filterRelevantSources('', src)).toEqual(src);
  });

  it('名字带标点/空格也能匹配', () => {
    const kept = filterRelevantSources('咸鱼 之王', [{ title: '《咸鱼之王》新手指南', url: 'https://a.com', snippet: '' }]);
    expect(kept.length).toBe(1);
  });
});

describe('④ 缓存按游戏身份隔离（同站两款游戏不再互相污染）', () => {

  it('★★★ 同 host 不同游戏 → 不同缓存键', () => {
    const a = cacheKeyFor('wanyiwan.top', { name: '游戏A', confidence: 0.9, evidence: [] }, 'https://wanyiwan.top/game/aaa');
    const b = cacheKeyFor('wanyiwan.top', { name: '游戏B', confidence: 0.9, evidence: [] }, 'https://wanyiwan.top/game/bbb');
    expect(a, '★ 又退回按 host 缓存了').not.toBe(b);
    expect(a).toContain('wanyiwan.top');
  });

  it('识别不出名字时用 URL 路径兜底，仍能区分两款游戏', () => {
    const a = cacheKeyFor('x.com', { name: '', confidence: 0, evidence: [] }, 'https://x.com/game/one');
    const b = x2();
    expect(a).not.toBe(b);
    function x2() { return cacheKeyFor('x.com', { name: '', confidence: 0, evidence: [] }, 'https://x.com/game/two'); }
  });

  it('normalizeSources 去重、丢非法链接、限条数', () => {
    const s = normalizeSources([
      { title: 'a', url: 'https://a.com' }, { title: 'a2', url: 'https://a.com' },
      { title: 'bad', url: 'javascript:alert(1)' }, { title: 'c', url: 'https://c.com', snippet: 'x' },
    ]);
    expect(s.map((x) => x.url)).toEqual(['https://a.com', 'https://c.com']);
  });
});
