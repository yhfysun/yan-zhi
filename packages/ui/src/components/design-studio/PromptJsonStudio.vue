<template>
  <section class="prompt-studio" :class="{ 'is-simple': simple }" aria-label="固定模板 JSON 提示词工作台">
    <div class="ps-topbar">
      <nav class="ps-group-tabs" aria-label="提示词领域">
        <button
          v-for="group in config.groups"
          :key="group.key"
          type="button"
          :class="{ active: group.key === activeGroupKey }"
          :aria-pressed="group.key === activeGroupKey"
          @click="selectGroup(group.key)"
        >
          <span aria-hidden="true">{{ group.icon }}</span>
          {{ group.name }}
          <small>{{ group.presets.length }}</small>
        </button>
      </nav>
      <button type="button" class="ps-reset" title="重置当前预设" aria-label="重置当前预设" @click="resetValues">
        <RotateCcw :size="13" />重置预设
      </button>
      <button
        type="button"
        class="ps-mobile-options"
        aria-label="打开提示词选项"
        @click="mobileConfigOpen = true"
      >
        <SlidersHorizontal :size="14" />选项
      </button>
    </div>

    <div class="ps-preset-bar" role="tablist" aria-label="场景预设">
      <button
        v-for="preset in activeGroup.presets"
        :key="preset.key"
        type="button"
        role="tab"
        :aria-selected="preset.key === activePreset.key"
        :class="{ active: preset.key === activePreset.key }"
        @click="selectPreset(preset.key)"
      >
        {{ preset.name }}
      </button>
    </div>

    <div
      ref="workspaceRef"
      class="ps-workspace"
      :style="{ '--ps-json-width': `${jsonPanelWidth}px` }"
    >
      <button
        v-if="mobileConfigOpen"
        type="button"
        class="ps-config-backdrop"
        aria-label="关闭提示词选项"
        @click="mobileConfigOpen = false"
      />
      <div class="ps-config" :class="{ 'is-mobile-open': mobileConfigOpen }">
        <header class="ps-mobile-config-head">
          <div>
            <span>PROMPT OPTIONS</span>
            <strong>提示词选项</strong>
          </div>
          <div>
            <button type="button" title="重置当前预设" aria-label="重置当前预设" @click="resetValues">
              <RotateCcw :size="14" />
            </button>
            <button type="button" title="关闭选项" aria-label="关闭提示词选项" @click="mobileConfigOpen = false">
              <X :size="16" />
            </button>
          </div>
        </header>
        <section v-if="referenceImageDataUrl" class="ps-reference-card">
          <img :src="referenceImageDataUrl" :alt="referenceLabel" />
          <div>
            <span>当前参考图</span>
            <strong>{{ referenceLabel }}</strong>
            <small>生成时会随 JSON 提示词一起发送</small>
          </div>
        </section>
        <section v-else-if="previewItem && !simple" class="ps-preview-card">
          <div class="ps-preview-images">
            <figure v-if="previewItem.originalImage">
              <img :src="studioAsset(previewItem.originalImage)" :alt="`${activePreset.name}参考场景`" />
              <figcaption>参考场景</figcaption>
            </figure>
            <figure v-if="previewItem.resultImage">
              <img :src="studioAsset(previewItem.resultImage)" :alt="`${activePreset.name}提示词效果`" />
              <figcaption>目标效果</figcaption>
            </figure>
          </div>
        </section>

        <section
          v-for="(section, sectionKey) in displaySchema"
          :key="sectionKey"
          class="ps-section"
          :data-section="sectionKey"
        >
          <header>
            <span>{{ section.icon || '•' }}</span>
            <strong>{{ section.title }}</strong>
            <small>{{ fieldCount(section) }} 项</small>
          </header>
          <div class="ps-field-grid" :class="{ 'is-single-column': simple }">
            <article
              v-for="(field, fieldKey) in section.fields"
              :key="fieldKey"
              class="ps-field-card"
              :data-field="fieldKey"
              :data-type="field.type"
            >
              <div class="ps-field-head">
                <strong>{{ field.label }}</strong>
                <span class="ps-value-tag">{{ valueTag(fieldKey, field) }}</span>
              </div>
              <p v-if="field.description">{{ field.description }}</p>

              <label v-if="field.type === 'switch' || field.type === 'boolean'" class="ps-switch">
                <input v-model="values[fieldKey]" type="checkbox" />
                <span />
              </label>

              <input
                v-else-if="field.type === 'text'"
                v-model="values[fieldKey]"
                class="ps-text-input"
                type="text"
              />

              <select
                v-else-if="field.type === 'select'"
                v-model="values[fieldKey]"
                class="ps-select"
              >
                <template v-if="field.group && !Array.isArray(field.options)">
                  <optgroup
                    v-for="[groupName, items] in groupedOptions(field)"
                    :key="groupName"
                    :label="groupName"
                  >
                    <option v-for="option in items" :key="option.value" :value="option.value">
                      {{ option.label }}
                    </option>
                  </optgroup>
                </template>
                <template v-else>
                  <option v-for="option in flatOptions(field)" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </option>
                </template>
              </select>

              <div v-else-if="field.type === 'button-select'" class="ps-pills">
                <label
                  v-for="option in flatOptions(field)"
                  :key="option.value"
                  class="ps-pill"
                  :class="{ active: values[fieldKey] === option.value }"
                >
                  <input
                    type="radio"
                    :name="`ps-${activePreset.key}-${sectionKey}-${fieldKey}`"
                    :value="option.value"
                    :checked="values[fieldKey] === option.value"
                    @change="values[fieldKey] = option.value"
                  />
                  <span>{{ option.label }}</span>
                </label>
              </div>

              <div v-else-if="field.type === 'multi-select'" class="ps-pills">
                <label
                  v-for="option in flatOptions(field)"
                  :key="option.value"
                  class="ps-pill"
                  :class="{ active: selectedMulti(fieldKey).includes(option.value) }"
                >
                  <input
                    type="checkbox"
                    :value="option.value"
                    :checked="selectedMulti(fieldKey).includes(option.value)"
                    @change="onMultiChange(fieldKey, option.value, $event)"
                  />
                  <span>{{ option.label }}</span>
                </label>
              </div>
            </article>
          </div>
        </section>
      </div>

      <div
        class="ps-splitter"
        role="separator"
        aria-orientation="vertical"
        :aria-valuemin="panelMinWidth"
        :aria-valuemax="panelMaxWidth"
        :aria-valuenow="jsonPanelWidth"
        tabindex="0"
        title="拖动调整 JSON 面板宽度（双击重置）"
        @mousedown="startPanelDrag"
        @dblclick="resetJsonPanelWidth"
        @keydown="onPanelKeydown"
      />

      <aside class="ps-json-panel" aria-label="JSON 提示词输出">
        <header>
          <div>
            <span>JSON PROMPT</span>
            <strong>JSON 提示词</strong>
          </div>
          <div class="ps-result-switch" role="tablist" aria-label="提示词输出视图">
            <button
              type="button"
              role="tab"
              :aria-selected="resultView === 'json'"
              :class="{ active: resultView === 'json' }"
              @click="resultView = 'json'"
            >
              JSON
            </button>
            <button
              v-if="imageResult"
              type="button"
              role="tab"
              :aria-selected="resultView === 'image'"
              :class="{ active: resultView === 'image' }"
              @click="resultView = 'image'"
            >
              生图结果
            </button>
          </div>
        </header>
        <div v-if="imageResult && resultView === 'image'" class="ps-image-result">
          <img :src="authMediaUrl(imageResult.image.url)" alt="提示词生成结果" />
          <div>
            <span>{{ imageResult.option.label }}</span>
            <small>{{ renderRatio }} · {{ generatedPromptLength }} 字符</small>
          </div>
        </div>
        <pre v-else class="ps-json-preview">{{ jsonPreview }}</pre>
        <footer>
          <div class="ps-image-settings">
            <label>
              <span>生图模型</span>
              <select v-model="selectedImageOptionId" :disabled="imageBusy || !availableImageModels.length">
                <option v-if="!availableImageModels.length" value="">未配置</option>
                <option v-for="item in availableImageModels" :key="item.id" :value="item.id">
                  {{ item.label }}
                </option>
              </select>
            </label>
            <label class="ps-image-ratio">
              <span>画幅</span>
              <select v-model="renderRatio" :disabled="imageBusy">
                <option value="1:1">1:1</option>
                <option value="4:3">4:3</option>
                <option value="3:4">3:4</option>
              </select>
            </label>
          </div>
          <button
            type="button"
            class="primary ps-generate-button"
            :disabled="imageBusy || imageOptionsLoading"
            @click="generateImageOneClick"
          >
            <Loader2 v-if="imageBusy || imageOptionsLoading" :size="15" class="ps-spin" />
            <Sparkles v-else :size="15" />
            {{ imageBusy ? '正在生成…' : referenceImageDataUrl ? '用当前线稿生成效果图' : '一键生图' }}
          </button>
          <p v-if="imageErrorText" class="ps-image-error" role="alert">{{ imageErrorText }}</p>
          <div class="ps-json-actions">
            <button type="button" @click="copyJson">
              <Copy :size="14" />复制 JSON
            </button>
            <button type="button" @click="saveJob">
              <History :size="14" />保存到历史
            </button>
            <a
              v-if="imageResult"
              class="ps-image-download"
              :href="authMediaUrl(imageResult.image.url)"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Download :size="14" />打开 / 下载图片
            </a>
          </div>
        </footer>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Copy, Download, History, Loader2, RotateCcw, SlidersHorizontal, Sparkles, X,
} from 'lucide-vue-next';
import { ElMessageBox } from 'element-plus';
import { createDesignExpressionJob } from '@yan-zhi/shared';
import { withMediaAuthQuery } from '../../api/client';
import promptStudioConfig from './promptStudioConfig.json';
import { loadDesignExpressionJobs, upsertDesignExpressionJob } from './designStudioExpressionStore';
import {
  generateDesignPromptImage,
  listDesignPromptImageOptions,
  type DesignPromptImageOption,
  type DesignPromptImageResult,
} from './designPromptImageApi';

