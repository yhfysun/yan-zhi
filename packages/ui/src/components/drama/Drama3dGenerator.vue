<template>
  <Teleport to="body">
    <div v-if="open" class="d3g-backdrop" @mousedown.self="emit('close')">
      <section ref="panelRef" class="d3g-panel" role="dialog" aria-modal="true" aria-label="AI 3D 建模" tabindex="-1" @keydown.esc="emit('close')">
        <header class="d3g-head">
          <div>
            <span>{{ providerHeader }}</span>
            <h2>AI 3D 建模</h2>
            <p>{{ targetKind === 'character' ? '生成角色实体模型' : targetKind === 'prop' ? '生成可复用道具/场景模型' : '生成场景资产模型' }} · {{ targetName }}</p>
          </div>
          <button type="button" title="关闭" aria-label="关闭 AI 3D 建模" @click="emit('close')">
            <X :size="18" />
          </button>
        </header>

        <div class="d3g-grid">
          <form class="d3g-form" @submit.prevent="startGeneration">
            <section v-if="mode !== 'kernel' && config && !hasProviderToken" class="d3g-token">
              <div class="d3g-section-title">
                <KeyRound :size="15" />
                <strong>连接 {{ providerName }}</strong>
              </div>
              <label>
                <span>API Token</span>
                <input
                  v-model="tokenInput"
                  type="password"
                  autocomplete="off"
                  :placeholder="mode === 'text' ? 'msy_...' : 'r8_...'"
                  :aria-label="`${providerName} API Token`"
                />
              </label>
              <div class="d3g-token-actions">
                <button type="button" class="d3g-secondary" :disabled="savingToken || !tokenInput.trim()" @click="saveToken">
                  {{ savingToken ? '验证中…' : '保存并连接' }}
                </button>
                <a :href="tokenHelpUrl" target="_blank" rel="noreferrer">获取 Token</a>
              </div>
              <p>Token 使用本机 AES-256-GCM 加密保存，不会回显到前端。</p>
            </section>

            <section>
              <div class="d3g-section-title">
                <Sparkles :size="15" />
                <strong>生成方式</strong>
              </div>
              <div class="d3g-segment" role="radiogroup" aria-label="生成方式">
                <button type="button" :class="{ active: mode === 'text' }" @click="mode = 'text'">
                  <Type :size="14" /> 文字生成
                </button>
                <button type="button" :class="{ active: mode === 'image' }" @click="mode = 'image'">
                  <ImageIcon :size="14" /> 参考图生成
                </button>
                <!-- 第三条通道：几何内核本地生成（免费、毫秒级、尺寸精确） -->
                <button type="button" :class="{ active: mode === 'kernel' }" @click="mode = 'kernel'">
                  <Box :size="14" /> 参数化（本地）
                </button>
              </div>
            </section>

            <!-- 参数化通道：不需要 Token、不发服务端任务，本机直接出 GLB -->
            <section v-if="mode === 'kernel'" class="d3g-kernel">
              <div class="d3g-section-title">
                <Box :size="15" />
                <strong>参数化道具</strong>
              </div>
              <div class="d3g-kernel-presets">
                <button
                  v-for="preset in kernelPropPresets"
                  :key="preset.id"
                  type="button"
                  :class="{ active: kernelPresetId === preset.id }"
                  @click="kernelPresetId = preset.id"
                >
                  {{ preset.label }}
                </button>
              </div>
              <label class="d3g-field">
                <span>或自己写 YGeo-Pipe 脚本（留空则用所选预设）</span>
                <textarea v-model="kernelScript" rows="7" placeholder="units(&quot;m&quot;)&#10;crate = box(0.8, 0.6, 0.5) | shell(0.03, open=top)" />
              </label>
              <p>
                内核只做参数化特征（孔 / 倒角 / 圆角 / 抽壳），不做通用布尔，也不做 B-Rep/STEP；
                角色与有机形体请用文字生成或参考图生成。
              </p>
            </section>

            <label v-if="mode === 'text'" class="d3g-field">
              <span>主体描述</span>
              <textarea v-model="prompt" rows="7" placeholder="描述角色或场景的外观、结构、材质和风格" />
            </label>

            <section v-else-if="mode === 'image'" class="d3g-reference">
              <div class="d3g-section-title">
                <ImagePlus :size="15" />
                <strong>参考图</strong>
              </div>
              <button type="button" class="d3g-upload" @click="referenceInput?.click()">
                <img v-if="referenceDataUrl" :src="referenceDataUrl" alt="参考图预览" />
                <template v-else>
                  <Upload :size="22" />
                  <span>选择 PNG / JPG / WEBP</span>
                </template>
              </button>
              <input ref="referenceInput" class="d3g-hidden" type="file" accept="image/png,image/jpeg,image/webp" @change="pickReference" />
              <p>会自动压缩到 256KB 以内再提交，避免上传失败。</p>
            </section>

            <section v-if="mode !== 'kernel'">
              <div class="d3g-section-title">
                <Gem :size="15" />
                <strong>模型质量</strong>
              </div>
              <div class="d3g-quality" role="radiogroup" aria-label="模型质量">
                <button type="button" :class="{ active: quality === 'standard' }" @click="quality = 'standard'">
                  <strong>标准</strong>
                  <small>{{ mode === 'text' ? '标准几何 · 2K 贴图' : '1024 纹理 · 约 28 秒起' }}</small>
                </button>
                <button type="button" :class="{ active: quality === 'high' }" @click="quality = 'high'">
                  <strong>高清</strong>
                  <small>{{ mode === 'text' ? '2K 几何 · 4K 贴图' : '2048 纹理 · 更高细节' }}</small>
                </button>
              </div>
            </section>

            <p v-if="mode !== 'kernel'" class="d3g-privacy">
              开始生成后，主体描述或参考图会发送至 {{ providerName }}，用于本次 3D 推理。费用以服务商账单为准。
            </p>
            <p v-else class="d3g-privacy">
              本机生成，不联网、不计费。产物只表达几何事实，不含公差、工艺与结构复核。
            </p>

            <div class="d3g-submit">
              <button type="submit" class="d3g-primary" :disabled="!canStart">
                <Box :size="16" />
                {{ busy ? '生成中…' : mode === 'kernel' ? '本机生成 3D 模型' : '开始生成 3D 模型' }}
              </button>
              <button v-if="busy" type="button" class="d3g-danger" :disabled="canceling" @click="cancelJob">
                {{ canceling ? '正在终止…' : '终止任务' }}
              </button>
            </div>
            <p v-if="formError" class="d3g-error" role="alert">{{ formError }}</p>
          </form>

          <section class="d3g-status" aria-live="polite">
            <div class="d3g-preview">
              <img v-if="referencePreviewUrl" :src="referencePreviewUrl" alt="当前 AI 参考图" />
              <div v-else-if="appliedAsset" class="d3g-success">
                <CircleCheck :size="38" />
                <strong>真实 GLB 已生成</strong>
                <span>{{ appliedAsset.name }}</span>
              </div>
              <div v-else class="d3g-empty">
                <Box :size="42" />
                <strong>等待生成任务</strong>
                <span>任务完成后会自动下载并绑定模型</span>
              </div>
            </div>

            <div v-if="job" class="d3g-job">
              <div class="d3g-job-head">
                <div>
                  <span>{{ job.provider }} · {{ job.model }}</span>
                  <strong>{{ stageLabel }}</strong>
                </div>
                <b>{{ Math.round(job.progress || 0) }}%</b>
              </div>
              <div class="d3g-progress" role="progressbar" :aria-valuenow="job.progress" aria-valuemin="0" aria-valuemax="100">
                <i :style="{ width: `${Math.max(0, Math.min(100, job.progress || 0))}%` }" />
              </div>
              <ol class="d3g-steps">
                <li :class="{ active: job.stage === 'reference', done: job.referenceReady }">
                  <span>01</span>{{ job.provider === 'meshy' ? '几何白模' : '参考图' }}
                </li>
                <li :class="{ active: job.stage === 'mesh', done: job.stage === 'download' || job.stage === 'done' }">
                  <span>02</span>{{ job.provider === 'meshy' ? '贴图细化' : '图生 3D' }}
                </li>
                <li :class="{ active: job.stage === 'download', done: job.stage === 'done' }">
                  <span>03</span>下载并导入
                </li>
              </ol>
              <p v-if="job.logs" class="d3g-log">{{ job.logs }}</p>
              <p v-if="job.error" class="d3g-error">{{ job.error }}</p>
              <button
                v-if="job.status === 'succeeded' && !appliedAsset"
                type="button"
                class="d3g-secondary"
                @click="applyGeneratedModel"
              >
                重新导入生成模型
              </button>
            </div>

            <div v-if="appliedAsset" class="d3g-actions">
              <button type="button" class="d3g-primary" @click="finish">
                <Check :size="15" /> 应用到当前资产
              </button>
            </div>
          </section>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  Box, Check, CircleCheck, Gem, Image as ImageIcon, ImagePlus, KeyRound, Sparkles, Type, Upload, X,
} from 'lucide-vue-next';
import type { Drama3dConfig, Drama3dJob, Drama3dMode, Drama3dQuality, Drama3dTargetKind } from '@yan-zhi/shared';
import { API_BASE, api, buildRequestHeaders, withMediaAuthQuery } from '../../api/client';
import { downscaleImageBase64 } from '../../utils/image-compress';
import { importDrama3dFile, putDrama3dBlob } from './drama3dAssets';
import { DRAMA_KERNEL_PROP_PRESETS as kernelPropPresets, findDramaKernelProp } from './dramaKernelProps';
import { buildDramaKernelProp, buildDramaKernelPropFromScript } from '@yan-zhi/shared';

