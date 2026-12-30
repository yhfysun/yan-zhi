<template>
  <div class="cg-panel">
    <div class="cg-head">
      <span class="cg-title">代码图谱 · CodeGraph</span>
      <button class="cg-icon-btn" :disabled="loading || busy" title="刷新状态与图谱" aria-label="刷新状态与图谱" @click="refresh">
        <RefreshCw :size="13" :class="{ spin: loading || busy }" />
      </button>
    </div>

    <p class="cg-tip">多语言 / 超大仓的符号·调用·影响面索引。TS/JS 日常仍优先用内置 <code>code_graph</code>；本图适合非 TS、跨语言、超大项目。</p>

    <div v-if="busy" class="cg-state">
      <Loader2 :size="14" class="spin" />
      <span>{{ busyText }}</span>
    </div>

    <div v-else-if="!capabilityAvailable" class="cg-warn">
      未检测到 <code>npx</code> / <code>codegraph</code>，无法运行 CodeGraph。请在装有 Node 的桌面环境重试（首次会自动联网拉包，不打进安装包）。
    </div>

    <div v-else-if="!projectDir" class="cg-state">先在左上角选择一个项目目录。</div>

    <div v-else-if="statusError" class="cg-error">
      <AlertTriangle :size="14" />
      <span>{{ statusError }}</span>
      <button class="cg-mini" @click="refresh">重试</button>
    </div>

    <div v-else-if="inactive && unparsedHint" class="cg-warn">
      当前项目的语言（{{ unparsedHint }}）不在 CodeGraph 支持范围，建图会得到空图。这类项目请直接用内置文件/搜索工具，无需建图。
    </div>

    <div v-else-if="!initialized" class="cg-idle">
      <div class="cg-line">该项目尚未建图。</div>
      <button class="cg-primary" :disabled="loading" @click="doInit">为当前项目建图</button>
      <div v-if="actionError" class="cg-error">
        <AlertTriangle :size="14" />
        <span>{{ actionError }}</span>
      </div>
      <div class="cg-sub">首次索引：小项目几秒、超大仓（十万级文件）可能十几分钟。仅在本机生成 <code>.codegraph/</code>（--local-only，不进 git），源码不出网。</div>
    </div>

    <div v-else class="cg-ok">
      <div class="cg-stats">
        <span><b>{{ st.fileCount }}</b> 文件</span>
        <span><b>{{ st.nodeCount }}</b> 符号</span>
        <span><b>{{ st.edgeCount }}</b> 关系</span>
      </div>
      <div v-if="st.languages && st.languages.length" class="cg-langs">语言：{{ langText }}</div>
      <div v-if="st.worktreeMismatch" class="cg-warn sm">索引与当前工作树不一致（切了分支？），建议同步。</div>
      <div v-else-if="hasPending" class="cg-warn sm">{{ pendingText }}</div>

      <div class="cg-sync-row">
        <button class="cg-mini primary" :disabled="loading || busy" @click="doSync">
          <RefreshCw :size="12" />
          {{ loading ? '同步中…' : '同步增量' }}
        </button>
        <span v-if="actionMessage" class="cg-success">{{ actionMessage }}</span>
      </div>
      <div v-if="actionError" class="cg-error">
        <AlertTriangle :size="14" />
        <span>{{ actionError }}</span>
      </div>

      <section class="cg-graph-section">
        <div class="cg-section-head">
          <div>
            <strong><GitBranch :size="13" />调用图谱</strong>
            <small>{{ graphSubtitle }}</small>
          </div>
          <div class="cg-section-actions">
            <button class="cg-icon-btn" :disabled="graphLoading || !graphPayload?.nodes.length" title="让图谱适应当前区域" aria-label="让图谱适应当前区域" @click="fitCodeGraph">
              <Crosshair :size="13" />
            </button>
            <button
              class="cg-icon-btn"
              :disabled="graphLoading || !graphPayload?.nodes.length"
              :title="graphFullscreen ? '退出全屏' : '全屏查看调用图谱'"
              :aria-label="graphFullscreen ? '退出全屏' : '全屏查看调用图谱'"
              @click="toggleGraphFullscreen"
            >
              <Minimize2 v-if="graphFullscreen" :size="13" />
              <Maximize2 v-else :size="13" />
            </button>
          </div>
        </div>

        <div class="cg-graph-search">
          <input
            v-model="graphSymbol"
            class="cg-input"
            placeholder="搜索符号，如 CodeGraphPanel"
            @keyup.enter="searchGraph"
          />
          <button class="cg-mini" :disabled="graphLoading" @click="searchGraph">
            <Search :size="12" />定位
          </button>
          <button
            v-if="activeGraphFile"
            class="cg-mini"
            :disabled="graphLoading"
            title="以当前打开文件为中心"
            @click="loadGraph({ file: activeGraphFile })"
          >
            当前文件
          </button>
        </div>

        <div v-if="graphLoading" class="cg-graph-state">
          <Loader2 :size="14" class="spin" />
          <span>正在读取图谱…</span>
        </div>
        <div v-else-if="graphError" class="cg-error">
          <AlertTriangle :size="14" />
          <span>{{ graphError }}</span>
          <button class="cg-mini" @click="loadGraph()">重试</button>
        </div>
        <div v-else-if="!graphPayload?.nodes.length" class="cg-graph-state">
          {{ graphPayload?.message || '暂无可展示的调用关系' }}
        </div>
        <div v-else class="cg-flow-shell" :class="{ 'is-fullscreen': graphFullscreen }">
          <button
            v-if="graphFullscreen"
            class="cg-icon-btn cg-fs-close"
            title="退出全屏"
            aria-label="退出全屏"
            @click="graphFullscreen = false"
          >
            <Minimize2 :size="15" />
          </button>
          <VueFlow
            v-model:nodes="vfNodes"
            v-model:edges="vfEdges"
            :default-viewport="{ x: 0, y: 0, zoom: 0.92 }"
            :min-zoom="0.35"
            :max-zoom="1.8"
            :nodes-draggable="true"
            :nodes-connectable="false"
            :elements-selectable="true"
            @node-click="onGraphNodeClick"
          >
            <template #node-code="nodeProps">
              <button
                type="button"
                class="cg-node"
                :class="[
                  `role-${nodeProps.data?.role || 'overview'}`,
                  { selected: selectedGraphNodeId === nodeProps.id },
                ]"
                :title="`${nodeProps.data?.filePath || ''}:${nodeProps.data?.line || ''}`"
              >
                <span>{{ graphKindLabel(nodeProps.data?.kind) }}</span>
                <strong>{{ nodeProps.label }}</strong>
                <em>{{ graphRoleLabel(nodeProps.data?.role) }}</em>
              </button>
            </template>
          </VueFlow>
          <div class="cg-graph-meta">
            {{ graphPayload.nodes.length }} 个节点 · {{ graphPayload.edges.length }} 条关系
            <span v-if="graphPayload.truncated"> · 已截取重点</span>
          </div>
          <div v-if="selectedGraphNode" class="cg-node-detail">
            <div>
              <strong>{{ selectedGraphNode.label }}</strong>
              <small>{{ graphKindLabel(selectedGraphNode.kind) }} · {{ graphRoleLabel(selectedGraphNode.role) }}</small>
            </div>
            <code :title="`${selectedGraphNode.filePath}:${selectedGraphNode.line}`">
              {{ selectedGraphNode.filePath }}{{ selectedGraphNode.line ? `:${selectedGraphNode.line}` : '' }}
            </code>
          </div>
        </div>
      </section>

      <div class="cg-impact">
        <div class="cg-impact-hd">影响面测算（改某符号会牵连哪些代码）</div>
        <div class="cg-impact-row">
          <input v-model="impSymbol" class="cg-input" placeholder="符号名，如 AuthService.login" @keyup.enter="doImpact" />
          <button class="cg-mini primary" :disabled="impRunning || !impSymbol.trim()" @click="doImpact">
            {{ impRunning ? '测算中…' : '算' }}
          </button>
        </div>
        <div v-if="impResult" class="cg-impact-res">
          <template v-if="impResult.ok">
            <div v-if="!impResult.paths.length" class="cg-sub">未命中该符号 / 无下游牵连。</div>
            <div v-else class="cg-files">
              <div v-for="(p, i) in impResult.paths" :key="'ip' + i" class="cg-file" :title="p">{{ p }}</div>
            </div>
          </template>
          <div v-else class="cg-sub">测算失败：{{ impResult.error || '符号名需为常规标识符' }}</div>
        </div>
      </div>
      <div class="cg-sub">最后索引：{{ lastIndexedText }}。要让智能体用上图谱：去「工具 · MCP 服务」一键启用 <b>CodeGraph 代码图谱</b> 预置连接器。</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { VueFlow, useVueFlow, type Edge as FlowEdge, type Node as FlowNode } from '@vue-flow/core';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import {
  AlertTriangle,
  Crosshair,
  GitBranch,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
} from 'lucide-vue-next';
import { api } from '../../../api/client';
import { useCodeStore } from '../../../stores/code';
import {
  apiResponseError,
  graphKindLabel,
  graphRoleLabel,
  layoutCodeGraph,
  pendingChangeSummary,
  pendingChangeText,
  unwrapApiResponse,
  type CodeGraphPayload,
  type CodeGraphNode,
} from './codeGraphPanelModel';

