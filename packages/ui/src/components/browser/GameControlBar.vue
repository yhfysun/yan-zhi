<!--
  游戏执行条（P2，2026-10-29）

  为什么是"条"而不是面板：游戏主体要占满画面，任何常驻大面板都会挡操作。
  这条贴在浏览器视图下沿，做四件事：
    · 读状态：调 browser_observe（引擎/场景/可交互节点），压成一行
    · 一键开跑：按键序列 + 轮数 → browser_run_loop，一次调用跑完整段
    · 置顶：默认关（切到别的应用不该一直挡在前面）
    · 急停：发一次 Esc —— 主进程 run_loop 收到即中止并释放按键

  ★ 不做轮询：每次交互才发一次请求，避免空烧 IPC 与脚本预算。
-->
<template>
  <div class="game-control-root">
  <div class="game-bar">
    <span class="dot" :class="dotClass"></span>
    <span class="state">{{ stateText }}</span>

    <button class="gb-btn" :disabled="busy" @click="readState">读状态</button>
    <button class="gb-btn" :disabled="busy" title="关闭遮挡弹窗"
            @click="dismissPopups">关弹窗</button>
    <span class="readout" :title="readout">{{ readout }}</span>

    <span class="spacer"></span>

    <input v-model="seq" class="gb-input gb-input--seq" spellcheck="false"
           title="按键序列：Down, Space*800, Right+Up*600"
           placeholder="Down,Left" />
    <input v-model.number="rounds" class="gb-input gb-input--num" type="number" min="1" max="200"
           title="轮数" />
    <button class="gb-btn gb-btn--go" :disabled="busy" @click="runPlan">开跑</button>

    <button class="gb-btn" :disabled="!cw || busy" :title="pinned ? '取消置顶，别挡住其它应用' : '置顶，切到别的应用也不被遮住'"
            @click="togglePin">{{ pinned ? '取消置顶' : '置顶' }}</button>
    <!-- 显式移交（仅游戏窗）：把这一页交给智能体代玩，agent 才操作得到它 -->
    <button v-if="isGame" class="gb-btn gb-btn--handoff" :class="{ on: handoffOn }"
            :disabled="busy || handoffBusy"
            :title="handoffOn ? '结束代玩，页面保持打开' : '把当前页交给页面对话智能体就地代玩'"
            @click="toggleHandoff">{{ handoffOn ? '收回代玩' : '交给智能体代玩' }}</button>
    <!-- 游戏分析（2026-12-13）：分析游戏 / 阵容搭配 / 挂机配方骨架，只读不改页面 -->
    <button v-if="isGame" class="gb-btn gb-btn--analyze" :class="{ on: analysisOpen }"
            title="分析这个游戏：类型 / 核心循环 / 阵容 / 挂机配方"
            @click="analysisOpen = !analysisOpen">{{ analysisOpen ? '收起分析' : '分析游戏' }}</button>
    <button class="gb-stop" :disabled="busy" @click="panic">急停 Esc</button>
  </div>
  <!-- 分析面板：贴在执行条上方，独立滚动，不挡游戏主体 -->
  <GameAnalysisPanel
    v-if="isGame && analysisOpen"
    :tab-id="currentTabId"
    :url="currentUrl"
    :scope="scope"
    @close="analysisOpen = false"
  />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { parseKeySequence } from '../../utils/gamePlan';
// ★ 命名区分：局部 api = electronAPI.browserView（IPC 桥）；apiClient = 服务端 HTTP 客户端
import { api as apiClient } from '../../api/client';
import { usePageChatStore } from '../../stores/page-chat';
import GameAnalysisPanel from './GameAnalysisPanel.vue';

/** 游戏窗传 'game'，主窗口 /browser 传 'page' —— 两边 tab 空间不能串 */
const props = withDefaults(defineProps<{ scope?: string }>(), { scope: 'page' });
const isGame = computed(() => props.scope === 'game');
const wantScope = computed(() => (props.scope === 'game' ? 'game' : 'page'));

interface ObserveResult {
  engines?: string[];
  canvases?: Array<{ p?: string; w?: number; h?: number }>;
  nodes?: { scene?: string; visited?: number; interactives?: unknown[] } | null;
  grid?: string[] | null;
  notes?: string[];
  error?: string;
}

interface LoopResult {
  steps?: number;
  rounds?: number;
  elapsedMs?: number;
  aborted?: string | null;
  results?: Record<string, unknown>;
  error?: string;
}

