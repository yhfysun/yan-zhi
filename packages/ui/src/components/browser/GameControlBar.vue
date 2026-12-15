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
  <div v-if="isGame" class="game-control-root">
    <div class="game-bar">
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
            :class="{ active: analysisOpen }"
            :disabled="handoffBusy"
            :aria-expanded="analysisOpen"
            title="分析当前游戏并生成玩法/挂机思路"
            @click="toggleAnalysis"
          >
            <ScanSearch :size="15" />
            <span>{{ analysisOpen ? '收起分析' : '分析游戏' }}</span>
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

    <div v-if="analysisOpen" class="gc-analysis-layer">
      <GameAnalysisPanel
        :tab-id="currentTabId"
        :url="currentUrl"
        :title="currentTitle"
        :scope="scope"
        @close="analysisOpen = false"
        @handoff="onAnalysisHandoff"
      />

    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Bot, MessageCircle, Pin, PinOff, Power, ScanSearch, Sparkles, Square,
} from 'lucide-vue-next';
// ★ 命名区分：局部 api = electronAPI.browserView（IPC 桥）；apiClient = 服务端 HTTP 客户端
import { api as apiClient } from '../../api/client';
import { usePageChatStore } from '../../stores/page-chat';
import GameAnalysisPanel from './GameAnalysisPanel.vue';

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

const analysisOpen = ref(false);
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
  if (analysisOpen.value) return '查看分析结果，或直接交给 AI 继续操作';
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

async function toggleAnalysis(): Promise<void> {
  if (analysisOpen.value) { analysisOpen.value = false; return; }
  const id = await syncActiveContext(true);
  if (id == null) {
    stateText.value = '还没有打开页面';
    readout.value = '先在上方地址栏打开一个网页游戏';
    hasError.value = true;
    return;
  }
  hasError.value = false;
  analysisOpen.value = true;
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
    analysisOpen.value = false;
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
  analysisOpen.value = false;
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
    analysisOpen.value = false;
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

onBeforeUnmount(() => { try { offHandoff?.(); } catch { /* ignore */ } });
</script>

<style scoped>
.game-control-root {
  position: relative;
  flex: none;
  min-height: 0;
  container-type: inline-size;
  container-name: game-control;
}
.game-bar {
  min-height: 58px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  gap: 12px;
  background: var(--skin-surface-raised, var(--color-surface, #fff));
  border-top: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 11%, transparent);
  box-shadow: 0 -4px 18px color-mix(in srgb, var(--color-text, #1a1d24) 7%, transparent);
  color: var(--color-text, #1a1d24);
}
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

.gc-analysis-layer {
  position: absolute;
  right: 12px;
  bottom: calc(100% + 8px);
  z-index: 300;
  width: min(470px, calc(100vw - 24px));
  max-height: min(560px, calc(100vh - 84px));
}
.gc-analysis-layer > * {
  min-height: 0;
}
@keyframes gc-pulse {
  50% { opacity: 0.42; }
}

@container game-control (max-width: 760px) {
  .gc-status-detail { display: none; }
  .gc-btn--analysis span { display: none; }
  .gc-btn--analysis { width: 32px; padding: 0; }
}
@container game-control (max-width: 600px) {
  .game-bar { padding-inline: 9px; gap: 8px; }
  .gc-status-icon { display: none; }
  .gc-status-title { font-size: 12px; }
  .gc-stop kbd { display: none; }
}
@container game-control (max-width: 480px) {
  .gc-status-copy { display: none; }
  .gc-primary { width: 34px; padding: 0; }
  .gc-primary span { display: none; }
  .gc-btn span { display: none; }
  .gc-btn { width: 32px; padding: 0; }
  .gc-stop span { display: none; }
  .gc-stop { width: 32px; padding: 0; }
}
</style>
