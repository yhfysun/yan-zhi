<template>
  <el-dialog
    v-model="visible"
    class="ds-raster-dialog"
    title="图片转 2D 线稿"
    width="min(1080px, calc(100vw - 16px))"
    align-center
    append-to-body
    destroy-on-close
    :close-on-click-modal="!busy"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    @closed="resetAll"
  >
    <div class="raster-studio" aria-label="图片转 2D 线稿">
      <input
        ref="inputRef"
        data-testid="raster-lineart-input"
        class="raster-file-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        @change="onInputChange"
      />

      <section
        v-if="phase === 'idle' || phase === 'error'"
        class="raster-dropzone"
        :class="{ 'is-dragging': dragOver }"
        role="button"
        tabindex="0"
        aria-label="选择房屋平面图片"
        @click="chooseFile"
        @keydown.enter.prevent="chooseFile"
        @keydown.space.prevent="chooseFile"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDrop"
      >
        <span class="raster-drop-icon"><Upload :size="26" /></span>
        <strong>上传整栋房屋的平面图片</strong>
        <p>支持单层或多层户型图、扫描件、拍照与截图；生成后可预览、下载 SVG，再确认是否写入 2D 平面。</p>
        <div class="raster-drop-actions">
          <button type="button" class="raster-primary" @click.stop="chooseFile">
            <ImagePlus :size="15" />选择图片
          </button>
          <button
            v-if="phase === 'error' && sourceBase64"
            type="button"
            class="raster-secondary"
            @click.stop="analyze"
          >
            <RefreshCw :size="14" />重试识别
          </button>
          <span>也可拖入或 Ctrl+V 粘贴</span>
        </div>
        <small>PNG / JPEG / WebP · 最大 20MB · 自动压缩到适合识别的尺寸</small>
        <div v-if="phase === 'error'" class="raster-error" role="alert">
          <TriangleAlert :size="15" />
          <div>
            <strong>{{ errorMessage }}</strong>
            <span v-if="needsVisionHint">请先在“模型平台”启用支持图片输入的对话模型，再重新上传。</span>
          </div>
        </div>
      </section>

      <template v-else>
        <div class="raster-statusbar">
          <div class="raster-file-meta">
            <FileImage :size="15" />
            <strong :title="sourceName">{{ sourceName || '平面图片' }}</strong>
            <span>{{ sourceWidth }} × {{ sourceHeight }} px</span>
          </div>
          <button type="button" class="raster-secondary" :disabled="busy" @click="chooseFile">
            <RefreshCw :size="14" />更换图片
          </button>
        </div>

        <div v-if="phase === 'ready' || busy" class="raster-analyzing" role="status">
          <div class="raster-source-stage">
            <img :src="sourcePreview" alt="待识别平面图" />
            <span class="raster-scan-line" aria-hidden="true" />
          </div>
          <div class="raster-analyzing-copy">
            <Loader2 :size="22" class="spin" />
            <strong>正在识别房间与建筑轮廓</strong>
            <p>保持原图布局识别，不自动重新排版。通常需要 20–90 秒。</p>
          </div>
        </div>

        <template v-else-if="phase === 'done' && activePreview">
          <div class="raster-summary">
            <template v-if="engine === 'model'">
              <span><Layers3 :size="14" />{{ resultFloorCount }} 层 · {{ analyzedRooms.length }} 个空间</span>
              <span>{{ meters(resultWidthMm) }} × {{ meters(resultDepthMm) }} m</span>
              <span>门窗由系统按房间轮廓补全，应用后可继续拖动编辑</span>
            </template>
            <template v-else>
              <span><ScanLine :size="14" />本地描线 · 纯矢量 SVG</span>
              <span>{{ sourceWidth }} × {{ sourceHeight }} px</span>
              <span>不依赖远程模型，可直接设为 2D 描图底图</span>
            </template>
          </div>

          <div class="raster-compare">
            <section class="raster-panel">
              <header>
                <div><span>INPUT</span><strong>原始平面图</strong></div>
              </header>
              <div class="raster-image-stage">
                <img :src="sourcePreview" alt="上传的平面图原图" />
              </div>
            </section>

            <section class="raster-panel">
              <header>
                <div><span>OUTPUT</span><strong>2D 线稿预览</strong></div>
                <div v-if="engine === 'model' && previewFloors.length > 1" class="raster-floor-switch" role="tablist" aria-label="预览楼层">
                  <button
                    v-for="floor in previewFloors"
                    :key="floor.floor"
                    type="button"
                    role="tab"
                    :aria-selected="activePreviewFloor === floor.floor"
                    :class="{ active: activePreviewFloor === floor.floor }"
                    @click="activePreviewFloor = floor.floor"
                  >
                    {{ floor.label }}
                  </button>
                </div>
              </header>
              <div class="raster-svg-stage" v-html="activePreview.svg" />
            </section>
          </div>

          <div v-if="localNote || feedbackNotes.length" class="raster-notes">
            <TriangleAlert :size="14" />
            <span>{{ localNote || feedbackNotes.join('；') }}</span>
          </div>
        </template>

        <footer v-if="phase === 'done' && activePreview" class="raster-footer">
          <button type="button" class="raster-secondary" @click="chooseFile">
            <RefreshCw :size="14" />换一张
          </button>
          <div>
            <button type="button" class="raster-secondary" @click="downloadSvg">
              <Download :size="14" />下载 SVG
            </button>
            <button v-if="engine === 'model'" type="button" class="raster-primary" @click="applyToPlan">
              <Check :size="15" />应用到 2D 平面
            </button>
            <button v-else type="button" class="raster-primary" @click="applyAsUnderlay">
              <ScanLine :size="15" />设为 2D 描图底图
            </button>
          </div>
        </footer>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Check,
  Download,
  FileImage,
  ImagePlus,
  Layers3,
  Loader2,
  RefreshCw,
  ScanLine,
  TriangleAlert,
  Upload,
} from 'lucide-vue-next';
import type { DesignSolvedRoom } from '@yan-zhi/shared';
import { vectorizeRasterFloorplan } from './designStudioFloorplanApi';
import { createLocalFloorplanLineArt } from './designStudioRasterLocalLineArt';
import {
  buildRasterLineArtFloors,
  rasterRectsToSolvedRooms,
  type RasterLineArtApplyPayload,
  type RasterLineArtFloor,
  type RasterLineArtUnderlayPayload,
} from './designStudioRasterLineArt';

