import { modeTeamPrimaryAgentId } from '@yan-zhi/shared';
import { isFixedAgentMode, type AppMode } from '../stores/mode';

/**
 * 每个模式的兜底智能体。
 *
 * 固定角色工作台必须先使用这张表，再考虑历史存档：
 * 历史 `yz:mode:ctx` 可能保存了旧版本或串台智能体，不能反过来覆盖工作台职责。
 */
export const MODE_FALLBACK_AGENT_IDS: Readonly<Record<string, string>> = {
  office: 'a_default_assistant',
  live: 'a_default_assistant',
  dev: 'a_builtin_code_agent',
  embedded: 'a_builtin_code_agent',
  ops: 'a_builtin_ops_agent',
  sec: 'a_builtin_sec_agent',
  wf: 'a_builtin_workflow_assistant',
  rpa: 'a_builtin_rpa_builder',
  clip: 'a_builtin_clip_agent',
  director: 'a_builtin_media_producer', // 多媒体工作室主智能体；AI 导演是团队专家
  'design-studio': 'a_builtin_design_agent',
  'modeling-studio': 'a_builtin_design_agent',
  'cnc-studio': 'a_builtin_design_agent',
  'electronics-studio': 'a_builtin_code_agent',
  novel: 'a_builtin_novel_agent',
  shop: 'a_builtin_shop_agent',
  learning: 'a_builtin_learning_subject_coach',
  'visual-learning': 'a_default_assistant',
  career: 'a_default_assistant',
  'game-studio': 'a_builtin_game_designer',
  qa: 'a_builtin_qa_agent',
};

export interface ResolveModeAgentInput {
  mode: AppMode;
  savedAgent?: string;
  availableAgentIds: readonly string[];
  runtimeFallback?: string;
}

export function fallbackAgentForMode(mode: AppMode, runtimeFallback = ''): string {
  return runtimeFallback || MODE_FALLBACK_AGENT_IDS[mode] || modeTeamPrimaryAgentId(mode);
}

/**
 * 固定角色工作台忽略存档智能体；普通对话模式才恢复用户上次选择。
 * 返回值可能尚未加载，调用方需继续监听 agents 列表并在就绪后再次收敛。
 */
export function resolveModeAgentId(input: ResolveModeAgentInput): string {
  const fallback = fallbackAgentForMode(input.mode, input.runtimeFallback);
  // 学习模式的助手随学科切换，是“固定入口 + 动态角色”，允许恢复学科级选择。
  if (input.mode === 'learning' && input.savedAgent && input.availableAgentIds.includes(input.savedAgent)) {
    return input.savedAgent;
  }
  if (isFixedAgentMode(input.mode)) return fallback;
  if (input.savedAgent && input.availableAgentIds.includes(input.savedAgent)) return input.savedAgent;
  return fallback;
}
