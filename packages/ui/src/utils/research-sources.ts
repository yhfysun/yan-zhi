export type ResearchAction = 'search' | 'read' | 'transcript';
export type ResearchStepStatus = 'running' | 'ok' | 'partial' | 'error';

export interface ResearchBudget {
  action: ResearchAction;
  used: number;
  limit: number;
  remaining: number;
  resetAt: number;
  maxSources: number;
  maxChars: number;
  timeoutMs: number;
  requestedSources?: number;
  truncated?: boolean;
}

export interface ResearchFailure {
  channel: string;
  code: string;
  message: string;
  hint: string;
}

export interface ResearchComment {
  author: string;
  text: string;
  likes?: number;
  publishedAt?: string;
}

export interface ResearchSource {
  sourceId: string;
  channel: string;
  title: string;
  url: string;
  author: string;
  publishedAt: string;
  summary: string;
  content: string;
  contentLoaded: boolean;
  truncated: boolean;
  toolCallId: string;
  updatedAt?: number;
  images?: string[];
  comments?: ResearchComment[];
  warnings?: string[];
}

export interface ResearchStep {
  toolCallId: string;
  action: ResearchAction;
  toolName: string;
  query: string;
  url: string;
  sourceId: string;
  status: ResearchStepStatus;
  sourceIds: string[];
  failures: ResearchFailure[];
  budget?: ResearchBudget;
  error?: {
    code: string;
    message: string;
    hint: string;
  };
}

export interface ResearchSourceGroup {
  channel: string;
  label: string;
  sources: ResearchSource[];
}

export interface ResearchConversationState {
  sources: ResearchSource[];
  groups: ResearchSourceGroup[];
  steps: ResearchStep[];
  failures: ResearchFailure[];
  latestBudget?: ResearchBudget;
}

export const RESEARCH_CHANNEL_LABELS: Record<string, string> = {
  web: '网页',
  bilibili: 'B 站',
  github: 'GitHub',
  xiaohongshu: '小红书',
  youtube: 'YouTube',
  v2ex: 'V2EX',
  xueqiu: '雪球',
};

const CHANNEL_ORDER = ['web', 'bilibili', 'github', 'xiaohongshu', 'youtube', 'v2ex', 'xueqiu'];
const RESEARCH_TOOL_ACTIONS: Record<string, ResearchAction> = {
  research_search: 'search',
  research_read: 'read',
  research_transcript: 'transcript',
};

interface RawResearchItem {
  id?: unknown;
  sourceId?: unknown;
  channel?: unknown;
  title?: unknown;
  url?: unknown;
  author?: unknown;
  publishedAt?: unknown;
  text?: unknown;
}

interface RawResearchPayload {
  ok?: unknown;
  partial?: unknown;
  query?: unknown;
  url?: unknown;
  sourceId?: unknown;
  items?: unknown;
  failures?: unknown;
  budget?: unknown;
  error?: unknown;
}

interface ToolCallLike {
  id?: string;
  toolName?: string;
  name?: string;
  arguments?: unknown;
  function?: {
    name?: string;
    arguments?: unknown;
  };
}

interface MessageLike {
  role?: string;
  toolCallId?: string;
  content?: string | null;
  toolCalls?: ToolCallLike[];
  createdAt?: number;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function researchToolName(toolCall?: ToolCallLike | null): string {
  return String(toolCall?.function?.name || toolCall?.toolName || toolCall?.name || '');
}

export function researchActionOf(toolName: string): ResearchAction | null {
  return RESEARCH_TOOL_ACTIONS[toolName] || null;
}

export function researchToolArgs(toolCall?: ToolCallLike | null): Record<string, unknown> {
  const args = parseJson(toolCall?.function?.arguments ?? toolCall?.arguments);
  return args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
}

export function parseResearchToolResult(raw: string | null | undefined): {
  payload: RawResearchPayload;
  isError: boolean;
} | null {
  if (!raw) return null;
  const envelope = parseJson(raw);
  if (!envelope || typeof envelope !== 'object') return null;
  const record = envelope as Record<string, unknown>;
  const isError = record.isError === true;
  let payload: unknown = record;
  if (typeof record.content === 'string') {
    payload = parseJson(record.content) || record;
  } else if (Array.isArray(record.content)) {
    const text = record.content
      .map((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text'
        ? String((part as Record<string, unknown>).text || '')
        : '')
      .join('');
    payload = parseJson(text) || record;
  }
  if (!payload || typeof payload !== 'object') return null;
  return { payload: payload as RawResearchPayload, isError };
}

function textOf(value: unknown, max = 2_000): string {
  return String(value || '').trim().slice(0, max);
}

function sourceKey(channel: string, url: string, id = '', title = ''): string {
  return `${channel}|${url || id || title}`;
}

function allocateSourceId(used: Set<string>, preferred = ''): string {
  const normalized = String(preferred || '').trim().toUpperCase();
  if (/^S\d+$/.test(normalized) && !used.has(normalized)) {
    used.add(normalized);
    return normalized;
  }
  let index = 1;
  while (used.has(`S${index}`)) index += 1;
  const sourceId = `S${index}`;
  used.add(sourceId);
  return sourceId;
}

function readFailures(value: unknown): ResearchFailure[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const item = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    return {
      channel: textOf(item.channel, 80),
      code: textOf(item.code, 80) || 'UPSTREAM_BROKEN',
      message: textOf(item.message, 800),
      hint: textOf(item.hint, 800),
    };
  });
}