const props = withDefaults(defineProps<{
  modelValue: boolean;
}>(), {
  modelValue: false,
});

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'apply', payload: RasterLineArtApplyPayload): void;
  (event: 'apply-underlay', payload: RasterLineArtUnderlayPayload): void;
  (event: 'notice', message: string): void;
}>();

type Phase = 'idle' | 'ready' | 'done' | 'error';
type LineArtEngine = 'model' | 'local';

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});
const inputRef = ref<HTMLInputElement | null>(null);
const phase = ref<Phase>('idle');
const busy = ref(false);
const dragOver = ref(false);
const errorMessage = ref('');
const sourceName = ref('');
const sourcePreview = ref('');
const sourceBase64 = ref('');
const sourceMime = ref('');
const sourceWidth = ref(0);
const sourceHeight = ref(0);
const analyzedRooms = ref<DesignSolvedRoom[]>([]);
const previewFloors = ref<RasterLineArtFloor[]>([]);
const activePreviewFloor = ref(1);
const resultWidthMm = ref(0);
const resultDepthMm = ref(0);
const resultFloorCount = ref(0);
const warnings = ref<string[]>([]);
const issues = ref<string[]>([]);
const engine = ref<LineArtEngine>('model');
const localNote = ref('');

const activePreview = computed(() => (
  previewFloors.value.find((item) => item.floor === activePreviewFloor.value)
  || previewFloors.value[0]
  || null
));
const needsVisionHint = computed(() => /视觉模型|图片输入|多模态/.test(errorMessage.value));
const feedbackNotes = computed(() => [...new Set([...warnings.value, ...issues.value])].filter(Boolean).slice(0, 6));

