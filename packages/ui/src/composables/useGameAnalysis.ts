/**
 * 游戏分析编排（2026-12-20，从 GameAnalysisPanel 抽出）。
 *
 * ★ 为什么不再做浮窗：用户口径「游戏分析不需要弹窗啊，就在对话里面显示就好了」。
 *   AI 浏览器里"分析结果"本质上是对话的一轮，开一层浮窗反而：
 *     · 遮挡游戏画面（本来就看不清玩法）
 *     · 与右侧对话栏抢位置（实测布局反复打架）
 *     · 结果无法追问 —— 用户看到"核心循环"想问第二句，浮窗里没有输入口
 *   ⇒ 结果作为一条 assistant 消息落进「页面对话」，可以接着追问、可以一键交给 AI 代玩。
 *
 * ★ 模型调用走渲染层 LlmClient（与首页每日分析同一条已验证通路）。
 *   旧实现在服务端 chatViaRow 直连，本机实测 `fetch failed`，导致"分析游戏"永远失败。
 */
import {
  buildGameAnalysisPrompt,
  filterRelevantSources,
  guessGenreHints,
  identifyGame,
  normalizeSources,
  parseGameAnalysis,
  type GameIdentity,
  type GameSource,
  type PageGameAnalysis,
} from '@yan-zhi/shared';
import { LlmClient } from '@yan-zhi/core';
import { api } from '../api/client';
import { usePlatformStore } from '../stores/platform';
import { useSettingsStore } from '../stores/settings';

export interface GameAnalysisInput {
  tabId: string;
  url: string;
  title?: string;
  pageText: string;
  /** 用户手动指定的游戏名（识别错时纠错，优先级最高） */
  gameName?: string;
  /** 是否联网查资料（默认开：canvas 小游戏没有正文） */
  useWeb?: boolean;
}

export interface GameAnalysisOutcome {
  ok: boolean;
  analysis?: PageGameAnalysis;
  sources: GameSource[];
  identity: GameIdentity;
  /** 失败原因分类，便于给用户可执行的下一步 */
  reason?: 'no-model' | 'no-identity' | 'empty-parse' | 'error';
  error?: string;
}

/** 取默认平台+模型建客户端（与浏览器首页每日分析同一口径，已验证可用）。 */
async function buildLlmClient(): Promise<LlmClient | null> {
  const ps = usePlatformStore();
  const settings = useSettingsStore();
  if (!ps.platforms.length) await ps.loadPlatforms();
  if (!ps.models.length) await ps.loadModels();
  const { defaultPlatformId, defaultModelId } = (settings.settings as any) || {};
  const llm = ps.models.find((m: any) => m.type === 'llm' && m.id === defaultModelId)
    || ps.models.find((m: any) => m.type === 'llm' && m.isDefault)
    || ps.models.find((m: any) => m.type === 'llm');
  const platform = llm && ps.platforms.find((p: any) => p.id === (llm.platformId || defaultPlatformId));
  if (!llm || !platform) return null;
  return new LlmClient(platform as any, llm as any);
}

/** 联网查该游戏的公开资料（服务端只做它有的能力：搜索后端与密钥）。 */
async function searchSources(name: string): Promise<GameSource[]> {
  if (!name) return [];
  try {
    const r: any = await api.post('/page-game/search', { name });
    const raw = normalizeSources(r?.data?.results, 8);
    // 抓取型源相关性闸：必应会把"咸鱼之王"召回成"闲鱼"，不拦就会喂垃圾给模型
    return filterRelevantSources(name, raw);
  } catch { return []; }
}

