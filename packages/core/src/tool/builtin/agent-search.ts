import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

/**
 * 搜索当前用户可见的系统智能体（含当前模式团队成员）。
 * 实际检索由 server 拦截执行，结果同时包含适用原因、团队状态和可调用性。
 */
export class AgentSearchTool implements BuiltInTool {
  name = 'agent_search';
  description =
    '按任务关键词搜索系统里当前用户可见、有权限调用的智能体（包含模式团队之外的系统专家）。'
    + '返回 agentId、职责、适合任务、是否已在当前模式团队、为何命中。'
    + '当 list_sub_agents / 当前团队没有合适执行者时先调用它；不确定具体 agentId 时也可用 route_agent 自动选，但搜索不会直接执行。';
  inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: '任务目标或能力关键词，例如“测试”“平台发布”“数据分析”' },
      mode: { type: 'string', description: '可选：按模式检索；缺省使用当前会话模式' },
      limit: { type: 'integer', description: '返回数量，1-12，默认 8' },
    },
    required: ['query'],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'agent_search intercepted by server dispatch loop.' }] };
  }
}
