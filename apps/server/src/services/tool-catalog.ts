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

/** 分类用途一句话提示，注入系统提示词的「可用工具分类」薄目录（不列工具名） */
export const TOOL_CATEGORY_HINTS: Readonly<Record<string, string>> = {
  orchestration: '委派子智能体、任务规划与向用户确认',
  files: '读写检索本地文件、执行命令与脚本',
  memory: '检索记忆、知识库、技能正文与工作事实',
  browser: '真实浏览器、桌面操作与网页自动化',
  media: '音视频剪辑、配音、字幕、生图与媒体处理',
  creative: '剪辑工程、短剧/小说推文、店铺与品牌业务',
  engineering: '代码检索、结构分析、调试与设备预览',
  model: '模型评测与几何/规格内核',
  automation: 'RPA 脚本录制与回放',
  office: 'Office 文档、邮件、联系人、工件与日程',
  data: '数据源、本体语义层与只读取数',
  admin: '工具/技能/智能体自举与会话配置',
  other: '其他已挂载工具',
};

/**
 * 功能分类（2026-12-30 第三轮：8 → 12 个语义分类）。
 * 顺序固定，保证目录文本逐字节稳定（前缀缓存友好）；新增分类必须排在 office/admin/other 之前。
 * 细分目的：角色只声明自己需要的分类，避免 `other` 变成把所有角色裸名工具混在一起的垃圾桶。
 */
export const TOOL_CATEGORIES: readonly ToolCategoryDef[] = [
  { id: 'orchestration', label: '编排与子智能体', prefixes: ['call_agent', 'route_agent', 'spawn_subagent', 'team_', 'agent_', 'build_team', 'task_plan', 'task_step', 'ask_user', 'confirm_user', 'plan_tasks', 'list_sub_agents'] },
  { id: 'files', label: '文件与执行', prefixes: ['file_', 'cmd_exec', 'python_exec', 'job_', 'diff_', 'apply_patch', 'file_patch'] },
  { id: 'memory', label: '记忆·知识·技能', prefixes: ['api_memory_', 'api_kb_', 'api_space_memory_', 'api_experience_', 'api_skill_', 'api_rule_', 'api_browser_memory_', 'api_project_skill_', 'learning_', 'research_'] },
  { id: 'browser', label: '浏览器与桌面', prefixes: ['browser_', 'plugin_computer-use__', 'computer_', 'news_', 'api_page_asset_'] },
  { id: 'media', label: '媒体·音视频·图像', prefixes: ['api_media_', 'media_', 'media_install_', 'whisper_', 'api_tts_', 'api_srt_', 'music_', 'api_sfx', 'api_image_', 'api_video_', 'image_analyze', 'code_video_render', 'api_codex_image_generate'] },
  { id: 'creative', label: '内容创作与业务', prefixes: ['clip_', 'drama_', 'novel_tuiwen', 'publish_', 'brand_', 'shop_', 'compare_products', 'app_', 'demo_compose', 'anim_compose', 'screen_record', 'design_asset_sites', 'py_save_exec', 'data_save', 'build_chart_dsl', 'build_dashboard_dsl', 'data_query_view'] },
  { id: 'engineering', label: '代码与研发', prefixes: ['code_', 'git_', 'js_exec', 'device_', 'ui_design_'] },
  { id: 'model', label: '模型与几何内核', prefixes: ['model_', 'list_models'] },
  { id: 'automation', label: '自动化脚本', prefixes: ['rpa_script_', 'rpa_run_', 'rpa_get_', 'rpa_cancel_'] },
  { id: 'office', label: '办公与内容创作', prefixes: ['office_', 'mail_', 'contact_', 'notes_', 'api_im_', 'api_marketplace_', 'api_artifact_', 'api_calendar_', 'api_dataset_', 'api_tool_ocr'] },
  { id: 'data', label: '数据与本体', prefixes: ['api_data_', 'api_ontology_', 'api_sql_', 'api_datasource_', 'api_document_type_'] },
  { id: 'admin', label: '工具·系统与配置', prefixes: ['tool_', 'fact_', 'install_resource', 'api_custom_tool_', 'api_scheduled_task_', 'api_board_', 'api_enterprise_', 'api_platform_', 'api_model_', 'api_conversation_', 'api_mcp_', 'prompt_', 'api_code_', 'api_builtin_tool_', 'api_tool_install', 'api_agent_', 'api_space_list', 'api_space_set_task_type', 'api_verification_code_', 'api_codex_web_search', 'conn_'] },
  { id: 'other', label: '其他', prefixes: [] },
];

/** 可按分类整批授权展开的分类（other 太宽泛，只允许按命名空间精确授权） */
export const EXPANDABLE_TOOL_CATEGORIES = new Set(
  TOOL_CATEGORIES.filter((c) => c.id !== 'other').map((c) => c.id),
);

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
  /** list/search 的页码（1 基，默认 1）——保证大工具面（如 pageAgent 全族）能完整枚举 */
  page?: number;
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
  // ★ 分页（2026-12-31）：list/search 都支持 page 参数，大工具面（pageAgent 51+17）可完整枚举
  const pageSize = 30;
  const totalPages = Math.max(1, Math.ceil(pool.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(Number(q.page) || 1)), totalPages);
  if (totalPages > 1) lines.push(`（共 ${pool.length} 个，第 ${page}/${totalPages} 页；翻页传 page=${Math.min(page + 1, totalPages)}）`);
  const start = (page - 1) * pageSize;
  for (const t of pool.slice(start, start + pageSize)) {
    const desc = String(t.description || '').replace(/\s+/g, ' ').slice(0, 72);
    lines.push(`- ${t.name}${desc ? ` — ${desc}` : ''}`);
  }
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
      page: { type: 'number', description: 'list/search 时的页码（1 基，默认 1）；每页 30 条，输出里给出总页数' },
    },
  },
} as const;
