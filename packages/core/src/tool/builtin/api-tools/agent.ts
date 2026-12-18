import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

export function registerAgentTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  m.set('agent', [
    { name: 'api_agent_list', description: '列出当前用户可见的智能体（本人创建 ∪ 公开 ∪ 被授权），含 id/名称/描述/类型/分类。适用：建团队前先查有没有现成角色可复用', inputSchema: { type: 'object', properties: {}, required: [] } },
    { name: 'api_agent_get', description: '获取指定智能体详情（仅限本人可见的）', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    {
      name: 'api_agent_create',
      // ★ 口径要点（2026-12-16）：造出来的智能体归属当前用户，否则 owner 查不到、拉不进会话团队（历史缺陷）。
      description:
        '创建一个新智能体（归属当前用户，创建后即可见）。systemPrompt 由你按角色职责自己写清（岗位、边界、输出形态），'
        + '不要留空占位。可选 skillIds/builtinToolIds/customToolIds/subAgentIds 一次把挂载配好，省一轮 api_agent_mount。'
        + '建完要让它参与当前会话：再用 team_connect({targetAgentId, accessMode:"interactive"}) 拉进会话团队，然后 call_agent 委派。'
        + '新建的默认私有（共享给全员需在智能体管理页发布）。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string', description: '一句话说明擅长什么（团队搜索、模型选型都读它）' },
          systemPrompt: { type: 'string', description: '角色人格与职责边界' },
          type: { type: 'string', enum: ['harness', 'workflow'] },
          category: { type: 'string', description: '岗位分类，如 营销/研究/工程，会作为团队成员标签展示' },
          agentKind: { type: 'string', enum: ['main', 'sub'], description: 'main=会话可选；sub=仅供其他智能体委派（默认 main）' },
          mode: { type: 'string', description: '绑定工作模式（office/dev/ops/...），便于该模式团队自动匹配' },
          skillIds: { type: 'array', items: { type: 'string' } },
          builtinToolIds: { type: 'array', items: { type: 'string' } },
          customToolIds: { type: 'array', items: { type: 'string' } },
          subAgentIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['name'],
      },
    },
    { name: 'api_agent_update', description: '更新智能体（仅限本人创建的；内置/他人智能体会被拒）', inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, systemPrompt: { type: 'string' } }, required: ['id'] } },
    { name: 'api_agent_delete', description: '删除智能体（仅限本人创建的，不可恢复）', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'api_agent_mount', description: '更新智能体挂载配置（工具/Skill/子智能体）', inputSchema: { type: 'object', properties: { id: { type: 'string' }, builtinToolIds: { type: 'array', items: { type: 'string' } }, customToolIds: { type: 'array', items: { type: 'string' } }, mcpToolMounts: { type: 'array', items: { type: 'object' } }, skillIds: { type: 'array', items: { type: 'string' } }, subAgentIds: { type: 'array', items: { type: 'string' } } }, required: ['id'] } },
  ]);
}
