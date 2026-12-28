// 语音识别引擎按需就绪（唯一实现）—— 双端分叉：
//
//   · Android 原生壳：走注入的 nativeAsr（系统 SpeechRecognizer，零下载）；
//   · 桌面 / Web：走 /notes/transcribe/setup 自动探测并下载 ffmpeg + whisper-cli + 模型，
//     装好后直接复用，不重复下载。
//
// ★ 为什么收口：任务语音按钮、聊天语音输入都依赖语音识别；若每个入口各自判端、
//   各自提示，移动端首次使用必然静默失败（用户视角："说话根本没反应"）。
import { getPlatformAdapter } from '@yan-zhi/core/platform/types';
import { apiFetch } from '../api/client';

export interface NativeAsrAdapter {
  isSupported(): boolean;
  transcribe(lang?: string): Promise<{ ok: boolean; text?: string; reason?: string }>;
}

/** 当前平台是否注入了原生语音识别（仅 Android 原生壳） */
export function getNativeAsr(): NativeAsrAdapter | null {
  try {
    const asr = getPlatformAdapter().nativeAsr;
    return asr && asr.isSupported() ? asr : null;
  } catch {
    return null;
  }
}

/** 原生识别失败原因 → 可读提示；成功或不支持时返回 null */
export function nativeAsrReasonMessage(reason?: string): string {
  switch (reason) {
    case 'NOT_AVAILABLE': return '当前设备没有可用的系统语音识别服务';
    case 'PERMISSION_DENIED': return '麦克风权限被拒绝，请在系统设置中允许录音';
    case 'NO_MATCH': return '没识别到语音内容，请再说一次';
    case 'NO_SPEECH': return '没听到说话，请靠近麦克风重试';
    case 'NETWORK_ERROR': return '语音识别网络异常，请检查网络后重试';
    case 'TIMEOUT': return '语音识别超时，请重试';
    case 'BUSY': return '正在识别中，请稍候';
    case 'AUDIO_ERROR': return '录音采集失败，请检查系统输入设备';
    default: return reason ? `语音识别失败（${reason}）` : '语音识别失败';
  }
}

/** 原生识别：不支持时返回 null，由调用方回落桌面录音转写链路 */
export async function nativeVoiceTranscribe(
  lang = 'zh-CN',
): Promise<{ ok: boolean; text?: string; reason?: string } | null> {
  const asr = getNativeAsr();
  if (!asr) return null;
  try {
    return await asr.transcribe(lang);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

let engineReady = false;
let setupPromise: Promise<{ ok: boolean; error?: string }> | null = null;

/** 仅测试使用：清空就绪缓存与在途请求。 */
export function resetTranscribeEngineCache(): void {
  engineReady = false;
  setupPromise = null;
}

export function ensureTranscribeEngine(): Promise<{ ok: boolean; error?: string }> {
  if (engineReady) return Promise.resolve({ ok: true });
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    try {
      const r = await apiFetch<{ ready?: boolean }>('/notes/transcribe/setup', {
        method: 'POST',
        body: JSON.stringify({ model: 'small' }),
      });
      if ('error' in r) return { ok: false, error: String(r.error || '语音转写引擎准备失败') };
      engineReady = true;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      setupPromise = null;
    }
  })();
  return setupPromise;
}
