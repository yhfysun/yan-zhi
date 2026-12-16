import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

/**
 * 列出当前模式默认团队与当前会话临时加入的专家。
 */
export class TeamListTool implements BuiltInTool {
  name = 'team_list';
  description =
    '列出当前模式预装团队和当前会话已加入的专家（含角色、agentId、来源与职责）。'
    + '主智能体负责最终结果；团队成员按任务调用，不需要用户逐个选择角色。';
  inputSchema = {
    type: 'object',
    properties: {
      mode: { type: 'string', description: '可选：查看指定模式的团队；缺省使用当前会话模式' },
    },
    required: [],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'team_list intercepted by server dispatch loop.' }] };
  }
}
