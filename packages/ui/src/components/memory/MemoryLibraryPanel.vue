<template>
  <section class="library-panel">
    <div class="library-toolbar">
      <div class="dimension-tabs" role="tablist" aria-label="记忆维度">
        <button
          v-for="item in dimensions"
          :key="item.value"
          type="button"
          class="dimension-tab"
          :class="{ active: dimension === item.value }"
          @click="switchDimension(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="toolbar-actions">
        <el-select
          v-if="dimension === 'agent'"
          v-model="agentFilter"
          class="agent-filter"
          clearable
          placeholder="全部智能体"
          aria-label="筛选智能体"
          @change="reload(1)"
        >
          <el-option v-for="agent in agents" :key="agent.id" :label="agent.name" :value="agent.id" />
        </el-select>
        <el-input
          v-model="keyword"
          class="library-search"
          clearable
          placeholder="搜索生效记忆"
          :prefix-icon="Search"
          aria-label="搜索生效记忆"
          @keyup.enter="reload(1)"
        />
        <el-button type="primary" :icon="Plus" @click="$emit('create', dimension)">手动添加</el-button>
      </div>
    </div>

    <div ref="tableBodyRef" class="library-table">
      <div v-if="store.loading" class="table-loading" aria-busy="true">
        <el-skeleton v-for="n in 5" :key="n" :rows="1" animated />
      </div>
      <el-empty
        v-else-if="!store.rows.length"
        :image-size="76"
        :description="keyword ? '没有匹配的记忆' : '暂无记忆'"
      >
        <template #description>
          <div class="empty-copy">
            <strong>{{ keyword ? '没有匹配的记忆' : '还没有生效记忆' }}</strong>
            <span>对话中会沉淀候选，也可以手动添加。</span>
          </div>
        </template>
      </el-empty>
      <template v-else-if="!isMobile">
        <div class="memory-row memory-row-head" role="row">
          <span>记忆内容</span>
          <span>类别</span>
          <span>主题</span>
          <span>来源</span>
          <span>最近使用</span>
          <span>使用</span>
          <span>操作</span>
        </div>
        <div
          v-for="row in store.rows"
          :key="row.id"
          class="memory-row"
          role="row"
          tabindex="0"
          @keydown.enter="$emit('edit', row)"
        >
          <span class="memory-main">
            <strong>{{ row.content }}</strong>
            <small>{{ row.agent_id ? agentName(row.agent_id) : '个人画像' }}</small>
          </span>
          <span><span class="kind-tag">{{ memoryKindLabel(row.kind) }}</span></span>
          <span class="node-cell">{{ nodePathOf(row) }}</span>
          <span class="source-inline">
            <MessageSquare v-if="memorySourceLabel(row) === '对话原文'" :size="13" />
            <Sparkles v-else-if="memorySourceLabel(row) === '记忆建议'" :size="13" />
            <FolderGit2 v-else :size="13" />
            {{ memorySourceLabel(row) }}
          </span>
          <span class="time-cell">{{ formatMemoryTime(row.last_used_at || row.created_at) }}</span>
          <span class="use-count">{{ row.use_count || 0 }}</span>
          <span class="row-actions">
            <el-button link type="primary" :icon="Pencil" @click="$emit('edit', row)">编辑</el-button>
            <el-button link type="danger" :icon="Trash2" @click="remove(row)">删除</el-button>
          </span>
        </div>
      </template>
      <div v-else class="memory-card-list">
        <article v-for="row in store.rows" :key="row.id" class="memory-card">
          <p>{{ row.content }}</p>
          <div class="memory-card-meta">
            <span class="kind-tag">{{ memoryKindLabel(row.kind) }}</span>
            <span>{{ memorySourceLabel(row) }}</span>
            <span>用过 {{ row.use_count || 0 }} 次</span>
          </div>
          <div class="memory-card-actions">
            <el-button size="small" :icon="Pencil" @click="$emit('edit', row)">编辑</el-button>
            <el-button size="small" type="danger" plain :icon="Trash2" @click="remove(row)">删除</el-button>
          </div>
        </article>
      </div>
    </div>

    <div class="library-pagination">
      <el-config-provider :locale="zhCn">
        <el-pagination
          :current-page="store.page"
          :page-size="store.pageSize"
          :page-sizes="[10, 20, 50, 100]"
          :total="store.total"
          layout="sizes, total, prev, pager, next"
          background
          @current-change="reload"
          @size-change="(n: number) => { store.pageSize = n; reload(1); }"
        />
      </el-config-provider>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import {
  FolderGit2, MessageSquare, Pencil, Plus, Search, Sparkles, Trash2,
} from 'lucide-vue-next';
import { useMemoryStore, type MemoryDimension, type MemoryRow } from '../../stores/memory';
import { useIsMobile } from '../../composables/useIsMobile';
import { formatMemoryTime, memoryKindLabel, memorySourceLabel, parseMemoryJson } from './memory-utils';

function nodePathOf(row: MemoryRow): string {
  return parseMemoryJson<Record<string, any>>(row.source_json, {}).nodePath || '未分类';
}

interface AgentOption {
  id: string;
  name: string;
}

defineProps<{ agents: AgentOption[] }>();
const emit = defineEmits<{
  create: [dimension: MemoryDimension];
  edit: [row: MemoryRow];
  changed: [];
}>();

const store = useMemoryStore();
const isMobile = useIsMobile();
const dimension = ref<MemoryDimension>(store.dimension);
const agentFilter = ref('');
const keyword = ref('');
const tableBodyRef = ref<HTMLElement | null>(null);

