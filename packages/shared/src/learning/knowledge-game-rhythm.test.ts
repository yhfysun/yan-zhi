import { describe, expect, it } from 'vitest';
import {
  RHYTHM_KNOWLEDGE_GAME,
  buildRhythmKnowledgeGameEvidence,
  createKnowledgeGameLearningRecord,
  createRhythmKnowledgeGameSession,
  knowledgeGameForCourse,
  recordKnowledgeGameAttempt,
  recordKnowledgeGameTransfer,
  summarizeKnowledgeGameLearning,
  verifyRhythmKnowledgeGame,
  type RhythmKnowledgeChoice,
} from './knowledge-game.js';

function bestRhythmChoice(
  session: ReturnType<typeof createRhythmKnowledgeGameSession>,
  index: number,
): RhythmKnowledgeChoice {
  const round = session.rounds[index];
  const optionId = round.actions
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
  return {
    roundId: round.id,
    optionId,
    cost: round.costs[optionId],
    tags: round.tags[optionId],
  };
}

describe('rhythm knowledge game', () => {
  it('adds a second POC in music and keeps seeded sessions deterministic', () => {
    expect(knowledgeGameForCourse('music', RHYTHM_KNOWLEDGE_GAME.courseName)?.id)
      .toBe(RHYTHM_KNOWLEDGE_GAME.id);
    expect(knowledgeGameForCourse('music', '其他音乐课')).toBeNull();
    expect(createRhythmKnowledgeGameSession(19)).toEqual(createRhythmKnowledgeGameSession(19));
    expect(createRhythmKnowledgeGameSession(19).rounds.map((round) => round.id))
      .not.toEqual(createRhythmKnowledgeGameSession(20).rounds.map((round) => round.id));
  });

  it('makes beat arithmetic, dotted values and syncopation affect the decision', () => {
    const session = createRhythmKnowledgeGameSession(42);
    const verification = verifyRhythmKnowledgeGame(session);
    const byRule = Object.fromEntries(session.rounds.map((round) => [round.primaryRuleId, round]));

    expect(byRule.R1.missingBeats).toBe(1);
    expect(byRule.R1.costs['quarter-rest']).toBe(0);
    expect(byRule.R2.events[0].beats).toBe(3);
    expect(byRule.R2.costs['half-rest']).toBeGreaterThan(0);
    expect(byRule.R3.missingBeats).toBe(0);
    expect(byRule.R3.costs.none).toBe(0);
    expect(verification.ok).toBe(true);
    expect(verification.rules.map((rule) => rule.ruleId)).toEqual(['R1', 'R2', 'R3']);
  });

  it('passes only an informed route and emits both follow and violation tags', () => {
    const session = createRhythmKnowledgeGameSession(42);
    const informed = session.rounds.map((_, index) => bestRhythmChoice(session, index));
    const passed = buildRhythmKnowledgeGameEvidence(session, informed, 2000);
    expect(passed.passed).toBe(true);
    expect(passed.totalCost).toBe(0);
    expect(passed.automaticVerification.offeredTags).toContain('R1:follow');
    expect(passed.automaticVerification.offeredTags).toContain('R1:violate');
    expect(passed.automaticVerification.offeredTags).toContain('R3:violate');

    const misconception = session.rounds.map((round) => ({
      roundId: round.id,
      optionId: round.misconceptionOptionId,
      cost: round.costs[round.misconceptionOptionId],
      tags: round.tags[round.misconceptionOptionId],
    }));
    expect(buildRhythmKnowledgeGameEvidence(session, misconception, 2001).passed).toBe(false);
  });
});

describe('knowledge game learning evidence', () => {
  it('keeps attempts 1 and 5 plus a transfer answer before claiming complete evidence', () => {
    const session = createRhythmKnowledgeGameSession(42);
    let record = createKnowledgeGameLearningRecord(RHYTHM_KNOWLEDGE_GAME);
    for (let index = 0; index < 5; index++) {
      const choices = session.rounds.map((round, roundIndex) => ({
        roundId: round.id,
        optionId: round.misconceptionOptionId,
        cost: roundIndex === 0 ? 12 - index * 2 : 0,
        tags: round.tags[round.misconceptionOptionId],
      }));
      const evidence = buildRhythmKnowledgeGameEvidence(session, choices, 3000 + index);
      record = recordKnowledgeGameAttempt(record, evidence, 4000 + index);
    }
    expect(summarizeKnowledgeGameLearning(record)).toMatchObject({
      attemptCount: 5,
      firstAttemptCost: 12,
      fifthAttemptCost: 4,
      costImprovement: 8,
      fifthAttemptReached: true,
      transferPassed: false,
      complete: false,
    });

    record = recordKnowledgeGameTransfer(
      record,
      RHYTHM_KNOWLEDGE_GAME.transferQuestion,
      RHYTHM_KNOWLEDGE_GAME.transferQuestion.answerId,
      5000,
    );
    expect(summarizeKnowledgeGameLearning(record)).toMatchObject({
      transferPassed: true,
      complete: true,
    });
  });
});
