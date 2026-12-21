<!--
  AI 代玩控制条。

  只呈现用户主流程：
    · 让 AI 代玩 / 打开页面对话 / 收回；
    · 分析游戏；
    · 置顶窗口；
    · 急停（始终可用）。
  读状态、关弹窗、按键序列与手动循环属于开发调试能力，不进入用户界面。
-->
<template>
  <template v-if="isGame">
    <!-- ★ 2026-12-20 用户口径：「能放状态栏的按钮就放状态栏，浮在画面上很丑」。
         控件 Teleport 进 AppStatusBar 的 #st-game-slot，与状态栏既有项同一行同一字号；
         游戏画面从此没有任何浮层遮挡。状态栏不在时 :disabled 让它原地渲染，功能不丢。 -->
    <Teleport to="#st-game-slot" :disabled="!slotReady">
      <div class="game-bar" :class="{ 'in-statusbar': slotReady }">
      <div class="gc-status" :title="statusDetail">
        <span class="gc-status-icon" :class="statusTone">
          <Bot :size="16" />
        </span>
        <div class="gc-status-copy">
          <span class="gc-status-title">{{ statusTitle }}</span>
          <span class="gc-status-detail">{{ statusDetail }}</span>
        </div>
      </div>

      <div class="gc-actions">
        <template v-if="isGame">
          <template v-if="handoffOn">
            <button
              class="gc-primary"
              type="button"
              title="打开右侧页面对话"
              @click="openPageChat"
            >
              <MessageCircle :size="15" />
              <span>打开对话</span>
            </button>
            <button
              class="gc-btn"
              type="button"
              title="结束代玩，页面保持打开"
              :disabled="handoffBusy"
              @click="toggleHandoff"
            >
              <Power :size="14" />
              <span>收回</span>
            </button>
          </template>
          <button
            v-else
            class="gc-primary"
            type="button"
            title="把当前页面交给页面对话 AI 就地代玩"
            :disabled="handoffBusy"
            @click="toggleHandoff"
          >
            <Sparkles :size="15" />
            <span>{{ handoffBusy ? '正在连接…' : '让 AI 代玩' }}</span>
          </button>

          <button
            class="gc-btn gc-btn--analysis"
            type="button"
            :disabled="handoffBusy || analyzing"
            title="分析当前游戏，结果直接落在右侧「页面对话」里（可继续追问）"
            @click="runAnalysis"
          >
            <ScanSearch :size="15" />
            <span>{{ analyzing ? '分析中…' : '分析游戏' }}</span>
          </button>

          <button
            class="gc-icon-btn"
            type="button"
            :class="{ active: pinned }"
            :disabled="!cw"
            :aria-label="pinned ? '取消置顶窗口' : '置顶窗口'"
            :title="pinned ? '取消置顶窗口' : '置顶窗口'"
            @click="togglePin"
          >
            <component :is="pinned ? PinOff : Pin" :size="15" />
          </button>
        </template>

        <button
          class="gc-stop"
          type="button"
          :disabled="panicBusy"
          title="停止 AI 代玩并发送 Esc（全局急停 Ctrl+Alt+Esc）"
          @click="panic"
        >
          <Square :size="12" fill="currentColor" />
          <span>急停</span>
          <kbd>Esc</kbd>
        </button>
      </div>
      </div>
    </Teleport>
  </template>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Bot, MessageCircle, Pin, PinOff, Power, ScanSearch, Sparkles, Square,
} from 'lucide-vue-next';
// ★ 命名区分：局部 api = electronAPI.browserView（IPC 桥）；apiClient = 服务端 HTTP 客户端
import { api as apiClient } from '../../api/client';
import { usePageChatStore } from '../../stores/page-chat';
import { analyzeGameInBrowser, formatAnalysisMarkdown } from '../../composables/useGameAnalysis';
import { collectPageContext } from '../../utils/pageContext';

