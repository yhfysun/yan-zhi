import {
  DEFAULT_MODE_AGENT_ID,
  MODE_AGENT_IDS,
  LEARNING_SUBJECT_AGENT_IDS,
  modeTeamPrimaryAgentId,
  resolveModeAgentIdByMode,
  isLearningSubjectAgentId,
  resolveAllowedModeAgentId,
} from '@yan-zhi/shared';
import type { AppMode } from '../stores/mode';

export {
  DEFAULT_MODE_AGENT_ID,
  MODE_AGENT_IDS,
  LEARNING_SUBJECT_AGENT_IDS,
  resolveModeAgentIdByMode,
  isLearningSubjectAgentId,
  resolveAllowedModeAgentId,
};

/** 兼容旧引用：模式主智能体唯一映射来自 @yan-zhi/shared，不再本地维护第二份表 */
export const MODE_FALLBACK_AGENT_IDS: Readonly<Record<string, string>> = MODE_AGENT_IDS;

export interface ResolveModeAgentInput {
  mode: AppMode;
  savedAgent?: string;
  availableAgentIds: readonly string[];
  runtimeFallback?: string;
}

export function fallbackAgentForMode(mode: AppMode, runtimeFallback = ''): string {
  // 已知模式固定由共享表决定（插件声明的 fallback 不得覆盖，避免两端漂移）；
  // 未知模式才允许用插件运行时 fallback 或团队主智能体兜底。
  return MODE_AGENT_IDS[mode] || runtimeFallback || modeTeamPrimaryAgentId(mode);
}

/**
 * 模式 → 主智能体统一解析（2026-12-30 全链路收口）。
 *
 * ★ 不再按「是否固定角色工作台」区分是否忽略存档：所有模式的主智能体都跟随模式，
 *   历史 `yz:mode:ctx` / `last_selected_agent_id` 中的串台 agent 一律不生效。
 *   唯一例外是 learning 模式的学科级动态角色，且必须在学科陪练白名单内。
 */
export function resolveModeAgentId(input: ResolveModeAgentInput): string {
  if (
    input.mode === 'learning'
    && input.savedAgent
    && isLearningSubjectAgentId(input.savedAgent)
    && input.availableAgentIds.includes(input.savedAgent)
  ) {
    return input.savedAgent;
  }
  return fallbackAgentForMode(input.mode, input.runtimeFallback);
}
