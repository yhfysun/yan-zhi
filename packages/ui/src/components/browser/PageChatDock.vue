<!--
  页面内对话面板（P0/P1）——浏览器面板右侧停靠的「页面助手」。

  对标（WorkMateAI 内置浏览器）：右侧停靠对话，轻任务就地做，重任务移交主智能体。
  设计见 docs/浏览器-页面内对话与页面指令-方案-20261016.md §4（对话）与 §5（页面指令）。

  ★ 三个"必须"：
    1) **按 tab 隔离**：状态全部走 `usePageChatStore`（键 = tabId），组件本身不持消息状态 ——
       切 tab 时本组件不重建，靠 tabId 取对应状态，"切 tab 结果串了另一页的回答"从结构上不可能。
    2) **关闭标签页即清除**：由 BrowserPanel 在关 tab 时调 `dropTab(tabId)`（本组件不做，避免两处实现）。
    3) **动手就动这一页**：提示词里写明执行面口径（不要新开页 / 不要传 tabId / 未绑定先用
       browser_navigate 原地建绑定），见 utils/pageContext.ts 的 buildPageTaskPrompt。
-->
<template>
  <aside
    class="page-chat-dock"
    :class="{ 'is-resizing': resizing }"
    :style="{ width: panelWidth + 'px' }"
    data-yz-annotate-id="browser-page-chat"
    data-yz-annotate-label="页面对话"
    aria-label="页面对话"
  >
    <div
      class="pcd-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整页面对话宽度"
      title="拖动调整宽度 · 双击复位"
      @mousedown.stop.prevent="startResize"
      @dblclick.stop.prevent="resetWidth"
    ></div>

    <header class="pcd-head">
      <div class="pcd-head-main">
        <span class="pcd-avatar" aria-hidden="true">
          <el-icon :size="15"><ChatDotRound /></el-icon>
        </span>
        <div class="pcd-heading">
          <div class="pcd-title">页面对话</div>
          <div class="pcd-subtitle" :title="scopeHint">
            <span class="pcd-status-dot" :class="{ busy: state.streaming }"></span>
            <span class="pcd-subtitle-text">{{ contextLabel }}</span>
          </div>
        </div>
      </div>
      <div class="pcd-head-actions">
        <button
          class="pcd-new-btn"
          type="button"
          title="新建对话（旧的保留在历史里）"
          @click="onNew"
        >
          <el-icon :size="13"><Plus /></el-icon>
          <span>新建</span>
        </button>
        <button
          class="pcd-icon-btn"
          type="button"
          title="历史页面会话"
          aria-label="历史页面会话"
          @click="historyVisible = true"
        >
          <el-icon :size="15"><Clock /></el-icon>
        </button>
        <el-dropdown
          trigger="click"
          placement="bottom-end"
          popper-class="pcd-more-popper"
          @command="onMoreCommand"
        >
          <button class="pcd-icon-btn" type="button" title="更多操作" aria-label="更多操作">
            <el-icon :size="15"><MoreFilled /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="commands">
                <el-icon><Setting /></el-icon>页面指令
              </el-dropdown-item>
              <el-dropdown-item command="distill" :disabled="!distillMessages.length">
                <el-icon><MagicStick /></el-icon>总结为技能
              </el-dropdown-item>
              <el-dropdown-item
                command="clear"
                divided
                :disabled="!state.messages.length"
              >
                <el-icon><Delete /></el-icon>清空对话
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <button
          class="pcd-icon-btn"
          type="button"
          title="收起面板"
          aria-label="收起面板"
          @click="$emit('close')"
        >
          <el-icon :size="15"><Close /></el-icon>
        </button>
      </div>
    </header>

    <div ref="listRef" class="pcd-list" @scroll="onListScroll">
      <div v-if="state.repairHint" class="pcd-repair">
        <span>上一条脚本执行失败，可以让 AI 给出修正版。</span>
        <button
          type="button"
          :disabled="state.streaming || convBusy"
          @click="onRepairScript"
        >
          <el-icon :size="13"><MagicStick /></el-icon>
          修复脚本
        </button>
      </div>

      <div v-if="!state.messages.length" class="pcd-empty">
        <div class="pcd-empty-icon" aria-hidden="true">
          <el-icon :size="22"><ChatDotRound /></el-icon>
        </div>
        <p class="pcd-empty-title">问问这一页</p>
        <p class="pcd-empty-sub">总结内容、查找信息，或直接让它操作当前页面。</p>
        <div v-if="matchedCmds.length" class="pcd-command-block">
          <div class="pcd-command-label">可用指令</div>
          <div class="pcd-chips">
            <button
              v-for="c in matchedCmds"
              :key="c.pageCommandId"
              class="pcd-chip"
              type="button"
              :class="{ 'is-script': c.pageKind === 'script' }"
              :title="chipTitle(c)"
              :disabled="state.streaming || convBusy"
              @click="runDef(c)"
            >
              <span class="pcd-chip-name">{{ c.name }}</span>
              <span v-if="c.pageKind === 'script'" class="pcd-chip-kind">脚本</span>
            </button>
          </div>
        </div>
        <div v-else class="pcd-no-command">
          <span>当前页面暂无匹配指令</span>
          <button type="button" @click="$emit('manage')">新建指令</button>
        </div>
        <p v-if="cmdsStore.warning" class="pcd-warn">{{ cmdsStore.warning }}</p>
      </div>

      <div
        v-for="m in state.messages"
        :key="m.id"
        class="pcd-msg"
        :class="[m.role === 'user' ? 'is-user' : 'is-assistant', { 'is-note': m.error }]"
      >
        <div v-if="m.error" class="pcd-note" :class="`is-${m.errorKind || 'error'}`">
          <div class="pcd-note-line" v-html="renderMarkdown(firstLine(m.content))"></div>
          <details v-if="m.content !== firstLine(m.content)" class="pcd-note-more">
            <summary>查看详情</summary>
            <div v-html="renderMarkdown(m.content)"></div>
          </details>
          <div v-if="m.errorKind === 'interrupted'" class="pcd-note-actions">
            <button class="pcd-note-act" @click="onSend()">重试上一条</button>
          </div>
          <div v-else-if="m.errorKind === 'error'" class="pcd-note-actions">
            <button class="pcd-note-act" @click="onNew">新建对话</button>
          </div>
        </div>
        <div v-else class="pcd-bubble" :class="{ 'is-clamped': isClamped(m) }">
          <div v-html="renderAssistantMarkdown(m.content)"></div>
          <button v-if="isClampable(m)" class="pcd-expand" @click="toggleExpand(m.id)">
            {{ expandedIds.has(m.id) ? '收起' : '展开全文' }}
          </button>
        </div>
        <span v-if="m.streaming" class="pcd-cursor">▍</span>
      </div>
    </div>

    <div v-if="state.tools.length" class="pcd-tools">
      <div class="pcd-tools-head">页面操作</div>
      <div v-for="(t, i) in state.tools" :key="i" class="pcd-tool">
        <span class="pcd-tool-dot" :class="t.status"></span>
        <span class="pcd-tool-label" :title="t.name">{{ t.label }}</span>
        <span v-if="t.status === 'timeout'" class="pcd-tool-warn">超时未回执</span>
      </div>
    </div>

    <div class="pcd-composer">
      <textarea
        v-model="draft"
        class="pcd-input"
        rows="2"
        :disabled="state.streaming || convBusy"
        :placeholder="inputPlaceholder"
        @keydown.enter.exact.prevent="onSend()"
      ></textarea>
      <div class="pcd-composer-foot">
        <el-popover
          v-model:visible="modelPopOpen"
          placement="top-start" :width="260" trigger="click" :show-arrow="false"
          popper-class="model-select-popper pcd-model-popper"
        >
          <template #reference>
            <button type="button" class="pcd-model-btn" :title="`模型：${currentModelName}`">
              <el-icon :size="14"><Cpu /></el-icon>
              <span class="pcd-model-name">{{ currentModelName }}</span>
              <el-icon class="pcd-model-caret" :size="11"><ArrowDown /></el-icon>
            </button>
          </template>
          <div class="pop-select-list pop-select-models">
            <el-input v-model="modelSearch" size="small" placeholder="搜索模型" clearable class="pop-model-search">
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <div class="pop-select-item" :class="{ active: !modelOverrideKey }" @click="pickOverride('')">
              <span class="pop-select-name">跟随全局默认模型</span>
            </div>
            <div class="pop-model-scroll">
              <template v-for="g in filteredModelGroups" :key="g.platformId">
                <div class="pop-select-label pop-model-group">
                  <span class="pop-model-platform">{{ g.platformName }}</span>
                  <span class="pop-model-count">{{ g.models.length }}</span>
                </div>
                <div
                  v-for="m in g.models" :key="m.id"
                  class="pop-select-item pop-select-model" :class="{ active: m.id === modelOverrideKey }"
                  @click="pickOverride(m.id, g.platformId)"
                >
                  <span class="pop-select-name">{{ m.alias || m.modelId }}</span>
                  <span class="pop-select-ctx">{{ m.contextWindow ? `${Math.round(m.contextWindow / 1000)}K` : '' }}</span>
                </div>
              </template>
              <div v-if="!filteredModelGroups.length" class="pop-model-empty">没有匹配的模型</div>
            </div>
          </div>
        </el-popover>
        <button
          v-if="state.streaming"
          class="pcd-send stop"
          type="button"
          title="停止生成"
          @click="onStop"
        >
          <el-icon :size="13"><VideoPause /></el-icon>
          <span>停止</span>
        </button>
        <button
          v-else
          class="pcd-send"
          type="button"
          title="发送"
          :disabled="!draft.trim() || convBusy"
          @click="onSend()"
        >
          <el-icon :size="13"><Promotion /></el-icon>
          <span>发送</span>
        </button>
      </div>
    </div>

    <!-- P3-5 历史：列表 / 打开（切本 tab 的会话绑定并读回消息）/ 删除（软删进回收站） -->
    <PageChatHistoryDialog
      v-model:visible="historyVisible"
      :tab-id="tabId"
      :current-conv-id="state.conversationId"
      :current-host="hostOf(url || '')"
      @opened="scrollToBottom"
    />

    <!-- 总结成 Skill：复用主对话那套蒸馏弹窗（勾选素材 → 蒸馏 → 改造 → 存进技能商店）。
         ★ 只喂**真正的对话**（distillMessagesOf 丢掉"已停止/漂移告警"这类本地面板提示），
           否则用户存出来的技能里会多出一条莫名其妙的运维步骤。 -->
    <DistillDialog v-model:visible="distillVisible" :messages="distillMessages" />
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowDown, ChatDotRound, Clock, Close, Cpu, Delete, MagicStick, MoreFilled,
  Plus, Promotion, Search, Setting, VideoPause,
} from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { usePageChatStore } from '../../stores/page-chat';
import { usePageCommandsStore } from '../../stores/page-commands';
import { usePlatformStore } from '../../stores/platform';
import { useSettingsStore } from '../../stores/settings';
// 命令中枢（2026-10-16）：chips 的清单经命令总线取（与聊天框的 `/` 菜单同一套口径）
import { useCommandsStore } from '../../stores/commands';
import type { CommandDef } from '@yan-zhi/core';
import {
  buildScriptRepairPrompt, buildScriptSource, digestOf, formatScriptResult, inputPromptsOf, needsConfirm,
  renderCommandBody, usedVarsOf, type PageCommand, type PageCommandVars,
} from '../../utils/pageCommand';
import { collectPageContext, hostOf } from '../../utils/pageContext';
import { distillMessagesOf } from '../../utils/pageChatHistory';
import { useChat } from '../../composables/chat/useChat';
// P3-5：历史弹窗（本目录）+ 总结成 skill（复用主对话那套蒸馏弹窗，不另造一套）
import PageChatHistoryDialog from './PageChatHistoryDialog.vue';
import DistillDialog from '../DistillDialog.vue';

