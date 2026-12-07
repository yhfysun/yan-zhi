// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import KnowledgeGameLearningPanel from './KnowledgeGameLearningPanel.vue';
import {
  RHYTHM_KNOWLEDGE_GAME,
  buildRhythmKnowledgeGameEvidence,
  createKnowledgeGameLearningRecord,
  createRhythmKnowledgeGameSession,
  recordKnowledgeGameAttempt,
  recordKnowledgeGameTransfer,
  type KnowledgeGameLearningRecord,
  type RhythmKnowledgeChoice,
} from '@yan-zhi/shared';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

function buildRecord(attempts: number, transferCorrect = false): KnowledgeGameLearningRecord {
  const session = createRhythmKnowledgeGameSession(42);
  let record = createKnowledgeGameLearningRecord(RHYTHM_KNOWLEDGE_GAME);
  for (let index = 0; index < attempts; index++) {
    const choices: RhythmKnowledgeChoice[] = session.rounds.map((round, roundIndex) => {
      const optionId = index === 1
        ? round.actions
            .map((action) => action.id)
            .sort((left, right) => round.costs[left] - round.costs[right])[0]
        : round.misconceptionOptionId;
      return {
        roundId: round.id,
        optionId,
        cost: index === 1
          ? 0
          : roundIndex === 0 ? Math.max(0, 12 - index * 2) : 0,
        tags: round.tags[optionId],
      };
    });
    record = recordKnowledgeGameAttempt(
      record,
      buildRhythmKnowledgeGameEvidence(session, choices, 1000 + index),
      2000 + index,
    );
  }
  return transferCorrect
    ? recordKnowledgeGameTransfer(
        record,
        RHYTHM_KNOWLEDGE_GAME.transferQuestion,
        RHYTHM_KNOWLEDGE_GAME.transferQuestion.answerId,
        3000,
      )
    : record;
}

async function mount(record: KnowledgeGameLearningRecord | null): Promise<{
  host: HTMLElement;
  answers: string[];
}> {
  const answers: string[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(KnowledgeGameLearningPanel, {
    game: RHYTHM_KNOWLEDGE_GAME,
    record,
    onAnswer: (optionId: string) => answers.push(optionId),
  });
  app.mount(host);
  await nextTick();
  return { host, answers };
}

describe('KnowledgeGameLearningPanel', () => {
  it('keeps transfer evidence locked until one game attempt passes', async () => {
    const { host } = await mount(null);
    expect(host.textContent).toContain('0 / 5');
    expect(host.textContent).toContain('先通过一次知识游戏后解锁');
    expect([...host.querySelectorAll<HTMLButtonElement>('.kg-learning-options button')]
      .every((button) => button.disabled)).toBe(true);
  });

  it('compares attempt 1 and 5 and records a transfer answer', async () => {
    const record = buildRecord(5);
    const { host, answers } = await mount(record);
    expect(host.textContent).toContain('5 / 5');
    expect(host.textContent).toContain('首次误差12');
    expect(host.textContent).toContain('第五次误差4');
    expect(host.textContent).toContain('-8');
    const option = host.querySelector<HTMLButtonElement>('.kg-learning-options button');
    if (!option) throw new Error('Missing transfer option');
    expect(option.disabled).toBe(false);
    option.click();
    expect(answers).toHaveLength(1);
  });

  it('marks learning-effect evidence complete only after five attempts and transfer pass', async () => {
    const { host } = await mount(buildRecord(5, true));
    expect(host.textContent).toContain('学习效果证据完整');
    expect(host.textContent).toContain('迁移验证通过');
    expect(host.textContent).toContain('附点二分音符等于 3 拍');
  });
});
