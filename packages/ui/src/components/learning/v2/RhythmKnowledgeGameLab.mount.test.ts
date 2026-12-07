// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import RhythmKnowledgeGameLab from './RhythmKnowledgeGameLab.vue';
import type { RhythmKnowledgeGameEvidence } from '@yan-zhi/shared';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

async function mount(): Promise<{
  host: HTMLElement;
  completed: RhythmKnowledgeGameEvidence[];
  attempted: RhythmKnowledgeGameEvidence[];
}> {
  const completed: RhythmKnowledgeGameEvidence[] = [];
  const attempted: RhythmKnowledgeGameEvidence[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(RhythmKnowledgeGameLab, {
    seed: 42,
    onCompleted: (evidence: RhythmKnowledgeGameEvidence) => completed.push(evidence),
    onAttempted: (evidence: RhythmKnowledgeGameEvidence) => attempted.push(evidence),
  });
  app.mount(host);
  await nextTick();
  return { host, completed, attempted };
}

async function choose(host: HTMLElement, optionId: string): Promise<void> {
  (host.querySelector(`[data-rhythm-action="${optionId}"]`) as HTMLButtonElement).click();
  await nextTick();
}

async function next(host: HTMLElement): Promise<void> {
  (host.querySelector('[data-rhythm-next]') as HTMLButtonElement).click();
  await nextTick();
}

describe('RhythmKnowledgeGameLab', () => {
  it('completes three meter repairs through beat arithmetic and dotted values', async () => {
    const { host, completed, attempted } = await mount();
    expect(host.textContent).toContain('节拍修复台');
    expect(host.textContent).toContain('R1–R3 自动验证通过');

    await choose(host, 'quarter-rest');
    expect(host.querySelector('.rkg-feedback')?.textContent).toContain('R1 · 规则成立');
    await next(host);

    await choose(host, 'quarter-rest');
    expect(host.querySelector('.rkg-feedback')?.textContent).toContain('R2 · 规则成立');
    await next(host);

    await choose(host, 'none');
    expect(host.querySelector('.rkg-feedback')?.textContent).toContain('R3 · 规则成立');
    await next(host);

    expect(host.querySelector('[data-knowledge-result]')?.textContent).toContain('实践证据已成立');
    expect(attempted).toHaveLength(1);
    expect(attempted[0].passed).toBe(true);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      gameId: 'rhythm-meter',
      courseName: '现代通用乐理',
      passed: true,
    });
  });

  it('records a failed attempt so repeated-play evidence begins at attempt one', async () => {
    const { host, completed, attempted } = await mount();
    await choose(host, 'eighth-rest');
    await next(host);
    await choose(host, 'half-rest');
    await next(host);
    await choose(host, 'quarter-rest');
    await next(host);

    expect(host.querySelector('[data-knowledge-result]')?.textContent).toContain('仍有节拍误差');
    expect(attempted).toHaveLength(1);
    expect(attempted[0].passed).toBe(false);
    expect(completed).toHaveLength(0);
  });
});
