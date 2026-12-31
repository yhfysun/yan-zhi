/**
 * 工具命名空间分页与会话工作事实的纯函数层。
 *
 * 这里不读写数据库：调用方先把当前会话状态取出来，归约结果再交给状态服务落库。
 * 好处是分页、LRU 和事实覆盖规则可以脱离 SQLite 做穷举测试。
 */

import { estimateTextTokens } from './tool-schema-diet.js';
import { classifyToolCategory, TOOL_CATEGORIES } from './tool-catalog.js';
import { PAGE_AGENT_L0_BROWSER_TOOLS, PAGE_AGENT_PAGED_BROWSER_FAMILIES } from '@yan-zhi/shared';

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

/**
 * ★ pageAgent browser_* 细分命名空间（2026-12-31）：此前全部 browser_* 挤在同一个
 *   `browser` namespace，激活 = 51 个全回来、不激活 = 全消失 —— 「分类激活」在
 *   pageAgent 上没有可用粒度（12-30 回归根因）。现在按 L0 / 三族精确映射，
 *   通用 `browser_` 前缀规则兜底（新增未登记工具仍归 browser，不丢目录）。
 */
const BROWSER_L0_NAMESPACE = 'browser-core';
const BROWSER_TOOL_NAMESPACE_MAP: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const t of PAGE_AGENT_L0_BROWSER_TOOLS) map.set(t, BROWSER_L0_NAMESPACE);
  for (const [ns, tools] of Object.entries(PAGE_AGENT_PAGED_BROWSER_FAMILIES)) {
    for (const t of tools) map.set(t, ns);
  }
  return map;
})();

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

/**
 * L0 常驻底座：只保留「发现 + 文件执行 + 委派 + 交互」最小集。
 * 只有当智能体真的挂载了它们才会出现在工具面；其余已挂载工具一律按分类分页，
 * 由 tool_catalog({ action: 'list'/'activate', category }) 按需查询和激活。
 */
export const RESIDENT_TOOL_NAMES = new Set<string>([
  'tool_catalog', 'fact_register', 'fact_resolve',
  'file_read', 'file_list', 'file_write', 'file_edit',
  'cmd_exec', 'python_exec',
  'call_agent', 'ask_user', 'confirm_user',
]);

const NEVER_PAGED = RESIDENT_TOOL_NAMES;

export function toolNameOf(tool: FunctionToolLike): string {
  return String(tool.function?.name || tool.name || '').trim();
}

export function namespaceOfTool(name: string): string | null {
  const clean = String(name || '').trim();
  if (!clean || NEVER_PAGED.has(clean)) return null;

  const mcp = clean.match(/^mcp_([a-z0-9]{1,16})__/i);
  if (mcp) return `mcp:${mcp[1].toLowerCase()}`;

  // ★ pageAgent browser_* 精确族映射优先于通用前缀（含 L0 → browser-core 常驻族）
  const family = BROWSER_TOOL_NAMESPACE_MAP.get(clean);
  if (family) return family;

  // 插件工具按插件 id 分命名空间（plugin_<id>__<tool>）；computer-use 同样按需激活，不无条件常驻。
  const plugin = clean.match(/^plugin_([a-z0-9-]+)__/i);
  if (plugin) return `plugin:${plugin[1].toLowerCase()}`;

  for (const rule of PREFIX_RULES) {
    if (clean.startsWith(rule.prefix)) return rule.namespace;
  }
  // 裸名工具按功能分类归属命名空间，保证「分类查询一批 → 分类激活一批」闭环，
  // 且 tool_catalog(activate) 能找回任何已挂载工具。
  return `cat:${classifyToolCategory(clean).id}`;
}

/** 某个功能分类覆盖的命名空间集合（顺序稳定，供 tool_catalog 按分类一次激活一批）。 */
export function namespacesForCategory(
  category: string,
  tools: readonly { name?: string; function?: { name?: string } }[],
): string[] {
  const cat = TOOL_CATEGORIES.find((c) => c.id === category || c.label === category);
  if (!cat) return [];
  const found = new Set<string>();
  for (const tool of tools) {
    const name = toolNameOf(tool);
    if (classifyToolCategory(name).id !== cat.id) continue;
    const ns = namespaceOfTool(name);
    if (ns) found.add(ns);
  }
  return [...found].sort();
}

export function estimateToolSchemaTokens(tool: FunctionToolLike): number {
  const value = tool.function || tool;
  try {
    return estimateTextTokens(JSON.stringify(value));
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
  /**
   * ★ 调用方可覆盖「永不分页」名单（2026-12-31）：pageAgent 传入
   *   RESIDENT_TOOL_NAMES ∪ L0 browser ∪ support 工具，让 L0 闭环与底座
   *   在 paged 模式下始终可见；缺省仍用全局 RESIDENT_TOOL_NAMES，其他智能体零变化。
   */
  residentNames?: ReadonlySet<string>;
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

  // 调用方可覆盖永不分页名单：命中者按「无命名空间」处理，paged 模式下始终保留
  const resident = opts.residentNames ?? RESIDENT_TOOL_NAMES;
  const namespaceOf = (tool: T): string | null => {
    const name = toolNameOf(tool);
    if (resident.has(name)) return null;
    return namespaceOfTool(name);
  };

  const active = new Set(opts.activatedNamespaces.map(normalizeNamespace).filter(Boolean));
  const lazyCandidates = tools.filter((tool) => {
    const namespace = namespaceOf(tool);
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
    const namespace = namespaceOf(tool);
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

