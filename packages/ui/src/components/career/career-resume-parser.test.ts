import { describe, expect, it } from 'vitest';
import { extractResumeExperiences, parseResumeText } from './career-resume-parser';

describe('career resume parser', () => {
  it('extracts normalized bullet evidence and marks quantified facts as strong', () => {
    const parsed = parseResumeText(`
工作经历
- 统一 4 家模型供应商接口，推理成本下降 18%。
- 负责 Agent 平台工具调用与审核链路。
教育经历
`);
    expect(parsed.claims).toHaveLength(2);
    expect(parsed.claims[0].strength).toBe('strong');
    expect(parsed.claims[1].strength).toBe('partial');
    expect(parsed.claims[0].source).toBe('主简历导入');
    expect(parsed.claims.every((claim) => claim.allowedIn.includes('resume'))).toBe(true);
  });

  it('caps imported evidence count and text length', () => {
    const parsed = parseResumeText(Array.from({ length: 130 }, (_, index) => `- 可核验的平台工程经历 ${index}，覆盖高并发系统。`).join('\n'));
    expect(parsed.claims).toHaveLength(100);
    expect(parsed.text.length).toBeLessThanOrEqual(200000);
  });

  it('extracts target role, city, skills, industry and expected salary from a resume', () => {
    const parsed = parseResumeText(`
张三
目标岗位：AI 应用平台工程师、高级后端工程师
工作年限：6 年
学历：本科
期望城市：上海 / 杭州
期望薪资：30K-40K
技能：Java、Python、Agent、模型路由、Kubernetes
工作经历
- 负责企业服务 SaaS 平台的模型网关和可观测性建设。
`);
    expect(parsed.profile.targetRoles).toContain('AI 应用平台工程师');
    expect(parsed.profile.locations).toEqual(expect.arrayContaining(['上海', '杭州']));
    expect(parsed.profile.skills).toEqual(expect.arrayContaining(['Java', 'Python', 'Agent', 'Kubernetes']));
    expect(parsed.profile.industries).toContain('人工智能');
    expect(parsed.profile.experienceYears).toBe(6);
    expect(parsed.profile.educationLevel).toBe('本科');
    expect(parsed.profile.salaryFloor).toBe(30);
  });

  it('extracts multiple structured career experiences from resume lines', () => {
    const parsed = parseResumeText(`
工作经历
2020.03 - 2023.06 | 知行智能 | 高级后端工程师
- 负责模型网关与路由
2023.07 - 至今 | 远川集团 | 平台工程师
- 负责平台工程与容量治理
`);
    expect(parsed.profile.experiences).toHaveLength(2);
    expect(parsed.profile.experiences?.[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
    });
    expect(parsed.profile.experiences?.[1]).toMatchObject({
      company: '远川集团',
      role: '平台工程师',
      period: '2023.07 - 至今',
    });
  });

  it('extracts table rows with extra columns and ignores education entries', () => {
    const experiences = extractResumeExperiences(`
工作经历
2020.03 - 2023.06 | 知行智能 | 高级后端工程师 | 深圳
- 负责模型网关与路由
2023.07 - 至今 | 远川集团 | 平台工程师 | 杭州
- 负责平台工程与容量治理
教育经历
2016.09 - 2020.06 | 某大学 | 本科
`);
    expect(experiences).toHaveLength(2);
    expect(experiences[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
      description: '负责模型网关与路由',
    });
    expect(experiences[1]).toMatchObject({
      company: '远川集团',
      role: '平台工程师',
      period: '2023.07 - 至今',
    });
  });

  it('extracts date-first and date-after layouts where company and role are on separate lines', () => {
    const experiences = extractResumeExperiences(`
工作经历
2020.03 - 2023.06
知行智能
高级后端工程师
负责模型网关与路由
远川集团 | 平台工程师
2023.07 - 至今
负责平台工程与容量治理
`);
    expect(experiences).toHaveLength(2);
    expect(experiences[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
      description: '负责模型网关与路由',
    });
    expect(experiences[1]).toMatchObject({
      company: '远川集团',
      role: '平台工程师',
      period: '2023.07 - 至今',
      description: '负责平台工程与容量治理',
    });
  });

  it('keeps role names such as project manager inside the work section', () => {
    const experiences = extractResumeExperiences(`
工作经历
2021.01 - 2024.05 | 远川科技 | 项目经理
- 负责平台交付
项目经历
2024.06 - 至今 | 内部平台 | 项目负责人
`);
    expect(experiences).toHaveLength(1);
    expect(experiences[0]).toMatchObject({ company: '远川科技', role: '项目经理' });
  });

  it('keeps multi-word AI role names out of the company field', () => {
    const experiences = extractResumeExperiences(`
工作经历
2023.01 - 至今 知行科技有限公司 AI 应用平台工程师
`);
    expect(experiences[0]).toMatchObject({
      company: '知行科技有限公司',
      role: 'AI 应用平台工程师',
      period: '2023.01 - 至今',
    });
  });

  it('does not treat every historical job title as a target role', () => {
    const parsed = parseResumeText(`
张三
高级后端工程师
工作经历
2020.03 - 2023.06 | 知行智能 | 平台工程师
2023.07 - 至今 | 远川集团 | 项目经理
`);
    expect(parsed.profile.targetRoles).toEqual(['高级后端工程师']);
  });
});
