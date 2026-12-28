/**
 * 语音识别双端分叉 + 三处录音加固的回归测试（2026-12-27）。
 *
 * ★ 背景：任务语音按钮与聊天语音输入都走本机 whisper，之前既不自动准备引擎，
 *   MediaRecorder 又没传 timeslice、没 onerror —— 首次使用和部分 WebView 下
 *   表现为「说话根本没反应」。移动端 Android 则根本跑不了 whisper，需走原生
 *   SpeechRecognizer。这里真跑引擎就绪缓存与原生分叉，并钉住两个入口的接线。
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const hoisted = vi.hoisted(() => ({ apiFetch: vi.fn(), adapter: null as any }));
vi.mock('../api/client', () => ({ apiFetch: hoisted.apiFetch }));
vi.mock('@yan-zhi/core/platform/types', () => ({
  getPlatformAdapter: () => hoisted.adapter ?? { nativeAsr: undefined },
}));

import {
  ensureTranscribeEngine,
  getNativeAsr,
  nativeAsrReasonMessage,
  nativeVoiceTranscribe,
  nativeVoiceLanguage,
  nativeVoiceStop,
  resetTranscribeEngineCache,
  whisperVoiceLanguage,
} from './voice-engine';

const VOICE_BUTTON = readFileSync(resolve(__dirname, '../components/common/VoiceInputButton.vue'), 'utf8');
const CHAT_INPUT = readFileSync(resolve(__dirname, '../components/chat/ChatInputArea.vue'), 'utf8');

describe('语音转写引擎自动就绪', () => {
  beforeEach(() => {
    resetTranscribeEngineCache();
    hoisted.apiFetch.mockReset();
    hoisted.adapter = null;
  });

  it('首次调用自动请求 /notes/transcribe/setup 并携带默认模型', async () => {
    hoisted.apiFetch.mockResolvedValue({ data: { ready: true, whisper: 'small' } });
    const r = await ensureTranscribeEngine();
    expect(r).toEqual({ ok: true });
    expect(hoisted.apiFetch).toHaveBeenCalledTimes(1);
    expect(hoisted.apiFetch).toHaveBeenCalledWith('/notes/transcribe/setup', {
      method: 'POST',
      body: JSON.stringify({ model: 'small' }),
    });
  });

  it('就绪后复用缓存，不再重复下载；并发调用合并为一次请求', async () => {
    let resolveSetup!: (v: unknown) => void;
    hoisted.apiFetch.mockImplementation(() => new Promise((r) => { resolveSetup = r; }));
    const p1 = ensureTranscribeEngine();
    const p2 = ensureTranscribeEngine();
    expect(hoisted.apiFetch).toHaveBeenCalledTimes(1);
    resolveSetup({ data: { ready: true } });
    expect(await Promise.all([p1, p2])).toEqual([{ ok: true }, { ok: true }]);
    expect(await ensureTranscribeEngine()).toEqual({ ok: true });
    expect(hoisted.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('setup 失败原样透出错误，且不缓存为就绪（下次可重试）', async () => {
    hoisted.apiFetch.mockResolvedValueOnce({ error: '当前平台没有自动下载源' });
    expect(await ensureTranscribeEngine()).toEqual({ ok: false, error: '当前平台没有自动下载源' });
    hoisted.apiFetch.mockResolvedValueOnce({ data: { ready: true } });
    expect(await ensureTranscribeEngine()).toEqual({ ok: true });
    expect(hoisted.apiFetch).toHaveBeenCalledTimes(2);
  });
});

describe('Android 原生语音识别分叉', () => {
  beforeEach(() => {
    hoisted.adapter = null;
    hoisted.apiFetch.mockReset();
    resetTranscribeEngineCache();
  });

  it('未注入原生 ASR 时返回 null，调用方回落桌面 whisper 链路', async () => {
    expect(getNativeAsr()).toBeNull();
    expect(await nativeVoiceTranscribe('zh-CN')).toBeNull();
    expect(hoisted.apiFetch).not.toHaveBeenCalled();
  });

  it('注入原生 ASR 后直传语种与识别文本，不触发任何后端请求', async () => {
    const transcribe = vi.fn().mockResolvedValue({ ok: true, text: '明天下午三点开会' });
    hoisted.adapter = { nativeAsr: { isSupported: () => true, transcribe } };
    expect(getNativeAsr()).not.toBeNull();
    expect(await nativeVoiceTranscribe('zh-CN')).toEqual({ ok: true, text: '明天下午三点开会' });
    expect(transcribe).toHaveBeenCalledWith('zh-CN');
    expect(hoisted.apiFetch).not.toHaveBeenCalled();
  });

  it('原生拒绝/异常如实透出原因并映射可读提示', async () => {
    hoisted.adapter = {
      nativeAsr: { isSupported: () => true, transcribe: vi.fn().mockRejectedValue(new Error('bridge down')) },
    };
    expect(await nativeVoiceTranscribe()).toEqual({ ok: false, reason: 'bridge down' });
    expect(nativeAsrReasonMessage('PERMISSION_DENIED')).toContain('麦克风权限');
    expect(nativeAsrReasonMessage('NOT_AVAILABLE')).toContain('系统语音识别服务');
    expect(nativeAsrReasonMessage('NO_MATCH')).toContain('没识别到');
    expect(nativeAsrReasonMessage('PLUGIN_MISSING')).toContain('缺少原生语音识别插件');
  });

  it('语言/方言标签同时映射到原生与 whisper，粤语与自动可选', () => {
    expect(nativeVoiceLanguage('yue')).toBe('zh-HK');
    expect(whisperVoiceLanguage('yue')).toBe('yue');
    expect(nativeVoiceLanguage('auto')).toBe('');
    expect(whisperVoiceLanguage('auto')).toBe('auto');
    expect(nativeVoiceLanguage('en-US')).toBe('en-US');
    expect(whisperVoiceLanguage('en-US')).toBe('en');
  });

  it('松手/取消通过原生 stop 结束识别', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    hoisted.adapter = { nativeAsr: { isSupported: () => true, transcribe: vi.fn(), stop } };
    await nativeVoiceStop(true);
    expect(stop).toHaveBeenCalledWith(true);
    await nativeVoiceStop(false);
    expect(stop).toHaveBeenLastCalledWith(false);
  });
});

describe('语音入口三处加固与原生分叉', () => {
  it('任务语音按钮：原生分叉 + 定时吐数据 + onerror 复位 + 自动确保引擎', () => {
    expect(VOICE_BUTTON).toContain('if (getNativeAsr()) { void runNativeAsr(); return; }');
    expect(VOICE_BUTTON).toContain('await nativeVoiceTranscribe(nativeVoiceLanguage(getVoiceLanguage()))');
    expect(VOICE_BUTTON).toContain('void nativeVoiceStop(false)');
    expect(VOICE_BUTTON).toContain('rec.start(250);');
    expect(VOICE_BUTTON).toContain('rec.onerror = () => {');
    expect(VOICE_BUTTON).toContain('await ensureTranscribeEngine();');
    expect(VOICE_BUTTON).toContain("from '../../utils/voice-engine';");
  });

  it('聊天语音输入：原生分叉 + 定时吐数据 + onerror 复位 + 自动确保引擎（与任务入口共用实现）', () => {
    expect(CHAT_INPUT).toContain('if (!forceWeb && getNativeAsr()) {');
    expect(CHAT_INPUT).toContain("nativeVoiceTranscribe(lang)");
    expect(CHAT_INPUT).toContain('void nativeVoiceStop(discard)');
    expect(CHAT_INPUT).toContain('whisperVoiceLanguage(voiceLang.value)');
    expect(CHAT_INPUT).toContain('语音语言 / 方言');
    expect(CHAT_INPUT).toContain("'PLUGIN_MISSING'");
    expect(CHAT_INPUT).toContain('voiceRecorder.start(250);');
    expect(CHAT_INPUT).toContain('voiceRecorder.onerror = () => {');
    expect(CHAT_INPUT).toContain('const engine = await ensureTranscribeEngine();');
    expect(CHAT_INPUT).toContain("from '../../utils/voice-engine';");
  });
});
