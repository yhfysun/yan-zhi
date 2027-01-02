import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ui = resolve(__dirname, '../..');
const assistant = readFileSync(resolve(ui, 'components/cnc-studio/CncAssistant.vue'), 'utf8');
const workbench = readFileSync(resolve(ui, 'views/CncStudioWorkbench.vue'), 'utf8');

describe('数控工作室 AI 打印工程师 · 窄栏布局', () => {
  it('上下文条在 compact 下压成一行而非整条隐藏', () => {
    expect(assistant).toContain('.cnc-assistant.is-compact .cnc-assistant__context {');
    expect(assistant).toContain('display: flex;');
    expect(assistant).toContain('data-context="contextLine"');
  });

  it('4 个建议卡在 compact 下 2×2 全可见，不再横向裁掉后两项', () => {
    expect(assistant).toContain('.cnc-assistant.is-compact .cnc-assistant__suggestions {');
    expect(assistant).toContain('grid-template-columns: 1fr 1fr;');
    expect(assistant).toContain('.cnc-assistant.is-compact .cnc-assistant__suggestions small {');
  });

  it('欢迎语压成单行，嵌入助手预留足够高度避免聊天区被裁', () => {
    expect(assistant).toContain('.cnc-assistant.is-compact .cnc-assistant__welcome {');
    expect(workbench).toMatch(/\.cnc-assistant-embedded\s*\{[^}]*flex:\s*1 1 390px;/);
  });
});
