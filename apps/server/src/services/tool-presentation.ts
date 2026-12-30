/**
 * 工具命名空间分页与会话工作事实的纯函数层。
 *
 * 这里不读写数据库：调用方先把当前会话状态取出来，归约结果再交给状态服务落库。
 * 好处是分页、LRU 和事实覆盖规则可以脱离 SQLite 做穷举测试。
 */

export type ToolPresentationMode = 'full' | 'auto' | 'paged';
export type WorkingFactKind = 'constraint' | 'decision' | 'failed';

export interface FunctionToolLike {
  name?: string;
  description?: string;
  function?: {
    name?: string;
    description?: string;
    parameters?: unknown;
  };
}

export interface NamespaceActivation {
  namespace: string;
  activatedAt: number;
  lastUsedAt: number;
}

export interface WorkingFact {
  key: string;
  value: string;
  kind: WorkingFactKind;
  createdAt: number;
  updatedAt: number;
}

export const MAX_ACTIVE_TOOL_NAMESPACES = 3;
export const MAX_WORKING_FACTS = 12;
export const TOOL_PAGE_AUTO_TOOL_THRESHOLD = 40;
export const TOOL_PAGE_AUTO_SCHEMA_TOKEN_THRESHOLD = 9000;
export const TOOL_PRESENTATION_CONTROL_TOOLS = ['tool_activate', 'fact_register', 'fact_resolve'] as const;
export const WORKING_FACT_KINDS: readonly WorkingFactKind[] = ['constraint', 'decision', 'failed'];
export const TOOL_PRESENTATION_META = Symbol('yz.toolPresentation');

export interface ToolPresentationMeta {
  pageApplied: boolean;
  hiddenNamespaces: string[];
}

interface NamespaceRule {
  prefix: string;
  namespace: string;
}

const PREFIX_RULES: readonly NamespaceRule[] = [
  { prefix: 'api_marketplace_', namespace: 'marketplace' },
  { prefix: 'api_custom_tool_', namespace: 'tool-admin' },
  { prefix: 'api_skill_', namespace: 'skill-admin' },
  { prefix: 'api_page_asset_', namespace: 'page-assets' },
  { prefix: 'api_dataset_', namespace: 'page-assets' },
  { prefix: 'api_scheduled_task_', namespace: 'scheduler' },
  { prefix: 'api_board_', namespace: 'task-board' },
  { prefix: 'api_enterprise_', namespace: 'enterprise' },
  { prefix: 'api_im_', namespace: 'im' },
  { prefix: 'browser_', namespace: 'browser' },
  { prefix: 'news_', namespace: 'news' },
  { prefix: 'notes_', namespace: 'notes' },
  { prefix: 'mail_', namespace: 'office' },
  { prefix: 'contact_', namespace: 'office' },
  { prefix: 'diff_', namespace: 'diff' },
  { prefix: 'rpa_', namespace: 'automation' },
  { prefix: 'publish_', namespace: 'publish' },
  { prefix: 'custom_', namespace: 'custom' },
];

const NEVER_PAGED = new Set<string>([
  ...TOOL_PRESENTATION_CONTROL_TOOLS,
  'tool_catalog',
  'tool_list',
  'tool_search',
  'tool_detail',
  'install_resource',
  'task_plan',
  'task_step',
  'ask_user',
  'confirm_user',
  // ★ 2026-12-29 上下文瘦身：系统提示词只留薄目录，下列「按需详情」入口必须常驻，
  // 否则模型看到目录却拿不到正文（api_skill_get 原本落在 skill-admin 命名空间会被分页隐藏）。
  'api_kb_search', 'api_kb_chunks',
  'api_space_memory_read', 'api_skill_get', 'api_experience_read', 'api_rule_read',
]);

export function toolNameOf(tool: FunctionToolLike): string {
  return String(tool.function?.name || tool.name || '').trim();
}

export function namespaceOfTool(name: string): string | null {
  const clean = String(name || '').trim();
  if (!clean || NEVER_PAGED.has(clean)) return null;

  const mcp = clean.match(/^mcp_([a-z0-9]{1,16})__/i);
  if (mcp) return `mcp:${mcp[1].toLowerCase()}`;

  // 插件工具按插件 id 分命名空间（plugin_<id>__<tool>），让 tool_activate 目录能发现并按需激活。
  // ★ computer-use 是桌面主能力：常驻不分页，避免「发微信/桌面操作」任务在激活前就看不见工具面。
  const plugin = clean.match(/^plugin_([a-z0-9-]+)__/i);
  if (plugin) {
    const pluginId = plugin[1].toLowerCase();
    return pluginId === 'computer-use' ? null : `plugin:${pluginId}`;
  }

  for (const rule of PREFIX_RULES) {
    if (clean.startsWith(rule.prefix)) return rule.namespace;
  }
  return null;
}

