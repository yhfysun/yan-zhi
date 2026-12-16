<template>
  <section class="egp">
    <header class="egp-head">
      <div>
        <strong>执行图谱</strong>
        <span>目标 · 计划 · 委派 · 工具 · 文件 · 产物 · 验证</span>
      </div>
      <button type="button" class="egp-refresh" :disabled="loading" title="刷新图谱" aria-label="刷新图谱" @click="load">
        <RefreshCw :size="14" :class="{ spin: loading }" />
      </button>
    </header>

    <div v-if="error" class="egp-state is-error">{{ error }}</div>
    <div v-else-if="!loading && !graph.nodes.length" class="egp-state">还没有可展示的执行节点</div>
    <div v-else class="egp-stage">
      <VueFlow
        v-model:nodes="vfNodes"
        v-model:edges="vfEdges"
        :default-viewport="{ x: 0, y: 0, zoom: 0.78 }"
        fit-view-on-init
        :min-zoom="0.25"
        :max-zoom="1.8"
        @node-click="onNodeClick"
      >
        <template #node-exec="nodeProps">
          <div
            class="egp-node"
            :class="[`type-${nodeProps.data?.nodeType}`, `status-${nodeProps.data?.status}`]"
          >
            <span class="egp-node-kind">{{ kindLabel(nodeProps.data?.nodeType) }}</span>
            <strong>{{ nodeProps.label }}</strong>
            <em>{{ statusLabel(nodeProps.data?.status) }}</em>
          </div>
        </template>
      </VueFlow>
      <aside v-if="selectedNode" class="egp-detail">
        <header>
          <div>
            <span>{{ kindLabel(selectedNode.type) }} · {{ statusLabel(selectedNode.status) }}</span>
            <strong>{{ selectedNode.label }}</strong>
          </div>
          <button type="button" title="关闭" aria-label="关闭节点详情" @click="selectedNode = null">
            <X :size="14" />
          </button>
        </header>
        <p v-if="selectedNode.detail">{{ selectedNode.detail }}</p>
        <pre v-if="selectedNode.metadata && Object.keys(selectedNode.metadata).length">{{ JSON.stringify(selectedNode.metadata, null, 2) }}</pre>
        <div v-if="selectedNode.evidence?.length" class="egp-evidence">
          <span>证据</span>
          <pre v-for="(item, index) in selectedNode.evidence" :key="index">{{ typeof item === 'string' ? item : JSON.stringify(item, null, 2) }}</pre>
        </div>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { VueFlow, useVueFlow, type Edge, type Node } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import { RefreshCw, X } from 'lucide-vue-next';
import { api } from '../../api/client';

interface GraphNode {
  id: string;
  type: string;
  label: string;
  status: string;
  detail?: string;
  metadata?: Record<string, unknown>;
  evidence?: unknown[];
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind?: string;
}

interface GraphResponse {
  conversationId: string;
  latestTask: Record<string, unknown> | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  generatedAt: number;
}

const props = defineProps<{ conversationId: string }>();
const loading = ref(false);
const error = ref('');
const graph = ref<GraphResponse>({ conversationId: '', latestTask: null, nodes: [], edges: [], generatedAt: 0 });
const selectedNode = ref<GraphNode | null>(null);
const vfNodes = ref<Node[]>([]);
const vfEdges = ref<Edge[]>([]);
const { fitView } = useVueFlow();

const KIND_LABELS: Record<string, string> = {
  goal: '目标',
  plan: '计划',
  agent: '智能体',
  tool: '工具',
  file: '文件',
  artifact: '产物',
  workcell: '隔离区',
  verification: '验证',
  route: '路由',
};

const STATUS_LABELS: Record<string, string> = {
  pending: '等待',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  paused: '已暂停',
  aborted: '已中止',
  done: '完成',
  available: '可用',
  recorded: '已记录',
  unknown: '未知',
  merged: '已合并',
  cleaned: '已清理',
};

function kindLabel(kind?: string): string {
  return KIND_LABELS[String(kind || '')] || String(kind || '节点');
}

function statusLabel(status?: string): string {
  return STATUS_LABELS[String(status || '')] || String(status || '未知');
}

const columnByType: Record<string, number> = {
  goal: 0,
  plan: 280,
  agent: 560,
  route: 560,
  tool: 840,
  file: 1120,
  artifact: 1120,
  workcell: 1120,
  verification: 1400,
};

