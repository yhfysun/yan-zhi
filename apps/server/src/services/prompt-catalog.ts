/**
 * 系统提示词「薄目录 + 按需详情」纯函数层（2026-12-29）。
 *
 * 背景：实测安装版一次发微信任务的系统提示词 74,652 字符（≈47k tokens），
 * 其中「## 可用工具」全参数目录 25,727 字符与 48 个 JSON schema 完全重复，
 * 「## 应用指引」18,801 字符产品手册无条件全量灌入，空间记忆/决策/进展/任务模式 SOP/
 * 领域经验再叠 12k 字符。原生 tools 模型每次调用都要重发这些样板，而绝大多数与当前任务无关。
 *
 * 本模块只做字符串归约，不读 DB、不读文件，便于穷举单测：
 *   - 指引/规则/记忆/子智能体/Skills 只留「名称 + 一句话」目录；
 *   - 正文一律走已有按需工具（api_kb_search / api_space_memory_read / api_skill_get /
 *     api_experience_read / file_read / tool_detail / agent_search）。
 */

export interface CatalogEntry {
  name: string;
  description: string;
}

const TOOL_CATALOG_MAX_CHARS = 1800;
const TOOL_DESC_MAX_CHARS = 68;
const SUB_AGENT_DESC_MAX_CHARS = 72;

/** 单行描述归一：去 markdown 标记、压空白、截长。 */
export function compactDescription(raw: string | null | undefined, max = TOOL_DESC_MAX_CHARS): string {
  const text = String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/`|\*\*|#{1,6}\s/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * 把带完整入参的工具描述行压成「工具名: 一句话」薄目录。
 * 原生 function calling 模型**根本不需要**这段（已有 JSON schema）；
 * 仅纯文本模型需要知道工具名，详情统一走 `tool_detail`。
 */
export function buildCompactToolCatalog(
  lines: readonly string[],
  opts?: { maxChars?: number },
): string {
  const maxChars = opts?.maxChars ?? TOOL_CATALOG_MAX_CHARS;
  const entries: CatalogEntry[] = [];
  for (const line of lines) {
    const m = /^-\s*`([^`]+)`\s*:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    // formatSchemaParams 追加的「参数：...」一律不进薄目录
    const desc = m[2].split(/参数[：:]/)[0];
    entries.push({ name: m[1], description: compactDescription(desc) });
  }
  if (!entries.length) return '';
  const out: string[] = [];
  let used = 0;
  for (const e of entries) {
    const row = `- \`${e.name}\`${e.description ? `: ${e.description}` : ''}`;
    if (used + row.length + 1 > maxChars) break;
    out.push(row);
    used += row.length + 1;
  }
  const omitted = entries.length - out.length;
  return [
    '## 工具目录（名称索引）',
    '下列为本任务可用工具名；参数与完整说明用 `tool_detail` / `tool_list` / `tool_search` 按需查。',
    ...out,
    ...(omitted > 0 ? [`- …其余 ${omitted} 个工具用 tool_list 查看`] : []),
  ].join('\n');
}

/** 子智能体目录：只留名称 + 一句话描述，编排协议走 `tool_detail` / `agent_search`。 */
export function buildCompactSubAgentLines(
  entries: readonly { id: string; name: string; roleNote?: string; description?: string }[],
): string[] {
  return entries.map((e) => {
    const desc = compactDescription(e.description, SUB_AGENT_DESC_MAX_CHARS);
    return `- ${e.roleNote || ''}**${e.name}** (\`${e.id}\`)${desc ? `: ${desc}` : ''}`;
  });
}

/** 规则/记忆/技能等「大块正文」统一收敛为一行按需读取指针。 */
export const ON_DEMAND_ENTRY = '需要历史上下文或完整流程时按下列入口按需读取，不要把全文常驻在上下文里：'
  + '空间记忆/已确认决策/进展/任务类型完整 SOP `api_space_memory_read`；'
  + 'Skill 正文 `api_skill_get`；领域经验 `api_experience_read`；'
  + '项目规则/项目技能 `file_read`；工具参数 `tool_detail`；子智能体 `agent_search`。';

/** 系统提示词总预算（字符）：≈ 8k tokens，防止任何单点膨胀把首轮撑爆。 */
export const SYSTEM_PROMPT_CHAR_BUDGET = 16000;

/**
 * 按优先级裁剪系统提示词分段（字符预算兜底）。
 * `parts` 已按优先级从高到低排列；超预算时只丢弃低优先级尾部段，并附一行省略说明。
 */
export function applyPromptBudget(parts: readonly string[], maxChars = SYSTEM_PROMPT_CHAR_BUDGET): {
  text: string;
  dropped: number;
} {
  const out: string[] = [];
  let used = 0;
  let dropped = 0;
  for (const part of parts) {
    const p = String(part || '').trim();
    if (!p) continue;
    const cost = p.length + 2;
    if (used + cost > maxChars) {
      dropped++;
      continue;
    }
    out.push(p);
    used += cost;
  }
  if (dropped > 0) {
    out.push(`（本次已按上下文预算省略 ${dropped} 段低优先级说明；需要时用上述按需工具读取。）`);
  }
  return { text: out.join('\n\n'), dropped };
}
