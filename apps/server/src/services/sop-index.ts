/**
 * A2 · L1 极简 SOP 索引（2026-12-30）。
 *
 * 经验档案/SOP 正文不常驻系统提示词，也不随 `api_experience_read()` 全量灌入：
 * 只在按需读取时给出 ≤500 字符的「标题 + 一句话 + id」目录，按当前任务文本 Top-5 召回，
 * 正文仍走 `api_experience_read({topic})` / `api_skill_get({id})`。
 *
 * 纯函数、零 IO，可穷举单测。
 */
import { recallTopK, type RecallCandidate } from './context-recall.js';
import type { ExperienceFileSummary } from './experience.js';

export const SOP_INDEX_TOP_K = 5;
export const SOP_INDEX_MAX_CHARS = 500;
const SOP_INDEX_HEADER = 'L1 SOP 索引（正文按需 api_experience_read(topic) / api_skill_get(id)）：\n';

export interface SopIndexEntry extends RecallCandidate {
  /** 按需取正文用的 id（经验档案 topic 或技能 id） */
  id: string;
  title: string;
  /** 一句话摘要 */
  summary: string;
}

export interface BuiltSopIndex {
  text: string;
  entries: SopIndexEntry[];
  omitted: number;
}

/** 经验档案摘要 → L1 索引条目（topic 既是 id 也是召回关键词） */
export function experiencesToSopEntries(summaries: readonly ExperienceFileSummary[]): SopIndexEntry[] {
  return summaries.map((s) => ({
    id: s.topic,
    key: s.topic,
    title: s.title || s.topic,
    summary: s.summary || '',
    description: `${s.summary} ${s.topic.replace(/[/\-_]+/g, ' ')}`,
    keywords: [s.topic, ...s.topic.split(/[/\-_]+/).filter(Boolean)],
  }));
}

/**
 * 按当前任务文本召回 Top-K，拼成 ≤500 字符的极简索引。
 * 无任务文本 / 无命中 → 返回空串（不浪费上下文），omitted 仍给出总数。
 */
export function buildSopIndex(
  entries: readonly SopIndexEntry[],
  query: string | null | undefined,
  opts: { topK?: number; maxChars?: number } = {},
): BuiltSopIndex {
  const topK = opts.topK ?? SOP_INDEX_TOP_K;
  const maxChars = opts.maxChars ?? SOP_INDEX_MAX_CHARS;
  const r = recallTopK(entries, query, { topK, minScore: 1 });
  const chosen = r.scored.map((x) => x.item);
  if (!chosen.length || !String(query || '').trim()) {
    return { text: '', entries: [], omitted: entries.length };
  }

  const lines: string[] = [];
  let used = SOP_INDEX_HEADER.length;
  for (const e of chosen) {
    const desc = e.summary.replace(/\s+/g, ' ').slice(0, 90);
    let line = `- [${e.id}] ${e.title.replace(/\s+/g, ' ').slice(0, 50)}`;
    if (desc) line += ` — ${desc}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  const omitted = entries.length - lines.length;
  const text = lines.length
    ? SOP_INDEX_HEADER + lines.join('\n') + (omitted > 0 ? `\n…另有 ${omitted} 条，按需查` : '')
    : '';
  return { text: text.slice(0, maxChars), entries: chosen, omitted };
}
