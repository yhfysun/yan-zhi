<script setup lang="ts">
// 智造设计 · 素材面板：内置免费素材站点清单（离线即用）+ Openverse 免鉴权图片检索（走服务端代理）。
// 许可口径如实展示；下载以各站点/各项 license 为准，本面板只做发现与跳转。
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { ExternalLink, Copy, Search, Loader2, Image as ImageIcon } from 'lucide-vue-next';
import {
  DESIGN_ASSET_SITES,
  DESIGN_ASSET_KIND_FILTERS,
  filterDesignAssetSites,
  type DesignAssetSite,
} from '@yan-zhi/shared';
import { searchOpenverseAssets, type OpenverseAsset } from './designStudioAssetApi';
const activeKind = ref<string>('全部');
const sites = computed<DesignAssetSite[]>(() => filterDesignAssetSites(activeKind.value));

function selectKind(kind: string): void {
  activeKind.value = kind;
}

async function copyUrl(site: DesignAssetSite): Promise<void> {
  try {
    await navigator.clipboard.writeText(site.url);
    ElMessage.success('已复制站点地址：' + site.name);
  } catch {
    ElMessage.warning('复制失败，请手动打开');
  }
}

// —— Openverse 检索 ——
const query = ref('');
const searching = ref(false);
const searched = ref(false);
const results = ref<OpenverseAsset[]>([]);
const searchError = ref('');

async function runSearch(): Promise<void> {
  const q = query.value.trim();
  if (!q) {
    searchError.value = '请输入检索关键词（建议英文）';
    return;
  }
  searching.value = true;
  searchError.value = '';
  const res = await searchOpenverseAssets(q, 20);
  searching.value = false;
  searched.value = true;
  if (res.ok) results.value = res.data.results;
  else {
    results.value = [];
    searchError.value = res.message;
  }
}

const hasOpenverse = computed(() =>
  DESIGN_ASSET_SITES.some((s) => s.apiSearchable && (activeKind.value === '全部' || activeKind.value === s.kind || s.kind.includes(activeKind.value))),
);
</script>

<template>
  <section class="ds-assets-card" aria-label="设计素材">
    <header class="ds-assets-head">
      <div>
        <span>DESIGN ASSETS · 免费素材</span>
        <strong>站点清单与图片检索</strong>
      </div>
    </header>

    <div class="ds-assets-kinds" role="group" aria-label="素材类型">
      <button
        v-for="kind in DESIGN_ASSET_KIND_FILTERS"
        :key="kind"
        type="button"
        :class="{ active: activeKind === kind }"
        @click="selectKind(kind)"
      >
        {{ kind }}
      </button>
    </div>

    <ul class="ds-assets-list">
      <li v-for="site in sites" :key="site.url" class="ds-asset-item">
        <div class="ds-asset-top">
          <a :href="site.url" target="_blank" rel="noopener noreferrer" class="ds-asset-name">
            {{ site.name }} <ExternalLink :size="12" />
          </a>
          <span class="ds-asset-kind">{{ site.kind }}</span>
          <button type="button" class="ds-asset-copy" title="复制站点地址" @click="copyUrl(site)">
            <Copy :size="12" />
          </button>
        </div>
        <p class="ds-asset-license">许可：{{ site.license }}</p>
        <p class="ds-asset-how">{{ site.how }}</p>
        <small class="ds-asset-best">适合：{{ site.bestFor }}</small>
      </li>
    </ul>

    <div v-if="hasOpenverse" class="ds-assets-search">
      <div class="ds-assets-searchbar">
        <Search :size="13" />
        <input
          v-model="query"
          type="text"
          placeholder="Openverse 免鉴权检索，如：living room sofa"
          @keydown.enter.prevent="runSearch"
        />
        <button type="button" :disabled="searching" @click="runSearch">
          <Loader2 v-if="searching" :size="13" class="spin" />检索
        </button>
      </div>
      <p v-if="searchError" class="ds-assets-error">{{ searchError }}</p>
      <div v-else-if="searched && !results.length" class="ds-assets-empty">没有命中结果，换个英文关键词。</div>
      <div v-else class="ds-assets-grid">
        <a
          v-for="item in results"
          :key="item.id"
          :href="item.landingUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="ds-asset-thumb"
          :title="`${item.title} · ${item.license}`"
        >
          <img :src="item.thumbnail" :alt="item.title" loading="lazy" />
          <span><ImageIcon :size="10" /> {{ item.license }}</span>
        </a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ds-assets-card {
  border: 1px solid var(--ds-border, #2a2f3a);
  border-radius: 10px;
  padding: 12px;
  margin: 10px 0;
  background: var(--ds-panel, rgba(255, 255, 255, 0.02));
}
.ds-assets-head span {
  font-size: 11px;
  letter-spacing: 0.08em;
  opacity: 0.6;
}
.ds-assets-head strong {
  font-size: 14px;
}
.ds-assets-kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0;
}
.ds-assets-kinds button {
  border: 1px solid var(--ds-border, #333);
  background: transparent;
  color: inherit;
  border-radius: 14px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}
.ds-assets-kinds button.active {
  border-color: #5b9dff;
  color: #5b9dff;
}
.ds-assets-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ds-asset-item {
  padding: 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.03);
}
.ds-asset-top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ds-asset-name {
  font-weight: 600;
  font-size: 13px;
  color: #7db2ff;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.ds-asset-kind {
  font-size: 11px;
  opacity: 0.6;
}
.ds-asset-copy {
  margin-left: auto;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.6;
}
.ds-asset-copy:hover { opacity: 1; }
.ds-asset-license,
.ds-asset-how {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.4;
}
.ds-asset-license { opacity: 0.8; }
.ds-asset-how { opacity: 0.7; }
.ds-asset-best {
  display: block;
  margin-top: 3px;
  font-size: 11px;
  opacity: 0.55;
}
.ds-assets-search {
  margin-top: 12px;
}
.ds-assets-searchbar {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--ds-border, #333);
  border-radius: 8px;
  padding: 4px 8px;
}
.ds-assets-searchbar input {
  flex: 1;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 13px;
  outline: none;
}
.ds-assets-searchbar button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: #5b9dff;
  color: #04122b;
  border-radius: 6px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}
.ds-assets-searchbar button:disabled { opacity: 0.6; }
.spin { animation: ds-spin 0.9s linear infinite; }
@keyframes ds-spin { to { transform: rotate(360deg); } }
.ds-assets-error { color: #e57373; font-size: 12px; }
.ds-assets-empty { font-size: 12px; opacity: 0.6; }
.ds-assets-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-top: 8px;
}
.ds-asset-thumb {
  position: relative;
  display: block;
  border-radius: 6px;
  overflow: hidden;
  aspect-ratio: 1 / 1;
  background: rgba(0, 0, 0, 0.25);
}
.ds-asset-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.ds-asset-thumb span {
  position: absolute;
  left: 0;
  bottom: 0;
  font-size: 9px;
  padding: 1px 4px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
</style>
