/**
 * B1-3 · 单一功能分类工具目录（2026-12-30）。
 *
 * 把原先常驻的 `tool_list` / `tool_search` / `tool_detail` / `tool_activate`
 * 四类「元工具」收口成一个 `tool_catalog`：
 *   · 常驻 schema 从 4 个降到 1 个；
 *   · 按功能分类浏览 / 关键词搜索 / 查单工具参数详情，主智能体与子智能体共用；
 *   · 命名空间激活仍由 `tool_activate` 执行面承接（通过 action='activate' 路由）。
 *
 * 纯函数、零 IO，可穷举单测。
 */

export interface ToolCategoryDef {
  id: string;
  label: string;
  /** 前缀匹配（按顺序命中第一个） */
  prefixes: readonly string[];
}

/** 功能分类：顺序固定，保证目录文本逐字节稳定（前缀缓存友好） */
export const TOOL_CATEGORIES: readonly ToolCategoryDef[] = [
  { id: 'orchestration', label: '编排与子智能体', prefixes: ['call_agent', 'route_agent', 'spawn_subagent', 'team_', 'agent_', 'build_team', 'task_plan', 'task_step', 'ask_user', 'confirm_user', 'plan_tasks'] },
  { id: 'files', label: '文件与执行', prefixes: ['file_', 'cmd_exec', 'python_exec', 'job_', 'diff_', 'apply_patch', 'file_patch'] },
  { id: 'memory', label: '记忆·知识·技能', prefixes: ['api_memory_', 'api_kb_', 'api_space_memory_', 'api_experience_', 'api_skill_', 'api_rule_', 'api_browser_memory_', 'api_project_skill_'] },
  { id: 'browser', label: '浏览器与桌面', prefixes: ['browser_', 'plugin_computer-use__', 'rpa_', 'news_', 'api_page_asset_'] },
  { id: 'office', label: '办公与内容创作', prefixes: ['office_', 'mail_', 'contact_', 'notes_', 'publish_', 'api_im_', 'api_marketplace_', 'api_media_', 'api_artifact_', 'api_calendar_', 'api_dataset_'] },
  { id: 'data', label: '数据与本体', prefixes: ['api_data_', 'api_ontology_', 'api_sql_', 'api_datasource_'] },
  { id: 'admin', label: '工具·系统与配置', prefixes: ['tool_', 'fact_', 'install_resource', 'api_custom_tool_', 'api_scheduled_task_', 'api_board_', 'api_enterprise_', 'api_platform_', 'api_model_', 'api_conversation_', 'api_mcp_', 'prompt_', 'api_code_'] },
  { id: 'other', label: '其他', prefixes: [] },
];

export interface CatalogToolLike {
  name: string;
  description?: string;
}

export function classifyToolCategory(name: string): ToolCategoryDef {
  const n = String(name || '').trim();
  for (const c of TOOL_CATEGORIES) {
    if (c.prefixes.some((p) => n.startsWith(p))) return c;
  }
  return TOOL_CATEGORIES[TOOL_CATEGORIES.length - 1];
}

export type ToolCatalogAction = 'categories' | 'list' | 'search' | 'detail' | 'activate';

export interface ToolCatalogQuery {
  action?: ToolCatalogAction;
  category?: string;
  query?: string;
  toolName?: string;
  namespace?: string;
}

export interface ToolCatalogResult {
  action: ToolCatalogAction;
  text: string;
  count: number;
}

/** 按功能分类输出工具目录（每条仅名称 + 一行简述，避免 schema 常驻） */
export function buildToolCatalog(
  tools: readonly CatalogToolLike[],
  q: ToolCatalogQuery = {},
): ToolCatalogResult {
  const action: ToolCatalogAction = q.action || 'categories';
  const grouped = new Map<string, CatalogToolLike[]>();
  for (const c of TOOL_CATEGORIES) grouped.set(c.id, []);
  for (const t of tools) {
    if (!t?.name) continue;
    grouped.get(classifyToolCategory(t.name).id)!.push(t);
  }

  const lines: string[] = [];
  if (action === 'categories') {
    for (const c of TOOL_CATEGORIES) {
      const n = grouped.get(c.id)?.length || 0;
      if (n) lines.push(`- ${c.id}（${c.label}）：${n} 个`);
    }
    lines.push('用 action=list&category=<id> 一次查看该类工具，action=search&query=<关键词> 按词查找，action=detail&toolName=<名称> 查完整参数；action=activate&category=<id> 一次激活该类工具族（下一轮生效）。');
    return { action, text: lines.join('\n'), count: TOOL_CATEGORIES.filter((c) => grouped.get(c.id)?.length).length };
  }

  if (action === 'detail') {
    const name = String(q.toolName || '').trim();
    const hit = tools.find((t) => t.name === name);
    return {
      action,
      text: hit ? `${hit.name}：${hit.description || ''}` : `未找到工具：${name}（可先用 action=search 查正确名称）`,
      count: hit ? 1 : 0,
    };
  }

  let pool: CatalogToolLike[] = [];
  if (q.category) {
    const cat = TOOL_CATEGORIES.find((c) => c.id === q.category || c.label === q.category);
    if (!cat) return { action, text: `未知分类：${q.category}。可用：${TOOL_CATEGORIES.map((c) => c.id).join('、')}`, count: 0 };
    pool = grouped.get(cat.id) || [];
  } else {
    pool = [...tools];
  }

  const kw = String(q.query || '').trim().toLowerCase();
  if (kw) {
    const terms = kw.split(/\s+/).filter(Boolean);
    pool = pool.filter((t) => terms.some((term) =>
      t.name.toLowerCase().includes(term) || String(t.description || '').toLowerCase().includes(term),
    ));
  }
  const max = 30;
  for (const t of pool.slice(0, max)) {
    const desc = String(t.description || '').replace(/\s+/g, ' ').slice(0, 72);
    lines.push(`- ${t.name}${desc ? ` — ${desc}` : ''}`);
  }
  if (pool.length > max) lines.push(`…另有 ${pool.length - max} 个，收窄 category/query 再查`);
  if (!lines.length) lines.push('没有匹配的工具');
  return { action, text: lines.join('\n'), count: pool.length };
}

/** 分类目录只暴露当前智能体挂载的工具（挂载即边界，未挂载的工具不进目录/不可激活） */
export function filterCatalogByMounts<T extends CatalogToolLike>(
  rows: readonly T[],
  mounted: ReadonlySet<string>,
): T[] {
  return rows.filter((row) => mounted.has(row.name));
}

/** 唯一常驻的发现工具 schema（替代 tool_list / tool_search / tool_detail / tool_activate 四条常驻） */
export const TOOL_CATALOG_DEF = {
  name: 'tool_catalog',
  description: '按功能分类发现可用工具：action=categories 看分类目录，list+category 列某类工具，search+query 按关键词找工具，detail+toolName 查单个工具的参数详情，activate+namespace 激活被分页隐藏的工具族。主智能体与子智能体共用。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['categories', 'list', 'search', 'detail', 'activate'], description: '默认 categories' },
      category: { type: 'string', description: 'list / activate 时的功能分类 id（categories 输出里给出）' },
      query: { type: 'string', description: 'search 时的关键词' },
      toolName: { type: 'string', description: 'detail 时的工具名' },
      namespace: { type: 'string', description: 'activate 时的命名空间；与 category 二选一，均省略则列出可激活命名空间' },
    },
  },
} as const;
