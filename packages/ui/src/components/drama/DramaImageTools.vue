<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Eraser, ImageMinus, Layers, LoaderCircle } from 'lucide-vue-next';
import {
  DRAMA_IMAGE_OPERATION_LABEL,
  type DramaImageDerivation,
  type DramaImageOperation,
  type DramaImageProcessModel,
  type DramaMediaReference,
  type DramaProject,
  type DramaReferenceRole,
  type DramaShot,
} from '@yan-zhi/shared';
import { API_BASE, withMediaAuthQuery } from '../../api/client';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import DramaRegionPicker from './DramaRegionPicker.vue';
import VoiceInputButton from '../common/VoiceInputButton.vue';

const props = defineProps<{
  project: DramaProject;
  shot: DramaShot;
  libtv: DramaLibtvChannel;
}>();
const emit = defineEmits<{
  (event: 'derived', payload: { derivation: DramaImageDerivation; reference?: DramaMediaReference }): void;
  (event: 'notify', message: string): void;
}>();

const models = ref<DramaImageProcessModel[]>([]);
const modelId = ref('');
const sourceKey = ref('');
const manualSourceFile = ref('');
const operation = ref<DramaImageOperation>('remove-background');
const referenceRole = ref<DramaReferenceRole>('scene');
const addReference = ref(true);
const rightsConfirmed = ref(false);
const region = ref({ x: 0.35, y: 0.35, width: 0.3, height: 0.3 });
const prompt = ref('');
const busy = ref(false);

const sourceOptions = computed(() => {
  const out: Array<{ key: string; label: string; file: string }> = [];
  for (const item of props.shot.references || []) {
    if (item.file) out.push({ key: `ref:${item.id}`, label: `${item.label} · ${item.role}`, file: item.file });
  }
  for (const item of props.shot.renderReferences || []) {
    if (item.file) out.push({ key: `render:${item.id}`, label: `${item.kind === 'still' ? '演播帧' : '转台预演'} · ${item.id}`, file: item.file });
  }
  return out;
});

const sourceFile = computed(() => {
  if (sourceKey.value) {
    return sourceOptions.value.find((item) => item.key === sourceKey.value)?.file || '';
  }
  return manualSourceFile.value.trim();
});
const needsModel = computed(() => operation.value !== 'erase-region' && operation.value !== 'ai-region-edit');
const sourcePreviewUrl = computed(() => (sourceFile.value ? previewUrl(sourceFile.value) : ''));
const recent = computed(() => (props.project.imageDerivations || [])
  .filter((item) => !item.shotId || item.shotId === props.shot.id)
  .slice(-4)
  .reverse());

watch(sourceOptions, (items) => {
  if (!sourceKey.value && items[0]) sourceKey.value = items[0].key;
}, { immediate: true });

