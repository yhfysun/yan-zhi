<template>
  <section class="map-panel">
    <div class="map-toolbar">
      <el-input
        v-model="pathFilter"
        class="map-path"
        clearable
        placeholder="按目录路径筛选"
        :prefix-icon="Search"
        aria-label="按目录路径筛选"
        @keyup.enter="loadNodes"
      />
      <el-select
        v-model="traceId"
        class="map-trace"
        clearable
        placeholder="最近检索轨迹"
        aria-label="最近检索轨迹"
      >
        <el-option
          v-for="t in traces"
          :key="t.id"
          :label="`${new Date(t.createdAt).toLocaleString()} · ${t.resultCount} 条`"
          :value="t.id"
        />
      </el-select>
      <el-button :icon="RefreshCw" @click="reload">刷新</el-button>
    </div>

    <div class="map-body">
      <div class="map-tree" role="list" aria-label="记忆主题目录">
        <div v-if="loading" class="map-loading" aria-busy="true">加载中…</div>
        <el-empty v-else-if="!nodes.length" :image-size="56" description="还没有记忆主题，沉淀记忆后会自动归纳" />
        <button
          v-for="node in nodes"
          :key="node.id"
          type="button"
          role="listitem"
          class="map-node"
          :class="{ active: selectedId === node.id }"
          @click="openNode(node.id)"
        >
          <span class="map-node-title">
            <strong>{{ node.title }}</strong>
            <span class="map-node-path">{{ node.path }}</span>
          </span>
          <span class="map-node-abstract">{{ node.abstract || '尚未生成摘要' }}</span>
        </button>
      </div>

      <div class="map-detail">
        <template v-if="detail">
          <header class="map-detail-head">
            <span class="map-detail-path">{{ detail.node.path }}</span>
            <span class="map-detail-kind">{{ memoryNodeKindLabel(detail.node.kind) }}</span>
            <el-button
              link
              size="small"
              :loading="rebuilding"
              class="map-rebuild"
              @click="rebuildSummary"
            >重建摘要</el-button>
          </header>
          <p class="map-abstract">{{ detail.node.abstract || '尚未生成摘要' }}</p>
          <p v-if="detail.node.overview" class="map-overview">{{ detail.node.overview }}</p>

          <div class="map-memories">
            <div v-for="row in detail.memories" :key="row.id" class="map-memory">
              <span class="map-memory-kind">{{ memoryKindLabel(row.kind) }}</span>
              <span class="map-memory-content">{{ row.content }}</span>
              <button
                type="button"
                class="map-emphasize"
                :disabled="!activeConversationId"
                :title="activeConversationId ? '强调到当前任务' : '先在任务中打开一个会话'"
                aria-label="强调到当前任务"
                @click="emphasizeMemory(row.id)"
              >
                <BellRing :size="13" />
              </button>
            </div>
            <div v-if="!detail.memories.length" class="map-empty-line">该主题下暂无生效记忆</div>
          </div>

          <div v-if="activeTrace" class="map-trace-detail">
            <div class="map-trace-head">命中轨迹 · 结果 {{ activeTrace.resultCount }} 条</div>
            <div v-for="(item, i) in activeTrace.trace" :key="i" class="map-trace-row">
              <span>{{ item.nodePath }}</span>
              <span>{{ item.level }}</span>
              <span>{{ item.matchedBy }}</span>
              <span>{{ item.nodeScore }}</span>
            </div>
          </div>
        </template>
        <el-empty v-else :image-size="64" description="从左侧选择一个记忆主题" />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { BellRing, RefreshCw, Search } from 'lucide-vue-next';
import { api } from '../../api/client';
import { memoryKindLabel, memoryNodeKindLabel } from './memory-utils';
import { useChatStore } from '../../stores/chat';

interface MapNode {
  id: string;
  path: string;
  title: string;
  kind: string;
  abstract: string | null;
  overview?: string | null;
  version?: number;
}

interface MapDetail {
  node: MapNode;
  memories: Array<{ id: string; content: string; kind: string; created_at?: number; last_used_at?: number }>;
}

interface RecallTrace {
  id: string;
  queryHash: string;
  resultCount: number;
  createdAt: number;
  trace: Array<{ nodePath: string; level: string; matchedBy: string; nodeScore: number }>;
}

const pathFilter = ref('');
let chatStore: ReturnType<typeof useChatStore> | null = null;
try { chatStore = useChatStore(); } catch { /* 独立挂载测试没有 Pinia */ }
const activeConversationId = computed(() => chatStore?.currentConvId || '');
const traceId = ref('');
const nodes = ref<MapNode[]>([]);
const traces = ref<RecallTrace[]>([]);
const detail = ref<MapDetail | null>(null);
const selectedId = ref('');
const loading = ref(false);
const rebuilding = ref(false);

const activeTrace = computed(() => traces.value.find((t) => t.id === traceId.value) || null);