const code = useCodeStore();
const projectDir = computed(() => code.projectDir || '');
const { fitView } = useVueFlow();

const busy = ref(false);
const busyText = ref('');
const capabilityAvailable = ref(true);
const st = ref<any>({});
const initialized = ref(false);
const inactive = ref(false);
const loading = ref(false);
const statusError = ref('');
const actionError = ref('');
const actionMessage = ref('');

const impSymbol = ref('');
const impRunning = ref(false);
const impResult = ref<null | { ok: boolean; paths: string[]; error?: string }>(null);

const graphSymbol = ref('');
const graphLoading = ref(false);
const graphError = ref('');
const graphPayload = ref<CodeGraphPayload | null>(null);
const selectedGraphNodeId = ref('');
const vfNodes = ref<FlowNode[]>([]);
const vfEdges = ref<FlowEdge[]>([]);
let graphRequestSeq = 0;
const graphFullscreen = ref(false);

const unparsedHint = computed(() => {
  const u = st.value?.unparsedLanguages;
  if (Array.isArray(u) && u.length) return u.join(', ');
  return '';
});
const langText = computed(() => {
  const l = st.value?.languages;
  if (Array.isArray(l)) return l.join(', ');
  if (l && typeof l === 'object') return Object.keys(l).join(', ');
  return '';
});
const lastIndexedText = computed(() => {
  const t = st.value?.lastIndexed;
  if (!t) return '未知';
  try { return new Date(Number(t) || t).toLocaleString(); } catch { return String(t); }
});
const pending = computed(() => pendingChangeSummary(st.value?.pendingChanges));
const pendingText = computed(() => pendingChangeText(st.value?.pendingChanges));
const hasPending = computed(() => pending.value.total > 0);
const selectedGraphNode = computed<CodeGraphNode | null>(() => (
  graphPayload.value?.nodes.find((node) => node.id === selectedGraphNodeId.value) || null
));
const graphSubtitle = computed(() => {
  const graph = graphPayload.value;
  if (!graph) return '当前文件 / 全仓调用热点';
  if (graph.mode === 'symbol') return `${graph.focusLabel} · 一跳调用`;
  if (graph.mode === 'overview') return '跨文件调用热点';
  return graph.message || '暂无调用关系';
});
const activeGraphFile = computed(() => {
  const active = String(code.activeFile?.path || '').replace(/\\/g, '/');
  const root = projectDir.value.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!active || !root) return '';
  if (active.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return active.slice(root.length + 1);
  return /^[A-Za-z]:\//.test(active) || active.startsWith('/') ? '' : active;
});

