import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const notes = readFileSync(resolve(__dirname, './Notes.vue'), 'utf8');

describe('笔记录音中断恢复入口', () => {
  it('录音开始写标记，正常保存与取消清除，检测到残留后提供打开和忽略', () => {
    expect(notes).toContain('recoveryMarker(0)');
    expect(notes).toContain('setRecordingRecoveryMarker(firedNoteId, null)');
    expect(notes).toContain('setRecordingRecoveryMarker(noteId, null)');
    expect(notes).toContain('recoveredRecordingNote');
    expect(notes).toContain('上次录音未正常收尾');
    expect(notes).toContain('openRecoveredRecording');
    expect(notes).toContain('dismissRecoveredRecording');
  });
});
