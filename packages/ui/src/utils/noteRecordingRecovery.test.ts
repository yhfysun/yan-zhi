import { describe, expect, it } from 'vitest';
import {
  parseNoteRecordingRecovery,
  withNoteRecordingRecovery,
  withoutNoteRecordingRecovery,
} from './noteRecordingRecovery';

describe('录音恢复标记', () => {
  it('写入并解析版本化标记，保留原有模板数据', () => {
    const data = withNoteRecordingRecovery({ category: '会议' }, {
      version: 1,
      startedAt: 100,
      updatedAt: 250,
      segments: 3,
    });
    expect(data.category).toBe('会议');
    expect(parseNoteRecordingRecovery(data)).toEqual({
      version: 1,
      startedAt: 100,
      updatedAt: 250,
      segments: 3,
    });
  });

  it('清除标记时只删恢复字段，不丢其他数据', () => {
    const data = { category: '会议', recordingRecoveryJson: '{"version":1,"startedAt":1}' };
    expect(withoutNoteRecordingRecovery(data)).toEqual({ category: '会议' });
    expect(parseNoteRecordingRecovery({ recordingRecoveryJson: '坏 JSON' })).toBeNull();
  });
});
