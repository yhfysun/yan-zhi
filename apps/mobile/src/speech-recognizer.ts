/**
 * Android 系统语音识别驱动桥（Capacitor 本地插件 YzAsr → 前端统一入口）。
 *
 * ★ 平台降级：仅 Android 原生壳注册可用；iOS/Web/桌面返回 false，调用方回落
 *   桌面 whisper 自动下载链路（见 packages/ui/src/utils/voice-engine.ts）。
 *
 * ★ 为什么走原生（2026-12-27 用户实报「任务语音说话没反应」）：移动端内嵌
 *   Node 上没有 whisper-cli/ffmpeg 的 Android 自动下载源，也不能执行 466MB
 *   whisper 模型；Android 自带 SpeechRecognizer 支持中文离线/在线，零下载。
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

interface YzAsrBridge {
  transcribe(args: { lang?: string }): Promise<{ ok: boolean; text?: string; reason?: string }>;
}

const YzAsr = registerPlugin<YzAsrBridge>('YzAsr');

export function isNativeAsrPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function nativeTranscribeSpeech(
  lang = 'zh-CN',
): Promise<{ ok: boolean; text?: string; reason?: string }> {
  if (!isNativeAsrPlatform()) return { ok: false, reason: 'NOT_NATIVE' };
  try {
    return await YzAsr.transcribe({ lang });
  } catch (e) {
    console.warn('[nativeAsr] 原生识别失败:', String(e));
    return { ok: false, reason: 'PLUGIN_ERROR' };
  }
}