const props = defineProps<{
  /** 当前页所在 tab（状态键） */
  tabId: string;
  /** 当前页地址（空 / 非 http ⇒ 不可对话） */
  url: string;
  /** 当前页标题（指令模板 ${title} 用） */
  title?: string;
  /** 归属空间：'preview'（对话右栏）| 'page'（/browser 独立页） */
  scope: string;
  /** 已存在的会话 id：preview 空间传当前会话；page 空间留空 ⇒ 本 tab 自建会话 */
  convId?: string;
  /** 会话的智能体（preview 空间传当前会话的 agentId；留空走服务端默认） */
  agentId?: string;
  /** 面板当前标签数（P0.1 漂移检测：执行期间多出来的标签页可能是 AI 自己开的） */
  tabCount?: number;
}>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'manage'): void }>();

const pageChat = usePageChatStore();
const cmdsStore = usePageCommandsStore();
const commandsStore = useCommandsStore();
const { renderMarkdown, renderAssistantMarkdown, store: chatStore } = useChat();

// ===== 模型切换（2026-11-15）：与办公聊天输入框**同款形态**（用户拍板不要两套）——
// 胶囊按钮 + 搜索 + 平台分组弹层；modelGroups 直接复用 useChat 那份（同一实现，不再各写一份）。
const platformStore = usePlatformStore();
const settingsStore = useSettingsStore();
const { modelGroups } = useChat();
const modelPopOpen = ref(false);
const modelSearch = ref('');
const filteredModelGroups = computed(() => {
  const kw = modelSearch.value.trim().toLowerCase();
  const groups = modelGroups.value as Array<{ platformId: string; platformName: string; models: any[] }>;
  if (!kw) return groups;
  return groups
    .map((g) => ({ ...g, models: g.models.filter((m) => String(`${m.alias || ''}${m.modelId || ''}`).toLowerCase().includes(kw)) }))
    .filter((g) => g.models.length > 0);
});
const modelOverrideKey = computed(() => {
  const o = pageChat.modelOverride;
  return o ? `${o.platformId}::${o.modelId}` : '';
});
const currentModelName = computed(() => {
  const o = pageChat.modelOverride;
  if (o) return o.alias;
  // 跟随全局：显示全局默认模型的名字（取不到就笼统说"默认"）
  for (const g of modelGroups.value as Array<{ platformId: string; models: any[] }>) {
    const hit = g.models.find((m) => String(m.id) === String((settingsStore.settings as any).defaultModelId));
    if (hit) return String(hit.alias || hit.modelId);
  }
  return '默认';
});
/** 面板覆盖的选中值是「platformId::modelId」，pick 时拆开写回 store */
function pickOverride(modelId: string, platformId?: string): void {
  if (!modelId) { pageChat.setModelOverride(null); modelPopOpen.value = false; return; }
  const g = (modelGroups.value as Array<{ platformId: string; models: any[] }>).find((x) => x.platformId === platformId);
  const m = g?.models.find((x) => String(x.id) === String(modelId));
  if (m && g) pageChat.setModelOverride({ platformId: g.platformId, modelId: String(modelId), alias: String(m.alias || m.modelId) });
  modelPopOpen.value = false;
}
// ★ 游戏窗是独立渲染进程：platformStore 的模型清单未必加载（共享缓存被单实体视图清空的老坑，
//   MEMORY 判据 #6）。进面板时兜底拉一次，保证选择器有货。
onMounted(async () => {
  try {
    if (!platformStore.modelsLoaded || !(platformStore.models || []).length) {
      if (!platformStore.platformsLoaded) await platformStore.loadPlatforms();
      await platformStore.loadModels();
    }
  } catch { /* 取不到模型清单就不显示可选项，选择器仍可见 */ }
});

