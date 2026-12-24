<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import {
  DESIGN_PROMPT_PRESETS,
  DESIGN_STYLIZED_PRESETS,
  buildDesignPromptPack,
  createDesignExpressionJob,
  defaultDesignPromptPresetId,
  designExpressionKindLabel,
  formatDesignPromptPack,
  getDesignPromptPreset,
  inferDesignPromptDraft,
  type DesignExpressionJob,
  type DesignExpressionKind,
  type DesignPromptConfig,
  type DesignPromptDomain,
  type DesignPromptFidelity,
  type DesignPromptLanguage,
  type DesignPromptLighting,
  type DesignPromptPeople,
  type DesignPromptSourceType,
  type DesignPromptTargetModel,
  type DesignStylizedPresetId,
} from '@yan-zhi/shared';
import {
  Camera,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileImage,
  FileJson,
  FileText,
  History,
  Image as ImageIcon,
  Layers3,
  Loader2,
  LockKeyhole,
  MessageSquareText,
  Palette,
  RefreshCw,
  ScanLine,
  Sparkles,
  Upload,
  WandSparkles,
} from 'lucide-vue-next';
import {
  DESIGN_ELEVATION_FACE_LABELS,
  DESIGN_LINE_ART_MODES,
  createDesignLineArtSvg,
  lineArtFileStem,
  type DesignLineArtMode,
} from './designStudioLineArtExport';
import type { ElevationFace } from './designStudioLineDrawings';
import { floorLabel } from './designStudioFloors';
import {
  loadDesignLineArtDraft,
  loadDesignExpressionJobs,
  saveDesignLineArtDraft,
  upsertDesignExpressionJob,
} from './designStudioExpressionStore';
import { renderDesignImage } from './designAiRenderApi';
import { withMediaAuthQuery } from '../../api/client';
import EditableLineArt from './EditableLineArt.vue';
import PromptJsonStudio from './PromptJsonStudio.vue';

function authMediaUrl(src: string): string {
  const value = String(src || '');
  return value.startsWith('/api/') ? withMediaAuthQuery(value) : value;
}

const props = withDefaults(defineProps<{
  projectId: string;
  projectTitle: string;
  revision: number;
  domain: 'architecture' | 'interior' | 'structure' | 'mechanical';
  floor: string;
  sourceView: string;
  initialKind?: DesignExpressionKind;
  captureViewport: (width?: number, height?: number) => string | Promise<string>;
}>(), {
  initialKind: 'prompt-pack',
});

const emit = defineEmits<{
  (event: 'notice', message: string): void;
}>();

type RenderKind = 'render-3d' | 'stylized-2d';

const EXPRESSION_KINDS: ReadonlyArray<{
  key: DesignExpressionKind;
  label: string;
  desc: string;
  icon: typeof ScanLine;
}> = [
  { key: 'prompt-pack', label: '提示词 JSON', desc: '固定选项 · 嵌套 JSON', icon: MessageSquareText },
];

const activeKind = ref<DesignExpressionKind>('prompt-pack');
const jobs = ref<DesignExpressionJob[]>([]);
const busy = ref(false);
const savingPrompt = ref(false);
const lastAction = ref('');

const presetDomain = ref<DesignPromptDomain>(props.domain === 'interior' ? 'interior' : 'exterior');
const presetId = ref(defaultDesignPromptPresetId(presetDomain.value));
const sourceType = ref<DesignPromptSourceType>('line-art');
const requirement = ref('');
const lighting = ref<DesignPromptLighting>('auto');
const weather = ref('');
const people = ref<DesignPromptPeople>('none');
const fidelity = ref<DesignPromptFidelity>('strict');
const geometryLock = ref(true);
const cameraLock = ref(true);
const materialLock = ref(true);
const ratio = ref('保持输入图原比例');
const targetModel = ref<DesignPromptTargetModel>('gpt-image-2');
const promptLanguage = ref<DesignPromptLanguage>('zh');
const stylizedPresetId = ref<DesignStylizedPresetId>('architectural-illustration');

const lineMode = ref<DesignLineArtMode>('elevation');
const lineFace = ref<ElevationFace>('south');
const sourceDataUrl = ref('');
const sourcePreviewUrl = ref('');
const sourceName = ref('');
const resultImages = ref<string[]>([]);
const resultMeta = ref('');
const uploadInput = ref<HTMLInputElement | null>(null);

const RATIO_OPTIONS = ['保持输入图原比例', '16:9', '3:2', '4:3', '1:1', '3:4', '9:16'];
const TARGET_MODEL_LABELS: Record<DesignPromptTargetModel, string> = {
  'gpt-image-2': 'GPT Image 2',
  'nano-banana': 'Nano Banana',
  seedream: 'Seedream',
};
const FIDELITY_OPTIONS: Array<{ key: DesignPromptFidelity; label: string; desc: string }> = [
  { key: 'strict', label: '严格保真', desc: '只改善表现，不改设计' },
  { key: 'balanced', label: '有限优化', desc: '允许补景与未指定软装' },
  { key: 'explore', label: '方案探索', desc: '允许风格变化，仅作概念' },
];
const LIGHTING_OPTIONS: Array<{ value: DesignPromptLighting; label: string }> = [
  { value: 'auto', label: '跟随预设' },
  { value: 'daylight', label: '晴日日光' },
  { value: 'overcast', label: '柔和阴天' },
  { value: 'dusk', label: '蓝调黄昏' },
  { value: 'night', label: '真实夜景' },
];
const PEOPLE_OPTIONS: Array<{ value: DesignPromptPeople; label: string }> = [
  { value: 'none', label: '无人无车' },
  { value: 'minimal', label: '少量人物' },
  { value: 'life', label: '自然生活活动' },
];

