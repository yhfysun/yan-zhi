import {
  TOOL_CATEGORIES,
  categoryOf,
  type ToolCategory,
  type ToolSource,
} from '@yan-zhi/shared';
import { ROUTE_TOOL_COVERAGE } from '../tool-coverage-manifest.js';

export interface BuiltinGuideDoc {
  name: string;
  content: string;
}

export interface BuiltinGuideTool {
  name: string;
  description?: string;
  source: ToolSource | 'builtin' | 'api';
  executable: boolean;
}

export function collectBuiltinGuideTools(opts: {
  builtin: Array<{ name: string; description?: string }>;
  api: Array<Array<{ name: string; description?: string }>>;
  isExecutable: (name: string) => boolean;
}): BuiltinGuideTool[] {
  const out: BuiltinGuideTool[] = [];
  for (const tool of opts.builtin) {
    out.push({
      name: tool.name,
      description: tool.description,
      source: 'builtin',
      executable: true,
    });
  }
  for (const tool of opts.api.flat()) {
    out.push({
      name: tool.name,
      description: tool.description,
      source: 'api',
      executable: opts.isExecutable(tool.name),
    });
  }
  return out;
}

function normalizeDescription(value: string | undefined): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > 320 ? `${text.slice(0, 320)}…` : text;
}

function moduleIndexDoc(): BuiltinGuideDoc {
  const lines = [
    '# 模块功能索引',
    '',
    '本目录由服务端根据接口覆盖清单生成。`tooled` 表示已有模型工具入口；`partial` 表示部分工具化；`internal` 表示认证、密钥、流式协议、内部调试或人工控制接口，不应直接暴露给模型。',
    '',
    '| 模块 | 状态 | 工具入口 | 说明 |',
    '|---|---|---|---|',
  ];
  for (const [module, entry] of Object.entries(ROUTE_TOOL_COVERAGE).sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(
      `| ${module} | ${entry.status} | ${entry.tools.length ? entry.tools.join(' / ') : '-'} | ${entry.reason || '产品能力已有工具入口'} |`,
    );
  }
  return { name: '模块功能索引', content: lines.join('\n') };
}

function mcpIndexDoc(tools: BuiltinGuideTool[]): BuiltinGuideDoc {
  const discovery = tools.filter((tool) =>
    ['tool_list', 'tool_search', 'tool_detail', 'team_list', 'agent_search', 'build_team', 'route_agent', 'call_agent', 'plan_tasks'].includes(tool.name),
  );
  return {
    name: 'MCP 工具调用索引',
    content: [
      '# MCP 工具调用索引',
      '',
      'MCP 入口为 `POST /api/mcp`，JSON-RPC 2.0。标准顺序：',
      '',
      '1. `initialize`',
      '2. `notifications/initialized`',
      '3. `tools/list`',
      '4. `tools/call { name, arguments }`',
      '',
      '模型侧调用顺序：',
      '',
      '1. 优先使用默认注入工具。',
      '2. 没有合适工具时调用 `tool_search` 或 `tool_list`。',
      '3. 用 `tool_detail` 读取完整参数、示例、来源、`executable` 和 `requiresUserConfirm`。',
      '4. 确认 `executable=true` 后按工具名调用。',
      '5. 写操作、危险命令和跨域委派继续服从只读授权、确认卡和子智能体工具白名单。',
      '',
      '核心编排工具：',
      ...discovery.map((tool) => `- ${tool.name}：${normalizeDescription(tool.description) || '无描述'}`),
    ].join('\n'),
  };
}

function toolCatalogDocs(tools: BuiltinGuideTool[]): BuiltinGuideDoc[] {
  const unique = new Map<string, BuiltinGuideTool>();
  for (const tool of tools) {
    const name = String(tool.name || '').trim();
    if (!name || unique.has(name)) continue;
    unique.set(name, { ...tool, name, description: normalizeDescription(tool.description) });
  }
  const buckets = new Map<ToolCategory | 'other', BuiltinGuideTool[]>();
  for (const tool of unique.values()) {
    const category = categoryOf(tool.name) || 'other';
    if (!buckets.has(category)) buckets.set(category, []);
    buckets.get(category)!.push(tool);
  }
  const order: Array<ToolCategory | 'other'> = [...TOOL_CATEGORIES, 'other'];
  return order
    .filter((category) => (buckets.get(category)?.length || 0) > 0)
    .map((category) => {
      const items = buckets.get(category)!.sort((a, b) => a.name.localeCompare(b.name));
      return {
        name: `工具目录 · ${category}`,
        content: [
          `# 工具目录 · ${category}`,
          '',
          `共 ${items.length} 个工具。`,
          '',
          ...items.map((tool) => {
            const source = tool.source === 'api' ? 'API' : tool.source === 'builtin' ? '内置' : tool.source;
            const state = tool.executable ? '可执行' : '不可执行';
            return `## ${tool.name}\n- 来源：${source}\n- 状态：${state}\n- 描述：${tool.description || '无描述'}`;
          }),
        ].join('\n'),
      };
    });
}

/**
 * 把静态产品说明与实时模块/工具目录合并。
 *
 * 工具描述来自当前注册表，因此新增工具、改描述或改变可执行状态后，重置内置说明即可重建知识库。
 */
export function buildBuiltinGuideDocs(opts: {
  baseDocs?: BuiltinGuideDoc[];
  tools: BuiltinGuideTool[];
}): BuiltinGuideDoc[] {
  return [
    ...(Array.isArray(opts.baseDocs) ? opts.baseDocs.filter((doc) => String(doc?.content || '').trim()) : []),
    moduleIndexDoc(),
    mcpIndexDoc(opts.tools),
    ...toolCatalogDocs(opts.tools),
  ];
}

/** 工具目录签名并入版本号，工具增删/描述变化时触发知识库重建。 */
export function builtinGuideVersion(baseVersion: number, docs: BuiltinGuideDoc[]): number {
  let hash = 0;
  for (const doc of docs) {
    const text = `${doc.name}\n${doc.content}`;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    }
  }
  const positive = Math.abs(hash) % 1_000_000;
  return Math.max(1, Math.floor(baseVersion || 1)) * 1_000_000 + positive;
}
