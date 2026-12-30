import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODE_AGENT_ID,
  LEARNING_SUBJECT_AGENT_IDS,
  MODE_AGENT_IDS,
  isLearningSubjectAgentId,
  resolveAllowedModeAgentId,
  resolveModeAgentIdByMode,
} from './mode-agents';

describe('模式 → 主智能体唯一映射（@yan-zhi/shared）', () => {
  it('未知/空模式一律回落日常办公助手', () => {
    expect(resolveModeAgentIdByMode('')).toBe(DEFAULT_MODE_AGENT_ID);
    expect(resolveModeAgentIdByMode(null)).toBe(DEFAULT_MODE_AGENT_ID);
    expect(resolveModeAgentIdByMode('unknown-mode')).toBe(DEFAULT_MODE_AGENT_ID);
  });

  it('★★★ 办公模式忽略任何外部传入的串台智能体（2026-12-30 实报根因）', () => {
    expect(resolveAllowedModeAgentId('office', 'a_builtin_learning_subject_coach')).toBe('a_default_assistant');
    expect(resolveAllowedModeAgentId('office', 'a_builtin_novel_tuiwen_agent')).toBe('a_default_assistant');
    expect(resolveAllowedModeAgentId('office', null)).toBe('a_default_assistant');
    expect(resolveAllowedModeAgentId('dev', 'a_builtin_learning_subject_coach')).toBe('a_builtin_code_agent');
  });

  it('learning 模式仅在学科陪练白名单内放行动态角色', () => {
    for (const id of LEARNING_SUBJECT_AGENT_IDS) {
      expect(isLearningSubjectAgentId(id)).toBe(true);
      expect(resolveAllowedModeAgentId('learning', id)).toBe(id);
    }
    expect(resolveAllowedModeAgentId('learning', 'a_builtin_code_agent')).toBe('a_builtin_learning_subject_coach');
    expect(resolveAllowedModeAgentId('office', 'a_builtin_learning_coach')).toBe('a_default_assistant');
  });

  it('全部内置模式都有非空主智能体映射', () => {
    for (const mode of [
      'office', 'live', 'dev', 'embedded', 'ops', 'sec', 'wf', 'rpa',
      'clip', 'director', 'design-studio', 'modeling-studio', 'cnc-studio',
      'electronics-studio', 'novel', 'shop', 'learning', 'visual-learning',
      'career', 'game-studio', 'qa',
    ]) {
      expect(MODE_AGENT_IDS[mode], `${mode} 缺少主智能体`).toBeTruthy();
      expect(resolveModeAgentIdByMode(mode)).toBe(MODE_AGENT_IDS[mode]);
    }
  });
});