const api = (window as any).electronAPI?.browserView;
const cw = (window as any).electronAPI?.childWindow;
const pageChat = usePageChatStore();
const busy = ref(false);
const pinned = ref(false);
const stateText = ref('未读取');
const readout = ref('点「读状态」看引擎与场景（不截图）');
const hasError = ref(false);
/** 按键序列（语法见 title 与 parseKeySequence） */
const seq = ref('Down,Left');
const rounds = ref(10);
/** 显式移交状态（主进程是唯一真相源，广播驱动） */
const handoffOn = ref(false);
const handoffBusy = ref(false);
const handoffTabId = ref('');
let offHandoff: (() => void) | undefined;

// 游戏分析面板：当前 tab / url（打开面板时才取，避免无谓 IPC）
const analysisOpen = ref(false);
const currentTabId = ref('');
const currentUrl = ref('');
async function openAnalysis(): Promise<void> {
  const id = await activeTabId();
  currentTabId.value = id == null ? '' : String(id);
  if (id != null) {
    try { currentUrl.value = String(await api?.getUrl?.(id) || ''); } catch { currentUrl.value = ''; }
  }
}

const dotClass = computed(() => (busy.value ? 'busy' : hasError.value ? 'err' : 'ok'));

watch(analysisOpen, (on) => { if (on) void openAnalysis(); });

async function activeTabId(): Promise<string | number | null> {
  try {
    const r = await api.ensureActiveTab(wantScope.value);
    // ★ 主进程的 ensureActiveTab 可能直接返回 tabId 字符串（'tab-1'），也可能返回对象 ——
    //   只认 r.tabId 会让这里恒为 null（实测：执行条一直显示"还没有打开页面"）。
    if (typeof r === 'string' || typeof r === 'number') return r;
    return (r && (r.tabId ?? r.id)) ?? null;
  } catch { return null; }
}

async function readState() {
  if (!api) return;
  busy.value = true;
  hasError.value = false;
  try {
    const id = await activeTabId();
    if (id == null) { stateText.value = '还没有打开页面'; readout.value = '先在上方地址栏输入网址，再点「读状态」'; hasError.value = true; return; }
    const r: ObserveResult = await api.action(id, 'observe', {});
    if (r?.error) { stateText.value = '读取失败'; readout.value = r.error.slice(0, 120); hasError.value = true; return; }
    const engine = (r.engines && r.engines[0]) || '无引擎特征';
    const scene = r.nodes?.scene ? `场景 ${r.nodes.scene}` : '无场景信息';
    const nodes = r.nodes?.interactives ? `可交互 ${r.nodes.interactives.length}` : '';
    const cv = r.canvases && r.canvases[0] ? `画布 ${r.canvases[0].w}×${r.canvases[0].h}` : '';
    stateText.value = `${engine} · ${scene}`;
    readout.value = [cv, nodes, r.grid ? '有网格' : '无网格'].filter(Boolean).join(' · ') || '（空）';
  } catch (e: any) {
    stateText.value = '读取异常';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    busy.value = false;
  }
}

/**
 * 关弹窗：礼包/公告/充值弹窗会挡住画面、吞掉按键。
 * 主进程只点「关闭/知道了/跳过/稍后/取消/×」这类小按钮，不会点领取/购买。
 */
async function dismissPopups(): Promise<number> {
  if (!api) return 0;
  try {
    const id = await activeTabId();
    if (id == null) return 0;
    const r = await api.action(id, 'dismiss_overlays', {});
    const n = Number(r && r.closed) || 0;
    readout.value = n ? `已关闭 ${n} 个弹窗：${(r.closed_labels || []).join(' / ')}` : '没有找到可关闭的弹窗';
    return n;
  } catch (e: any) {
    readout.value = String(e?.message || e).slice(0, 120);
    return 0;
  }
}

/**
 * 一键开跑：把「按键序列 + 轮数」变成一次 run_loop 调用。
 * 一次调用跑完整段是硬要求 —— 逐步调用每步都有 IPC 往返与页面稳定等待，
 * 而 run_script 同页 22 次就熔断，一局游戏撑不过十几步。
 */
