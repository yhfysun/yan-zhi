<template>
  <section class="review-panel">
    <div class="review-toolbar">
      <div class="filter-chips" role="group" aria-label="筛选待确认记忆">
        <button
          v-for="item in filters"
          :key="item.value"
          type="button"
          class="filter-chip"
          :class="{ active: filter === item.value }"
          @click="filter = item.value"
        >
          {{ item.label }}
          <span>{{ item.count }}</span>
        </button>
      </div>
      <el-input
        v-model="keyword"
        class="review-search"
        clearable
        placeholder="搜索建议"
        :prefix-icon="Search"
        aria-label="搜索建议记忆"
      />
    </div>

    <div v-if="selectedIds.length" class="bulk-bar">
      <span><strong>{{ selectedIds.length }}</strong> 条已选择</span>
      <div>
        <el-button :icon="X" @click="bulkDecision('reject')">忽略</el-button>
        <el-button type="primary" :icon="Check" @click="bulkDecision('approve')">批量确认</el-button>
      </div>
    </div>

    <div class="review-grid">
      <section class="review-list-pane" aria-label="待确认列表">
        <header class="pane-heading">
          <div>
            <h3>需要你决定</h3>
            <span>{{ visibleCandidates.length }} 条建议</span>
          </div>
          <el-tooltip content="刷新记忆建议" placement="top">
            <el-button :icon="RefreshCw" circle size="small" aria-label="刷新记忆建议" @click="refresh" />
          </el-tooltip>
        </header>

        <div v-if="store.candidatesLoading" class="review-skeleton" aria-busy="true">
          <el-skeleton v-for="n in 4" :key="n" :rows="2" animated />
        </div>
        <div v-else-if="visibleCandidates.length" class="review-list" role="list">
          <article
            v-for="candidate in visibleCandidates"
            :key="candidate.id"
            class="review-card"
            :class="{ selected: selected?.id === candidate.id }"
            :data-candidate-id="candidate.id"
            role="listitem"
            tabindex="0"
            @click="selectCandidate(candidate)"
            @keydown.enter="selectCandidate(candidate)"
            @keydown.space.prevent="selectCandidate(candidate)"
          >
            <el-checkbox
              :model-value="selectedIds.includes(candidate.id)"
              class="review-check"
              :aria-label="`选择 ${candidate.title}`"
              @click.stop
              @change="toggleSelected(candidate.id, Boolean($event))"
            />
            <div class="review-card-body">
              <div class="review-card-top">
                <span class="candidate-type">
                  <component :is="candidateIcon(candidate)" :size="14" aria-hidden="true" />
                  {{ candidateActionLabel(candidate.action) }}
                </span>
                <time>{{ formatMemoryTime(candidate.created_at) }}</time>
              </div>
              <h4>{{ candidate.title }}</h4>
              <p>{{ candidate.content }}</p>
              <div class="review-meta">
                <span class="risk-pill" :class="candidate.risk">
                  <ShieldAlert v-if="candidate.risk === 'high'" :size="12" />
                  <CircleAlert v-else :size="12" />
                  {{ candidateRiskLabel(candidate.risk) }}
                </span>
                <span class="meta-pill">{{ memoryKindLabel(candidate.kind) }}</span>
                <span class="meta-pill">{{ memoryScopeLabel(candidate.scope_type) }}</span>
              </div>
            </div>
          </article>
        </div>
        <el-empty
          v-else
          :image-size="72"
          :description="keyword ? '没有匹配的建议' : '目前没有需要确认的记忆'"
        >
          <template #description>
            <div class="empty-copy">
              <strong>{{ keyword ? '没有匹配的建议' : '都处理完了' }}</strong>
              <span>新的高风险建议会汇总在这里，不会打断对话。</span>
            </div>
          </template>
        </el-empty>
      </section>

      <Teleport to="body" :disabled="!isMobile">
        <section
          ref="detailRef"
          class="review-detail"
          :class="{ 'mobile-open': mobileDetailOpen }"
          :role="isMobile ? 'dialog' : undefined"
          :aria-modal="isMobile ? 'true' : undefined"
          aria-labelledby="memory-review-detail-title"
          aria-live="polite"
          aria-label="记忆建议详情"
          :tabindex="isMobile ? -1 : undefined"
          @keydown="handleDetailKeydown"
        >
        <template v-if="selected">
          <header class="detail-head">
            <div>
              <div class="detail-badges">
                <span class="candidate-type">
                  <component :is="candidateIcon(selected)" :size="15" aria-hidden="true" />
                  {{ candidateActionLabel(selected.action) }}
                </span>
                <span class="risk-pill" :class="selected.risk">{{ candidateRiskLabel(selected.risk) }}</span>
              </div>
              <h3 id="memory-review-detail-title">{{ selected.title }}</h3>
              <p>
                置信度 {{ Math.round(Number(selected.confidence) * 100) }}% ·
                {{ memoryScopeLabel(selected.scope_type) }} ·
                {{ memoryKindLabel(selected.kind) }}
              </p>
            </div>
            <el-button
              v-if="isMobile"
              ref="closeButtonRef"
              class="mobile-close"
              :icon="X"
              circle
              aria-label="返回列表"
              @click="closeMobileDetail()"
            />
          </header>

          <div class="detail-body">
            <section class="detail-block">
              <h4><Brain :size="15" />建议记忆</h4>
              <el-input
                v-if="editing"
                v-model="editedContent"
                type="textarea"
                :rows="4"
                aria-label="编辑建议记忆"
              />
              <p v-else class="memory-content">{{ selected.content }}</p>
              <div class="detail-source-meta">
                <span>{{ memoryScopeLabel(selected.scope_type) }} · {{ memoryKindLabel(selected.kind) }}</span>
                <span>{{ formatMemoryTime(selected.created_at) }}</span>
              </div>
            </section>

            <section class="detail-block reason-block">
              <h4><Sparkles :size="15" />为什么建议处理</h4>
              <ul class="reason-list">
                <li v-for="(reason, index) in candidateReasons" :key="index">
                  <Check :size="13" />
                  <span>{{ reason }}</span>
                </li>
              </ul>
            </section>

            <section v-if="conflictText" class="detail-block">
              <h4><GitCompareArrows :size="15" />冲突说明</h4>
              <div class="conflict-box">
                <small>可能被替代的旧记忆</small>
                <p>{{ conflictText }}</p>
              </div>
            </section>

            <section class="detail-block">
              <h4><MessageSquareQuote :size="15" />来源与依据</h4>
              <blockquote>{{ sourceEvidence || '来源对话未提供额外摘要。' }}</blockquote>
              <div class="detail-source-meta">
                <span>{{ sourceLabel }}</span>
                <span v-if="selected.conversation_id">会话 {{ selected.conversation_id.slice(0, 10) }}</span>
                <span v-if="source.nodePath">建议节点 {{ source.nodePath }}</span>
              </div>
            </section>

            <section v-if="selected.action === 'delete' || selected.action === 'archive'" class="delete-impact">
              <ArchiveRestore :size="18" />
              <p>删除后会进入 {{ store.governanceConfig.restoreDays }} 天恢复窗口，期间可以完整恢复。</p>
            </section>
          </div>

          <footer class="detail-actions">
            <el-button :icon="X" @click="decide('reject')">忽略建议</el-button>
            <div>
              <template v-if="editing">
                <el-button @click="cancelEdit">取消</el-button>
                <el-button type="primary" :icon="Check" @click="saveEdit">保存修改</el-button>
              </template>
              <template v-else>
                <el-button :icon="Pencil" @click="startEdit">编辑</el-button>
                <el-button type="primary" :icon="Check" @click="decide('approve')">
                  {{ selected.action === 'delete' ? '确认删除' : '确认采用' }}
                </el-button>
              </template>
            </div>
          </footer>
        </template>

        <el-empty v-else :image-size="64" description="选择一条建议查看详情" />
        </section>
      </Teleport>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArchiveRestore, Brain, Check, CircleAlert, GitCompareArrows, GitMerge, MessageSquareQuote,
  Pencil, RefreshCw, Search, ShieldAlert, Sparkles, Trash2, TrendingUp, X,
} from 'lucide-vue-next';
import { useMemoryStore, type MemoryCandidateRow } from '../../stores/memory';
import { useIsMobile } from '../../composables/useIsMobile';
import {
  candidateActionLabel, candidateRiskLabel, formatMemoryTime, memoryKindLabel,
  memoryScopeLabel, parseMemoryJson,
} from './memory-utils';