const isLineArt = computed(() => activeKind.value === 'line-art');
const isPromptPack = computed(() => activeKind.value === 'prompt-pack');
const isRenderKind = computed(() => activeKind.value === 'render-3d' || activeKind.value === 'stylized-2d');
const currentDomainPresets = computed(() => DESIGN_PROMPT_PRESETS.filter((preset) => preset.domain === presetDomain.value));
const currentPreset = computed(() => (
  getDesignPromptPreset(presetId.value)
  || currentDomainPresets.value[0]
  || DESIGN_PROMPT_PRESETS[0]
));
const currentStylized = computed(() => (
  DESIGN_STYLIZED_PRESETS.find((preset) => preset.id === stylizedPresetId.value)
  || DESIGN_STYLIZED_PRESETS[0]
));
const selectedKindMeta = computed(() => (
  EXPRESSION_KINDS.find((item) => item.key === activeKind.value)
  || EXPRESSION_KINDS[0]
));
const lineArtSvg = computed(() => createDesignLineArtSvg({
  mode: lineMode.value,
  floor: props.floor,
  face: lineFace.value,
  revision: props.revision,
}));
const lineArtTitle = computed(() => (
  lineMode.value === 'elevation'
    ? `${floorLabel(props.floor)} · ${DESIGN_ELEVATION_FACE_LABELS[lineFace.value]}立面线稿`
    : `${floorLabel(props.floor)} · ${DESIGN_LINE_ART_MODES.find((item) => item.key === lineMode.value)?.label || '工程线稿'}`
));
const editedLineArtSvg = ref('');
const activeLineArtSvg = computed(() => editedLineArtSvg.value || lineArtSvg.value);
const lineArtEditorRef = ref<InstanceType<typeof EditableLineArt> | null>(null);
const lineArtDraftSignature = computed(() => ({
  mode: lineMode.value,
  floor: props.floor,
  face: lineFace.value,
  revision: props.revision,
}));
const sourceTypeOptions = computed<Array<{ key: DesignPromptSourceType; label: string }>>(() => (
  isPromptPack.value
    ? [
        { key: 'line-art', label: '纯线稿' },
        { key: 'viewport', label: '当前模型' },
        { key: 'upload', label: '上传场景图' },
        { key: 'reference', label: '风格参考图' },
      ]
    : [
        { key: 'line-art', label: '纯线稿' },
        { key: 'viewport', label: '当前视口' },
        { key: 'upload', label: '上传图片' },
      ]
));
const sourceKindLabel = computed(() => {
  if (sourceType.value === 'line-art') return lineArtTitle.value;
  if (sourceType.value === 'viewport') return `${floorLabel(props.floor)} · ${props.sourceView || '当前 3D 视口'}`;
  if (sourceType.value === 'upload') return sourceName.value || '上传场景图';
  return sourceName.value || '外部风格参考图';
});

const normalizedConfig = computed<DesignPromptConfig>(() => ({
  presetId: presetId.value,
  task: activeKind.value === 'stylized-2d' ? 'stylized-2d' : 'render-3d',
  sourceType: sourceType.value,
  requirement: requirement.value,
  lighting: lighting.value,
  weather: weather.value,
  people: people.value,
  fidelity: fidelity.value,
  geometryLock: geometryLock.value,
  cameraLock: cameraLock.value,
  materialLock: materialLock.value,
  ratio: ratio.value,
  targetModel: isPromptPack.value ? targetModel.value : 'gpt-image-2',
  language: isPromptPack.value ? promptLanguage.value : 'zh',
  stylizedPresetId: stylizedPresetId.value,
}));
const promptPack = computed(() => buildDesignPromptPack(normalizedConfig.value));
const promptPreview = computed(() => (
  isLineArt.value
    ? `${lineArtTitle.value}\n由当前项目 rev ${props.revision} 的模型几何确定性派生。\n不使用生成式模型，不改变尺寸、门窗、楼层或构图。`
    : formatDesignPromptPack(
        promptPack.value,
        isPromptPack.value ? promptLanguage.value : 'zh',
      )
));
const promptOverride = ref('');
const promptEdited = ref(false);
const finalPromptText = computed(() => (promptEdited.value ? promptOverride.value : promptPreview.value));
const canGenerate = computed(() => {
  if (busy.value) return false;
  if (sourceType.value === 'upload' && !sourceDataUrl.value) return false;
  if (sourceType.value === 'line-art' || sourceType.value === 'viewport') return true;
  return false;
});
const promptLengthLabel = computed(() => `${finalPromptText.value.length} 字符`);
const isJsonPrompt = computed(() => isPromptPack.value && promptLanguage.value === 'json');
const promptJsonError = computed(() => {
  if (!isJsonPrompt.value) return '';
  try {
    const parsed = JSON.parse(finalPromptText.value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? ''
      : 'JSON 顶层必须是一个对象';
  } catch (error) {
    return `JSON 语法错误：${error instanceof Error ? error.message : '无法解析'}`;
  }
});
const promptCopyLabel = computed(() => (isJsonPrompt.value ? '复制 JSON' : '复制完整提示词'));

watch(promptPreview, (next) => {
  if (!promptEdited.value) promptOverride.value = next;
}, { immediate: true });

watch(normalizedConfig, () => {
  promptEdited.value = false;
  promptOverride.value = promptPreview.value;
}, { deep: true, flush: 'sync' });

watch(
  () => props.domain,
  (domain) => {
    const nextDomain: DesignPromptDomain = domain === 'interior' ? 'interior' : 'exterior';
    if (presetDomain.value === nextDomain) return;
    presetDomain.value = nextDomain;
    presetId.value = defaultDesignPromptPresetId(nextDomain);
  },
);

watch(presetDomain, (domain) => {
  if (!currentDomainPresets.value.some((preset) => preset.id === presetId.value)) {
    presetId.value = defaultDesignPromptPresetId(domain);
  }
});

watch(
  () => props.projectId,
  (projectId) => {
    jobs.value = loadPromptJobs(projectId);
    resultImages.value = [];
    resultMeta.value = '';
    sourceDataUrl.value = '';
    sourcePreviewUrl.value = '';
  },
);

watch(
  () => props.initialKind,
  () => {
    activeKind.value = 'prompt-pack';
  },
);

watch(activeKind, (kind) => {
  lastAction.value = '';
  resultImages.value = [];
  resultMeta.value = '';
  if (kind === 'prompt-pack') promptLanguage.value = 'json';
  if (kind === 'stylized-2d' || kind === 'render-3d') {
    if (sourceType.value === 'reference') sourceType.value = 'line-art';
  }
  void nextTick(refreshSourcePreview);
}, { flush: 'sync' });

watch(fidelity, (value) => {
  if (value === 'strict' || value === 'balanced') {
    geometryLock.value = true;
    cameraLock.value = true;
  } else {
    geometryLock.value = false;
  }
});

watch(
  () => [sourceType.value, lineMode.value, lineFace.value, props.floor, props.revision, props.sourceView],
  () => {
    sourceDataUrl.value = sourceType.value === 'upload' || sourceType.value === 'reference' ? sourceDataUrl.value : '';
    void refreshSourcePreview();
  },
);

function syncLineArtDraft(): void {
  const saved = loadDesignLineArtDraft(props.projectId, lineArtDraftSignature.value);
  editedLineArtSvg.value = saved;
  if (saved) {
    void nextTick(() => lineArtEditorRef.value?.load(saved));
  }
}

watch(
  () => [props.projectId, lineMode.value, lineFace.value, props.floor, props.revision],
  () => {
    editedLineArtSvg.value = '';
    void nextTick(syncLineArtDraft);
  },
);

function escapeClipboardFallback(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

async function copyText(text: string): Promise<void> {
  if (!text.trim()) {
    emit('notice', '暂无可复制内容');
    return;
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      emit('notice', '已复制到剪贴板');
      return;
    }
  } catch {
    // 回退到 textarea 复制。
  }
  if (escapeClipboardFallback(text)) emit('notice', '已复制到剪贴板');
  else emit('notice', '浏览器限制自动复制，请在右侧文本框内手动复制');
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function svgToPngDataUrl(svg: string, width = 1600, height = 1000): Promise<string> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        URL.revokeObjectURL(url);
        reject(new Error('无法创建线稿画布'));
        return;
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      const ratio = Math.min(width / Math.max(1, image.naturalWidth), height / Math.max(1, image.naturalHeight));
      const drawWidth = image.naturalWidth * ratio;
      const drawHeight = image.naturalHeight * ratio;
      context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('线稿 PNG 转换失败'));
    };
    image.src = url;
  });
}

