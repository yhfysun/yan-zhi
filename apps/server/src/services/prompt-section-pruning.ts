/**
 * 系统提示词「模型自裁剪」纯函数层 + 会话级裁剪状态（2026-12-29）。
 *
 * 需求：让大模型自己判断当前系统提示词里哪些段与任务无关，并**从下一次请求起**不再发送，
 * 而不是全靠静态关键词召回猜。零额外 LLM 调用：主循环里模型正常发起一次工具调用即可。
 *
 * 机制：
 *   ① `splitPromptSections` 把最终系统提示词按 `---` 分隔线与 `## ` 标题拆成带稳定编号的段
 *      （S:0 前导身份段、S:1…S:n），编号在会话内稳定；
 *   ② `formatPrunablePrompt` 过滤掉已剔除段，并附一段「可裁剪段清单 + 工具用法」提示；
 *   ③ 会话级 `prunePromptSections` / `restorePromptSections` 记录状态，每轮组 messages 时生效；
 *   ④ 核心身份段（S:0）与工具协议段（含 `[TOOL_CALL]` 或「工具调用（文本模式）」）受保护，
 *      不可剔除，避免模型把执行协议剪掉后彻底失能。
 *
 * 纯函数与状态分离：拆段/过滤/格式化可脱离 DB 穷举单测；状态仅内存 Map（重启即恢复默认）。
 */

export interface PromptSection {
  /** 稳定编号：S:0 / S:1 ... */
  id: string;
  /** 段标题（前 28 字），供模型判断相关性 */
  label: string;
  /** 受保护段不可剔除 */
  protected: boolean;
  text: string;
}

/** 受保护标题/内容特征：身份与工具协议不能剪 */
const PROTECTED_TEXT_RE = /\[TOOL_CALL\]|工具调用（文本模式）|## 提示词自裁剪/;
const MAX_STATE_CONVS = 500;
const FOOTER_MAX_CHARS = 900;

export function splitPromptSections(raw: string): PromptSection[] {
  const text = String(raw || '').trim();
  if (!text) return [];
  const lines = text.split('\n');
  const chunks: string[] = [];
  let cur: string[] = [];

  const flush = () => {
    const body = cur.join('\n').trim();
    if (body) chunks.push(body);
    cur = [];
  };

  for (const line of lines) {
    if (line.trim() === '---' && cur.some((l) => l.trim())) {
      flush();
      continue;
    }
    if (/^##\s+/.test(line) && cur.some((l) => l.trim())) {
      flush();
    }
    cur.push(line);
  }
  flush();

  return chunks.map((body, index) => {
    const heading = body.split('\n').find((l) => /^##\s+/.test(l)) || '';
    const label = heading.replace(/^#+\s*/, '').trim().slice(0, 28) || '前导说明';
    return {
      id: `S:${index}`,
      label,
      protected: index === 0 || PROTECTED_TEXT_RE.test(body),
      text: body,
    };
  });
}

/** 过滤掉已剔除段；受保护段始终保留 */
export function applyPromptPruning(
  sections: readonly PromptSection[],
  prunedIds: ReadonlySet<string>,
): { sections: PromptSection[]; removed: PromptSection[] } {
  const kept: PromptSection[] = [];
  const removed: PromptSection[] = [];
  for (const s of sections) {
    if (!s.protected && prunedIds.has(s.id)) removed.push(s);
    else kept.push(s);
  }
  return { sections: kept, removed };
}

/** 拼出带自裁剪清单的最终系统提示词 */
export function formatPrunablePrompt(
  raw: string,
  prunedIds: ReadonlySet<string>,
  conversationId?: string | null,
): { text: string; sections: PromptSection[]; removed: PromptSection[] } {
  // 幂等：先剥掉上一轮附上的自裁剪清单/剔除说明，避免重复叠加
  const cleaned = String(raw || '')
    .replace(/\n\n## 提示词自裁剪（按需）[\s\S]*$/, '')
    .replace(/\n\n（已按模型判断剔除 [^\n]*）/g, '')
    .trim();
  const all = splitPromptSections(cleaned);
  if (conversationId) {
    knownSectionsByConv.set(String(conversationId), all);
    while (knownSectionsByConv.size > MAX_STATE_CONVS) {
      const oldest = knownSectionsByConv.keys().next().value;
      if (oldest === undefined) break;
      knownSectionsByConv.delete(oldest);
    }
  }
  const { sections: active, removed } = applyPromptPruning(all, prunedIds);
  const prunable = active.filter((s) => !s.protected);
  const parts = active.map((s) => s.text);
  if (prunable.length) {
    const lines = ['## 提示词自裁剪（按需）',
      '若上面某段与当前任务无关，调用 `prompt_prune_sections` { ids: ["S:2"] } 剔除，从下一次请求起不再发送该段（省 token）；需要时用 `prompt_restore_sections` 恢复。',
      '当前可裁剪段：' + prunable.map((s) => `${s.id} ${s.label}`).join('；'),
    ];
    let footer = lines.join('\n');
    if (footer.length > FOOTER_MAX_CHARS) footer = footer.slice(0, FOOTER_MAX_CHARS) + '…';
    parts.push(footer);
  }
  if (removed.length) {
    parts.push(`（已按模型判断剔除 ${removed.length} 段无关提示词：${removed.map((s) => s.id).join('、')}；可用 prompt_restore_sections 恢复）`);
  } else {
    // 去掉上一轮留下的剔除说明，避免重复叠加
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i].startsWith('（已按模型判断剔除 ')) parts.splice(i, 1);
    }
  }
  return { text: parts.join('\n\n'), sections: all, removed };
}

