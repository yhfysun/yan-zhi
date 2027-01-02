<template>
  <div class="preset-grid-wrap">
    <!-- 常驻页面时显示自带头部；收进「新增平台」弹窗时标题由 dialog 提供，:show-head="false" -->
    <div v-if="showHead" class="preset-grid-head">
      <span class="preset-grid-title">快速添加厂商</span>
      <span class="preset-grid-hint">点厂商卡 → 填 Key 即用；没找到？用「自定义平台」或手动填表</span>
    </div>

    <div class="preset-controls">
      <label class="preset-search">
        <el-icon :size="14"><Search /></el-icon>
        <input
          v-model="keyword"
          type="search"
          placeholder="搜索厂商名称 / 协议 / 备注"
          aria-label="搜索厂商"
        />
        <button v-if="keyword" type="button" class="preset-search-clear" aria-label="清空搜索" @click="keyword = ''">×</button>
      </label>
      <div class="preset-tabs" role="tablist" aria-label="厂商分类">
        <button
          v-for="t in tabs"
          :key="t.key"
          type="button"
          role="tab"
          class="preset-tab"
          :class="{ on: category === t.key }"
          :aria-selected="category === t.key"
          @click="category = t.key"
        >{{ t.label }}<span v-if="t.count">{{ t.count }}</span></button>
      </div>
    </div>

    <div class="preset-grid">
      <!-- 自定义平台：置顶为第一个；建平台后自动拉取模型 -->
      <div v-if="showCustomCard" class="preset-card is-custom" @click="emit('custom')">
        <div class="preset-icon is-custom-icon"><el-icon :size="15"><Connection /></el-icon></div>
        <div class="preset-info">
          <div class="preset-name">自定义平台</div>
          <div class="preset-note">中转站 / 私有部署 / 任意兼容端点</div>
        </div>
        <el-icon class="preset-plus"><Plus /></el-icon>
      </div>
      <div
        v-for="p in filteredCatalog"
        :key="p.key"
        class="preset-card"
        :class="{ 'is-added': p.added }"
        :title="p.note || p.name"
        @click="onPick(p)"
      >
        <div class="preset-icon" :style="iconStyle(p)">{{ p.iconText }}</div>
        <div class="preset-info">
          <div class="preset-name">{{ p.name }}</div>
          <div class="preset-note">{{ p.added ? (p.platformName || '已添加') : (p.note || p.baseUrl) }}</div>
        </div>
        <span v-if="p.added" class="preset-added-tag">已添加</span>
        <span v-else-if="p.freeTier" class="preset-free-tag" :title="p.freeTier.note + '（' + p.freeTier.verifiedAt + ' 核验）'">免费</span>
        <el-icon v-else class="preset-plus"><Plus /></el-icon>
      </div>
    </div>
    <div v-if="!filteredCatalog.length && !showCustomCard" class="preset-empty">
      没有匹配的厂商，换个关键词，或用完整表单手动配置
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { Plus, Search, Connection } from '@element-plus/icons-vue';
import type { ModelProviderPreset } from '@yan-zhi/shared';
import { api } from '../api/client';

/**
 * 内置厂商宫格（2026-10-17 方案 §2.3；2027-01-02 弹窗选择器重做）。
 *
 * ★ 目录是「可添加清单」而非「已有平台」：已添加的厂商卡显示状态、点击直接进详情；
 *   未添加的点击弹「添加 {厂商}」（预填 baseUrl/协议，填 Key 才真建平台）。
 * ★ 搜索 + 分类（全部/常用/国内/海外/网页会话）减少长列表滚动；卡片强调低对比品牌色，
 *   只保留一个主强调色，避免五颜六色的方块与嵌套边框。
 */

export interface CatalogItem extends ModelProviderPreset {
  added: boolean;
  platformId: string | null;
  platformName: string | null;
}

const props = withDefaults(
  defineProps<{
    /** 是否显示「快速添加厂商」自带头部（弹窗内嵌时传 false） */
    showHead?: boolean;
  }>(),
  { showHead: true },
);
void props;

