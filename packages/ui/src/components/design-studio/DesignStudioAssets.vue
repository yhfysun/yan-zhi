<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  Box,
  ExternalLink,
  Image as ImageIcon,
  Layers3,
  Loader2,
  RefreshCw,
  Search,
  Sun,
} from 'lucide-vue-next';
import {
  designAssetUrl,
  filterDesignAssets,
  formatDesignAssetBytes,
  parseDesignAssetManifest,
  type DesignAssetManifest,
  type DesignAssetManifestEntry,
  type DesignManifestAssetKind,
} from '@yan-zhi/shared';
import { searchOpenverseAssets, type OpenverseAsset } from './designStudioAssetApi';

type AssetFilter = DesignManifestAssetKind | 'all';

const base = import.meta.env.BASE_URL || '/';
const manifest = ref<DesignAssetManifest | null>(null);
const loading = ref(true);
const loadError = ref('');
const activeKind = ref<AssetFilter>('all');
const query = ref('');
const selected = ref<DesignAssetManifestEntry | null>(null);
const referenceOpen = ref(false);
const referenceQuery = ref('');
const referenceSearching = ref(false);
const referenceError = ref('');
const references = ref<OpenverseAsset[]>([]);

const KIND_OPTIONS: Array<{ key: AssetFilter; label: string; icon: typeof Box }> = [
  { key: 'all', label: '全部', icon: Layers3 },
  { key: 'model', label: '模型', icon: Box },
  { key: 'material', label: '材质', icon: ImageIcon },
  { key: 'hdri', label: '环境', icon: Sun },
];

const assets = computed(() => manifest.value?.assets || []);
const filteredAssets = computed(() => filterDesignAssets(assets.value, {
  kind: activeKind.value,
  query: query.value,
}).slice(0, 60));
const selectedFilesLabel = computed(() => (
  selected.value ? `${selected.value.files.length} 个文件 · ${formatDesignAssetBytes(selected.value.files.reduce((sum, file) => sum + file.bytes, 0))}` : ''
));

function thumbnailUrl(asset: DesignAssetManifestEntry): string {
  if (!asset.thumbnail?.path) return '';
  return designAssetUrl(base, asset.thumbnail.path);
}

function modelUrl(asset: DesignAssetManifestEntry): string {
  const file = asset.kind === 'model'
    ? asset.files.find((item) => item.variant === 'realtime' && /\.(gltf|glb)$/i.test(item.path))
    : asset.files.find((item) => item.variant === 'realtime');
  return file ? designAssetUrl(base, file.path) : '';
}

function sourceLink(asset: DesignAssetManifestEntry): string {
  return asset.source.url;
}

function assetSizeLabel(asset: DesignAssetManifestEntry): string {
  return formatDesignAssetBytes(asset.files.reduce((sum, file) => sum + file.bytes, 0));
}

function assetMeta(asset: DesignAssetManifestEntry): string {
  if (asset.kind === 'model' && asset.dimensionsMm?.length) {
    return `${asset.dimensionsMm.slice(0, 3).join(' × ')} mm`;
  }
  if (asset.kind === 'model' && asset.polycount) return `${asset.polycount.toLocaleString()} 面`;
  return asset.category.slice(0, 2).join(' · ') || asset.kind;
}

