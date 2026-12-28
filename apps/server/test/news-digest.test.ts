import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import type { NewsItem } from '@yan-zhi/shared';
import {
  DEFAULT_DIGEST_PREFS,
  buildDigestFromItems,
  clusterNearDuplicates,
  deriveInterestTerms,
  getDigestPrefs,
  normalizeTitle,
  saveDigestPrefs,
  scoreItem,
  titleTokens,
} from '../src/services/news-digest.js';

const USER = 'u_digest_test';
const NOW = Date.parse('2026-12-28T09:00:00Z');

const item = (over: Partial<NewsItem> = {}): NewsItem => ({
  id: over.id || `i${Math.random().toString(36).slice(2, 8)}`,
  title: '某公司发布新款芯片',
  summary: '性能提升明显',
  source: '例子源A',
  category: 'tech',
  categoryLabel: '科技',
  publishedAt: NOW - 3_600_000,
  url: 'https://a.example.com/1',
  ...over,
});

function prefs(over: Partial<typeof DEFAULT_DIGEST_PREFS> = {}) {
  return { ...DEFAULT_DIGEST_PREFS, enabled: true, ...over };
}

describe('news-digest：标题归一与 token 化', () => {
  it('normalizeTitle 去掉标点空白并转小写', () => {
    expect(normalizeTitle('  华强北的「新」订单！ ')).toBe('华强北的新订单');
    expect(normalizeTitle('Hello, World!')).toBe('helloworld');
  });

  it('中文按二元组、拉丁按词切 token', () => {
    const t = titleTokens('华强北 new orders');
    expect(t.has('华强')).toBe(true);
    expect(t.has('强北')).toBe(true);
    expect(t.has('new')).toBe(true);
    expect(t.has('orders')).toBe(true);
  });
});

describe('news-digest：同题聚合（多源交叉验证的内核）', () => {
  it('同一件事被两个源报道 ⇒ 只留一条，merged=2', () => {
    const clusters = clusterNearDuplicates([
      item({ id: 'a', title: '某公司发布新款芯片 性能提升明显', source: '源A', url: 'https://a.example.com/1' }),
      item({ id: 'b', title: '某公司发布新款芯片，性能提升明显', source: '源B', url: 'https://b.example.com/2' }),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].merged).toBe(2);
  });

  it('同一源的重复不额外计热度', () => {
    const clusters = clusterNearDuplicates([
      item({ id: 'a', title: '台风登陆华南', source: '源A' }),
      item({ id: 'b', title: '台风登陆华南地区', source: '源A' }),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].merged).toBe(1);
  });

  it('不同事件不会被并成一簇', () => {
    const clusters = clusterNearDuplicates([
      item({ id: 'a', title: '某公司发布新款芯片' }),
      item({ id: 'b', title: '全国铁路旅客运输创历史新高' }),
    ]);
    expect(clusters).toHaveLength(2);
  });
});

describe('news-digest：打分可解释', () => {
  it('关键词命中 +3 且写入 reasons', () => {
    const ctx = { prefs: prefs(), keywordGroups: [['芯片']], interestTerms: [], weightOf: () => 1, now: NOW };
    const s = scoreItem(item(), ctx);
    expect(s.score).toBeGreaterThan(0);
    expect(s.reasons.some((r) => r.includes('芯片'))).toBe(true);
  });

  it('同义词组内任一词命中即算一次（不重复加分）', () => {
    const ctx = { prefs: prefs(), keywordGroups: [['芯片', '处理器', 'soc']], interestTerms: [], weightOf: () => 1, now: NOW };
    const s = scoreItem(item({ title: '某公司发布新款处理器', summary: '采用新 soc 架构' }), ctx);
    expect(s.reasons.filter((r) => r.includes('命中关键词')).length).toBe(1);
  });

  it('跨源热度加成', () => {
    const ctx = { prefs: prefs(), keywordGroups: [], interestTerms: [], weightOf: () => 1, now: NOW };
    const alone = scoreItem(item(), ctx, { mergedFrom: 1 });
    const hot = scoreItem(item(), ctx, { mergedFrom: 3 });
    expect(hot.score).toBeGreaterThan(alone.score);
    expect(hot.reasons.some((r) => r.includes('3 个来源'))).toBe(true);
  });

  it('源权重生效并可被 reasons 说明', () => {
    const low = scoreItem(item(), { prefs: prefs(), keywordGroups: [['芯片']], interestTerms: [], weightOf: () => 1, now: NOW });
    const high = scoreItem(item(), { prefs: prefs(), keywordGroups: [['芯片']], interestTerms: [], weightOf: () => 2, now: NOW });
    expect(high.score).toBeCloseTo(low.score * 2, 1);
    expect(high.reasons.some((r) => r.includes('源权重'))).toBe(true);
  });

  it('越旧分数越低（时效衰减），且衰减被写进 reasons', () => {
    const ctx = { prefs: prefs(), keywordGroups: [['芯片']], interestTerms: [], weightOf: () => 1, now: NOW };
    const fresh = scoreItem(item({ publishedAt: NOW - 3_600_000 }), ctx);
    const old = scoreItem(item({ publishedAt: NOW - 40 * 3_600_000 }), ctx);
    expect(fresh.score).toBeGreaterThan(old.score);
    expect(old.reasons.some((r) => r.includes('时效衰减'))).toBe(true);
  });

  it('没有任何命中时分数为 0，不会产生「不知道为啥进榜」的条目', () => {
    const ctx = { prefs: prefs(), keywordGroups: [['完全不相干的词']], interestTerms: [], weightOf: () => 1, now: NOW };
    expect(scoreItem(item({ title: '今天的天气' }), ctx).score).toBe(0);
  });
});

