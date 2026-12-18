import { describe, expect, it } from 'vitest';
import type { CareerProfile } from '@yan-zhi/shared';
import {
  extractCareerChatHints,
  isCareerChatMessage,
  isCareerSyntheticPrompt,
  mergeCareerProfileFromChat,
} from './career-chat-profile';

function profile(): CareerProfile {
  return {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    industries: [],
    experienceYears: null,
    experiences: [],
    educationLevel: '',
    preferredCompanies: [],
    preferredSources: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
    exclusions: [],
    updatedAt: 1,
  };
}

describe('career chat profile extraction', () => {
  it('captures multiple roles, locations, salary, experience and exclusions from chat', () => {
    const extracted = extractCareerChatHints(
      '我想找 Java 后端开发、产品运营的工作，上海、杭州都可以，期望 25K，有 5 年经验，本科，不考虑外包',
    );
    expect(extracted.hints.targetRoles).toEqual(expect.arrayContaining(['Java 后端开发', '产品运营']));
    expect(extracted.hints.locations).toEqual(expect.arrayContaining(['上海', '杭州']));
    expect(extracted.hints.salaryFloor).toBe(25);
    expect(extracted.hints.experienceYears).toBe(5);
    expect(extracted.hints.educationLevel).toBe('本科');
    expect(extracted.hints.exclusions).toContain('外包');
    expect(extracted.hints.skills).toContain('Java');
  });

  it('extracts multiple structured career experiences from one chat message', () => {
    const extracted = extractCareerChatHints(
      '目标岗位：后端工程师、平台工程师；目标地点：北京、深圳；我在知行公司担任后端工程师（2020-2023），在远川集团担任平台工程师（2023-至今）；月薪 2 万',
    );
    expect(extracted.hints.targetRoles).toEqual(expect.arrayContaining(['后端工程师', '平台工程师']));
    expect(extracted.hints.locations).toEqual(expect.arrayContaining(['北京', '深圳']));
    expect(extracted.hints.salaryFloor).toBe(20);
    expect(extracted.hints.experiences).toHaveLength(2);
    expect(extracted.hints.experiences?.[0]).toMatchObject({
      company: '知行公司',
      role: '后端工程师',
      period: '2020 - 2023',
    });
    expect(extracted.hints.experiences?.[1]).toMatchObject({
      company: '远川集团',
      role: '平台工程师',
      period: '2023 - 至今',
    });
  });

  it('ignores ordinary conversation and internal AI job prompts', () => {
    expect(isCareerChatMessage('今天上海天气不错，我想吃火锅，25K 是上一篇帖子的内容')).toBe(false);
    expect(extractCareerChatHints('今天上海天气不错，我想吃火锅，25K 是上一篇帖子的内容')).toEqual({
      hints: {},
      labels: [],
    });
    const internalPrompt = '请先核验岗位和硬性门槛，目标岗位：后端工程师；请评估我刚粘贴的岗位 JD';
    expect(isCareerSyntheticPrompt(internalPrompt)).toBe(true);
    expect(extractCareerChatHints(internalPrompt).labels).toEqual([]);
  });

  it('captures concise follow-up answers after the assistant asks a career question', () => {
    const answer = extractCareerChatHints('后端，上海，25K', { forceCareerContext: true });
    expect(answer.hints.targetRoles).toContain('后端');
    expect(answer.hints.locations).toContain('上海');
    expect(answer.hints.salaryFloor).toBe(25);
    expect(extractCareerChatHints('5年', { forceCareerContext: true }).hints.experienceYears).toBe(5);
    expect(extractCareerChatHints('后端，上海，25K').labels).toEqual([]);
  });

  it('does not turn resume-analysis questions into target roles', () => {
    const question = extractCareerChatHints('这是我的简历你看看分析下？', { forceCareerContext: true });
    expect(question.hints.targetRoles).toBeUndefined();
    expect(extractCareerChatHints('目标岗位：数据分析师').hints.targetRoles).toContain('数据分析师');
  });

  it('removes previously mis-learned question sentences during the next merge', () => {
    const current = profile();
    current.targetRoles = ['后端工程师', '这是我的简历你看看分析下？'];
    const merged = mergeCareerProfileFromChat(current, {}, 123);
    expect(merged.profile.targetRoles).toEqual(['后端工程师']);
    expect(merged.changedFields).toContain('targetRoles');
    expect(merged.profile.updatedAt).toBe(123);
  });

  it('merges multiple values with existing data instead of replacing it', () => {
    const current = profile();
    current.targetRoles = ['后端工程师'];
    current.locations = ['上海'];
    current.experiences = [
      { id: 'exp-1', company: '知行公司', role: '后端工程师', period: '2020 - 2022', description: '' },
      { id: 'exp-2', company: '远川集团', role: '平台工程师', period: '2022 - 2023', description: '' },
    ];
    const merged = mergeCareerProfileFromChat(current, {
      targetRoles: ['后端工程师', '平台工程师'],
      locations: ['上海', '杭州'],
      experiences: [
        { id: 'exp-3', company: '新公司', role: '技术负责人', period: '2023 - 至今', description: '' },
      ],
    }, 123);
    expect(merged.profile.targetRoles).toEqual(['后端工程师', '平台工程师']);
    expect(merged.profile.locations).toEqual(['上海', '杭州']);
    expect(merged.profile.experiences).toHaveLength(3);
    expect(merged.profile.updatedAt).toBe(123);
    expect(merged.changedFields).toEqual(expect.arrayContaining([
      'targetRoles',
      'locations',
      'experiences',
    ]));
  });

  it('does not erase existing preferences when a parsed resume omits those fields', () => {
    const current = profile();
    current.salaryFloor = 35;
    current.experienceYears = 6;
    const merged = mergeCareerProfileFromChat(current, {
      experiences: [
        { id: 'exp-1', company: '知行智能', role: '高级后端工程师', period: '2020 - 2023', description: '' },
      ],
      salaryFloor: null,
      experienceYears: null,
    }, 123);
    expect(merged.profile.salaryFloor).toBe(35);
    expect(merged.profile.experienceYears).toBe(6);
    expect(merged.profile.experiences).toHaveLength(1);
  });
});
