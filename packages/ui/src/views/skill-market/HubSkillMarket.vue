<template>
  <PageFrame compact :title="channel?.name || 'Skill 商城'" :subtitle="channel?.scope === 'official' ? '官方默认商城' : '企业商城'" :scroll="false" :pad="false">
    <template #back>
      <el-button text @click="$router.push('/skills')"><el-icon><ArrowLeft /></el-icon> 商城首页</el-button>
    </template>

    <div v-loading="loading" class="hub-skill-body">
      <div v-if="hiddenItems.length" class="hub-hidden-toggle">
        <el-button text size="small" @click="showHidden = !showHidden">
          {{ showHidden ? '收起已隐藏条目' : `显示已隐藏条目（${hiddenItems.length}）` }}
        </el-button>
      </div>
      <div v-if="!loading && !visibleItems.length" class="hub-skill-empty">
        <el-empty description="暂无已上架 Skill" :image-size="72" />
      </div>
      <div v-else class="hub-skill-grid">
        <el-card v-for="item in visibleItems" :key="item.id" class="hub-skill-card" shadow="hover">
          <div class="hub-skill-head">
            <div class="hub-skill-icon"><el-icon :size="24"><Files /></el-icon></div>
            <div class="hub-skill-copy">
              <strong>{{ item.name }}</strong>
              <span>{{ item.description || '暂无描述' }}</span>
            </div>
          </div>
          <div class="hub-skill-meta">
            <el-tag size="small" type="info">v{{ item.version }}</el-tag>
            <el-tag v-if="item.category" size="small" type="info">{{ item.category }}</el-tag>
            <el-tag v-if="item.mine" size="small" type="success">我创建的</el-tag>
            <el-tag v-if="item.hidden" size="small" type="info">已隐藏</el-tag>
            <span>{{ item.installs }} 次拉取</span>
          </div>
          <div class="hub-skill-actions">
            <el-button type="primary" text size="small" :icon="Download" @click="pull(item)">拉取副本</el-button>
            <el-button text size="small" :icon="item.hidden ? View : Hide" @click="toggleHidden(item)">
              {{ item.hidden ? '恢复显示' : '隐藏' }}
            </el-button>
            <el-button v-if="item.canManage" text size="small" :icon="Clock" @click="openVersions(item)">版本</el-button>
          </div>
        </el-card>
      </div>
    </div>

    <el-dialog v-model="versionsVisible" title="版本记录" width="520px" destroy-on-close>
      <div v-if="versions.length" class="hub-version-list">
        <article v-for="version in versions" :key="version.version" class="hub-version-row">
          <div>
            <strong>v{{ version.version }}</strong>
            <span>{{ version.note || '版本更新' }}</span>
          </div>
          <time>{{ formatTime(version.createdAt) }}</time>
          <el-button
            v-if="version.version !== currentItem?.version"
            text
            type="primary"
            size="small"
            @click="restore(version.version)"
          >恢复此版本</el-button>
          <el-tag v-else size="small" type="success">当前版本</el-tag>
        </article>
      </div>
      <el-empty v-else description="还没有版本记录，发布新版本后在此查看" :image-size="56" />
    </el-dialog>
  </PageFrame>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowLeft, Files, Download, View, Hide, Clock } from '@element-plus/icons-vue';
import PageFrame from '../../components/common/PageFrame.vue';
import {
  marketplaceHubApi,
  type MarketChannel,
  type MarketListing,
  type MarketListingVersion,
} from '../../api/marketplace-hub';
import { useSkillStore } from '../../stores';

const props = defineProps<{ channelId: string }>();
const skillStore = useSkillStore();
const channel = ref<MarketChannel | null>(null);
const items = ref<MarketListing[]>([]);
const loading = ref(false);
const showHidden = ref(false);
const hiddenItems = computed(() => items.value.filter((item) => item.hidden));
const visibleItems = computed(() => showHidden.value ? items.value : items.value.filter((item) => !item.hidden));
const versionsVisible = ref(false);
const versions = ref<MarketListingVersion[]>([]);
const currentItem = ref<MarketListing | null>(null);

