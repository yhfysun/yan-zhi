/**
 * 前端工具注册中心。
 *
 * 与 `tool/index.ts` 的完整服务端注册表分开：浏览器只注册确实需要由渲染层
 * 执行的工具（浏览器自动化 + 几个 UI 拦截型 schema），避免把文件/命令/Python
 * 等 Node 原生能力与一万多个模块打进前端构建。
 */
import type { BuiltInTool, ToolContext } from './types';
import type { McpCallResult } from '../mcp/client';
import { BrowserToolClasses } from './builtin/browser';
import { AskUserTool } from './builtin/ask-user';
import { ConfirmUserTool } from './builtin/confirm-user';
import { DataQueryViewTool } from './builtin/data-query-view';
import { ImageAnalyzeTool } from './builtin/image-analyze';

let frontendRegistry: ToolRegistry | null = null;

/**
 * 浏览器端最小注册表。
 *
 * 刻意不复用 registry.ts：它虽然有动态 import('./sandbox')，Vite 仍会为了
 * 生产构建把 sandbox / python-runtime 整棵 Node 依赖树解析进包。
 */
class ToolRegistry {
  private tools = new Map<string, BuiltInTool>();

  register(tool: BuiltInTool): void {
    this.tools.set(tool.name, tool);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
    ctx?: ToolContext,
  ): Promise<McpCallResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return { content: [{ type: 'text', text: `工具不存在: ${name}` }], isError: true };
    }
    return tool.execute(args, ctx);
  }
}

/** 获取浏览器端最小工具注册表（只含前端可执行/前端拦截工具）。 */
export function getToolRegistry(): ToolRegistry {
  if (!frontendRegistry) {
    frontendRegistry = new ToolRegistry();
    for (const ToolClass of BrowserToolClasses) frontendRegistry.register(new ToolClass());
    frontendRegistry.register(new AskUserTool());
    frontendRegistry.register(new ConfirmUserTool());
    frontendRegistry.register(new DataQueryViewTool());
    frontendRegistry.register(new ImageAnalyzeTool());
  }
  return frontendRegistry;
}