function readBudget(value: unknown): ResearchBudget | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  const action = String(item.action || '') as ResearchAction;
  if (!['search', 'read', 'transcript'].includes(action)) return undefined;
  return {
    action,
    used: Number(item.used) || 0,
    limit: Number(item.limit) || 0,
    remaining: Number(item.remaining) || 0,
    resetAt: Number(item.resetAt) || 0,
    maxSources: Number(item.maxSources) || 0,
    maxChars: Number(item.maxChars) || 0,
    timeoutMs: Number(item.timeoutMs) || 0,
    requestedSources: Number(item.requestedSources) || undefined,
    truncated: item.truncated === true,
  };
}

function sourceFromItem(
  item: RawResearchItem,
  action: ResearchAction,
  toolCallId: string,
  used: Set<string>,
  existingByKey: Map<string, ResearchSource>,
  preferredSourceId = '',
): ResearchSource {
  const channel = textOf(item.channel, 80) || 'web';
  const url = textOf(item.url, 2_048);
  const title = textOf(item.title, 500) || url;
  const key = sourceKey(channel, url, textOf(item.id), title);
  const existing = existingByKey.get(key);
  const sourceId = existing?.sourceId
    || allocateSourceId(used, preferredSourceId || textOf(item.sourceId, 20));
  if (!existing) used.add(sourceId);
  const body = textOf(item.text, 40_000);
  const images = Array.isArray((item as Record<string, unknown>).images)
    ? ((item as Record<string, unknown>).images as unknown[])
      .map((value) => textOf(value, 2_048))
      .filter((value) => /^https?:\/\//i.test(value))
      .slice(0, 12)
    : [];
  const comments = Array.isArray((item as Record<string, unknown>).comments)
    ? ((item as Record<string, unknown>).comments as Record<string, unknown>[])
      .map((comment) => ({
        author: textOf(comment.author, 120),
        text: textOf(comment.text, 1_000),
        likes: Number(comment.likes) || undefined,
        publishedAt: textOf(comment.publishedAt, 120),
      }))
      .filter((comment) => !!comment.text)
      .slice(0, 30)
    : [];
  const warnings = Array.isArray((item as Record<string, unknown>).warnings)
    ? ((item as Record<string, unknown>).warnings as unknown[])
      .map((value) => textOf(value, 500))
      .filter(Boolean)
    : [];
  return {
    sourceId,
    channel,
    title,
    url,
    author: textOf(item.author, 240),
    publishedAt: textOf(item.publishedAt, 120),
    summary: action === 'search' ? body.slice(0, 480) : body.slice(0, 480),
    content: action === 'search' ? existing?.content || '' : body,
    contentLoaded: action === 'search' ? !!existing?.contentLoaded : !!body,
    truncated: action !== 'search' && body.includes('[内容已截断'),
    toolCallId: existing?.toolCallId || toolCallId,
    images: images.length ? images : existing?.images || [],
    comments: comments.length ? comments : existing?.comments || [],
    warnings: warnings.length ? warnings : existing?.warnings || [],
  };
}

export function mergeResearchSources(
  current: ResearchSource[],
  additions: ResearchSource[],
): ResearchSource[] {
  const merged = new Map(current.map((source) => [source.sourceId, source]));
  const byUrl = new Map(current.filter((source) => source.url).map((source) => [
    sourceKey(source.channel, source.url, '', source.title),
    source.sourceId,
  ]));
  for (const addition of additions) {
    const key = sourceKey(addition.channel, addition.url, '', addition.title);
    const sourceId = merged.has(addition.sourceId)
      ? addition.sourceId
      : byUrl.get(key) || addition.sourceId;
    const previous = merged.get(sourceId);
    merged.set(sourceId, {
      ...previous,
      ...addition,
      sourceId,
      content: addition.content || previous?.content || '',
      contentLoaded: addition.contentLoaded || !!previous?.contentLoaded,
      summary: addition.summary || previous?.summary || '',
      toolCallId: previous?.toolCallId || addition.toolCallId,
      images: addition.images?.length ? addition.images : previous?.images || [],
      comments: addition.comments?.length ? addition.comments : previous?.comments || [],
      warnings: addition.warnings?.length ? addition.warnings : previous?.warnings || [],
    });
    byUrl.set(key, sourceId);
  }
  return [...merged.values()].sort((a, b) => {
    const ai = Number(a.sourceId.slice(1)) || 0;
    const bi = Number(b.sourceId.slice(1)) || 0;
    return ai - bi;
  });
}

export function mergeResearchReadPayload(
  current: ResearchSource[],
  payload: RawResearchPayload,
): ResearchSource[] {
  const items = Array.isArray(payload.items) ? payload.items as RawResearchItem[] : [];
  const budget = readBudget(payload.budget);
  const action: ResearchAction = budget?.action === 'transcript' ? 'transcript' : 'read';
  const used = new Set(current.map((source) => source.sourceId));
  const existingByKey = new Map(current.map((source) => [
    sourceKey(source.channel, source.url, '', source.title),
    source,
  ]));
  const additions = items.map((item) => sourceFromItem(
    item,
    action,
    'manual-read',
    used,
    existingByKey,
    textOf(payload.sourceId, 20),
  ));
  return mergeResearchSources(current, additions);
}

export function groupResearchSources(sources: ResearchSource[]): ResearchSourceGroup[] {
  const groups = new Map<string, ResearchSource[]>();
  for (const source of sources) {
    const list = groups.get(source.channel) || [];
    list.push(source);
    groups.set(source.channel, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      const ai = CHANNEL_ORDER.indexOf(a);
      const bi = CHANNEL_ORDER.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    })
    .map(([channel, items]) => ({
      channel,
      label: RESEARCH_CHANNEL_LABELS[channel] || channel,
      sources: items,
    }));
}

export function buildResearchConversationState(messages: MessageLike[]): ResearchConversationState {
  const callById = new Map<string, ToolCallLike>();
  for (const message of messages) {
    for (const toolCall of message.toolCalls || []) {
      if (toolCall?.id) callById.set(toolCall.id, toolCall);
    }
  }

  const stepById = new Map<string, ResearchStep>();
  const resultByCall = new Map<string, { payload: RawResearchPayload; isError: boolean }>();
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolCallId) continue;
    const parsed = parseResearchToolResult(message.content);
    if (parsed) resultByCall.set(message.toolCallId, parsed);
  }

  for (const [toolCallId, toolCall] of callById) {
    const toolName = researchToolName(toolCall);
    const action = researchActionOf(toolName);
    if (!action) continue;
    const args = researchToolArgs(toolCall);
    const result = resultByCall.get(toolCallId);
    const payload = result?.payload || {};
    const payloadError = payload.error && typeof payload.error === 'object'
      ? payload.error as Record<string, unknown>
      : null;
    const failures = readFailures(payload.failures);
    const isError = !!result?.isError || !!payloadError || payload.ok === false;
    const status: ResearchStepStatus = !result
      ? 'running'
      : isError
        ? 'error'
        : payload.partial === true || failures.length
          ? 'partial'
          : 'ok';
    stepById.set(toolCallId, {
      toolCallId,
      action,
      toolName,
      query: textOf(args.query, 240),
      url: textOf(payload.url, 2_048) || textOf(args.url, 2_048),
      sourceId: textOf(payload.sourceId, 20) || textOf(args.sourceId, 20).toUpperCase(),
      status,
      sourceIds: [],
      failures,
      budget: readBudget(payload.budget),
      error: payloadError ? {
        code: textOf(payloadError.code, 80) || 'UNAVAILABLE',
        message: textOf(payloadError.message, 800),
        hint: textOf(payloadError.hint, 800),
      } : undefined,
    });
  }

  const usedIds = new Set<string>();
  const existingByKey = new Map<string, ResearchSource>();
  const sources: ResearchSource[] = [];
  const failures: ResearchFailure[] = [];
  let latestBudget: ResearchBudget | undefined;
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolCallId) continue;
    const step = stepById.get(message.toolCallId);
    const result = resultByCall.get(message.toolCallId);
    if (!step || !result) continue;
    const payload = result.payload;
    const rawItems = Array.isArray(payload.items) ? payload.items as RawResearchItem[] : [];
    const stepSources = rawItems.map((item) => sourceFromItem(
      item,
      step.action,
      step.toolCallId,
      usedIds,
      existingByKey,
      step.sourceId,
    ));
    for (const source of stepSources) {
      if (source.sourceId) {
        step.sourceIds.push(source.sourceId);
        existingByKey.set(sourceKey(source.channel, source.url, '', source.title), source);
      }
    }
    const merged = mergeResearchSources(sources, stepSources);
    sources.splice(0, sources.length, ...merged);
    failures.push(...step.failures);
    if (step.budget) latestBudget = step.budget;
  }

  return {
    sources,
    groups: groupResearchSources(sources),
    steps: [...stepById.values()],
    failures,
    latestBudget,
  };
}

export function extractResearchCitationIds(content: string): string[] {
  const ids = new Set<string>();
  const matcher = /(?:\[|【)\s*((?:S\d+)(?:\s*[,，、]\s*S\d+)*)\s*(?:\]|】)/g;
  for (const match of String(content || '').matchAll(matcher)) {
    for (const id of match[1].split(/[,，、\s]+/)) {
      if (/^S\d+$/.test(id)) ids.add(id);
    }
  }
  return [...ids];
}

export function researchStepTitle(step: ResearchStep): string {
  if (step.action === 'search') return step.query ? `联合检索「${step.query}」` : '联合检索';
  if (step.action === 'transcript') return step.sourceId ? `读取 ${step.sourceId} 字幕` : '读取公开字幕';
  return step.sourceId ? `读取 ${step.sourceId} 正文` : '读取来源正文';
}