async function load() {
  loading.value = true;
  try {
    const channels = await marketplaceHubApi.listChannels('skill');
    if (!('error' in channels)) {
      channel.value = channels.data.items.find((item) => item.id === props.channelId) || null;
    }
    const result = await marketplaceHubApi.listItems(props.channelId);
    items.value = 'error' in result ? [] : result.data || [];
  } finally {
    loading.value = false;
  }
}

async function pull(item: MarketListing) {
  const result = await marketplaceHubApi.pull(item.id);
  if ('error' in result) { ElMessage.error(result.error); return; }
  await skillStore.loadSkills();
  items.value = items.value.map((row) => row.id === item.id ? { ...row, installs: row.installs + 1 } : row);
  ElMessage.success(`已拉取到本地：${item.name}`);
}

async function toggleHidden(item: MarketListing) {
  const result = await marketplaceHubApi.hideListing(item.id, !item.hidden);
  if ('error' in result) { ElMessage.error(result.error); return; }
  items.value = items.value.map((row) => row.id === item.id ? { ...row, hidden: !item.hidden } : row);
}

async function openVersions(item: MarketListing) {
  currentItem.value = item;
  const result = await marketplaceHubApi.listVersions(item.id);
  if ('error' in result) { ElMessage.error(result.error); return; }
  versions.value = result.data || [];
  versionsVisible.value = true;
}

async function restore(versionNo: number) {
  if (!currentItem.value) return;
  const result = await marketplaceHubApi.restoreVersion(currentItem.value.id, versionNo);
  if ('error' in result) { ElMessage.error(result.error); return; }
  const next = result.data;
  items.value = items.value.map((row) => row.id === next.id ? next : row);
  currentItem.value = next;
  await openVersions(next);
  ElMessage.success(`已恢复到 v${versionNo}`);
}

function formatTime(ts: number) {
  return ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '';
}

onMounted(load);
</script>

<style scoped>
.hub-skill-body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 16px 76px; }
.hub-hidden-toggle { margin-bottom: 8px; }
.hub-hidden-toggle .el-button { padding-left: 0; }
.hub-skill-empty { padding: 36px 0; }
.hub-skill-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.hub-skill-card :deep(.el-card__body) { padding: 14px; }
.hub-skill-head { display: flex; gap: 10px; align-items: flex-start; }
.hub-skill-icon {
  width: 42px; height: 42px; flex: none; display: grid; place-items: center;
  border-radius: 10px; color: #fff; background: linear-gradient(135deg, #0ea5e9, #2563eb);
}
.hub-skill-copy { min-width: 0; }
.hub-skill-copy strong { display: block; font-size: 14px; color: var(--color-text); }
.hub-skill-copy span { display: -webkit-box; margin-top: 4px; overflow: hidden; color: var(--color-text-secondary); font-size: 12px; line-height: 1.45; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.hub-skill-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 10px; }
.hub-skill-meta > span { margin-left: auto; color: var(--color-text-tertiary); font-size: 11px; }
.hub-skill-actions { display: flex; gap: 2px; margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--color-border-light); overflow-x: auto; }
.hub-skill-actions .el-button { margin-left: 0; flex: 0 0 auto; }
.hub-version-list { display: flex; flex-direction: column; gap: 8px; }
.hub-version-row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border: 1px solid var(--color-border-light); border-radius: 8px; }
.hub-version-row > div { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.hub-version-row strong { color: var(--color-text); }
.hub-version-row span, .hub-version-row time { color: var(--color-text-secondary); font-size: 12px; }
@media (max-width: 767px) {
  .hub-skill-body { padding: 0 8px 76px; }
  .hub-skill-grid { grid-template-columns: 1fr; gap: 10px; }
}
</style>