/**
 * 生成方式：服务端两条（文字 / 参考图）+ 本机一条（参数化）。
 *
 * ★ 'kernel' 只存在于前端：它不发服务端任务、不需要 Token。
 *   服务端的 Drama3dMode 仍然只有 text / image，不改契约。
 */
type GeneratorMode = Drama3dMode | 'kernel';

const props = defineProps<{
  open: boolean;
  projectId: string;
  targetKind: Drama3dTargetKind;
  targetId: string;
  targetName: string;
  defaultPrompt: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'generated', asset: { id: string; name: string; format: 'glb'; size: number }): void;
}>();

const panelRef = ref<HTMLElement | null>(null);
const referenceInput = ref<HTMLInputElement | null>(null);
const config = ref<Drama3dConfig | null>(null);
const tokenInput = ref('');
const savingToken = ref(false);
const mode = ref<GeneratorMode>('text');
const kernelPresetId = ref(kernelPropPresets[0]?.id ?? '');
const kernelScript = ref('');
const kernelBusy = ref(false);
const quality = ref<Drama3dQuality>('standard');
const prompt = ref('');
const referenceDataUrl = ref('');
const formError = ref('');
const job = ref<Drama3dJob | null>(null);
const appliedAsset = ref<{ id: string; name: string; format: 'glb'; size: number } | null>(null);
const canceling = ref(false);
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let applyingJobId = '';

