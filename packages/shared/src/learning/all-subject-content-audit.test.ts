import { expect, it } from 'vitest';
import {
  getCoursePracticeTask,
  getLearningV2CoursePlan,
  getLearningV2Subject,
  getLearningV2Subjects,
} from './v2.js';

const SKILL_SUBJECTS = new Set([
  'english',
  'japanese',
  'calligraphy',
  'music',
  'programming',
  'algorithms',
  'memory',
  'security',
  'medicine',
]);
const ACTION_EVIDENCE = /运行|执行|输入|输出|观察|记录|比较|计算|读取|书写|朗读|听|说|写|画|搭建|安装|配置|修改|提交|打开|测量|实验|验证|测试|调用|实现|判断|分类|推导|证明|显示|提供|返回|拉取|遍历|生成|扩容|回滚/;
const CAUSAL_EVIDENCE = /因为|由于|导致|使得|推动|影响|结果|机制|条件|转折|前提|后果|因果|反馈|原因|从而|因此|所以|依赖|约束/;
const OBSERVABLE_CHECK = /至少|条|项|次|分钟|秒|字|词|组|题|表|图|代码|输出|错误|差异|结果|步骤|证据|版本|单位|数值|行/;

function contentSkeleton(value: string): string {
  return value.replace(/[“”‘’"'`、，。；：！？,.!?;:()[\]{}<>《》\s]/g, '');
}

const CHINESE_NUMBER: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const LENGTH_PADDING_TEMPLATES = [
  '原步骤重述',
  '复核重述',
  '本步复核记录',
  '本步以“',
  '学完这一步，必须记录输入、状态变化、失败方式和可验证证据',
] as const;

function requestedTimelineNodes(task: string | undefined): number {
  if (!task) return 0;
  if (!/(时间轴|时间线|年表)/.test(task)) return 0;
  const match = task.match(/至少[^。；]{0,12}?([一二三四五六七八九十\d]+)\s*个节点/);
  if (!match) return 0;
  const quantity = match[1] || '';
  return CHINESE_NUMBER[quantity] ?? Number(quantity) ?? 0;
}

function datedTimelineParagraphs(body: string): number {
  return body
    .split(/\n{2,}/)
    .filter((paragraph) => /(?:18|19|20)\d{2}\s*年/.test(paragraph))
    .length;
}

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
  const sentenceOwners = new Map<string, string[]>();
  const quizPromptOwners = new Map<string, string[]>();
  const guidedPracticeOwners = new Map<string, string[]>();
  const semanticFragmentOwners = new Map<string, Set<string>>();
  const paddedBodyOwners: Array<{ course: string; step: string; phrase: string }> = [];
  const repeatedSentenceOwners: Array<{ course: string; step: string; sentence: string }> = [];
  const courseNamePrefixOwners: Array<{ course: string; count: number }> = [];
  const punctuationDefectOwners: Array<{ course: string; step: string; body: string }> = [];
  for (const subject of getLearningV2Subjects()) {
    for (const item of subject.courses) {
      const plan = getLearningV2CoursePlan(subject.key, item.name);
      const courseLabel = `${subject.name}/${item.name}`;
      const courseSkeleton = contentSkeleton(item.name);
      for (const step of plan.steps) {
        const body = step.body.trim();
        if (body.length < 40) continue;
        for (const phrase of LENGTH_PADDING_TEMPLATES) {
          if (body.includes(phrase)) {
            paddedBodyOwners.push({ course: courseLabel, step: step.title, phrase });
          }
        }
        if (/[。！？；]，/.test(body)) {
          punctuationDefectOwners.push({ course: courseLabel, step: step.title, body });
        }
        const sentences = body.split(/[。！？]/).map((item) => item.trim()).filter(Boolean);
        for (const sentence of sentences) {
          if (sentence.length >= 12 && sentences.filter((item) => item === sentence).length > 1) {
            repeatedSentenceOwners.push({ course: courseLabel, step: step.title, sentence });
          }
        }
        bodyOwners.set(body, [...(bodyOwners.get(body) ?? []), `${courseLabel}/${step.title}`]);
        for (const sentence of body.split(/[。！？；]/).map((item) => item.trim())) {
          if (sentence.length < 18) continue;
          sentenceOwners.set(sentence, [
            ...(sentenceOwners.get(sentence) ?? []),
            courseLabel,
          ]);
        }
        const skeleton = contentSkeleton(step.body).replaceAll(courseSkeleton, '');
        for (let index = 0; index + 24 <= skeleton.length; index += 4) {
          const fragment = skeleton.slice(index, index + 24);
          const owners = semanticFragmentOwners.get(fragment) ?? new Set<string>();
          owners.add(courseLabel);
          semanticFragmentOwners.set(fragment, owners);
        }
      }
      const prefixedBodies = plan.steps.filter((step) => step.body.trim().startsWith(item.name)).length;
      if (prefixedBodies >= 2) {
        courseNamePrefixOwners.push({ course: courseLabel, count: prefixedBodies });
      }
      for (const quiz of plan.quiz) {
        const prompt = quiz.prompt.trim();
        if (prompt.length < 8) continue;
        quizPromptOwners.set(prompt, [...(quizPromptOwners.get(prompt) ?? []), courseLabel]);
      }
      const guided = plan.guidedPractice.trim();
      if (guided.length >= 20) {
        guidedPracticeOwners.set(guided, [
          ...(guidedPracticeOwners.get(guided) ?? []),
          courseLabel,
        ]);
      }
    }
  }
  const duplicateBodies = [...bodyOwners.entries()].filter(([, owners]) => owners.length > 1);
  const duplicateSentences = [...sentenceOwners.entries()]
    .filter(([, owners]) => new Set(owners).size > 1);
  const duplicateQuizPrompts = [...quizPromptOwners.entries()]
    .filter(([, owners]) => owners.length > 1);
  const duplicateGuidedPractice = [...guidedPracticeOwners.entries()]
    .filter(([, owners]) => owners.length > 1);
  const repeatedSemanticFragments = [...semanticFragmentOwners.entries()]
    .filter(([, owners]) => owners.size >= 5)
    .sort((left, right) => right[1].size - left[1].size);
  console.table(rows);
  console.log('duplicate step bodies', duplicateBodies.length, duplicateBodies.slice(0, 10));
  console.log('duplicate cross-course sentences', duplicateSentences.length, duplicateSentences.slice(0, 10));
  console.log('duplicate quiz prompts', duplicateQuizPrompts.length, duplicateQuizPrompts.slice(0, 10));
  console.log(
    'duplicate guided practice',
    duplicateGuidedPractice.length,
    duplicateGuidedPractice.slice(0, 10),
  );
  console.log(
    'repeated 24-character semantic fragments across 5+ courses',
    repeatedSemanticFragments.length,
    repeatedSemanticFragments.slice(0, 10),
  );
  console.log('length-padding template bodies', paddedBodyOwners.length, paddedBodyOwners.slice(0, 10));
  console.log('within-step repeated sentences', repeatedSentenceOwners.length, repeatedSentenceOwners.slice(0, 10));
  console.log('course-name-prefix bodies', courseNamePrefixOwners.length, courseNamePrefixOwners.slice(0, 10));
  console.log('punctuation defect bodies', punctuationDefectOwners.length, punctuationDefectOwners.slice(0, 10));
  const usability = getLearningV2Subjects().map((subject) => {
    const plans = subject.courses.map((course) => ({
      course,
      plan: getLearningV2CoursePlan(subject.key, course.name),
      practice: getCoursePracticeTask(subject.key, course.name),
    }));
    return {
      subject: subject.name,
      courses: plans.length,
      fiveSteps: plans.filter(({ plan }) => plan.steps.length === 5).length,
      under40Bodies: plans.reduce((sum, { plan }) =>
        sum + plan.steps.filter((step) => step.body.trim().length < 40).length, 0),
      under100Bodies: plans.reduce((sum, { plan }) =>
        sum + plan.steps.filter((step) => step.body.trim().length < 100).length, 0),
      quizFour: plans.filter(({ plan }) => plan.quiz.length >= 4).length,
      quizBalanced: plans.filter(({ plan }) =>
        new Set(plan.quiz.slice(0, 4).map((question) => question.answer)).size === 4,
      ).length,
      quizAllSameAnswer: plans.filter(({ plan }) =>
        plan.quiz.length >= 4
        && new Set(plan.quiz.slice(0, 4).map((question) => question.answer)).size === 1,
      ).length,
      quizThreeOptionQuestions: plans.reduce((sum, { plan }) =>
        sum + plan.quiz.filter((question) => question.options.length === 3).length, 0),
      quizIssues: plans.reduce((sum, { plan }) =>
        sum + plan.quiz.filter((question) =>
          question.options.length !== 4
          || new Set(question.options).size !== question.options.length
          || question.answer < 0
          || question.answer >= question.options.length
          || question.explanation.trim().length < 25
          || !question.focus.trim(),
        ).length, 0),
      practiceReady: plans.filter(({ plan, practice }) =>
        plan.guidedPractice.trim().length >= 20
        && plan.independentPractice.trim().length >= 20
        && practice.output.trim().length >= 4
        && practice.boundary.trim().length > 8
        && practice.studio.steps.length > 0,
      ).length,
      sourcesReady: plans.filter(({ plan }) =>
        plan.sourceRefs.length >= 2
        && plan.sourceRefs.some((source) => source.includes('https://')),
      ).length,
      errorsReady: plans.filter(({ plan }) => plan.commonErrors.length >= 2).length,
      reviewed: plans.filter(({ plan }) => plan.reviewStatus === 'reviewed').length,
      structured: plans.filter(({ plan }) => plan.reviewStatus === 'structured').length,
      templateGuidance: plans.reduce((sum, { plan }) =>
        sum + plan.steps.filter((step) =>
          [
            '掌握先',
            '并能说明其适用边界',
            '对照本步要点',
            '完成引导练习并记录运行证据',
            '能向他人讲清',
            '当场完成一次对应操作',
          ].some((phrase) =>
            `${step.objective || ''} ${step.practice || ''} ${step.checkpoint || ''}`.includes(phrase),
          ),
        ).length, 0),
    };
  });
  console.table(usability);
  const usabilityTotals = {
    subjects: usability.length,
    courses: usability.reduce((sum, row) => sum + row.courses, 0),
    fiveStepCourses: usability.reduce((sum, row) => sum + row.fiveSteps, 0),
    quizCourses: usability.reduce((sum, row) => sum + row.quizFour, 0),
    quizQuestions: getLearningV2Subjects().reduce((sum, subject) =>
      sum + subject.courses.reduce((courseSum, course) =>
        courseSum + getLearningV2CoursePlan(subject.key, course.name).quiz.length, 0), 0),
    balancedQuizCourses: usability.reduce((sum, row) => sum + row.quizBalanced, 0),
    allSameAnswerCourses: usability.reduce((sum, row) => sum + row.quizAllSameAnswer, 0),
    threeOptionQuestions: usability.reduce(
      (sum, row) => sum + row.quizThreeOptionQuestions,
      0,
    ),
    quizIssues: usability.reduce((sum, row) => sum + row.quizIssues, 0),
    practiceCourses: usability.reduce((sum, row) => sum + row.practiceReady, 0),
    sourceCourses: usability.reduce((sum, row) => sum + row.sourcesReady, 0),
    errorCourses: usability.reduce((sum, row) => sum + row.errorsReady, 0),
    under40StepBodies: usability.reduce((sum, row) => sum + row.under40Bodies, 0),
    under100StepBodies: usability.reduce((sum, row) => sum + row.under100Bodies, 0),
    templateGuidance: usability.reduce((sum, row) => sum + row.templateGuidance, 0),
    reviewedCourses: usability.reduce((sum, row) => sum + row.reviewed, 0),
    structuredCourses: usability.reduce((sum, row) => sum + row.structured, 0),
  };
  console.log('usability totals', usabilityTotals);
  const timelineTaskMismatches = getLearningV2Subjects().flatMap((subject) =>
    subject.courses.flatMap((course) => {
      const plan = getLearningV2CoursePlan(subject.key, course.name);
      return plan.steps.flatMap((step) => {
        const required = requestedTimelineNodes(step.practice);
        const supplied = datedTimelineParagraphs(step.body);
        return required > 0 && supplied < required
          ? [{
            course: `${subject.name}/${course.name}/${step.title}`,
            required,
            supplied,
          }]
          : [];
      });
    }),
  );
  console.log('timeline task/content mismatches', timelineTaskMismatches);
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
  expect(duplicateSentences).toHaveLength(0);
  expect(duplicateQuizPrompts).toHaveLength(0);
  expect(duplicateGuidedPractice).toHaveLength(0);
  expect(repeatedSemanticFragments).toHaveLength(0);
  expect(paddedBodyOwners).toHaveLength(0);
  expect(repeatedSentenceOwners).toHaveLength(0);
  expect(courseNamePrefixOwners).toHaveLength(0);
  expect(punctuationDefectOwners).toHaveLength(0);
  expect(rows.reduce((sum, row) => sum + row.generated, 0)).toBe(0);
  expect(rows.reduce((sum, row) => sum + row.expanded, 0)).toBe(0);
  for (const row of usability) {
    expect(row.quizFour, row.subject).toBe(row.courses);
    expect(row.quizBalanced, row.subject).toBe(row.courses);
    expect(row.quizAllSameAnswer, row.subject).toBe(0);
    expect(row.quizIssues, row.subject).toBe(0);
    expect(row.practiceReady, row.subject).toBe(row.courses);
    expect(row.sourcesReady, row.subject).toBe(row.courses);
    expect(row.errorsReady, row.subject).toBe(row.courses);
  }
  expect(usabilityTotals.courses).toBe(1387);
  expect(usabilityTotals.quizCourses).toBe(usabilityTotals.courses);
  expect(usabilityTotals.practiceCourses).toBe(usabilityTotals.courses);
  expect(usabilityTotals.under40StepBodies).toBe(0);
  expect(usabilityTotals.templateGuidance).toBe(0);
  expect(usabilityTotals.reviewedCourses + usabilityTotals.structuredCourses)
    .toBe(usabilityTotals.courses);
  expect(usabilityTotals.reviewedCourses).toBe(1387);
  expect(usabilityTotals.structuredCourses)
    .toBe(usabilityTotals.courses - usabilityTotals.reviewedCourses);
  expect(usabilityTotals.structuredCourses).toBe(0);
  expect(timelineTaskMismatches).toHaveLength(0);
});

