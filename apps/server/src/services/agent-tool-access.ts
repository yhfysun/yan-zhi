/**
 * 智能体「分类授权」单一口径（2026-12-30 · 工具面分类收敛第三轮）。
 *
 * 目标：每个内置智能体常驻挂载 ≤16 个常用工具（L0 12 + 角色核心 ≤4），
 * 其余能力不再逐个堆进 agent.builtin_tool_ids，而是授权到「工具分类 / 命名空间」：
 *   · 声明来源：提示词或 skill 正文里的 `【可用工具分类】files, media` / `tool_categories: ...`
 *     —— 既是给模型的路由指引，也是 tool_catalog 目录与按需激活的硬边界；
 *   · 迁移来源：旧库高挂载自动按原挂载推导分类/命名空间授权，能力零丢失；
 *   · 落点：agent.config_json.toolAccess = { categories, namespaces }。
 *
 * 纯函数、零 IO，可穷举单测。
 */

import {
  EXPANDABLE_TOOL_CATEGORIES,
  TOOL_CATEGORIES,
  TOOL_CATEGORY_HINTS,
  classifyToolCategory,
} from './tool-catalog.js';
import { namespaceOfTool } from './tool-presentation.js';

export const TOOL_ACCESS_CONFIG_KEY = 'toolAccess';
export const TOOL_ACCESS_MARKER = '【可用工具分类】';

/** 常驻挂载硬上限：L0 12 + 角色核心 ≤4 */
export const MAX_RESIDENT_TOOL_MOUNTS = 16;

export interface ToolAccessGrant {
  categories: string[];
  namespaces: string[];
}

const VALID_CATEGORIES = new Set(TOOL_CATEGORIES.map((c) => c.id));

/** 解析提示词 / skill 正文里的分类声明（三类等价写法，逗号/顿号/空格分隔） */
export function parseDeclaredToolCategories(text: string): ToolAccessGrant {
  const categories: string[] = [];
  const namespaces: string[] = [];
  const src = String(text || '');
  const patterns = [
    /【可用工具分类】([^\n#【】]+)/g,
    /\btool_categories\s*[:：]\s*([^\n#]+)/gi,
    /(?:^|\n)\s*工具分类\s*[:：]\s*([^\n#]+)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      for (const raw of m[1].split(/[,，、\s;；]+/)) {
        const token = String(raw || '').trim().toLowerCase();
        if (!token) continue;
        if (token.startsWith('namespace:') || token.includes(':')) {
          const ns = token.replace(/^namespace:/, '').trim();
          if (ns && !namespaces.includes(ns)) namespaces.push(ns);
        } else if (VALID_CATEGORIES.has(token) && !categories.includes(token)) {
          categories.push(token);
        }
      }
    }
  }
  return { categories, namespaces };
}

/** 从（收敛前的）挂载清单推导等价的分类 + 命名空间授权 */
export function deriveToolAccessFromMounts(tools: readonly unknown[]): ToolAccessGrant {
  const categories: string[] = [];
  const namespaces: string[] = [];
  for (const raw of tools) {
    const name = String(raw ?? '').trim();
    if (!name) continue;
    const cat = classifyToolCategory(name).id;
    if (cat !== 'other' && !categories.includes(cat)) categories.push(cat);
    const ns = namespaceOfTool(name);
    // cat:<id> 与分类授权等价，不重复落库；只保留精确命名空间（plugin:* / browser / office / ...）
    if (ns && !ns.startsWith('cat:') && !namespaces.includes(ns)) namespaces.push(ns);
  }
  return { categories, namespaces };
}

export function normalizeToolAccess(raw: unknown): ToolAccessGrant {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const categories: string[] = [];
  const namespaces: string[] = [];
  for (const x of Array.isArray(obj.categories) ? obj.categories : []) {
    const id = String(x ?? '').trim().toLowerCase();
    if (VALID_CATEGORIES.has(id) && id !== 'other' && !categories.includes(id)) categories.push(id);
  }
  for (const x of Array.isArray(obj.namespaces) ? obj.namespaces : []) {
    const ns = String(x ?? '').trim().toLowerCase().replace(/\s+/g, '');
    if (ns && !namespaces.includes(ns)) namespaces.push(ns);
  }
  return { categories, namespaces };
}

export function mergeToolAccess(...grants: Array<ToolAccessGrant | null | undefined>): ToolAccessGrant {
  const categories: string[] = [];
  const namespaces: string[] = [];
  for (const g of grants) {
    if (!g) continue;
    for (const c of g.categories || []) {
      if (VALID_CATEGORIES.has(c) && c !== 'other' && !categories.includes(c)) categories.push(c);
    }
    for (const ns of g.namespaces || []) {
      const clean = String(ns || '').trim().toLowerCase().replace(/\s+/g, '');
      if (clean && !namespaces.includes(clean)) namespaces.push(clean);
    }
  }
  return { categories, namespaces };
}

export function isEmptyToolAccess(grant: ToolAccessGrant): boolean {
  return grant.categories.length === 0 && grant.namespaces.length === 0;
}

/**
 * 将授权展开为具体工具名集合。
 * · 仅 EXPANDABLE_TOOL_CATEGORIES 参与分类整体展开（other 太宽泛，杜绝串味）；
 * · 命名空间按 namespaceOfTool 精确匹配（含 plugin:* 与 cat:*）；
 * · 常驻工具调用方始终保留，不依赖本函数。
 */
export function expandToolAccess(
  grant: ToolAccessGrant,
  allToolNames: readonly string[],
): Set<string> {
  const cats = new Set(grant.categories.filter((c) => EXPANDABLE_TOOL_CATEGORIES.has(c)));
  const nss = new Set(grant.namespaces.map((ns) => String(ns || '').trim().toLowerCase()));
  const out = new Set<string>();
  for (const raw of allToolNames) {
    const name = String(raw || '').trim();
    if (!name) continue;
    const ns = namespaceOfTool(name);
    if ((ns && nss.has(ns)) || cats.has(classifyToolCategory(name).id)) out.add(name);
  }
  return out;
}

/** 系统提示词里的「可用工具分类」薄目录（只列分类与用途，不列工具名） */
export function formatToolCategoryGuidance(grant: ToolAccessGrant): string {
  if (isEmptyToolAccess(grant)) return '';
  const lines = [
    '---',
    '## 可用工具分类',
    `当前只常驻最小工具面；需要下列分类的能力时，用 \`tool_catalog({ action: "activate", category: "<id>" })\` 整批激活（本轮即可直调，下一轮 schema 可见）。`,
    `未在下列声明中的分类不可用；需要了解某类有哪些工具时用 \`tool_catalog({ action: "list", category: "<id>" })\`。`,
  ];
  for (const cat of TOOL_CATEGORIES) {
    if (!grant.categories.includes(cat.id)) continue;
    const hint = TOOL_CATEGORY_HINTS[cat.id];
    lines.push(`- ${cat.id}（${cat.label}）：${hint || '按需激活'}`);
  }
  if (grant.namespaces.length) {
    lines.push(`- 额外命名空间：${grant.namespaces.join('、')}（用 \`tool_catalog({ action: "activate", namespace: "<id>" })\` 激活）`);
  }
  return lines.join('\n');
}