async function loadModels(): Promise<void> {
  try {
    const result = await props.libtv.callDramaProject<{ models?: DramaImageProcessModel[] }>({
      op: 'image_process_models',
    });
    models.value = result.models || [];
    const installed = models.value.find((item) => item.installed);
    if (!modelId.value) modelId.value = installed?.id || models.value[0]?.id || '';
  } catch (error) {
    emit('notify', `读取图片处理模型失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function previewUrl(file: string): string {
  return withMediaAuthQuery(`${API_BASE}/drama/image?path=${encodeURIComponent(file)}`);
}

function appendPrompt(text: string): void {
  const next = String(text || '').trim();
  if (!next) return;
  prompt.value = prompt.value.trim() ? `${prompt.value.trim()} ${next}` : next;
}

async function process(): Promise<void> {
  if (busy.value) return;
  if (!sourceFile.value) {
    emit('notify', '先选择一张镜头参考图或演播帧');
    return;
  }
  if ((operation.value === 'erase-region' || operation.value === 'ai-region-edit') && !rightsConfirmed.value) {
    emit('notify', '局部修复 / AI 重绘前请确认你拥有处理该素材的权利');
    return;
  }
  if (operation.value === 'ai-region-edit' && !prompt.value.trim()) {
    emit('notify', 'AI 局部重绘需要填写修改要求，可直接按住空格说话');
    return;
  }
  busy.value = true;
  try {
    const selectedSource = sourceOptions.value.find((item) => item.key === sourceKey.value);
    const result = await props.libtv.callDramaProject<{
      derivation: DramaImageDerivation;
      reference?: DramaMediaReference;
    }>({
      op: 'image_process',
      projectId: props.project.id,
      shotId: props.shot.id,
      sourceFile: sourceFile.value,
      ...(selectedSource?.key.startsWith('ref:')
        ? { sourceReferenceId: selectedSource.key.slice(4) }
        : {}),
      operation: operation.value,
      ...(needsModel.value && modelId.value ? { modelId: modelId.value } : {}),
      ...(operation.value === 'erase-region' ? { region: region.value } : {}),
      ...(operation.value === 'ai-region-edit' ? { region: region.value, prompt: prompt.value.trim() } : {}),
      rightsConfirmed: rightsConfirmed.value,
      ...(addReference.value ? { referenceRole: referenceRole.value } : {}),
    });
    emit('derived', { derivation: result.derivation, ...(result.reference ? { reference: result.reference } : {}) });
    emit('notify', `${DRAMA_IMAGE_OPERATION_LABEL[operation.value]}完成，原图保持不变`);
  } catch (error) {
    emit('notify', `图片处理失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void loadModels();
});
</script>

<template>
  <section class="dit" aria-label="图片处理">
    <header class="dit-head">
      <span><Layers :size="12" />图片处理</span>
      <small>非破坏式派生</small>
    </header>
    <div class="dit-grid">
      <label class="dit-wide">
        <span>源图</span>
        <select v-if="sourceOptions.length" v-model="sourceKey">
          <option v-for="item in sourceOptions" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
        <input v-else v-model="manualSourceFile" placeholder="本机图片绝对路径" />
      </label>
      <label>
        <span>操作</span>
        <select v-model="operation">
          <option value="remove-background">去背景</option>
          <option value="erase-region">局部修复</option>
          <option value="layer-separation">图层分离</option>
          <option value="ai-region-edit">AI 局部重绘</option>
        </select>
      </label>
      <label v-if="needsModel">
        <span>模型</span>
        <select v-model="modelId">
          <option v-for="model in models" :key="model.id" :value="model.id">
            {{ model.label }}{{ model.installed ? '' : '（未安装）' }}
          </option>
        </select>
      </label>
    </div>
    <DramaRegionPicker
      v-if="(operation === 'erase-region' || operation === 'ai-region-edit') && sourcePreviewUrl"
      :src="sourcePreviewUrl"
      :model-value="region"
      @update:model-value="region = $event"
    />
    <div v-if="operation === 'erase-region' || operation === 'ai-region-edit'" class="dit-region">
      <label><span>X</span><input v-model.number="region.x" type="number" min="0" max="1" step="0.01" /></label>
      <label><span>Y</span><input v-model.number="region.y" type="number" min="0" max="1" step="0.01" /></label>
      <label><span>宽</span><input v-model.number="region.width" type="number" min="0.01" max="1" step="0.01" /></label>
      <label><span>高</span><input v-model.number="region.height" type="number" min="0.01" max="1" step="0.01" /></label>
    </div>
    <div v-if="operation === 'ai-region-edit'" class="dit-prompt">
      <div class="dit-prompt-head">
        <span>修改要求</span>
        <VoiceInputButton :hold-key="operation === 'ai-region-edit' ? 'Space' : ''" @text="appendPrompt" />
      </div>
      <textarea
        v-model="prompt"
        rows="2"
        placeholder="例：把头发换成锡纸烫，其他区域保持不变"
      />
      <small>只把圈选区域交给生图模型重绘，再按羽化蒙版贴回原图；效果取决于后台生图模型。</small>
    </div>
    <div class="dit-options">
      <label><input v-model="addReference" type="checkbox" />加入镜头参考</label>
      <select v-if="addReference" v-model="referenceRole" aria-label="参考角色">
        <option value="scene">场景</option>
        <option value="prop">道具</option>
        <option value="character-identity">角色身份</option>
        <option value="first-frame">首帧</option>
      </select>
      <label class="dit-rights"><input v-model="rightsConfirmed" type="checkbox" />我有权处理此素材</label>
    </div>
    <button type="button" class="dit-run" :disabled="busy || !sourceFile" @click="process">
      <LoaderCircle v-if="busy" :size="12" class="dit-spin" />
      <Eraser v-else-if="operation === 'erase-region'" :size="12" />
      <ImageMinus v-else :size="12" />
      {{ busy ? '处理中…' : '开始处理' }}
    </button>
    <div v-if="recent.length" class="dit-recent">
      <article v-for="item in recent" :key="item.id">
        <img :src="previewUrl(item.derivedFiles[0]?.file || '')" :alt="DRAMA_IMAGE_OPERATION_LABEL[item.operation]" />
        <span>{{ DRAMA_IMAGE_OPERATION_LABEL[item.operation] }} · {{ item.derivedFiles.length }} 层</span>
      </article>
    </div>
  </section>
</template>

<style scoped>
.dit {
  display: grid;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}
.dit-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dit-head span { display: inline-flex; align-items: center; gap: 5px; color: var(--color-primary); font-size: 11px; font-weight: 700; }
.dit-head small { color: var(--color-text-tertiary); font-size: 9px; }
.dit-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.dit-grid label, .dit-region label { display: grid; gap: 3px; min-width: 0; }
.dit-grid label > span, .dit-region label > span { color: var(--color-text-tertiary); font-size: 9px; }
.dit-wide { grid-column: 1 / -1; }
.dit select, .dit input:not([type="checkbox"]) {
  width: 100%; min-width: 0; height: 27px; padding: 0 6px;
  border: 1px solid var(--color-border); border-radius: 5px;
  background: var(--color-surface); color: var(--color-text); font: inherit; font-size: 10px;
}
.dit-region { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; }
.dit-prompt { display: grid; gap: 4px; }
.dit-prompt-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dit-prompt-head > span { color: var(--color-text-tertiary); font-size: 9px; }
.dit-prompt textarea {
  width: 100%; min-width: 0; min-height: 52px; padding: 6px;
  border: 1px solid var(--color-border); border-radius: 5px;
  background: var(--color-surface); color: var(--color-text);
  font: inherit; font-size: 10px; resize: vertical;
}
.dit-prompt small { color: var(--color-text-tertiary); font-size: 9px; line-height: 1.4; }
.dit-options { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--color-text-secondary); font-size: 10px; }
.dit-options label { display: inline-flex; align-items: center; gap: 4px; }
.dit-options select { width: 90px; }
.dit-rights { color: var(--color-warning, var(--color-text-secondary)); }
.dit-run {
  min-height: 30px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  border: 1px solid var(--color-primary); border-radius: 6px; background: var(--color-primary); color: var(--viz-on-solid);
  font: inherit; font-size: 10.5px; font-weight: 650; cursor: pointer;
}
.dit-run:disabled { opacity: .5; cursor: not-allowed; }
.dit-spin { animation: dit-spin .8s linear infinite; }
@keyframes dit-spin { to { transform: rotate(360deg); } }
.dit-recent { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.dit-recent article { overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px; }
.dit-recent img { width: 100%; height: 68px; object-fit: cover; background: var(--color-bg); }
.dit-recent span { display: block; padding: 4px 5px; color: var(--color-text-secondary); font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
