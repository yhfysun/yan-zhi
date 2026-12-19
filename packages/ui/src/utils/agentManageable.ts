import type { Agent } from '@yan-zhi/shared';

/**
 * 是否允许完整管理智能体。
 * 服务端返回的 canManage 是唯一权威；仅在旧接口/本地构造对象缺字段时回退到只读规则。
 */
export function canManageAgent(agent?: Agent | null): boolean {
  if (!agent?.id) return true;
  if (typeof agent.canManage === 'boolean') return agent.canManage;
  return !agent.shared && !agent.isBuiltin && !agent.isDefault;
}
