<template>
  <div class="traj-page">
    <!-- 头部 -->
    <div class="traj-header">
      <div class="th-left">
        <el-button text :icon="Back" size="small" @click="$emit('back')">返回</el-button>
        <div class="th-title-wrap">
          <h3 class="th-title">{{ conv?.title || '（无标题会话）' }}</h3>
          <div class="th-meta">
            <span v-if="live" class="live-chip">● 实时跟随</span>
            <span v-if="conv?.username">{{ conv.username }}</span>
            <span v-if="conv?.model_name">· {{ conv.model_name }}</span>
            <span v-if="conv?.platform_name">· {{ conv.platform_name }}</span>
          </div>
        </div>
      </div>
      <div class="th-right">
        <div class="view-switch">
          <button :class="{ on: viewMode === 'traj' }" @click="viewMode = 'traj'">轨迹</button>
          <button :class="{ on: viewMode === 'chat' }" @click="viewMode = 'chat'">对话</button>
        </div>
        <div class="th-search">
          <el-icon><Search /></el-icon>
          <input v-model="search" placeholder="在轨迹中搜索…" @keyup.enter="jumpSearch(1)" />
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(-1)">▲</button>
          <button v-if="searchHits.length" class="sh-nav" @click="jumpSearch(1)">▼</button>
          <span v-if="search" class="sh-count">{{ searchHits.length }}</span>
        </div>
        <el-button size="small" text :icon="Download" @click="exportMd">导出</el-button>
        <el-button size="small" text @click="expandAll">{{ allExpanded ? '全部折叠' : '全部展开' }}</el-button>
      </div>
    </div>

    <!-- 维度切换 -->
    <div class="dim-row">
      <span class="dim-label">布局</span>
      <button :class="{ on: layout === 'tree' }" @click="layout = 'tree'">树形</button>
      <button :class="{ on: layout === 'flat' }" @click="layout = 'flat'">平铺</button>
      <span class="dim-sep"></span>
      <span class="dim-label">维度</span>
      <button v-for="d in dims" :key="d.k" :class="{ on: dim === d.k }" @click="dim = d.k">{{ d.t }}</button>
      <template v-if="summary.subAgents?.length">
        <span class="dim-sep"></span>
        <span class="dim-label">子智能体</span>
        <button v-for="sa in summary.subAgents" :key="sa.id" :class="{ on: focusSub === sa.id }"
          @click="focusSubAgent(sa.id)">{{ sa.name }} ({{ sa.calls }})</button>
      </template>
      <button v-if="focusSub" class="dim-clear" @click="focusSub = ''">✕ 看全部</button>
    </div>

    <!-- 泳道时间轴 -->
    <div v-if="viewMode === 'traj' && hasTimeline" class="timeline" ref="tlRef">
      <div class="tl-lanes">
        <div class="tl-lane">
          <span class="tl-tag in">输入</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.input" :key="'i' + i" class="tl-blk in"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
          </div>
        </div>
        <div class="tl-lane">
          <span class="tl-tag model">模型</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.model" :key="'m' + i" class="tl-blk model"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
          </div>
        </div>
        <div class="tl-lane">
          <span class="tl-tag tool">工具</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.tool" :key="'t' + i" class="tl-blk tool"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.id)"></span>
          </div>
        </div>
      </div>
    </div>

    <!-- 步骤流 -->
    <div class="steps" ref="stepsRef" @scroll="onScroll">
      <el-empty v-if="!loading && steps.length === 0" description="该会话暂无可展示的轨迹" :image-size="80" />

      <!-- 对话视图：仅 user/assistant 文本 -->
      <template v-if="viewMode === 'chat'">
        <div v-for="s in chatSteps" :key="s.id" class="chat-row" :data-step="s.id">
          <div class="chat-bubble" :class="s.type">
            <div class="chat-role">{{ s.type === 'user' ? '用户' : '助手' }}</div>
            <div class="chat-text">{{ s.text || '（空）' }}</div>
          </div>
        </div>
      </template>

      <!-- 轨迹视图：树形（主流程 + 折叠的子智能体流程）/ 平铺 -->
      <template v-else>
        <div v-if="focusSub" class="focus-bar">正在查看子智能体「{{ focusSubName }}」的 {{ displaySteps.length }} 步 · <span class="fb-link" @click="focusSub = ''">返回全部</span></div>
        <template v-for="row in visibleRows" :key="row.kind === 'sub' ? 'g' + row.g.id : row.s.id">
          <!-- 子智能体分组头 -->
          <div v-if="row.kind === 'sub'" class="sub-group" :style="{ marginLeft: row.depth * 18 + 'px' }"
            @click="toggleGroup(row.g.id)">
            <span class="sg-arrow">{{ subCollapsed[row.g.id] ? '▸' : '▾' }}</span>
            <span class="sg-name">子智能体 · {{ row.g.name }}</span>
            <span class="sg-meta">{{ row.g.steps.length }} 步 · {{ fmtNum(row.g.tokens) }} tok<template v-if="subDurPct(row.g) !== null"> · 占全程 {{ subDurPct(row.g) }}%</template></span>
            <span v-if="parentStepOf(row.g)" class="sg-parent" title="跳到发起这次子调用的工具步骤"
              @click.stop="jumpToParent(row.g)">↗ 父调用</span>
            <span class="sg-hint">{{ subCollapsed[row.g.id] ? '展开完整子流程' : '折叠' }}</span>
          </div>
          <!-- 步骤卡 -->
          <div v-else class="step" :data-step="row.s.id"
            :style="{ marginLeft: row.depth * 18 + 'px' }"
            :class="['type-' + row.s.type, { 'sub-step': row.depth > 0, 'hit': row.s.id === activeHit }]">
            <div class="step-rail">
              <span class="step-badge" :class="row.s.type">{{ typeLabel(row.s) }}</span>
              <span v-if="row.s.subAgent" class="step-sub" :title="'只看 ' + row.s.subAgent.name" @click.stop="focusSubAgent(row.s.subAgent.id)">{{ row.s.subAgent.name }} ›</span>
            </div>
            <div class="step-main">
              <div class="step-head" @click="toggle(row.s.id)">
                <span class="sh-time">{{ fmtTime(row.s.createdAt) }}</span>
                <span class="sh-sum">{{ stepSummary(row.s) }}</span>
                <span v-if="row.s.tokens" class="sh-tok">{{ fmtNum(row.s.tokens) }} tok</span>
                <span v-if="row.s.durationMs" class="sh-dur">{{ (row.s.durationMs / 1000).toFixed(1) }}s</span>
                <el-icon class="sh-arrow" :class="{ open: expanded[row.s.id] }"><ArrowDown /></el-icon>
              </div>
              <div v-if="expanded[row.s.id]" class="step-body">
                <div v-if="row.s.reasoning" class="sb-block">
                  <div class="sb-title">思考过程</div>
                  <pre class="sb-pre">{{ row.s.reasoning }}</pre>
                </div>
                <div v-if="row.s.text" class="sb-block">
                  <div class="sb-title">助手</div>
                  <pre class="sb-pre">{{ row.s.text }}</pre>
                </div>
                <div v-for="(tc, i) in row.s.toolCalls || []" :key="i" class="sb-block tool-call">
                  <div class="sb-title">工具 · {{ tc.name }}</div>
                  <pre class="sb-pre args">{{ fmtArgs(tc.args) }}</pre>
                  <div class="sb-title result">结果</div>
                  <pre class="sb-pre result" :class="{ empty: tc.result == null }">{{ tc.result == null ? '（无返回 / 未执行）' : tc.result }}</pre>
                </div>
                <button v-if="row.s.type === 'assistant' || row.s.type === 'tool'" class="sb-snap" @click.stop="openSnapshot(row.s.id)">查看提示词快照</button>
              </div>
            </div>
          </div>
        </template>
        <div v-if="visibleCount < renderRows.length" class="steps-more" @click="grow()">
          加载更多（还有 {{ renderRows.length - visibleCount }} 项）
        </div>
      </template>
    </div>

    <!-- 状态栏 -->
    <div class="status-bar">
      <span>{{ summary.turns || 0 }} 轮</span>
      <span>{{ steps.length }} 步</span>
      <span>{{ summary.calls || 0 }} 次调用</span>
      <span>{{ summary.toolCalls || 0 }} 工具</span>
      <span>{{ fmtNum(summary.totalTokens) }} tok</span>
      <span v-if="tps">{{ tps }} tok/s</span>
      <span v-if="cacheHitPct !== null">缓存命中 {{ cacheHitPct }}%</span>
      <span v-if="summary.subAgents?.length">{{ summary.subAgents.length }} 个子智能体</span>
    </div>

    <el-dialog v-model="snapVisible" title="系统提示词快照" width="720px" top="6vh">
      <pre class="snap-pre">{{ snapText || '（未记录）' }}</pre>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Back, Search, ArrowDown, Download } from '@element-plus/icons-vue';
