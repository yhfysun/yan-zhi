import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

/**
 * 「一句话建群」：把"为某个目标凑齐一支团队"这件原本要用户去面板里
 * 一个个建智能体、一个个拉进会话的活，收敛成模型的一次调用。
 *
 * 与相邻工具的分工（务必让模型分得清，否则会重复造轮子）：
 *  · agent_search —— 只查不调、不改团队，用于"看看系统里有没有现成专家"；
 *  · team_connect —— 把**已存在**的智能体临时拉进当前会话，不新建角色；
 *  · spawn_subagent —— 现场定制一个**用完即弃、库里不留痕**的子智能体；
 *  · build_team   —— 按角色清单**交付一支可复用的团队**：命中现成的就拉进来，
 *    没有的就在 agent 表里持久新建一个专职角色，再全部加入当前会话团队。
 *    区别就在"持久新建 + 成建制"：下次还能直接 @ 这些成员复用。
 *
 * 实际执行由 server executeTool 拦截（与 team_connect / agent_search 同款）。
 */
export class BuildTeamTool implements BuiltInTool {
  name = 'build_team';
  description =
    '按目标一次性组建一支团队：给出用途与角色清单，命中系统里现成的对口智能体就复用、'
    + '拉进当前会话；缺的角色就地新建一个专职智能体（持久保存在智能体库，下次可复用、可被 @），再一起加入当前会话团队。'
    + '加入后即可用 call_agent 逐个委派，或用 plan_tasks 编排接力。'
    + '适用："我要建个产品工作群，要有营销经理、市场研究、程序工程师"这类成建制诉求。'
    + '单个角色且现团队已够用时不必调用它；只想临时试跑一个执行者用 spawn_subagent；只想拉一个已有专家用 team_connect。';
  inputSchema = {
    type: 'object',
    properties: {
      purpose: { type: 'string', description: '这支团队要共同完成的目标，例如"产品上市期的营销与增长"' },
      teamName: { type: 'string', description: '可选：团队/群的展示名称，便于后续沟通；缺省由 purpose 推断' },
      reuseExisting: {
        type: 'boolean',
        description: '默认 true：建角色前先搜系统里是否已有同职能现成智能体，命中则复用不重复造。设为 false 则一律新建专职角色',
      },
      members: {
        type: 'array',
        description: '需要的角色列表，一次最多 8 个',
        items: {
          type: 'object',
          properties: {
            role: { type: 'string', description: '角色名，例如"营销经理""市场研究"' },
            duty: { type: 'string', description: '可选：该角色的具体职责与边界，用于生成人设与判断复用' },
            agentId: { type: 'string', description: '可选：已知就用这个现成智能体，跳过搜索与新建' },
          },
          required: ['role'],
        },
      },
    },
    required: ['purpose', 'members'],
  };

  async execute(): Promise<McpCallResult> {
    return { content: [{ type: 'text', text: 'build_team intercepted by server dispatch loop.' }] };
  }
}