// ===== 面板可拖宽（2026-12-13）=====
// 对标 Cursor / Edge Copilot / 若道：拖左边缘 320–560px，写入 localStorage，双击复位。
const PANEL_MIN = 320;
const PANEL_MAX = 560;
const PANEL_DEFAULT = 380;
const PANEL_STORAGE_KEY = 'yz.browser.pageChatWidth.v2';
const panelWidth = ref(PANEL_DEFAULT);
const resizing = ref(false);
let resizeStartX = 0;
let resizeStartWidth = 0;

function startResize(e: MouseEvent): void {
  resizing.value = true;
  resizeStartX = e.clientX;
  resizeStartWidth = panelWidth.value;
  window.addEventListener('mousemove', onResize);
  window.addEventListener('mouseup', stopResize);
}
function onResize(e: MouseEvent): void {
  if (!resizing.value) return;
  // 面板在右、向左拖 = 变宽 ⇒ delta 取反
  const next = resizeStartWidth - (e.clientX - resizeStartX);
  panelWidth.value = Math.min(PANEL_MAX, Math.max(PANEL_MIN, next));
}
function stopResize(): void {
  if (!resizing.value) return;
  resizing.value = false;
  window.removeEventListener('mousemove', onResize);
  window.removeEventListener('mouseup', stopResize);
  try { localStorage.setItem(PANEL_STORAGE_KEY, String(panelWidth.value)); } catch { /* 无痕模式等忽略 */ }
}
function resetWidth(): void {
  panelWidth.value = PANEL_DEFAULT;
  try { localStorage.setItem(PANEL_STORAGE_KEY, String(PANEL_DEFAULT)); } catch { /* ignore */ }
}
onMounted(() => {
  try {
    const saved = Number(localStorage.getItem(PANEL_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= PANEL_MIN && saved <= PANEL_MAX) panelWidth.value = saved;
  } catch { /* ignore */ }
});
onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onResize);
  window.removeEventListener('mouseup', stopResize);
});

const draft = ref('');
const listRef = ref<HTMLElement | null>(null);
/** P3-5：历史弹窗 / 蒸馏弹窗的开关 */
const historyVisible = ref(false);
const distillVisible = ref(false);

