<!-- 语音输入按钮：录音 → 自动准备转写引擎 → 上传 /notes/media/audio → /notes/transcribe(zh) → emit('text')。
     复用笔记的转写链路；自包含，可挂到任意输入框旁（任务/随手记/…）。 -->
<template>
  <button
    type="button"
    class="voice-btn"
    :class="{ rec: recording, busy }"
    :disabled="busy"
    :title="tip"
    @click="toggle"
  >
    <el-icon :size="15"><Microphone /></el-icon>
    <span>{{ label }}</span>
  </button>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { Microphone } from '@element-plus/icons-vue';
import { apiFetch } from '../../api/client';
import {
  ensureTranscribeEngine, getNativeAsr, nativeAsrReasonMessage, nativeVoiceTranscribe,
  nativeVoiceStop, getVoiceLanguage, nativeVoiceLanguage, whisperVoiceLanguage,
} from '../../utils/voice-engine';

const props = defineProps<{ holdKey?: string }>();
const emit = defineEmits<{ (e: 'text', t: string): void }>();

const recording = ref(false);
const busy = ref(false);
const preparing = ref(false);
let stream: MediaStream | null = null;
let rec: MediaRecorder | null = null;
let chunks: BlobPart[] = [];
let keyPressed = false;
let nativeListening = false;

const label = computed(() => (preparing.value ? '准备引擎' : busy.value ? '识别中' : recording.value ? '停止' : '语音'));
const tip = computed(() => (preparing.value ? '正在自动准备语音转写引擎…' : busy.value ? '转写中…' : recording.value ? '点击停止并转写' : '语音输入（说完自动填入）'));

const pickMime = (is: (c: string) => boolean) =>
  ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(is) || '';

function releaseStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

/** Android 原生壳：系统 SpeechRecognizer 自行录音并识别，不进 MediaRecorder/whisper 链路。 */
async function runNativeAsr() {
  nativeListening = true;
  recording.value = true;
  busy.value = false;
  try {
    const r = await nativeVoiceTranscribe(nativeVoiceLanguage(getVoiceLanguage()));
    if (!r) return;
    if (!r.ok) {
      if (r.reason === 'CANCELLED') return;
      ElMessage.error(nativeAsrReasonMessage(r.reason));
      return;
    }
    const text = String(r.text || '').trim();
    if (!text) ElMessage.warning('没识别到语音内容');
    else emit('text', text);
  } finally {
    nativeListening = false;
    recording.value = false;
    busy.value = false;
  }
}

async function start(hold = false) {
  if (busy.value || recording.value || preparing.value) return;
  if (getNativeAsr()) { void runNativeAsr(); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    ElMessage.error('无法访问麦克风：' + (e instanceof Error ? e.message : String(e)));
    return;
  }
  if (hold && !keyPressed) {
    releaseStream();
    return;
  }
  try {
    chunks = [];
    const mime = pickMime((c) => MediaRecorder.isTypeSupported(c));
    rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    rec.onerror = () => {
      recording.value = false;
      releaseStream();
      ElMessage.error('麦克风录音失败，请检查系统输入设备');
    };
    rec.onstop = onStopped;
    // ★ 定时吐数据：不传 timeslice 时部分 WebView 在 stop() 不 flush 缓冲，
    //   录了半天却得到空 blob（提示"录音太短"→ 用户以为没反应）。
    rec.start(250);
    recording.value = true;
  } catch (e) {
    recording.value = false;
    releaseStream();
    ElMessage.error('启动录音失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function stop() {
  if (nativeListening) {
    recording.value = false;
    busy.value = true;
    void nativeVoiceStop(false);
    return;
  }
  try { rec?.stop(); } catch { /* noop */ }
}

async function onStopped() {
  recording.value = false;
  releaseStream();
  const blob = new Blob(chunks, { type: rec?.mimeType || 'audio/webm' });
  if (blob.size < 2000) { ElMessage.warning('没录到声音，请检查麦克风后重试'); return; }
  busy.value = true;
  try {
    // 首次使用自动探测/下载转写引擎（ffmpeg + whisper-cli + 模型），装好即缓存；
    // 不再要求用户先去笔记页手动点「准备转写引擎」。
    preparing.value = true;
    const engine = await ensureTranscribeEngine();
    if (!engine.ok) throw new Error(engine.error || '语音转写引擎准备失败');
    preparing.value = false;
    const up = await apiFetch<any>('/notes/media/audio', {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'audio/webm', 'X-Note-Filename': encodeURIComponent(`task-voice-${Date.now()}.webm`) },
      body: blob,
    });
    if ('error' in up) throw new Error(up.error);
    const url = (up as any)?.url || up?.data?.url;
    if (!url) throw new Error('录音上传失败');
    const tr = await apiFetch<any>('/notes/transcribe', {
      method: 'POST',
      body: JSON.stringify({ url, language: whisperVoiceLanguage(getVoiceLanguage()), deleteAfter: true }),
    });
    if ('error' in tr) throw new Error(tr.error);
    const text = String((tr as any)?.text || tr?.data?.text || '').trim();
    if (!text) ElMessage.warning('没识别到语音内容');
    else emit('text', text);
  } catch (e) {
    ElMessage.error('语音识别失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
    preparing.value = false;
    busy.value = false;
  }
}

function toggle() { if (busy.value) return; recording.value ? stop() : void start(false); }

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

function onKeyDown(event: KeyboardEvent): void {
  if (!props.holdKey || event.code !== props.holdKey || event.repeat) return;
  if (isEditableTarget(event.target) || busy.value || recording.value) return;
  event.preventDefault();
  keyPressed = true;
  void start(true);
}

function onKeyUp(event: KeyboardEvent): void {
  if (!props.holdKey || event.code !== props.holdKey || !keyPressed) return;
  event.preventDefault();
  keyPressed = false;
  if (recording.value) stop();
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
});

onBeforeUnmount(() => {
  keyPressed = false;
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  try { if (rec?.state === 'recording') rec.stop(); } catch { /* noop */ }
  if (nativeListening) void nativeVoiceStop(true);
  releaseStream();
});
</script>

<style scoped>
.voice-btn {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--el-border-color, rgba(255,255,255,.18)); background: rgba(255,255,255,.06);
  color: var(--color-text, #cfd8e8); border-radius: 8px; padding: 5px 10px;
  font: inherit; font-size: 12.5px; cursor: pointer; transition: background .15s, color .15s, border-color .15s;
}
.voice-btn:hover { color: var(--color-text, #e6ecf8); background: rgba(128,128,128,.16); }
.voice-btn.rec { color: #fff; background: #ef4444; border-color: #ef4444; animation: vpulse 1.1s infinite; }
.voice-btn.busy { opacity: .7; cursor: default; }
@keyframes vpulse { 0%,100% { box-shadow: 0 0 0 0 rgba(239,68,68,.4);} 50% { box-shadow: 0 0 0 5px rgba(239,68,68,0);} }
</style>