const busy = computed(() => kernelBusy.value || (!!job.value && ['queued', 'running'].includes(job.value.status)));
const providerName = computed(() => mode.value === 'text' ? 'Meshy' : 'Replicate');
const hasProviderToken = computed(() => mode.value === 'text'
  ? !!config.value?.hasMeshyToken
  : !!config.value?.hasReplicateToken);
const tokenHelpUrl = computed(() => mode.value === 'text'
  ? 'https://www.meshy.ai/settings/api'
  : 'https://replicate.com/account/api-tokens');
const providerHeader = computed(() => {
  if (mode.value === 'kernel') return 'LOCAL · YGEO 内核';
  return mode.value === 'text' ? 'MESHY · MESHY 7.1' : 'REPLICATE · TRELLIS';
});
const canStart = computed(() => {
  if (busy.value || savingToken.value) return false;
  // 参数化通道本机跑，不需要 Token
  if (mode.value === 'kernel') return true;
  if (!hasProviderToken.value) return false;
  return mode.value === 'text' ? prompt.value.trim().length >= 6 : !!referenceDataUrl.value;
});
const stageLabel = computed(() => {
  const stage = job.value?.stage;
  if (stage === 'queued') return '任务排队中';
  if (stage === 'reference') return job.value?.provider === 'meshy' ? '正在生成几何白模' : '正在生成参考图';
  if (stage === 'mesh') return job.value?.provider === 'meshy' ? '正在贴图细化' : '正在生成 3D 网格';
  if (stage === 'download') return '正在下载并校验 GLB';
  if (stage === 'done') return '生成完成';
  if (stage === 'failed') return '生成失败';
  if (stage === 'canceled') return '任务已终止';
  return '等待开始';
});
const referencePreviewUrl = computed(() => {
  if (referenceDataUrl.value) return referenceDataUrl.value;
  if (!job.value?.referenceReady) return '';
  return `${API_BASE}/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.value.id)}/reference${withMediaAuthQuery('')}`;
});