const emit = defineEmits<{ changed: [] }>();
const store = useMemoryStore();
const isMobile = useIsMobile();
const filter = ref<'all' | 'high' | 'delete' | 'merge'>('all');
const keyword = ref('');
const selectedId = ref('');
const selectedIds = ref<string[]>([]);
const editing = ref(false);
const editedContent = ref('');
const mobileDetailOpen = ref(false);
const detailRef = ref<HTMLElement | null>(null);
const closeButtonRef = ref<any>(null);
let previousBodyOverflow = '';
let detailHistoryPushed = false;

const filters = computed(() => [
  { value: 'all', label: '全部', count: store.candidates.length },
  { value: 'high', label: '高风险', count: store.candidates.filter((item) => item.risk === 'high').length },
  { value: 'delete', label: '删除提案', count: store.candidates.filter((item) => item.action === 'delete').length },
  { value: 'merge', label: '合并', count: store.candidates.filter((item) => item.action === 'merge').length },
] as Array<{ value: typeof filter.value; label: string; count: number }>);

const visibleCandidates = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return store.candidates.filter((candidate) => {
    if (filter.value === 'high' && candidate.risk !== 'high') return false;
    if (filter.value === 'delete' && !['delete', 'archive'].includes(candidate.action)) return false;
    if (filter.value === 'merge' && candidate.action !== 'merge') return false;
    if (!q) return true;
    return [candidate.title, candidate.content, candidate.kind, candidate.scope_type]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
});

