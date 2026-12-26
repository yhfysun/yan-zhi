/**
 * 消息头「谁回答的」身份解析 —— 纯函数（2026-12-26，用户实报）。
 *
 * ★★★ 根因：原实现每条回答卡片头都直接读 `agentStore.selectedAgent`（全局当前选中），
 *   底部一换智能体，**当前会话所有历史回答的名字/头像全跟着变**，而旁边模型名却按消息
 *   自身 `model_id` 显示（不变），对比很刺眼。卡片头与「任务结果」标签都应由消息当时
 *   的执行智能体决定。
 *
 * 优先级：消息 agent_id（落库快照）＞ 会话 agent_id ＞ 全局当前选中（旧数据兜底）。
 * ★ 关键防误判：若 msg.agentId 存在但对应智能体已被删除/隐藏，仍**保留该 id 并降级显示
 *   「智能体」**，绝不回退到会话或全局的另一个名字 —— 否则历史回答会被冒充成别的智能体。
 *   msg.agentId 不进喂 LLM 的 MESSAGE_LIST_COLS（纯 UI 元数据，不占上下文）。
 */
export interface AgentIdentity {
  id?: string | null;
  name?: string | null;
  avatar?: string | null;
}

const UNKNOWN: Required<Pick<AgentIdentity, 'id' | 'name'>> & { avatar: string } = {
  id: '',
  name: '智能体',
  avatar: '',
};

export function resolveMessageAgent(
  msg: { agentId?: string | null } | null | undefined,
  conv: { agentId?: string | null } | null | undefined,
  agents: ReadonlyArray<AgentIdentity>,
  fallback?: AgentIdentity | null,
): AgentIdentity {
  const byId = (id?: string | null): AgentIdentity | null => {
    if (!id) return null;
    const found = agents.find((a) => a.id === id);
    return found
      ? { id, name: found.name || UNKNOWN.name, avatar: found.avatar ?? '' }
      : { id, name: UNKNOWN.name, avatar: '' };
  };
  return byId(msg?.agentId)
    || byId(conv?.agentId)
    || (fallback?.id
      ? { id: fallback.id, name: fallback.name || UNKNOWN.name, avatar: fallback.avatar ?? '' }
      : UNKNOWN);
}
