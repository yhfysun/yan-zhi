/**
 * 工具 schema 瘦身与中文感知 token 估算（2026-12-30）。
 *
 * 背景（18:16:51 发微信任务实测，会话 1753ab8d-…）：
 *   首轮总输入 19,568 tok，其中系统提示词仅 7,423 字符 ≈3.4k tok，
 *   50 个工具的 JSON schema 却占 37,436 字符 ≈15.8k tok（80.5%）。
 *   此前 `estimateToolSchemaTokens` 用 `chars / 4`，把中文描述低估约 4 倍，
 *   导致自动分页的 9,000 tok 阈值长期不被真实触发。
 *
 * 策略（零能力损失）：
 *   · 保留工具级 description 全文（含 background=true 等关键行为规则）；
 *   · 剔除参数级 description / examples / title / $schema 等冗余说明，
 *     保留 type / enum / required / properties / items 等调用必需结构；
 *   · 完整参数文档仍可通过常驻 `tool_catalog({ action: 'detail', toolName })` 按需取回。
 *
 * 纯函数、零 IO，可穷举单测。
 */

const STRIPPED_SCHEMA_KEYS = new Set([
  'description',
  'examples',
  'title',
  '$schema',
  'markdownDescription',
]);

/** CJK 与全角字符按 1 tok，其余按 4 字符 / tok（与 DeepSeek 实测吻合） */
const CJK_OR_FULLWIDTH = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/g;

export function estimateTextTokens(text: string): number {
  const s = String(text ?? '');
  const cjk = (s.match(CJK_OR_FULLWIDTH) || []).length;
  return Math.ceil((s.length - cjk) / 4) + cjk;
}

export function compactJsonSchema(value: unknown, depth = 0): unknown {
  if (depth > 12) return value;
  if (Array.isArray(value)) return value.map((item) => compactJsonSchema(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (STRIPPED_SCHEMA_KEYS.has(key)) continue;
      out[key] = compactJsonSchema(item, depth + 1);
    }
    return out;
  }
  return value;
}

export interface CompactableTool {
  name?: string;
  description?: string;
  parameters?: unknown;
  function?: {
    name?: string;
    description?: string;
    parameters?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** 对单条 function tool 做无损调用面瘦身；不修改入参，幂等 */
export function compactToolSchema<T extends CompactableTool>(tool: T): T {
  if (!tool || typeof tool !== 'object') return tool;
  if (tool.function && typeof tool.function === 'object') {
    const fn = tool.function;
    return {
      ...tool,
      function: {
        ...fn,
        parameters: compactJsonSchema(fn.parameters ?? { type: 'object', properties: {} }),
      },
    };
  }
  return {
    ...tool,
    parameters: compactJsonSchema(tool.parameters ?? { type: 'object', properties: {} }),
  };
}

export function compactToolSchemas<T extends CompactableTool>(tools: readonly T[]): T[] {
  return tools.map((tool) => compactToolSchema(tool));
}

/** 以「模型实际收到的瘦身 schema」口径估算 token，避免中文描述被 chars/4 低估 */
export function estimateCompactToolSchemaTokens(tool: CompactableTool): number {
  try {
    return estimateTextTokens(JSON.stringify(compactToolSchema(tool)));
  } catch {
    return 0;
  }
}