function authMediaUrl(src: string): string {
  const value = String(src || '');
  return value.startsWith('/api/') ? withMediaAuthQuery(value) : value;
}

type RawOption = string | { value?: unknown; label?: unknown };
type FieldType = 'switch' | 'boolean' | 'text' | 'select' | 'multi-select' | 'button-select';
type FieldValue = string | boolean | string[];

interface PromptField {
  label: string;
  type: FieldType;
  description?: string;
  options?: RawOption[] | Record<string, RawOption[]>;
  group?: boolean;
  default?: unknown;
}

interface PromptSection {
  title: string;
  icon?: string;
  fields: Record<string, PromptField>;
}

interface PromptPreviewItem {
  id: string;
  caption: string;
  status: string;
  width: number;
  height: number;
  originalImage: string;
  resultImage: string;
}

interface PromptPreset {
  key: string;
  name: string;
  sections?: Record<string, PromptSection>;
  preview?: {
    defaultItemId: string;
    items: PromptPreviewItem[];
  };
}

interface PromptGroup {
  key: string;
  name: string;
  icon: string;
  sections: Record<string, PromptSection>;
  presets: PromptPreset[];
}

interface PromptStudioConfig {
  source: string;
  project: string;
  fetchedAt: string;
  groups: PromptGroup[];
}