/** 游戏窗传 'game'，主窗口 /browser 传 'page' —— 两边 tab 空间不能串 */
const props = withDefaults(defineProps<{ scope?: string }>(), { scope: 'page' });
const isGame = computed(() => props.scope === 'game');
const wantScope = computed(() => (props.scope === 'game' ? 'game' : 'page'));

const api = (window as any).electronAPI?.browserView;
const cw = (window as any).electronAPI?.childWindow;
const pageChat = usePageChatStore();
const panicBusy = ref(false);
const pinned = ref(false);
const stateText = ref('准备就绪');
const readout = ref('分析当前游戏，或直接让 AI 代玩');
const hasError = ref(false);
const handoffOn = ref(false);
const handoffBusy = ref(false);
const handoffTabId = ref('');
let offHandoff: (() => void) | undefined;

/** 分析进行中（结果落进对话，不再开浮窗，所以没有"展开/收起"态） */
const analyzing = ref(false);
/**
 * 状态栏挂载点是否就绪（2026-12-20）：就绪 ⇒ 控件 Teleport 进状态栏；
 * 不就绪 ⇒ Teleport disabled，原地渲染，功能不丢。
 */
const slotReady = ref(false);
let slotPoll: ReturnType<typeof setInterval> | null = null;
function watchSlot() {
  slotReady.value = !!document.querySelector('#st-game-slot');
  if (slotReady.value) return;
  let n = 0;
  slotPoll = setInterval(() => {
    if (document.querySelector('#st-game-slot')) { slotReady.value = true; clearInterval(slotPoll!); slotPoll = null; }
    else if (++n > 24) { clearInterval(slotPoll!); slotPoll = null; }   // 约 6s 后放弃，保持原地渲染
  }, 250);
}
const currentTabId = ref('');
const currentUrl = ref('');
const currentTitle = ref('');

const statusTone = computed(() => {
  if (hasError.value) return 'error';
  if (handoffBusy.value || panicBusy.value) return 'busy';
  if (handoffOn.value) return 'active';
  return 'ready';
});

const statusTitle = computed(() => {
  if (panicBusy.value) return '正在急停';
  if (handoffBusy.value) return '正在连接 AI';
  if (handoffOn.value) return 'AI 已接管当前页面';
  if (hasError.value) return stateText.value || '需要处理';
  return stateText.value || '准备就绪';
});

const statusDetail = computed(() => {
  if (panicBusy.value) return '正在释放按键并中止当前页面任务';
  if (handoffBusy.value) return '正在创建本页专属会话';
  if (handoffOn.value) {
    const streaming = !!currentTabId.value && pageChat.isStreaming(currentTabId.value);
    return streaming ? '正在执行你的指令，可在右侧对话查看进度' : '在右侧对话中描述下一步，或打开对话';
  }
  if (hasError.value) return readout.value || stateText.value;
  if (analyzing.value) return '正在分析，结果会直接出现在右侧对话里';
  return readout.value || '分析当前游戏，或直接让 AI 代玩';
});

async function activeTabId(): Promise<string | number | null> {
  try {
    const r = await api.ensureActiveTab(wantScope.value);
    if (typeof r === 'string' || typeof r === 'number') return r;
    return (r && (r.tabId ?? r.id)) ?? null;
  } catch { return null; }
}

async function syncActiveContext(force = false): Promise<string | number | null> {
  if (!api) return null;
  const id = await activeTabId();
  if (id == null) {
    currentTabId.value = '';
    currentUrl.value = '';
    currentTitle.value = '';
    return null;
  }
  const key = String(id);
  currentTabId.value = key;
  if (force || !currentUrl.value) {
    try { currentUrl.value = String(await api.getUrl?.(id) || ''); } catch { currentUrl.value = ''; }
    try { currentTitle.value = String((await api.action(id, 'get_page_info', {}))?.title || ''); } catch { currentTitle.value = ''; }
  }
  return id;
}

/**
 * 分析游戏 → 结果作为一条消息落进右侧「页面对话」（不再开浮窗）。
 * ★ 用户口径：「游戏分析不需要弹窗啊，就在对话里面显示就好了」——浮窗会挡画面、
 *   与对话栏抢位置，而且看到结论后没法就地追问。落进对话后：可追问、可一键代玩。
 */
