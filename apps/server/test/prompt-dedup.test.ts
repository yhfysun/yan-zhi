import { describe, expect, it } from 'vitest';
import { dedupeRepeatedPromptBlocks } from '../src/services/prompt-dedup.js';

const MARKER = '【网页登录与页面操作 · 委派 pageAgent】';

describe('dedupeRepeatedPromptBlocks', () => {
  it('重复块只保留最后一次（最新版），其余段落原样保留', () => {
    const prompt = [
      '基础规则',
      '',
      MARKER,
      '- 旧版规则 A',
      '',
      '【明确操作直接执行】',
      '- 直接执行',
      '',
      MARKER,
      '- 新版规则 B',
      '',
      '## 产物目录',
      '- 交付目录',
    ].join('\n');
    const result = dedupeRepeatedPromptBlocks(prompt, MARKER);
    expect(result.removed).toBeGreaterThan(0);
    expect(result.text.includes('旧版规则 A')).toBe(false);
    expect(result.text.includes('新版规则 B')).toBe(true);
    expect(result.text.includes('【明确操作直接执行】')).toBe(true);
    expect(result.text.includes('## 产物目录')).toBe(true);
    expect(result.text.split(MARKER)).toHaveLength(2);
  });

  it('单次出现或无标记时不改动，且结果幂等', () => {
    const single = `开头\n${MARKER}\n- 唯一一段\n结尾`;
    expect(dedupeRepeatedPromptBlocks(single, MARKER)).toEqual({ text: single, removed: 0 });
    expect(dedupeRepeatedPromptBlocks('普通提示词', MARKER)).toEqual({ text: '普通提示词', removed: 0 });
    const dup = `${MARKER}\n- 旧\n${MARKER}\n- 新`;
    const once = dedupeRepeatedPromptBlocks(dup, MARKER);
    expect(dedupeRepeatedPromptBlocks(once.text, MARKER).removed).toBe(0);
  });
});