// ===== 长内容折叠（2026-11-15 用户「聊天页面UI真的需要优化，说了多少遍」）=====
// 错误/授权指引类 note 只露首行（details）；超过 600 字的助手消息默认钳到 280px 可展开。
const CLAMP_LEN = 600;
const expandedIds = ref(new Set<string>());
function firstLine(s: string): string {
  const line = String(s || '').split('\n').find((l) => l.trim()) || '';
  return line.length > 90 ? line.slice(0, 90) + '…' : line;
}
function isClampable(m: { id?: string; content: string; error?: boolean }): boolean {
  return !m.error && String(m.content || '').length > CLAMP_LEN;
}
function isClamped(m: { id: string; content: string; error?: boolean }): boolean {
  return isClampable(m) && !expandedIds.value.has(m.id);
}
function toggleExpand(id: string): void {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  expandedIds.value = next;
}

const state = computed(() => pageChat.stateOf(props.tabId));
/** 蒸馏素材：只含真正的对话（丢掉"已停止""页面漂移"这类本地面板提示） */
const distillMessages = computed(() => distillMessagesOf(state.value.messages));
const isOwnConv = computed(() => !!state.value.ownConversation);
// preview 空间共用主会话：主会话正在跑任务时不允许再塞一条（避免同会话任务互抢）
const convBusy = computed(() =>
  !isOwnConv.value && !!props.convId && chatStore.isConvStreaming(props.convId),
);
const scopeHint = computed(() => (isOwnConv.value
  ? '本页独立会话，历史可在「历史」中回看'
  : '复用当前会话，操作会作用于当前页面'));
const contextLabel = computed(() => {
  const host = hostOf(props.url || '');
  const scope = isOwnConv.value ? '本页专属' : '当前会话';
  return host ? `${host} · ${scope}` : scope;
});
const inputPlaceholder = computed(() => (convBusy.value
  ? '当前会话正在执行任务，等它结束再问'
  : '问这一页，或让它帮你操作…'));

/** 当前页命中的页面指令（P1）：站点专属在前、全局在后；一条都没有时给"新建指令"。
 *  ★ 2026-10-16 起经**命令总线**取（`CommandDef` 形态，`kind:'page'`）——
 *    与聊天框的 `/` 菜单共用同一套"列出 + 搜索"口径，不再各写一份列表逻辑。
 *    匹配与排序仍是 `utils/pageCommand` 的 matchPageCommands（总线只做形态转换）。 */
const matchedCmds = computed(() => commandsStore.pageDefsFor(props.url || ''));

/** chips 的 tooltip：优先说明，其次指令正文（点下去之前的最后一道"这条到底要干什么"） */
function chipTitle(c: CommandDef): string {
  const prefix = c.pageKind === 'script' ? '脚本指令（执行前确认）：' : '';
  const raw = commandsStore.pageCommandById(c.pageCommandId);
  return prefix + (c.desc || raw?.body || '');
}

/**
 * 执行一条 chips = 先按 `pageCommandId` 回查原始指令行，再走**原有**执行路径。
 * ★ 命令总线只负责"列出 + 触发"，不认识 `/llm/tasks` 也不认识 `run_script` ——
 *   执行口径始终只有 `runCommand` 一处（脚本型那条更是带着确认与审计）。
 */
function runDef(c: CommandDef) {
  const raw = commandsStore.pageCommandById(c.pageCommandId);
  if (!raw) { ElMessage.warning('这条指令已不在指令库里，刷新后再试'); return; }
  void runCommand(raw);
}

onMounted(() => { void cmdsStore.load(); });