async function runPlan() {
  if (!api) return;
  const parsed = parseKeySequence(seq.value);
  if (parsed.error) { stateText.value = '无法开跑'; readout.value = parsed.error; hasError.value = true; return; }
  const n = Math.min(Math.max(Number(rounds.value) || 1, 1), 200);
  const perRound = parsed.steps.reduce((s, st) => s + (st.type === 'hold' ? Math.max(0, st.ms || 0) : 120), 0) + 120;
  const maxSeconds = Math.min(300, Math.max(5, Math.ceil((n * perRound) / 1000) + 5));

  busy.value = true;
  hasError.value = false;
  stateText.value = `运行中 · ${n} 轮`;
  readout.value = `${parsed.steps.length} 个动作/轮`;
  try {
    const id = await activeTabId();
    if (id == null) { stateText.value = '还没有打开页面'; readout.value = '先在上方地址栏输入网址'; hasError.value = true; return; }
    // 开跑前先关弹窗（主进程 run_loop 也会做一次；这里显式调一次是为了在 UI 上给回执）
    let closed = 0;
    try { const d = await api.action(id, 'dismiss_overlays', {}); closed = Number(d && d.closed) || 0; } catch { /* 不阻断开跑 */ }
    if (closed) readout.value = `已关 ${closed} 个弹窗 · ${parsed.steps.length} 个动作/轮`;
    const r: LoopResult = await api.action(id, 'run_loop', {
      steps: parsed.steps,
      rounds: n,
      maxSeconds,
    });
    if (r?.error) { stateText.value = '开跑失败'; readout.value = r.error.slice(0, 120); hasError.value = true; return; }
    const why = r.aborted ? ` · 停止于 ${r.aborted}` : '';
    stateText.value = `完成 ${r.steps ?? 0} 步${why}`;
    const res = r.results && Object.keys(r.results).length
      ? ' · ' + JSON.stringify(r.results).slice(0, 90)
      : '';
    readout.value = `${r.elapsedMs ?? 0}ms${res}`;
  } catch (e: any) {
    stateText.value = '开跑异常';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    busy.value = false;
  }
}

/**
 * 急停：向页面发一次真实 Esc。
 * 主进程 run_loop 监听 before-input-event，收到 Esc 即置 panic 位 →
 * 循环在下一个 guard 处退出，并在 finally 里释放所有还按着的键。
 */
async function panic() {
  if (!api) return;
  busy.value = true;
  try {
    const id = await activeTabId();
    if (id == null) { stateText.value = '还没有打开页面'; hasError.value = true; return; }
    await api.action(id, 'press', { key: 'Escape', fast: true });
    stateText.value = '已发急停（Esc）';
    readout.value = '进行中的 run_loop 会立即中止并释放按键';
  } catch (e: any) {
    stateText.value = '急停失败';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  if (!api) { stateText.value = '仅桌面端可用'; hasError.value = true; return; }
  try { pinned.value = !!(await cw?.isAlwaysOnTop?.()); } catch { /* 老版本主进程无此接口 */ }
  // 移交状态：先拉一次（可能在本组件挂载前就开始代玩了），再订阅广播
  try {
    const st = await api.getHandoff?.();
    if (st && st.on) { handoffOn.value = true; handoffTabId.value = String(st.tabId || ''); }
  } catch { /* 老版本主进程无此接口 */ }
  try {
    offHandoff = api.onHandoff?.((p: any) => {
      handoffOn.value = !!(p && p.on);
      handoffTabId.value = String((p && p.tabId) || '');
    });
  } catch { /* ignore */ }
});

onBeforeUnmount(() => { try { offHandoff?.(); } catch { /* ignore */ } });

/**
 * 显式移交：把游戏窗当前这一页交给**本窗「页面对话」的会话**代玩。
 *
 * ★★ 语义修正（2026-11-15 用户拍板「游戏模式就是进游戏页让 AI 代玩，不该跑回聊天页」）：
 *   旧实现回落"主窗最近会话"，主窗没选会话就死路（「请先在主窗口打开一个会话」）——
 *   用户得专门跑到主窗聊天页，违背游戏模式的产品形态。现在移交目标 = 本 tab 的
 *   页面对话会话（没有就现建），用户在旁边面板直接发指令，agent 就地代玩。
 *   ★ 会话顺手升到 default 档：代玩 = 用户明确要 AI 动手，老会话若是 readonly 档
 *   （本修复之前建的全会话都是）点啥都被拒，移交等于白交。
 */