async function loadCapability() {
  try {
    const r: any = await api.get('/codegraph/capability');
    if (apiResponseError(r)) {
      capabilityAvailable.value = false;
      return;
    }
    const l = unwrapApiResponse(r);
    capabilityAvailable.value = !!(l?.available ?? r?.available);
  } catch {
    capabilityAvailable.value = false;
  }
}

async function loadStatus(): Promise<boolean> {
  if (!projectDir.value) {
    initialized.value = false;
    inactive.value = false;
    st.value = {};
    statusError.value = '';
    return false;
  }
  loading.value = true;
  try {
    const r: any = await api.get(`/codegraph/status?dir=${encodeURIComponent(projectDir.value)}`);
    const error = apiResponseError(r, '读取 CodeGraph 状态失败');
    if (error) {
      statusError.value = error;
      st.value = {};
      initialized.value = false;
      inactive.value = true;
      return false;
    }
    const d = unwrapApiResponse(r);
    st.value = d || {};
    initialized.value = !!st.value?.initialized;
    inactive.value = !!d?.inactive || !initialized.value;
    statusError.value = '';
    return initialized.value;
  } catch (error) {
    statusError.value = error instanceof Error ? error.message : '读取 CodeGraph 状态失败';
    st.value = {};
    initialized.value = false;
    inactive.value = true;
    return false;
  } finally {
    loading.value = false;
  }
}

