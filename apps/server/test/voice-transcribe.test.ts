import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({ transcribeClipAudio: vi.fn() }));
vi.mock('../src/services/clip-asr.js', () => ({
  transcribeClipAudio: hoisted.transcribeClipAudio,
}));

import { transcribeVoiceAudio } from '../src/services/voice-transcribe.js';

describe('shared voice transcription service', () => {
  beforeEach(() => {
    hoisted.transcribeClipAudio.mockReset();
  });

  it('writes one temporary file, joins whisper cues, and removes the temp file', async () => {
    let tempPath = '';
    hoisted.transcribeClipAudio.mockImplementation(async (input: { input: string; language: string; duration: number }) => {
      tempPath = input.input;
      expect(input.language).toBe('auto');
      expect(input.duration).toBe(60);
      expect(fs.existsSync(tempPath)).toBe(true);
      return {
        ok: true,
        cues: [{ text: '停止', start: 0, end: 0.5 }, { text: '当前任务', start: 0.5, end: 1 }],
        model: 'base',
      };
    });

    const result = await transcribeVoiceAudio({
      audioBase64: Buffer.from('fake-webm').toString('base64'),
      mime: 'audio/webm',
      duration: 60,
      tmpPrefix: 'learning-voice',
    });
    expect(result).toEqual({ ok: true, text: '停止 当前任务', model: 'base' });
    expect(tempPath).toContain('learning-voice-');
    expect(fs.existsSync(tempPath)).toBe(false);
  });

  it('propagates actionable dependency errors without pretending transcription succeeded', async () => {
    hoisted.transcribeClipAudio.mockResolvedValue({
      ok: false,
      status: 503,
      error: 'whisper missing',
      extra: { need: 'whisper', installDir: 'C:/whisper' },
    });
    const result = await transcribeVoiceAudio({ audioBase64: 'AQID', duration: 120 });
    expect(result).toEqual({
      ok: false,
      status: 503,
      error: 'whisper missing',
      extra: { need: 'whisper', installDir: 'C:/whisper' },
    });
    expect(hoisted.transcribeClipAudio).toHaveBeenCalledWith(expect.objectContaining({ duration: 120, language: 'auto' }));
  });

  it('rejects oversized audio before creating a temp file or starting whisper', async () => {
    const result = await transcribeVoiceAudio({
      audioBase64: Buffer.alloc(32).toString('base64'),
      maxBytes: 16,
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(result.error).toContain('录音太大');
    expect(hoisted.transcribeClipAudio).not.toHaveBeenCalled();
  });
});