function scrollToBottom() {
  nextTick(() => {
    const el = listRef.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

// 新消息 / 流式增量 → **智能跟随**到底部（2026-11-15 用户咆哮「我往上滚动的时候不要一直往下跳」）：
// 只有用户本来就贴在底部（±48px）时才跟随；用户往上翻了就绝不拽人，直到他滚回底部。
// 用"下一次滚动事件是否由程序发起"防抖：程序滚到底后 anchor 恢复 true。
const followBottom = ref(true);
function onListScroll(): void {
  const el = listRef.value;
  if (!el) return;
  followBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
}
// 新消息 / 流式增量 → 跟到底部（用"总字数"当增量信号，避免 deep watch 整棵消息树）
watch(
  () => [state.value.messages.length, state.value.messages.reduce((n, m) => n + m.content.length, 0)],
  () => {
    if (!followBottom.value) return;   // 用户在看历史：不拽
    scrollToBottom();
  },
);

async function sendText(text: string): Promise<void> {
  draft.value = '';
  followBottom.value = true;   // 用户自己发言 → 重新跟随到底
  scrollToBottom();
  const r = await pageChat.send({
    tabId: props.tabId,
    tab: { url: props.url, title: props.title },
    question: text,
    convId: props.convId,
    agentId: props.agentId,
    tabCount: props.tabCount,
  });
  if (!r.ok && r.msg) ElMessage.warning(r.msg);
}

async function onSend() {
  const text = draft.value.trim();
  if (!text) return;
  if (!/^https?:\/\//i.test(props.url || '')) { ElMessage.warning('先打开一个网页，再对话'); return; }
  if (convBusy.value) { ElMessage.warning('当前会话正在执行任务，等它结束再问'); return; }
  await sendText(text);
}

/** 当前页的变量（指令模板与脚本 ctx 共用同一份取值口径） */
function varsNow(selection = ''): PageCommandVars {
  return {
    url: props.url || '',
    title: props.title || '',
    host: hostOf(props.url || ''),
    selection,
  };
}

/** `${input:提示}` 逐个弹框；返回 null = 用户取消（**整条指令不发**，避免发出没填完的指令） */
async function promptInputs(c: PageCommand): Promise<Record<string, string> | null> {
  const inputs: Record<string, string> = {};
  for (const prompt of inputPromptsOf(c.body)) {
    try {
      const r = await ElMessageBox.prompt(prompt, c.name, {
        confirmButtonText: '确定', cancelButtonText: '取消', inputPlaceholder: prompt,
      });
      inputs[prompt] = String((r as any)?.value ?? '').trim();
    } catch { return null; }
  }
  return inputs;
}

/** `${selection}` 用到时才现采一次选区（正文/脚本要进 prompt，现采比常驻采集便宜） */
async function selectionNow(c: PageCommand): Promise<string> {
  if (!usedVarsOf(c.body).includes('selection')) return '';
  try {
    return (await collectPageContext(props.tabId, { url: props.url, title: props.title })).selection;
  } catch { return ''; }   // 取不到就留空，不阻断
}

/**
 * 跑一条页面指令：
 *   · 任务型 → 模板插值后走**与手输完全相同**的发送通道（发进会话，由模型执行）；
 *   · 脚本型 → 在本页执行脚本（P2）：默认每次弹确认，结果落面板消息 + 写审计。
 */
async function runCommand(c: PageCommand) {
  if (!/^https?:\/\//i.test(props.url || '')) { ElMessage.warning('先打开一个网页，再用指令'); return; }
  if (state.value.streaming) { ElMessage.warning('这一页正在执行上一条，等它结束或点停止'); return; }
  if (convBusy.value) { ElMessage.warning('当前会话正在执行任务，等它结束再问'); return; }
  if (c.kind === 'script') { await runScriptCommand(c); return; }

  const inputs = await promptInputs(c);
  if (!inputs) return;
  const question = renderCommandBody(c.body, varsNow(await selectionNow(c)), inputs).trim();
  if (!question) { ElMessage.warning('指令内容为空，检查一下模板变量'); return; }

  cmdsStore.markUsed(c.id);
  await sendText(question);
}

/**
 * 脚本型指令（P2）：**默认每次执行都要人工确认**（用户拍板口径）。
 * 免确认只有两条线上的前提同时成立：① 全局设置「允许信任脚本指令」打开；② 这条指令被标了信任
 * （服务端只在收到 trust:true 时才把 need_confirm 置 0，且**内置/导入来源永远置 1**）。
 */
async function runScriptCommand(c: PageCommand) {
  const api = (globalThis as any)?.window?.electronAPI;
  if (!api?.browserView?.action) {
    ElMessage.warning('脚本型指令需要在桌面端使用（网页端无法在页面里执行脚本）');
    return;
  }
  const inputs = await promptInputs(c);
  if (!inputs) return;

  const vars = varsNow(await selectionNow(c));
  const script = buildScriptSource(c.body, vars, inputs);

  if (needsConfirm(c)) {
    const ok = await confirmScript(c, script, vars);
    if (!ok) { pageChat.note(props.tabId, `已取消执行「${c.name}」。`); return; }
  }

  const started = Date.now();
  pageChat.note(props.tabId, `⚙ 执行脚本指令：**${c.name}**`);
  const audit = (status: 'ok' | 'error', extra: { result_digest?: string; error?: string }) =>
    cmdsStore.reportRun(c.id, {
      status, started_at: started, ended_at: Date.now(),
      tab_id: props.tabId, url: props.url, host: vars.host, ...extra,
    });

  try {
    const r = await api.browserView.action(props.tabId, 'run_script', { script });
    const dur = Date.now() - started;
    if (r?.error) {
      pageChat.note(props.tabId, `⚠️ 「${c.name}」执行失败：${r.error}${r.hint ? '\n' + r.hint : ''}`, true);
      // P3-4 自愈入口：把"原脚本 + 真实报错"备好，面板头部出现「🛠 修复脚本」
      state.value.repairHint = buildScriptRepairPrompt(c.name, script, String(r.error));
      audit('error', { error: String(r.error).slice(0, 500) });
    } else {
      pageChat.note(props.tabId, formatScriptResult(c.name, r?.result, dur));
      audit('ok', { result_digest: digestOf(r?.result) });
    }
    cmdsStore.markUsed(c.id);
  } catch (e: any) {
    pageChat.note(props.tabId, `⚠️ 「${c.name}」执行异常：${e?.message || e}`, true);
    state.value.repairHint = buildScriptRepairPrompt(c.name, script, String(e?.message || e));
    audit('error', { error: String(e?.message || e).slice(0, 500) });
  }
}

/**
 * P3-4 自愈：把"原脚本 + 报错"交给模型出修正版（**只出文本、不执行**）。
 * 用户拿到修正脚本后，自己在指令编辑器里替换、再手动跑 —— 这一步不做自动替换：
 * 自动改用户的指令库、或自动重跑，都属于"没经过同意就动手"。
 */
async function onRepairScript() {
  const hint = state.value.repairHint;
  if (!hint) return;
  state.value.repairHint = '';                 // 先清空，避免连点重复发送
  if (convBusy.value) { ElMessage.warning('当前会话正在执行任务，等它结束再问'); return; }
  await sendText(hint);
}

/** 执行前的确认弹窗：展示**将要执行的完整脚本**（变量已渲染）+ 权限风险（方案 §5.4） */
async function confirmScript(c: PageCommand, script: string, vars: PageCommandVars): Promise<boolean> {
  const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = '<div style="font-size:12px;line-height:1.7">'
    + `<div>在 <b>${esc(vars.host || vars.url)}</b> 这一页执行脚本指令 <b>${esc(c.name)}</b>：</div>`
    + '<pre style="max-height:200px;overflow:auto;background:#f5f7fa;padding:8px;border-radius:6px;'
    + 'font-size:12px;white-space:pre-wrap;word-break:break-word">' + esc(script) + '</pre>'
    + '<div style="color:#e6a23c">⚠️ 脚本以**你自己的身份**在这一页运行：可读取本页内容与登录态、'
    + '可发起请求、可修改并提交表单。</div>'
    + '<div style="color:#909399;margin-top:6px">想以后不再确认？在「页面指令」里给这条指令打开「信任」'
    + '（需先在浏览器设置里允许信任脚本指令）。</div></div>';
  try {
    await ElMessageBox.confirm(html, '确认执行脚本', {
      dangerouslyUseHTMLString: true, confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning',
    });
    return true;
  } catch { return false; }
}

function onStop() { void pageChat.stop(props.tabId); }
function onMoreCommand(command: string): void {
  if (command === 'commands') emit('manage');
  else if (command === 'distill' && distillMessages.value.length) distillVisible.value = true;
  else if (command === 'clear') void onClear();
}
/** 新建对话：断旧开新，旧会话进历史。无需确认（不丢数据）。 */
function onNew() {
  pageChat.newConversation(props.tabId);
  followBottom.value = true;
  scrollToBottom();
  ElMessage.success('已新建对话，之前的对话仍可在「历史」里找到');
}
/** 清空：断开上下文且不可撤销 —— 与「新建」分开（chatcraft 把两者合一曾致用户丢数据投诉）。 */
async function onClear() {
  try {
    await ElMessageBox.confirm(
      '将清空当前对话并断开上下文，下一次发言会开启一个全新会话。此操作不可撤销；旧对话仍可在「历史」里找到。',
      '清空对话',
      { confirmButtonText: '清空', cancelButtonText: '取消', type: 'warning' },
    );
  } catch { return; }
  pageChat.clearTab(props.tabId, true);
  followBottom.value = true;
  scrollToBottom();
}

/**
 * 当前页地址 / 标签数变化：跟到底部 + **执行期间漂移就明说**（P0.1）。
 *
 * 漂移场景：页面内对话让 AI"在这一页点/填"，它却把页导航走了（或另开一页作答）——
 * 用户会看到一个"看起来正常、答的却是别的页"的结果（本仓最难查的一类）。
 * 这里不假装没事：直接把漂移说出来；基线随之更新，同一任务只提醒一次。
 */
watch(() => props.url, (now) => {
  const st = state.value;
  if (st.streaming && st.targetUrl && now && now !== st.targetUrl) {
    // ★ P3-6：锁定的是**标签页**不是地址 —— 页内导航（点链接→翻页→读结果）是这类任务的正常组成，
    //   所以钉住时说的是"结果来自这一页的新地址"，而不是"可能来自新页面"。
    pageChat.note(
      props.tabId,
      st.pinnedTabId
        ? `⚠️ 执行期间本页地址已变为 ${now}（原 ${st.targetUrl}）—— 结果来自这一页的新地址。`
        : `⚠️ 执行期间页面地址已变为 ${now}（原 ${st.targetUrl}），下面的结果可能来自新页面。`,
      true,
    );
    st.targetUrl = now;
  }
  scrollToBottom();
});

watch(() => props.tabCount, (now) => {
  const st = state.value;
  if (st.streaming && now && st.targetTabCount && now > st.targetTabCount) {
    const extra = now - st.targetTabCount;
    // ★ P3-6：执行面已被钉在开始那一页时，"新标签页"不可能是 AI 开的（new_tab 会被主进程拒绝），
    //   结果也仍来自锁定页 —— 措辞必须跟着走，否则就是在说一句自己也不信的话。
    pageChat.note(
      props.tabId,
      st.pinnedTabId
        ? `⚠️ 执行期间新增了 ${extra} 个标签页（本次任务已锁定在开始那一页，结果仍来自该页）。`
        : `⚠️ 执行期间新增了 ${extra} 个标签页（可能是 AI 自己开的），结果可能来自新页面。`,
      true,
    );
    st.targetTabCount = now;
  }
});
</script>

<style scoped>
.page-chat-dock {
  --pcd-surface: var(--skin-surface-raised, var(--color-surface, #fff));
  --pcd-surface-soft: color-mix(in srgb, var(--pcd-surface) 88%, var(--color-bg, #f7f8fa));
  --pcd-ink: var(--color-text, #1a1d24);
  --pcd-muted: var(--color-text-secondary, #5a6272);
  --pcd-faint: var(--color-text-tertiary, #8b93a3);
  --pcd-border: color-mix(in srgb, var(--pcd-ink) 11%, transparent);
  --pcd-border-soft: color-mix(in srgb, var(--pcd-ink) 7%, transparent);
  --pcd-hover: color-mix(in srgb, var(--pcd-ink) 6%, transparent);
  position: relative;
  flex: 0 0 auto;
  max-width: min(100%, 560px);
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--pcd-border);
  background: var(--pcd-surface);
  color: var(--pcd-ink);
}
.pcd-resizer {
  position: absolute;
  left: -4px;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
  z-index: 5;
}
.pcd-resizer::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 50%;
  width: 2px;
  height: 36px;
  border-radius: 999px;
  background: var(--pcd-border-soft);
  transform: translateY(-50%);
  transition: background var(--motion-fast, 120ms) ease, height var(--motion-fast, 120ms) ease;
}
.pcd-resizer:hover::after,
.page-chat-dock.is-resizing .pcd-resizer::after {
  height: 52px;
  background: var(--color-primary);
}
.page-chat-dock.is-resizing { user-select: none; }

.pcd-head {
  flex: none;
  min-height: 60px;
  padding: 10px 10px 10px 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--pcd-border-soft);
  background: var(--pcd-surface);
}
.pcd-head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.pcd-avatar {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 11%, var(--pcd-surface));
  color: var(--color-primary);
}
.pcd-heading {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.pcd-title {
  font-size: 13px;
  line-height: 1.35;
  font-weight: 650;
  color: var(--pcd-ink);
}
.pcd-subtitle {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--pcd-muted);
}
.pcd-subtitle-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pcd-status-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success, #2e7d5b);
}
.pcd-status-dot.busy {
  background: var(--color-primary);
  animation: pcd-pulse 1.1s ease-in-out infinite;
}
.pcd-head-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
}
.pcd-new-btn,
.pcd-icon-btn {
  height: 28px;
  border-radius: 8px;
  cursor: pointer;
  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;
}
.pcd-new-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 25%, transparent);
  background: color-mix(in srgb, var(--color-primary) 9%, var(--pcd-surface));
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.pcd-new-btn:hover {
  background: color-mix(in srgb, var(--color-primary) 15%, var(--pcd-surface));
}
.pcd-icon-btn {
  width: 28px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: var(--pcd-muted);
}
.pcd-icon-btn:hover { background: var(--pcd-hover); color: var(--pcd-ink); }

.pcd-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--pcd-border) transparent;
}

.pcd-repair {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 26%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-warning) 8%, var(--pcd-surface));
  color: var(--pcd-ink);
  font-size: 12px;
  line-height: 1.5;
}
.pcd-repair > span { flex: 1; min-width: 0; }
.pcd-repair button,
.pcd-no-command button {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 8%, var(--pcd-surface));
  color: var(--color-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.pcd-repair button:disabled { opacity: 0.5; cursor: not-allowed; }

.pcd-empty {
  margin: auto 0;
  padding: 8px 4px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.pcd-empty-icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 10%, var(--pcd-surface));
  color: var(--color-primary);
}
.pcd-empty-title {
  margin: 12px 0 4px;
  color: var(--pcd-ink);
  font-size: 15px;
  font-weight: 650;
}
.pcd-empty-sub {
  max-width: 260px;
  margin: 0 0 16px;
  color: var(--pcd-muted);
  font-size: 12px;
  line-height: 1.6;
}
.pcd-command-block {
  width: 100%;
  text-align: left;
}
.pcd-command-label {
  margin-bottom: 7px;
  color: var(--pcd-faint);
  font-size: 11px;
  font-weight: 600;
}
.pcd-chips {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.pcd-chip {
  min-width: 0;
  height: 34px;
  padding: 0 9px;
  display: flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--pcd-border-soft);
  border-radius: 8px;
  background: var(--pcd-surface-soft);
  color: var(--pcd-ink);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--motion-fast, 120ms) ease, background var(--motion-fast, 120ms) ease;
}
.pcd-chip:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--color-primary) 34%, transparent);
  background: color-mix(in srgb, var(--color-primary) 7%, var(--pcd-surface));
  color: var(--color-primary);
}
.pcd-chip:disabled { opacity: 0.5; cursor: not-allowed; }
.pcd-chip.is-script { border-style: dashed; }
.pcd-chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pcd-chip-kind {
  margin-left: auto;
  flex: none;
  padding: 1px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
  color: var(--color-warning);
  font-size: 10px;
  line-height: 1.4;
}
.pcd-no-command {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid var(--pcd-border-soft);
  border-radius: 8px;
  background: var(--pcd-surface-soft);
  color: var(--pcd-muted);
  font-size: 12px;
  text-align: left;
}
.pcd-warn {
  margin: 10px 0 0;
  color: var(--color-warning);
  font-size: 11px;
  line-height: 1.5;
}