async function runAnalysis(): Promise<void> {
  const id = await syncActiveContext(true);
  if (id == null) {
    stateText.value = '还没有打开页面';
    readout.value = '先在上方地址栏打开一个网页游戏';
    hasError.value = true;
    return;
  }
  if (analyzing.value) return;
  const tabId = String(id);
  analyzing.value = true;
  hasError.value = false;
  stateText.value = '正在分析这个游戏…';
  readout.value = '识别游戏 → 联网查资料 → 整理玩法';
  // 让对话栏可见，用户能立刻看到结果落进来
  pageChat.requestDockOpen?.(tabId);
  try {
    const pageText = await readPageText(tabId);
    const out = await analyzeGameInBrowser({
      tabId, url: currentUrl.value, title: currentTitle.value, pageText,
    });
    if (!out.ok) {
      hasError.value = true;
      stateText.value = '分析失败';
      readout.value = out.error || '未知错误';
      pageChat.note(tabId, `⚠️ ${out.error || '分析失败'}`);
      return;
    }
    stateText.value = '分析完成';
    readout.value = `${out.analysis?.genre || 'unknown'} · 可直接追问或让我代玩`;
    pageChat.note(tabId, formatAnalysisMarkdown(out));
  } catch (e: any) {
    hasError.value = true;
    stateText.value = '分析失败';
    readout.value = String(e?.message || e);
  } finally {
    analyzing.value = false;
  }
}

/** 读页面可见文本（canvas 小游戏通常为空，交给编排层去联网补） */
async function readPageText(tabId: string): Promise<string> {
  try {
    const ctx = await collectPageContext(tabId, { url: currentUrl.value, title: currentTitle.value });
    return ctx.visibleText || '';
  } catch { return ''; }
}

/** 急停始终可用：同时中止右侧页面对话任务、发送 Esc，让 run_loop 在下一 guard 释放按键。 */
async function panic(): Promise<void> {
  if (!api || panicBusy.value) return;
  panicBusy.value = true;
  hasError.value = false;
  try {
    const id = await activeTabId();
    if (id == null) {
      stateText.value = '还没有打开页面';
      readout.value = '当前没有可停止的页面任务';
      hasError.value = true;
      return;
    }
    const key = String(id);
    currentTabId.value = key;
    if (pageChat.isStreaming(key)) void pageChat.stop(key);
    await api.action(id, 'press', { key: 'Escape', fast: true });
    if (handoffOn.value) {
      try {
        await api.handoffRelease?.({
          tabId: handoffTabId.value || key,
          reason: 'panic',
        });
      } catch { /* 急停优先：释放失败不阻塞本地收口 */ }
      handoffOn.value = false;
      handoffTabId.value = '';
    }
    stateText.value = '已急停';
    readout.value = '已停止页面对话任务、收回代玩，并发送 Esc 中止页面动作';
  } catch (e: any) {
    stateText.value = '急停失败';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    panicBusy.value = false;
  }
}

async function openPageChat(): Promise<void> {
  let id = currentTabId.value || handoffTabId.value;
  if (!id) {
    const active = await activeTabId();
    id = active == null ? '' : String(active);
  }
  if (id) pageChat.requestDockOpen(id);
}

async function onAnalysisHandoff(): Promise<void> {
  if (handoffOn.value) await openPageChat();
  else await toggleHandoff();
}

/**
 * 显式移交：把游戏窗当前这一页交给本 tab 的页面对话会话。
 * 成功后会主动打开右侧面板并写入一条引导，用户无需再猜下一步去哪里。
 */
