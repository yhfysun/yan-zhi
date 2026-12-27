<template>
  <div class="cs-root">
    <!-- 相机实时扫码 -->
    <div v-if="mode === 'camera'" class="cs-cam">
      <video ref="videoRef" class="cs-video" playsinline muted @click="focusAt($event)"></video>
      <div class="cs-frame"><span class="cs-corner c1"></span><span class="cs-corner c2"></span><span class="cs-corner c3"></span><span class="cs-corner c4"></span></div>
      <div class="cs-tip">{{ scanTip }}</div>
      <button v-if="hasTorch" class="cs-torch" @click="toggleTorch">{{ torchOn ? '关灯' : '手电' }}</button>
    </div>

    <!-- 选图（相册 / 拍照） -->
    <div v-else-if="mode === 'file'" class="cs-file">
      <p class="cs-desc">从相册选一张二维码 / 名片照片。二维码直接解析；名片照片走本地文字识别。</p>
      <label class="cs-pick">
        <input ref="fileRef" type="file" accept="image/*" capture="environment" @change="onFile" />
        <el-icon :size="40"><PictureFilled /></el-icon>
        <span>选择图片 / 拍照</span>
      </label>
    </div>

    <!-- 顶部切换 + 状态 -->
    <div class="cs-bar">
      <button :class="['cs-seg', mode === 'camera' && 'on']" @click="switchMode('camera')">相机扫码</button>
      <button :class="['cs-seg', mode === 'file' && 'on']" @click="switchMode('file')">选图识别</button>
      <span class="cs-status">{{ status }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onBeforeUnmount } from 'vue';
import { ElMessage } from 'element-plus';
import { PictureFilled } from '@element-plus/icons-vue';
import jsQR from 'jsqr';
import { api } from '../../api/client';
import { extractContactVision } from '../../utils/contact-vision';
import { enableContinuousFocus, rearCameraConstraints, tapPointInVideo, triggerSingleFocus } from '../../utils/camera-focus';

const emit = defineEmits<{ (e: 'result', payload: { text?: string; fields?: any; source: string }): void }>();

const mode = ref<'camera' | 'file'>('camera');
const status = ref('把二维码对准取景框');
const scanTip = ref('');
const videoRef = ref<HTMLVideoElement>();
const fileRef = ref<HTMLInputElement>();
let stream: MediaStream | null = null;
let timer = 0;
const hasTorch = ref(false);
const torchOn = ref(false);
let busy = false;

function done(text: string, source: string) {
  stopCamera();
  busy = false;
  emit('result', { text, source });
}

async function switchMode(m: 'camera' | 'file') {
  if (mode.value === m) return;
  mode.value = m;
  if (m === 'camera') { await nextTick(); await startCamera(); }
  else stopCamera();
}

async function startCamera() {
  status.value = '正在开启相机…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: rearCameraConstraints(),
    });
  } catch (e: any) {
    status.value = '相机不可用';
    scanTip.value = '可用「选图识别」从相册导入';
    ElMessage.warning('无法访问相机，已切到选图模式；也可在系统相机扫码后再选图');
    mode.value = 'file';
    return;
  }
  await nextTick();
  const video = videoRef.value;
  if (!video) { stopCamera(); return; }
  video.srcObject = stream;
  try { await video.play(); } catch { /* 需手势时忽略 */ }
  void enableContinuousFocus(stream);
  const track = stream.getVideoTracks()[0];
  const caps: any = track?.getCapabilities?.() || {};
  hasTorch.value = !!caps.torch;
  status.value = '扫描中… 轻点画面可对焦';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let lastFocusAt = Date.now();
  timer = window.setInterval(() => {
    if (busy || mode.value !== 'camera' || !video || !video.videoWidth || !ctx) return;
    const w = 480; const h = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * w));
    canvas.width = w; canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const found = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    if (found?.data) { busy = true; done(found.data, 'qr'); return; }
    if (Date.now() - lastFocusAt > 1200) {
      lastFocusAt = Date.now();
      void triggerSingleFocus(stream);
    }
  }, 150);
}

/** 轻点取景画面：按点击位置触发一次对焦 */
function focusAt(ev: MouseEvent): void {
  void triggerSingleFocus(stream, tapPointInVideo(ev, videoRef.value));
}

function stopCamera() {
  if (timer) { clearInterval(timer); timer = 0; }
  if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
}