async function toggleHandoff() {
  if (!api) return;
  handoffBusy.value = true;
  hasError.value = false;
  try {
    if (handoffOn.value) {
      const r = await api.handoffRelease?.({ tabId: handoffTabId.value || undefined, reason: 'user' });
      if (r && r.ok === false) {
        stateText.value = '收回失败';
        readout.value = String(r.error || '').slice(0, 120);
        hasError.value = true;
      } else {
        stateText.value = '已收回代玩';
        readout.value = '智能体不再操作这一页；页面保持打开';
      }
    } else {
      const id = await activeTabId();
      if (id == null) {
        stateText.value = '还没有打开页面';
        readout.value = '先在上方地址栏输入网址，再点「交给智能体代玩」';
        hasError.value = true;
        return;
      }
      // ① 目标会话：本 tab 的页面对话会话（没有就现建；url/title 现取，历史入口要认得出是哪一页）
      let convId = '';
      try {
        let url = ''; let title = '';
        try { url = String(await api.getUrl?.(id) || ''); } catch { /* 取不到就按无名页建 */ }
        try { title = String((await api.action(id, 'get_page_info', {}))?.title || ''); } catch { /* 同上 */ }
        convId = await pageChat.ensureOwnConversation(String(id), { url, title });
      } catch (e: any) {
        stateText.value = '移交失败';
        readout.value = `创建代玩会话失败：${String(e?.message || e).slice(0, 90)}`;
        hasError.value = true;
        return;
      }
      // ② 代玩 = 明确要 AI 动手：会话权限升到 default（幂等；老 readonly 会话不升就是白交）
      try { await apiClient.patch(`/conversations/${encodeURIComponent(convId)}`, { permissionMode: 'default' }); } catch { /* 失败不阻断，后端闸门兜底 */ }
      const r = await api.handoff?.({ tabId: id, convId });
      if (!r || r.ok === false) {
        stateText.value = '移交失败';
        readout.value = String((r && r.error) || '未知原因').slice(0, 120);
        hasError.value = true;
      } else {
        stateText.value = '已交给智能体';
        readout.value = '在右侧「页面对话」发指令即可代玩；结束后点「收回代玩」';
      }
    }
  } catch (e: any) {
    stateText.value = '移交异常';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    handoffBusy.value = false;
  }
}

/** 置顶开关：默认关——切到别的应用时不该一直挡在前面 */
async function togglePin() {
  try {
    const r = await cw?.setAlwaysOnTop?.(!pinned.value);
    if (r && r.ok) pinned.value = !!r.on;
  } catch { /* 静默：置顶是增强能力，失败不影响读状态/急停 */ }
}
</script>

<style scoped>
.game-control-root { display: flex; flex-direction: column; flex: none; min-height: 0; }
.game-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 12px;
  background: var(--yz-bar-bg, #0f151e);
  border-top: 1px solid var(--yz-line, #202936);
  font-size: 11.5px; color: var(--yz-text-2, #cdd6e2);
  flex: none;
}
.dot { width: 7px; height: 7px; border-radius: 50%; background: #4a5666; flex: none; }
.dot.ok { background: #35c98a; }
.dot.busy { background: #e8a33a; animation: gb-pulse 1s infinite; }
.dot.err { background: #ff8d80; }
@keyframes gb-pulse { 50% { opacity: .45; } }
.state { font-weight: 600; white-space: nowrap; }
.readout {
  color: var(--yz-text-3, #8a97ab); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; max-width: 34vw; font-family: ui-monospace, Consolas, monospace;
}
.spacer { flex: 1; }
.gb-input {
  background: var(--yz-input-bg, #0b1017); border: 1px solid var(--yz-line, #232b37);
  color: var(--yz-text-2, #cdd6e2); font-size: 11.5px; padding: 4px 8px; border-radius: 6px;
  font-family: ui-monospace, Consolas, monospace; height: 26px;
}
.gb-input:focus { outline: none; border-color: #3a4a66; }
.gb-input--seq { width: 132px; }
.gb-input--num { width: 56px; text-align: center; }
.gb-btn, .gb-stop {
  border: 1px solid var(--yz-line, #232b37); background: var(--yz-btn-bg, #12161d);
  color: var(--yz-text-2, #cdd6e2); font-size: 11.5px; padding: 4px 10px;
  border-radius: 6px; cursor: pointer; font-family: inherit; white-space: nowrap;
}
.gb-btn:hover { background: #1b2230; }
.gb-btn:disabled, .gb-stop:disabled { opacity: .5; cursor: default; }
.gb-btn--go { border-color: #2f6e55; background: #0e1b17; color: #7fd4a8; }
.gb-btn--go:hover:not(:disabled) { background: #12241e; }
.gb-btn--handoff { border-color: #3a4a66; background: #101826; color: #9db7e0; }
.gb-btn--handoff:hover:not(:disabled) { background: #152133; }
.gb-btn--handoff.on { border-color: #7a5a2a; background: #2a2012; color: #e8c07a; }
.gb-btn--analyze { border-color: #35566e; background: #101c26; color: #8fc4e8; }
.gb-btn--analyze:hover:not(:disabled) { background: #152533; }
.gb-btn--analyze.on { border-color: #6a4a8a; background: #20152a; color: #c9a0e8; }
.gb-stop { border-color: #5c2b2b; background: #2a1618; color: #ff8d80; }
.gb-stop:hover:not(:disabled) { background: #3a1c1e; }
</style>
