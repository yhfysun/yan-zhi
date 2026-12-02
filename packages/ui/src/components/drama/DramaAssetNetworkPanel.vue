<template>
  <div class="dan">
    <div class="dan-toolbar">
      <input
        v-model="query"
        class="dan-search"
        type="search"
        placeholder="搜索真实资产（沙发 / 树 / 汽车…）"
        @input="search"
      />
    </div>
    <div class="dan-cats">
      <button
        v-for="cat in CATEGORIES"
        :key="cat.key"
        type="button"
        :class="{ active: category === cat.key }"
        @click="category = cat.key; search()"
      >
        {{ cat.label }}
      </button>
    </div>
    <div v-if="error" class="dan-error" role="alert">{{ error }}</div>
    <div class="dan-grid">
      <button
        v-for="model in models"
        :key="model.id"
        type="button"
        class="dan-item"
        :disabled="downloading.has(model.id)"
        :title="`下载 ${model.name} 并加入本机素材库（Poly Haven · CC0）`"
        @click="download(model)"
      >
        <span class="dan-thumb">
          <img v-if="model.thumbnailUrl" :src="model.thumbnailUrl" alt="" loading="lazy" />
          <LoaderCircle v-if="downloading.has(model.id)" :size="18" class="dan-spin" />
        </span>
        <span class="dan-name">{{ model.name }}</span>
        <small>Poly Haven · CC0</small>
      </button>
      <div v-if="!models.length && !loading" class="dan-empty">
        {{ searched ? '没有匹配的资产，换个关键词试试' : '输入关键词搜索 Poly Haven 真实模型' }}
      </div>
      <div v-if="loading" class="dan-empty">正在读取资产目录…</div>
    </div>
    <p class="dan-note">
      资产来自 Poly Haven（CC0 免版权），首次点击会下载并打包为 GLB 保存到本机素材库；
      服务端会缓存打包结果，同一资产不会重复下载。
    </p>
  </div>
</template>

<script lang="ts">
/** 供外部（如演播台）导入的类型。 */
export interface DramaAssetNetworkModel {
  id: string;
  name: string;
  categories: string[];
  tags: string[];
  thumbnailUrl: string;
}
</script>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { LoaderCircle } from 'lucide-vue-next';
import { API_BASE, buildRequestHeaders } from '../../api/client';
import { importDrama3dFile, type Drama3dAssetRecord } from './drama3dAssets';

/**
 * 真实资产网络面板（Poly Haven · CC0）。
 *
 * ★ 为什么必须有（2026-12 用户反馈「真实资产网络没有？」）：程序化几何已到
 *   天花板，真实感只能来自真实资产。这里把 Poly Haven 的 CC0 模型目录直接
 *   搬进演播台：点一下 → 服务端把多文件 .gltf 打包成单文件 GLB → 入本机
 *   IndexedDB 素材库 → 走 addCustomModelAsset 成为可摆放道具。
 */

const emit = defineEmits<{
  (event: 'import', asset: Drama3dAssetRecord): void;
  (event: 'notify', message: string): void;
}>();

const CATEGORIES: Array<{ key: string; label: string }> = [
  { key: '', label: '全部' },
  { key: 'furniture', label: '家具' },
  { key: 'vehicle', label: '载具' },
  { key: 'plant', label: '植物' },
  { key: 'building', label: '建筑' },
  { key: 'electronics', label: '电子' },
  { key: 'food', label: '日用' },
];

const query = ref('');
const category = ref('');
const models = ref<DramaAssetNetworkModel[]>([]);
const loading = ref(false);
const searched = ref(false);
const error = ref('');
const downloading = reactive(new Set<string>());
let searchTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchModels(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams();
    if (query.value.trim()) params.set('query', query.value.trim());
    if (category.value) params.set('category', category.value);
    const response = await fetch(
      `${API_BASE}/plugin/clip-mode/3d/library/models?${params.toString()}`,
      { headers: buildRequestHeaders() },
    );
    const json = (await response.json()) as { models?: DramaAssetNetworkModel[]; error?: string };
    if (!response.ok || json.error) throw new Error(json.error || `目录读取失败（HTTP ${response.status}）`);
    models.value = json.models || [];
    searched.value = !!query.value.trim() || !!category.value;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '资产目录读取失败，请检查网络';
  } finally {
    loading.value = false;
  }
}

function search(): void {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchTimer = null; void fetchModels(); }, 320);
}

async function download(model: DramaAssetNetworkModel): Promise<void> {
  downloading.add(model.id);
  error.value = '';
  try {
    const response = await fetch(
      `${API_BASE}/plugin/clip-mode/3d/library/models/${encodeURIComponent(model.id)}/file?res=1k`,
      { headers: buildRequestHeaders() },
    );
    if (!response.ok) {
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || `下载失败（HTTP ${response.status}）`);
    }
    const blob = await response.blob();
    const file = new File([blob], `${model.id}.glb`, { type: 'model/gltf-binary' });
    const asset = await importDrama3dFile(file);
    emit('import', asset);
    emit('notify', `${model.name} 已加入本机素材库`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '资产下载失败';
  } finally {
    downloading.delete(model.id);
  }
}

onMounted(fetchModels);
</script>

<style scoped>
.dan {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dan-toolbar {
  display: flex;
}
.dan-search {
  width: 100%;
  border: 1px solid var(--viz-line-strong);
  background: var(--viz-bg-raised);
  color: var(--viz-text);
  border-radius: 8px;
  padding: 6px 9px;
  font-size: 12px;
}
.dan-search::placeholder {
  color: var(--viz-text-muted);
}
.dan-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.dan-cats button {
  border: 1px solid var(--viz-line-strong);
  background: transparent;
  color: var(--viz-text-secondary);
  font-size: 11px;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
}
.dan-cats button.active {
  background: var(--viz-accent-soft);
  border-color: var(--viz-accent);
  color: var(--viz-text-strong);
}
.dan-error {
  font-size: 11.5px;
  color: var(--viz-danger);
  background: var(--viz-danger-soft);
  border: 1px solid var(--viz-danger);
  border-radius: 8px;
  padding: 6px 8px;
}
.dan-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  max-height: 300px;
  overflow-y: auto;
}
.dan-item {
  border: 1px solid var(--viz-line);
  background: var(--viz-bg-raised);
  border-radius: 10px;
  padding: 6px;
  cursor: pointer;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: inherit;
}
.dan-item:disabled {
  opacity: 0.7;
  cursor: wait;
}
.dan-item:hover {
  border-color: var(--viz-line-accent);
}
.dan-thumb {
  position: relative;
  aspect-ratio: 4 / 3;
  border-radius: 7px;
  overflow: hidden;
  background: var(--viz-bg-canvas);
  display: grid;
  place-items: center;
}
.dan-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.dan-spin {
  position: absolute;
  color: var(--viz-accent-strong);
  animation: dan-rotate 1.1s linear infinite;
}
@keyframes dan-rotate {
  to { transform: rotate(360deg); }
}
.dan-name {
  font-size: 11.5px;
  color: var(--viz-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dan-item small {
  font-size: 10px;
  color: var(--viz-text-muted);
}
.dan-empty {
  grid-column: 1 / -1;
  text-align: center;
  font-size: 12px;
  color: var(--viz-text-tertiary);
  padding: 18px 8px;
}
.dan-note {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--viz-text-muted);
}
</style>
