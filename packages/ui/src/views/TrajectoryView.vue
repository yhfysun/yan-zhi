<template>
  <div class="traj-page">
    <!-- 头部 -->
    <div class="traj-header">
      <div class="th-left">
        <el-button text :icon="Back" size="small" @click="$emit('back')">返回</el-button>
        <div class="th-title-wrap">
          <h3 class="th-title">{{ conv?.title || '（无标题会话）' }}</h3>
          <div class="th-meta">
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
        <el-button size="small" text @click="expandAll">{{ allExpanded ? '全部折叠' : '全部展开' }}</el-button>
      </div>
    </div>

    <!-- 维度切换 -->
    <div class="dim-row">
      <span class="dim-label">维度</span>
      <button v-for="d in dims" :key="d.k" :class="{ on: dim === d.k }" @click="dim = d.k">{{ d.t }}</button>
    </div>

    <!-- 泳道时间轴 -->
    <div v-if="viewMode === 'traj' && hasTimeline" class="timeline" ref="tlRef">
      <div class="tl-lanes">
        <div class="tl-lane">
          <span class="tl-tag in">输入</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.input" :key="'i' + i" class="tl-blk in"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.idx)"></span>
          </div>
        </div>
        <div class="tl-lane">
          <span class="tl-tag model">模型</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.model" :key="'m' + i" class="tl-blk model"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.idx)"></span>
          </div>
        </div>
        <div class="tl-lane">
          <span class="tl-tag tool">工具</span>
          <div class="tl-track">
            <span v-for="(b, i) in timeline.tool" :key="'t' + i" class="tl-blk tool"
              :style="blkStyle(b)" :title="b.tip" @click="focusStep(b.idx)"></span>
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

      <!-- 轨迹视图：带类型徽标的步骤卡 -->
      <template v-else>
        <div v-for="s in visibleSteps" :key="s.id" class="step" :data-step="s.id"
          :class="['type-' + s.type, { 'sub-indent': s.subAgent, 'hit': s.id === activeHit }]">
          <div class="step-rail">
            <span class="step-badge" :class="s.type">{{ typeLabel(s) }}</span>
            <span v-if="s.subAgent" class="step-sub" :title="s.subAgent.name">{{ s.subAgent.name }}</span>
          </div>
          <div class="step-main">
            <div class="step-head" @click="toggle(s.id)">
              <span class="sh-time">{{ fmtTime(s.createdAt) }}</span>
              <span class="sh-sum">{{ stepSummary(s) }}</span>
              <span v-if="s.tokens" class="sh-tok">{{ fmtNum(s.tokens) }} tok</span>
              <span v-if="s.durationMs" class="sh-dur">{{ (s.durationMs / 1000).toFixed(1) }}s</span>
              <el-icon class="sh-arrow" :class="{ open: expanded[s.id] }"><ArrowDown /></el-icon>
            </div>
            <div v-if="expanded[s.id]" class="step-body">
              <div v-if="s.reasoning" class="sb-block">
                <div class="sb-title">思考过程</div>
                <pre class="sb-pre">{{ s.reasoning }}</pre>
              </div>
              <div v-if="s.text" class="sb-block">
                <div class="sb-title">助手</div>
                <pre class="sb-pre">{{ s.text }}</pre>
              </div>
              <div v-for="(tc, i) in s.toolCalls || []" :key="i" class="sb-block tool-call">
                <div class="sb-title">工具 · {{ tc.name }}</div>
                <pre class="sb-pre args">{{ fmtArgs(tc.args) }}</pre>
                <div class="sb-title result">结果</div>
                <pre class="sb-pre result" :class="{ empty: tc.result == null }">{{ tc.result == null ? '（无返回 / 未执行）' : tc.result }}</pre>
              </div>
              <button v-if="s.type === 'assistant' || s.type === 'tool'" class="sb-snap" @click.stop="openSnapshot(s.id)">查看提示词快照</button>
            </div>
          </div>
        </div>
        <div v-if="visibleCount < steps.length" class="steps-more" @click="grow()">
          加载更多（还有 {{ steps.length - visibleCount }} 步）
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
import { computed, onMounted, reactive, ref } from 'vue';
import { Back, Search, ArrowDown } from '@element-plus/icons-vue';
import { api } from '../api/client';

const props = defineProps<{ conversationId: string }>();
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

const visibleSteps = computed(() => steps.value.slice(0, visibleCount.value));
const chatSteps = computed(() => steps.value.filter((s) => s.type === 'user' || s.type === 'assistant' || (s.type === 'tool' && s.text)));
function grow() { visibleCount.value += 120; }
function onScroll() {
  const el = stepsRef.value;
  if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 400 && visibleCount.value < steps.value.length) grow();
}

// 泳道时间轴：从 steps 的 createdAt + durationMs 派生
const timeline = computed(() => {
  const out = { input: [] as any[], model: [] as any[], tool: [] as any[] };
  if (!steps.value.length) return out;
  const t0 = steps.value[0].createdAt;
  const last = steps.value[steps.value.length - 1];
  const tEnd = (last.createdAt + (last.durationMs || 0)) || t0 + 1;
  const span = Math.max(tEnd - t0, 1);
  steps.value.forEach((s, idx) => {
    const start = (s.createdAt - t0) / span * 100;
    const dur = (s.durationMs || (span * 0.006)) / span * 100;
    const blk = { left: Math.max(0, Math.min(99, start)), width: Math.max(0.5, Math.min(100 - start, dur)), idx, tip: `${typeLabel(s)} ${fmtTime(s.createdAt)} ${stepSummary(s).slice(0, 40)}` };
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
function focusStep(idx: number) {
  const s = steps.value[idx];
  if (!s) return;
  if (idx >= visibleCount.value) visibleCount.value = idx + 40;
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
  const idx = steps.value.indexOf(s);
  focusStep(idx);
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
.step-rail { width: 64px; flex-shrink: 0; padding: 10px 0 10px 12px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.step-badge { font-size: 11px; padding: 1px 8px; border-radius: 20px; white-space: nowrap; }
.step-badge.user { background: rgba(64,158,255,.14); color: #409eff; }
.step-badge.assistant { background: rgba(124,58,237,.12); color: var(--color-primary); }
.step-badge.tool { background: rgba(230,162,60,.16); color: #e6a23c; }
.step-sub { font-size: 11px; color: #3f9d2f; }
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
