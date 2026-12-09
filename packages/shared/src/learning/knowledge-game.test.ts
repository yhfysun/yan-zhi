import { describe, expect, it } from 'vitest';
import {
  SORTING_KNOWLEDGE_GAME,
  RHYTHM_KNOWLEDGE_GAME,
  buildKnowledgeGameEvidence,
  createKnowledgeGameSession,
  knowledgeGameByCourse,
  knowledgeGameByRef,
  knowledgeGameForCourse,
  verifyKnowledgeGame,
  type KnowledgeGameChoice,
} from './knowledge-game.js';
import { getLearningV2Catalog } from './v2.js';

function bestChoice(session: ReturnType<typeof createKnowledgeGameSession>, index: number): KnowledgeGameChoice {
  const round = session.rounds[index];
  const methodId = round.actions
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
  return {
    roundId: round.id,
    methodId,
    cost: round.costs[methodId],
    tags: round.tags[methodId],
  };
}

describe('sorting knowledge game', () => {
  it('is deterministic for the same seed and scoped to the sorting lesson only', () => {
    expect(createKnowledgeGameSession(73)).toEqual(createKnowledgeGameSession(73));
    expect(createKnowledgeGameSession(73)).not.toEqual(createKnowledgeGameSession(74));
    expect(knowledgeGameForCourse('algorithms', SORTING_KNOWLEDGE_GAME.courseName)?.id)
      .toBe(SORTING_KNOWLEDGE_GAME.id);
    expect(knowledgeGameForCourse('programming', SORTING_KNOWLEDGE_GAME.courseName)).toBeNull();
  });

  it('resolves games by stable gameRef and by subjectKey + courseId, not display name', () => {
    expect(knowledgeGameByRef(SORTING_KNOWLEDGE_GAME.gameRef)?.id).toBe(SORTING_KNOWLEDGE_GAME.id);
    expect(knowledgeGameByRef(RHYTHM_KNOWLEDGE_GAME.gameRef)?.id).toBe(RHYTHM_KNOWLEDGE_GAME.id);
    expect(knowledgeGameByRef('game.unknown.v9')).toBeNull();

    expect(knowledgeGameByCourse('algorithms', SORTING_KNOWLEDGE_GAME.courseId)?.gameRef)
      .toBe(SORTING_KNOWLEDGE_GAME.gameRef);
    expect(knowledgeGameByCourse('music', RHYTHM_KNOWLEDGE_GAME.courseId)?.gameRef)
      .toBe(RHYTHM_KNOWLEDGE_GAME.gameRef);
    // wrong subject or wrong courseId must not bind
    expect(knowledgeGameByCourse('music', SORTING_KNOWLEDGE_GAME.courseId)).toBeNull();
    expect(knowledgeGameByCourse('algorithms', RHYTHM_KNOWLEDGE_GAME.courseId)).toBeNull();
    expect(knowledgeGameByCourse('algorithms', '')).toBeNull();
  });

  it('uses the real comparison counts to make each knowledge rule affect the best decision', () => {
    const session = createKnowledgeGameSession(42);
    const first = session.rounds[0];
    const second = session.rounds[1];
    const third = session.rounds[2];

    expect(first.costs.insertion).toBeLessThan(first.costs.merge);
    expect(second.costs['quick-last']).toBeGreaterThan(second.costs.merge);
    expect(third.costs.merge).toBeLessThan(third.costs.insertion);
    expect(third.costs.merge).toBeLessThan(third.costs['quick-last']);
  });

  it('offers a follow and violation tag for every declared skill rule', () => {
    const verification = verifyKnowledgeGame(createKnowledgeGameSession(42));

    expect(verification.ok).toBe(true);
    expect(verification.rules.map((rule) => rule.ruleId)).toEqual(['K1', 'K2', 'K3']);
    expect(verification.rules.every((rule) => rule.offered && rule.gapRatio >= 0.15)).toBe(true);
    for (const ruleId of ['K1', 'K2', 'K3']) {
      expect(verification.offeredTags).toContain(`${ruleId}:follow`);
      expect(verification.offeredTags).toContain(`${ruleId}:violate`);
    }
  });

  it('passes only when the chosen decisions stay inside the evidence budget', () => {
    const session = createKnowledgeGameSession(42);
    const informed = session.rounds.map((_, index) => bestChoice(session, index));
    const passed = buildKnowledgeGameEvidence(session, informed, 1000);
    expect(passed.passed).toBe(true);
    expect(passed.totalCost).toBe(session.referenceCost);

    const misconception = session.rounds.map((round, index) => ({
      ...bestChoice(session, index),
      methodId: round.misconceptionMethodId,
      cost: round.costs[round.misconceptionMethodId],
      tags: round.tags[round.misconceptionMethodId],
    }));
    const failed = buildKnowledgeGameEvidence(session, misconception, 1001);
    expect(failed.passed).toBe(false);
    expect(failed.totalCost).toBeGreaterThan(session.budget);
  });
});

describe('知识游戏稳定绑定：目录 stableId 直连', () => {
  it('两个绑定课程的目录项带 stableId，且 knowledgeGameByCourse 能按它解析到同一游戏', () => {
    const catalog = getLearningV2Catalog();
    const cases = [
      { subjectKey: SORTING_KNOWLEDGE_GAME.subjectKey, game: SORTING_KNOWLEDGE_GAME },
      { subjectKey: RHYTHM_KNOWLEDGE_GAME.subjectKey, game: RHYTHM_KNOWLEDGE_GAME },
    ] as const;
    for (const { subjectKey, game } of cases) {
      const subject = catalog.subjects.find((s) => s.key === subjectKey);
      expect(subject, `缺少科目 ${subjectKey}`).toBeTruthy();
      const course = subject!.courses.find((c) => c.name === game.courseName);
      expect(course?.stableId, `${game.courseName} 缺 stableId`).toBeTruthy();
      expect(course!.stableId).toBe(game.courseId);
      expect(knowledgeGameByCourse(subjectKey, course!.stableId!)).toBeTruthy();
      expect(knowledgeGameByCourse(subjectKey, course!.stableId!)?.gameRef).toBe(game.gameRef);
    }
  });
});
