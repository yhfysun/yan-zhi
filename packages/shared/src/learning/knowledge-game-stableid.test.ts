// 知识游戏「稳定 ID 三件套」契约测试（courseId / gameRef / stableId 透传）。
//
// 钉住红线：
//   1) 业务绑定优先走稳定 id：登记了 courseId 的课，即便课程显示名改动仍能命中游戏；
//   2) 旧路径（按 courseName）保留，未登记 courseId 的旧课行为不变（渐进迁移）；
//   3) subjectKey 必须匹配，避免跨科目误命中；gameRef/courseId 不一致时静默回落到按名；
//   4) gameRef 格式 [a-z0-9][a-z0-9._-]* ≤64 且全局唯一，courseId 不重复绑定多个游戏；
//   5) pack 课程自带 id 透传为 stableId；内置科目未登记 courseId 时 stableId 为 undefined
//      （不影响位置派生 id = 进度存储键）。

import { afterEach, describe, expect, it } from 'vitest';
import {
  ALL_KNOWLEDGE_GAMES,
  RHYTHM_KNOWLEDGE_GAME,
  SORTING_KNOWLEDGE_GAME,
  auditKnowledgeGameRefs,
  isValidKnowledgeGameRef,
  knowledgeGameByRef,
  knowledgeGameForCourse,
} from './knowledge-game.js';
import {
  clearLearningContentPacks,
  configureLearningContentDistribution,
  getLearningV2Subjects,
  getLearningV2Subject,
  registerLearningContentPacks,
} from './v2.js';
import { createLearningSubjectPack } from './learning-content-pack.js';

afterEach(() => {
  clearLearningContentPacks();
  configureLearningContentDistribution(null);
});

