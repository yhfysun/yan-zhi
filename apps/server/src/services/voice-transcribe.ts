import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { transcribeClipAudio } from './clip-asr.js';

export interface VoiceTranscribeInput {
  audioBase64?: string;
  mime?: string;
  language?: string;
  duration?: number;
  maxBytes?: number;
  tmpPrefix?: string;
}

export interface VoiceTranscribeResult {
  ok: boolean;
  status?: number;
  text?: string;
  model?: string;
  error?: string;
  extra?: Record<string, unknown>;
}

function audioExtension(mime: string): string {
  if (mime.includes('wav')) return '.wav';
  if (mime.includes('mp4')) return '.m4a';
  if (mime.includes('ogg')) return '.ogg';
  return '.webm';
}

/**
 * Shared local-only transcription pipeline. HTTP routes own auth/profile gates;
 * this service owns temporary-file lifecycle and the single whisper call.
 */
export async function transcribeVoiceAudio(input: VoiceTranscribeInput): Promise<VoiceTranscribeResult> {
  const b64 = String(input.audioBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) return { ok: false, status: 400, error: 'audioBase64 必填' };

  let buf: Buffer;
  try {
    buf = Buffer.from(b64, 'base64');
  } catch {
    return { ok: false, status: 400, error: 'audioBase64 不是合法 Base64' };
  }
  if (!buf.length) return { ok: false, status: 400, error: '录音内容为空' };

  const maxBytes = Math.max(1, Number(input.maxBytes) || 15 * 1024 * 1024);
  if (buf.length > maxBytes) {
    return {
      ok: false,
      status: 400,
      error: `录音太大（>${Math.round(maxBytes / 1024 / 1024)}MB）`,
    };
  }

  const mime = String(input.mime || 'audio/webm');
  const prefix = String(input.tmpPrefix || 'voice').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'voice';
  const tmpFile = path.join(
    os.tmpdir(),
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${audioExtension(mime)}`,
  );
  const duration = Math.min(120, Math.max(1, Number(input.duration) || 60));

  try {
    await fsp.writeFile(tmpFile, buf);
    const result = await transcribeClipAudio({
      input: tmpFile,
      language: String(input.language || '').trim() || 'auto',
      duration,
    });
    if (!result.ok || !result.cues?.length) {
      return {
        ok: false,
        status: result.status || 400,
        error: result.error || '识别失败',
        extra: result.extra,
      };
    }
    return {
      ok: true,
      text: result.cues.map((cue) => cue.text).join(' ').trim(),
      model: result.model,
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Temporary file cleanup is best effort and never masks the transcription result.
    }
  }
}
