<template>
  <section class="history-layout">
    <div class="history-main">
      <header class="history-heading">
        <div>
          <h3>最近的记忆变更</h3>
          <p>自动处理、人工确认和恢复都会留下记录。</p>
        </div>
        <el-button :icon="RefreshCw" @click="loadAll">刷新</el-button>
      </header>

      <FilterBar class="history-filterbar" aria-label="记忆变更筛选">
        <el-select v-model="actorFilter" class="history-filter-actor" aria-label="按操作来源筛选" @change="applyFilters">
          <el-option label="全部来源" value="all" />
          <el-option label="人工操作" value="human" />
          <el-option label="自动处理" value="automated" />
          <el-option label="工具/系统" value="system" />
          <el-option label="拒绝建议" value="rejected" />
          <el-option label="撤销记录" value="undo" />
        </el-select>
        <el-select v-model="timeFilter" class="history-filter-time" aria-label="按时间筛选" @change="applyFilters">
          <el-option label="全部时间" :value="0" />
          <el-option label="最近 7 天" :value="7" />
          <el-option label="最近 30 天" :value="30" />
          <el-option label="最近 90 天" :value="90" />
        </el-select>
        <el-input
          v-model="keyword"
          class="history-filter-keyword"
          clearable
          placeholder="搜索动作、执行者或记录内容"
          aria-label="搜索记忆变更"
          @keyup.enter="applyFilters"
          @clear="applyFilters"
        />
        <template #actions>
          <el-button class="history-filter-apply" :icon="Search" aria-label="应用记忆变更筛选" @click="applyFilters" />
        </template>
      </FilterBar>

      <div class="timeline">
        <div v-if="store.governanceLoading" class="timeline-loading" aria-busy="true">
          <el-skeleton v-for="n in 5" :key="n" :rows="2" animated />
        </div>
        <el-empty v-else-if="!store.decisions.length" :image-size="72" description="还没有记忆变更记录，新增或更新记忆后会显示在这里" />
        <article v-for="decision in store.decisions" v-else :key="decision.id" class="timeline-item">
          <span class="timeline-icon" :class="decisionTone(decision)">
            <component :is="decisionIcon(decision)" :size="16" />
          </span>
          <div class="timeline-copy">
            <div class="timeline-title">
              <strong>{{ decisionLabel(decision.action) }}</strong>
              <time>{{ formatMemoryTime(decision.created_at) }}</time>
            </div>
            <p>{{ decisionSummary(decision) }}</p>
            <div class="timeline-actions">
              <span class="actor-pill">{{ actorLabel(decision.actor_type) }}</span>
              <el-button
                v-if="decision.undoable"
                text
                type="primary"
                :icon="RotateCcw"
                @click="undo(decision)"
              >撤销</el-button>
            </div>
          </div>
        </article>
      </div>
      <div v-if="store.decisionTotal > decisionPageSize" class="history-pagination">
        <span>共 {{ store.decisionTotal }} 条</span>
        <el-pagination
          v-model:current-page="decisionPage"
          :page-size="decisionPageSize"
          :total="store.decisionTotal"
          layout="prev, pager, next"
          background
          small
          @current-change="loadDecisions"
        />
      </div>
    </div>

    <aside class="recovery-aside">
      <div class="recovery-heading">
        <div>
          <h3>可恢复记忆</h3>
          <p>删除和替代前的副本。</p>
        </div>
        <span>{{ store.tombstones.length }}</span>
      </div>
      <div v-if="!store.tombstones.length" class="recovery-empty">
        <ArchiveRestore :size="24" />
        <p>没有待恢复的记忆，当前版本已是最新</p>
      </div>
      <div v-else class="recovery-list">
        <article v-for="tomb in store.tombstones" :key="tomb.id" class="recovery-card">
          <p>{{ tombstoneContent(tomb) }}</p>
          <small>可恢复至 {{ formatMemoryTime(tomb.restore_until) }}</small>
          <el-button size="small" :icon="ArchiveRestore" @click="restore(tomb)">恢复</el-button>
        </article>
      </div>
    </aside>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArchiveRestore, Bot, CheckCheck, GitMerge, RefreshCw, RotateCcw, Search, ShieldCheck, Trash2, UserRoundCheck,
} from 'lucide-vue-next';
import {
  useMemoryStore,
  type MemoryDecisionRow,
  type MemoryTombstoneRow,
} from '../../stores/memory';
import { formatMemoryTime, parseMemoryJson } from './memory-utils';
import FilterBar from '../common/FilterBar.vue';

