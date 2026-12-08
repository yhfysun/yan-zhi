<template>
  <div class="memory-manage">
    <section class="memory-summary" aria-label="记忆概览">
      <div class="summary-item">
        <span class="summary-icon success"><Database :size="15" /></span>
        <div><span>生效记忆</span><strong>{{ store.governanceStats.active }}</strong></div>
      </div>
      <div class="summary-item">
        <span class="summary-icon warning"><Inbox :size="15" /></span>
        <div><span>需要你决定</span><strong>{{ store.governanceStats.pending }}</strong></div>
      </div>
      <div class="summary-item">
        <span class="summary-icon primary"><Zap :size="15" /></span>
        <div><span>本周自动处理</span><strong>{{ store.governanceStats.autoThisWeek }}</strong></div>
      </div>
      <div class="summary-item">
        <span class="summary-icon neutral"><ArchiveRestore :size="15" /></span>
        <div><span>可恢复记忆</span><strong>{{ store.governanceStats.restoreAvailable }}</strong></div>
      </div>
      <div class="summary-mode">
        <span class="status-dot" />
        <div><span>当前为</span><strong>{{ modeLabel }}</strong></div>
        <el-button text type="primary" @click="activeTab = 'automation'">调整</el-button>
      </div>
    </section>

    <nav class="memory-tabs" aria-label="记忆中心分区" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.value"
        type="button"
        role="tab"
        class="memory-tab"
        :class="{ active: activeTab === tab.value }"
        :aria-selected="activeTab === tab.value"
        @click="activeTab = tab.value"
      >
        <component :is="tab.icon" :size="15" />
        {{ tab.label }}
        <span v-if="tab.value === 'inbox' && store.governanceStats.pending" class="tab-count">
          {{ store.governanceStats.pending }}
        </span>
      </button>
    </nav>

    <div v-if="activeTab === 'inbox'" class="mode-notice">
      <span class="notice-icon"><ShieldCheck :size="18" /></span>
      <div>
        <strong>{{ modeNoticeTitle }}</strong>
        <p>{{ modeNoticeText }}</p>
      </div>
    </div>

    <MemoryReviewPanel v-if="activeTab === 'inbox'" @changed="onChanged" />
    <MemoryLibraryPanel
      v-else-if="activeTab === 'library'"
      ref="libraryRef"
      :agents="agents"
      @create="openCreate"
      @edit="openEdit"
      @changed="onChanged"
    />
    <MemoryMapPanel v-else-if="activeTab === 'map'" />
    <MemoryHistoryPanel v-else-if="activeTab === 'history'" @changed="onChanged" />
    <MemoryAutomationPanel v-else @changed="onChanged" />

    <FormDialog
      v-model="createOpen"
      title="手动新增记忆"
      width="600px"
      :loading="creating"
      :unsaved-guard="true"
      :dirty="createDirty"
      @submit="submitCreate"
      @closed="resetCreate"
    >
      <el-form label-width="84px" class="memory-form">
        <p class="form-note">手动添加由你直接授权，会立即生效，并记录到变更历史。</p>
        <el-form-item label="内容">
          <el-input
            v-model="createForm.content"
            type="textarea"
            :rows="4"
            placeholder="例如：以后正式报告优先用 Word，图表放在正文里。"
          />
        </el-form-item>
        <el-form-item label="类别">
          <el-select v-model="createForm.kind">
            <el-option label="偏好" value="preference" />
            <el-option label="决策" value="decision" />
            <el-option label="事实" value="fact" />
            <el-option label="经验" value="experience" />
            <el-option label="参考" value="reference" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="createDimension === 'agent'" label="归属智能体">
          <el-select v-model="createForm.agentId" placeholder="选择智能体" filterable>
            <el-option v-for="agent in agents" :key="agent.id" :label="agent.name" :value="agent.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="标签">
          <el-input v-model="createForm.tags" placeholder="多个标签用逗号分隔" />
        </el-form-item>
      </el-form>
    </FormDialog>

    <FormDialog
      v-model="editOpen"
      title="编辑记忆"
      width="600px"
      :loading="saving"
      :unsaved-guard="true"
      :dirty="editDirty"
      @submit="submitEdit"
      @closed="resetEdit"
    >
      <el-form label-width="74px" class="memory-form">
        <el-form-item label="内容">
          <el-input v-model="editForm.content" type="textarea" :rows="4" />
        </el-form-item>
        <el-form-item label="类别">
          <el-select v-model="editForm.kind" disabled>
            <el-option label="偏好" value="preference" />
            <el-option label="决策" value="decision" />
            <el-option label="事实" value="fact" />
            <el-option label="经验" value="experience" />
            <el-option label="参考" value="reference" />
          </el-select>
        </el-form-item>
        <el-form-item label="标签">
          <el-input v-model="editForm.tags" placeholder="多个标签用逗号分隔" />
        </el-form-item>
      </el-form>
    </FormDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArchiveRestore, Database, History, Inbox, Library, Network, Plus, ShieldCheck, SlidersHorizontal, Zap,
} from 'lucide-vue-next';
import { useAgentStore, useMemoryStore } from '../../stores';
import {
  type MemoryCandidateRow,
  type MemoryDimension,
  type MemoryGovernanceMode,
  type MemoryRow,
} from '../../stores/memory';
import FormDialog from '../FormDialog.vue';
import MemoryReviewPanel from './MemoryReviewPanel.vue';
import MemoryLibraryPanel from './MemoryLibraryPanel.vue';
// 地图面板按需加载：它依赖 api/client，避免所有记忆中心挂载场景都被迫解析该链路
const MemoryMapPanel = defineAsyncComponent(() => import('./MemoryMapPanel.vue'));
import MemoryHistoryPanel from './MemoryHistoryPanel.vue';
import MemoryAutomationPanel from './MemoryAutomationPanel.vue';
import { memoryKindLabel, parseMemoryJson } from './memory-utils';

