import { describe, expect, it } from 'vitest';
import { buildMindOutline } from './video-mindmap';

describe('buildMindOutline 视频课思维导图大纲', () => {
  it('空笔记给可用的起步根节点', () => {
    const r = buildMindOutline({ title: '第 1 课' });
    expect(r.outline).toContain('# 第 1 课');
    expect(r.outline).toContain('双击节点改字');
    expect(r.fence).toContain('```mind');
    expect(r.nodeCount).toBeGreaterThan(1);
  });

  it('清理时间戳与列表语法，保留标题层级与缩进', () => {
    const r = buildMindOutline({
      title: '配方法',
      notes: '## 概念\n- ⏱1:02 完全平方公式\n  - 配方步骤\n1. 移项\n',
    });
    expect(r.outline).toContain('# 配方法');
    expect(r.outline).toContain('- 概念');
    expect(r.outline).toContain('  - 完全平方公式');
    expect(r.outline).toContain('    - 配方步骤');
    expect(r.outline).not.toContain('⏱');
    expect(r.outline).not.toContain('1. ');
  });

  it('maxNodes 限制节点数', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `- 要点 ${i + 1}`).join('\n');
    const r = buildMindOutline({ title: '测试', notes, maxNodes: 5 });
    expect(r.nodeCount).toBe(6); // 根节点 + 5
    expect(r.outline).toContain('要点 5');
    expect(r.outline).not.toContain('要点 6');
  });
});