const selected = computed(() => {
  return visibleCandidates.value.find((item) => item.id === selectedId.value)
    || visibleCandidates.value[0]
    || null;
});

const candidateReasons = computed(() => {
  if (!selected.value) return [];
  const reasons = parseMemoryJson<string[]>(selected.value.reasons_json, []);
  return reasons.length ? reasons : ['该建议尚未附详细理由，请结合来源判断。'];
});

const source = computed(() => parseMemoryJson<Record<string, any>>(selected.value?.source_json, {}));
const sourceEvidence = computed(() => String(source.value.evidence || source.value.conflictText || ''));
const conflictText = computed(() => String(source.value.conflictsWith || ''));
const sourceLabel = computed(() => {
  if (source.value.sourceType === 'user_statement') return '来自用户直接陈述';
  if (source.value.sourceType === 'dreaming') return '来自后台记忆整理';
  if (source.value.sourceType === 'flush') return '来自压缩前记忆抢救';
  return '来自助手推断';
});

watch(selected, (candidate) => {
  if (!candidate) return;
  selectedId.value = candidate.id;
  editing.value = false;
  editedContent.value = candidate.content;
});

function candidateIcon(candidate: MemoryCandidateRow) {
  if (candidate.action === 'delete') return Trash2;
  if (candidate.action === 'merge') return GitMerge;
  if (candidate.action === 'supersede') return GitCompareArrows;
  if (candidate.action === 'promote') return TrendingUp;
  return Sparkles;
}

function selectCandidate(candidate: MemoryCandidateRow) {
  selectedId.value = candidate.id;
  editing.value = false;
  editedContent.value = candidate.content;
  if (isMobile.value) {
    if (!mobileDetailOpen.value) {
      history.pushState(
        { ...(history.state || {}), yzMemoryDetail: candidate.id },
        '',
        location.href,
      );
      detailHistoryPushed = true;
    }
    mobileDetailOpen.value = true;
  }
}

function closeMobileDetail(fromPopState = false) {
  if (!mobileDetailOpen.value) return;
  mobileDetailOpen.value = false;
  editing.value = false;
  if (detailHistoryPushed && !fromPopState) history.back();
  detailHistoryPushed = false;
  nextTick(() => {
    const targetId = selectedId.value;
    const target = [...document.querySelectorAll<HTMLElement>('[data-candidate-id]')]
      .find((element) => element.dataset.candidateId === targetId);
    target?.focus();
  });
}