interface NormalizedOption {
  value: string;
  label: string;
}

const props = withDefaults(defineProps<{
  projectId: string;
  projectTitle: string;
  revision: number;
  sourceView?: string;
  initialGroupKey?: string;
  simple?: boolean;
  referenceImageDataUrl?: string;
  referenceLabel?: string;
}>(), {
  sourceView: '',
  initialGroupKey: 'interior',
  simple: false,
  referenceImageDataUrl: '',
  referenceLabel: '当前线稿',
});

const emit = defineEmits<{
  (event: 'notice', message: string): void;
  (event: 'saved'): void;
}>();

const config = promptStudioConfig as unknown as PromptStudioConfig;
const activeGroupKey = ref(
  config.groups.some((group) => group.key === props.initialGroupKey)
    ? props.initialGroupKey
    : config.groups[0]?.key || '',
);
const activePresetKey = ref('');
const mobileConfigOpen = ref(false);
const values = reactive<Record<string, FieldValue>>({});
const imageModels = ref<DesignPromptImageOption[]>([]);
const selectedImageOptionId = ref('');
const imageOptionsLoading = ref(false);
const imageOptionsLoaded = ref(false);
const imageBusy = ref(false);
const imageResult = ref<DesignPromptImageResult | null>(null);
const resultView = ref<'json' | 'image'>('json');
const renderRatio = ref<'1:1' | '4:3' | '3:4'>('1:1');
const imageErrorText = ref('');
const imageUnavailableReason = ref('');
const generatedPromptLength = ref(0);
const JSON_WIDTH_STORAGE_KEY = 'yz.design-studio.prompt-json-width.v1';
const workspaceRef = ref<HTMLElement | null>(null);
const viewportWidth = ref(typeof window === 'undefined' ? 1280 : window.innerWidth);
const panelMinWidth = computed(() => (props.simple ? 320 : 300));
const panelMaxWidth = computed(() => {
  const width = workspaceRef.value?.clientWidth || viewportWidth.value;
  return Math.max(panelMinWidth.value, Math.min(620, Math.floor(width * 0.46)));
});

function clampPanelWidth(value: number): number {
  return Math.max(panelMinWidth.value, Math.min(panelMaxWidth.value, Math.round(value)));
}