async function applyGraphGraphic(graph: CodeGraphPayload): Promise<void> {
  graphPayload.value = graph;
  selectedGraphNodeId.value = '';
  const layout = layoutCodeGraph(graph);
  vfNodes.value = layout.nodes as unknown as FlowNode[];
  vfEdges.value = layout.edges.map((edge) => ({
    ...edge,
    animated: graph.mode === 'symbol' && edge.data.kind === 'calls',
    style: {
      stroke: edge.data.kind === 'calls'
        ? 'var(--el-color-primary, #409eff)'
        : 'var(--color-border-strong, #94a3b8)',
      strokeWidth: edge.data.kind === 'calls' ? 1.35 : 1.1,
    },
    labelStyle: {
      fill: 'var(--color-text-secondary, #64748b)',
      fontSize: '9px',
    },
    labelBgStyle: {
      fill: 'var(--el-bg-color-overlay, #fff)',
      fillOpacity: 0.82,
    },
  })) as FlowEdge[];
  await nextTick();
  window.setTimeout(() => void fitView({ padding: 0.12, maxZoom: 1.05 }).catch(() => {}), 60);
}

async function loadGraph(options: { symbol?: string; file?: string } = {}): Promise<void> {
  if (!projectDir.value || !initialized.value) {
    graphPayload.value = null;
    vfNodes.value = [];
    vfEdges.value = [];
    return;
  }
  const seq = ++graphRequestSeq;
  graphLoading.value = true;
  graphError.value = '';
  try {
    const query = new URLSearchParams({ dir: projectDir.value });
    if (options.symbol) query.set('symbol', options.symbol);
    else if (options.file) query.set('file', options.file);
    else if (activeGraphFile.value) query.set('file', activeGraphFile.value);
    const r: any = await api.get(`/codegraph/graph?${query.toString()}`);
    if (seq !== graphRequestSeq) return;
    const error = apiResponseError(r, '读取代码图谱失败');
    if (error) {
      graphError.value = error;
      graphPayload.value = null;
      vfNodes.value = [];
      vfEdges.value = [];
      return;
    }
    const d = unwrapApiResponse(r);
    if (!d || typeof d !== 'object') {
      graphError.value = 'CodeGraph 返回的图谱格式无效';
      return;
    }
    await applyGraphGraphic(d as CodeGraphPayload);
  } catch (error) {
    if (seq === graphRequestSeq) {
      graphError.value = error instanceof Error ? error.message : '读取代码图谱失败';
    }
  } finally {
    if (seq === graphRequestSeq) graphLoading.value = false;
  }
}

