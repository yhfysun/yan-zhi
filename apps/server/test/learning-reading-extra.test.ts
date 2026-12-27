// 阅读 P1 增强回归（2026-12-27）：逐段翻译缓存命中/增量补翻、随读测验规则出题与判分、
// 阅读问答引用定位（[n] → 章节/段落映射）。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const aiMock = vi.hoisted(() => ({
  chat: vi.fn(async () => ({ content: '[]' })),
  modelRow: vi.fn(() => ({ id: 'm1' }) as unknown),
}));
vi.mock('../src/services/model-row', () => ({ loadModelRow: aiMock.modelRow }));
vi.mock('../src/services/llm-call', () => ({ chatViaRow: aiMock.chat }));

import {
  normalizeReadingTranslateMode, translateReadingParagraphs, buildReadingQuiz, gradeReadingQuiz,
  askReadingQuestion,
} from '../src/learning/reading-extra';

const uid = `reading-extra-${Date.now()}`;

beforeEach(() => {
  aiMock.chat.mockReset();
  aiMock.modelRow.mockReset();
  aiMock.modelRow.mockReturnValue({ id: 'm1' });
});

describe('阅读翻译（文言文→现代汉语等）+ 段落缓存', () => {
  it('模式归一化：未知值回落 classical_to_modern', () => {
    expect(normalizeReadingTranslateMode('modern_to_classical')).toBe('modern_to_classical');
    expect(normalizeReadingTranslateMode('en_zh')).toBe('en_zh');
    expect(normalizeReadingTranslateMode('xxx')).toBe('classical_to_modern');
    expect(normalizeReadingTranslateMode(undefined)).toBe('classical_to_modern');
  });

  it('首次批量补翻写缓存 → 再次请求全命中缓存 → 新增段落只补翻缺的那段', async () => {
    const bookId = `book-${uid}`;
    const paras = ['学而时习之，不亦说乎？', '有朋自远方来，不亦乐乎？'];
    aiMock.chat.mockResolvedValueOnce({ content: JSON.stringify(['学习了知识按时温习，不也很愉快吗？', '有志同道合的朋友从远方来，不也很快乐吗？']) });
    const first = await translateReadingParagraphs(uid, { bookId, chapterIndex: 1, mode: 'classical_to_modern', paragraphs: paras });
    expect(first.aiCalls).toBe(1);
    expect(first.cached).toBe(0);
    expect(first.translations[0]).toContain('温习');
    expect(aiMock.chat).toHaveBeenCalledTimes(1);

    const second = await translateReadingParagraphs(uid, { bookId, chapterIndex: 1, mode: 'classical_to_modern', paragraphs: paras });
    expect(second.aiCalls).toBe(0);
    expect(second.cached).toBe(2);
    expect(second.translations).toEqual(first.translations);
    expect(aiMock.chat).toHaveBeenCalledTimes(1);

    // 不同模式不复用古典译文缓存：换 mode 仍是未命中 → 重新翻译
    aiMock.chat.mockResolvedValueOnce({ content: JSON.stringify(['学习并时常温习，不是很快乐吗？', '朋友从远处来，不也是快乐的吗？']) });
    const en = await translateReadingParagraphs(uid, { bookId, mode: 'modern_to_classical', paragraphs: paras });
    expect(en.aiCalls).toBe(1);
    expect(en.cached).toBe(0);

    // 混合：一段已缓存 + 一段新段 → 只把新段发给模型
    aiMock.chat.mockResolvedValueOnce({ content: JSON.stringify(['人不知而不愠，不亦君子乎？']) });
    const mixed = await translateReadingParagraphs(uid, {
      bookId, mode: 'classical_to_modern', paragraphs: [paras[0], '人不知而不愠，不亦君子乎？'],
    });
    expect(mixed.aiCalls).toBe(1);
    expect(mixed.cached).toBe(1);
    expect(mixed.translations[0]).toContain('温习');
    expect(mixed.translations[1]).toContain('君子');
    const sentContent = JSON.stringify(aiMock.chat.mock.calls.at(-1)?.[1]);
    expect(sentContent).toContain('人不知而不愠');
    expect(sentContent).not.toContain('学而时习之');
  });

  it('译文数量不齐时如实报错、不写坏缓存', async () => {
    const bookId = `book-err-${uid}`;
    aiMock.chat.mockResolvedValueOnce({ content: JSON.stringify(['只有一段']) });
    await expect(
      translateReadingParagraphs(uid, { bookId, mode: 'en_zh', paragraphs: ['one', 'two'] }),
    ).rejects.toThrow('不完整');
  });
});

