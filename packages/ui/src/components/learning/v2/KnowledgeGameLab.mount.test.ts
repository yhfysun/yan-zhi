// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import KnowledgeGameLab from './KnowledgeGameLab.vue';
import type { KnowledgeGameEvidence } from '@yan-zhi/shared';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

async function mount(): Promise<{
  host: HTMLElement;
  completed: KnowledgeGameEvidence[];
  attempted: KnowledgeGameEvidence[];
}> {
  const completed: KnowledgeGameEvidence[] = [];
  const attempted: KnowledgeGameEvidence[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(KnowledgeGameLab, {
    seed: 42,
    onCompleted: (evidence: KnowledgeGameEvidence) => completed.push(evidence),
    onAttempted: (evidence: KnowledgeGameEvidence) => attempted.push(evidence),
  });
  app.mount(host);
  await nextTick();
  return { host, completed, attempted };
}

async function choose(host: HTMLElement, methodId: string): Promise<void> {
  (host.querySelector(`[data-knowledge-action="${methodId}"]`) as HTMLButtonElement).click();
  await nextTick();
}

describe('KnowledgeGameLab', () => {
  it('reveals one decision at a time and writes evidence after the informed route', async () => {
    const { host, completed, attempted } = await mount();

    expect(host.textContent).toContain('排序调度台');
    expect(host.textContent).toContain('K1–K3 自动验证通过');
    expect(host.querySelectorAll('[data-knowledge-action]')).toHaveLength(3);
    expect(host.querySelector('[data-knowledge-next]')).toBeNull();

    await choose(host, 'insertion');
    expect(host.querySelector('.kg-feedback')?.textContent).toContain('17 次比较');
    expect(host.querySelector('.kg-feedback')?.textContent).toContain('K1 · 规则成立');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();

    await choose(host, 'merge');
    expect(host.querySelector('.kg-feedback')?.textContent).toContain('K2 · 规则成立');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();

    await choose(host, 'merge');
    expect(host.querySelector('.kg-feedback')?.textContent).toContain('K3 · 规则成立');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();

    expect(host.querySelector('[data-knowledge-result]')?.textContent).toContain('实践证据已成立');
    expect(host.textContent).toContain('已记录到本课实践证据');
    expect(completed).toHaveLength(1);
    expect(attempted).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      courseName: '算法与数据结构 · 树、堆、排序与索引：归并、快排、堆排和稳定性',
      passed: true,
    });
    expect(completed[0].automaticVerification.ok).toBe(true);
    const replay = host.querySelector<HTMLButtonElement>('.kg-result footer button');
    expect(replay?.textContent).toContain('再练一次');
    replay?.click();
    await nextTick();
    expect(host.querySelector('[data-knowledge-result]')).toBeNull();
    expect(host.textContent).toContain('第 1 / 3 批');
  });

  it('keeps the misconception route inside the game so the learner can retry', async () => {
    const { host, completed, attempted } = await mount();

    await choose(host, 'merge');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();
    await choose(host, 'quick-last');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();
    await choose(host, 'quick-last');
    (host.querySelector('[data-knowledge-next]') as HTMLButtonElement).click();
    await nextTick();

    expect(host.querySelector('[data-knowledge-result]')?.textContent).toContain('比较预算超支');
    expect(host.textContent).toContain('再来一单');
    expect(completed).toHaveLength(0);
    expect(attempted).toHaveLength(1);
    expect(attempted[0].passed).toBe(false);

    (host.querySelector('.kg-result footer button') as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelector('[data-knowledge-result]')).toBeNull();
    expect(host.textContent).toContain('第 1 / 3 批');
  });
});