async function fitCodeGraph(): Promise<void> {
  await fitView({ padding: 0.12, maxZoom: 1.05 }).catch(() => {});
}

async function toggleGraphFullscreen(): Promise<void> {
  graphFullscreen.value = !graphFullscreen.value;
  await nextTick();
  await fitCodeGraph();
}

function onGraphKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && graphFullscreen.value) graphFullscreen.value = false;
}

async function refresh() {
  actionError.value = '';
  const ok = await loadStatus();
  if (ok) await loadGraph();
}

async function doInit() {
  if (!projectDir.value || busy.value) return;
  busy.value = true;
  busyText.value = '正在建图（小项目几秒，超大仓十万级文件可能十几分钟，请稍候）…';
  actionError.value = '';
  actionMessage.value = '';
  try {
    const r: any = await api.post('/codegraph/init', { dir: projectDir.value });
    const error = apiResponseError(r, 'CodeGraph 建图失败');
    if (error) {
      actionError.value = error;
      return;
    }
    const d = unwrapApiResponse(r);
    if (d?.inactive) {
      inactive.value = true;
      st.value = {};
      initialized.value = false;
      return;
    }
    await loadStatus();
    if (initialized.value) {
      actionMessage.value = '建图完成';
      await loadGraph();
    }
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : 'CodeGraph 建图失败';
  } finally {
    busy.value = false;
  }
}

async function doSync() {
  if (!projectDir.value || busy.value) return;
  const before = pending.value.total;
  busy.value = true;
  busyText.value = '正在同步增量索引…';
  actionError.value = '';
  actionMessage.value = '';
  try {
    const r: any = await api.post('/codegraph/sync', { dir: projectDir.value });
    const error = apiResponseError(r, '增量同步失败');
    if (error) {
      actionError.value = error;
      return;
    }
    const ok = await loadStatus();
    if (!ok) return;
    const after = pending.value.total;
    if (after > 0) {
      actionMessage.value = `同步完成，仍有 ${after} 项待索引`;
    } else if (before > 0) {
      actionMessage.value = `已同步 ${before} 项改动`;
    } else {
      actionMessage.value = '索引已是最新';
    }
    await loadGraph(graphSymbol.value.trim() ? { symbol: graphSymbol.value.trim() } : {});
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '增量同步失败';
  } finally {
    busy.value = false;
  }
}

async function searchGraph(): Promise<void> {
  const symbol = graphSymbol.value.trim();
  await loadGraph(symbol ? { symbol } : {});
}

function onGraphNodeClick(event: { node?: FlowNode }): void {
  selectedGraphNodeId.value = String(event.node?.id || '');
}

async function doImpact() {
  const sym = impSymbol.value.trim();
  if (!projectDir.value || !sym) return;
  impRunning.value = true;
  impResult.value = null;
  graphSymbol.value = sym;
  void loadGraph({ symbol: sym });
  try {
    const r: any = await api.get(`/codegraph/impact?dir=${encodeURIComponent(projectDir.value)}&symbol=${encodeURIComponent(sym)}&depth=2`);
    const cg = unwrapApiResponse(r);
    if (cg?.ok === false) {
      impResult.value = { ok: false, paths: [], error: cg.error || '测算失败' };
      return;
    }
    const inner = cg?.data ?? cg;
    if (Array.isArray(inner?.paths)) {
      impResult.value = { ok: true, paths: inner.paths };
    } else {
      impResult.value = { ok: false, paths: [], error: cg?.error || apiResponseError(r) || '测算失败' };
    }
  } catch (error) {
    impResult.value = { ok: false, paths: [], error: error instanceof Error ? error.message : '请求失败' };
  } finally {
    impRunning.value = false;
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onGraphKeydown);
  await loadCapability();
  const ok = await loadStatus();
  if (ok) await loadGraph();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGraphKeydown);
});