async function captureCurrentViewport(): Promise<string> {
  const dataUrl = await Promise.resolve(props.captureViewport(1280, 720));
  if (!dataUrl?.startsWith('data:image/')) throw new Error('当前 3D 视口尚未就绪');
  return dataUrl;
}

async function refreshSourcePreview(): Promise<void> {
  if (sourceType.value === 'upload' || sourceType.value === 'reference') {
    sourcePreviewUrl.value = sourceDataUrl.value;
    return;
  }
  if (sourceType.value === 'line-art') {
    sourcePreviewUrl.value = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(activeLineArtSvg.value)}`;
    return;
  }
  try {
    sourceDataUrl.value = await captureCurrentViewport();
    sourcePreviewUrl.value = sourceDataUrl.value;
    sourceName.value = '当前 3D 视口';
  } catch {
    sourcePreviewUrl.value = '';
  }
}

async function resolveSourceDataUrl(): Promise<string> {
  if (sourceType.value === 'line-art') return svgToPngDataUrl(activeLineArtSvg.value);
  if (sourceType.value === 'viewport' && sourceDataUrl.value.startsWith('data:image/')) return sourceDataUrl.value;
  if (sourceType.value === 'viewport') return captureCurrentViewport();
  if (sourceDataUrl.value.startsWith('data:image/')) return sourceDataUrl.value;
  throw new Error('请先上传一张 PNG、JPEG 或 WebP 图片');
}

function chooseUpload(): void {
  uploadInput.value?.click();
}

function onUpload(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    emit('notice', '请选择图片文件');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    emit('notice', '单张图片不能超过 20 MB');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    sourceDataUrl.value = String(reader.result || '');
    sourcePreviewUrl.value = sourceDataUrl.value;
    sourceName.value = file.name;
  };
  reader.onerror = () => emit('notice', '图片读取失败');
  reader.readAsDataURL(file);
}

function applyHistoryJob(job: DesignExpressionJob): void {
  if (job.kind !== 'prompt-pack') return;
  activeKind.value = 'prompt-pack';
  if (job.promptConfig) {
    const config = job.promptConfig;
    const preset = getDesignPromptPreset(config.presetId || '');
    if (preset) {
      presetDomain.value = preset.domain;
      presetId.value = preset.id;
    }
    sourceType.value = config.sourceType || 'line-art';
    requirement.value = config.requirement || '';
    lighting.value = config.lighting || 'auto';
    weather.value = config.weather || '';
    people.value = config.people || 'none';
    fidelity.value = config.fidelity || 'strict';
    geometryLock.value = config.geometryLock !== false;
    cameraLock.value = config.cameraLock !== false;
    materialLock.value = config.materialLock !== false;
    ratio.value = config.ratio || '保持输入图原比例';
    targetModel.value = config.targetModel || 'gpt-image-2';
    promptLanguage.value = config.language || 'zh';
    stylizedPresetId.value = config.stylizedPresetId || 'architectural-illustration';
  }
  const imageArtifact = job.artifacts.find((artifact) => artifact.url && artifact.mimeType?.startsWith('image/'));
  resultImages.value = imageArtifact?.url ? [imageArtifact.url] : [];
  resultMeta.value = `${job.title} · rev ${job.sourceRevision}`;
  emit('notice', `已载入历史表达：${job.title}`);
}

function persistJob(job: DesignExpressionJob): void {
  jobs.value = upsertDesignExpressionJob(props.projectId, jobs.value, job);
}

function baseJobInput(kind: DesignExpressionKind, title: string) {
  return {
    projectId: props.projectId,
    sourceRevision: props.revision,
    kind,
    title,
    sourceView: sourceKindLabel.value,
    sourceType: sourceType.value,
    promptTask: activeKind.value === 'stylized-2d' ? 'stylized-2d' as const : 'render-3d' as const,
    promptConfig: { ...normalizedConfig.value },
    compiledPrompt: finalPromptText.value,
    negativePrompt: promptPack.value.negativePrompt,
  };
}

function saveLineArtJob(filename: string, mimeType: string): void {
  persistJob(createDesignExpressionJob({
    projectId: props.projectId,
    sourceRevision: props.revision,
    kind: 'line-art',
    title: lineArtTitle.value,
    sourceView: props.sourceView || floorLabel(props.floor),
    sourceType: 'line-art',
    sourceSvg: activeLineArtSvg.value,
    status: 'done',
    artifacts: [{ name: filename, mimeType }],
  }));
}

function onLineArtEdited(svg: string): void {
  editedLineArtSvg.value = svg;
  saveDesignLineArtDraft(props.projectId, lineArtDraftSignature.value, svg);
  lastAction.value = '线稿已编辑，可继续拖动或按 Ctrl+Z 撤销';
}

function onLineArtNotice(message: string): void {
  lastAction.value = message;
  emit('notice', message);
}

function downloadLineArt(svg: boolean): void {
  const stem = lineArtFileStem({ mode: lineMode.value, floor: props.floor, face: lineFace.value });
  const filename = `${stem}-rev${props.revision}.${svg ? 'svg' : 'png'}`;
  if (svg) {
    downloadBlob(new Blob([activeLineArtSvg.value], { type: 'image/svg+xml;charset=utf-8' }), filename);
    saveLineArtJob(filename, 'image/svg+xml');
    emit('notice', `已导出 ${filename}`);
    return;
  }
  void svgToPngDataUrl(activeLineArtSvg.value)
    .then((dataUrl) => fetch(dataUrl).then((response) => response.blob()))
    .then((blob) => {
      downloadBlob(blob, filename);
      saveLineArtJob(filename, 'image/png');
      emit('notice', `已导出 ${filename}`);
    })
    .catch((error) => emit('notice', error instanceof Error ? error.message : '线稿 PNG 导出失败'));
}

function sendLineArtToRender(kind: RenderKind): void {
  activeKind.value = kind;
  sourceType.value = 'line-art';
  emit('notice', `已把${lineArtTitle.value}设为${designExpressionKindLabel(kind)}的输入基准`);
}

function savePromptJob(): boolean {
  if (isJsonPrompt.value && promptJsonError.value) {
    emit('notice', `JSON 格式有误：${promptJsonError.value}`);
    return false;
  }
  savingPrompt.value = true;
  const preset = currentPreset.value;
  const title = requirement.value.trim().slice(0, 28) || `${preset.label} · ${promptLanguage.value.toUpperCase()}`;
  persistJob(createDesignExpressionJob({
    ...baseJobInput('prompt-pack', title),
    provider: targetModel.value,
    status: 'done',
  }));
  lastAction.value = '提示词已保存';
  emit('notice', '提示词已保存到当前项目历史');
  window.setTimeout(() => { savingPrompt.value = false; }, 180);
  return true;
}

function reloadExpressionJobs(): void {
  jobs.value = loadPromptJobs(props.projectId);
}

function loadPromptJobs(projectId: string): DesignExpressionJob[] {
  return loadDesignExpressionJobs(projectId).filter((job) => job.kind === 'prompt-pack');
}

function forwardNotice(message: string): void {
  emit('notice', message);
}

async function generatePromptPack(): Promise<void> {
  if (!savePromptJob()) return;
  await copyText(finalPromptText.value);
  lastAction.value = '提示词已生成并复制';
}

async function copyPrompt(): Promise<void> {
  if (isPromptPack.value && !savePromptJob()) return;
  await copyText(finalPromptText.value);
  lastAction.value = '已复制最终提示词';
}

function validatePromptJson(): void {
  if (!isJsonPrompt.value) return;
  if (promptJsonError.value) {
    emit('notice', promptJsonError.value);
    return;
  }
  lastAction.value = 'JSON 校验通过，可直接复制给外部模型';
  emit('notice', 'JSON 校验通过');
}

async function copyNegative(): Promise<void> {
  await copyText(promptPack.value.negativePrompt);
  lastAction.value = '已复制排除要求';
}

function onPromptEdit(event: Event): void {
  promptEdited.value = true;
  promptOverride.value = (event.target as HTMLTextAreaElement).value;
  if (isJsonPrompt.value) lastAction.value = 'JSON 已手工修改';
}

async function generateImage(): Promise<void> {
  if (!isRenderKind.value || busy.value) return;
  const kind = activeKind.value as RenderKind;
  const title = requirement.value.trim().slice(0, 28)
    || `${currentPreset.value.label} · ${kind === 'stylized-2d' ? currentStylized.value.label : '效果图'}`;
  let job = createDesignExpressionJob({
    ...baseJobInput(kind, title),
    provider: 'gpt-image-2',
    status: 'queued',
  });
  persistJob(job);
  busy.value = true;
  lastAction.value = '正在准备输入图';
  try {
    const imageDataUrl = await resolveSourceDataUrl();
    lastAction.value = '正在生成视觉效果';
    const size = ratio.value === '1:1'
      ? '1024x1024'
      : ratio.value === '3:4' || ratio.value === '9:16'
        ? '1024x1536'
        : ratio.value === '保持输入图原比例'
          ? 'auto'
          : '1536x1024';
    const result = await renderDesignImage({
      imageDataUrl,
      expressionKind: kind,
      promptConfig: {
        ...normalizedConfig.value,
        targetModel: 'gpt-image-2',
        language: 'zh',
      },
      ...(promptEdited.value ? { promptOverride: finalPromptText.value } : {}),
      size,
    });
    if (!result.ok) {
      job = { ...job, status: 'failed', error: result.message };
      persistJob(job);
      emit('notice', result.message);
      return;
    }
    resultImages.value = result.data.images.map((image) => image.url).filter(Boolean);
    resultMeta.value = `${result.data.model} · rev ${props.revision} · ${kind === 'stylized-2d' ? '风格化 2D' : '3D 效果图'}`;
    job = {
      ...job,
      status: 'done',
      provider: result.data.model,
      compiledPrompt: result.data.prompt,
      artifacts: result.data.images.map((image, index) => ({
        name: `${title}-${index + 1}.${image.mediaType === 'image/jpeg' ? 'jpg' : image.mediaType === 'image/webp' ? 'webp' : 'png'}`,
        url: image.url,
        mimeType: image.mediaType,
      })),
    };
    persistJob(job);
    lastAction.value = '效果图已生成并绑定当前版本';
    emit('notice', '效果图已生成');
  } catch (error) {
    const message = error instanceof Error ? error.message : '效果图生成失败';
    job = { ...job, status: 'failed', error: message };
    persistJob(job);
    emit('notice', message);
  } finally {
    busy.value = false;
  }
}

function resetSettings(): void {
  if (isLineArt.value) {
    editedLineArtSvg.value = '';
    lineArtEditorRef.value?.reset();
  }
  requirement.value = '';
  lighting.value = 'auto';
  weather.value = '';
  people.value = 'none';
  fidelity.value = 'strict';
  geometryLock.value = true;
  cameraLock.value = true;
  materialLock.value = true;
  ratio.value = '保持输入图原比例';
  targetModel.value = 'gpt-image-2';
  promptLanguage.value = 'zh';
  stylizedPresetId.value = 'architectural-illustration';
  resultImages.value = [];
  resultMeta.value = '';
  emit('notice', '当前表达设置已重置');
}

function applyRequirementDraft(): void {
  const patch = inferDesignPromptDraft(requirement.value);
  let matched = 0;
  if (patch.presetId) {
    const preset = getDesignPromptPreset(patch.presetId);
    if (preset) {
      presetDomain.value = preset.domain;
      presetId.value = preset.id;
      matched += 1;
    }
  }
  if (patch.lighting) {
    lighting.value = patch.lighting;
    matched += 1;
  }
  if (patch.weather) {
    weather.value = patch.weather;
    matched += 1;
  }
  if (patch.people) {
    people.value = patch.people;
    matched += 1;
  }
  if (patch.ratio) {
    ratio.value = patch.ratio;
    matched += 1;
  }
  if (patch.fidelity) {
    fidelity.value = patch.fidelity;
    matched += 1;
  }
  emit(
    'notice',
    matched
      ? `已从需求匹配 ${matched} 项设置，可继续手动调整`
      : '未识别到明确设置；原始需求仍会完整写入提示词',
  );
}

function formatJobTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function kindIcon(kind: DesignExpressionKind) {
  return EXPRESSION_KINDS.find((item) => item.key === kind)?.icon || Sparkles;
}

onMounted(() => {
  jobs.value = loadPromptJobs(props.projectId);
  syncLineArtDraft();
  void refreshSourcePreview();
});
</script>

<template>
  <section class="expr-shell" aria-label="智造设计表达中心">
    <aside class="expr-rail" aria-label="表达类型与历史">
      <header class="expr-rail-head">
        <span>PROMPT JSON</span>
        <strong>提示词工坊</strong>
        <small>固定选项 · 本地拼装 · 不调用 AI</small>
      </header>

      <nav class="expr-kinds" aria-label="表达类型">
        <button
          v-for="item in EXPRESSION_KINDS"
          :key="item.key"
          type="button"
          :class="{ active: activeKind === item.key }"
          :aria-pressed="activeKind === item.key"
          @click="activeKind = item.key"
        >
          <span class="expr-kind-icon"><component :is="item.icon" :size="16" /></span>
          <span><strong>{{ item.label }}</strong><small>{{ item.desc }}</small></span>
          <ChevronRight :size="14" />
        </button>
      </nav>

      <section class="expr-history">
        <header>
          <span><History :size="13" />历史</span>
          <small>{{ jobs.length }}</small>
        </header>
        <div v-if="!jobs.length" class="expr-history-empty">
          保存的 JSON 提示词会按项目版本留在这里。
        </div>
        <button
          v-for="job in jobs"
          :key="job.id"
          type="button"
          class="expr-history-item"
          @click="applyHistoryJob(job)"
        >
          <span class="expr-history-icon"><component :is="kindIcon(job.kind)" :size="13" /></span>
          <span>
            <strong>{{ job.title }}</strong>
            <small>rev {{ job.sourceRevision }} · {{ formatJobTime(job.createdAt) }}</small>
          </span>
          <i :class="job.status" />
        </button>
      </section>
    </aside>

    <PromptJsonStudio
      v-if="activeKind === 'prompt-pack'"
      :project-id="projectId"
      :project-title="projectTitle"
      :revision="revision"
      :source-view="sourceView"
      :initial-group-key="'interior'"
      @notice="forwardNotice"
      @saved="reloadExpressionJobs"
    />

    <main v-if="activeKind !== 'prompt-pack'" class="expr-main">
      <header class="expr-main-head">
        <div>
          <span>{{ selectedKindMeta.desc }}</span>
          <h1>{{ selectedKindMeta.label }}</h1>
        </div>
        <div class="expr-version-lock">
          <LockKeyhole :size="13" />
          <span>绑定 rev {{ revision }} · {{ floorLabel(floor) }} · {{ sourceView || '当前视图' }}</span>
        </div>
      </header>

      <div class="expr-pair">
        <section class="expr-canvas-card" aria-label="输入基准">
          <header>
            <div>
              <span>INPUT</span>
              <strong>输入基准</strong>
            </div>
            <small>{{ sourceKindLabel }}</small>
          </header>
          <div v-if="isLineArt" class="expr-svg-preview">
            <EditableLineArt
              ref="lineArtEditorRef"
              :svg="lineArtSvg"
              :snap="5"
              @change="onLineArtEdited"
              @notice="onLineArtNotice"
            />
          </div>
          <div v-else-if="sourcePreviewUrl" class="expr-image-preview">
            <img :src="sourcePreviewUrl" :alt="sourceKindLabel" />
          </div>
          <div v-else class="expr-preview-empty">
            <component :is="sourceType === 'viewport' ? Camera : Upload" :size="28" />
            <strong>{{ sourceType === 'viewport' ? '等待当前视口' : '选择或上传输入图' }}</strong>
            <span>{{ sourceType === 'viewport' ? '当前模型会在后台捕获为生成基准' : '线稿可直接生成；上传图会保留原始比例' }}</span>
          </div>
        </section>

        <section class="expr-canvas-card" aria-label="表达结果">
          <header>
            <div>
              <span>OUTPUT</span>
              <strong>{{ isLineArt ? '线稿预览' : isPromptPack ? '最终提示词' : '生成结果' }}</strong>
            </div>
            <small v-if="resultMeta">{{ resultMeta }}</small>
            <small v-else>{{ isPromptPack ? promptLengthLabel : '尚未生成' }}</small>
          </header>
          <div v-if="!isLineArt && !isPromptPack && resultImages.length" class="expr-image-preview">
            <img :src="authMediaUrl(resultImages[0])" :alt="selectedKindMeta.label" />
          </div>
          <div v-else-if="!isLineArt && isPromptPack" class="expr-prompt-result">
            <FileJson v-if="promptLanguage === 'json'" :size="28" />
            <FileText v-else :size="28" />
            <strong>{{ currentPreset.label }}</strong>
            <pre v-if="promptLanguage === 'json'" class="expr-json-block">{{ finalPromptText }}</pre>
            <p v-else>{{ finalPromptText }}</p>
          </div>
          <div v-else-if="!isLineArt" class="expr-preview-empty">
            <component :is="activeKind === 'stylized-2d' ? Palette : WandSparkles" :size="30" />
            <strong>同一模型，生成独立视觉表达</strong>
            <span>结果不会写回几何，始终标记源版本与提示词。</span>
          </div>
          <div v-else class="expr-preview-empty compact">
            <ScanLine :size="28" />
            <strong>左侧预览即为确定性线稿</strong>
            <span>可导出 SVG/PNG，或直接送去做生图基准。</span>
          </div>
        </section>
      </div>

      <footer class="expr-main-foot">
        <span v-if="lastAction" class="expr-success"><Check :size="13" />{{ lastAction }}</span>
        <span v-else>所有表达结果均为视觉产物，不改变墙、门窗、尺寸与约束。</span>
        <button type="button" @click="resetSettings"><RefreshCw :size="13" />重置设置</button>
      </footer>
    </main>

    <aside v-if="activeKind !== 'prompt-pack'" class="expr-inspector" aria-label="表达设置">
      <template v-if="isLineArt">
        <section class="expr-section">
          <header><span>01</span><strong>线稿类型</strong></header>
          <div class="expr-option-grid two">
            <button
              v-for="mode in DESIGN_LINE_ART_MODES"
              :key="mode.key"
              type="button"
              :class="{ active: lineMode === mode.key }"
              @click="lineMode = mode.key"
            >
              <strong>{{ mode.label.replace('线稿', '') }}</strong>
              <small>{{ mode.description }}</small>
            </button>
          </div>
          <label v-if="lineMode === 'elevation'" class="expr-field">
            <span>立面朝向</span>
            <select v-model="lineFace">
              <option v-for="(label, face) in DESIGN_ELEVATION_FACE_LABELS" :key="face" :value="face">
                {{ label }}立面
              </option>
            </select>
          </label>
        </section>

        <section class="expr-section">
          <header><span>02</span><strong>确定性输出</strong></header>
          <div class="expr-info-list">
            <div><span>图名</span><strong>{{ lineArtTitle }}</strong></div>
            <div><span>来源</span><strong>当前模型几何</strong></div>
            <div><span>版本</span><strong>rev {{ revision }}</strong></div>
            <div><span>单位</span><strong>mm</strong></div>
            <div><span>编辑</span><strong>直接拖动 / 双击改参数 / Ctrl+Z</strong></div>
          </div>
          <div class="expr-action-grid">
            <button type="button" @click="downloadLineArt(true)"><Download :size="14" />导出 SVG</button>
            <button type="button" @click="downloadLineArt(false)"><FileImage :size="14" />导出 PNG</button>
          </div>
          <button type="button" class="expr-primary" @click="sendLineArtToRender('render-3d')">
            <Sparkles :size="15" />作为 3D 效果图基准
          </button>
          <button type="button" class="expr-secondary" @click="sendLineArtToRender('stylized-2d')">
            <Palette :size="14" />作为风格化 2D 基准
          </button>
        </section>
      </template>

      <template v-else>
        <section class="expr-section">
          <header><span>01</span><strong>{{ isPromptPack ? '场景预设' : '输入与场景' }}</strong></header>
          <div class="expr-source-switch">
            <button
              v-for="item in sourceTypeOptions"
              :key="item.key"
              type="button"
              :class="{ active: sourceType === item.key }"
              @click="sourceType = item.key"
            >
              {{ item.label }}
            </button>
          </div>
          <button v-if="sourceType === 'upload' || sourceType === 'reference'" type="button" class="expr-upload" @click="chooseUpload">
            <Upload :size="14" />{{ sourceDataUrl ? '更换图片' : '选择 PNG / JPEG / WebP' }}
          </button>
          <input ref="uploadInput" class="expr-file-input" type="file" accept="image/png,image/jpeg,image/webp" @change="onUpload" />
          <template v-if="sourceType === 'line-art'">
            <div v-if="!isPromptPack" class="expr-inline-fields">
              <label>
                <span>线稿类型</span>
                <select v-model="lineMode">
                  <option v-for="mode in DESIGN_LINE_ART_MODES" :key="mode.key" :value="mode.key">{{ mode.label }}</option>
                </select>
              </label>
              <label v-if="lineMode === 'elevation'">
                <span>朝向</span>
                <select v-model="lineFace">
                  <option v-for="(label, face) in DESIGN_ELEVATION_FACE_LABELS" :key="face" :value="face">{{ label }}</option>
                </select>
              </label>
            </div>
          </template>

          <div class="expr-domain-switch">
            <button type="button" :class="{ active: presetDomain === 'exterior' }" @click="presetDomain = 'exterior'">建筑外观</button>
            <button type="button" :class="{ active: presetDomain === 'interior' }" @click="presetDomain = 'interior'">室内空间</button>
          </div>
          <label class="expr-field">
            <span>场景预设</span>
            <select v-model="presetId">
              <option v-for="preset in currentDomainPresets" :key="preset.id" :value="preset.id">
                {{ preset.label }}
              </option>
            </select>
            <small>{{ currentPreset.description }}</small>
          </label>
          <label v-if="activeKind === 'stylized-2d'" class="expr-field">
            <span>二维表现风格</span>
            <div class="expr-style-list">
              <button
                v-for="style in DESIGN_STYLIZED_PRESETS"
                :key="style.id"
                type="button"
                :class="{ active: stylizedPresetId === style.id }"
                :title="style.description"
                @click="stylizedPresetId = style.id"
              >
                {{ style.label }}
              </button>
            </div>
          </label>
          <div class="expr-field">
            <div class="expr-field-label">
              <span>需求与补充要求</span>
              <button type="button" @click="applyRequirementDraft">从需求匹配设置</button>
            </div>
            <textarea
              v-model="requirement"
              maxlength="4000"
              rows="4"
              :placeholder="isPromptPack ? '例如：两层新中式住宅，南向大窗，黄昏开室内灯，院子有老树，不要人和车' : '例如：保留体块和门窗，补真实庭院，黄昏开启室内灯'"
            />
          </div>
        </section>

        <section class="expr-section">
          <header><span>02</span><strong>光线与保真</strong></header>
          <div class="expr-inline-fields three">
            <label>
              <span>光线</span>
              <select v-model="lighting">
                <option v-for="item in LIGHTING_OPTIONS" :key="item.value" :value="item.value">{{ item.label }}</option>
              </select>
            </label>
            <label>
              <span>人物</span>
              <select v-model="people">
                <option v-for="item in PEOPLE_OPTIONS" :key="item.value" :value="item.value">{{ item.label }}</option>
              </select>
            </label>
            <label>
              <span>画幅</span>
              <select v-model="ratio">
                <option v-for="item in RATIO_OPTIONS" :key="item" :value="item">{{ item }}</option>
              </select>
            </label>
          </div>
          <label class="expr-field">
            <span>天气 / 季节（可选）</span>
            <input v-model.trim="weather" type="text" maxlength="200" placeholder="如：雨后初晴、深秋、阴天柔光" />
          </label>
          <div class="expr-fidelity" role="group" aria-label="保真等级">
            <button
              v-for="item in FIDELITY_OPTIONS"
              :key="item.key"
              type="button"
              :class="{ active: fidelity === item.key }"
              :title="item.desc"
              @click="fidelity = item.key"
            >
              <strong>{{ item.label }}</strong>
              <small>{{ item.desc }}</small>
            </button>
          </div>
          <div class="expr-lock-row">
            <label :class="{ locked: fidelity !== 'explore' }">
              <input v-model="geometryLock" type="checkbox" :disabled="fidelity !== 'explore'" />
              <LockKeyhole :size="12" />锁定几何
            </label>
            <label :class="{ locked: fidelity !== 'explore' }">
              <input v-model="cameraLock" type="checkbox" :disabled="fidelity !== 'explore'" />
              <LockKeyhole :size="12" />锁定视角
            </label>
            <label>
              <input v-model="materialLock" type="checkbox" />
              <LockKeyhole :size="12" />锁定材质
            </label>
          </div>
          <p class="expr-fidelity-hint">
            {{ fidelity === 'strict' ? '严格保真已锁定体块、层数、门窗、视角与材质分区。' : fidelity === 'balanced' ? '建筑主体与相机保持不变，允许补景和未指定软装。' : '结果仅作概念探索，不能当作原模型效果图。' }}
          </p>
        </section>

        <section v-if="isPromptPack" class="expr-section">
          <header><span>03</span><strong>复制给外部模型</strong></header>
          <div class="expr-inline-fields two">
            <label>
              <span>目标模型</span>
              <select v-model="targetModel">
                <option v-for="(label, model) in TARGET_MODEL_LABELS" :key="model" :value="model">{{ label }}</option>
              </select>
            </label>
            <label>
              <span>输出格式</span>
              <select v-model="promptLanguage">
                <option value="json">结构化 JSON</option>
                <option value="zh">中文自然语言</option>
                <option value="en">English prompt</option>
              </select>
            </label>
          </div>
          <div v-if="sourceType === 'line-art'" class="expr-inline-fields two">
            <label>
              <span>线稿类型</span>
              <select v-model="lineMode">
                <option v-for="mode in DESIGN_LINE_ART_MODES" :key="mode.key" :value="mode.key">{{ mode.label }}</option>
              </select>
            </label>
            <label v-if="lineMode === 'elevation'">
              <span>朝向</span>
              <select v-model="lineFace">
                <option v-for="(label, face) in DESIGN_ELEVATION_FACE_LABELS" :key="face" :value="face">{{ label }}</option>
              </select>
            </label>
          </div>
        </section>

        <section class="expr-section expr-prompt-section" :class="{ 'is-json': isJsonPrompt }">
          <header>
            <span>{{ isPromptPack ? '04' : '03' }}</span>
            <strong>{{ isJsonPrompt ? 'JSON 提示词' : '最终提示词' }}</strong>
            <small>{{ promptLengthLabel }}</small>
          </header>
          <textarea
            class="expr-prompt-box"
            :class="{ 'is-json': isJsonPrompt, 'is-invalid': !!promptJsonError }"
            :value="finalPromptText"
            spellcheck="false"
            :aria-label="isJsonPrompt ? 'JSON 提示词' : '最终提示词'"
            :aria-invalid="!!promptJsonError"
            @input="onPromptEdit"
          />
          <div v-if="isJsonPrompt" class="expr-json-meta">
            <span :class="{ 'is-error': promptJsonError }">
              {{ promptJsonError || 'JSON 有效 · 可直接复制给支持结构化指令的模型' }}
            </span>
            <button type="button" :disabled="!!promptJsonError" @click="validatePromptJson">
              <Check :size="12" />校验 JSON
            </button>
          </div>
          <p v-if="promptEdited" class="expr-direct-note">已进入手工编辑模式；修改设置会重新按模板生成。</p>
          <div class="expr-copy-row">
            <button type="button" @click="copyPrompt"><Copy :size="13" />{{ promptCopyLabel }}</button>
            <button type="button" @click="copyNegative"><Copy :size="13" />复制排除项</button>
          </div>
          <p v-if="isRenderKind" class="expr-direct-note">
            应用内直接生成固定使用 GPT Image 2；外部模型适配请在“提示词 JSON”中复制。
          </p>
        </section>

        <section class="expr-run-section">
          <button
            v-if="isPromptPack"
            type="button"
            class="expr-primary"
            :disabled="savingPrompt"
            @click="generatePromptPack"
          >
            <Loader2 v-if="savingPrompt" :size="15" class="spin" />
            <Sparkles v-else :size="15" />
            {{ isJsonPrompt ? '生成并复制 JSON' : '生成并复制提示词' }}
          </button>
          <button
            v-else
            type="button"
            class="expr-primary"
            :disabled="!canGenerate"
            @click="generateImage"
          >
            <Loader2 v-if="busy" :size="15" class="spin" />
            <Sparkles v-else :size="15" />
            {{ busy ? '生成中…' : activeKind === 'stylized-2d' ? '生成风格化 2D' : '生成 3D 效果图' }}
          </button>
          <button v-if="isPromptPack" type="button" class="expr-secondary" @click="savePromptJob">
            <Layers3 :size="14" />仅保存到项目历史
          </button>
          <button v-if="isRenderKind && sourceType === 'upload'" type="button" class="expr-secondary" @click="chooseUpload">
            <ImageIcon :size="14" />{{ sourceDataUrl ? '更换输入图片' : '先选择输入图片' }}
          </button>
        </section>
      </template>
    </aside>
  </section>
</template>

<style scoped>
.expr-shell {
  flex: 1;
  min-height: 0;
  display: block;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.expr-shell > .prompt-studio {
  height: 100%;
}

.expr-shell > .expr-rail {
  display: none;
}

.expr-rail,
.expr-inspector {
  min-height: 0;
  background: var(--color-surface);
}

.expr-rail {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-border);
}

.expr-rail-head {
  padding: 16px 14px 13px;
  border-bottom: 1px solid var(--color-border);
}

.expr-rail-head span,
.expr-main-head span,
.expr-canvas-card header span {
  display: block;
  color: var(--color-text-tertiary);
  font: 10px/1.2 var(--font-mono);
  letter-spacing: 0.08em;
}

.expr-rail-head strong,
.expr-rail-head small {
  display: block;
}

.expr-rail-head strong {
  margin-top: 4px;
  font-size: 15px;
}

.expr-rail-head small {
  margin-top: 4px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.4;
}

.expr-kinds {
  display: grid;
  gap: 5px;
  padding: 10px;
}

.expr-kinds button {
  min-height: 64px;
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) 14px;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.expr-kinds button:hover {
  background: var(--color-surface-hover);
}

.expr-kinds button.active {
  border-color: color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  color: var(--color-text);
  background: var(--color-primary-soft);
}

.expr-kind-icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 7px;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.expr-kinds button.active .expr-kind-icon {
  color: var(--color-primary);
  background: var(--color-surface);
}

.expr-kinds strong,
.expr-kinds small {
  display: block;
}

.expr-kinds strong {
  font-size: 12px;
}

.expr-kinds small {
  margin-top: 2px;
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.35;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.expr-history {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 0 8px 10px;
  border-top: 1px solid var(--color-border);
  overflow: hidden;
}

.expr-history > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 4px 8px;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.expr-history > header span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.expr-history > header small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
}

.expr-history-empty {
  padding: 12px 8px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.6;
}

.expr-history-item {
  width: 100%;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 7px;
  align-items: center;
  gap: 7px;
  padding: 8px 5px;
  border: 0;
  border-radius: 7px;
  color: inherit;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.expr-history-item:hover {
  background: var(--color-surface-hover);
}

.expr-history-icon {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.expr-history-item strong,
.expr-history-item small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.expr-history-item strong {
  font-size: 11px;
  font-weight: 600;
}

.expr-history-item small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.expr-history-item i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
}

.expr-history-item i.done { background: var(--color-success); }
.expr-history-item i.failed { background: var(--color-danger); }
.expr-history-item i.running,
.expr-history-item i.queued { background: var(--color-warning); }

.expr-main {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 18px;
  gap: 14px;
  overflow: hidden;
}

.expr-main-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.expr-main-head h1 {
  margin: 4px 0 0;
  font-size: 20px;
  line-height: 1.2;
}

.expr-version-lock {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 10px;
  white-space: nowrap;
}

.expr-pair {
  min-height: 0;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}

.expr-canvas-card {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}

.expr-canvas-card > header {
  flex: none;
  min-height: 50px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  border-bottom: 1px solid var(--color-border);
}

.expr-canvas-card header strong {
  display: block;
  margin-top: 3px;
  font-size: 12px;
}

.expr-canvas-card header small {
  max-width: 52%;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.expr-svg-preview,
.expr-image-preview {
  min-height: 0;
  flex: 1;
  display: grid;
  place-items: center;
  padding: 14px;
  overflow: hidden;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--color-border) 34%, transparent) 1px, transparent 1px),
    linear-gradient(color-mix(in srgb, var(--color-border) 34%, transparent) 1px, transparent 1px),
    var(--color-bg);
  background-size: 24px 24px;
}

.expr-svg-preview :deep(svg) {
  width: 100%;
  height: 100%;
  max-height: 58vh;
  object-fit: contain;
  border-radius: 4px;
  background: var(--color-surface);
  box-shadow: 0 8px 30px rgb(0 0 0 / 12%);
}

.expr-image-preview img {
  width: 100%;
  height: 100%;
  max-height: 58vh;
  object-fit: contain;
  border-radius: 5px;
  background: var(--color-surface);
  box-shadow: 0 8px 30px rgb(0 0 0 / 12%);
}

.expr-preview-empty {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  color: var(--color-text-tertiary);
  text-align: center;
}

.expr-preview-empty strong {
  margin-top: 10px;
  color: var(--color-text-secondary);
  font-size: 13px;
}

.expr-preview-empty span {
  max-width: 260px;
  margin-top: 5px;
  font-size: 11px;
  line-height: 1.55;
}

.expr-prompt-result {
  min-height: 0;
  flex: 1;
  padding: 24px;
  overflow: auto;
  color: var(--color-text-secondary);
}

.expr-prompt-result strong {
  display: block;
  margin-top: 10px;
  color: var(--color-text);
  font-size: 14px;
}

.expr-prompt-result p {
  margin: 12px 0 0;
  white-space: pre-wrap;
  font-size: 11px;
  line-height: 1.75;
}

.expr-json-block {
  margin: 12px 0 0;
  padding: 12px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font: 10px/1.65 var(--font-mono);
  white-space: pre-wrap;
  word-break: break-word;
}

.expr-main-foot {
  flex: none;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.expr-main-foot button,
.expr-copy-row button,
.expr-action-grid button,
.expr-secondary {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 11px;
  cursor: pointer;
}

.expr-main-foot button:hover,
.expr-copy-row button:hover,
.expr-action-grid button:hover,
.expr-secondary:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.expr-success {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-success);
}

.expr-inspector {
  overflow-y: auto;
  border-left: 1px solid var(--color-border);
}

.expr-section {
  padding: 14px;
  border-bottom: 1px solid var(--color-border);
}

.expr-section > header {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 11px;
}

.expr-section > header > span {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: 5px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font: 10px/1 var(--font-mono);
}

.expr-section > header strong {
  font-size: 12px;
}

.expr-section > header small {
  margin-left: auto;
  color: var(--color-text-tertiary);
  font: 10px/1 var(--font-mono);
}

.expr-option-grid {
  display: grid;
  gap: 6px;
}

.expr-option-grid.two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.expr-option-grid button,
.expr-fidelity button {
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.expr-option-grid button.active,
.expr-fidelity button.active {
  border-color: var(--color-primary);
  color: var(--color-text);
  background: var(--color-primary-soft);
}

.expr-option-grid strong,
.expr-option-grid small,
.expr-fidelity strong,
.expr-fidelity small {
  display: block;
}

.expr-option-grid strong,
.expr-fidelity strong {
  font-size: 11px;
}

.expr-option-grid small,
.expr-fidelity small {
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.35;
}

.expr-field {
  display: block;
  margin-top: 11px;
}

.expr-field > span,
.expr-inline-fields label > span {
  display: block;
  margin-bottom: 5px;
  color: var(--color-text-secondary);
  font-size: 10px;
  font-weight: 600;
}

.expr-field-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
}

.expr-field-label > span {
  color: var(--color-text-secondary);
  font-size: 10px;
  font-weight: 600;
}

.expr-field-label button {
  min-height: 24px;
  padding: 0 7px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: 6px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 10px;
  cursor: pointer;
}

.expr-field > small {
  display: block;
  margin-top: 5px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.45;
}

.expr-field select,
.expr-field input,
.expr-field textarea,
.expr-inline-fields select,
.expr-prompt-box {
  width: 100%;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text);
  background: var(--color-bg);
  font: inherit;
  font-size: 11px;
  outline: none;
}

.expr-field select,
.expr-field input,
.expr-inline-fields select {
  height: 32px;
  padding: 0 8px;
}

.expr-field textarea,
.expr-prompt-box {
  padding: 8px 9px;
  line-height: 1.55;
  resize: vertical;
}

.expr-field select:focus,
.expr-field input:focus,
.expr-field textarea:focus,
.expr-inline-fields select:focus,
.expr-prompt-box:focus {
  border-color: var(--color-primary);
}

.expr-source-switch,
.expr-domain-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-bg);
}

.expr-source-switch {
  margin-bottom: 8px;
}

.expr-source-switch button,
.expr-domain-switch button {
  min-height: 26px;
  flex: 1;
  padding: 0 7px;
  border: 0;
  border-radius: 5px;
  color: var(--color-text-tertiary);
  background: transparent;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}

.expr-source-switch button.active,
.expr-domain-switch button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 1px 4px rgb(0 0 0 / 10%);
  font-weight: 700;
}

.expr-domain-switch {
  margin-top: 10px;
}

.expr-upload {
  width: 100%;
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed color-mix(in srgb, var(--color-primary) 45%, var(--color-border));
  border-radius: 7px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 11px;
  cursor: pointer;
}

.expr-file-input {
  display: none;
}

.expr-inline-fields {
  display: grid;
  gap: 7px;
  margin-top: 9px;
}

.expr-inline-fields.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.expr-inline-fields.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.expr-inline-fields label { min-width: 0; }

.expr-style-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.expr-style-list button {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 10px;
  cursor: pointer;
}

.expr-style-list button.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.expr-fidelity {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  margin-top: 10px;
}

.expr-lock-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 8px;
}

.expr-lock-row label {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 10px;
}

.expr-lock-row label.locked {
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 32%, var(--color-border));
  background: var(--color-primary-soft);
}

.expr-lock-row input {
  width: 11px;
  height: 11px;
  margin: 0;
  accent-color: var(--color-primary);
}

.expr-fidelity-hint,
.expr-direct-note {
  margin: 8px 0 0;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.expr-prompt-box {
  min-height: 190px;
  max-height: 36vh;
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.65;
  background: var(--color-surface);
  resize: vertical;
}

.expr-prompt-box.is-json {
  min-height: 250px;
  border-color: color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  background: color-mix(in srgb, var(--color-bg) 88%, var(--color-primary-soft));
}

.expr-prompt-box.is-invalid {
  border-color: var(--color-danger);
}

.expr-json-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  color: var(--color-success);
  font-size: 10px;
  line-height: 1.45;
}

.expr-json-meta span.is-error {
  color: var(--color-danger);
}

.expr-json-meta button {
  flex: none;
  min-height: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 10px;
  cursor: pointer;
}

.expr-json-meta button:disabled {
  cursor: default;
  opacity: 0.42;
}

.expr-copy-row,
.expr-action-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 8px;
}

.expr-run-section {
  display: grid;
  gap: 7px;
  padding: 14px;
}

.expr-primary {
  min-height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 0;
  border-radius: 8px;
  color: #fff;
  background: var(--color-primary);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.expr-primary:hover:not(:disabled) {
  background: var(--color-primary-dark);
}

.expr-primary:disabled {
  cursor: default;
  opacity: 0.48;
}

.expr-action-grid + .expr-primary,
.expr-primary + .expr-secondary {
  margin-top: 7px;
}

.expr-section > .expr-primary,
.expr-section > .expr-secondary {
  width: 100%;
  margin-top: 7px;
}

.expr-info-list {
  display: grid;
  gap: 5px;
  margin-bottom: 11px;
}

.expr-info-list div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 7px;
  border-radius: 6px;
  background: var(--color-bg);
  font-size: 10px;
}

.expr-info-list span {
  color: var(--color-text-tertiary);
}

.expr-info-list strong {
  overflow: hidden;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin {
  animation: expr-spin 0.9s linear infinite;
}

@keyframes expr-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 1180px) {
  .expr-main {
    overflow-y: auto;
  }
  .expr-pair {
    flex: none;
    grid-template-columns: minmax(0, 1fr);
  }
  .expr-canvas-card {
    min-height: 360px;
  }
}

@media (max-width: 900px) {
  .expr-shell {
    display: block;
    overflow-y: auto;
  }
  .expr-rail {
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }
  .expr-kinds {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .expr-history {
    max-height: 150px;
  }
  .expr-main {
    min-height: 520px;
  }
  .expr-pair {
    grid-template-columns: minmax(0, 1fr);
  }
  .expr-inspector {
    border-top: 1px solid var(--color-border);
    border-left: 0;
    overflow: visible;
  }
}

@media (max-width: 560px) {
  .expr-main {
    padding: 12px;
  }
  .expr-main-head {
    display: block;
  }
  .expr-version-lock {
    margin-top: 8px;
    white-space: normal;
  }
  .expr-inline-fields.three {
    grid-template-columns: minmax(0, 1fr);
  }
  .expr-fidelity {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