function loadJsonPanelWidth(): number {
  const fallback = props.simple ? 390 : 350;
  try {
    const saved = Number(localStorage.getItem(JSON_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) return clampPanelWidth(saved);
  } catch { /* 回退默认宽度 */ }
  return clampPanelWidth(fallback);
}

const jsonPanelWidth = ref(loadJsonPanelWidth());
let panelDrag: { startX: number; startWidth: number } | null = null;

function persistJsonPanelWidth(): void {
  try {
    localStorage.setItem(JSON_WIDTH_STORAGE_KEY, String(jsonPanelWidth.value));
  } catch { /* 忽略写入失败 */ }
}

function onPanelDragMove(event: MouseEvent): void {
  if (!panelDrag) return;
  jsonPanelWidth.value = clampPanelWidth(panelDrag.startWidth - (event.clientX - panelDrag.startX));
}

function stopPanelDrag(persist = true): void {
  if (!panelDrag) return;
  panelDrag = null;
  window.removeEventListener('mousemove', onPanelDragMove);
  window.removeEventListener('mouseup', onPanelMouseUp);
  document.body.classList.remove('is-ps-col-resizing');
  if (persist) persistJsonPanelWidth();
}

function onPanelMouseUp(): void {
  stopPanelDrag(true);
}

function startPanelDrag(event: MouseEvent): void {
  if (viewportWidth.value <= 900) return;
  event.preventDefault();
  panelDrag = { startX: event.clientX, startWidth: jsonPanelWidth.value };
  window.addEventListener('mousemove', onPanelDragMove);
  window.addEventListener('mouseup', onPanelMouseUp);
  document.body.classList.add('is-ps-col-resizing');
}

function resetJsonPanelWidth(): void {
  jsonPanelWidth.value = clampPanelWidth(props.simple ? 390 : 350);
  persistJsonPanelWidth();
}

function onPanelKeydown(event: KeyboardEvent): void {
  const step = event.shiftKey ? 40 : 20;
  if (event.key === 'ArrowLeft') {
    jsonPanelWidth.value = clampPanelWidth(jsonPanelWidth.value + step);
  } else if (event.key === 'ArrowRight') {
    jsonPanelWidth.value = clampPanelWidth(jsonPanelWidth.value - step);
  } else if (event.key === 'Home') {
    jsonPanelWidth.value = panelMinWidth.value;
  } else if (event.key === 'End') {
    jsonPanelWidth.value = panelMaxWidth.value;
  } else {
    return;
  }
  event.preventDefault();
  persistJsonPanelWidth();
}

function onPromptViewportResize(): void {
  viewportWidth.value = window.innerWidth;
  jsonPanelWidth.value = clampPanelWidth(jsonPanelWidth.value);
}

const activeGroup = computed<PromptGroup>(() => (
  config.groups.find((group) => group.key === activeGroupKey.value) || config.groups[0]
));
const activePreset = computed<PromptPreset>(() => (
  activeGroup.value.presets.find((preset) => preset.key === activePresetKey.value)
  || activeGroup.value.presets[0]
));
const schema = computed<Record<string, PromptSection>>(() => {
  const presetSections = activePreset.value?.sections;
  return presetSections && Object.keys(presetSections).length ? presetSections : activeGroup.value.sections;
});
const displaySchema = computed<Record<string, PromptSection>>(() => {
  const full = schema.value;
  if (!props.simple) return full;
  const preferredSections = ['图生图任务指令', '场景类型', '光影氛围类型', '核心约束', '摄影参数', '出图参数'];
  const selected: Record<string, PromptSection> = {};
  for (const key of preferredSections) {
    const section = full[key];
    if (!section) continue;
    const firstField = Object.entries(section.fields || {})[0];
    if (!firstField) continue;
    selected[key] = {
      ...section,
      title: key === '图生图任务指令' ? '生成任务' : key === '场景类型' ? '空间类型' : section.title.replace(/（.*?）/g, ''),
      fields: { [firstField[0]]: firstField[1] },
    };
    if (Object.keys(selected).length >= 4) break;
  }
  return selected;
});
const availableImageModels = computed(() => (
  props.referenceImageDataUrl
    ? imageModels.value.filter((item) => item.supportsReferenceImage && item.available !== false)
    : imageModels.value.filter((item) => item.available !== false)
));
const previewItem = computed<PromptPreviewItem | null>(() => {
  const preview = activePreset.value?.preview;
  if (!preview?.items.length) return null;
  return preview.items.find((item) => item.id === preview.defaultItemId) || preview.items[0];
});
const jsonPreview = computed(() => JSON.stringify(buildNestedPreview(), null, 4));

function normalizeOptions(items: RawOption[] | undefined): NormalizedOption[] {
  if (!Array.isArray(items)) return [];
  return items.map((raw) => {
    if (typeof raw === 'string') return { value: raw, label: raw };
    if (raw && typeof raw === 'object') {
      return { value: String(raw.value ?? ''), label: String(raw.label ?? raw.value ?? '') };
    }
    return null;
  }).filter((item): item is NormalizedOption => !!item && item.value !== '');
}

function flatOptions(field: PromptField): NormalizedOption[] {
  if (!field.options) return [];
  if (Array.isArray(field.options)) return normalizeOptions(field.options);
  return Object.values(field.options).flatMap((items) => normalizeOptions(items));
}

function groupedOptions(field: PromptField): Array<[string, NormalizedOption[]]> {
  if (!field.options || Array.isArray(field.options)) return [];
  return Object.entries(field.options).map(([groupName, items]) => (
    [groupName, normalizeOptions(items)]
  ));
}

function initialValue(field: PromptField): FieldValue {
  if (field.type === 'switch' || field.type === 'boolean') return !!field.default;
  if (field.type === 'multi-select') return Array.isArray(field.default) ? field.default.map(String) : [];
  if (field.type === 'select' || field.type === 'button-select') {
    const options = flatOptions(field);
    const fallback = String(field.default ?? '');
    return options.some((option) => option.value === fallback) ? fallback : (options[0]?.value || '');
  }
  return String(field.default ?? '');
}

function resetValues(): void {
  for (const key of Object.keys(values)) delete values[key];
  for (const section of Object.values(schema.value)) {
    for (const [fieldKey, field] of Object.entries(section.fields || {})) {
      values[fieldKey] = initialValue(field);
    }
  }
}

function selectGroup(groupKey: string): void {
  activeGroupKey.value = groupKey;
  const group = config.groups.find((item) => item.key === groupKey) || config.groups[0];
  activePresetKey.value = group.presets[0]?.key || '';
  mobileConfigOpen.value = false;
}

function selectPreset(presetKey: string): void {
  activePresetKey.value = presetKey;
  mobileConfigOpen.value = false;
}

watch([activeGroupKey, activePresetKey], resetValues, { immediate: true });
watch([activeGroupKey, activePresetKey], () => {
  imageResult.value = null;
  resultView.value = 'json';
  imageErrorText.value = '';
});
watch(() => props.referenceImageDataUrl, () => {
  imageResult.value = null;
  resultView.value = 'json';
  imageErrorText.value = '';
  if (availableImageModels.value.length && !availableImageModels.value.some((item) => item.id === selectedImageOptionId.value)) {
    selectedImageOptionId.value = availableImageModels.value[0]?.id || '';
  }
});

function fieldCount(section: PromptSection): number {
  return Object.keys(section.fields || {}).length;
}

function optionLabel(field: PromptField, value: string): string {
  return flatOptions(field).find((option) => option.value === value)?.label || value;
}

function parseCompleteJson(value: string): Record<string, unknown> | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function valueTag(fieldKey: string, field: PromptField): string {
  const value = values[fieldKey];
  if (field.type === 'switch' || field.type === 'boolean') return value ? '开' : '关';
  if (Array.isArray(value)) {
    return value.map((item) => (
      typeof item === 'string' && parseCompleteJson(item) ? 'JSON 对象' : optionLabel(field, item)
    )).join(' · ') || '未选';
  }
  if (typeof value === 'string' && parseCompleteJson(value)) return 'JSON 对象';
  return optionLabel(field, String(value ?? '')) || '未填';
}

function selectedMulti(fieldKey: string): string[] {
  const current = values[fieldKey];
  return Array.isArray(current) ? current : [];
}

function toggleMulti(fieldKey: string, optionValue: string, checked: boolean): void {
  const current = selectedMulti(fieldKey);
  values[fieldKey] = checked
    ? [...new Set([...current, optionValue])]
    : current.filter((item) => item !== optionValue);
}

function onMultiChange(fieldKey: string, optionValue: string, event: Event): void {
  toggleMulti(fieldKey, optionValue, (event.target as HTMLInputElement).checked);
}

function resolvePreviewValue(value: FieldValue): unknown {
  if (typeof value === 'string') {
    const parsed = parseCompleteJson(value);
    if (parsed) return parsed;
  }
  return value;
}

function buildNestedPreview(): Record<string, Record<string, unknown>> {
  const nested: Record<string, Record<string, unknown>> = {};
  for (const [sectionKey, section] of Object.entries(schema.value)) {
    nested[sectionKey] = {};
    for (const [fieldKey, field] of Object.entries(section.fields || {})) {
      const value = values[fieldKey];
      if (field.type === 'switch' || field.type === 'boolean') {
        if (!value) continue;
        const colon = Math.max(fieldKey.indexOf(':'), fieldKey.indexOf('：'));
        if (colon > 0) {
          nested[sectionKey][fieldKey.slice(0, colon).trim()] = fieldKey.slice(colon + 1).trim();
        } else {
          nested[sectionKey][fieldKey] = true;
        }
      } else if (Array.isArray(value)) {
        nested[sectionKey][fieldKey] = value.map((item) => resolvePreviewValue(item));
      } else {
        nested[sectionKey][fieldKey] = resolvePreviewValue(value);
      }
    }
  }
  return nested;
}

function studioAsset(filename: string): string {
  if (!filename) return '';
  if (/^https?:\/\//i.test(filename) || filename.startsWith('/')) return filename;
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/?$/, '/')}design-studio/prompt-studio/${filename}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 浏览器拦截时回退到本地复制。
  }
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