const dimensions: Array<{ value: MemoryDimension; label: string }> = [
  { value: 'profile', label: '用户画像' },
  { value: 'agent', label: '智能体' },
  { value: 'daily', label: '每日' },
  { value: 'session', label: '会话' },
  { value: 'pet', label: '宠物' },
];

async function reload(page = 1) {
  try {
    await store.loadMemories({
      dimension: dimension.value,
      agentId: agentFilter.value,
      keyword: keyword.value,
      page,
    });
    // 换页/筛选后表格滚动归位到顶部，避免停留在上一页的滚动深度
    tableBodyRef.value?.scrollTo({ top: 0 });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载记忆失败');
  }
}

function switchDimension(value: MemoryDimension) {
  dimension.value = value;
  agentFilter.value = '';
  keyword.value = '';
  reload(1);
}

function agentName(id: string): string {
  return '智能体记忆';
}

async function remove(row: MemoryRow) {
  try {
    await ElMessageBox.confirm(
      `删除后会进入 ${store.governanceConfig.restoreDays} 天恢复窗口，期间可以恢复。`,
      '删除记忆',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'yz-confirm-danger',
      },
    );
  } catch {
    return;
  }
  try {
    await store.deleteMemory(row.id);
    await Promise.all([store.loadGovernanceStats(), store.loadTombstones()]);
    ElMessage.success('已移入恢复区');
    emit('changed');
    await reload(store.rows.length <= 1 && store.page > 1 ? store.page - 1 : store.page);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '删除失败');
  }
}

defineExpose({ reload, dimension });
</script>

<style scoped>
.library-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.dimension-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.dimension-tab {
  min-height: 31px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
}

.dimension-tab:hover {
  background: var(--color-surface-hover);
}

.dimension-tab.active {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 650;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.agent-filter {
  width: 150px;
}

.library-search {
  width: 220px;
}

/* 面板自持高度：工具栏/分页固定，表格区独立滚动（2026-12-08，不再整页滚动）。
   ★ 不用 calc(100vh-...)——概览条/Tab 高度变化就撑破；改为 flex 弹性吃满父容器 */
.library-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.library-toolbar {
  flex: none;
}

.library-table {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.library-pagination {
  flex: none;
}

.table-loading {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
}

.memory-row {
  display: grid;
  grid-template-columns: minmax(260px, 2.4fr) 72px minmax(110px, 1fr) 104px 96px 52px 118px;
  min-height: 52px;
  align-items: center;
  gap: var(--space-3);
  padding: 8px 16px;
  border-bottom: 1px solid var(--color-border);
  font-size: var(--font-size-sm);
}

.memory-row:last-child {
  border-bottom: 0;
}

.memory-row:not(.memory-row-head):hover {
  background: color-mix(in srgb, var(--color-bg) 48%, var(--color-surface));
}

.memory-row-head {
  position: sticky;
  top: 0;
  z-index: 1;
  min-height: 36px;
  border-bottom: 1px solid var(--color-border);
  /* 吸顶行头：皮肤模式透出壁纸的半透小背板，普通模式回退实色遮挡滚动 */
  background: var(--glass-bg-panel-sm, var(--color-bg));
  backdrop-filter: var(--glass-filter, none);
  -webkit-backdrop-filter: var(--glass-filter, none);
  color: var(--color-text-tertiary);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.04em;
}

.memory-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.memory-main strong {
  overflow: hidden;
  font-size: var(--font-size-sm);
  font-weight: 550;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.memory-main small {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kind-tag {
  display: inline-flex;
  width: fit-content;
  min-height: 20px;
  align-items: center;
  padding: 0 7px;
  border-radius: var(--radius-xs);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 10px;
  font-weight: 650;
}

.source-inline {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-cell {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.time-cell,
.use-count {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  white-space: nowrap;
}

.row-actions :deep(.el-button + .el-button) {
  margin-left: 8px;
}

.memory-card-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 0;
  background: var(--color-bg);
}

.memory-card {
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.memory-card p {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-base);
  line-height: 1.55;
}

.memory-card-meta,
.memory-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-secondary);
  font-size: 10px;
}

.memory-card-actions {
  margin-top: var(--space-3);
}

/* ★ 2026-12-08：分页条固定底栏（不再贴内容流动），换页时高度稳定不跳动 */
.library-pagination {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  min-height: 44px;
  border-top: 1px solid var(--color-border);
  padding: 0 4px;
}

.library-pagination :deep(.el-pagination) {
  --el-pagination-height: 30px;
}

.library-pagination :deep(.el-pagination .el-select) {
  width: 96px;
}

/* ★ 2026-12-08：total 文字宽度随数据量变化会左右推挤 sizes 下拉框（用户反馈"跳来跳去"），
   固定 total 宽度消除抖动；sizes 已放到 layout 最前不受页码区宽度变化影响 */
.library-pagination :deep(.el-pagination__total) {
  min-width: 72px;
}

.empty-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.empty-copy strong {
  color: var(--color-text);
}

.empty-copy span {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

@media (max-width: 1050px) {
  .library-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .toolbar-actions {
    flex-wrap: wrap;
  }
}

@media (max-width: 767px) {
  .library-panel {
    height: auto;
    min-height: 0;
  }

  .library-table {
    overflow-y: visible;
  }

  .memory-row-head {
    position: static;
  }

  .toolbar-actions {
    display: grid;
    grid-template-columns: 1fr auto;
  }

  .agent-filter,
  .library-search {
    width: 100%;
    grid-column: 1 / -1;
  }
}
</style>