watch(
  () => [projectDir.value, code.activeFile?.path || ''],
  async () => {
    actionError.value = '';
    actionMessage.value = '';
    impResult.value = null;
    graphSymbol.value = '';
    const ok = await loadStatus();
    if (ok) await loadGraph();
  },
);
</script>

<style scoped>
.cg-panel {
  height: 100%;
  min-height: 0;
  padding: 10px 12px 16px;
  overflow-y: auto;
  color: var(--color-text-primary, inherit);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}
.cg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.cg-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.cg-tip { margin: 0; color: var(--color-text-secondary); font-size: 12px; line-height: 1.5; }
.cg-sub { color: var(--color-text-secondary); font-size: 11px; line-height: 1.5; }
.cg-line { font-size: 12px; }
.cg-state {
  min-height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-secondary);
  font-size: 12px;
}
.cg-stats { display: flex; flex-wrap: wrap; gap: 12px; }
.cg-stats b { font-size: 15px; }
.cg-langs { color: var(--color-text-secondary); font-size: 12px; }
.cg-warn {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--el-color-warning-light-9, #fdf6ec);
  color: var(--el-color-warning, #b88230);
  font-size: 12px;
  line-height: 1.5;
}
.cg-warn.sm { padding: 5px 8px; }
.cg-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 8px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--el-color-danger, #dc2626) 10%, transparent);
  color: var(--el-color-danger, #b91c1c);
  font-size: 11px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.cg-error > span { min-width: 0; flex: 1; }
.cg-error > svg { flex: none; margin-top: 1px; }
.cg-success { color: var(--el-color-success, #15803d); font-size: 11px; line-height: 1.4; }
.cg-primary, .cg-mini.primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: none;
  background: var(--el-color-primary, #409eff);
  color: #fff;
}
.cg-primary { align-self: flex-start; padding: 7px 14px; border-radius: 8px; cursor: pointer; }
.cg-mini {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 3px 8px;
  border: 1px solid var(--glass-border, #dcdfe6);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 11px;
  white-space: nowrap;
}
.cg-mini:disabled, .cg-icon-btn:disabled { cursor: default; opacity: .5; }
.cg-icon-btn {
  width: 26px;
  height: 26px;
  flex: none;
  display: inline-grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.cg-icon-btn:hover:not(:disabled) { background: var(--el-fill-color, rgba(127,127,127,.08)); }
code { padding: 0 3px; border-radius: 4px; background: rgba(127,127,127,.12); }
.cg-idle, .cg-ok { display: flex; flex-direction: column; gap: 8px; }
.cg-sync-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.cg-graph-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px solid var(--glass-border, #ebeef5);
}
.cg-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.cg-section-head > div { min-width: 0; display: grid; gap: 2px; }
.cg-section-actions { display: flex; align-items: center; gap: 2px; flex: none; }
.cg-section-head strong { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
.cg-section-head small {
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cg-graph-search, .cg-impact-row { display: flex; align-items: center; gap: 5px; }
.cg-input {
  min-width: 0;
  flex: 1;
  padding: 5px 8px;
  border: 1px solid var(--glass-border, #dcdfe6);
  border-radius: 6px;
  outline: none;
  background: var(--color-bg, transparent);
  color: inherit;
  font-size: 11px;
}
.cg-input:focus { border-color: var(--el-color-primary, #409eff); }
.cg-graph-state {
  min-height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 12px;
  border: 1px dashed var(--glass-border, #dcdfe6);
  border-radius: 8px;
  color: var(--color-text-secondary);
  font-size: 11px;
  text-align: center;
}
.cg-flow-shell {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--glass-border, #dcdfe6);
  border-radius: 8px;
  background:
    radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--color-text-primary, #334155) 11%, transparent) 1px, transparent 0);
  background-size: 18px 18px;
}
.cg-flow-shell.is-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  border: 0;
  border-radius: 0;
  background-color: var(--el-bg-color-overlay, #fff);
}
.cg-fs-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 5;
  width: 30px;
  height: 30px;
  border: 1px solid var(--glass-border, #dcdfe6);
  background: var(--el-bg-color-overlay, #fff);
}
.cg-flow-shell :deep(.vue-flow) { height: 270px; background: transparent; }
.cg-flow-shell.is-fullscreen :deep(.vue-flow) { flex: 1; height: 100%; }
.cg-flow-shell :deep(.vue-flow__edge-text) { font-size: 9px; }
.cg-node {
  width: 132px;
  min-height: 50px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 5px;
  padding: 6px 7px;
  border: 1px solid color-mix(in srgb, var(--color-text-primary, #334155) 16%, transparent);
  border-left: 4px solid var(--el-color-primary, #409eff);
  border-radius: 6px;
  background: var(--el-bg-color-overlay, #fff);
  color: var(--el-text-color-primary, #1f2937);
  box-shadow: 0 2px 8px rgba(0, 0, 0, .08);
  text-align: left;
  cursor: pointer;
}
.cg-node:hover, .cg-node.selected { border-color: var(--el-color-primary, #409eff); }
.cg-node > span { color: var(--el-text-color-secondary, #64748b); font-size: 8.5px; }
.cg-node > em { color: var(--el-text-color-secondary, #64748b); font-size: 8.5px; font-style: normal; }
.cg-node > strong {
  grid-column: 1 / -1;
  overflow: hidden;
  font-size: 10px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cg-node.role-focus { border-left-color: #d84a2b; background: color-mix(in srgb, #d84a2b 7%, var(--el-bg-color-overlay, #fff)); }
.cg-node.role-caller { border-left-color: #2563eb; }
.cg-node.role-callee { border-left-color: #15803d; }
.cg-node.role-overview { border-left-color: #7c3aed; }
.cg-graph-meta {
  padding: 4px 8px 5px;
  border-top: 1px solid color-mix(in srgb, var(--glass-border, #dcdfe6) 70%, transparent);
  color: var(--color-text-secondary);
  font-size: 9.5px;
}
.cg-node-detail {
  display: grid;
  gap: 4px;
  padding: 7px 8px;
  border-top: 1px solid var(--glass-border, #dcdfe6);
  background: color-mix(in srgb, var(--el-bg-color-overlay, #fff) 92%, transparent);
}
.cg-node-detail > div { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.cg-node-detail strong { min-width: 0; overflow: hidden; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.cg-node-detail small { flex: none; color: var(--color-text-secondary); font-size: 9px; }
.cg-node-detail code {
  overflow: hidden;
  color: var(--color-text-secondary);
  font: 9px/1.4 var(--font-mono, monospace);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cg-impact {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 8px;
  border-top: 1px solid var(--glass-border, #ebeef5);
}
.cg-impact-hd { color: var(--color-text-secondary); font-size: 12px; }
.cg-impact-res { max-height: 200px; overflow: auto; }
.cg-files { display: flex; flex-direction: column; gap: 1px; }
.cg-file {
  overflow: hidden;
  padding: 1px 4px;
  border-radius: 3px;
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cg-file:hover { background: var(--el-fill-color, rgba(127,127,127,.08)); }
.spin { animation: cg-spin .85s linear infinite; }
@keyframes cg-spin { to { transform: rotate(360deg); } }
</style>