async function toggleHandoff(): Promise<void> {
  if (!api) return;
  handoffBusy.value = true;
  hasError.value = false;
  try {
    if (handoffOn.value) {
      const key = handoffTabId.value || currentTabId.value;
      if (key && pageChat.isStreaming(key)) await pageChat.stop(key);
      const r = await api.handoffRelease?.({ tabId: handoffTabId.value || undefined, reason: 'user' });
      if (r && r.ok === false) {
        stateText.value = '收回失败';
        readout.value = String(r.error || '').slice(0, 120);
        hasError.value = true;
        return;
      }
      handoffOn.value = false;
      handoffTabId.value = '';
      stateText.value = '已收回代玩';
      readout.value = '智能体不再操作这一页；页面保持打开';
      return;
    }

    const id = await syncActiveContext(true);
    if (id == null) {
      stateText.value = '还没有打开页面';
      readout.value = '先在上方地址栏打开一个网页游戏，再点「让 AI 代玩」';
      hasError.value = true;
      return;
    }
    const key = String(id);

    // 移交前自动清理遮挡弹窗（主进程只点关闭/知道了/跳过/稍后，不碰领取/购买）。
    let autoClosed = 0;
    try {
      const d = await api.action(id, 'dismiss_overlays', {});
      autoClosed = Number(d && d.closed) || 0;
    } catch { /* 清理失败不阻断移交，AI 仍可在页面内处理 */ }

    let convId = '';
    try {
      convId = await pageChat.ensureOwnConversation(key, {
        url: currentUrl.value,
        title: currentTitle.value,
      });
    } catch (e: any) {
      stateText.value = '移交失败';
      readout.value = `创建代玩会话失败：${String(e?.message || e).slice(0, 90)}`;
      hasError.value = true;
      return;
    }

    try {
      await apiClient.patch(`/conversations/${encodeURIComponent(convId)}`, { permissionMode: 'default' });
    } catch { /* 失败不阻断，后端闸门兜底 */ }

    const r = await api.handoff?.({ tabId: id, convId });
    if (!r || r.ok === false) {
      stateText.value = '移交失败';
      readout.value = String((r && r.error) || '未知原因').slice(0, 120);
      hasError.value = true;
      return;
    }

    handoffOn.value = true;
    handoffTabId.value = key;
    currentTabId.value = key;
    stateText.value = '已交给智能体';
    readout.value = '在右侧页面对话中发出指令即可代玩；结束后点「收回」';
    // 反复收回/移交不重复往对话里塞同一段引导；只在当前会话还没有接管提示时写一次。
    const hasGuide = pageChat.stateOf(key).messages.some((m) => m.content.includes('AI 已接管当前页面'));
    if (!hasGuide) {
      pageChat.note(
        key,
        autoClosed
          ? `已自动清理 ${autoClosed} 个遮挡弹窗，AI 已接管当前页面。直接告诉它要做什么，例如「先查看当前关卡和资源，再继续玩」。`
          : 'AI 已接管当前页面。直接告诉它要做什么，例如「先查看当前关卡和资源，再继续玩」或「完成当前每日任务」。',
      );
    }
    pageChat.requestDockOpen(key);
  } catch (e: any) {
    stateText.value = '移交异常';
    readout.value = String(e?.message || e).slice(0, 120);
    hasError.value = true;
  } finally {
    handoffBusy.value = false;
  }
}

async function togglePin(): Promise<void> {
  try {
    const r = await cw?.setAlwaysOnTop?.(!pinned.value);
    if (r && r.ok) pinned.value = !!r.on;
  } catch { /* 置顶失败不影响主流程 */ }
}

onMounted(async () => {
  watchSlot();
  if (!api) {
    stateText.value = '仅桌面端可用';
    hasError.value = true;
    return;
  }
  try { pinned.value = !!(await cw?.isAlwaysOnTop?.()); } catch { /* 老版本主进程无此接口 */ }
  try {
    const st = await api.getHandoff?.();
    if (st && st.on) {
      handoffOn.value = true;
      handoffTabId.value = String(st.tabId || '');
      currentTabId.value = handoffTabId.value;
    }
  } catch { /* 老版本主进程无此接口 */ }
  try {
    offHandoff = api.onHandoff?.((p: any) => {
      const wasOn = handoffOn.value;
      handoffOn.value = !!(p && p.on);
      handoffTabId.value = String((p && p.tabId) || '');
      if (p && p.tabId) currentTabId.value = String(p.tabId);
      if (wasOn && !handoffOn.value && p?.reason === 'task-finished') {
        stateText.value = '代玩任务已完成';
        readout.value = '页面保持打开，可继续手动操作或再次让 AI 代玩';
      }
    });
  } catch { /* ignore */ }
  void syncActiveContext();
});