describe('news-digest：日报组装', () => {
  it('低于分数线的不进日报；分区之间不重复', () => {
    const items = [
      item({ id: 'k1', title: '某公司发布新款芯片', source: '源A' }),
      item({ id: 'k2', title: '某公司发布新款芯片', source: '源B' }),
      item({ id: 'k3', title: '毫不相干的八卦新闻', source: '源C' }),
    ];
    const payload = buildDigestFromItems({
      items,
      prefs: prefs({ keywords: [['芯片']], minScore: 3 }),
      now: NOW,
    });
    const all = payload.sections.flatMap((s) => s.items.map((i) => i.itemId));
    expect(all).not.toContain('k3');
    expect(new Set(all).size).toBe(all.length);
    expect(payload.stats.scanned).toBe(3);
    expect(payload.stats.clusters).toBe(2);
    expect(payload.stats.picked).toBe(all.length);
  });

  it('多源热议条目即使没命中关键词也会单独成区', () => {
    const payload = buildDigestFromItems({
      items: [
        item({ id: 'h1', title: '全国铁路旅客运输创历史新高', source: '源A' }),
        item({ id: 'h2', title: '全国铁路旅客运输创历史新高', source: '源B' }),
        item({ id: 'h3', title: '全国铁路旅客运输创历史新高', source: '源C' }),
      ],
      prefs: prefs({ keywords: [['不会命中的词']], minScore: 99 }),
      now: NOW,
    });
    const hot = payload.sections.find((s) => s.label === '多源热议');
    expect(hot?.items).toHaveLength(1);
    expect(hot!.items[0].mergedFrom).toBe(3);
  });

  it('空输入产出空日报而不是报错（用户没订阅任何源时的真实形态）', () => {
    const payload = buildDigestFromItems({ items: [], prefs: prefs(), now: NOW });
    expect(payload.sections).toHaveLength(0);
    expect(payload.stats).toEqual({ scanned: 0, clusters: 0, picked: 0 });
  });

  it('day 缺省用本地日', () => {
    const payload = buildDigestFromItems({ items: [], prefs: prefs(), now: NOW });
    expect(payload.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('news-digest：设置', () => {
  afterEach(() => {
    db.prepare('DELETE FROM app_config WHERE key = ?').run(`news.digest.settings:${USER}`);
    db.prepare('DELETE FROM note WHERE user_id = ?').run(USER);
  });

  it('★ 默认关闭（红线 2：不静默改变现有行为）', () => {
    expect(DEFAULT_DIGEST_PREFS.enabled).toBe(false);
    expect(getDigestPrefs('no_such_user_ever').enabled).toBe(false);
  });

  it('字符串组也能被归一成关键词数组（前端 textarea 直接写「芯片,处理器」的形态）', () => {
    const saved = saveDigestPrefs(USER, { enabled: true, keywords: [['芯片, 处理器'], ['机器人']] as any });
    expect(saved.keywords).toEqual([['芯片', '处理器'], ['机器人']]);
    const reread = getDigestPrefs(USER);
    expect(reread.enabled).toBe(true);
    expect(reread.keywords).toEqual([['芯片', '处理器'], ['机器人']]);
  });

  it('minScore 不接受负数把什么都捞进日报', () => {
    expect(saveDigestPrefs(USER, { minScore: -5 }).minScore).toBe(0);
  });

  it('deriveInterestTerms：没有笔记时返回空数组，不碰模型', async () => {
    expect(await deriveInterestTerms(USER)).toEqual([]);
  });
});
