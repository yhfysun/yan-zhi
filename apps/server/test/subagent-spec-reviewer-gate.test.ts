import { describe, expect, it } from 'vitest';
import { CREW_ROLE_PRESETS } from '../src/services/subagent-spec';

describe('CREW_ROLE_PRESETS · reviewer 交付门禁', () => {
  const role = CREW_ROLE_PRESETS.reviewer;

  it('角色存在且带三档交付结论', () => {
    expect(role).toBeTruthy();
    expect(role.deliverable).toContain('ship');
    expect(role.deliverable).toContain('conditional');
    expect(role.deliverable).toContain('blocked');
  });

  it('★ 明确「只能三档之一」，防止自由发挥第四档', () => {
    expect(role.prompt).toContain('必须且只能是三档之一');
    expect(role.prompt).toContain('ship');
    expect(role.prompt).toContain('conditional');
    expect(role.prompt).toContain('blocked');
  });

  it('★★ 独立复核：不得复用编码者自述作为证据', () => {
    expect(role.prompt).toContain('不得复用编码者的自述作为证据');
    expect(role.prompt).toContain('自己核对证据或重跑命令');
  });

  it('★★ 代码变化即 stale → blocked，性质必须先在植入 bug 上失败', () => {
    expect(role.prompt).toContain('一变即 stale');
    expect(role.prompt).toContain('blocked');
    expect(role.prompt).toContain('植入 bug 的副本上先失败过');
    expect(role.prompt).toContain('空洞断言');
  });

  it('执行回执不能代替性质验证（防止「跑过就算对」）', () => {
    expect(role.prompt).toContain('执行回执只证明');
    expect(role.prompt).toContain('不能代替');
  });

  it('保留原有分级意见要求：位置 + 问题 + 建议改法', () => {
    expect(role.prompt).toContain('严重问题');
    expect(role.prompt).toContain('改进建议');
    expect(role.prompt).toContain('每条意见指向具体位置');
    expect(role.deliverable).toContain('位置 + 问题 + 建议改法');
  });

  it('其他角色预设未受影响（纯增量改动）', () => {
    expect(CREW_ROLE_PRESETS.coder.prompt).toContain('以可运行为准');
    expect(CREW_ROLE_PRESETS.verifier.prompt).toContain('以挑错为职');
    expect(CREW_ROLE_PRESETS.writer.prompt).toContain('以交付质量为先');
  });
});