async function toggleTorch() {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  torchOn.value = !torchOn.value;
  try { await track.applyConstraints({ advanced: [{ torch: torchOn.value } as any] }); } catch { torchOn.value = false; }
}

// 选图：先 jsQR 解码二维码；没有则交给后端本地 OCR（名片照片）
async function onFile(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (fileRef.value) fileRef.value.value = '';
  if (!file) return;
  busy = true;
  status.value = '解析中…';
  const dataUrl = await readAsDataUrl(file);
  const qrText = await decodeQr(dataUrl);
  if (qrText) { done(qrText, 'qr'); return; }
  const b64 = String(dataUrl).split(',')[1] || '';
  const mime = (String(dataUrl).match(/^data:([^;]+)/) || [])[1] || 'image/png';
  // 大模型优先：有 vision 模型就直接抽结构化字段
  status.value = 'AI 识别中…';
  const vf = await extractContactVision(b64, mime);
  if (vf && (vf.name || (vf.phones && vf.phones.length) || (vf.emails && vf.emails.length) || vf.wechat || vf.qq)) {
    stopCamera(); busy = false;
    emit('result', { fields: vf, source: 'vision' });
    return;
  }
  // 代码兜底：后端本地 OCR（RapidOCR）
  try {
    const r: any = await api.post('/contacts/scan', { image: b64 });
    if (r && r.ok && r.text && r.text.trim()) { done(r.text, r.usedQr ? 'qr' : 'ocr'); return; }
    ElMessage.warning('没识别到二维码或文字');
    status.value = '未识别，换张清晰的图试试';
  } catch (e: any) {
    ElMessage.error('识别失败：' + (rMsg(e)));
    status.value = '识别失败';
  } finally { busy = false; }
}

function rMsg(e: any): string { return (e && e.error) || String(e?.message || e || ''); }

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(file); });
}
async function decodeQr(dataUrl: string): Promise<string | null> {
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = dataUrl; });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width; canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const code = jsQR(d.data, d.width, d.height);
  return code ? code.data : null;
}

onBeforeUnmount(stopCamera);
defineExpose({ startCamera });
</script>

<style scoped>
.cs-root { display: flex; flex-direction: column; gap: 12px; }
.cs-cam { position: relative; width: 100%; aspect-ratio: 3 / 4; max-height: 60vh; background: #000; border-radius: 14px; overflow: hidden; }
.cs-video { width: 100%; height: 100%; object-fit: cover; }
.cs-frame { position: absolute; inset: 18%; border-radius: 12px; box-shadow: 0 0 0 9999px rgba(0, 0, 0, .45); }
.cs-corner { position: absolute; width: 26px; height: 26px; border: 3px solid var(--el-color-primary); }
.cs-corner.c1 { top: -2px; left: -2px; border-right: 0; border-bottom: 0; border-radius: 8px 0 0 0; }
.cs-corner.c2 { top: -2px; right: -2px; border-left: 0; border-bottom: 0; border-radius: 0 8px 0 0; }
.cs-corner.c3 { bottom: -2px; left: -2px; border-right: 0; border-top: 0; border-radius: 0 0 0 8px; }
.cs-corner.c4 { bottom: -2px; right: -2px; border-left: 0; border-top: 0; border-radius: 0 0 8px 0; }
.cs-tip { position: absolute; left: 0; right: 0; bottom: 14px; text-align: center; color: #fff; font-size: 13px; }
.cs-torch { position: absolute; top: 12px; right: 12px; background: rgba(0, 0, 0, .5); color: #fff; border: 0; border-radius: 20px; padding: 6px 14px; font-size: 13px; }
.cs-file { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 24px 0; }
.cs-desc { color: var(--el-text-color-secondary); font-size: 13px; text-align: center; margin: 0; }
.cs-pick { display: flex; flex-direction: column; align-items: center; gap: 10px; border: 1px dashed var(--el-border-color); border-radius: 14px; padding: 30px 44px; cursor: pointer; color: var(--el-text-color-regular); }
.cs-pick input { display: none; }
.cs-bar { display: flex; align-items: center; gap: 8px; }
.cs-seg { border: 1px solid var(--el-border-color); background: var(--el-fill-color-light); color: var(--el-text-color-primary); border-radius: 9px; padding: 8px 14px; font-size: 13px; cursor: pointer; min-height: 40px; }
.cs-seg.on { background: var(--el-color-primary); color: #fff; border-color: transparent; }
.cs-status { margin-left: auto; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