describe('随读测验：规则出题 + 判分', () => {
  const paras = [
    'Learning a language requires patience and daily practice. Patience grows when you review mistakes carefully.',
    '读书破万卷，下笔如有神。阅读经典能够开阔视野，积累表达。',
  ];

  it('从长句中挖空出 4 选 1 填空，答案在选项内、题干留空、重复调用结果一致', () => {
    const qs = buildReadingQuiz(paras, 2);
    expect(qs.length).toBe(2);
    for (const q of qs) {
      expect(q.kind).toBe('cloze');
      expect(q.options.length).toBe(4);
      expect(q.options).toContain(q.answer);
      expect(q.sentence).toContain('______');
      expect(q.sentence).not.toContain(q.answer);
      expect(new Set(q.options).size).toBe(4);
    }
    expect(buildReadingQuiz(paras, 2)).toEqual(qs);
    expect(buildReadingQuiz(['太短'], 5)).toEqual([]);
  });

  it('判分返回正确数与错题回顾（错题带原句与正确答案）', () => {
    const qs = buildReadingQuiz(paras, 2);
    const answers: Record<string, string> = {};
    answers[qs[0].id] = qs[0].answer;
    answers[qs[1].id] = qs[1].options.find((o) => o !== qs[1].answer) || '';
    const g = gradeReadingQuiz(qs, answers);
    expect(g.total).toBe(2);
    expect(g.correct).toBe(1);
    expect(g.wrong.length).toBe(1);
    expect(g.wrong[0]).toMatchObject({ id: qs[1].id, answer: qs[1].answer, given: answers[qs[1].id] });
    expect(g.wrong[0].sentence).toContain('______');
  });
});

describe('阅读问答：上下文编号 + 引用定位', () => {
  it('回答里的 [n] 映射回章节/段落并去重，越界编号忽略', async () => {
    aiMock.chat.mockResolvedValueOnce({
      content: '按第 2 段，作者认为阅读经典能开阔视野 [2]，同时积累表达 [2]；另有说法 [9]。',
    });
    const r = await askReadingQuestion(uid, {
      question: '阅读经典有什么好处？',
      selection: '阅读经典能够开阔视野',
      context: [
        { chapterIndex: 0, paragraphIndex: 3, text: '读书破万卷，下笔如有神。' },
        { chapterIndex: 0, paragraphIndex: 4, text: '阅读经典能够开阔视野，积累表达。' },
      ],
    });
    expect(r.citations.length).toBe(1);
    expect(r.citations[0]).toMatchObject({ index: 2, chapterIndex: 0, paragraphIndex: 4 });
    const sent = JSON.stringify(aiMock.chat.mock.calls.at(-1));
    expect(sent).toContain('[1] 读书破万卷');
    expect(sent).toContain('[2] 阅读经典');
    expect(sent).toContain('划选原文');
  });

  it('缺上下文/缺模型时明确报错', async () => {
    await expect(askReadingQuestion(uid, { question: '问什么', context: [] })).rejects.toThrow('缺少上下文段落');
    aiMock.modelRow.mockReturnValueOnce(undefined);
    await expect(
      askReadingQuestion(uid, { question: '问什么', context: [{ chapterIndex: 0, paragraphIndex: 0, text: '有内容' }] }),
    ).rejects.toThrow('没有可用的 LLM');
  });
});
