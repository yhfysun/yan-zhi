import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

/**
 * route_agent —— 自动选择一个已存在的主智能体执行任务。
 * 实际路由与执行由 server 拦截；schema 只负责让模型知道能力边界。
 */
export class RouteAgentTool implements BuiltInTool {
  name = 'route_agent';
  description = '把任务自动路由给最合适的现有主智能体执行。适用：任务明显属于某个专业领域但你不确定应调用哪个 agentId。办公模式可跨领域选择；专业模式优先本领域。路由只从用户可见、非工作流、非子智能体中选择，并复用最小工具注入与权限边界。';
  inputSchema = {
    type: 'object',
    properties: {
      input: { type: 'string', description: '完整、自包含的任务说明与验收标准' },
      mode: { type: 'string', description: '可选：限定路由模式，如 office/dev/ops/sec/shop/learning；缺省使用当前会话模式' },
      tools: {
        type: 'array',
        items: { type: 'string' },
        description: '可选：只给选中的执行者授予这些工具（必须是执行者自身工具的子集）',
      },
      toolExclude: {
        type: 'array',
        items: { type: 'string' },
        description: '可选：从本次工具子集中排除的工具',
      },
    },
    required: ['input'],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'route_agent intercepted by server dispatch loop.' }] };
  }
}
