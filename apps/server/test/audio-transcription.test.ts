import { describe, expect, it } from 'vitest';
import { srtToPlainText } from '../src/services/audio-transcription';

describe('audio transcription', () => {
  it('turns Whisper SRT cues into a readable meeting transcript', () => {
    const srt = [
      '1',
      '00:00:00,000 --> 00:00:02,500',
      '大家好，现在开始。',
      '',
      '2',
      '00:00:02,500 --> 00:00:05,000',
      '先确认一下本周进度。',
      '',
    ].join('\n');

    expect(srtToPlainText(srt)).toBe('大家好，现在开始。\n先确认一下本周进度。');
  });
});
