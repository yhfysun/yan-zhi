import { describe, expect, it } from 'vitest';
import { fallbackAgentForMode, resolveModeAgentId } from './modeAgent';

describe('modeAgent', () => {
  it('固定角色工作台忽略串台的历史智能体', () => {
    expect(resolveModeAgentId({
      mode: 'game-studio',
      savedAgent: 'a_default_assistant',
      availableAgentIds: ['a_default_assistant', 'a_builtin_game_designer'],
    })).toBe('a_builtin_game_designer');

    expect(resolveModeAgentId({
      mode: 'dev',
      savedAgent: 'a_builtin_clip_agent',
      availableAgentIds: ['a_builtin_clip_agent', 'a_builtin_code_agent'],
    })).toBe('a_builtin_code_agent');
  });

  it('★★★ 办公等所有模式忽略存档/上次选择的串台智能体（2026-12-30 全链路收口）', () => {
    expect(resolveModeAgentIdsafe('office', 'a_builtin_learning_subject_coach')).toBe('a_default_assistant');
    expect(resolveModeAgentIdsafe('office', 'a_builtin_novel_tuiwen_agent')).toBe('a_default_assistant');
    expect(resolveModeAgentIdsafe('career', 'a_builtin_clip_agent')).toBe('a_default_assistant');
  });

  it('学习模式保留学科级动态助手，不被通用兜底覆盖', () => {
    expect(resolveModeAgentId({
      mode: 'learning',
      savedAgent: 'a_builtin_learning_coach',
      availableAgentIds: ['a_builtin_learning_coach', 'a_builtin_learning_subject_coach'],
    })).toBe('a_builtin_learning_coach');
  });

  it('插件运行时 fallback 优先，且包含游戏制作人和导演映射', () => {
    expect(fallbackAgentForMode('game-studio')).toBe('a_builtin_game_designer');
    expect(fallbackAgentForMode('director')).toBe('a_builtin_media_producer');
    expect(fallbackAgentForMode('cnc-studio')).toBe('a_builtin_design_agent');
    expect(fallbackAgentForMode('electronics-studio')).toBe('a_builtin_code_agent');
    expect(fallbackAgentForMode('qa')).toBe('a_builtin_qa_agent');
    expect(fallbackAgentForMode('report', 'runtime_agent')).toBe('runtime_agent');
  });

  it('当前全部 20 个内置工作模式都有可用主智能体兜底', () => {
    for (const mode of [
      'office', 'live', 'dev', 'embedded', 'ops', 'sec', 'wf', 'rpa',
      'clip', 'director', 'design-studio', 'cnc-studio', 'electronics-studio', 'novel', 'shop', 'learning',
      'visual-learning', 'career', 'game-studio', 'qa',
    ]) {
      expect(fallbackAgentForMode(mode), `${mode} 缺少主智能体兜底`).toBeTruthy();
    }
  });
});

function resolveModeAgentIdsafe(mode: 'office', savedAgent: string): string {
  return resolveModeAgentId({
    mode,
    savedAgent,
    availableAgentIds: [savedAgent],
  });
}
