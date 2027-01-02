// 决策简报卡数据口径（2027-01-02；依据 daily_stock_analysis 三层简报结构）
// ★ 合规：仅做信息整合展示，涨红跌绿走 tokens --up/--down（中国习惯）；
//   常驻免责声明；每条结论可展开来源，不提供投资建议。
export type BriefSignal = 'buy' | 'watch' | 'sell';

export interface BriefItem {
  code: string;
  signal: BriefSignal;
  score: number;
  note?: string;
  sources?: string[];
}

export interface DecisionBrief {
  title: string;
  generatedAt: string;
  dataSource: string;
  items: BriefItem[];
  risks: string[];
  catalysts: string[];
  marketReview?: string;
}

export const DISCLAIMER = '仅供参考的信息整合展示，不构成投资建议';

export function signalLabel(signal: BriefSignal): string {
  return signal === 'buy' ? '买入观察' : signal === 'watch' ? '观望' : '减仓观察';
}

/** 从含结构化行的助手文本解析简报（无匹配返回 null，不造假数据） */
export function parseDecisionBrief(text: string): DecisionBrief | null {
  const lines = String(text || '').split(/\r?\n/);
  const items: BriefItem[] = [];
  for (const line of lines) {
    const m = /^\s*([A-Za-z0-9._-]{2,12})\s*\|\s*(buy|watch|sell)\s*\|\s*(\d{1,3})\s*(?:\|\s*(.+))?$/i.exec(line);
    if (!m) continue;
    const score = Math.min(100, Math.max(0, Number(m[3])));
    items.push({ code: m[1], signal: m[2].toLowerCase() as BriefSignal, score, note: m[4]?.trim() });
  }
  if (!items.length) return null;
  const title = lines.find((l) => /^#\s*/.test(l))?.replace(/^#\s*/, '').trim() || '决策简报';
  return {
    title,
    generatedAt: '',
    dataSource: '助手整合',
    items,
    risks: lines.filter((l) => /^风险[：:]/.test(l.trim())).map((l) => l.replace(/^风险[：:]/, '').trim()),
    catalysts: lines.filter((l) => /^催化[：:]/.test(l.trim())).map((l) => l.replace(/^催化[：:]/, '').trim()),
    marketReview: lines.find((l) => /^大盘[：:]/.test(l.trim()))?.replace(/^大盘[：:]/, '').trim(),
  };
}
