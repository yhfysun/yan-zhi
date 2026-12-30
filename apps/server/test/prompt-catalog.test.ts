import { describe, expect, it } from 'vitest';
import {
  applyPromptBudget,
  buildCompactSubAgentLines,
  buildCompactToolCatalog,
  compactDescription,
  SYSTEM_PROMPT_CHAR_BUDGET,
} from '../src/services/prompt-catalog.js';

describe('系统提示词薄目录 + 按需详情', () => {
  it('工具薄目录剥离 formatSchemaParams 全参数，只留工具名与一句话', () => {
    const full = [
      '- `tool_activate`: 激活命名空间。参数：{"type":"object","properties":{"namespace":{"type":"string"}}}',
      '- `computer_click_element`: 点击 UI 元素（ref）。参数：{"type":"object","properties":{"ref":{"type":"string"}}}',
      '### 分组头',
    ];
    const catalog = buildCompactToolCatalog(full);
    expect(catalog).toContain('tool_detail');
    expect(catalog).toContain('`tool_activate`: 激活命名空间');
    expect(catalog).toContain('`computer_click_element`');
    expect(catalog).not.toContain('properties');
    expect(catalog).not.toContain('参数：');
  });

  it('工具薄目录有字符上限，超限给出 tool_list 提示', () => {
    const lines = Array.from({ length: 120 }, (_, i) => `- \`tool_${i}\`: ${'说明'.repeat(30)}`);
    const catalog = buildCompactToolCatalog(lines, { maxChars: 600 });
    expect(catalog.length).toBeLessThan(900);
    expect(catalog).toContain('tool_list');
  });

  it('子智能体描述截断到一句话', () => {
    const lines = buildCompactSubAgentLines([
      { id: 'a_1', name: '代码助手', description: 'D'.repeat(300) },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('代码助手');
    expect(lines[0].length).toBeLessThan(160);
  });

  it('compactDescription 压空白并去 markdown 标记', () => {
    expect(compactDescription('**粗体**\n`code`   多空格')).toBe('粗体 code 多空格');
  });

  it('预算兜底按优先级保留高优先级段并标注省略段数', () => {
    const { text, dropped } = applyPromptBudget(['核心角色', '工具索引', 'X'.repeat(10000)], 200);
    expect(dropped).toBe(1);
    expect(text).toContain('核心角色');
    expect(text).not.toContain('XXXXXXXXXX');
    expect(text).toContain('省略 1 段');
  });

  it('默认预算不超过 16k 字符', () => {
    expect(SYSTEM_PROMPT_CHAR_BUDGET).toBeLessThanOrEqual(16000);
  });
});
