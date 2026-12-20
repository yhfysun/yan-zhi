import { describe, expect, it } from 'vitest';
import {
  BUILTIN_MODE_TEAMS,
  allModeTeamDefinitions,
  modeTeamDefinition,
  modeTeamPrimaryAgentId,
} from './mode-teams';

const EXPECTED_MODES = [
  'office', 'live', 'dev', 'embedded', 'ops', 'sec', 'wf', 'rpa',
  'clip', 'director', 'design-studio', 'cnc-studio', 'electronics-studio', 'novel', 'shop', 'learning',
  'visual-learning', 'career', 'game-studio',
];

describe('模式团队默认编组', () => {
  it('覆盖当前全部 19 个模式，不允许出现空白团队', () => {
    expect(Object.keys(BUILTIN_MODE_TEAMS).sort()).toEqual([...EXPECTED_MODES].sort());
    expect(allModeTeamDefinitions()).toHaveLength(EXPECTED_MODES.length);
    for (const mode of EXPECTED_MODES) {
      const team = modeTeamDefinition(mode);
      expect(team, `缺少模式团队 ${mode}`).toBeTruthy();
      expect(team!.primaryAgentId).toBeTruthy();
      expect(team!.members.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('每个团队员有角色说明、无重复，且不会把主智能体重复列为团队成员', () => {
    for (const team of allModeTeamDefinitions()) {
      const ids = team.members.map((member) => member.agentId);
      expect(new Set(ids).size, `${team.mode} 团队成员重复`).toBe(ids.length);
      expect(ids, `${team.mode} 把主智能体又列为成员`).not.toContain(team.primaryAgentId);
      for (const member of team.members) {
        expect(member.roleLabel.trim()).toBeTruthy();
        expect(member.summary.trim()).toBeTruthy();
        expect(member.bestFor.length).toBeGreaterThan(0);
        expect(member.inputContract.trim()).toBeTruthy();
        expect(member.outputContract.trim()).toBeTruthy();
        expect(member.permissionNote.trim()).toBeTruthy();
      }
    }
  });

  it('关键开发与游戏专家带明确适用/不适用边界', () => {
    const dev = modeTeamDefinition('dev')!;
    const reviewer = dev.members.find((member) => member.agentId === 'a_builtin_code_reviewer_agent')!;
    expect(reviewer.avoidWhen.join(' ')).toContain('要求修复代码');
    expect(reviewer.permissionNote).toContain('只读');

    const game = modeTeamDefinition('game-studio')!;
    const qa = game.members.find((member) => member.agentId === 'a_builtin_game_qa')!;
    expect(qa.bestFor.join(' ')).toContain('无头试玩');
    expect(qa.avoidWhen.join(' ')).toContain('要求修改源码');
    expect(qa.outputContract).toContain('诊断码');
  });

  it('办公模式有独立的知识管理角色，不与数据查询混用', () => {
    const office = modeTeamDefinition('office')!;
    const knowledge = office.members.find((member) => member.agentId === 'a_builtin_knowledge_manager');
    expect(knowledge?.roleLabel).toBe('知识管理');
    expect(knowledge?.summary).toContain('知识库');
    expect(knowledge?.agentId).not.toBe('a_builtin_data_agent');
  });

  it('游戏模式依赖开发能力并预装设计、实现、美术、QA、发布与规则检索', () => {
    const ids = modeTeamDefinition('game-studio')!.members.map((member) => member.agentId);
    expect(ids).toEqual(expect.arrayContaining([
      'a_builtin_game_design_expert',
      'a_builtin_game_engineer',
      'a_builtin_game_art_ui',
      'a_builtin_game_qa',
      'a_builtin_game_release',
      'a_builtin_page_agent',
    ]));
  });

  it('数控工作室以设计助手为入口，并保留规则复核、调研与独立审查', () => {
    const cnc = modeTeamDefinition('cnc-studio')!;
    expect(cnc.label).toBe('数控工作室');
    expect(cnc.primaryAgentId).toBe('a_builtin_design_agent');
    const ids = cnc.members.map((member) => member.agentId);
    expect(ids).toContain('a_builtin_code_explorer');
    expect(ids).toContain('a_builtin_page_agent');
    expect(ids).toContain('a_builtin_code_reviewer_agent');
    expect(ids).not.toContain(cnc.primaryAgentId);
  });

  it('电子工坊由代码智能体牵头，覆盖固件、硬件交互、调研和独立审查', () => {
    const studio = modeTeamDefinition('electronics-studio')!;
    expect(studio.label).toBe('电子工坊');
    expect(studio.primaryAgentId).toBe('a_builtin_code_agent');
    const ids = studio.members.map((member) => member.agentId);
    expect(ids).toEqual(expect.arrayContaining([
      'a_builtin_ui_designer',
      'a_builtin_code_explorer',
      'a_builtin_page_agent',
      'a_builtin_code_reviewer_agent',
    ]));
    expect(ids).not.toContain(studio.primaryAgentId);
  });

  it('多媒体工作室由制作人牵头，AI 导演是专家成员而不是顶层模式', () => {
    const media = modeTeamDefinition('director')!;
    expect(media.label).toBe('多媒体工作室');
    expect(media.primaryAgentId).toBe('a_builtin_media_producer');
    const memberIds = media.members.map((member) => member.agentId);
    expect(memberIds).toContain('a_builtin_ai_director');
    expect(memberIds).toContain('a_builtin_clip_agent');
    expect(memberIds).not.toContain(media.primaryAgentId);
  });

  it('未知运行时模式也有默认主智能体与回退', () => {
    expect(modeTeamPrimaryAgentId('unknown-mode')).toBe('a_default_assistant');
    expect(modeTeamPrimaryAgentId('dev', 'runtime-primary')).toBe('runtime-primary');
  });
});
