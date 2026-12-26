import { describe, expect, it } from 'vitest';
import { shouldInjectSkillBody } from '../src/services/skill-injection.js';

describe('Skill 正文注入策略', () => {
  it('普通 Skill 按触发词决定正文注入', () => {
    expect(shouldInjectSkillBody({ triggerHit: false, userQuery: '帮我修个 bug' })).toBe(false);
    expect(shouldInjectSkillBody({ triggerHit: true, userQuery: '用最小方案修' })).toBe(true);
  });

  it('空输入仍保持旧的全量注入语义', () => {
    expect(shouldInjectSkillBody({ triggerHit: false, userQuery: '   ' })).toBe(true);
  });

  it('常驻 Skill 无需触发词也注入正文', () => {
    expect(shouldInjectSkillBody({
      triggerHit: false,
      userQuery: '给订单列表加一个筛选',
      alwaysInject: true,
    })).toBe(true);
  });
});