it('keeps four quiz questions functionally distinct across every quiz bank', () => {
  const gaps: Array<{
    course: string;
    focusCount: number;
    promptCount: number;
    explanationCount: number;
  }> = [];

  for (const subject of getLearningV2Subjects()) {
    for (const course of subject.courses) {
      const quiz = getLearningV2CoursePlan(subject.key, course.name).quiz.slice(0, 4);
      const focusCount = new Set(quiz.map((question) => question.focus.trim())).size;
      const promptCount = new Set(quiz.map((question) => question.prompt.trim())).size;
      const explanationCount = new Set(
        quiz.map((question) => question.explanation.trim()),
      ).size;
      if (focusCount < 4 || promptCount < 4 || explanationCount < 4) {
        gaps.push({
          course: `${subject.name}/${course.name}`,
          focusCount,
          promptCount,
          explanationCount,
        });
      }
    }
  }

  console.log('quiz functional distinctness gaps', gaps.length, gaps.slice(0, 30));
  expect(gaps).toHaveLength(0);
});

it('accepts every course by skill practice or causal explanation evidence', () => {
  const failures: Array<{ course: string; reason: string }> = [];

  for (const subject of getLearningV2Subjects()) {
    const skill = SKILL_SUBJECTS.has(subject.key);
    for (const course of subject.courses) {
      const plan = getLearningV2CoursePlan(subject.key, course.name);
      const body = plan.steps.map((step) => step.body).join('\n');
      const teachingText = plan.steps.flatMap((step) => [
        step.body,
        step.objective ?? '',
        step.practice ?? '',
        step.checkpoint ?? '',
      ]).join('\n');
      const actionEvidence = [
        body,
        plan.guidedPractice,
        plan.independentPractice,
        plan.codeLab?.description ?? '',
      ].join('\n');
      const tag = `${subject.name}/${course.name}`;

      if (!plan.prerequisite.trim() || !plan.plainLanguageGoal.trim()) {
        failures.push({ course: tag, reason: 'missing prerequisite or goal' });
      }
      if (plan.commonErrors.length < 2 || plan.sourceRefs.length < 2) {
        failures.push({ course: tag, reason: 'missing errors or sources' });
      }
      if (!OBSERVABLE_CHECK.test(teachingText)) {
        failures.push({ course: tag, reason: 'no observable check' });
      }
      if (skill && !ACTION_EVIDENCE.test(actionEvidence)) {
        failures.push({ course: tag, reason: 'skill course has no actionable evidence' });
      }
      if (!skill && !CAUSAL_EVIDENCE.test(teachingText)) {
        failures.push({ course: tag, reason: 'knowledge course lacks causal explanation' });
      }
    }
  }

  expect(failures).toEqual([]);
});