.pcd-msg {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.pcd-msg.is-user { align-items: flex-end; }
.pcd-bubble {
  max-width: 100%;
  padding: 8px 11px;
  border: 1px solid var(--pcd-border-soft);
  border-radius: 2px 8px 8px 8px;
  background: var(--pcd-surface-soft);
  color: var(--pcd-ink);
  font-size: 13px;
  line-height: 1.64;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.pcd-msg.is-user .pcd-bubble {
  max-width: 88%;
  border-color: transparent;
  border-radius: 8px 8px 2px 8px;
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
}
.pcd-msg.is-assistant .pcd-bubble :deep(p) { margin: 0 0 8px; }
.pcd-msg.is-assistant .pcd-bubble :deep(p:last-child) { margin-bottom: 0; }
.pcd-msg.is-assistant .pcd-bubble :deep(ul),
.pcd-msg.is-assistant .pcd-bubble :deep(ol) { margin: 4px 0 8px; padding-left: 18px; }
.pcd-msg.is-assistant .pcd-bubble :deep(li) { margin: 2px 0; }
.pcd-msg.is-assistant .pcd-bubble :deep(pre) {
  margin: 8px 0;
  padding: 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--pcd-ink) 6%, var(--pcd-surface));
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.55;
}
.pcd-msg.is-assistant .pcd-bubble :deep(code) {
  font-family: var(--font-mono, Consolas, monospace);
  font-size: 12px;
}
.pcd-msg.is-assistant .pcd-bubble :deep(table) {
  width: 100%;
  margin: 8px 0;
  border-collapse: collapse;
  font-size: 12px;
}
.pcd-msg.is-assistant .pcd-bubble :deep(th),
.pcd-msg.is-assistant .pcd-bubble :deep(td) {
  padding: 4px 6px;
  border: 1px solid var(--pcd-border);
}
.pcd-msg.is-assistant .pcd-bubble :deep(a) {
  color: var(--color-primary);
  text-decoration: none;
}
.pcd-msg.is-assistant .pcd-bubble :deep(a:hover) { text-decoration: underline; }