function storageKey(): string {
  return `yz:drama3d:job:${props.targetKind}:${props.targetId}`;
}

function clearTimer(): void {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll(): void {
  clearTimer();
  if (!busy.value || !job.value) return;
  pollTimer = setTimeout(() => void refreshJob(), 2200);
}

async function loadConfig(): Promise<void> {
  try {
    const result = await api.get<Drama3dConfig>('/plugin/clip-mode/3d/config');
    if ('data' in result) config.value = result.data;
    else formError.value = result.error;
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '3D 服务配置读取失败';
  }
}

async function saveToken(): Promise<void> {
  savingToken.value = true;
  formError.value = '';
  try {
    const result = await api.put<Drama3dConfig>('/plugin/clip-mode/3d/config', {
      provider: mode.value === 'text' ? 'meshy' : 'replicate',
      apiToken: tokenInput.value.trim(),
    });
    if ('error' in result) throw new Error(result.error);
    config.value = result.data;
    tokenInput.value = '';
  } catch (error) {
    formError.value = error instanceof Error ? error.message : 'Token 保存失败';
  } finally {
    savingToken.value = false;
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('参考图读取失败'));
    reader.readAsDataURL(file);
  });
}

async function pickReference(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  formError.value = '';
  try {
    const raw = await readAsBase64(file);
    const compressed = await downscaleImageBase64(raw, file.type || 'image/jpeg', {
      maxEdge: 1024,
      maxBytes: 220 * 1024,
      qualitySteps: [0.78, 0.62, 0.48],
    });
    if (compressed.resultBytes > 240 * 1024) throw new Error('参考图压缩后仍超过 240KB，请换更小的图片');
    referenceDataUrl.value = `data:${compressed.mime};base64,${compressed.base64}`;
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '参考图处理失败';
  }
}

async function startGeneration(): Promise<void> {
  if (!canStart.value) return;
  formError.value = '';
  appliedAsset.value = null;
  if (mode.value === 'kernel') {
    await startKernelGeneration();
    return;
  }
  try {
    const result = await api.post<{ job: Drama3dJob }>('/plugin/clip-mode/3d/jobs', {
      projectId: props.projectId,
      targetKind: props.targetKind,
      targetId: props.targetId,
      targetName: props.targetName,
      mode: mode.value,
      quality: quality.value,
      prompt: prompt.value.trim(),
      ...(mode.value === 'image' ? { sourceImageDataUrl: referenceDataUrl.value } : {}),
    });
    if ('error' in result) throw new Error(result.error);
    job.value = result.data.job;
    localStorage.setItem(storageKey(), job.value.id);
    schedulePoll();
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '3D 任务创建失败';
  }
}