type TabValue = 'inbox' | 'library' | 'map' | 'history' | 'automation';

const store = useMemoryStore();
const agentStore = useAgentStore();
const activeTab = ref<TabValue>('inbox');
const libraryRef = ref<InstanceType<typeof MemoryLibraryPanel> | null>(null);

const tabs = [
  { value: 'library' as const, label: '记忆库', icon: Library },
  { value: 'map' as const, label: '记忆地图', icon: Network },
  { value: 'inbox' as const, label: '待确认', icon: Inbox },
  { value: 'history' as const, label: '变更记录', icon: History },
  { value: 'automation' as const, label: '自动化设置', icon: SlidersHorizontal },
];

const agents = computed(() => (agentStore.agents || []).map((agent) => ({ id: agent.id, name: agent.name })));

const modeLabel = computed(() => ({
  strict: '严格模式',
  balanced: '平衡模式',
  effortless: '省心模式',
} as Record<MemoryGovernanceMode, string>)[store.governanceConfig.mode]);

const modeNoticeTitle = computed(() => ({
  strict: '所有自动整理都会等待确认',
  balanced: '平衡模式正在保护你的记忆',
  effortless: '省心模式正在替你工作',
} as Record<MemoryGovernanceMode, string>)[store.governanceConfig.mode]);

const modeNoticeText = computed(() => ({
  strict: '助手不会自动改变正式记忆。你主动添加的内容仍然会立即生效。',
  balanced: '你亲口说过的内容会直接生效；助手推断、冲突和删除建议会进入待确认。',
  effortless: '低风险偏好和项目事实会自动生效；只有冲突、删除和敏感内容需要确认。',
} as Record<MemoryGovernanceMode, string>)[store.governanceConfig.mode]);

const createOpen = ref(false);
const creating = ref(false);
const createDimension = ref<MemoryDimension>('profile');
const createForm = ref({ content: '', kind: 'preference', tags: '', agentId: '' });
const createSnap = ref('');
const createDirty = computed(() => createOpen.value && JSON.stringify(createForm.value) !== createSnap.value);

const editOpen = ref(false);
const saving = ref(false);
const editingRow = ref<MemoryRow | null>(null);
const editForm = ref({ content: '', kind: 'fact', tags: '' });
const editSnap = ref('');
const editDirty = computed(() => editOpen.value && JSON.stringify(editForm.value) !== editSnap.value);

function openCreate(dimension: MemoryDimension) {
  createDimension.value = dimension;
  createForm.value = { content: '', kind: 'preference', tags: '', agentId: '' };
  createSnap.value = JSON.stringify(createForm.value);
  createOpen.value = true;
}

function resetCreate() {
  creating.value = false;
}

function createBody(): Record<string, unknown> {
  const tags = createForm.value.tags.split(',').map((item) => item.trim()).filter(Boolean);
  const agentId = createDimension.value === 'agent' ? createForm.value.agentId : undefined;
  const type = createDimension.value === 'profile' ? 'agent'
    : createDimension.value === 'agent' ? 'agent'
      : createDimension.value;
  return {
    content: createForm.value.content.trim(),
    type,
    agentId,
    tags,
    kind: createForm.value.kind,
    confidence: 1,
    source: { sourceType: 'manual', scope: createDimension.value },
  };
}

async function submitCreate() {
  if (!createForm.value.content.trim()) {
    ElMessage.warning('请输入记忆内容');
    return;
  }
  if (createDimension.value === 'agent' && !createForm.value.agentId) {
    ElMessage.warning('请选择归属智能体');
    return;
  }
  creating.value = true;
  try {
    await store.createMemory(createBody() as any);
    createOpen.value = false;
    activeTab.value = 'library';
    await Promise.all([store.loadGovernanceStats(), store.loadDecisions()]);
    await libraryRef.value?.reload();
    ElMessage.success('记忆已保存并立即生效');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '新增失败');
  } finally {
    creating.value = false;
  }
}