function saveJob(): void {
  const job = createDesignExpressionJob({
    projectId: props.projectId,
    sourceRevision: props.revision,
    kind: 'prompt-pack',
    title: activePreset.value.name,
    sourceView: props.sourceView || activeGroup.value.name,
    promptTask: 'render-3d',
    promptConfig: {
      presetId: activePreset.value.key,
      task: 'render-3d',
      language: 'json',
      targetModel: 'gpt-image-2',
      requirement: '',
    },
    compiledPrompt: jsonPreview.value,
    provider: 'local-fixed-template',
    status: 'done',
  });
  upsertDesignExpressionJob(props.projectId, loadDesignExpressionJobs(props.projectId), job);
  emit('saved');
  emit('notice', `已保存固定模板「${activePreset.value.name}」到项目历史`);
}

async function copyJson(): Promise<void> {
  saveJob();
  const copied = await copyText(jsonPreview.value);
  emit('notice', copied ? 'JSON 提示词已复制，可直接粘贴给外部模型' : '浏览器限制自动复制，请从右侧文本框手动复制');
}

async function refreshImageOptions(force = false): Promise<void> {
  if (imageOptionsLoading.value || (imageOptionsLoaded.value && !force)) return;
  imageOptionsLoading.value = true;
  try {
    const result = await listDesignPromptImageOptions(
      props.referenceImageDataUrl ? 'image-to-image' : 'text-to-image',
    );
    if (result.ok && Array.isArray(result.data.models)) {
      imageModels.value = result.data.models;
      const compatibleAll = props.referenceImageDataUrl
        ? imageModels.value.filter((item) => item.supportsReferenceImage)
        : imageModels.value;
      const compatible = compatibleAll.filter((item) => item.available !== false);
      if (!compatible.some((item) => item.id === selectedImageOptionId.value)) {
        selectedImageOptionId.value = compatible[0]?.id || '';
      }
      imageUnavailableReason.value = props.referenceImageDataUrl && !compatibleAll.length
        ? '当前没有支持图生图的模型。请在天材 AI 中使用 nano-banana / nano-banana-pro，或配置其他支持参考图的模型。'
        : !compatible.length
          ? compatibleAll.find((item) => item.unavailableReason)?.unavailableReason
            || result.data.reason
            || '当前没有立即可用的生图模型，请稍后重试或在模型平台配置其他模型。'
        : result.data.needsToken
        ? result.data.reason
        : '';
      if (compatible.length) imageErrorText.value = '';
    } else {
      imageModels.value = [];
      selectedImageOptionId.value = '';
      imageUnavailableReason.value = !result.ok && (result.status === 401 || result.status === 403)
        ? '一键生图需要登录言智账号。请登录后在「模型平台」填写生图模型的 API Token，或登录 Codex 订阅账号。'
        : !result.ok
          ? result.message
          : '生图模型列表格式异常，请刷新页面或检查服务端版本';
    }
    imageOptionsLoaded.value = true;
  } finally {
    imageOptionsLoading.value = false;
  }
}

function alertImageSetup(message: string): void {
  void ElMessageBox.alert(message, '需要配置生图模型', {
    confirmButtonText: '知道了',
    type: 'warning',
  }).catch(() => {});
}