.pcd-note {
  max-width: 100%;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 25%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-danger) 7%, var(--pcd-surface));
  color: var(--pcd-ink);
  font-size: 12px;
  line-height: 1.6;
}
.pcd-note.is-stopped {
  border-color: var(--pcd-border-soft);
  background: var(--pcd-surface-soft);
  color: var(--pcd-muted);
}
.pcd-note.is-interrupted {
  border-color: color-mix(in srgb, var(--color-primary) 22%, transparent);
  background: color-mix(in srgb, var(--color-primary) 6%, var(--pcd-surface));
}
.pcd-note-line { overflow: hidden; text-overflow: ellipsis; }
.pcd-note-more {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--pcd-border);
  max-height: 160px;
  overflow-y: auto;
}
.pcd-note-more summary {
  margin-bottom: 4px;
  color: var(--pcd-muted);
  font-size: 11px;
  cursor: pointer;
}
.pcd-note-actions {
  margin-top: 7px;
  display: flex;
  gap: 10px;
}
.pcd-note-act {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.pcd-note-act:hover { text-decoration: underline; }
.pcd-bubble.is-clamped {
  max-height: 280px;
  overflow: hidden;
  position: relative;
}
.pcd-bubble.is-clamped::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 36px;
  background: linear-gradient(transparent, var(--pcd-surface-soft));
  pointer-events: none;
}
.pcd-expand {
  align-self: flex-start;
  padding: 4px 0 0;
  border: none;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.pcd-cursor {
  color: var(--color-primary);
  animation: pcd-blink 1s steps(2, start) infinite;
}
@keyframes pcd-blink { to { visibility: hidden; } }
@keyframes pcd-pulse { 50% { opacity: 0.4; } }

.pcd-tools {
  flex: none;
  max-height: 112px;
  margin: 0 10px 8px;
  padding: 8px 10px;
  overflow-y: auto;
  border: 1px solid var(--pcd-border-soft);
  border-radius: 8px;
  background: var(--pcd-surface-soft);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.pcd-tools-head {
  color: var(--pcd-muted);
  font-size: 11px;
  font-weight: 600;
}
.pcd-tool {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--pcd-muted);
  font-size: 11px;
  line-height: 1.45;
}
.pcd-tool-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pcd-faint);
}
.pcd-tool-dot.running { background: var(--color-primary); animation: pcd-pulse 1.1s ease-in-out infinite; }
.pcd-tool-dot.done { background: var(--color-success); }
.pcd-tool-dot.timeout { background: var(--color-warning); }
.pcd-tool-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pcd-tool-warn { flex: none; color: var(--color-warning); }