const emit = defineEmits<{
  /** 点了未添加的厂商 → 父组件弹「添加 {厂商}」对话框 */
  pick: [item: CatalogItem];
  /** 点了已添加的厂商 → 直接进平台详情 */
  open: [platformId: string];
  /** 点了「自定义平台」 */
  custom: [];
}>();

type CategoryKey = 'all' | 'common' | 'domestic' | 'oversea' | 'web';

const CN_KEYS = new Set([
  'xfyun-maas', 'deepseek', 'volces-ark', 'minimax-cn', 'zhipu-bigmodel',
  'aliyun-bailian', 'baidu-qianfan', 'modelscope', 'xiaomi-mimo', 'siliconflow',
  'moonshot-cn', 'hunyuan-cloud', 'moark', 'z-ai',
]);
const COMMON_KEYS = new Set([
  'openai', 'anthropic', 'deepseek', 'google-gemini', 'volces-ark',
  'aliyun-bailian', 'siliconflow', 'openrouter', 'moonshot-cn',
]);

const catalog = ref<CatalogItem[]>([]);
const keyword = ref('');
const category = ref<CategoryKey>('all');

function categoryOf(p: CatalogItem): Exclude<CategoryKey, 'all' | 'common'> {
  if (p.protocol === 'web-session') return 'web';
  return CN_KEYS.has(p.key) ? 'domestic' : 'oversea';
}

const tabs = computed(() => {
  const list = catalog.value;
  return [
    { key: 'all' as const, label: '全部', count: list.length },
    { key: 'common' as const, label: '常用', count: list.filter((p) => COMMON_KEYS.has(p.key)).length },
    { key: 'domestic' as const, label: '国内', count: list.filter((p) => categoryOf(p) === 'domestic').length },
    { key: 'oversea' as const, label: '海外', count: list.filter((p) => categoryOf(p) === 'oversea').length },
    { key: 'web' as const, label: '网页会话', count: list.filter((p) => categoryOf(p) === 'web').length },
  ];
});

const filteredCatalog = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return catalog.value.filter((p) => {
    if (category.value === 'common' && !COMMON_KEYS.has(p.key)) return false;
    if (category.value !== 'all' && category.value !== 'common' && categoryOf(p) !== category.value) return false;
    if (!kw) return true;
    return `${p.name} ${p.key} ${p.note || ''} ${p.baseUrl}`.toLowerCase().includes(kw);
  });
});

const showCustomCard = computed(() => !keyword.value.trim() && (category.value === 'all' || category.value === 'common'));

/** 低对比品牌色图标：同色系浅底 + 品牌色文字，避免整块高饱和色块 */
function iconStyle(p: CatalogItem): Record<string, string> {
  return {
    background: `color-mix(in srgb, ${p.brandColor} 11%, var(--color-surface))`,
    color: `color-mix(in srgb, ${p.brandColor} 72%, var(--color-text))`,
    borderColor: `color-mix(in srgb, ${p.brandColor} 20%, transparent)`,
  };
}

async function load() {
  try {
    const r = await api.get<any>('/platforms/catalog');
    catalog.value = ('data' in r ? r.data : r) as CatalogItem[];
  } catch {
    catalog.value = []; // 目录拉不到（旧后端）⇒ 宫格空着，不挡新增平台的老入口
  }
}

function onPick(p: CatalogItem) {
  if (p.added && p.platformId) emit('open', p.platformId);
  else emit('pick', p);
}

/** 添加/删除平台后由父组件触发刷新（已添加态变化） */
async function refresh() {
  await load();
}

onMounted(load);
defineExpose({ refresh });
</script>

<style scoped>
.preset-grid-wrap { display: flex; flex-direction: column; gap: 10px; }
.preset-grid-head { display: flex; align-items: baseline; gap: 10px; }
.preset-grid-title { font-size: 13px; font-weight: 600; color: var(--color-text); }
.preset-grid-hint { font-size: 12px; color: var(--color-text-secondary); }