onBeforeUnmount(() => {
  try { offHandoff?.(); } catch { /* ignore */ }
  if (slotPoll) { clearInterval(slotPoll); slotPoll = null; }
});
</script>

<style scoped>
/* 控件本体（2026-12-20 收进状态栏）：
   · .in-statusbar —— 正常态，随状态栏同一行同一字号，不加自己的底色/边框/阴影；
   · 无 .in-statusbar —— 状态栏不在时的兜底，原地浮在画面底部，功能仍可见可用。
   ★ 游戏画面不再被任何浮层遮挡（用户口径：浮在画面上很丑）。 */
.game-bar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: inherit;
}
.game-bar:not(.in-statusbar) {
  position: fixed; left: 50%; transform: translateX(-50%); bottom: 40px; z-index: 300;
  min-height: 44px; padding: 7px 10px; gap: 12px;
  border-radius: 999px;
  background: var(--skin-surface-raised, var(--color-surface, #fff));
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 12%, transparent);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.16);
  color: var(--color-text, #1a1d24);
}
/* ★ 状态栏原生尺度（2026-12-20 二次修正）。
   第一版我把整条控制条 Teleport 进状态栏，但按钮是 32px 带边框的——
   而 .app-statusbar 是 `height:26px; white-space:nowrap; overflow:hidden`，
   于是控件撑出上沿、视觉上变成"状态栏上面又自造了一条栏"（用户截图实报）。
   正确做法：进状态栏后就按状态栏的规格重画——20px 高、11px 字号、无边框无底色、
   与相邻 st-item 同一基线，看起来本来就是状态栏的一部分。 */
.game-bar.in-statusbar { gap: 4px; height: 20px; align-items: center; }
.game-bar.in-statusbar .gc-status-copy,
.game-bar.in-statusbar .gc-status-detail,
.game-bar.in-statusbar .gc-status-title { display: none; }
.game-bar.in-statusbar .gc-status { flex: none; gap: 0; }
.game-bar.in-statusbar .gc-actions { gap: 4px; }
.game-bar.in-statusbar .gc-primary,
.game-bar.in-statusbar .gc-btn,
.game-bar.in-statusbar .gc-stop,
.game-bar.in-statusbar .gc-icon-btn {
  height: 20px;
  min-width: 20px;
  padding: 0 7px;
  gap: 4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  box-shadow: none;
  font-size: 11px;
  font-weight: 550;
  line-height: 1;
}
.game-bar.in-statusbar .gc-icon-btn { width: 20px; padding: 0; }
.game-bar.in-statusbar .gc-primary { color: var(--color-primary); }
.game-bar.in-statusbar .gc-primary:hover { background: color-mix(in srgb, var(--color-primary) 12%, transparent); }
.game-bar.in-statusbar .gc-btn:hover { background: color-mix(in srgb, var(--color-text, #1a1d24) 8%, transparent); }
.game-bar.in-statusbar .gc-stop { color: var(--color-danger); }
.game-bar.in-statusbar .gc-stop:hover { background: color-mix(in srgb, var(--color-danger) 12%, transparent); }
.game-bar.in-statusbar .gc-stop kbd { display: none; }
.game-bar.in-statusbar .gc-status-icon { width: 18px; height: 18px; }
.gc-status {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
}
.gc-status-icon {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text, #1a1d24) 6%, transparent);
  color: var(--color-text-secondary, #5a6272);
  transition: background var(--motion-base, 180ms) ease, color var(--motion-base, 180ms) ease;
}
.gc-status-icon.ready { color: var(--color-success, #2e7d5b); background: color-mix(in srgb, var(--color-success, #2e7d5b) 10%, transparent); }
.gc-status-icon.active { color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 12%, transparent); }
.gc-status-icon.busy { color: var(--color-warning); background: color-mix(in srgb, var(--color-warning) 12%, transparent); }
.gc-status-icon.error { color: var(--color-danger); background: color-mix(in srgb, var(--color-danger) 11%, transparent); }
.gc-status-icon.busy svg { animation: gc-pulse 1.2s ease-in-out infinite; }
.gc-status-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.gc-status-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text, #1a1d24);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.35;
}
.gc-status-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-secondary, #5a6272);
  font-size: 11px;
  line-height: 1.4;
}
.gc-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.gc-primary,
.gc-btn,
.gc-icon-btn,
.gc-stop {
  height: 32px;
  border-radius: 8px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background var(--motion-fast, 120ms) ease,
    border-color var(--motion-fast, 120ms) ease,
    color var(--motion-fast, 120ms) ease;
}
.gc-primary {
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, transparent);
  background: color-mix(in srgb, var(--color-primary) 11%, var(--skin-surface-raised, #fff));
  color: var(--color-primary);
  font-weight: 650;
  white-space: nowrap;
}
.gc-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-primary) 17%, var(--skin-surface-raised, #fff));
}
.gc-btn {
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 11%, transparent);
  background: transparent;
  color: var(--color-text-secondary, #5a6272);
  white-space: nowrap;
}
.gc-btn:hover:not(:disabled),
.gc-icon-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-text, #1a1d24) 6%, transparent);
  color: var(--color-text, #1a1d24);
}
.gc-btn.active,
.gc-icon-btn.active {
  border-color: color-mix(in srgb, var(--color-primary) 32%, transparent);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
}
.gc-icon-btn {
  width: 32px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 11%, transparent);
  background: transparent;
  color: var(--color-text-secondary, #5a6272);
}
.gc-stop {
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 32%, transparent);
  background: color-mix(in srgb, var(--color-danger) 8%, var(--skin-surface-raised, #fff));
  color: var(--color-danger);
  font-weight: 650;
  white-space: nowrap;
}
.gc-stop:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-danger) 15%, var(--skin-surface-raised, #fff));
}
.gc-stop kbd {
  padding: 1px 5px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 26%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-danger) 6%, transparent);
  font-family: var(--font-mono, Consolas, monospace);
  font-size: 10px;
  line-height: 1.35;
}
.gc-primary:disabled,
.gc-btn:disabled,
.gc-icon-btn:disabled,
.gc-stop:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.gc-primary:focus-visible,
.gc-btn:focus-visible,
.gc-icon-btn:focus-visible,
.gc-stop:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 58%, transparent);
  outline-offset: 2px;
}