.pcd-composer {
  flex: none;
  margin: 0 10px 10px;
  overflow: hidden;
  border: 1px solid var(--pcd-border);
  border-radius: 8px;
  background: var(--pcd-surface);
  box-shadow: var(--shadow-sm);
  transition: border-color var(--motion-fast, 120ms) ease, box-shadow var(--motion-fast, 120ms) ease;
}
.pcd-composer:focus-within {
  border-color: color-mix(in srgb, var(--color-primary) 58%, var(--pcd-border));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 10%, transparent), var(--shadow-sm);
}
.pcd-input {
  display: block;
  width: 100%;
  min-height: 58px;
  max-height: 140px;
  padding: 10px 11px 4px;
  border: 0;
  outline: none;
  resize: none;
  box-sizing: border-box;
  background: transparent;
  color: var(--pcd-ink);
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
}
.pcd-input::placeholder { color: var(--pcd-faint); }
.pcd-input:disabled { opacity: 0.7; cursor: not-allowed; }
.pcd-composer-foot {
  min-width: 0;
  padding: 4px 8px 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.pcd-model-btn {
  min-width: 0;
  max-width: 210px;
  height: 28px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--pcd-border-soft);
  border-radius: 8px;
  background: var(--pcd-surface-soft);
  color: var(--pcd-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.pcd-model-btn:hover {
  border-color: var(--pcd-border);
  color: var(--pcd-ink);
}
.pcd-model-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pcd-model-caret { flex: none; }
.pcd-send {
  flex: none;
  height: 28px;
  margin-left: auto;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  border-radius: 8px;
  background: var(--color-primary);
  color: var(--skin-on-primary, #fff);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity var(--motion-fast, 120ms) ease;
}
.pcd-send:hover:not(:disabled) { opacity: 0.9; }
.pcd-send:disabled {
  background: color-mix(in srgb, var(--pcd-muted) 20%, var(--pcd-surface));
  color: var(--pcd-faint);
  cursor: not-allowed;
}
.pcd-send.stop { background: var(--color-danger); }
</style>

<!-- 模型弹层样式：与 views/chat.css 同名同款（popper 挂 body，必须非 scoped；
     抽共享组件前先保持双份一致，改这边要同步 chat.css） -->
<style>
.pcd-more-popper .el-dropdown-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 132px;
  font-size: 13px;
}
.pcd-more-popper .el-dropdown-menu__item .el-icon {
  color: var(--color-text-secondary);
}
.pcd-more-popper .el-dropdown-menu__item:not(.is-disabled):focus {
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 9%, transparent);
}
.model-select-popper .pop-select-list { max-height: 260px; overflow-y: auto; }
.model-select-popper .pop-select-label { font-size: 11px; font-weight: 600; color: var(--color-text-secondary); text-transform: uppercase; padding: 4px 12px 2px; }
.model-select-popper .pop-select-item {
  display: flex; align-items: center; gap: 6px; padding: 8px 12px;
  border-radius: 8px; cursor: pointer; font-size: 13px; color: var(--color-text);
  transition: background 0.15s;
}
.model-select-popper .pop-select-item:hover { background: color-mix(in srgb, var(--color-primary) 10%, transparent); }
.model-select-popper .pop-select-item.active { color: var(--color-primary); font-weight: 600; background: color-mix(in srgb, var(--color-primary) 14%, transparent); }
.model-select-popper .pop-select-model { gap: 8px; }
.model-select-popper .pop-select-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.model-select-popper .pop-select-ctx { flex-shrink: 0; font-size: 11.5px; font-weight: 400; color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
.model-select-popper .pop-select-item.active .pop-select-ctx { color: var(--color-primary); }
.model-select-popper .pop-select-models { display: flex; flex-direction: column; max-height: 340px; overflow: hidden; }
.model-select-popper .pop-model-search { flex-shrink: 0; margin-bottom: 6px; }
.model-select-popper .pop-model-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.model-select-popper .pop-model-group { display: flex; align-items: center; gap: 5px; }
.model-select-popper .pop-model-platform { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.model-select-popper .pop-model-count { flex-shrink: 0; font-size: 10.5px; font-weight: 500; opacity: 0.75; }
.model-select-popper .pop-model-empty { padding: 14px 12px; text-align: center; font-size: 12px; color: var(--color-text-secondary); }
</style>