function imageSizeForRatio(): '1024x1024' | '1024x1536' | '1536x1024' {
  if (renderRatio.value === '4:3') return '1536x1024';
  if (renderRatio.value === '3:4') return '1024x1536';
  return '1024x1024';
}

function saveGeneratedImageJob(data: DesignPromptImageResult): void {
  const job = createDesignExpressionJob({
    projectId: props.projectId,
    sourceRevision: props.revision,
    kind: 'render-3d',
    title: `${activePreset.value.name} · 提示词生图`,
    sourceView: props.sourceView || activeGroup.value.name,
    promptTask: 'render-3d',
    promptConfig: {
      presetId: activePreset.value.key,
      task: 'render-3d',
      language: 'json',
      targetModel: 'gpt-image-2',
      requirement: '',
    },
    compiledPrompt: data.prompt || jsonPreview.value,
    provider: data.option.provider,
    status: 'done',
    artifacts: [{
      name: `${activePreset.value.name}.png`,
      url: data.image.url,
      mimeType: data.image.mediaType,
    }],
  });
  upsertDesignExpressionJob(props.projectId, loadDesignExpressionJobs(props.projectId), job);
  emit('saved');
}

async function generateImageOneClick(): Promise<void> {
  if (imageBusy.value) return;
  imageErrorText.value = '';
  if (!imageOptionsLoaded.value) await refreshImageOptions();
  if (!availableImageModels.value.length) {
    const message = imageUnavailableReason.value
      || (props.referenceImageDataUrl
        ? '当前没有支持图生图的模型，请换用支持参考图的模型。'
        : '当前账号没有可用的生图模型。请在「模型平台」添加生图模型并填写 API Token，或登录 Codex 订阅账号后再试。');
    imageErrorText.value = message;
    alertImageSetup(message);
    return;
  }
  const option = availableImageModels.value.find((item) => item.id === selectedImageOptionId.value)
    || availableImageModels.value[0];
  selectedImageOptionId.value = option.id;
  imageBusy.value = true;
  try {
    const result = await generateDesignPromptImage({
      prompt: jsonPreview.value,
      optionId: option.id,
      size: imageSizeForRatio(),
      ...(props.referenceImageDataUrl ? { referenceImageDataUrl: props.referenceImageDataUrl } : {}),
      projectId: props.projectId,
      projectTitle: props.projectTitle,
    });
    if (!result.ok) {
      const needsSetup = result.status === 401
        || result.status === 403
        || result.status === 412
        || /生图模型|API Token|token|没有可用/i.test(result.message);
      const message = result.status === 401 || result.status === 403
        ? '一键生图需要登录言智账号。请登录后在「模型平台」填写生图模型的 API Token，或登录 Codex 订阅账号。'
        : result.message;
      imageErrorText.value = message;
      if (needsSetup) alertImageSetup(message);
      else void ElMessageBox.alert(message, '生图失败', { confirmButtonText: '知道了', type: 'error' }).catch(() => {});
      emit('notice', message);
      return;
    }
    imageResult.value = result.data;
    resultView.value = 'image';
    generatedPromptLength.value = (result.data.prompt || jsonPreview.value).length;
    saveGeneratedImageJob(result.data);
    emit('notice', `已使用 ${result.data.option.label} 生成图片`);
  } catch (error) {
    const message = error instanceof Error ? error.message : '一键生图失败';
    imageErrorText.value = message;
    emit('notice', message);
  } finally {
    imageBusy.value = false;
  }
}

onMounted(() => {
  window.addEventListener('resize', onPromptViewportResize);
  onPromptViewportResize();
  void refreshImageOptions();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onPromptViewportResize);
  stopPanelDrag(false);
});
</script>

<style scoped>
.prompt-studio {
  position: relative;
  grid-column: auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--color-text);
  background: var(--surface-canvas);
}

.ps-topbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ps-preview-copy > span,
.ps-json-panel header span {
  color: var(--color-primary);
  font: 10px/1.2 var(--font-mono);
  letter-spacing: 0.08em;
}

.ps-reset,
.ps-json-panel footer button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 10px;
  cursor: pointer;
}

.ps-topbar .ps-group-tabs {
  min-width: 0;
  flex: 1;
  padding: 0;
  border-bottom: 0;
  background: transparent;
}

.ps-reset {
  flex: none;
  padding: 0 10px;
  color: var(--color-text-secondary);
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-bg);
}

.ps-reset:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.ps-mobile-options,
.ps-config-backdrop,
.ps-mobile-config-head {
  display: none;
}

.ps-group-tabs,
.ps-preset-bar {
  flex: none;
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--color-surface);
}

.ps-group-tabs::-webkit-scrollbar,
.ps-preset-bar::-webkit-scrollbar {
  display: none;
}

.ps-group-tabs button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 11px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.ps-group-tabs button small {
  font: 10px/1 var(--font-mono);
  opacity: 0.65;
}

.ps-group-tabs button.active {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

.ps-preset-bar {
  padding: 6px 12px;
  border-bottom: 1px solid var(--color-border);
}

.ps-preset-bar button {
  min-height: 27px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.ps-preset-bar button.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  font-weight: 700;
}

.ps-workspace {
  min-height: 0;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 10px clamp(300px, var(--ps-json-width, 350px), 46vw);
  gap: 0;
  padding: 10px 12px 12px;
  overflow: hidden;
}

.ps-config,
.ps-json-panel {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
}

.ps-config {
  padding: 10px;
}

.ps-splitter {
  position: relative;
  min-width: 10px;
  min-height: 0;
  cursor: col-resize;
  touch-action: none;
  outline: none;
}

.ps-splitter::after {
  content: '';
  position: absolute;
  top: 7px;
  bottom: 7px;
  left: 4px;
  width: 2px;
  border-radius: 999px;
  background: var(--color-border);
  transition: background var(--motion-fast, 120ms) ease, width var(--motion-fast, 120ms) ease;
}

.ps-splitter::before {
  content: '';
  position: absolute;
  z-index: 1;
  top: 50%;
  left: 3px;
  width: 4px;
  height: 34px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-text-tertiary) 42%, transparent);
  transform: translateY(-50%);
  transition: background var(--motion-fast, 120ms) ease, height var(--motion-fast, 120ms) ease;
}

