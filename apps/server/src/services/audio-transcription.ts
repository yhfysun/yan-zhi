import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { resolveFfmpeg } from '../mcp/ffmpeg-runtime.js';
import {
  DEFAULT_WHISPER_MODEL,
  WHISPER_MODELS,
  ensureWav16k,
  resolveWhisper,
  runWhisperToSrt,
} from '../mcp/whisper-runtime.js';

export type AudioTranscriptionResult =
  | {
    ok: true;
    text: string;
    srt: string;
    segmentCount: number;
    model: string;
    language: string;
    modelFallback?: string;
  }
  | { ok: false; error: string };

export function srtToPlainText(srt: string): string {
  return String(srt || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block
      .split('\n')
      .filter((line) => line.trim() && !/^\d+$/.test(line.trim()) && !line.includes('-->'))
      .join(' ')
      .trim())
    .filter(Boolean)
    .join('\n');
}

export async function transcribeAudioFile(
  input: string,
  options: { model?: string; language?: string; maxSeconds?: number } = {},
): Promise<AudioTranscriptionResult> {
  const model = String(options.model || DEFAULT_WHISPER_MODEL);
  if (!WHISPER_MODELS[model]) {
    return { ok: false, error: `未知转写模型：${model}` };
  }
  if (!existsSync(input)) return { ok: false, error: '录音文件不存在' };
  const language = String(options.language || 'zh');
  const whisper = await resolveWhisper(model);
  if (!whisper.ok) return { ok: false, error: whisper.error || '本机未安装 Whisper' };
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg.ok) return { ok: false, error: ffmpeg.error || '本机未安装 ffmpeg' };

  const wav = await ensureWav16k(input, ffmpeg.ffmpeg);
  if (!wav.ok) return { ok: false, error: `音频准备失败：${wav.error || '未知错误'}` };
  try {
    const result = await runWhisperToSrt({
      bin: whisper.bin,
      model: whisper.model,
      wav: wav.wav,
      outPrefix: path.join(path.dirname(wav.wav), 'meeting'),
      language,
      maxSeconds: options.maxSeconds,
      timeoutMs: 4 * 60 * 60 * 1000,
    });
    if (!result.ok) return { ok: false, error: result.error || 'Whisper 转写失败' };
    const srt = await readFile(result.srt, 'utf8');
    const text = srtToPlainText(srt);
    if (!text) return { ok: false, error: '没有识别到语音内容，请检查录音音量或语言设置' };
    return {
      ok: true,
      text,
      srt,
      segmentCount: srt.split(/\n{2,}/).filter((block) => /\d{2}:\d{2}:\d{2}/.test(block)).length,
      model: whisper.modelName || model,
      language,
      ...(whisper.modelName && whisper.modelName !== model
        ? { modelFallback: `请求 ${model}，本机自动使用 ${whisper.modelName}` }
        : {}),
    };
  } finally {
    try { await rm(path.dirname(wav.wav), { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