const emit = defineEmits<{ changed: [] }>();
const store = useMemoryStore();
const actorFilter = ref<'all' | 'human' | 'automated' | 'system' | 'rejected' | 'undo'>('all');
const timeFilter = ref<0 | 7 | 30 | 90>(0);
const keyword = ref('');
const decisionPage = ref(1);
const decisionPageSize = 20;

async function loadDecisions() {
  await store.loadDecisions({
    page: decisionPage.value,
    pageSize: decisionPageSize,
    category: actorFilter.value,
    keyword: keyword.value,
    days: timeFilter.value,
  });
  if (!store.decisions.length && decisionPage.value > 1) {
    decisionPage.value = 1;
    await store.loadDecisions({
      page: 1,
      pageSize: decisionPageSize,
      category: actorFilter.value,
      keyword: keyword.value,
      days: timeFilter.value,
    });
  }
}

async function applyFilters() {
  decisionPage.value = 1;
  await loadDecisions().catch((error) => {
    ElMessage.error(error instanceof Error ? error.message : '筛选失败');
  });
}

async function loadAll() {
  try {
    await Promise.all([
      loadDecisions(),
      store.loadTombstones(),
      store.loadGovernanceStats(),
    ]);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载变更记录失败');
  }
}

function actorLabel(actorType: string): string {
  if (actorType === 'policy') return '省心/平衡规则';
  if (actorType === 'tool') return '工具写入';
  if (actorType === 'workflow') return '工作流';
  if (actorType === 'system') return '系统操作';
  return '人工操作';
}

function decisionLabel(action: string): string {
  if (action.startsWith('approve:')) {
    const inner = action.split(':')[1];
    return ({
      add: '确认新增记忆',
      merge: '确认合并记忆',
      supersede: '确认替代旧记忆',
      promote: '确认提升为长期记忆',
      delete: '确认删除记忆',
      archive: '确认归档记忆',
    } as Record<string, string>)[inner] || '确认记忆变更';
  }
  if (action === 'reject') return '忽略记忆建议';
  if (action === 'manual:create') return '手动新增记忆';
  if (action === 'manual:update') return '手动编辑记忆';
  if (action === 'manual:delete') return '手动删除记忆';
  if (action === 'manual:restore') return '恢复已删除记忆';
  if (action === 'tool:create') return '工具新增记忆';
  if (action.startsWith('space-memory:')) return '空间记忆写入';
  if (action.startsWith('undo:')) return '撤销记忆操作';
  return '记忆变更';
}

function decisionIcon(decision: MemoryDecisionRow) {
  if (decision.action.includes('delete')) return Trash2;
  if (decision.action.includes('merge')) return GitMerge;
  if (decision.action.startsWith('undo:')) return RotateCcw;
  if (decision.actor_type === 'policy') return Bot;
  if (decision.action.includes('create') || decision.action.includes('restore')) return CheckCheck;
  return UserRoundCheck;
}

function decisionTone(decision: MemoryDecisionRow): string {
  if (decision.action.includes('delete')) return 'danger';
  if (decision.action.startsWith('undo:')) return 'warning';
  if (decision.actor_type === 'policy') return 'primary';
  return 'success';
}

