import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

export class TeamBlackboardReadTool implements BuiltInTool {
  name = 'team_blackboard_read';
  description =
    '读取当前会话的团队共享黑板。黑板记录主智能体与团队成员写入的事实、问题、决定、产物和结论；'
    + '委派前或接手复杂子任务时先读黑板，避免重复探索。';
  inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: '可选：只保留包含该关键词的黑板条目' },
      limit: { type: 'number', description: '最多返回条数，默认 60，上限 200' },
      since: { type: 'number', description: '可选：只读取该时间戳之后的新条目' },
    },
    required: [],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'team_blackboard_read intercepted by server dispatch loop.' }] };
  }
}

export class TeamBlackboardWriteTool implements BuiltInTool {
  name = 'team_blackboard_write';
  description =
    '向当前会话的团队共享黑板写入一条可复用信息。只记录对其它成员有长期价值的事实、问题、决定、产物或结果，'
    + '不要写寒暄或重复整段聊天。';
  inputSchema = {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['note', 'fact', 'question', 'decision', 'artifact', 'result'],
        description: '条目类型',
      },
      content: { type: 'string', description: '要共享的事实、决定、问题、产物路径或结果摘要' },
      metadata: { type: 'object', description: '可选：结构化元数据，如文件路径、证据、状态' },
    },
    required: ['content'],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'team_blackboard_write intercepted by server dispatch loop.' }] };
  }
}

export class TeamConnectTool implements BuiltInTool {
  name = 'team_connect';
  description =
    '把另一个系统智能体临时连接到当前会话。read_only 表示对方只读取当前任务/黑板背景，interactive 表示加入会话团队并可参与双向协作。';
  inputSchema = {
    type: 'object',
    properties: {
      targetAgentId: { type: 'string', description: '要连接的智能体 ID；可先用 agent_search 查询' },
      accessMode: {
        type: 'string',
        enum: ['read_only', 'interactive'],
        description: 'read_only 只读参考；interactive 双向协作并加入当前会话团队',
      },
    },
    required: ['targetAgentId'],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'team_connect intercepted by server dispatch loop.' }] };
  }
}
