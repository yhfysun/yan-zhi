/**
 * 移动端前端工具注册中心。
 *
 * 手机没有桌面 webview 自动化，因此不注册 BrowserToolClasses；只保留确实由
 * 聊天 UI 弹出的交互工具和识图入口，避免浏览器自动化源码进入 APK。
 */
import type { BuiltInTool, ToolContext } from './types';
import type { McpCallResult } from '../mcp/client';
import { AskUserTool } from './builtin/ask-user';
import { ConfirmUserTool } from './builtin/confirm-user';
import { DataQueryViewTool } from './builtin/data-query-view';
import { ImageAnalyzeTool } from './builtin/image-analyze';

class MobileFrontendToolRegistry {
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

let mobileRegistry: MobileFrontendToolRegistry | null = null;

export function getToolRegistry(): MobileFrontendToolRegistry {
  if (!mobileRegistry) {
    mobileRegistry = new MobileFrontendToolRegistry();
    mobileRegistry.register(new AskUserTool());
    mobileRegistry.register(new ConfirmUserTool());
    mobileRegistry.register(new DataQueryViewTool());
    mobileRegistry.register(new ImageAnalyzeTool());
  }
  return mobileRegistry;
}