function detailFocusables(): HTMLElement[] {
  const root = detailRef.value;
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.getClientRects().length > 0 || element === document.activeElement);
}

function handleDetailKeydown(event: KeyboardEvent) {
  if (!isMobile.value || !mobileDetailOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeMobileDetail();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusables = detailFocusables();
  if (!focusables.length) {
    event.preventDefault();
    detailRef.value?.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && mobileDetailOpen.value) {
    event.preventDefault();
    closeMobileDetail();
  }
}

function handlePopState() {
  if (!mobileDetailOpen.value) return;
  detailHistoryPushed = false;
  closeMobileDetail(true);
}

function toggleSelected(id: string, checked: boolean) {
  selectedIds.value = checked
    ? [...new Set([...selectedIds.value, id])]
    : selectedIds.value.filter((item) => item !== id);
}

function startEdit() {
  if (!selected.value) return;
  editedContent.value = selected.value.content;
  editing.value = true;
}

function saveEdit() {
  if (!editedContent.value.trim()) {
    ElMessage.warning('记忆内容不能为空');
    return;
  }
  editing.value = false;
  ElMessage.success('修改已暂存，确认后才会生效');
}

function cancelEdit() {
  editing.value = false;
  editedContent.value = selected.value?.content || '';
}

async function decide(decision: 'approve' | 'reject') {
  if (!selected.value) return;
  const candidateId = selected.value.id;
  const contentToSubmit = editedContent.value !== selected.value.content ? editedContent.value.trim() : undefined;
  try {
    await store.decideCandidate(candidateId, decision, {
      content: contentToSubmit,
    });
    selectedIds.value = selectedIds.value.filter((id) => id !== candidateId);
    closeMobileDetail();
    ElMessage.success(decision === 'approve' ? '记忆变更已生效' : '已忽略这条建议');
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '处理失败');
  }
}

async function bulkDecision(decision: 'approve' | 'reject') {
  if (!selectedIds.value.length) return;
  try {
    const result = await store.decideCandidates(selectedIds.value, decision);
    const count = Number(result?.processed || selectedIds.value.length);
    selectedIds.value = [];
    ElMessage.success(decision === 'approve' ? `已确认 ${count} 条记忆建议` : `已忽略 ${count} 条建议`);
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '批量处理失败');
  }
}

async function refresh() {
  try {
    await Promise.all([store.loadCandidates(), store.loadGovernanceStats()]);
    emit('changed');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '刷新失败');
  }
}

onMounted(() => {
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('keydown', handleWindowKeydown);
  if (!store.candidates.length) {
    store.loadCandidates().catch(() => {});
  }
});

watch(mobileDetailOpen, async (open) => {
  if (open) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    await nextTick();
    const closeButton = detailRef.value?.querySelector<HTMLElement>('.mobile-close');
    (closeButton || closeButtonRef.value)?.focus?.();
  } else {
    document.body.style.overflow = previousBodyOverflow;
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('popstate', handlePopState);
  window.removeEventListener('keydown', handleWindowKeydown);
  document.body.style.overflow = previousBodyOverflow;
});
</script>

<style scoped>
.review-panel {
  min-width: 0;
}

.review-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.filter-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.filter-chip {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
}

.filter-chip span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.filter-chip:hover {
  border-color: var(--color-border-strong);
  color: var(--color-text);
}

.filter-chip.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 650;
}

.filter-chip.active span {
  color: var(--color-primary);
}

.review-search {
  width: 210px;
}

.bulk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
  padding: 8px 10px 8px 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 26%, transparent);
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-size: var(--font-size-sm);
}

.bulk-bar > div {
  display: flex;
  gap: var(--space-2);
}

.review-grid {
  display: grid;
  grid-template-columns: minmax(320px, 390px) minmax(0, 1fr);
  /* ★ 2026-12-08：flex 弹性高度（由 MemoryManage 统一分配），内部滚动 */
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.review-list-pane {
  min-width: 0;
  border-right: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-bg) 42%, var(--color-surface));
}