describe('knowledge game stable-id contract', () => {
  it('已声明游戏的 gameRef / courseId 审计通过（格式合法且全局唯一）', () => {
    expect(auditKnowledgeGameRefs()).toEqual([]);
  });

  it('gameRef 校验：接受规范形态，拒绝大写/非法起始/空/超长', () => {
    expect(isValidKnowledgeGameRef('kg.algorithms.sorting-dispatch')).toBe(true);
    expect(isValidKnowledgeGameRef('a0.b_c-d')).toBe(true);
    expect(isValidKnowledgeGameRef('0leading-digit')).toBe(true);
    // 起始必须小写字母或数字，不能是分隔符
    expect(isValidKnowledgeGameRef('.leading-dot')).toBe(false);
    expect(isValidKnowledgeGameRef('-leading-hyphen')).toBe(false);
    expect(isValidKnowledgeGameRef('Uppercase')).toBe(false);
    expect(isValidKnowledgeGameRef('has space')).toBe(false);
    expect(isValidKnowledgeGameRef('')).toBe(false);
    expect(isValidKnowledgeGameRef(undefined)).toBe(false);
    expect(isValidKnowledgeGameRef('x'.repeat(65))).toBe(false);
    expect(isValidKnowledgeGameRef('x'.repeat(64))).toBe(true);
  });

  it('knowledgeGameByRef 反查命中原定义', () => {
    expect(knowledgeGameByRef(SORTING_KNOWLEDGE_GAME.gameRef!)?.id).toBe('sorting-dispatch');
    expect(knowledgeGameByRef('kg.does.not.exist')).toBeNull();
  });

  it('按名旧路径保留：未传 stableId 时与改造前一致', () => {
    expect(knowledgeGameForCourse('algorithms', SORTING_KNOWLEDGE_GAME.courseName)?.id)
      .toBe('sorting-dispatch');
    expect(knowledgeGameForCourse('music', RHYTHM_KNOWLEDGE_GAME.courseName)?.id)
      .toBe('rhythm-meter');
    expect(knowledgeGameForCourse('programming', SORTING_KNOWLEDGE_GAME.courseName)).toBeNull();
  });

  it('stableId 命中即升级稳定绑定，课程显示名改动也不断', () => {
    // 故意传一个错误/过期的 courseName，只要 subjectKey + courseId 命中即用。
    expect(
      knowledgeGameForCourse('algorithms', '课程已改名-旧名失效', 'course.algorithms.sorting')?.id,
    ).toBe('sorting-dispatch');
    expect(
      knowledgeGameForCourse('music', '随便什么名', 'course.music.rhythm-meter')?.id,
    ).toBe('rhythm-meter');
  });

  it('subjectKey 不一致时稳定 id 不误命中（不跨科目串绑定）', () => {
    expect(knowledgeGameForCourse('music', 'x', 'course.algorithms.sorting')).toBeNull();
    expect(knowledgeGameForCourse('algorithms', 'x', 'course.music.rhythm-meter')).toBeNull();
  });

  it('stableId 与课程名都不匹配时回退失败，返回 null', () => {
    expect(knowledgeGameForCourse('algorithms', '无关课程', 'course.unknown.thing')).toBeNull();
  });

  it('审计可发现 gameRef 重复 / 非法 / courseId 重复绑定', () => {
    const broken = [
      { ...SORTING_KNOWLEDGE_GAME, gameRef: 'kg.dup' },
      { ...RHYTHM_KNOWLEDGE_GAME, gameRef: 'kg.dup' },
    ];
    expect(auditKnowledgeGameRefs(broken).join('\n')).toContain('gameRef 重复');

    const badFormat = [{ ...SORTING_KNOWLEDGE_GAME, gameRef: 'Bad-Ref' }];
    expect(auditKnowledgeGameRefs(badFormat).join('\n')).toContain('gameRef 非法');

    const missingRef = [{ ...SORTING_KNOWLEDGE_GAME, gameRef: undefined }];
    expect(auditKnowledgeGameRefs(missingRef).join('\n')).toContain('缺少 gameRef');

    const dupCourse = [
      { ...SORTING_KNOWLEDGE_GAME, courseId: 'course.x.y' },
      { ...RHYTHM_KNOWLEDGE_GAME, courseId: 'course.x.y' },
    ];
    expect(auditKnowledgeGameRefs(dupCourse).join('\n')).toContain('courseId 重复绑定');
  });

  it('ALL_KNOWLEDGE_GAMES 至少含两门且都能按稳定 id 命中', () => {
    expect(ALL_KNOWLEDGE_GAMES.length).toBeGreaterThanOrEqual(2);
    for (const game of ALL_KNOWLEDGE_GAMES) {
      expect(game.subjectKey && game.courseId && game.gameRef).toBeTruthy();
      expect(knowledgeGameForCourse(game.subjectKey!, '任意名', game.courseId!)?.id).toBe(game.id);
    }
  });

  it('已登记 courseId 的内置课程透出 stableId，并按稳定 id 命中（课程改名不断链）', () => {
    const sorting = getLearningV2Subject('algorithms')?.courses.find((c) => c.courseId === 'course.algorithms.sorting');
    expect(sorting?.stableId).toBe('course.algorithms.sorting');
    expect(sorting?.id).toContain(':'); // 位置派生 id 仍在，进度键不受影响
    expect(knowledgeGameForCourse('algorithms', '已改名的课程-Z', 'course.algorithms.sorting')?.id).toBe('sorting-dispatch');

    const rhythm = getLearningV2Subject('music')?.courses.find((c) => c.courseId === 'course.music.rhythm-meter');
    expect(rhythm?.stableId).toBe('course.music.rhythm-meter');
    expect(knowledgeGameForCourse('music', '已改名的课程-W', 'course.music.rhythm-meter')?.id).toBe('rhythm-meter');
  });

  it('未登记 courseId 的内置课程 stableId 仍为 undefined（位置派生 id 不受影响）', () => {
    let undefinedCount = 0;
    for (const subject of getLearningV2Subjects()) {
      for (const course of subject.courses) {
        if (!course.courseId) {
          expect(course.stableId).toBeUndefined();
          undefinedCount += 1;
        }
        expect(course.id).toContain(':'); // 位置派生展示 id 始终照常生成
      }
    }
    expect(undefinedCount).toBeGreaterThan(10);
  });

  it('内容包课程自带 id 透传为 stableId', () => {
    const pack = createLearningSubjectPack('math', {
      distribution: 'ondemand',
      generatedAt: '2026-11-23T00:00:00.000Z',
    });
    registerLearningContentPacks([pack]);
    const view = getLearningV2Subject('math');
    expect(view?.courses.length).toBe(pack.courses.length);
    expect(view?.courses[0]?.stableId).toBe(pack.courses[0]?.id);
  });
});