/**
 * 参数化通道：本机跑内核 → GLB → 进本机资产库 → 走与外部生成同一个 generated 事件。
 *
 * ★ 复用同一个出口：调用方（DramaSceneStudio）不需要区分模型来自内核还是外部生成。
 */
async function startKernelGeneration(): Promise<void> {
  kernelBusy.value = true;
  try {
    const script = kernelScript.value.trim();
    const preset = findDramaKernelProp(kernelPresetId.value);
    const label = script ? `${props.targetName || '参数化道具'}` : (preset?.label ?? '参数化道具');
    const asset = script
      ? buildDramaKernelPropFromScript(script, label)
      : preset
        ? buildDramaKernelProp(preset)
        : null;
    if (!asset) throw new Error('请选择预设或填写脚本');
    const record = await putDrama3dBlob(label, asset.glb, 'glb');
    appliedAsset.value = { id: record.id, name: record.name, format: 'glb', size: record.size };
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '参数化生成失败';
  } finally {
    kernelBusy.value = false;
  }
}

async function refreshJob(): Promise<void> {
  if (!job.value?.id) return;
  try {
    const result = await api.get<{ job: Drama3dJob }>(`/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.value.id)}`);
    if ('error' in result) {
      if (result.status === 404) {
        localStorage.removeItem(storageKey());
        job.value = null;
        clearTimer();
      }
      throw new Error(result.error);
    }
    job.value = result.data.job;
    if (job.value.status === 'succeeded') {
      await applyGeneratedModel();
      localStorage.removeItem(storageKey());
      clearTimer();
      return;
    }
    if (['failed', 'canceled'].includes(job.value.status)) {
      localStorage.removeItem(storageKey());
      clearTimer();
      return;
    }
    schedulePoll();
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '任务状态读取失败';
    schedulePoll();
  }
}

async function applyGeneratedModel(): Promise<void> {
  if (!job.value || appliedAsset.value || applyingJobId === job.value.id) return;
  applyingJobId = job.value.id;
  try {
    const response = await fetch(
      `${API_BASE}/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.value.id)}/file`,
      { headers: buildRequestHeaders() },
    );
    if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    const fileName = job.value.fileName || `${props.targetName}-${job.value.id}.glb`;
    const file = new File([blob], fileName, { type: 'model/gltf-binary' });
    const asset = await importDrama3dFile(file);
    appliedAsset.value = { id: asset.id, name: asset.name, format: 'glb', size: asset.size };
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '生成模型导入失败';
  } finally {
    applyingJobId = '';
  }
}

async function cancelJob(): Promise<void> {
  if (!job.value) return;
  canceling.value = true;
  formError.value = '';
  try {
    const result = await api.post(`/plugin/clip-mode/3d/jobs/${encodeURIComponent(job.value.id)}/cancel`);
    if ('error' in result) throw new Error(result.error);
    await refreshJob();
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '终止任务失败';
  } finally {
    canceling.value = false;
  }
}

function finish(): void {
  if (!appliedAsset.value) return;
  emit('generated', appliedAsset.value);
  emit('close');
}

async function resumeStoredJob(): Promise<void> {
  const id = localStorage.getItem(storageKey());
  if (!id) return;
  // ★ 服务端任务只有 text / image；kernel 通道不存在服务端任务
  const serverMode: Drama3dMode = mode.value === 'kernel' ? 'text' : mode.value;
  job.value = {
    id,
    projectId: props.projectId,
    targetKind: props.targetKind,
    targetId: props.targetId,
    targetName: props.targetName,
    mode: serverMode,
    quality: quality.value,
    prompt: prompt.value,
    status: 'running',
    stage: 'queued',
    progress: 1,
    provider: serverMode === 'text' ? 'meshy' : 'replicate',
    model: serverMode === 'text' ? 'meshy-7.1' : 'firtoz/trellis',
    createdAt: 0,
    updatedAt: 0,
  };
  await refreshJob();
}