async function loadManifest(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const response = await fetch(designAssetUrl(base, 'asset-manifest.json'), { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseDesignAssetManifest(await response.json());
    if (!parsed) throw new Error('清单格式无效');
    manifest.value = parsed;
    selected.value = parsed.assets[0] || null;
  } catch (error) {
    manifest.value = null;
    loadError.value = error instanceof Error ? error.message : '素材清单载入失败';
  } finally {
    loading.value = false;
  }
}

async function runReferenceSearch(): Promise<void> {
  const q = referenceQuery.value.trim();
  if (!q) {
    referenceError.value = '请输入检索关键词（建议英文）';
    return;
  }
  referenceSearching.value = true;
  referenceError.value = '';
  const result = await searchOpenverseAssets(q, 12);
  referenceSearching.value = false;
  if (result.ok) references.value = result.data.results;
  else {
    references.value = [];
    referenceError.value = result.message;
  }
}

onMounted(loadManifest);
</script>

<template>
  <section class="ds-assets" aria-label="项目可用素材库">
    <header class="ds-assets-head">
      <div>
        <span>CORE ASSET PACK · CC0</span>
        <strong>真实素材库</strong>
      </div>
      <button type="button" title="刷新素材清单" aria-label="刷新素材清单" :disabled="loading" @click="loadManifest">
        <RefreshCw :size="13" :class="{ spin: loading }" />
      </button>
    </header>

    <div v-if="loading" class="ds-assets-state">
      <Loader2 :size="18" class="spin" />
      <strong>正在载入素材清单</strong>
    </div>
    <div v-else-if="loadError" class="ds-assets-state error">
      <strong>素材清单不可用</strong>
      <span>{{ loadError }}</span>
      <button type="button" @click="loadManifest">重试</button>
    </div>

    <template v-else-if="manifest">
      <div class="ds-assets-stats" aria-label="素材包统计">
        <span><strong>{{ manifest.totals.models }}</strong><small>模型</small></span>
        <span><strong>{{ manifest.totals.materials }}</strong><small>材质</small></span>
        <span><strong>{{ manifest.totals.hdris }}</strong><small>HDRI</small></span>
        <span><strong>{{ manifest.resolution.toUpperCase() }}</strong><small>优先规格</small></span>
      </div>

      <div class="ds-assets-search">
        <Search :size="13" />
        <input v-model.trim="query" type="search" placeholder="搜索沙发、石材、黄昏、wood…" />
      </div>

      <div class="ds-assets-kinds" role="group" aria-label="素材类型">
        <button
          v-for="item in KIND_OPTIONS"
          :key="item.key"
          type="button"
          :class="{ active: activeKind === item.key }"
          @click="activeKind = item.key"
        >
          <component :is="item.icon" :size="12" />
          {{ item.label }}
        </button>
      </div>

      <div v-if="filteredAssets.length" class="ds-assets-grid">
        <button
          v-for="asset in filteredAssets"
          :key="asset.id"
          type="button"
          class="ds-asset-card"
          :class="{ active: selected?.id === asset.id }"
          :title="`${asset.name} · ${asset.source.license}`"
          @click="selected = asset"
        >
          <span class="ds-asset-thumb">
            <img v-if="thumbnailUrl(asset)" :src="thumbnailUrl(asset)" :alt="asset.name" loading="lazy" />
            <Box v-else-if="asset.kind === 'model'" :size="24" />
            <ImageIcon v-else-if="asset.kind === 'material'" :size="24" />
            <Sun v-else :size="24" />
          </span>
          <span class="ds-asset-card-copy">
            <strong>{{ asset.name }}</strong>
            <small>{{ assetMeta(asset) }}</small>
          </span>
        </button>
      </div>
      <div v-else class="ds-assets-empty">没有命中素材，换个关键词或类型。</div>

      <section v-if="selected" class="ds-asset-detail" aria-label="素材详情">
        <header>
          <div>
            <span>{{ selected.kind.toUpperCase() }} · {{ selected.pack.toUpperCase() }}</span>
            <strong>{{ selected.name }}</strong>
          </div>
          <a :href="sourceLink(selected)" target="_blank" rel="noopener noreferrer" title="打开素材来源">
            <ExternalLink :size="12" />
          </a>
        </header>
        <p>{{ selected.description || '项目内置素材。' }}</p>
        <dl>
          <div><dt>来源</dt><dd>{{ selected.source.site }} · {{ selected.source.author || '社区作者' }}</dd></div>
          <div><dt>许可</dt><dd>{{ selected.source.license }}</dd></div>
          <div><dt>文件</dt><dd>{{ selectedFilesLabel }}</dd></div>
          <div><dt>体积</dt><dd>{{ assetSizeLabel(selected) }}</dd></div>
        </dl>
        <code v-if="modelUrl(selected)">{{ modelUrl(selected) }}</code>
      </section>

      <section class="ds-reference-search">
        <button type="button" class="ds-reference-toggle" @click="referenceOpen = !referenceOpen">
          <ImageIcon :size="13" />
          <span><strong>找参考图</strong><small>Openverse 免费图片检索，只作风格参考</small></span>
          <span>{{ referenceOpen ? '收起' : '展开' }}</span>
        </button>
        <div v-if="referenceOpen" class="ds-reference-body">
          <div class="ds-reference-bar">
            <input v-model.trim="referenceQuery" type="text" placeholder="如：warm minimal living room" @keydown.enter.prevent="runReferenceSearch" />
            <button type="button" :disabled="referenceSearching" @click="runReferenceSearch">
              <Loader2 v-if="referenceSearching" :size="12" class="spin" />
              <Search v-else :size="12" />
              检索
            </button>
          </div>
          <p v-if="referenceError" class="ds-reference-error">{{ referenceError }}</p>
          <div v-else-if="references.length" class="ds-reference-grid">
            <a
              v-for="item in references"
              :key="item.id"
              :href="item.landingUrl"
              target="_blank"
              rel="noopener noreferrer"
              :title="`${item.title} · ${item.license}`"
            >
              <img :src="item.thumbnail" :alt="item.title" loading="lazy" />
              <span>{{ item.license }}</span>
            </a>
          </div>
          <div v-else class="ds-reference-empty">参考图只用于找灵感，不会自动进入 3D 场景。</div>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.ds-assets {
  display: grid;
  gap: 9px;
  padding-bottom: 12px;
}

.ds-assets-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ds-assets-head span,
.ds-assets-head strong {
  display: block;
}

.ds-assets-head span {
  color: var(--color-text-tertiary);
  font: 8px/1.2 var(--font-mono);
  letter-spacing: 0.08em;
}

.ds-assets-head strong {
  margin-top: 3px;
  font-size: 12px;
}

.ds-assets-head > button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  cursor: pointer;
}