function resetAll(): void {
  phase.value = 'idle';
  busy.value = false;
  dragOver.value = false;
  errorMessage.value = '';
  sourceName.value = '';
  sourcePreview.value = '';
  sourceBase64.value = '';
  sourceMime.value = '';
  sourceWidth.value = 0;
  sourceHeight.value = 0;
  analyzedRooms.value = [];
  previewFloors.value = [];
  activePreviewFloor.value = 1;
  resultWidthMm.value = 0;
  resultDepthMm.value = 0;
  resultFloorCount.value = 0;
  warnings.value = [];
  issues.value = [];
  engine.value = 'model';
  localNote.value = '';
  if (inputRef.value) inputRef.value.value = '';
}

function chooseFile(): void {
  if (busy.value) return;
  inputRef.value?.click();
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('无法读取这张图片，请换成 JPG、PNG 或 WebP'));
    image.src = url;
  });
}

async function normalizeImage(file: File): Promise<{
  dataUrl: string;
  base64: string;
  mime: string;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadHtmlImage(objectUrl);
    const rawWidth = image.naturalWidth || image.width;
    const rawHeight = image.naturalHeight || image.height;
    if (!rawWidth || !rawHeight) throw new Error('图片尺寸无效');
    const maxSide = 1800;
    const ratio = Math.min(1, maxSide / Math.max(rawWidth, rawHeight));
    const width = Math.max(1, Math.round(rawWidth * ratio));
    const height = Math.max(1, Math.round(rawHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法创建图片画布');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    let dataUrl = canvas.toDataURL('image/png');
    let mime = 'image/png';
    if (dataUrl.length > 9_000_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      mime = 'image/jpeg';
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return { dataUrl, base64, mime, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function analyze(): Promise<void> {
  if (!sourceBase64.value || busy.value) return;
  busy.value = true;
  phase.value = 'ready';
  errorMessage.value = '';
  localNote.value = '';
  engine.value = 'model';
  analyzedRooms.value = [];
  previewFloors.value = [];
  warnings.value = [];
  issues.value = [];
  try {
    const result = await vectorizeRasterFloorplan({
      imageBase64: sourceBase64.value,
      imageMime: sourceMime.value,
      scaleMmPerUnit: 1,
    });
    if (!result.ok) {
      await runLocalFallback(result.message);
      return;
    }
    const rooms = rasterRectsToSolvedRooms(result.data.rooms, result.data.scaleMmPerUnit || 1);
    const floors = buildRasterLineArtFloors(rooms);
    if (!rooms.length || !floors.length) {
      await runLocalFallback('模型没有识别出房间轮廓');
      return;
    }
    analyzedRooms.value = rooms;
    previewFloors.value = floors;
    activePreviewFloor.value = floors[0].floor;
    resultWidthMm.value = result.data.widthMm;
    resultDepthMm.value = result.data.depthMm;
    resultFloorCount.value = result.data.floors;
    warnings.value = result.data.warnings;
    issues.value = result.data.issues;
    phase.value = 'done';
    emit('notice', `2D 线稿已生成：${rooms.length} 个空间、${result.data.floors} 层`);
  } catch (error) {
    const message = error instanceof Error ? error.message : '图片转 2D 线稿失败';
    await runLocalFallback(message);
  } finally {
    busy.value = false;
  }
}

async function runLocalFallback(modelReason: string): Promise<void> {
  try {
    const image = await loadHtmlImage(sourcePreview.value);
    const maxSide = 1400;
    const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
    const width = Math.max(1, Math.round((image.naturalWidth || image.width) * ratio));
    const height = Math.max(1, Math.round((image.naturalHeight || image.height) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('浏览器无法创建描线画布');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const local = createLocalFloorplanLineArt(context.getImageData(0, 0, width, height));
    if (!local) throw new Error('没有从图片中提取到可用线条');
    engine.value = 'local';
    localNote.value = modelReason
      ? '视觉模型未完成识图，已自动用本地描线生成纯矢量 2D 线稿；可下载 SVG，或设为 2D 平面描图底图。'
      : '已用本地描线生成纯矢量 2D 线稿；可下载 SVG，或设为 2D 平面描图底图。';
    analyzedRooms.value = [];
    warnings.value = [];
    issues.value = [];
    previewFloors.value = [{
      floor: 1,
      label: '线稿',
      widthMm: local.width,
      depthMm: local.height,
      rooms: [],
      svg: local.svg,
    }];
    activePreviewFloor.value = 1;
    phase.value = 'done';
    emit('notice', `已生成 2D 线稿（${local.width} × ${local.height} px 矢量描绘）`);
  } catch (localError) {
    phase.value = 'error';
    const localMessage = localError instanceof Error ? localError.message : '本地描线失败';
    errorMessage.value = `${modelReason || '视觉模型识别失败'}；本地描线也未成功：${localMessage}`;
  }
}

async function handleFile(file: File | null): Promise<void> {
  if (!file || busy.value) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    phase.value = 'error';
    errorMessage.value = '只支持 PNG、JPEG 或 WebP 平面图片';
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    phase.value = 'error';
    errorMessage.value = '图片超过 20MB，请先压缩或截取更清晰的原图';
    return;
  }
  dragOver.value = false;
  phase.value = 'ready';
  busy.value = true;
  errorMessage.value = '';
  try {
    const normalized = await normalizeImage(file);
    sourceName.value = file.name || '粘贴的平面图';
    sourcePreview.value = normalized.dataUrl;
    sourceBase64.value = normalized.base64;
    sourceMime.value = normalized.mime;
    sourceWidth.value = normalized.width;
    sourceHeight.value = normalized.height;
    busy.value = false;
    await analyze();
  } catch (error) {
    busy.value = false;
    phase.value = 'error';
    errorMessage.value = error instanceof Error ? error.message : '图片读取失败';
  }
}

function onInputChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  input.value = '';
  void handleFile(file);
}

function onDrop(event: DragEvent): void {
  dragOver.value = false;
  void handleFile(event.dataTransfer?.files?.[0] ?? null);
}

function onWindowPaste(event: ClipboardEvent): void {
  if (!props.modelValue || busy.value) return;
  const item = [...(event.clipboardData?.items ?? [])].find((entry) => entry.type.startsWith('image/'));
  const file = item?.getAsFile();
  if (!file) return;
  event.preventDefault();
  void handleFile(file);
}

function meters(value: number): string {
  return (Math.max(0, value) / 1000).toFixed(1);
}

function downloadSvg(): void {
  const preview = activePreview.value;
  if (!preview) return;
  const blob = new Blob([preview.svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const stem = (sourceName.value || '房屋平面图').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '-');
  anchor.href = url;
  anchor.download = `${stem}-${engine.value === 'model' ? preview.label : '本地线稿'}.svg`;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  emit('notice', '已下载 2D 线稿 SVG');
}

function applyToPlan(): void {
  if (!analyzedRooms.value.length || !previewFloors.value.length) return;
  emit('apply', {
    sourceName: sourceName.value || '图片线稿',
    rooms: analyzedRooms.value.map((room) => ({ ...room })),
    floors: previewFloors.value.map((floor) => ({ ...floor })),
    widthMm: resultWidthMm.value,
    depthMm: resultDepthMm.value,
    floorCount: resultFloorCount.value,
  });
}

function applyAsUnderlay(): void {
  const preview = activePreview.value;
  if (engine.value !== 'local' || !preview) return;
  emit('apply-underlay', {
    sourceName: sourceName.value || '图片线稿',
    svg: preview.svg,
    width: preview.widthMm,
    height: preview.depthMm,
  });
}

onMounted(() => window.addEventListener('paste', onWindowPaste));
onBeforeUnmount(() => window.removeEventListener('paste', onWindowPaste));
</script>

<style scoped>
.raster-studio {
  width: 100%;
  max-width: 980px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--color-text);
}

.raster-file-input {
  display: none;
}

.raster-dropzone {
  min-height: clamp(300px, 46vh, 420px);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 20px;
  border: 1px dashed color-mix(in srgb, var(--color-primary) 48%, var(--color-border));
  border-radius: 8px;
  background: var(--color-bg);
  text-align: center;
  cursor: pointer;
  outline: none;
}

.raster-dropzone:hover,
.raster-dropzone:focus-visible,
.raster-dropzone.is-dragging {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.raster-drop-icon {
  width: 54px;
  height: 54px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.raster-dropzone > strong {
  font-size: 18px;
}

.raster-dropzone > p {
  max-width: 620px;
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.65;
}

.raster-dropzone > small {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.raster-drop-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
}

.raster-drop-actions > span {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.raster-primary,
.raster-secondary {
  min-height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 14px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.raster-primary {
  border: 1px solid var(--color-primary);
  color: #fff;
  background: var(--color-primary);
}

.raster-primary:hover:not(:disabled) {
  background: var(--color-primary-dark);
}

.raster-secondary {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.raster-secondary:hover:not(:disabled) {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.raster-primary:disabled,
.raster-secondary:disabled {
  cursor: default;
  opacity: 0.55;
}

.raster-error {
  max-width: 680px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 8px;
  padding: 10px 12px;
  border-left: 3px solid var(--color-danger);
  border-radius: 6px;
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 9%, var(--color-surface));
  text-align: left;
  font-size: 12px;
  line-height: 1.55;
}

.raster-error strong,
.raster-error span {
  display: block;
}

.raster-error span {
  margin-top: 3px;
  color: var(--color-text-secondary);
}

.raster-statusbar,
.raster-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.raster-file-meta {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.raster-file-meta strong {
  max-width: 280px;
  overflow: hidden;
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.raster-analyzing {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(260px, 0.9fr);
  gap: 14px;
  min-height: 360px;
}

.raster-source-stage {
  position: relative;
  min-height: 340px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
}

.raster-source-stage img {
  width: 100%;
  height: 100%;
  max-height: 56vh;
  object-fit: contain;
}

.raster-scan-line {
  position: absolute;
  left: 0;
  right: 0;
  top: 12%;
  height: 2px;
  background: var(--color-primary);
  box-shadow: 0 0 14px color-mix(in srgb, var(--color-primary) 70%, transparent);
  animation: raster-scan 1.8s ease-in-out infinite alternate;
}

@keyframes raster-scan {
  to { top: 88%; }
}

.raster-analyzing-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 22px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-primary);
  text-align: center;
}

.raster-analyzing-copy strong {
  margin-top: 10px;
  color: var(--color-text);
  font-size: 15px;
}

.raster-analyzing-copy p {
  max-width: 300px;
  margin: 7px 0 0;
  color: var(--color-text-tertiary);
  font-size: 12px;
  line-height: 1.6;
}

.raster-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 11px;
}

.raster-summary span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.raster-compare {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 12px;
}

.raster-panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
}

.raster-panel > header {
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 11px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.raster-panel > header span,
.raster-panel > header strong {
  display: block;
}

.raster-panel > header span {
  color: var(--color-primary);
  font: 9px/1.2 var(--font-mono);
}

.raster-panel > header strong {
  margin-top: 3px;
  font-size: 12px;
}

.raster-image-stage,
.raster-svg-stage {
  min-height: 340px;
  max-height: 58vh;
  display: grid;
  place-items: center;
  padding: 10px;
  overflow: auto;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--color-border) 30%, transparent) 1px, transparent 1px),
    linear-gradient(color-mix(in srgb, var(--color-border) 30%, transparent) 1px, transparent 1px),
    var(--color-bg);
  background-size: 22px 22px;
}

.raster-image-stage img {
  width: 100%;
  height: 100%;
  max-height: 54vh;
  object-fit: contain;
  border-radius: 4px;
  background: var(--color-surface);
}

.raster-svg-stage :deep(svg) {
  width: 100%;
  height: 100%;
  max-height: 54vh;
  min-height: 280px;
  border-radius: 4px;
  background: var(--color-surface);
  box-shadow: 0 8px 24px rgb(0 0 0 / 12%);
}

.raster-floor-switch {
  display: flex;
  gap: 3px;
}

.raster-floor-switch button {
  min-width: 34px;
  min-height: 28px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 10px;
  cursor: pointer;
}

.raster-floor-switch button.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.raster-notes {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-left: 2px solid var(--color-warning);
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  line-height: 1.5;
}

.raster-notes svg {
  flex: none;
  margin-top: 1px;
  color: var(--color-warning);
}

.raster-footer {
  padding-top: 2px;
}

.raster-footer > div {
  display: flex;
  gap: 8px;
}

.spin {
  animation: raster-spin 0.9s linear infinite;
}

@keyframes raster-spin {
  to { transform: rotate(360deg); }
}

:global(.ds-raster-dialog .el-dialog__body) {
  padding-top: 8px;
}

:global(.ds-raster-dialog) {
  height: auto !important;
  margin: 0 !important;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  box-shadow: var(--shadow-3);
}

:global(.ds-raster-dialog .el-dialog__header) {
  margin-right: 0;
  padding: 15px 20px 12px;
  border-bottom: 1px solid var(--color-border);
}

:global(.ds-raster-dialog .el-dialog__title) {
  color: var(--color-text);
  font-size: 15px;
  font-weight: 700;
}

:global(.ds-raster-dialog .el-dialog__body) {
  flex: none;
  padding: 14px 20px 18px;
}

:global(.el-overlay-dialog:has(.ds-raster-dialog)) {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
}

@media (max-width: 760px) {
  :global(.ds-raster-dialog) {
    width: calc(100vw - 24px) !important;
    max-height: calc(100dvh - 24px);
    border-radius: 10px;
  }

  :global(.ds-raster-dialog .el-dialog__header) {
    padding: 13px 14px 10px;
  }

  :global(.ds-raster-dialog .el-dialog__body) {
    max-height: calc(100dvh - 78px);
    overflow-x: hidden;
    overflow-y: auto;
    padding: 12px;
    scrollbar-width: none;
  }

  :global(.ds-raster-dialog .el-dialog__body::-webkit-scrollbar) {
    display: none;
  }

  .raster-dropzone {
    min-height: min(390px, calc(100dvh - 172px));
    padding: 22px 16px;
    gap: 9px;
  }

  .raster-dropzone > strong {
    font-size: 16px;
  }

  .raster-dropzone > p {
    max-width: 310px;
    font-size: 12px;
  }

  .raster-drop-actions {
    width: 100%;
    flex-direction: column;
    gap: 8px;
  }

  .raster-drop-actions .raster-primary,
  .raster-drop-actions .raster-secondary {
    width: min(260px, 100%);
  }

  .raster-drop-actions > span {
    text-align: center;
  }

  .raster-analyzing,
  .raster-compare {
    grid-template-columns: 1fr;
  }

  .raster-source-stage,
  .raster-image-stage,
  .raster-svg-stage {
    min-height: 180px;
    max-height: 230px;
  }

  .raster-image-stage img,
  .raster-svg-stage :deep(svg) {
    min-height: 170px;
    max-height: 210px;
  }

  .raster-footer {
    position: sticky;
    bottom: -12px;
    z-index: 2;
    margin: 0 -10px -12px;
    padding: 9px 10px 10px;
    border-top: 1px solid var(--color-border);
    background: var(--color-surface);
  }

  .raster-footer > .raster-secondary:first-child {
    display: none;
  }

  .raster-footer > div {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }

  .raster-primary,
  .raster-secondary {
    min-height: 44px;
  }
}
</style>
