import { expect, it } from 'vitest';
import {
  getLearningV2CoursePlan,
  getLearningV2Subject,
  getLearningV2Subjects,
} from './v2.js';

it('prints runtime content quality by subject', () => {
  const rows = getLearningV2Subjects().map((subject) => {
    const plans = subject.courses.map((course) =>
      getLearningV2CoursePlan(subject.key, course.name),
    );
    return {
      subject: subject.name,
      total: plans.length,
      curated: plans.filter((plan) => plan.qualityStatus === 'curated').length,
      generated: plans.filter((plan) => plan.qualityStatus === 'generated').length,
      expanded: plans.reduce(
        (sum, plan) => sum + plan.steps.filter((step) =>
          step.body.includes('本步的可复核产出是'),
        ).length,
        0,
      ),
    };
  });
  const bodyOwners = new Map<string, string[]>();
  for (const subject of getLearningV2Subjects()) {
    for (const item of subject.courses) {
      const plan = getLearningV2CoursePlan(subject.key, item.name);
      for (const step of plan.steps) {
        const body = step.body.trim();
        if (body.length < 40) continue;
        bodyOwners.set(body, [...(bodyOwners.get(body) ?? []), `${subject.name}/${item.name}/${step.title}`]);
      }
    }
  }
  const duplicateBodies = [...bodyOwners.entries()].filter(([, owners]) => owners.length > 1);
  console.table(rows);
  console.log('duplicate step bodies', duplicateBodies.length, duplicateBodies.slice(0, 10));
  const security = getLearningV2Subject('security');
  const generatedSecurity = security?.courses.filter((course) =>
    getLearningV2CoursePlan('security', course.name).qualityStatus === 'generated',
  ) ?? [];
  console.log('security generated courses', generatedSecurity.map((course) => course.name));
  expect(generatedSecurity).toHaveLength(0);
  for (const courseName of [
    '授权渗透测试',
    '自动化攻防靶场',
    '多语言安全编码',
    '攻击防御与蓝队运营',
    'AI 与 LLM 安全',
  ]) {
    expect(getLearningV2CoursePlan('security', courseName).quiz.length, courseName)
      .toBeGreaterThanOrEqual(4);
  }
  const party = getLearningV2Subject('party');
  console.log('party generated courses', party?.courses
    .filter((course) => getLearningV2CoursePlan('party', course.name).qualityStatus === 'generated')
    .map((course) => course.name));
  const politics = getLearningV2Subject('politics');
  console.log('politics generated courses', politics?.courses
    .filter((course) => getLearningV2CoursePlan('politics', course.name).qualityStatus === 'generated')
    .map((course) => course.name));
  expect(rows.length).toBe(22);
  expect(duplicateBodies).toHaveLength(0);
});