export async function analyzeGameInBrowser(input: GameAnalysisInput): Promise<GameAnalysisOutcome> {
  const identity: GameIdentity = String(input.gameName || '').trim()
    ? { name: String(input.gameName).trim(), confidence: 1, evidence: ['用户手动指定'] }
    : identifyGame({ url: input.url, title: input.title || '', pageText: input.pageText });

  const thinText = String(input.pageText || '').trim().length < 80;
  let sources: GameSource[] = [];
  if (input.useWeb !== false && identity.name && (thinText || identity.confidence < 0.8)) {
    sources = await searchSources(identity.name);
  }

  const client = await buildLlmClient();
  if (!client) {
    return { ok: false, sources, identity, reason: 'no-model', error: '拿不到可用模型（检查设置里的默认平台与模型）' };
  }
  let content = '';
  try {
    const resp: any = await client.chat([
      { role: 'system', content: '你是网页游戏分析助手，只输出 JSON。' },
      {
        role: 'user',
        content: buildGameAnalysisPrompt({
          pageText: input.pageText, url: input.url, title: input.title || '',
          identity, webResults: sources,
          genreHints: guessGenreHints({ url: input.url, title: input.title || '', pageText: input.pageText }),
        }),
      },
    ] as any);
    content = resp?.delta?.content || '';
  } catch (e: any) {
    return { ok: false, sources, identity, reason: 'error', error: String(e?.message || e) };
  }
  const analysis = parseGameAnalysis(content, (() => { try { return new URL(input.url).hostname; } catch { return ''; } })(), identity);
  if (!analysis) {
    const peek = String(content || '').replace(/\s+/g, ' ').slice(0, 200);
    return {
      ok: false, sources, identity,
      reason: !identity.name && thinText ? 'no-identity' : 'empty-parse',
      error: !identity.name && thinText
        ? '地址、标题和正文里都认不出游戏名。把游戏名发我一句（例如「分析 咸鱼之王」），我就联网查资料再分析。'
        : `模型没有返回可解析的 JSON${peek ? `（返回开头：${peek}）` : '（返回为空，换一个模型试试）'}`,
    };
  }
  analysis.sources = sources;
  return { ok: true, analysis, sources, identity };
}

const GENRE_CN: Record<string, string> = {
  idle: '放置/挂机', 'tower-defense': '塔防', card: '卡牌', 'turn-based': '回合制',
  action: '动作/射击', simulation: '模拟经营', unknown: '未识别',
};

/**
 * 把分析结果排成一条**对话消息**（markdown）。
 * ★ 排版原则：先给结论（是什么游戏、怎么玩），再给可操作清单与来源；
 *   来源必须是可点链接，用户能自己核——这是"AI 浏览器"和"聊天框"的差别。
 */
export function formatAnalysisMarkdown(o: GameAnalysisOutcome): string {
  const a = o.analysis!;
  const L: string[] = [];
  const conf = o.identity ? ` （置信度 ${(o.identity.confidence * 100).toFixed(0)}%）` : '';
  L.push(`**${o.identity?.name || '这个游戏'}** · ${GENRE_CN[a.genre] || a.genre}${conf}`);
  if (o.identity?.evidence?.length) L.push(`> 依据：${o.identity.evidence.join('；')}`);
  L.push('', `**核心循环**：${a.coreLoop}`);
  if (a.progress) L.push('', `**当前状态**：${a.progress}`);
  if (a.resources?.length) L.push('', `**资源**：${a.resources.map(r => r.name + (r.source ? `（${r.source}）` : '')).join('、')}`);
  if (a.interactables?.length) L.push('', `**页面上能点**：${a.interactables.map(i => i.label).slice(0, 12).join(' · ')}`);
  if (a.guides?.length) {
    L.push('', `**玩法要点**${a.basis === 'web' ? '（来自网络资料）' : a.basis === 'mixed' ? '（页面 + 网络）' : '（页面实测）'}：`);
    for (const g of a.guides) L.push(`- ${g}`);
  }
  if (o.sources?.length) {
    L.push('', '**资料来源**：');
    for (const s of o.sources.slice(0, 5)) L.push(`- [${s.title || s.url}](${s.url})`);
  }
  L.push('', '—— 要我按这个思路直接代玩吗？回一句「开始代玩」即可；也可以先问我任何一条。');
  return L.join('\n');
}
