import { describe, expect, it } from 'vitest';
import { parseResumeText } from './career-resume-parser';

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
});