import { api } from '../api/client';

const props = defineProps<{ conversationId: string; live?: boolean; refreshSignal?: number }>();
defineEmits<{ (e: 'back'): void }>();

const loading = ref(false);
const conv = ref<any>(null);
const steps = ref<any[]>([]);
const summary = reactive<any>({ turns: 0, calls: 0, toolCalls: 0, totalTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, subAgents: [] });
const expanded = reactive<Record<string, boolean>>({});
const viewMode = ref<'traj' | 'chat'>('traj');
const dim = ref('duration');
const dims = [
  { k: 'duration', t: '时长' }, { k: 'turn', t: '轮次' }, { k: 'call', t: '调用' }, { k: 'sub', t: '子调用' },
];
const search = ref('');
const activeHit = ref('');
const focusSub = ref('');
const visibleCount = ref(120);
const stepsRef = ref<HTMLElement | null>(null);
const tlRef = ref<HTMLElement | null>(null);

const snapVisible = ref(false);
const snapText = ref('');

function fmtNum(n: any): string {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(v);
}
function fmtTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
function fmtArgs(a: any): string {
  if (a == null) return '（无参数）';
  if (typeof a === 'string') { try { return JSON.stringify(JSON.parse(a), null, 2); } catch { return a; } }
  try { return JSON.stringify(a, null, 2); } catch { return String(a); }
}
function typeLabel(s: any): string {
  return s.type === 'user' ? '用户' : s.type === 'tool' ? '工具' : '助手';
}
function stepSummary(s: any): string {
  if (s.type === 'tool' && s.toolCalls?.length) {
    return s.toolCalls.map((t: any) => t.name).join('、') + (s.text ? ' — ' + head(s.text) : '');
  }
  return head(s.text || s.reasoning || '（空）');
}
function head(t: string, n = 90): string {
  const s = (t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function toggle(id: string) { expanded[id] = !expanded[id]; }
const allExpanded = computed(() => steps.value.length > 0 && steps.value.every((s) => expanded[s.id]));
function expandAll() {
  const v = !allExpanded.value;
  for (const s of steps.value) expanded[s.id] = v;
}

const displaySteps = computed(() => focusSub.value ? steps.value.filter((s) => s.subAgent?.id === focusSub.value) : steps.value);
const focusSubName = computed(() => (summary.subAgents || []).find((a: any) => a.id === focusSub.value)?.name || focusSub.value);
function focusSubAgent(id: string) { focusSub.value = id; visibleCount.value = 120; activeHit.value = ''; }
const visibleSteps = computed(() => displaySteps.value.slice(0, visibleCount.value));
const chatSteps = computed(() => displaySteps.value.filter((s) => s.type === 'user' || s.type === 'assistant' || (s.type === 'tool' && s.text)));
function grow() { visibleCount.value += 120; }
function onScroll() {
  const el = stepsRef.value;
  if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 400 && visibleCount.value < renderRows.value.length) grow();
}

// ★ 树形装配（默认）：主流程按时间序，每个 call_agent 调用下面挂出它的子智能体流程，可折叠。
//   平铺模式 / 聚焦某子智能体时退化为单层列表。
const layout = ref<'tree' | 'flat'>('tree');
const subCollapsed = reactive<Record<string, boolean>>({});
function toggleGroup(id: string) { subCollapsed[id] = !subCollapsed[id]; }

const subGroups = computed(() => {
  const m = new Map<string, { id: string; name: string; parent: string | null; steps: any[]; tokens: number }>();
  for (const s of steps.value) {
    if (!s.subAgent) continue;
    const g: { id: string; name: string; parent: string | null; steps: any[]; tokens: number } =
      m.get(s.subAgent.id) || { id: s.subAgent.id, name: s.subAgent.name, parent: s.subAgent.parentToolCallId || null, steps: [], tokens: 0 };
    g.steps.push(s); g.tokens += s.tokens || 0;
    m.set(s.subAgent.id, g);
  }
  return m;
});
const byParent = computed(() => {
  const m = new Map<string, any[]>();
  for (const g of subGroups.value.values()) {
    if (!g.parent) continue;
    let arr = m.get(g.parent);
    if (!arr) { arr = []; m.set(g.parent, arr); }
    arr.push(g);
  }
  return m;
});
const renderRows = computed(() => {
  if (layout.value === 'flat' || focusSub.value) {
    return displaySteps.value.map((s) => ({ kind: 'step', s, depth: 0 }));
  }
  const rows: any[] = [];
  const placed = new Set<string>();
  for (const s of steps.value) {
    if (s.subAgent) continue;
    rows.push({ kind: 'step', s, depth: 0 });
    for (const tc of s.toolCalls || []) {
      const gs = byParent.value.get(tc.id);
      if (!gs) continue;
      for (const g of gs) {
        if (placed.has(g.id)) continue;
        placed.add(g.id);
        rows.push({ kind: 'sub', g, depth: 1 });
        if (!subCollapsed[g.id]) for (const cs of g.steps) rows.push({ kind: 'step', s: cs, depth: 2 });
      }
    }
  }
  for (const g of subGroups.value.values()) {
    if (placed.has(g.id)) continue;
    rows.push({ kind: 'sub', g, depth: 1 });
    if (!subCollapsed[g.id]) for (const cs of g.steps) rows.push({ kind: 'step', s: cs, depth: 2 });
  }
  return rows;
});
const visibleRows = computed(() => renderRows.value.slice(0, visibleCount.value));
function expandGroupOf(s: any) { if (s.subAgent) subCollapsed[s.subAgent.id] = false; }

// ★ 双向链接 + 子流程耗时占比（完整流程导航）
const totalSpanMs = computed(() => {
  const l = steps.value;
  if (!l.length) return 0;
  const last = l[l.length - 1];
  return Math.max((last.createdAt + (last.durationMs || 0)) - l[0].createdAt, 0);
});
function parentStepOf(g: any) {
  return steps.value.find((s) => !s.subAgent && (s.toolCalls || []).some((tc: any) => tc.id === g.parent)) || null;
}
function subDurPct(g: any) {
  const sum = (g.steps || []).reduce((n: number, s: any) => n + (s.durationMs || 0), 0);
  return totalSpanMs.value > 0 ? Math.min(99, Math.max(1, Math.round(sum / totalSpanMs.value * 100))) : null;
}
function jumpToParent(g: any) {
  const p = parentStepOf(g);
  if (!p) return;
  expanded[p.id] = true;
  requestAnimationFrame(() => {
    const el = stepsRef.value?.querySelector(`[data-step="${p.id}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// 泳道时间轴：按维度（时长=时间比例；轮次/调用/子调用=等宽序号）从展示步骤派生
const timeline = computed(() => {
  const out = { input: [] as any[], model: [] as any[], tool: [] as any[] };
  const list = displaySteps.value;
  if (!list.length) return out;
  const n = list.length;
  const t0 = list[0].createdAt;
  const last = list[n - 1];
  const tEnd = (last.createdAt + (last.durationMs || 0)) || t0 + 1;
  const span = Math.max(tEnd - t0, 1);
  let turnNo = -1, callNo = -1;
  const totalTurns = list.filter((s) => s.type === 'user').length || 1;
  const totalCalls = list.filter((s) => s.type !== 'user').length || 1;
  list.forEach((s, idx) => {
    let left: number, width: number;
    if (dim.value === 'duration') {
      left = (s.createdAt - t0) / span * 100;
      width = (s.durationMs || span * 0.006) / span * 100;
    } else if (dim.value === 'turn') {
      if (s.type === 'user') turnNo += 1;
      left = Math.max(0, turnNo) / totalTurns * 100;
      width = 100 / totalTurns * 0.85;
    } else if (dim.value === 'call') {
      if (s.type !== 'user') callNo += 1;
      left = Math.max(0, callNo) / totalCalls * 100;
      width = 100 / totalCalls * 0.85;
    } else { // sub：等宽序号，子智能体步骤额外标记
      left = idx / n * 100;
      width = 100 / n * 0.85;
    }
    const tag = dim.value === 'sub' && s.subAgent ? ` ${s.subAgent.name}` : '';
    const blk = { id: s.id, left: Math.max(0, Math.min(99, left)), width: Math.max(0.5, Math.min(100 - left, width)), idx, tip: `${typeLabel(s)}${tag} ${fmtTime(s.createdAt)} ${stepSummary(s).slice(0, 40)}` };
    if (s.type === 'user') out.input.push(blk);
    else if (s.type === 'tool') { out.model.push({ ...blk }); out.tool.push(blk); }
    else out.model.push(blk);
  });
  return out;
});
const hasTimeline = computed(() => {
  const t = timeline.value;
  return t.input.length + t.model.length + t.tool.length > 0;
});
function blkStyle(b: any) { return { left: b.left + '%', width: b.width + '%' }; }
function focusStep(id: string) {
  const s = steps.value.find((x) => x.id === id);
  if (!s) return;
  if (focusSub.value && s.subAgent?.id !== focusSub.value) focusSub.value = '';
  expandGroupOf(s);
  const di = renderRows.value.findIndex((r) => r.s && r.s.id === id);
  if (di >= visibleCount.value) visibleCount.value = di + 40;
  expanded[s.id] = true;
  requestAnimationFrame(() => {
    const el = stepsRef.value?.querySelector(`[data-step="${s.id}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// 搜索命中
const searchHits = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return [];
  return steps.value.filter((s) =>
    (s.text || '').toLowerCase().includes(q) || (s.reasoning || '').toLowerCase().includes(q) ||
    (s.toolCalls || []).some((t: any) => (t.name || '').toLowerCase().includes(q) || (t.result || '').toLowerCase().includes(q))
  );
});
let hitCursor = -1;
function jumpSearch(dir: number) {
  const hits = searchHits.value;
  if (!hits.length) { activeHit.value = ''; return; }
  hitCursor = (hitCursor + dir + hits.length) % hits.length;
  const s = hits[hitCursor];
  focusStep(s.id);
  activeHit.value = s.id;
}

// 状态栏指标
const tps = computed(() => {
  const dur = (summary.lastAt && summary.firstAt) ? (summary.lastAt - summary.firstAt) : 0;
  if (dur > 1000 && summary.completionTokens > 0) return Math.round(summary.completionTokens / (dur / 1000));
  return 0;
});
const cacheHitPct = computed(() => {
  if (!summary.promptTokens) return null;
  return Math.round((summary.cachedTokens / summary.promptTokens) * 100);
});

async function openSnapshot(msgId: string) {
  snapVisible.value = true;
  snapText.value = '加载中…';
  const r = await api.get(`/llm/logs/${msgId}/detail`);
  const snap = r && (r as any).data ? (r as any).data.systemPromptSnapshot : null;
  snapText.value = typeof snap === 'string' ? snap : JSON.stringify(snap, null, 2);
}

function exportMd() {
  const list = displaySteps.value;
  const lines: string[] = [];
  lines.push(`# 会话轨迹：${conv.value?.title || '（无标题）'}`);
  lines.push('');
  lines.push(`- 用户：${conv.value?.username || 'guest'}｜模型：${conv.value?.model_name || '未知'}｜平台：${conv.value?.platform_name || '-'}`);
  lines.push(`- 汇总：${summary.turns || 0} 轮 · ${list.length} 步 · ${summary.calls || 0} 次调用 · ${summary.toolCalls || 0} 工具 · ${fmtNum(summary.totalTokens)} tok` + (cacheHitPct.value !== null ? ` · 缓存命中 ${cacheHitPct.value}%` : ''));
  lines.push('');
  for (const s of list) {
    const who = s.subAgent ? `${typeLabel(s)}（子智能体 ${s.subAgent.name}）` : typeLabel(s);
    lines.push(`## ${who} · ${fmtTime(s.createdAt)}${s.durationMs ? ` · ${(s.durationMs / 1000).toFixed(1)}s` : ''}${s.tokens ? ` · ${s.tokens} tok` : ''}`);
    if (s.reasoning) { lines.push(''); lines.push('**思考**'); lines.push(''); lines.push('```'); lines.push(String(s.reasoning)); lines.push('```'); }
    if (s.text) { lines.push(''); lines.push(s.text); }
    for (const tc of s.toolCalls || []) {
      lines.push('');
      lines.push(`**工具 · ${tc.name}**`);
      lines.push('');
      lines.push('```');
      lines.push(fmtArgs(tc.args));
      lines.push('```');
      lines.push('');
      lines.push('**结果**');
      lines.push('');
      lines.push('```');
      lines.push(tc.result == null ? '（无返回 / 未执行）' : String(tc.result));
      lines.push('```');
    }
    lines.push('');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `trajectory-${props.conversationId}-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

async function load() {
  loading.value = true;
  steps.value = [];
  const r = await api.get(`/llm/trajectory?conversationId=${encodeURIComponent(props.conversationId)}&limit=3000`);
  if (r && (r as any).data) {
    const d = (r as any).data;
    conv.value = d.conversation;
    steps.value = d.steps || [];
    Object.assign(summary, d.summary || {});
    visibleCount.value = Math.max(120, Math.min(steps.value.length, 120));
  }
  loading.value = false;
}

// ★ 实时跟随（2026-12-10，事件驱动版）：
//   · refreshSignal 由宿主（聊天顶栏）在「新消息进 store / 任务结束」时自增 → 去抖拉一次全量轨迹（含工具结果）。
//   · live 期间再挂一个 10s 慢兜底轮询，防 SSE 重连漏事件。非 live 完全不轮询。
async function pollLive() {
  const r = await api.get(`/llm/trajectory?conversationId=${encodeURIComponent(props.conversationId)}&limit=3000`);
  if (r && (r as any).data) {
    const d = (r as any).data;
    steps.value = d.steps || [];
    Object.assign(summary, d.summary || {});
  }
}
let liveTimer: ReturnType<typeof setInterval> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
function scheduleRefetch(immediate = false) {
  if (immediate) { void pollLive(); return; }
  if (debounce) return;
  debounce = setTimeout(() => { debounce = null; void pollLive(); }, 400);
}
watch(() => props.live, (v) => {
  if (v && !liveTimer) {
    scheduleRefetch(true);
    liveTimer = setInterval(() => void pollLive(), 10000);
  } else if (!v && liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }
});
watch(() => props.refreshSignal, () => { if (props.live) scheduleRefetch(); });
onBeforeUnmount(() => {
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  if (debounce) { clearTimeout(debounce); debounce = null; }
});

onMounted(load);
</script>

<style scoped>
.traj-page { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
.traj-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.th-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.th-title { font-size: 16px; font-weight: 700; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 460px; }
.th-meta { font-size: 12px; color: var(--color-text-secondary); }
.th-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.view-switch { display: inline-flex; border: 1px solid var(--glass-border); border-radius: 8px; overflow: hidden; }
.view-switch button { border: none; background: transparent; padding: 5px 14px; font-size: 13px; cursor: pointer; color: var(--color-text-secondary); }
.view-switch button.on { background: var(--color-primary); color: #fff; }
.th-search { display: flex; align-items: center; gap: 6px; padding: 0 10px; height: 32px; border: 1px solid var(--glass-border); border-radius: 8px; background: var(--el-bg-color, #fff); }
.th-search input { border: none; outline: none; background: transparent; width: 160px; font-size: 13px; color: var(--color-text); }
.sh-nav { border: none; background: transparent; cursor: pointer; color: var(--color-text-secondary); font-size: 10px; }
.sh-count { font-size: 12px; color: var(--color-text-secondary); }

.dim-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.dim-label { font-size: 12px; color: var(--color-text-secondary); }
.dim-row button { border: 1px solid var(--glass-border); background: var(--el-bg-color, #fff); border-radius: 14px; padding: 2px 12px; font-size: 12px; cursor: pointer; color: var(--color-text); }
.dim-row button.on { border-color: var(--color-primary); color: var(--color-primary); background: rgba(124,58,237,.1); }
.dim-sep { width: 1px; height: 16px; background: var(--glass-border); margin: 0 4px; }
.dim-clear { border: none !important; color: #e6a23c !important; background: transparent !important; }
.focus-bar { font-size: 12px; color: var(--color-text-secondary); padding: 4px 10px; margin-bottom: 6px; border-radius: 8px; background: rgba(103,194,58,.1); }
.fb-link { color: var(--color-primary); cursor: pointer; }

.timeline { border: 1px solid var(--glass-border); border-radius: 10px; padding: 8px 12px; margin-bottom: 10px; background: var(--el-bg-color, #fff); }
.tl-lane { display: flex; align-items: center; gap: 8px; height: 16px; }
.tl-tag { font-size: 11px; width: 32px; flex-shrink: 0; }
.tl-tag.in { color: #67c23a; } .tl-tag.model { color: var(--color-primary); } .tl-tag.tool { color: #e6a23c; }
.tl-track { position: relative; flex: 1; height: 12px; background: var(--el-fill-color-light, rgba(0,0,0,.03)); border-radius: 6px; }
.tl-blk { position: absolute; top: 1px; height: 10px; border-radius: 3px; cursor: pointer; min-width: 3px; }
.tl-blk.in { background: #67c23a; } .tl-blk.model { background: #7c3aed; } .tl-blk.tool { background: #e6a23c; }
.tl-blk:hover { opacity: .8; }

.steps { flex: 1; overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 6px; padding-right: 2px; }
.steps-more { text-align: center; padding: 12px; color: var(--color-primary); cursor: pointer; font-size: 13px; }

.step { display: flex; gap: 10px; border: 1px solid var(--glass-border); border-radius: 10px; background: var(--el-bg-color, #fff); overflow: hidden; }
.step.hit { border-color: var(--color-primary); box-shadow: 0 0 0 1px var(--color-primary); }
.step.sub-indent { margin-left: 22px; border-left: 3px solid #67c23a; }
.sub-group { display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: 9px; cursor: pointer; font-size: 12.5px; background: rgba(103,194,58,.1); border: 1px dashed rgba(103,194,58,.4); }
.sub-group:hover { background: rgba(103,194,58,.16); }
.sg-arrow { color: #3f9d2f; width: 12px; }
.sg-name { font-weight: 700; color: #3f9d2f; }
.sg-meta { color: var(--color-text-secondary); }
.sg-hint { margin-left: auto; color: var(--color-text-secondary); font-size: 11px; }
.sg-parent { color: var(--color-primary); cursor: pointer; font-size: 11px; white-space: nowrap; }
.sg-parent:hover { text-decoration: underline; }
.live-chip { color: #f56c6c; font-weight: 700; margin-right: 6px; }
.live-chip::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #f56c6c; margin-right: 4px; animation: livePulse 1.4s ease-in-out infinite; }
@keyframes livePulse { 0%, 100% { opacity: .3; } 50% { opacity: 1; } }
.sub-step { border-left: 3px solid rgba(103,194,58,.45); }
.step-rail { width: 64px; flex-shrink: 0; padding: 10px 0 10px 12px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.step-badge { font-size: 11px; padding: 1px 8px; border-radius: 20px; white-space: nowrap; }
.step-badge.user { background: rgba(64,158,255,.14); color: #409eff; }
.step-badge.assistant { background: rgba(124,58,237,.12); color: var(--color-primary); }
.step-badge.tool { background: rgba(230,162,60,.16); color: #e6a23c; }
.step-sub { font-size: 11px; color: #3f9d2f; cursor: pointer; }
.step-sub:hover { text-decoration: underline; }
.step-main { flex: 1; min-width: 0; }
.step-head { display: flex; align-items: center; gap: 10px; padding: 9px 12px 9px 0; cursor: pointer; font-size: 13px; }
.step-head:hover { background: var(--glass-bg-hover); }
.sh-time { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.sh-sum { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text); }
.sh-tok { font-variant-numeric: tabular-nums; color: var(--color-text-secondary); white-space: nowrap; }
.sh-dur { font-variant-numeric: tabular-nums; color: #e6a23c; white-space: nowrap; }
.sh-arrow { color: var(--color-text-secondary); transition: transform .18s ease; }
.sh-arrow.open { transform: rotate(180deg); }
.step-body { border-top: 1px solid var(--glass-border); padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 10px; background: var(--el-bg-color-page, rgba(0,0,0,.015)); }
.sb-title { font-size: 12px; font-weight: 700; color: var(--color-text); margin-bottom: 5px; }
.sb-title.result { color: #e6a23c; }
.sb-pre { margin: 0; padding: 9px 11px; border-radius: 8px; background: var(--el-fill-color-blank, #fff); border: 1px solid var(--glass-border); font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; max-height: 280px; overflow: auto; color: var(--color-text); }
.sb-pre.empty { color: var(--color-text-secondary); font-style: italic; }
.sb-snap { align-self: flex-start; border: 1px solid var(--glass-border); background: transparent; border-radius: 8px; padding: 3px 12px; font-size: 12px; cursor: pointer; color: var(--color-primary); }

.chat-row { display: flex; }
.chat-bubble { max-width: 80%; padding: 10px 14px; border-radius: 12px; font-size: 13px; }
.chat-bubble.user { background: rgba(64,158,255,.1); }
.chat-bubble.assistant { background: var(--el-bg-color, #fff); border: 1px solid var(--glass-border); }
.chat-role { font-size: 11px; color: var(--color-text-secondary); margin-bottom: 4px; }
.chat-text { white-space: pre-wrap; word-break: break-word; color: var(--color-text); }

.status-bar { display: flex; gap: 16px; flex-wrap: wrap; padding: 8px 4px 0; font-size: 12px; color: var(--color-text-secondary); border-top: 1px solid var(--glass-border); }
.snap-pre { max-height: 60vh; overflow: auto; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; font-size: 12.5px; margin: 0; }

[data-theme="dark"] .timeline, [data-theme="dark"] .step, [data-theme="dark"] .chat-bubble.assistant { background: var(--el-fill-color-blank, #181a24); }
[data-theme="dark"] .sb-pre { background: var(--el-fill-color-blank, #181a24); border-color: var(--el-border-color); }
[data-theme="dark"] .step-body { background: var(--el-fill-color-blank, #181a24); }
</style>