export function estimateToolSchemaTokens(tool: FunctionToolLike): number {
  const value = tool.function || tool;
  try {
    return Math.ceil(JSON.stringify(value).length / 4);
  } catch {
    return 0;
  }
}

export function estimateToolSchemaTokensTotal(tools: readonly FunctionToolLike[]): number {
  return tools.reduce((sum, tool) => sum + estimateToolSchemaTokens(tool), 0);
}

export function toolPresentationModeFromEnv(raw = process.env.YZ_TOOL_PRESENTATION): ToolPresentationMode {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'full' || value === 'paged' || value === 'auto') return value;
  return 'auto';
}

export interface ApplyToolPresentationOptions {
  mode: ToolPresentationMode;
  activatedNamespaces: readonly string[];
  enabled?: boolean;
}

export interface ToolPresentationResult<T extends FunctionToolLike> {
  tools: T[];
  pageApplied: boolean;
  hiddenNamespaces: string[];
  visibleNamespaces: string[];
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
}

/**
 * 只隐藏“未激活命名空间”里的工具；不属于命名空间的常驻工具原样保留。
 * `auto` 只有在原有工具面和命名空间分页空间都足够大时才生效，避免小工具面多付一次激活轮次。
 */
export function applyToolPresentation<T extends FunctionToolLike>(
  tools: readonly T[],
  opts: ApplyToolPresentationOptions,
): ToolPresentationResult<T> {
  const before = estimateToolSchemaTokensTotal(tools);
  if (opts.enabled === false || opts.mode === 'full') {
    return {
      tools: [...tools],
      pageApplied: false,
      hiddenNamespaces: [],
      visibleNamespaces: activeNamespaceSet(tools, opts.activatedNamespaces),
      estimatedTokensBefore: before,
      estimatedTokensAfter: before,
    };
  }

  const active = new Set(opts.activatedNamespaces.map(normalizeNamespace).filter(Boolean));
  const lazyCandidates = tools.filter((tool) => {
    const namespace = namespaceOfTool(toolNameOf(tool));
    return !!namespace && !active.has(namespace);
  });
  const lazyNamespaces = new Set(lazyCandidates.map((tool) => namespaceOfTool(toolNameOf(tool))!).filter(Boolean));

  if (lazyNamespaces.size === 0) {
    return {
      tools: [...tools],
      pageApplied: false,
      hiddenNamespaces: [],
      visibleNamespaces: activeNamespaceSet(tools, opts.activatedNamespaces),
      estimatedTokensBefore: before,
      estimatedTokensAfter: before,
    };
  }

  if (opts.mode === 'auto') {
    const heavyEnough = tools.length > TOOL_PAGE_AUTO_TOOL_THRESHOLD
      || before > TOOL_PAGE_AUTO_SCHEMA_TOKEN_THRESHOLD;
    if (!heavyEnough || lazyCandidates.length < 3) {
      return {
        tools: [...tools],
        pageApplied: false,
        hiddenNamespaces: [],
        visibleNamespaces: activeNamespaceSet(tools, opts.activatedNamespaces),
        estimatedTokensBefore: before,
        estimatedTokensAfter: before,
      };
    }
  }

  const kept = tools.filter((tool) => {
    const namespace = namespaceOfTool(toolNameOf(tool));
    return !namespace || active.has(namespace);
  });
  const after = estimateToolSchemaTokensTotal(kept);
  return {
    tools: kept,
    pageApplied: true,
    hiddenNamespaces: [...lazyNamespaces].sort(),
    visibleNamespaces: activeNamespaceSet(kept, opts.activatedNamespaces),
    estimatedTokensBefore: before,
    estimatedTokensAfter: after,
  };
}

function activeNamespaceSet(tools: readonly FunctionToolLike[], activated: readonly string[]): string[] {
  const active = new Set(activated.map(normalizeNamespace).filter(Boolean));
  const present = new Set<string>();
  for (const tool of tools) {
    const namespace = namespaceOfTool(toolNameOf(tool));
    if (namespace && active.has(namespace)) present.add(namespace);
  }
  return [...present].sort();
}

export function normalizeNamespace(value: string): string {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, '');
}

export interface ActivationMutation {
  active: NamespaceActivation[];
  evicted?: string;
  changed: boolean;
}