// ── 会话级裁剪状态（内存，重启即回到默认全量） ──
const prunedByConv = new Map<string, Set<string>>();
/** 最近一次组装系统提示词时拆出的段，供 prune 工具校验 id/受保护段 */
const knownSectionsByConv = new Map<string, PromptSection[]>();

function normalizeIds(ids: readonly string[] | undefined | null): string[] {
  return [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean))];
}

export function getPrunedPromptSections(conversationId: string | null | undefined): ReadonlySet<string> {
  return prunedByConv.get(String(conversationId || '')) || new Set<string>();
}

export function prunePromptSections(
  conversationId: string | null | undefined,
  ids: readonly string[] | undefined | null,
  rawPrompt?: string,
): { pruned: string[]; ignored: string[]; stillActive: string[] } {
  const key = String(conversationId || '');
  let sections = knownSectionsByConv.get(key);
  if (!sections && rawPrompt) {
    sections = splitPromptSections(rawPrompt);
    knownSectionsByConv.set(key, sections);
  }
  sections = sections || [];
  const byId = new Map(sections.map((s) => [s.id, s]));
  const pruned: string[] = [];
  const ignored: string[] = [];
  for (const id of normalizeIds(ids)) {
    const s = byId.get(id);
    if (!s) { ignored.push(id); continue; }
    if (s.protected) { ignored.push(id); continue; }
    pruned.push(id);
  }
  const set = prunedByConv.get(key) || new Set<string>();
  for (const id of pruned) set.add(id);
  if (set.size) {
    prunedByConv.delete(key);
    prunedByConv.set(key, set);
    while (prunedByConv.size > MAX_STATE_CONVS) {
      const oldest = prunedByConv.keys().next().value;
      if (oldest === undefined) break;
      prunedByConv.delete(oldest);
    }
  }
  const stillActive = applyPromptPruning(sections, set).sections.filter((s) => !s.protected).map((s) => s.id);
  return { pruned, ignored, stillActive };
}

export function restorePromptSections(
  conversationId: string | null | undefined,
  opts?: { ids?: readonly string[]; all?: boolean },
): { restored: string[] } {
  const key = String(conversationId || '');
  const current = prunedByConv.get(key);
  if (!current) return { restored: [] };
  const restored = opts?.all ? [...current] : normalizeIds(opts?.ids).filter((id) => current.has(id));
  for (const id of restored) current.delete(id);
  if (!current.size) prunedByConv.delete(key);
  return { restored };
}

export function __resetPromptPruningState(): void {
  prunedByConv.clear();
  knownSectionsByConv.clear();
}

export const PROMPT_PRUNE_TOOL_DEF = {
  name: 'prompt_prune_sections',
  description: '剔除系统提示词中与当前任务无关的段，从下一次请求起不再发送，节省上下文 token。'
    + '先按「提示词自裁剪」清单里的段号选 S:N；不要剔除身份段与工具协议段（会自动忽略）。'
    + '误剔可用 prompt_restore_sections 恢复。',
  inputSchema: {
    type: 'object',
    properties: {
      ids: { type: 'array', items: { type: 'string' }, description: '要剔除的段号数组，如 ["S:2","S:4"]' },
    },
    required: ['ids'],
  },
} as const;

export const PROMPT_RESTORE_TOOL_DEF = {
  name: 'prompt_restore_sections',
  description: '恢复被 prompt_prune_sections 剔除的系统提示词段；任务转向新主题时用它把相关段找回来。',
  inputSchema: {
    type: 'object',
    properties: {
      ids: { type: 'array', items: { type: 'string' }, description: '要恢复的段号数组' },
      all: { type: 'boolean', description: 'true = 恢复全部已剔除段' },
    },
    required: [],
  },
} as const;
