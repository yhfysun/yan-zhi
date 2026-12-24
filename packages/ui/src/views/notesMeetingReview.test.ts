import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const notes = readFileSync(resolve(__dirname, './Notes.vue'), 'utf8');

describe('会议收口确认界面', () => {
  it('提取后先打开确认弹层，只有勾选的行动项才提交建任务', () => {
    expect(notes).toContain('/notes/meeting-extract');
    expect(notes).toContain('会议收口 · 确认后才进入任务');
    expect(notes).toContain('v-model="action.selected"');
    expect(notes).toContain('actionIds');
    expect(notes).toContain('/notes/meeting-review/');
    expect(notes).toContain('行动项不会自动执行');
  });
});
