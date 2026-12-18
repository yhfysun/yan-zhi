// 单词闯关模板生成（game-studio · 学习教育）
// 守门点：生成的工程自包含、接了教育验收必备的 knowledge.json 与 __yzGameTestHooks、
// 6 个闯关环节齐全。钩子一旦丢失，ground_truth / verify / arena 会静默降级（游戏照常能玩，
// 但无法自动证明「规则决定胜负」），所以直接盯生成源码。
import { describe, expect, it } from 'vitest';
import {
  VOCAB_LEVELS,
  VOCAB_QUEST_DEFAULT,
  buildVocabQuestFiles,
} from '../src/plugins/game-studio/vocab-quest-template.js';
import {
  parseWordsFromText,
  normalizeWords,
  makeVocabQuestSpec,
} from '../src/plugins/game-studio/vocab-quest-build.js';

function fileMap(spec = VOCAB_QUEST_DEFAULT) {
  const m: Record<string, string> = {};
  for (const f of buildVocabQuestFiles(spec)) m[f.path] = f.content;
  return m;
}

describe('单词闯关模板生成', () => {
  it('6 个闯关环节齐全且与原文一致', () => {
    expect(VOCAB_LEVELS.map((l) => l.key)).toEqual([
      'recognize', 'listen', 'meaning', 'spelling', 'cloze', 'review',
    ]);
    expect(VOCAB_LEVELS.map((l) => l.label)).toEqual([
      '认词卡', '听音选词', '看义选词', '拼写挑战', '例句填空', '错题复习',
    ]);
  });

  it('生成自包含工程：index.html + src/main.js + design + README', () => {
    const files = buildVocabQuestFiles(VOCAB_QUEST_DEFAULT);
    expect(files.map((f) => f.path).sort()).toEqual([
      'README.md', 'design/brief.md', 'design/knowledge.json', 'index.html', 'src/main.js',
    ]);
    const html = files.find((f) => f.path === 'index.html')!.content;
    expect(html).toContain('<script src="./src/main.js">');
    // 内联空图标：避免 favicon 404 被证据面板当错误
    expect(html).toContain('<link rel="icon" href="data:," />');
    // 手机自适应
    expect(html).toContain('user-scalable=no');
  });

  it('生成源码接入确定性纯模型与教育测试钩子', () => {
    const js = fileMap()['src/main.js'];
    expect(js).toContain('window.__yzGameTestHooks');
    expect(js).toContain('function mulberry32');
    expect(js).toContain('replay:');
    expect(js).toContain('getState: function () { return getState(); }');
    expect(js).toContain("strategy === 'informed'");
    // 6 题型键写进源码，Remix 可改
    for (const k of ['recognize', 'listen', 'meaning', 'spelling', 'cloze']) {
      expect(js).toContain(`'${k}'`);
    }
    // Web Speech 发音（听音选词关）
    expect(js).toContain('speechSynthesis');
    // 错题收集
    expect(js).toContain('wrongWords');
  });

  it('knowledge.json 合法且含 source/misconception/verification 三要素', () => {
    const doc = JSON.parse(fileMap()['design/knowledge.json']);
    expect(doc.version).toBe(1);
    expect(doc.rules).toHaveLength(1);
    const r = doc.rules[0];
    expect(r.id).toBe('K1');
    expect(r.kind).toBe('skill');
    expect(typeof r.statement).toBe('string');
    expect(r.misconception).toBeTruthy();
    expect(r.source).toBeTruthy();
    expect(['exact', 'simplified', 'fictionalised']).toContain(r.boundary);
    if (r.boundary !== 'exact') expect(r.boundaryNote).toBeTruthy();
    expect(r.mechanic).toContain('lost');
    expect(r.verification).toBeTruthy();
  });

  it('spec 旋钮（每关题数 / 通关比例 / 词库）注入到源码', () => {
    const js = fileMap();
    expect(js['src/main.js']).toContain(`var PER_LEVEL = ${VOCAB_QUEST_DEFAULT.perLevel};`);
    expect(js['src/main.js']).toContain(`var PASS_RATIO = ${VOCAB_QUEST_DEFAULT.passRatio};`);
    // 内置示例词库被序列化进 WORDS
    expect(js['src/main.js']).toContain(JSON.stringify(VOCAB_QUEST_DEFAULT.words));
  });

  it('自定义 title 只改标题不改 slug 数据', () => {
    const files = buildVocabQuestFiles(VOCAB_QUEST_DEFAULT, { title: '我的词书闯关' });
    expect(files.find((f) => f.path === 'index.html')!.content).toContain('我的词书闯关');
    expect(files.find((f) => f.path === 'src/main.js')!.content).toContain('我的词书闯关');
  });
});

describe('单词闯关：词表→构建器（P1）', () => {
  it('parseWordsFromText 兼容空格/音标/逗号/制表/连字符', () => {
    const ws = parseWordsFromText([
      'apple 苹果',
      'absorb /əbˈzɔːb/ 吸收；理解',
      'brave, 勇敢的',
      'predict\t预言',
      'deliver - 递送',
    ].join('\n'));
    expect(ws.map((w) => w.word)).toEqual(['apple', 'absorb', 'brave', 'predict', 'deliver']);
    expect(ws.find((w) => w.word === 'absorb')?.gloss).toContain('吸收');
    expect(ws.find((w) => w.word === 'absorb')?.phonetic).toBe('əbˈzɔːb');
  });

  it('normalizeWords 缺字段优雅降级 + 按 word 去重 + example 含该词', () => {
    const out = normalizeWords([
      { word: 'apple', gloss: '苹果' },
      { word: 'Apple', gloss: '重复的' },
      { word: 'zoo', gloss: '' }, // 无释义 → 丢弃
    ]);
    expect(out).toHaveLength(1);
    const w = out[0];
    expect(w.word).toBe('apple');
    expect(w.phonetic).toBe('');
    expect(w.difficulty).toBe(1);
    expect(w.emoji).toBe('📘');
    expect(w.example).toContain('apple');
    expect(w.root).toBeTruthy();
    expect(w.mnemonic).toContain('apple');
  });

  it('makeVocabQuestSpec：词数<3 抛 INVALID_INPUT', () => {
    expect(() => makeVocabQuestSpec({ words: [{ word: 'a', gloss: '甲' }] })).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    );
  });

  it('makeVocabQuestSpec：结构化词表组装 + perLevel 夹到词数 + 自定义 title', () => {
    const spec = makeVocabQuestSpec({
      title: '三级词汇闯关',
      perLevel: 99,
      words: [
        { word: 'absorb', gloss: '吸收', phonetic: '/əbˈzɔːb/', root: 'ab+sorb' },
        { word: 'predict', gloss: '预言' },
        { word: 'achieve', gloss: '达成' },
        { word: 'brave', gloss: '勇敢' },
      ],
    });
    expect(spec.title).toBe('三级词汇闯关');
    expect(spec.words).toHaveLength(4);
    expect(spec.perLevel).toBeLessThanOrEqual(4);
    expect(spec.words[0].root).toBe('ab+sorb');
    expect(spec.slug.startsWith('vocab-')).toBe(true);
  });

  it('buildVocabQuestFiles 吃到自定义词库并保留测试钩子', () => {
    const spec = makeVocabQuestSpec({
      text: 'quantum 量子\ncatalyst 催化剂\nmomentum 动量',
    });
    const files = buildVocabQuestFiles(spec);
    const js = files.find((f) => f.path === 'src/main.js')!.content;
    expect(js).toContain('quantum');
    expect(js).toContain('window.__yzGameTestHooks');
    expect(js).toContain(JSON.stringify(spec.words));
  });
});
