import { describe, expect, it } from 'vitest';
import { parseGameKnowledgeMap } from '../src/services/game-knowledge-service.js';

const VALID_SKILL_RULE = {
  id: 'K1',
  kind: 'skill',
  statement: '接近有序的数据使用插入排序更省比较。',
  misconception: '任何输入都应该优先使用归并排序。',
  source: 'CLRS, Introduction to Algorithms, 3rd ed., §2.1-2.2',
  boundary: 'simplified',
  boundaryNote: '比较次数来自本工程实现，不等同于所有语言运行时。',
  mechanic: '接近有序的订单会让插入排序产生更少比较。',
  verification: 'informed 与 mis:K1 在相同 seed 上比较总分。',
  dependsOn: [],
};

describe('game knowledge contract', () => {
  it('accepts a sourced skill rule map', () => {
    const result = parseGameKnowledgeMap(JSON.stringify({
      version: 1,
      goal: '根据输入有序程度选择排序方法。',
      rules: [VALID_SKILL_RULE],
    }));

    expect(result.ok).toBe(true);
    expect(result.map?.rules[0]).toMatchObject({
      id: 'K1',
      kind: 'skill',
      boundary: 'simplified',
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects duplicate or malformed rule IDs', () => {
    const result = parseGameKnowledgeMap(JSON.stringify({
      version: 1,
      goal: '测试规则。',
      rules: [
        VALID_SKILL_RULE,
        { ...VALID_SKILL_RULE, statement: '重复规则。' },
        { ...VALID_SKILL_RULE, id: 'rule-3' },
      ],
    }));

    expect(result.ok).toBe(false);
    expect(result.diagnostics.some((item) => item.code === 'RULE_ID_INVALID')).toBe(true);
    expect(result.diagnostics.some((item) => item.code === 'RULE_ID_DUPLICATE')).toBe(true);
  });

  it('requires source, misconception and boundary note for simplified skill rules', () => {
    const result = parseGameKnowledgeMap(JSON.stringify({
      version: 1,
      goal: '测试规则。',
      rules: [{
        ...VALID_SKILL_RULE,
        source: '',
        misconception: '',
        boundaryNote: '',
      }],
    }));

    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
      'RULE_SOURCE_REQUIRED',
      'RULE_MISCONCEPTION_REQUIRED',
      'RULE_BOUNDARY_NOTE_REQUIRED',
    ]));
  });

  it('reports invalid JSON and an empty rules list without throwing', () => {
    const invalid = parseGameKnowledgeMap('{ broken');
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics[0].code).toBe('KNOWLEDGE_INVALID_JSON');

    const empty = parseGameKnowledgeMap(JSON.stringify({
      version: 1,
      goal: '测试规则。',
      rules: [],
    }));
    expect(empty.ok).toBe(false);
    expect(empty.diagnostics[0].code).toBe('KNOWLEDGE_RULES_REQUIRED');
  });
});
