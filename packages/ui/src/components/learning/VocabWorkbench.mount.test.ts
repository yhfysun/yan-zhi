// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import VocabWorkbench from './VocabWorkbench.vue';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));
vi.mock('../../api/client', () => ({ api: apiMock }));
vi.mock('../../utils/nativeTts', () => ({
  nativeSpeak: vi.fn(async () => false),
  nativeStopTts: vi.fn(),
}));

let app: App | null = null;

const examAt = Date.now() + 3 * 86_400_000;

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.post.mockReset();
  apiMock.patch.mockReset();
  apiMock.get.mockImplementation(async (url: string) => {
    if (url === '/learning/books') {
      return { data: [{ id: 'b1', name: 'CET4', wordCount: 120, levelCount: 6, dueCount: 3, examAt }] };
    }
    if (url.startsWith('/learning/books/b1/words/w1')) {
      return { data: { id: 'w1', word: 'apple', phonetic: '/ˈæpl/', gloss: 'n. 苹果', example: 'An apple.', box: 1, state: 'new', remaining: 4,
        recentAnswers: [{ id: 'a1', kind: 'dictation', correct: false, given: 'aple', expected: 'apple', createdAt: Date.now() }] } };
    }
    if (url.startsWith('/learning/books/b1/words')) {
      return { data: { words: [
        { id: 'w1', word: 'apple', phonetic: '/ˈæpl/', gloss: 'n. 苹果', example: 'An apple.', box: 1, state: 'new', remaining: 4 },
        { id: 'w2', word: 'book', phonetic: null, gloss: 'n. 书', example: null, box: 3, state: 'learning', remaining: 2 },
        { id: 'w3', word: 'master', phonetic: null, gloss: 'v. 掌握', example: null, box: 5, state: 'mastered', remaining: 0 },
      ] } };
    }
    if (url.includes('/dictation')) {
      return { data: { words: [
        { id: 'w1', word: 'apple', phonetic: null, gloss: 'n. 苹果', example: null, box: 1, state: 'new', remaining: 4, hint: '5 个字母' },
        { id: 'w2', word: 'book', phonetic: null, gloss: 'n. 书', example: null, box: 3, state: 'learning', remaining: 2, hint: '4 个字母' },
      ] } };
    }
    if (url.startsWith('/learning/review')) {
      return { data: { due: 2, questions: [
        { kind: 'choice', qid: 'rq1', wordId: 'w1', prompt: 'apple', phonetic: '/ˈæpl/', options: ['n. 苹果', 'n. 书'] },
        { kind: 'spelling', qid: 'rq2', wordId: 'w2', prompt: 'n. 书', gloss: 'n. 书', hint: 'b＿＿（4 个字母）' },
      ] } };
    }
    return { data: {} };
  });
  apiMock.post.mockImplementation(async (url: string) => {
    if (url.includes('/dictation/submit')) {
      return { data: { correct: 1, total: 2, stars: 1, passed: false, pct: 50, results: [
        { wordId: 'w1', word: 'apple', correct: true, expected: 'apple', given: 'apple', gloss: 'n. 苹果' },
        { wordId: 'w2', word: 'book', correct: false, expected: 'book', given: 'bok', gloss: 'n. 书' },
      ] } };
    }
    if (url === '/learning/review/submit') {
      return { data: { correct: 1, total: 2, stars: 1, passed: false, pct: 50, results: [
        { qid: 'rq1', word: 'apple', correct: true, expected: 'n. 苹果', given: 'n. 苹果' },
        { qid: 'rq2', word: 'book', correct: false, expected: 'book', given: 'bok' },
      ] } };
    }
    return { data: { ok: true } };
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(VocabWorkbench);
  app.mount(host);
  return host;
}

describe('VocabWorkbench', () => {
  it('首页展示词书与考试日倒数；进入词书后三态标签三重编码（颜色 class + 形状 + 文字）', async () => {
    const host = mount();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-books]')?.textContent).toContain('CET4'));
    expect(host.querySelector('[data-exam-countdown]')?.textContent).toContain('3 天');

    (host.querySelector('[data-vocab-book="b1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelectorAll('[data-vocab-word]').length).toBe(3));
    const chips = [...host.querySelectorAll('[data-vocab-word]')] as HTMLElement[];
    expect(chips.map((c) => c.dataset.state)).toEqual(['new', 'learning', 'mastered']);
    expect(chips[0].textContent).toContain('新词');
    expect(chips[1].textContent).toContain('学习中');
    expect(chips[2].textContent).toContain('已掌握');
    // 三重编码：状态 class（颜色）+ 形状元素 + 文字
    expect(chips[0].className).toContain('state-new');
    expect(chips[0].querySelector('.vocab-shape')).toBeTruthy();
    expect(host.textContent).toContain('距考试 3 天');
  });

  it('单词卡详情：音标/释义/例句/发音/最近答题/距掌握还差 N 次', async () => {
    const host = mount();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-book="b1"]')).toBeTruthy());
    (host.querySelector('[data-vocab-book="b1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-word="apple"]')).toBeTruthy());
    (host.querySelector('[data-vocab-word="apple"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-word-card]')).toBeTruthy());
    const card = host.querySelector('[data-word-card]') as HTMLElement;
    expect(card.textContent).toContain('/ˈæpl/');
    expect(card.textContent).toContain('n. 苹果');
    expect(card.textContent).toContain('An apple.');
    expect(card.querySelector('[data-word-remaining]')?.textContent).toContain('还差 4 次');
    expect(card.querySelector('[data-word-speak]')).toBeTruthy();
    expect(card.textContent).toContain('dictation');
    expect(card.textContent).toContain('答错');
  });

  it('短轮次：10 词一轮 → 星星评分 → 错词一键重练', async () => {
    const host = mount();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-book="b1"]')).toBeTruthy());
    (host.querySelector('[data-vocab-book="b1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-tab="round"]')).toBeTruthy());
    (host.querySelector('[data-vocab-tab="round"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-round]')).toBeTruthy());
    expect(host.querySelector('[data-round-progress]')?.textContent).toContain('1 / 2 词');
    expect(host.querySelector('[data-round-progress]')?.textContent).toContain('10 词一轮');
    // 第 1 题：看词选义
    const options = [...host.querySelectorAll('.vocab-round-options button')] as HTMLButtonElement[];
    expect(options.length).toBe(2);
    options[0].click();
    await nextTick();
    // 第 2 题：看义拼词
    (host.querySelectorAll('.vocab-dict-progress button')[1] as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelector('[data-round-kind]')?.getAttribute('data-round-kind')).toBe('spelling');
    (host.querySelector('[data-round-submit]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-round-result]')).toBeTruthy());
    expect(host.querySelector('[data-round-result]')?.textContent).toContain('答对 1 / 2');
    expect(host.querySelector('[data-round-result]')?.textContent).toContain('★');
    const retry = host.querySelector('[data-round-retry-wrong]') as HTMLButtonElement;
    expect(retry.textContent).toContain('只重练错词（1）');
    retry.click();
    await nextTick();
    expect(host.querySelector('[data-round-result]')).toBeNull();
    expect(host.querySelector('[data-round-progress]')?.textContent).toContain('1 / 1 词');
  });

  it('听写闭环：选词/参数 → 提示阶梯 → 统一对答案 → 只重练错词', async () => {
    const host = mount();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-book="b1"]')).toBeTruthy());
    (host.querySelector('[data-vocab-book="b1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-vocab-tab="dictation"]')).toBeTruthy());
    (host.querySelector('[data-vocab-tab="dictation"]') as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelector('[data-dict-size="10"]')).toBeTruthy();
    expect(host.querySelector('[data-dict-size="20"]')).toBeTruthy();
    expect(host.querySelector('[data-dict-size="all"]')).toBeTruthy();
    expect(host.querySelector('[data-dict-repeat]')).toBeTruthy();
    expect(host.querySelector('[data-dict-interval]')).toBeTruthy();

    (host.querySelector('[data-dict-start]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-dict-current]')).toBeTruthy());
    expect(host.querySelector('[data-dict-slow]')).toBeTruthy();
    (host.querySelector('[data-dict-hint]') as HTMLButtonElement).click();
    await nextTick();
    expect(host.querySelector('[data-dict-hint-text]')?.textContent).toContain('5 个字母');

    (host.querySelector('[data-dict-submit]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.querySelector('[data-dict-result]')).toBeTruthy());
    expect(host.querySelector('[data-dict-result]')?.textContent).toContain('答对 1 / 2');
    expect(host.querySelector('[data-dict-result]')?.textContent).toContain('★');
    const retry = host.querySelector('[data-dict-retry-wrong]') as HTMLButtonElement;
    expect(retry.textContent).toContain('只重练错词（1）');
    retry.click();
    await nextTick();
    expect(host.querySelector('[data-dict-result]')).toBeNull();
    expect(host.querySelector('[data-dict-current]')).toBeTruthy();
  });
});