function decisionSummary(decision: MemoryDecisionRow): string {
  const after = parseMemoryJson<Record<string, any>>(decision.after_json, {});
  const memoryCount = Array.isArray(after.memoryIds) ? after.memoryIds.length : 0;
  const deletedCount = Array.isArray(after.deletedMemoryIds) ? after.deletedMemoryIds.length : 0;
  if (deletedCount) return `已处理 ${deletedCount} 条记忆，删除前已保存恢复副本。`;
  if (memoryCount) return `已写入 ${memoryCount} 条正式记忆，来源与决定均可追溯。`;
  if (decision.action === 'reject') return '候选没有进入正式记忆，当前召回不受影响。';
  return '该操作已写入不可变的记忆决策记录。';
}

async function undo(decision: MemoryDecisionRow) {
  try {
    await store.undoDecision(decision.id);
    await loadAll();
    ElMessage.success('已撤销这次记忆操作');
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '撤销失败');
  }
}

function tombstoneContent(tomb: MemoryTombstoneRow): string {
  const snapshot = parseMemoryJson<Record<string, any>>(tomb.snapshot_json, {});
  return String(snapshot.content || '已删除记忆');
}

async function restore(tomb: MemoryTombstoneRow) {
  try {
    await store.restoreTombstone(tomb.id);
    await loadAll();
    ElMessage.success('记忆已恢复并重新生效');
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '恢复失败');
  }
}

onMounted(loadAll);
</script>

<style scoped>
.history-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  align-items: start;
  gap: var(--space-4);
  /* ★ 2026-12-08：自持高度、时间线独立滚动（统一整页不滚动） */
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.history-main {
  min-width: 0;
  overflow-y: auto;
}

.history-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.history-heading h3,
.recovery-heading h3 {
  margin: 0 0 3px;
  font-size: var(--font-size-md);
}

.history-heading p,
.recovery-heading p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.history-filterbar {
  margin-bottom: var(--space-3);
}

.history-filter-actor {
  width: 132px;
}

.history-filter-time {
  width: 120px;
}

.history-filter-keyword {
  flex: 1 1 180px;
  min-width: 0;
}

.history-filter-apply {
  width: var(--ctl-h, 32px);
  padding: 0;
}

.timeline {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.timeline-loading {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
}

.timeline-item {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: var(--space-3);
  padding: 16px;
  border-bottom: 1px solid var(--color-border);
}

.timeline-item:last-child {
  border-bottom: 0;
}

.history-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) 0;
}

.history-pagination > span {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.timeline-icon {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 50%;
}

.timeline-icon.success {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.timeline-icon.primary {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.timeline-icon.warning {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.timeline-icon.danger {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}

.timeline-title,
.timeline-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.timeline-title {
  justify-content: space-between;
}

.timeline-title strong {
  font-size: var(--font-size-sm);
}

.timeline-title time {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.timeline-copy p {
  margin: 4px 0 8px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.actor-pill {
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 9px;
}

.recovery-aside {
  position: sticky;
  top: 72px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.recovery-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
}

.recovery-heading > span {
  display: grid;
  min-width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
}

.recovery-empty {
  display: flex;
  min-height: 140px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: var(--space-2);
  color: var(--color-text-tertiary);
}

.recovery-empty p {
  margin: 0;
  font-size: var(--font-size-xs);
}

.recovery-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.recovery-card {
  padding: 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-bg) 40%, var(--color-surface));
}

.recovery-card p {
  display: -webkit-box;
  margin: 0 0 5px;
  overflow: hidden;
  font-size: var(--font-size-xs);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.recovery-card small {
  display: block;
  margin-bottom: 8px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

@media (max-width: 1050px) {
  .history-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .recovery-aside {
    position: static;
  }
}

@media (max-width: 767px) {
  .history-heading {
    flex-direction: column;
  }

  .timeline-title {
    align-items: flex-start;
    flex-direction: column;
  }

  .history-filter-actor,
  .history-filter-time {
    flex: 1 1 120px;
    width: auto;
  }

  .history-filter-keyword {
    flex: 1 1 100%;
  }

  .history-pagination {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