/* 浮窗层已删（2026-12-20）：分析结果改为落进「页面对话」，不再遮挡游戏画面。
   原先按 container-name: game-control 写的窄屏规则一并移除——控件现在随状态栏，
   窄屏隐藏逻辑改由 .in-statusbar 的 copy/detail 隐藏 + 按钮图标化承担。 */
@keyframes gc-pulse {
  50% { opacity: 0.42; }
}

/* 窄屏收口：控件随状态栏后没有 container-name 了，改用视口媒体查询。
   状态栏空间紧 ⇒ 只留图标，文字与 kbd 提示收进 title 悬停。 */
@media (max-width: 900px) {
  .game-bar.in-statusbar .gc-btn span,
  .game-bar.in-statusbar .gc-primary span,
  .game-bar.in-statusbar .gc-stop span,
  .game-bar.in-statusbar .gc-stop kbd { display: none; }
  .game-bar.in-statusbar .gc-btn,
  .game-bar.in-statusbar .gc-primary,
  .game-bar.in-statusbar .gc-stop { width: 30px; padding: 0; }
}
/* 兜底浮条（状态栏不在时）仍按窄屏压缩 */
@media (max-width: 600px) {
  .game-bar:not(.in-statusbar) .gc-status-copy { display: none; }
  .game-bar:not(.in-statusbar) .gc-stop kbd { display: none; }
}
</style>