.preset-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.preset-search {
  flex: 1 1 210px; min-width: 170px; height: 32px;
  display: flex; align-items: center; gap: 6px; padding: 0 9px;
  border: 1px solid var(--color-border-light, var(--color-border));
  border-radius: 8px;
  background: var(--color-bg-secondary, var(--color-surface));
  color: var(--color-text-secondary);
  transition: border-color .15s ease, background .15s ease;
}
.preset-search:focus-within {
  border-color: color-mix(in srgb, var(--color-primary) 55%, var(--color-border));
  background: var(--color-surface);
}
.preset-search input {
  flex: 1; min-width: 0; height: 100%;
  border: 0; outline: none; background: transparent;
  color: var(--color-text); font: inherit; font-size: 12px;
}
.preset-search input::placeholder { color: var(--color-text-secondary); opacity: .85; }
.preset-search-clear {
  border: 0; background: transparent; padding: 0 2px; cursor: pointer;
  color: var(--color-text-secondary); font-size: 14px; line-height: 1;
}
.preset-tabs {
  display: inline-flex; align-items: center; gap: 2px; padding: 2px;
  border: 1px solid var(--color-border-light, var(--color-border));
  border-radius: 8px;
  background: var(--color-bg-secondary, var(--color-surface));
}
.preset-tab {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 9px; border: 0; border-radius: 6px;
  background: transparent; color: var(--color-text-secondary);
  font-size: 12px; cursor: pointer; white-space: nowrap;
  transition: color .15s ease, background .15s ease;
}
.preset-tab span { font-size: 10px; opacity: .7; font-variant-numeric: tabular-nums; }
.preset-tab:hover { color: var(--color-text); }
.preset-tab.on {
  background: var(--color-surface); color: var(--color-text); font-weight: 600;
  box-shadow: 0 1px 2px color-mix(in srgb, var(--color-text) 8%, transparent);
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  max-height: min(46vh, 420px);
  overflow-y: auto;
  align-content: start;
  padding-right: 2px;
}
@media (max-width: 820px) {
  .preset-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .preset-grid { grid-template-columns: 1fr; max-height: none; }
}
.preset-card {
  display: flex; align-items: center; gap: 9px;
  min-height: 56px; padding: 9px 10px;
  border: 1px solid var(--color-border-light, var(--color-border));
  border-radius: 10px;
  background: var(--color-surface);
  cursor: pointer; min-width: 0;
  transition: border-color .15s ease, background .15s ease;
}
.preset-card:hover {
  border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border));
  background: color-mix(in srgb, var(--color-primary) 4%, var(--color-surface));
}
.preset-card.is-added { background: var(--color-bg-secondary, var(--color-surface)); }
.preset-card.is-custom { border-style: dashed; }
.preset-icon {
  flex-shrink: 0; width: 32px; height: 32px; border-radius: 9px;
  border: 1px solid transparent;
  font-size: 11px; font-weight: 700; letter-spacing: .01em;
  display: flex; align-items: center; justify-content: center;
}
.preset-icon.is-custom-icon {
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 18%, transparent);
}
.preset-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.preset-name {
  font-size: 12.5px; font-weight: 600; line-height: 1.3; color: var(--color-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.preset-note {
  font-size: 11px; line-height: 1.35; color: var(--color-text-secondary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.preset-added-tag {
  flex-shrink: 0; font-size: 10.5px; font-weight: 600;
  padding: 1px 6px; border-radius: 6px;
  color: color-mix(in srgb, var(--color-success, var(--color-primary)) 78%, var(--color-text));
  background: color-mix(in srgb, var(--color-success, var(--color-primary)) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-success, var(--color-primary)) 24%, transparent);
}
.preset-free-tag {
  flex-shrink: 0; font-size: 10.5px; font-weight: 600;
  padding: 1px 6px; border-radius: 6px;
  color: color-mix(in srgb, var(--color-warning, var(--color-primary)) 78%, var(--color-text));
  background: color-mix(in srgb, var(--color-warning, var(--color-primary)) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-warning, var(--color-primary)) 26%, transparent);
}
.preset-plus { flex-shrink: 0; color: var(--color-text-secondary); opacity: .55; }
.preset-card:hover .preset-plus { opacity: 1; color: var(--color-primary); }
.preset-empty {
  grid-column: 1 / -1; text-align: center; padding: 24px 12px;
  font-size: 12px; color: var(--color-text-secondary);
}
</style>