function openEdit(row: MemoryRow) {
  editingRow.value = row;
  editForm.value = {
    content: row.content,
    kind: row.kind || 'fact',
    tags: parseMemoryJson<string[]>(row.tags_json, []).join(', '),
  };
  editSnap.value = JSON.stringify(editForm.value);
  editOpen.value = true;
}

function resetEdit() {
  saving.value = false;
  editingRow.value = null;
}

async function submitEdit() {
  if (!editingRow.value) return;
  if (!editForm.value.content.trim()) {
    ElMessage.warning('记忆内容不能为空');
    return;
  }
  saving.value = true;
  try {
    await store.updateMemory(editingRow.value.id, {
      content: editForm.value.content.trim(),
      tags: editForm.value.tags.split(',').map((item) => item.trim()).filter(Boolean),
    });
    editOpen.value = false;
    await Promise.all([store.loadGovernanceStats(), store.loadDecisions()]);
    await libraryRef.value?.reload();
    ElMessage.success('记忆已更新');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '更新失败');
  } finally {
    saving.value = false;
  }
}

async function onChanged() {
  try {
    await Promise.all([
      store.loadGovernanceStats(),
      store.loadCandidates(),
      store.loadDecisions(),
      store.loadTombstones(),
    ]);
  } catch {
    // 各面板已经给出具体错误，这里只负责刷新汇总，不重复打扰。
  }
}

onMounted(async () => {
  if (!agentStore.agents.length) {
    agentStore.loadAgents().catch(() => {});
  }
  await Promise.allSettled([
    store.loadGovernanceStats(),
    store.loadGovernanceConfig(),
    store.loadCandidates(),
    store.loadMemories({ dimension: 'profile', page: 1 }),
    store.loadDecisions(),
    store.loadTombstones(),
  ]);
});
</script>

<style scoped>
.memory-manage {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex: 1;
  min-height: 0;
}

/* ★ 2026-12-08：所有分区面板统一自持高度、内部滚动（整页不再滚动）。
   .memory-summary 也是 section，必须排除。FormDialog teleport 到 body 不在文档流 */
.memory-manage > section:not(.memory-summary) {
  flex: 1;
  min-height: 0;
}

.memory-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(110px, 1fr)) minmax(220px, 1.3fr);
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-border);
}

.summary-item,
.summary-mode {
  display: flex;
  min-height: 44px;
  align-items: center;
  gap: var(--space-2);
  padding: 6px 12px;
  background: var(--color-surface);
}

.summary-icon {
  display: grid;
  width: 24px;
  height: 24px;
  flex: none;
  place-items: center;
  border-radius: var(--radius-sm);
}

.summary-icon.success {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.summary-icon.warning {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.summary-icon.primary {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.summary-icon.neutral {
  background: var(--color-bg);
  color: var(--color-text-secondary);
}

.summary-item > div,
.summary-mode > div {
  display: flex;
  flex-direction: row;
  align-items: baseline;
  gap: 6px;
}

.summary-item span,
.summary-mode span {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.summary-item strong {
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 1.1;
}

.summary-mode {
  background: color-mix(in srgb, var(--color-primary-soft) 46%, var(--color-surface));
}

.summary-mode > div {
  flex: 1;
}

.summary-mode strong {
  font-size: var(--font-size-sm);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-success);
  box-shadow: 0 0 0 4px var(--color-success-soft);
}

.memory-tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: 1px solid var(--color-border);
  scrollbar-width: none;
}

.memory-tabs::-webkit-scrollbar {
  display: none;
}

.memory-tab {
  position: relative;
  display: inline-flex;
  min-height: 42px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.memory-tab::after {
  position: absolute;
  right: 10px;
  bottom: -1px;
  left: 10px;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: transparent;
  content: "";
}

.memory-tab.active {
  color: var(--color-primary);
}

.memory-tab.active::after {
  background: var(--color-primary);
}

.tab-count {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--color-warning-soft);
  color: var(--color-warning);
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 18px;
}

.mode-notice {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--color-success) 24%, var(--color-border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-success-soft) 55%, var(--color-surface));
}

.notice-icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: none;
  place-items: center;
  border-radius: 50%;
  background: var(--color-success-soft);
  color: var(--color-success);
}

.mode-notice strong {
  font-size: var(--font-size-xs);
}

.mode-notice p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.memory-form {
  max-width: 640px;
}

.form-note {
  margin: 0 0 var(--space-3);
  color: var(--color-success);
  font-size: var(--font-size-xs);
}

@media (max-width: 1100px) {
  .memory-summary {
    grid-template-columns: repeat(4, minmax(110px, 1fr));
  }

  .summary-mode {
    grid-column: 1 / -1;
    min-height: 52px;
  }
}

@media (max-width: 767px) {
  .memory-summary {
    grid-template-columns: 1fr 1fr;
  }

  .summary-mode {
    grid-column: 1 / -1;
  }

  .memory-tab {
    padding: 0 9px;
  }

  .memory-form {
    max-width: 100%;
  }
}
</style>
