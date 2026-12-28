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
  stop(args?: { cancel?: boolean }): Promise<{ ok: boolean }>;
  status(): Promise<{
    available: boolean;
    services?: string[];
    selected?: string;
    activityFallback?: boolean;
    permission?: string;
  }>;
}

const YzAsr = registerPlugin<YzAsrBridge>('YzAsr');

export function isNativeAsrPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/** 原生插件是否真的打进当前安装包（旧包/手工编译漏跑 apply-native-asr 时会为 false）。 */
export function isNativeAsrPluginAvailable(): boolean {
  try {
    return isNativeAsrPlatform() && Capacitor.isPluginAvailable('YzAsr');
  } catch {
    return false;
  }
}

export async function nativeTranscribeSpeech(
  lang = 'zh-CN',
): Promise<{ ok: boolean; text?: string; reason?: string }> {
  if (!isNativeAsrPlatform()) return { ok: false, reason: 'NOT_NATIVE' };
  if (!isNativeAsrPluginAvailable()) {
    console.warn('[nativeAsr] 当前安装包缺少 YzAsr 原生插件（需要重新应用 apply-native-asr 并打包）');
    return { ok: false, reason: 'PLUGIN_MISSING' };
  }
  try {
    return await YzAsr.transcribe({ lang });
  } catch (e) {
    console.warn('[nativeAsr] 原生识别失败:', String(e));
    return { ok: false, reason: 'PLUGIN_ERROR' };
  }
}

/** 松开/取消当前原生识别；cancel=true 直接丢弃，不等待结果。 */
export async function nativeStopSpeech(cancel = false): Promise<void> {
  if (!isNativeAsrPlatform()) return;
  try {
    await YzAsr.stop({ cancel: !!cancel });
  } catch {
    /* 插件未打包或识别器已结束时忽略 */
  }
}

/** 诊断：给语音入口展示真实的系统识别服务状态。 */
export async function nativeAsrStatus(): Promise<{
  available: boolean;
  services?: string[];
  selected?: string;
  activityFallback?: boolean;
  permission?: string;
}> {
  if (!isNativeAsrPlatform()) return { available: false };
  if (!isNativeAsrPluginAvailable()) return { available: false };
  try {
    return await YzAsr.status();
  } catch {
    return { available: false };
  }
}
