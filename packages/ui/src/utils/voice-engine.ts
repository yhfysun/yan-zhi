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
  stop?(cancel?: boolean): Promise<void>;
  status?(): Promise<{
    available: boolean;
    services?: string[];
    selected?: string;
    activityFallback?: boolean;
    permission?: string;
  }>;
}

export type VoiceLanguageCode = 'auto' | 'zh-CN' | 'yue' | 'zh-TW' | 'en-US';

export interface VoiceLanguageOption {
  value: VoiceLanguageCode;
  label: string;
  /** 传给 Android SpeechRecognizer 的 BCP-47 标签；空串交给系统默认语言 */
  nativeTag: string;
  /** 传给后端 whisper 的 -l 语言码 */
  whisperCode: string;
}

export const VOICE_LANGUAGE_OPTIONS: readonly VoiceLanguageOption[] = [
  { value: 'zh-CN', label: '普通话', nativeTag: 'zh-CN', whisperCode: 'zh' },
  { value: 'yue', label: '粤语', nativeTag: 'zh-HK', whisperCode: 'yue' },
  { value: 'zh-TW', label: '国语（台湾）', nativeTag: 'zh-TW', whisperCode: 'zh' },
  { value: 'en-US', label: '英语', nativeTag: 'en-US', whisperCode: 'en' },
  { value: 'auto', label: '自动（含方言口音）', nativeTag: '', whisperCode: 'auto' },
] as const;

const VOICE_LANG_KEY = 'yz.voice.language.v1';

export function getVoiceLanguage(): VoiceLanguageCode {
  try {
    const raw = String(localStorage.getItem(VOICE_LANG_KEY) || '').trim();
    if (VOICE_LANGUAGE_OPTIONS.some((o) => o.value === raw)) return raw as VoiceLanguageCode;
  } catch { /* 隐私模式 */ }
  return 'zh-CN';
}

export function setVoiceLanguage(value: string): VoiceLanguageCode {
  const hit = VOICE_LANGUAGE_OPTIONS.find((o) => o.value === value)?.value || 'zh-CN';
  try { localStorage.setItem(VOICE_LANG_KEY, hit); } catch { /* ignore */ }
  return hit;
}

export function voiceLanguageOption(value?: string): VoiceLanguageOption {
  return VOICE_LANGUAGE_OPTIONS.find((o) => o.value === value) || VOICE_LANGUAGE_OPTIONS[0];
}

/** 方言由系统语音服务/后端模型能力决定；这里只负责传递正确的语言标签。 */
export function nativeVoiceLanguage(value?: string): string {
  return voiceLanguageOption(value).nativeTag;
}

export function whisperVoiceLanguage(value?: string): string {
  return voiceLanguageOption(value).whisperCode;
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
    case 'NOT_AVAILABLE': return '当前设备没有可用的系统语音识别服务，请安装/开启系统语音服务后重试';
    case 'PERMISSION_DENIED': return '麦克风权限被拒绝，请在系统设置中允许录音';
    case 'NO_MATCH': return '没识别到语音内容，请再说一次';
    case 'NO_SPEECH': return '没听到说话，请靠近麦克风重试';
    case 'NETWORK_ERROR': return '语音识别网络异常，请检查网络后重试';
    case 'TIMEOUT': return '语音识别超时，请重试';
    case 'BUSY': return '正在识别中，请稍候';
    case 'AUDIO_ERROR': return '录音采集失败，请检查系统输入设备';
    case 'CLIENT_ERROR': return '系统语音服务连接失败，请检查系统语音输入服务';
    case 'PLUGIN_ERROR': return '原生语音识别插件不可用，请重新安装最新版 App';
    case 'PLUGIN_MISSING': return '当前安装包缺少原生语音识别插件，请安装包含 AsrPlugin 的最新版 App';
    case 'CANCELLED': return '已取消';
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

/** 结束原生识别：cancel=true 用于上滑/取消，false 用于松手/点击停止。 */
export async function nativeVoiceStop(cancel = false): Promise<void> {
  const asr = getNativeAsr();
  if (!asr?.stop) return;
  try {
    await asr.stop(cancel);
  } catch { /* ignore */ }
}

export async function nativeAsrRuntimeStatus(): Promise<{
  available: boolean;
  services?: string[];
  selected?: string;
  activityFallback?: boolean;
  permission?: string;
} | null> {
  const asr = getNativeAsr();
  if (!asr?.status) return null;
  try {
    return await asr.status();
  } catch {
    return null;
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