function layoutNodes(nodes: GraphNode[]): Node[] {
  const cursors: Record<number, number> = {};
  return nodes.map((node) => {
    const column = columnByType[node.type] ?? 840;
    const y = cursors[column] ?? 24;
    cursors[column] = y + 92;
    return {
      id: node.id,
      type: 'exec',
      position: { x: column, y },
      data: { ...node, nodeType: node.type },
      label: node.label,
    };
  });
}

function layoutEdges(edges: GraphEdge[]): Edge[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label || '',
    type: 'smoothstep',
    animated: /running|verifying/.test(String(graph.value.nodes.find((n) => n.id === edge.target)?.status || '')),
    style: { stroke: 'var(--color-border-strong, #9ca3af)', strokeWidth: 1.4 },
    labelStyle: { fill: 'var(--color-text-secondary, #64748b)', fontSize: '10px' },
  }));
}

async function load() {
  if (!props.conversationId || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const res = await api.get<GraphResponse>(
      `/llm/conversations/${encodeURIComponent(props.conversationId)}/execution-graph`,
    );
    if ('error' in res) {
      error.value = res.error;
      return;
    }
    graph.value = res.data;
    vfNodes.value = layoutNodes(res.data.nodes || []);
    vfEdges.value = layoutEdges(res.data.edges || []);
    if (selectedNode.value) {
      selectedNode.value = res.data.nodes.find((node) => node.id === selectedNode.value?.id) || null;
    }
    await nextTick();
    window.setTimeout(() => void fitView({ padding: 0.18 }).catch(() => {}), 60);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

function onNodeClick(event: { node?: Node }) {
  const id = String(event.node?.id || '');
  selectedNode.value = graph.value.nodes.find((node) => node.id === id) || null;
}

watch(() => props.conversationId, () => {
  selectedNode.value = null;
  void load();
}, { immediate: true });
</script>

<style scoped>
.egp {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.egp-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--glass-border, #e5e7eb);
}

.egp-head > div {
  display: grid;
  gap: 2px;
}

.egp-head strong {
  font-size: 12.5px;
}

.egp-head span {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10.5px;
}

.egp-refresh {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  cursor: pointer;
}

.egp-refresh:hover {
  background: var(--el-fill-color-light, #f5f7fa);
}

.egp-state {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 24px;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
}

.egp-state.is-error {
  color: #b91c1c;
}

.egp-stage {
  position: relative;
  flex: 1;
  min-height: 340px;
  overflow: hidden;
  background:
    radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--color-text) 11%, transparent) 1px, transparent 0);
  background-size: 20px 20px;
}

.egp-node {
  width: 210px;
  min-height: 54px;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 7px;
  padding: 8px 9px;
  border: 1px solid color-mix(in srgb, var(--color-text) 15%, transparent);
  border-left: 4px solid var(--el-color-primary, #d84a2b);
  border-radius: 7px;
  background: var(--el-bg-color-overlay, #ffffff);
  color: var(--el-text-color-primary, #1f2937);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.08);
}

.egp-node-kind {
  grid-column: 1;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 9.5px;
  text-transform: uppercase;
}

.egp-node strong {
  grid-column: 1 / -1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
}

.egp-node em {
  grid-column: 1 / -1;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10px;
  font-style: normal;
}

.egp-node.status-running,
.egp-node.status-verifying {
  border-left-color: #2563eb;
}

.egp-node.status-completed,
.egp-node.status-done,
.egp-node.status-merged,
.egp-node.status-available {
  border-left-color: #16a34a;
}

.egp-node.status-failed {
  border-left-color: #dc2626;
}

.egp-detail {
  position: absolute;
  top: 10px;
  right: 10px;
  bottom: 10px;
  width: min(320px, 42%);
  overflow-y: auto;
  padding: 10px;
  border: 1px solid var(--color-border, #d8dee7);
  border-radius: 8px;
  background: color-mix(in srgb, var(--el-bg-color-overlay, #ffffff) 94%, transparent);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.16);
  backdrop-filter: blur(10px);
}

.egp-detail header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.egp-detail header > div {
  display: grid;
  gap: 3px;
}

.egp-detail header span {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10.5px;
}

.egp-detail header strong {
  font-size: 12.5px;
}

.egp-detail p {
  margin: 10px 0 0;
  color: var(--el-text-color-regular, #475569);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.egp-detail pre {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-text-color-regular, #475569);
  font-size: 10.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.egp-evidence {
  margin-top: 12px;
  display: grid;
  gap: 4px;
}

.egp-evidence > span {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10.5px;
  font-weight: 600;
}

.spin {
  animation: egp-spin 0.85s linear infinite;
}

@keyframes egp-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 700px) {
  .egp-detail {
    width: auto;
    left: 10px;
  }
}
</style>
