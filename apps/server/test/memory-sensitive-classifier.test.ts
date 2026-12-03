import { describe, expect, it } from 'vitest';
import cases from './fixtures/memory-sensitive-eval.json';
import {
  classifySensitiveMemoryContent,
  redactSensitiveMemoryData,
} from '../src/services/memory-sensitive.js';

describe('记忆敏感信息评测集', () => {
  it('评测集已达到生产回归规模', () => {
    const rejected = cases.filter((item) => item.expected === 'reject');
    const retained = cases.filter((item) => item.expected === 'retain');
    expect(cases.length).toBeGreaterThanOrEqual(150);
    expect(rejected.length).toBeGreaterThanOrEqual(75);
    expect(retained.length).toBeGreaterThanOrEqual(65);
    expect(new Set(cases.map((item) => item.text)).size).toBe(cases.length);
    for (const category of ['credential', 'identity', 'financial']) {
      expect(rejected.filter((item) => item.category === category).length).toBeGreaterThanOrEqual(20);
    }
  });

  it('真实保留/拒绝样本全部符合预期', () => {
    const failures = cases.flatMap((item) => {
      const result = classifySensitiveMemoryContent(item.text);
      const expectedSensitive = item.expected === 'reject';
      if (result.sensitive !== expectedSensitive) {
        return [{ text: item.text, expected: item.expected, actual: result }];
      }
      if (expectedSensitive && result.category !== item.category) {
        return [{ text: item.text, expectedCategory: item.category, actualCategory: result.category }];
      }
      return [];
    });
    expect(failures).toEqual([]);
  });

  it('拒绝原因不泄露原始敏感值', () => {
    const secret = 'P@ssw0rd-2026';
    const result = classifySensitiveMemoryContent(`我的数据库密码是 ${secret}`);
    expect(result.sensitive).toBe(true);
    expect(result.reason).not.toContain(secret);
  });

  it('证据和元数据中的敏感字符串会被递归脱敏', () => {
    const redacted = redactSensitiveMemoryData({
      evidence: '我的密码是 P@ssw0rd-2026',
      nested: {
        note: '信用卡 4111 1111 1111 1111',
        safe: '以后报告默认用 Word',
      },
    });
    expect(JSON.stringify(redacted)).not.toContain('P@ssw0rd-2026');
    expect(JSON.stringify(redacted)).not.toContain('4111 1111 1111 1111');
    expect(redacted.nested.safe).toBe('以后报告默认用 Word');
  });
});
