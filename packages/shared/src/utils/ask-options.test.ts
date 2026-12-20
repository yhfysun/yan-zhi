import { describe, it, expect } from 'vitest';
import { normalizeAskOptions } from './ask-options';

describe('normalizeAskOptions', () => {
  it('字符串数组原样保留（去空）', () => {
    expect(normalizeAskOptions(['A', ' B ', '', 'C'])).toEqual(['A', ' B ', 'C']);
  });

  it('对象元素取 label，依次兜底 description', () => {
    expect(normalizeAskOptions([
      { label: '猜谜式', description: '抛反直觉问题' },
      { description: '只有描述' },
    ])).toEqual(['猜谜式', '只有描述']);
  });

  it('整段被双重编码成 JSON 字符串时解析回数组', () => {
    expect(normalizeAskOptions('[{"label":"A","description":"x"},{"label":"B"}]')).toEqual(['A', 'B']);
    expect(normalizeAskOptions('["A","B"]')).toEqual(['A', 'B']);
  });

  it('非数组的普通字符串当单个选项', () => {
    expect(normalizeAskOptions('直接回答')).toEqual(['直接回答']);
  });

  it('无有效项返回 undefined', () => {
    expect(normalizeAskOptions(undefined)).toBeUndefined();
    expect(normalizeAskOptions([])).toBeUndefined();
    expect(normalizeAskOptions('')).toBeUndefined();
    expect(normalizeAskOptions([{ foo: 1 }])).toBeUndefined();
  });
});