async function loadNodes(): Promise<void> {
  loading.value = true;
  try {
    const q = pathFilter.value.trim();
    const res = await api.get<MapNode[]>(`/memory/nodes${q ? `?nodePath=${encodeURIComponent(q)}` : ''}`);
    nodes.value = 'data' in res ? res.data || [] : [];
    if (selectedId.value && !nodes.value.some((n) => n.id === selectedId.value)) {
      selectedId.value = '';
      detail.value = null;
    }
    if (!selectedId.value && nodes.value.length) await openNode(nodes.value[0].id);
  } finally {
    loading.value = false;
  }
}

async function openNode(id: string): Promise<void> {
  selectedId.value = id;
  const res = await api.get<MapDetail>(`/memory/nodes/${encodeURIComponent(id)}`);
  detail.value = 'data' in res ? res.data : null;
}

async function rebuildSummary(): Promise<void> {
  if (!detail.value?.node.id || rebuilding.value) return;
  rebuilding.value = true;
  try {
    const res = await api.post<{ ok: boolean; rebuilt: boolean; node: MapNode }>(
      `/memory/nodes/${encodeURIComponent(detail.value.node.id)}/rebuild-summary`,
      {},
    );
    if (!('data' in res)) {
      ElMessage.error('摘要重建失败，请稍后再试');
      return;
    }
    if (res.data.node) detail.value = { ...detail.value, node: { ...detail.value.node, ...res.data.node } };
    ElMessage.success(res.data.rebuilt ? '摘要已重建' : '暂无可用于重建的内容（需要该主题下已有记忆）');
  } finally {
    rebuilding.value = false;
  }
}

async function emphasizeMemory(memoryId: string): Promise<void> {
  const conversationId = activeConversationId.value;
  if (!conversationId) {
    ElMessage.info('先在运行中的任务里打开一个会话');
    return;
  }
  const res = await api.post<{ status: string; duplicate?: boolean }>(
    `/runtime-context/conversations/${encodeURIComponent(conversationId)}/updates`,
    { action: 'emphasize-memory', memoryId },
  );
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  if (res.data?.status !== 'queued') {
    ElMessage.info('当前没有运行中的任务，无法强调');
    return;
  }
  ElMessage.success(res.data.duplicate ? '这条记忆已在下一步队列中' : '已强调，下一步生效');
}

async function loadTraces(): Promise<void> {
  const res = await api.get<RecallTrace[]>('/memory/recall-trace');
  traces.value = 'data' in res ? res.data || [] : [];
}

async function reload(): Promise<void> {
  await Promise.all([loadNodes(), loadTraces()]);
  if (detail.value?.node.id) await openNode(detail.value.node.id);
}

onMounted(reload);
</script>

<style scoped>
.map-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.map-toolbar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding-bottom: var(--space-2);
  background: var(--color-surface);
}

.map-path { width: 240px; }
.map-trace { width: 220px; }

.map-body {
  display: flex;
  gap: var(--space-2);
  height: calc(100vh - 280px);
  min-height: 380px;
}

.map-tree,
.map-detail {
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.map-tree {
  flex: 0 0 264px;
  padding: 4px;
}

.map-detail {
  flex: 1;
  min-width: 0;
  padding: var(--space-3) var(--space-4);
}

.map-loading,
.map-empty-line {
  padding: var(--space-3);
  color: var(--text-secondary);
  font-size: 12px;
}

.map-node {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-card);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.map-node:hover { background: var(--color-hover); }
.map-node.active { background: var(--color-primary-soft); }
.map-node-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.map-node-title strong { font-size: 13px; font-weight: 500; }
.map-node-path {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.map-node-abstract {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.map-detail-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-bottom: 6px;
  border-bottom: 1px solid var(--color-border);
}
.map-detail-path {
  overflow: hidden;
  flex: 1;
  color: var(--text-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.map-detail-kind { color: var(--text-secondary); font-size: 12px; }
.map-rebuild { flex: none; }

.map-abstract {
  margin: 8px 0 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}
.map-overview {
  margin: 4px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.55;
}

.map-memories {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
  border-top: 1px solid var(--color-border);
}
.map-memory {
  display: flex;
  gap: var(--space-2);
  padding: 5px 0;
  border-bottom: 1px solid var(--color-border);
  font-size: 13px;
}
.map-memory:last-child { border-bottom: 0; }
.map-memory-kind { flex: 0 0 36px; color: var(--text-secondary); font-size: 12px; }
.map-memory-content { flex: 1; line-height: 1.5; }
.map-emphasize {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  display: inline-grid;
  place-items: center;
  margin: -2px -2px -2px 4px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.map-emphasize:hover:not(:disabled) {
  color: var(--el-color-primary);
  background: var(--el-fill-color-light);
}
.map-emphasize:disabled { opacity: 0.4; cursor: not-allowed; }

.map-trace-detail { margin-top: 8px; }
.map-trace-head {
  margin-bottom: 2px;
  color: var(--text-secondary);
  font-size: 12px;
}
.map-trace-row {
  display: grid;
  grid-template-columns: 1fr 40px 60px 56px;
  gap: var(--space-2);
  padding: 3px 0;
  color: var(--text-secondary);
  font-size: 12px;
}

@media (max-width: 820px) {
  .map-body { flex-direction: column; height: auto; }
  .map-tree { flex: none; max-height: 220px; }
  .map-path, .map-trace { width: auto; flex: 1; }
}
</style>