watch(() => props.open, async (open) => {
  clearTimer();
  if (!open) return;
  mode.value = 'text';
  quality.value = 'standard';
  prompt.value = props.defaultPrompt;
  referenceDataUrl.value = '';
  kernelScript.value = '';
  kernelPresetId.value = kernelPropPresets[0]?.id ?? '';
  formError.value = '';
  appliedAsset.value = null;
  await loadConfig();
  await resumeStoredJob();
  await nextTick();
  panelRef.value?.focus();
}, { immediate: true });

watch(mode, () => {
  tokenInput.value = '';
  formError.value = '';
});

onBeforeUnmount(clearTimer);
</script>

<style scoped>
.d3g-kernel-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0 10px;
}

.d3g-kernel-presets button {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-blank);
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.d3g-kernel-presets button.active {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.d3g-backdrop {
  position: fixed;
  inset: 0;
  z-index: 6500;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--viz-scrim);
  backdrop-filter: blur(8px);
}

.d3g-panel {
  display: flex;
  width: min(940px, calc(100vw - 32px));
  max-height: min(820px, calc(100vh - 48px));
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--viz-line-accent);
  border-radius: 8px;
  outline: none;
  background: var(--el-bg-color-overlay);
  box-shadow: var(--viz-shadow-soft);
}

.d3g-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 18px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.d3g-head span {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.d3g-head h2 {
  margin: 3px 0 0;
  font-size: 20px;
  font-weight: 650;
}

.d3g-head p {
  margin: 4px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.d3g-head > button {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.d3g-grid {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: minmax(0, 1.06fr) minmax(300px, 0.94fr);
}

.d3g-form,
.d3g-status {
  min-height: 0;
  overflow: auto;
  padding: 16px 18px 20px;
}

.d3g-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  border-right: 1px solid var(--el-border-color-lighter);
}

.d3g-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
  color: var(--el-text-color-regular);
}

.d3g-section-title strong {
  font-size: 11px;
}

.d3g-token {
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-warning) 34%, var(--el-border-color));
  border-radius: 5px;
  background: color-mix(in srgb, var(--el-color-warning) 6%, var(--el-bg-color));
}

.d3g-token label,
.d3g-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.d3g-token label > span,
.d3g-field > span {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-weight: 600;
}

.d3g-token input,
.d3g-field textarea {
  width: 100%;
  padding: 8px 9px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
}

.d3g-field textarea {
  min-height: 132px;
  resize: vertical;
  line-height: 1.6;
}

.d3g-token input:focus,
.d3g-field textarea:focus {
  border-color: var(--el-color-primary);
}

.d3g-token-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.d3g-token-actions a {
  color: var(--el-color-primary);
  font-size: 10px;
  text-decoration: none;
}

.d3g-token p,
.d3g-reference p,
.d3g-privacy {
  margin: 7px 0 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  line-height: 1.55;
}

.d3g-segment,
.d3g-quality {
  display: grid;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-fill-color-lighter);
}

.d3g-segment {
  grid-template-columns: 1fr 1fr;
}

.d3g-quality {
  grid-template-columns: 1fr 1fr;
}

.d3g-segment button,
.d3g-quality button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.d3g-quality button {
  min-height: 52px;
  flex-direction: column;
  align-items: flex-start;
}

.d3g-quality button strong,
.d3g-quality button small {
  display: block;
}

.d3g-quality button strong {
  color: var(--el-text-color-primary);
  font-size: 11px;
}

