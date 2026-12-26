<!-- 语音输入按钮：录音 → 上传 /notes/media/audio → /notes/transcribe(zh) → emit('text')。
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

const props = defineProps<{ holdKey?: string }>();
const emit = defineEmits<{ (e: 'text', t: string): void }>();

const recording = ref(false);
const busy = ref(false);
let stream: MediaStream | null = null;
let rec: MediaRecorder | null = null;
let chunks: BlobPart[] = [];
let keyPressed = false;

const label = computed(() => (busy.value ? '识别中' : recording.value ? '停止' : '语音'));
const tip = computed(() => (busy.value ? '转写中…' : recording.value ? '点击停止并转写' : '语音输入（说完自动填入）'));

const pickMime = (is: (c: string) => boolean) =>
  ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(is) || '';

async function start(hold = false) {
  if (busy.value || recording.value) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    ElMessage.error('无法访问麦克风：' + (e instanceof Error ? e.message : String(e)));
    return;
  }
  if (hold && !keyPressed) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
    return;
  }
  chunks = [];
  const mime = pickMime((c) => MediaRecorder.isTypeSupported(c));
  rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
  rec.onstop = onStopped;
  rec.start();
  recording.value = true;
}

function stop() { try { rec?.stop(); } catch { /* noop */ } }

async function onStopped() {
  recording.value = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  const blob = new Blob(chunks, { type: rec?.mimeType || 'audio/webm' });
  if (blob.size < 2000) { ElMessage.warning('录音太短，请再说一次'); return; }
  busy.value = true;
  try {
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
      body: JSON.stringify({ url, language: 'zh', deleteAfter: true }),
    });
    if ('error' in tr) throw new Error(tr.error);
    const text = String((tr as any)?.text || tr?.data?.text || '').trim();
    if (!text) ElMessage.warning('没识别到语音内容');
    else emit('text', text);
  } catch (e) {
    ElMessage.error('语音识别失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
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
  stream?.getTracks().forEach((t) => t.stop());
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