.ds-assets-state {
  min-height: 150px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px dashed var(--color-border);
  border-radius: 8px;
  color: var(--color-text-tertiary);
  text-align: center;
}

.ds-assets-state strong {
  color: var(--color-text-secondary);
  font-size: 11px;
}

.ds-assets-state span {
  max-width: 230px;
  font-size: 9px;
  line-height: 1.45;
}

.ds-assets-state.error svg {
  color: var(--color-danger);
}

.ds-assets-state button,
.ds-reference-bar button {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.ds-assets-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.ds-assets-stats span {
  padding: 7px 5px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-bg);
  text-align: center;
}

.ds-assets-stats strong,
.ds-assets-stats small {
  display: block;
}

.ds-assets-stats strong {
  font: 12px/1 var(--font-mono);
}

.ds-assets-stats small {
  margin-top: 3px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-assets-search {
  min-height: 31px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  color: var(--color-text-tertiary);
  background: var(--color-bg);
}

.ds-assets-search input,
.ds-reference-bar input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: 10px;
}

.ds-assets-kinds {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
}

.ds-assets-kinds button {
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: 0;
  border-radius: 5px;
  color: var(--color-text-tertiary);
  background: transparent;
  font-size: 9px;
  cursor: pointer;
}

.ds-assets-kinds button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: 0 1px 4px rgb(0 0 0 / 10%);
  font-weight: 700;
}

.ds-assets-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.ds-asset-card {
  min-width: 0;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: inherit;
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.ds-asset-card:hover,
.ds-asset-card.active {
  border-color: var(--color-primary);
}

.ds-asset-thumb {
  height: 86px;
  display: grid;
  place-items: center;
  overflow: hidden;
  color: var(--color-text-tertiary);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--color-border) 32%, transparent), transparent),
    var(--color-bg);
}

.ds-asset-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ds-asset-card-copy {
  display: block;
  padding: 7px;
}

.ds-asset-card-copy strong,
.ds-asset-card-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-asset-card-copy strong {
  font-size: 10px;
}

.ds-asset-card-copy small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-assets-empty {
  padding: 22px 8px;
  border: 1px dashed var(--color-border);
  border-radius: 8px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-align: center;
}

.ds-asset-detail {
  padding: 9px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-bg);
}

.ds-asset-detail > header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ds-asset-detail header span,
.ds-asset-detail header strong {
  display: block;
}

.ds-asset-detail header span {
  color: var(--color-text-tertiary);
  font: 8px/1.2 var(--font-mono);
}

.ds-asset-detail header strong {
  margin-top: 3px;
  font-size: 11px;
}

.ds-asset-detail header a {
  color: var(--color-primary);
}

.ds-asset-detail p {
  margin: 7px 0;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.ds-asset-detail dl {
  display: grid;
  gap: 4px;
  margin: 0;
}

.ds-asset-detail dl div {
  display: flex;
  justify-content: space-between;
  gap: 9px;
  font-size: 9px;
}

.ds-asset-detail dt {
  color: var(--color-text-tertiary);
}

.ds-asset-detail dd {
  margin: 0;
  text-align: right;
}

.ds-asset-detail code {
  display: block;
  margin-top: 7px;
  padding: 6px;
  overflow: hidden;
  border-radius: 5px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font: 8px/1.4 var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-reference-search {
  border: 1px solid var(--color-border);
  border-radius: 8px;
  overflow: hidden;
}

.ds-reference-toggle {
  width: 100%;
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  padding: 8px;
  border: 0;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.ds-reference-toggle strong,
.ds-reference-toggle small {
  display: block;
}

.ds-reference-toggle strong {
  font-size: 10px;
}

.ds-reference-toggle small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-reference-toggle > span:last-child {
  color: var(--color-primary);
  font-size: 9px;
}

.ds-reference-body {
  padding: 8px;
  border-top: 1px solid var(--color-border);
  background: var(--color-bg);
}

.ds-reference-bar {
  display: flex;
  gap: 5px;
}

.ds-reference-bar input {
  height: 29px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
}

.ds-reference-error {
  margin: 7px 0 0;
  color: var(--color-danger);
  font-size: 9px;
}

.ds-reference-empty {
  margin-top: 8px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ds-reference-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  margin-top: 8px;
}

.ds-reference-grid a {
  position: relative;
  aspect-ratio: 1 / 1;
  overflow: hidden;
  border-radius: 5px;
  background: var(--color-surface);
}

.ds-reference-grid img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ds-reference-grid span {
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 1px 4px;
  color: #fff;
  background: rgb(0 0 0 / 62%);
  font-size: 7px;
}

.spin {
  animation: ds-assets-spin 0.9s linear infinite;
}

@keyframes ds-assets-spin {
  to { transform: rotate(360deg); }
}
</style>