.d3g-quality button small {
  margin-top: 2px;
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.d3g-segment button.active,
.d3g-quality button.active {
  border-color: color-mix(in srgb, var(--el-color-primary) 34%, var(--el-border-color));
  background: var(--el-bg-color);
  color: var(--el-color-primary);
}

.d3g-reference .d3g-upload {
  display: grid;
  width: 100%;
  min-height: 150px;
  place-items: center;
  gap: 7px;
  padding: 8px;
  overflow: hidden;
  border: 1px dashed var(--el-border-color);
  border-radius: 5px;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.d3g-upload img {
  width: 100%;
  height: 180px;
  max-height: 180px;
  object-fit: contain;
}

.d3g-hidden {
  display: none;
}

.d3g-submit,
.d3g-actions {
  display: flex;
  gap: 8px;
}

.d3g-primary,
.d3g-secondary,
.d3g-danger {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.d3g-primary {
  flex: 1;
  border-color: var(--el-color-primary);
  background: var(--el-color-primary);
  color: var(--viz-on-solid);
  font-weight: 600;
}

.d3g-danger {
  border-color: color-mix(in srgb, var(--el-color-danger) 46%, var(--el-border-color));
  color: var(--el-color-danger);
}

.d3g-primary:disabled,
.d3g-secondary:disabled,
.d3g-danger:disabled {
  cursor: not-allowed;
  opacity: 0.48;
}

.d3g-error {
  margin: 0;
  color: var(--el-color-danger);
  font-size: 10px;
  line-height: 1.5;
}

.d3g-status {
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--viz-radial), var(--viz-bg-raised);
}

.d3g-preview {
  position: relative;
  display: grid;
  min-height: 238px;
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--viz-line-strong);
  border-radius: 6px;
  background: var(--viz-bg-base);
}

.d3g-preview > img {
  width: 100%;
  height: 100%;
  max-height: 360px;
  object-fit: contain;
}

.d3g-empty,
.d3g-success {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 24px;
  color: var(--viz-text-tertiary);
  text-align: center;
}

.d3g-empty strong,
.d3g-success strong {
  color: var(--viz-text);
  font-size: 12px;
}

.d3g-empty span,
.d3g-success span {
  max-width: 230px;
  font-size: 9px;
  line-height: 1.5;
}

.d3g-success {
  color: var(--viz-success);
}

.d3g-job {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-bg-color);
}

.d3g-job-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.d3g-job-head span,
.d3g-job-head strong {
  display: block;
}

.d3g-job-head span {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.d3g-job-head strong {
  margin-top: 2px;
  font-size: 11px;
}

.d3g-job-head b {
  color: var(--el-color-primary);
  font-size: 13px;
}

.d3g-progress {
  height: 5px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--el-fill-color-dark);
}

.d3g-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--el-color-primary);
  transition: width 0.35s ease;
}

.d3g-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.d3g-steps li {
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.d3g-steps li span {
  display: block;
  margin-bottom: 3px;
  font-weight: 700;
}

.d3g-steps li.active {
  border-color: color-mix(in srgb, var(--el-color-primary) 44%, var(--el-border-color));
  color: var(--el-color-primary);
}

.d3g-steps li.done {
  color: var(--el-color-success);
}

.d3g-log {
  max-height: 84px;
  margin: 0;
  overflow: auto;
  color: var(--el-text-color-placeholder);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 8px;
  line-height: 1.45;
  white-space: pre-wrap;
}

.d3g-actions .d3g-primary {
  width: 100%;
}

@media (max-width: 760px) {
  .d3g-backdrop {
    padding: 0;
  }

  .d3g-panel {
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 0;
  }

  .d3g-grid {
    display: block;
    overflow: auto;
  }

  .d3g-form,
  .d3g-status {
    overflow: visible;
  }

  .d3g-form {
    border-right: 0;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .d3g-preview {
    min-height: 210px;
  }
}
</style>
