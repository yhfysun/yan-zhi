// 媒体生产指引必须按“当前智能体是否挂了媒体工具”条件注入：
// 不能写进公共/默认系统提示词，否则所有模式和桌面端默认助手都会被无关内容污染。
import { describe, expect, it } from 'vitest';
import { buildSystemPromptForBackend } from '../src/llm-task-manager';
import { db } from '../src/db';

describe('媒体生产指引的作用域', () => {
  it('挂了媒体工具的智能体包含媒体指引', () => {
    const row = db.prepare('SELECT builtin_tool_ids FROM agent WHERE id = ?').get('a_default_assistant') as any;
    const before = row?.builtin_tool_ids || '[]';
    try {
      db.prepare('UPDATE agent SET builtin_tool_ids = ? WHERE id = ?').run('["media_compose"]', 'a_default_assistant');
      const prompt = buildSystemPromptForBackend('a_default_assistant', 'guest');
      expect(prompt).toContain('【图片 / 视频 / 配音 · 内置媒体工具】');
    } finally {
      db.prepare('UPDATE agent SET builtin_tool_ids = ? WHERE id = ?').run(before, 'a_default_assistant');
    }
  });

  it('默认助手媒体工具已改为分类按需激活，不常驻媒体指引', () => {
    const prompt = buildSystemPromptForBackend('a_default_assistant', 'guest');
    expect(prompt).not.toContain('【图片 / 视频 / 配音 · 内置媒体工具】');
    expect(prompt).toContain('## 可用工具分类');
  });

  it('未挂媒体工具的智能体不注入媒体指引，也不注入权限档位说明', () => {
    const prompt = buildSystemPromptForBackend('a_builtin_kb_auditor_agent', 'guest');
    expect(prompt).not.toContain('【图片 / 视频 / 配音 · 内置媒体工具】');
    expect(prompt).not.toContain('当前会话为只读权限');
    expect(prompt).not.toContain('权限策略：沙箱=');
  });
});