.pane-heading {
  display: flex;
  min-height: 62px;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 10px 12px 10px 16px;
  border-bottom: 1px solid var(--color-border);
}

.pane-heading h3 {
  margin: 0 0 2px;
  font-size: var(--font-size-base);
}

.pane-heading span {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.review-list {
  display: flex;
  flex-direction: column;
  padding: var(--space-2);
}

.review-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
}

.review-card {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: var(--space-2);
  padding: 12px 10px 12px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.review-card + .review-card {
  margin-top: 2px;
}

.review-card:hover {
  background: var(--color-surface);
}

.review-card.selected {
  border-color: color-mix(in srgb, var(--color-primary) 34%, var(--color-border));
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}

.review-check {
  margin-top: 2px;
}

.review-card-body {
  min-width: 0;
}

.review-card-top,
.review-meta,
.detail-badges,
.detail-source-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.review-card-top {
  justify-content: space-between;
}

.candidate-type {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 650;
}

.review-card time {
  flex: none;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.review-card h4 {
  margin: 7px 0 5px;
  overflow: hidden;
  font-size: var(--font-size-base);
  line-height: 1.42;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-card p {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.review-meta {
  flex-wrap: wrap;
  margin-top: var(--space-2);
}

.risk-pill,
.meta-pill {
  display: inline-flex;
  min-height: 21px;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border-radius: var(--radius-xs);
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 10px;
  font-weight: 600;
}

.risk-pill.high {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}

.risk-pill.medium {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.risk-pill.low {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.review-detail {
  display: flex;
  min-width: 0;
  flex-direction: column;
  background: var(--color-surface);
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  padding: 20px 22px 16px;
  border-bottom: 1px solid var(--color-border);
}

.detail-head h3 {
  margin: 7px 0 3px;
  font-size: 18px;
  line-height: 1.35;
}

.detail-head p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.mobile-close {
  display: none;
}

.detail-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
  padding: 18px 22px;
}

.detail-block {
  padding: 14px 15px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-bg) 38%, var(--color-surface));
}

.detail-block h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 9px;
  font-size: var(--font-size-sm);
}

.memory-content,
.detail-block p {
  margin: 0;
  font-size: var(--font-size-base);
  line-height: 1.65;
}

.detail-source-meta {
  justify-content: space-between;
  margin-top: 10px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.reason-block {
  border-color: color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  background: var(--color-primary-soft);
}

.reason-block h4 {
  color: var(--color-primary);
}

.reason-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.reason-list li {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
}

.reason-list svg {
  margin-top: 2px;
  color: var(--color-primary);
  flex: none;
}

.conflict-box {
  padding: 11px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 26%, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
}

.conflict-box small {
  color: var(--color-warning);
  font-size: 10px;
  font-weight: 650;
}

.conflict-box p {
  margin-top: 5px;
  font-size: var(--font-size-sm);
}

blockquote {
  margin: 0;
  padding: 10px 12px;
  border-left: 2px solid var(--color-border-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.65;
}

.delete-impact {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 26%, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.delete-impact p {
  margin: 0;
  color: color-mix(in srgb, var(--color-warning) 72%, var(--color-text));
  font-size: var(--font-size-sm);
}

.detail-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px 22px;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface);
}

.detail-actions > div {
  display: flex;
  gap: var(--space-2);
}

.empty-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.empty-copy strong {
  color: var(--color-text);
  font-size: var(--font-size-base);
}

.empty-copy span {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

@media (max-width: 900px) {
  .review-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .review-list-pane {
    border-right: 0;
  }

  .review-detail {
    position: fixed;
    z-index: 6000;
    inset: 0;
    display: none;
    overflow: auto;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }

  .review-detail.mobile-open {
    display: flex;
  }

  .mobile-close {
    display: inline-flex;
  }
}

@media (max-width: 767px) {
  .review-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .review-search {
    width: 100%;
  }

  .bulk-bar {
    align-items: flex-start;
    flex-direction: column;
  }

  .detail-head,
  .detail-body {
    padding-right: var(--space-4);
    padding-left: var(--space-4);
  }

  .detail-actions {
    padding: 10px var(--space-4);
  }

  .detail-actions > .el-button {
    display: none;
  }
}
</style>