.ps-splitter:hover::after,
.ps-splitter:focus-visible::after {
  left: 3px;
  width: 4px;
  background: var(--color-primary);
}

.ps-splitter:hover::before,
.ps-splitter:focus-visible::before {
  height: 46px;
  background: var(--color-primary);
}

:global(body.is-ps-col-resizing) {
  cursor: col-resize;
  user-select: none;
}

.ps-preview-card {
  display: flex;
  justify-content: center;
  margin-bottom: 10px;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
}

.ps-reference-card {
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  border-radius: 9px;
  background: var(--color-surface);
}

.ps-reference-card img {
  width: 160px;
  height: 108px;
  display: block;
  object-fit: contain;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
}

.ps-reference-card div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ps-reference-card span,
.ps-reference-card small {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.ps-reference-card strong {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.prompt-studio.is-simple .ps-workspace {
  grid-template-columns: minmax(0, 1fr) 10px clamp(320px, var(--ps-json-width, 390px), 46vw);
  gap: 0;
  padding: 10px;
}

.prompt-studio.is-simple .ps-config {
  padding: 12px;
}

.prompt-studio.is-simple .ps-field-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}

.ps-field-grid.is-single-column {
  grid-template-columns: minmax(0, 1fr) !important;
}

.prompt-studio.is-simple .ps-section {
  margin-top: 0;
  margin-bottom: 12px;
}

.prompt-studio.is-simple .ps-field-card {
  padding: 12px;
}

.prompt-studio.is-simple .ps-field-head strong {
  font-size: 13px;
}

.prompt-studio.is-simple .ps-text-input,
.prompt-studio.is-simple .ps-select {
  min-height: 36px;
  font-size: 13px;
}

.ps-preview-images {
  width: min(560px, 100%);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.ps-preview-images figure {
  min-width: 0;
  margin: 0;
}

.ps-preview-images img {
  width: 100%;
  aspect-ratio: 16 / 7.5;
  display: block;
  object-fit: cover;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-bg);
}

.ps-preview-images figcaption {
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ps-section {
  margin-top: 12px;
}

.ps-section > header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
}

.ps-section > header strong {
  font-size: 12px;
}

.ps-section > header small {
  margin-left: auto;
  color: var(--color-text-tertiary);
  font: 10px/1 var(--font-mono);
}

.ps-field-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 8px;
}

.ps-field-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.ps-field-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ps-field-head strong {
  font-size: 12px;
  line-height: 1.45;
}

.ps-field-card > p {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 11px;
  line-height: 1.5;
}

.ps-value-tag {
  flex: none;
  max-width: 48%;
  overflow: hidden;
  padding: 2px 6px;
  border-radius: 999px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ps-text-input,
.ps-select {
  width: 100%;
  min-height: 32px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text);
  background: var(--color-bg);
  font-size: 12px;
  outline: none;
}

.ps-text-input:focus,
.ps-select:focus {
  border-color: var(--color-primary);
}

.ps-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.ps-pill {
  position: relative;
  max-width: 100%;
  cursor: pointer;
}

.ps-pill input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ps-pill span {
  display: block;
  max-width: 100%;
  overflow: hidden;
  padding: 4px 8px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ps-pill.active span {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ps-switch {
  position: relative;
  width: 38px;
  height: 20px;
  cursor: pointer;
}

.ps-switch input {
  position: absolute;
  opacity: 0;
}

.ps-switch span {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: var(--color-border);
  transition: background 120ms ease;
}

.ps-switch span::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--color-surface);
  transition: transform 120ms ease;
}

.ps-switch input:checked + span {
  background: var(--color-primary);
}

.ps-switch input:checked + span::after {
  transform: translateX(18px);
}

.ps-json-panel {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #11171f;
  color: #e6edf5;
}

.ps-json-panel > header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 12px;
  border-bottom: 1px solid rgb(255 255 255 / 12%);
}

.ps-json-panel header strong {
  display: block;
  margin-top: 2px;
  color: #f5f8fc;
  font-size: 12px;
}

.ps-json-panel header small {
  color: #94a3b8;
  font: 11px/1 var(--font-mono);
}

.ps-result-switch {
  display: inline-flex;
  gap: 3px;
  padding: 2px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 6px;
  background: rgb(255 255 255 / 5%);
}

.ps-result-switch button {
  min-height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 4px;
  color: #94a3b8;
  background: transparent;
  font-size: 10px;
  cursor: pointer;
}

.ps-result-switch button.active {
  color: #fff;
  background: #2563eb;
}

.ps-json-preview {
  min-height: 0;
  flex: 1;
  margin: 0;
  padding: 12px;
  overflow: auto;
  color: #b8d4ff;
  font: 11px/1.6 var(--font-mono);
  white-space: pre-wrap;
  word-break: break-word;
}