export function activateToolNamespace(
  current: readonly NamespaceActivation[],
  namespace: string,
  now = Date.now(),
  maxActive = MAX_ACTIVE_TOOL_NAMESPACES,
): ActivationMutation {
  const clean = normalizeNamespace(namespace);
  if (!clean) throw new Error('namespace 不能为空');
  const next = current.map((item) => ({ ...item }));
  const existing = next.find((item) => item.namespace === clean);
  if (existing) {
    existing.lastUsedAt = now;
    return { active: next.sort(byRecentUse), changed: true };
  }
  next.push({ namespace: clean, activatedAt: now, lastUsedAt: now });
  next.sort(byRecentUse);
  let evicted: string | undefined;
  while (next.length > Math.max(1, maxActive)) {
    evicted = next.shift()?.namespace;
  }
  return { active: next, evicted, changed: true };
}

export function touchToolNamespace(
  current: readonly NamespaceActivation[],
  namespace: string,
  now = Date.now(),
): ActivationMutation {
  const clean = normalizeNamespace(namespace);
  const existing = current.find((item) => item.namespace === clean);
  if (!existing) return { active: current.map((item) => ({ ...item })), changed: false };
  // 高频工具连续调用不反复写库；1 秒内只刷新一次就足够表达 LRU 新近度。
  if (now - existing.lastUsedAt < 1000) {
    return { active: current.map((item) => ({ ...item })), changed: false };
  }
  const next = current.map((item) => item.namespace === clean ? { ...item, lastUsedAt: now } : { ...item });
  return { active: next.sort(byRecentUse), changed: true };
}

function byRecentUse(a: NamespaceActivation, b: NamespaceActivation): number {
  return a.lastUsedAt - b.lastUsedAt || a.namespace.localeCompare(b.namespace);
}

export interface WorkingFactInput {
  key: string;
  value: string;
  kind: WorkingFactKind;
}

export interface WorkingFactMutation {
  facts: WorkingFact[];
  fact?: WorkingFact;
  evictedKey?: string;
  changed: boolean;
}

export function isWorkingFactKind(value: unknown): value is WorkingFactKind {
  return WORKING_FACT_KINDS.includes(String(value) as WorkingFactKind);
}

export function containsSensitiveFactValue(value: string): boolean {
  const text = String(value || '');
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)
    || /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/.test(text)
    || /\b(?:api[_-]?key|password|passwd|secret|access[_-]?token|refresh[_-]?token)\s*[:=]\s*\S+/i.test(text)
    || /(?:密码|口令|令牌)\s*[:：=]\s*\S+/.test(text);
}

export function normalizeWorkingFactInput(input: WorkingFactInput): WorkingFactInput {
  const key = String(input.key || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const value = String(input.value || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const kind = String(input.kind || '') as WorkingFactKind;
  if (!key) throw new Error('key 不能为空');
  if (!value) throw new Error('value 不能为空');
  if (!isWorkingFactKind(kind)) throw new Error('kind 只能是 constraint / decision / failed');
  if (containsSensitiveFactValue(value)) {
    throw new Error('工作事实不能保存密码、令牌、私钥或 API Key');
  }
  return { key, value, kind };
}

export function upsertWorkingFact(
  current: readonly WorkingFact[],
  input: WorkingFactInput,
  now = Date.now(),
  maxFacts = MAX_WORKING_FACTS,
): WorkingFactMutation {
  const clean = normalizeWorkingFactInput(input);
  const existing = current.find((item) => item.key === clean.key);
  const fact: WorkingFact = {
    ...clean,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const next = current
    .filter((item) => item.key !== clean.key)
    .map((item) => ({ ...item }));
  next.push(fact);
  next.sort((a, b) => a.updatedAt - b.updatedAt || a.key.localeCompare(b.key));
  let evictedKey: string | undefined;
  while (next.length > Math.max(1, maxFacts)) {
    evictedKey = next.shift()?.key;
  }
  return { facts: next, fact, evictedKey, changed: true };
}

export function removeWorkingFact(
  current: readonly WorkingFact[],
  key: string,
): WorkingFactMutation {
  const clean = String(key || '').trim();
  if (!clean) throw new Error('key 不能为空');
  const next = current.filter((item) => item.key !== clean).map((item) => ({ ...item }));
  return { facts: next, changed: next.length !== current.length };
}

export function formatWorkingContext(
  activeNamespaces: readonly NamespaceActivation[],
  facts: readonly WorkingFact[],
): string {
  if (!activeNamespaces.length && !facts.length) return '';
  const lines = ['[Working Context]'];
  if (activeNamespaces.length) {
    lines.push(`active_tool_namespaces: ${activeNamespaces.map((item) => item.namespace).join(', ')}`);
  }
  if (facts.length) {
    lines.push('working_facts:');
    for (const fact of facts) lines.push(`- [${fact.kind}] ${fact.key}: ${fact.value}`);
  }
  return lines.join('\n');
}

