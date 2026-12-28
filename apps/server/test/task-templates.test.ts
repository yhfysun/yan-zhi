import { describe, expect, it } from 'vitest';
import { listTaskTemplates, getTaskTemplate, renderTaskTemplatePrompt } from '../src/services/task-templates';

describe('任务托管模板（灵光 P0）', () => {
  it('内置模板目录包含只读/可逆/不可逆三类，且不可逆模板默认停用并要求审批', () => {
    const list = listTaskTemplates();
    expect(list.length).toBeGreaterThanOrEqual(6);
    expect(list.some((t) => t.risk === 'read' && t.defaultEnabled)).toBe(true);
    expect(list.some((t) => t.risk === 'reversible')).toBe(true);
    const outbound = getTaskTemplate('outbound-report');
    expect(outbound?.risk).toBe('irreversible');
    expect(outbound?.requiresApproval).toBe(true);
    expect(outbound?.defaultEnabled).toBe(false);
  });

  it('模板变量替换：提供变量替换，缺失变量保留占位符', () => {
    const t = getTaskTemplate('price-watch')!;
    const rendered = renderTaskTemplatePrompt({ ...t, prompt: '检查 {{target}}，预算 {{budget}}' }, { target: '机械键盘' });
    expect(rendered).toContain('机械键盘');
    expect(rendered).toContain('{{budget}}');
  });
});
