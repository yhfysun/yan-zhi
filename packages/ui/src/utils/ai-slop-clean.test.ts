import { describe, it, expect } from 'vitest';
import { cleanAiSlop } from './ai-slop-clean';

describe('cleanAiSlop 去 AI 味', () => {
  it('移除开头套话与结尾固定句，保留事实正文', () => {
    const src = '好的，以下是方案：\n\n第一步：核对输入。\n第二步：执行并验收。\n\n希望对你有帮助！';
    const r = cleanAiSlop(src);
    expect(r.removed).toBeGreaterThan(0);
    expect(r.text).toContain('第一步：核对输入');
    expect(r.text).toContain('第二步：执行并验收');
    expect(r.text).not.toContain('希望对你有帮助');
    expect(r.text).not.toContain('以下是方案');
  });

  it('独立成行的模板句整行删除', () => {
    const r = cleanAiSlop('结论：通过。\n\n综上所述\n');
    expect(r.text).toBe('结论：通过。');
  });

  it('没有模板句时原样保留', () => {
    const src = '该目录包含 3 个文件：a.ts、b.ts、c.ts。';
    expect(cleanAiSlop(src)).toEqual({ text: src, removed: 0 });
  });
});