.ps-image-result {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  overflow: auto;
}

.ps-image-result img {
  width: 100%;
  max-height: 48vh;
  object-fit: contain;
  border-radius: 6px;
  background: #0b1017;
}

.ps-image-result > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #cbd5e1;
  font-size: 10px;
}

.ps-image-result small {
  color: #94a3b8;
  font-family: var(--font-mono);
}

.ps-json-panel footer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-top: 1px solid rgb(255 255 255 / 12%);
}

.ps-json-panel footer button {
  color: #d9e3ef;
  border-color: rgb(255 255 255 / 16%);
  background: rgb(255 255 255 / 8%);
}

.ps-json-panel footer button.primary {
  color: #fff;
  border-color: #3b82f6;
  background: #2563eb;
  font-weight: 700;
}

.ps-image-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 86px;
  gap: 6px;
}

.ps-image-settings label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: #94a3b8;
  font-size: 9px;
}

.ps-image-settings select {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 7px;
  border: 1px solid rgb(255 255 255 / 16%);
  border-radius: 6px;
  color: #e6edf5;
  background: #1a222d;
  font-size: 10px;
  outline: none;
}

.ps-image-settings select:focus {
  border-color: #60a5fa;
}

.ps-json-panel footer .ps-generate-button {
  width: 100%;
  min-height: 38px;
  font-size: 12px;
}

.ps-image-error {
  margin: 0;
  color: #fca5a5;
  font-size: 10px;
  line-height: 1.5;
}

.ps-json-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.ps-image-download {
  grid-column: 1 / -1;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid rgb(255 255 255 / 16%);
  border-radius: 7px;
  color: #d9e3ef;
  background: rgb(255 255 255 / 8%);
  font-size: 10px;
  text-decoration: none;
}

.ps-image-download:hover {
  color: #fff;
  border-color: #60a5fa;
}

.ps-spin {
  animation: ps-spin 0.9s linear infinite;
}

@keyframes ps-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 1120px) {
  .ps-workspace {
    grid-template-columns: minmax(0, 1fr) 10px clamp(300px, var(--ps-json-width, 350px), 44vw);
  }

  .prompt-studio.is-simple .ps-workspace {
    grid-template-columns: minmax(0, 1fr) 10px clamp(320px, var(--ps-json-width, 350px), 44vw);
  }
}

@media (max-width: 900px) {
  .prompt-studio {
    overflow: hidden;
  }

  .ps-topbar {
    gap: 6px;
    padding: 6px 8px;
  }

  .ps-reset {
    display: none;
  }

  .ps-mobile-options {
    flex: none;
    min-height: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 0 11px;
    border: 1px solid var(--color-primary);
    border-radius: 8px;
    color: #fff;
    background: var(--color-primary);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .ps-preset-bar {
    padding: 6px 8px;
  }

  .prompt-studio.is-simple .ps-workspace,
  .prompt-studio .ps-workspace {
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 8px;
    overflow: hidden;
  }

  .ps-splitter {
    display: none;
  }

  .ps-config-backdrop {
    position: fixed;
    z-index: 9090;
    inset: 0;
    display: block;
    padding: 0;
    border: 0;
    background: rgb(15 23 42 / 38%);
    backdrop-filter: blur(2px);
  }

  .prompt-studio.is-simple .ps-config,
  .prompt-studio .ps-config {
    position: fixed;
    z-index: 9100;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(88vw, 380px);
    height: auto;
    min-height: 0;
    padding: 0 12px calc(env(safe-area-inset-bottom, 0px) + 18px);
    overflow-x: hidden;
    overflow-y: auto;
    border: 0;
    border-left: 1px solid var(--color-border);
    border-radius: 0;
    background: var(--color-surface);
    box-shadow: var(--shadow-3);
    transform: translateX(102%);
    transition: transform 180ms var(--ease-standard);
    pointer-events: none;
  }

  .prompt-studio .ps-config.is-mobile-open {
    transform: translateX(0);
    pointer-events: auto;
  }

  .ps-mobile-config-head {
    position: sticky;
    z-index: 2;
    top: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 0 -12px 12px;
    padding: calc(env(safe-area-inset-top, 0px) + 12px) 12px 10px;
    border-bottom: 1px solid var(--color-border);
    background: color-mix(in srgb, var(--color-surface) 96%, transparent);
    backdrop-filter: blur(10px);
  }

  .ps-mobile-config-head span,
  .ps-mobile-config-head strong {
    display: block;
  }

  .ps-mobile-config-head span {
    color: var(--color-primary);
    font: 9px/1.2 var(--font-mono);
  }

  .ps-mobile-config-head strong {
    margin-top: 3px;
    font-size: 14px;
  }

  .ps-mobile-config-head > div:last-child {
    display: flex;
    gap: 6px;
  }

  .ps-mobile-config-head button {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: 8px;
    color: var(--color-text-secondary);
    background: var(--color-surface);
    cursor: pointer;
  }

  .prompt-studio.is-simple .ps-config .ps-field-grid,
  .prompt-studio .ps-config .ps-field-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .prompt-studio .ps-json-panel {
    order: 0;
    width: 100%;
    min-height: 0;
    height: 100%;
    flex: 1;
    overflow: hidden;
    border-radius: 8px;
  }

  .ps-json-preview {
    max-height: none;
    flex: 1;
  }

  .ps-image-result img {
    max-height: 34vh;
  }

  .ps-preview-card {
    grid-template-columns: 1fr;
  }
}
</style>
