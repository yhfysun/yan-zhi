<template>
  <div class="code-page" data-yz-id="code-workbench" :class="`is-lead-${lead}`" :style="{ '--code-side-w': sideW + 'px', '--code-chat-w': chatW + 'px', '--code-ai-editor-w': aiEditorR.width.value + 'px' }">
    <!-- 顶栏（开发模式徽标 / 项目切换 / Git 快捷 / 编辑·任务切换）已整行移除（2026-12-16）：
         与全局顶栏、侧栏资源管理器（项目切换）、源代码管理面板（Git）、各面板头部收起按钮全部重复，
         且白占 42px 垂直空间。相关脚本状态/函数保留，继续驱动侧栏 Git 与项目绑定。 -->

    <!-- ===== 主体：双形态
         AI 模式  ：左项目/文件/会话 │ 中智能体会话 │ 右代码编辑器（2026-12-12 修正顺序）
         编辑模式：左活动条+任务+树 │ 中编辑器        │ 右任务
         一切用 v-show 保活：切形态不重开文件、不换会话、不重连终端 ===== -->
    <div class="cp-body">
      <!-- 左栏：两种形态都保留；活动条仅编辑模式（AI 模式左栏是「任务/文件」双 tab） -->
      <CodeSidebar v-show="!sideCollapsed" class="cp-side" :activity-bar="lead === 'human'" @pick-dir="showDir = true" />
      <div v-show="!sideCollapsed" class="rs-handle" :class="{ dragging: sideR.dragging.value }" @mousedown="sideR.startDrag($event, 'left')"></div>

      <!-- ===== AI 模式：中栏智能体会话 │ 右栏代码编辑器 ===== -->
      <template v-if="lead === 'ai'">
        <section class="cp-ai-main">
          <div class="cp-ai-chat">
            <div class="cp-chat-head">
              <el-icon :size="13" class="cp-chat-icon"><ChatDotRound /></el-icon>
              <span class="cp-chat-title">{{ currentConvTitle }}</span>
              <span class="cp-chat-spacer"></span>
              <button class="cp-chat-btn" title="打开右侧栏（浏览器预览）" @click="openRightPane">
                <el-icon :size="12"><Expand /></el-icon>
              </button>
            </div>
            <div class="cp-chat-msgs">
              <ChatMessageList />
            </div>
            <ChatInputArea />
          </div>
        </section>

        <!-- 2026-12-12：分隔条单击也收起编辑器（用户实报「点这个按钮没反应」——
             他点的是分隔条而非 22px 的收起图标；分隔条原本只响应拖拽，单击无反馈）。
             拖拽仍走 useResizable 调宽；click 时按 mousedown→click 位移判断是否单击。 -->
        <div
          class="rs-handle ai-editor-handle"
          :class="{ dragging: aiEditorR.dragging.value }"
          :title="editorOpen ? '点击收起编辑器，拖动调整宽度' : '展开编辑器'"
          @mousedown="onEditorHandleDown"
          @click="onEditorHandleClick"
        ></div>

        <section class="cp-ai-editor-pane" :class="{ open: editorOpen }">
          <div class="cp-ai-editor-head">
            <button class="cp-chat-btn" title="收起编辑器" @click="editorOpen = false">
              <el-icon :size="12"><ArrowRight /></el-icon>
            </button>
            <!-- 右栏二选一（2026-12-15）：编辑器 ↔ 浏览器预览互斥，一个面板两用 ——
                 样式微调/网页预览不再没有容身之处，点文件自动切回编辑器，任务开预览自动切到浏览器 -->
            <button
              v-if="supportsBrowser"
              class="cp-pane-tab"
              :class="{ active: rightPane === 'browser' }"
              title="浏览器预览（常驻工位，可在此输地址访问 / 开批注 / 样式微调）"
              @click="rightPane = 'browser'"
            ><el-icon :size="12"><View /></el-icon>预览</button>
            <button
              v-if="supportsBrowser"
              class="cp-pane-tab"
              :class="{ active: rightPane === 'editor' }"
              title="代码编辑器"
              @click="rightPane = 'editor'"
            ><el-icon :size="12"><Monitor /></el-icon>编辑器</button>
            <!-- 只留「编辑器|预览」两个 tab（2026-12-16 收拢，对齐办公模式右栏 tab 条）：
                 删掉回退标题 span——无打开文件时它也写「编辑器」，和左边 tab 撞成三个词（用户实报「怪异」）；
                 当前文件名由编辑器自身内部的 tab 栏显示，头部不再重复 -->
            <span class="cp-chat-spacer"></span>
          </div>
          <!-- 编辑器面板（v-show 保活：切预览不丢文件/光标） -->
          <div v-show="rightPane === 'editor'" class="cp-ai-editor-body">
            <CodeEditorArea @pick-dir="showDir = true" />
          </div>
          <!-- 浏览器预览：占位矩形同步给 App 根层常驻 BrowserPanel（与办公右栏同一机制，不挂第二份 webview） -->
          <div v-show="rightPane === 'browser'" class="cp-ai-editor-body cp-browser-slot-wrap">
            <div
              v-if="browserSlotVisible"
              ref="browserSlotEl"
              class="cp-browser-slot"
            ></div>
            <div v-else class="cp-browser-empty">
              <el-icon :size="34" class="cp-browser-empty-icon"><View /></el-icon>
              <p class="cp-browser-empty-title">浏览器预览</p>
              <p class="cp-browser-empty-sub">输入网址直接访问，或等任务产出网页后自动出现；预览里可批注 / 样式微调</p>
              <div class="cp-browser-empty-actions">
                <input
                  v-model="browserUrlInput"
                  class="cp-browser-url"
                  placeholder="输入网址，回车访问…"
                  @keyup.enter="openBrowserHere(browserUrlInput.trim() || undefined)"
                />
                <button class="cp-browser-open" @click="openBrowserHere(browserUrlInput.trim() || undefined)">访问</button>
                <button v-if="lastPreviewUrl" class="cp-browser-open ghost" @click="openBrowserHere(lastPreviewUrl)">上次预览</button>
              </div>
            </div>
          </div>
        </section>
      </template>

      <!-- ===== 编辑模式：中栏编辑器 │ 右栏任务对话（现状零结构改动） ===== -->
      <template v-else>
        <DevReviewWorkbench
          v-if="!reviewEditorOpen"
          :repo-dir="code.projectDir"
          :active="lead === 'human'"
          @open-editor="reviewEditorOpen = true"
        />
        <template v-else>
        <CodeEditorArea @pick-dir="showDir = true" />

        <div class="rs-handle" :class="{ dragging: chatR.dragging.value }" @mousedown="chatR.startDrag($event, 'right')"></div>

        <section class="cp-chat">
          <div class="cp-chat-head">
            <button class="cp-pane-tab cp-return-review" type="button" title="返回变更审查台" @click="reviewEditorOpen = false">
              <el-icon :size="12"><View /></el-icon><span>审查台</span>
            </button>
            <button class="cp-task-trigger" :class="{ active: taskDropdownOpen }" @click.stop="toggleTaskDropdown">
              <el-icon :size="13" class="cp-chat-icon"><ChatDotRound /></el-icon>
              <span class="cp-chat-title">{{ currentConvTitle }}</span>
              <el-icon :size="10" class="cp-task-caret"><ArrowDown /></el-icon>
            </button>
            <span class="cp-chat-spacer"></span>
            <button class="cp-chat-btn" title="新建任务" @click="newTask">
              <el-icon :size="12"><EditPen /></el-icon>
            </button>
            <button class="cp-chat-btn" title="收起任务栏" @click="toggleChat">
              <el-icon :size="12"><ArrowRight /></el-icon>
            </button>
            <div v-if="taskDropdownOpen" class="cp-task-dropdown" :style="taskDropdownStyle" @click.stop>
              <div class="cp-task-section">任务列表</div>
              <div v-for="conv in currentSpaceConvs" :key="conv.id" class="cp-task-item" :class="{ active: conv.id === chatStore.currentConvId }" @click="selectTask(conv.id)">
                <span class="cp-task-dot"></span>
                <span class="cp-task-item-label">{{ conv.title }}</span>
              </div>
              <div v-if="!currentSpaceConvs.length" class="cp-task-empty">暂无任务，发送消息自动创建</div>
            </div>
          </div>
          <div class="cp-chat-msgs">
            <ChatMessageList />
          </div>
          <ChatInputArea />
        </section>
        </template>
      </template>
    </div>

    <!-- 主导方悬浮胶囊（右下角，不占布局行；办公模式不渲染） -->
    <LeadToggle :model-value="lead" mode="dev" @update:model-value="onLeadChange" />

    <!-- ===== 底部状态栏（贯通整窗）===== -->
    <!-- 底部状态栏统一为全局 AppStatusBar（2026-12-16）：dev 不再挂 CodeStatusBar，
         项目切换 / git 分支已并入 AppStatusBar 的 dev 追加段，时间/token/轮步与办公一致。 -->

    <!-- ===== 命令面板（Ctrl+Shift+P / Ctrl+P）===== -->
    <CodeCommandPalette v-model="paletteOpen" @open-new="onOpenNewProject" />

    <WorkspaceDirDialog v-model="showDir" :current-path="code.projectDir" @selected="onDirSelected" />
    <ChatDialogs />

    <!-- Git 弹窗：提交 / 切换分支冲突 / 冲突解决 -->
    <GitCommitDialog v-model="commitOpen" :repo="code.projectDir" @committed="onCommitted" />
    <GitCheckoutConflictDialog
      v-model="checkoutConflict.visible"
      :repo="code.projectDir"
      :branch="checkoutConflict.branch"
      :files="checkoutConflict.files"
      @resolved="onCheckoutResolved"
    />
    <GitConflictResolver
      v-model="conflictResolver.visible"
      :repo="code.projectDir"
      :files="conflictResolver.files"
      @aborted="refreshGitStatus"
    />
    <!-- 远程仓库地址：顶栏同步下拉 →「远程仓库地址…」打开 -->
    <GitRemoteDialog v-model="remoteDialogOpen" :repo="code.projectDir" @changed="onGitRemotesChanged" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { FolderOpened, ArrowDown, ArrowRight, ChatDotRound, EditPen, FolderAdd, Check, Share, Download, Upload, Refresh, WarningFilled, Plus, Monitor, Close, Link, View, MagicStick, Expand } from '@element-plus/icons-vue';
import { PanelRight } from 'lucide-vue-next';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useCodeStore, setCodeModeActive } from '../stores/code';
import { activeMode, leadOf, setLead, type LeadMode } from '../stores/mode';
import { conversationVisibleInMode, visibleTaskSpaceIds, visibleTaskSpaceSubtreeIds } from '../utils/task-mode-visibility';
import { useChatStore } from '../stores/chat';
import { useSpaceStore } from '../stores/space';
import { useGitStore, probeGitRepo, shouldSkipGitRead } from '../stores/git';
// 刷新合并闸门：本组件的写操作收尾刷新与 statusVersion 跨区 watch 会同时触发（见 refreshGitStatus 注释）
import { createRefreshGate } from '../utils/refreshGate';
import { useChat } from '../composables/chat/useChat';
import { clampMenuPos } from '../utils/menuPosition';
import { useResizable } from '../composables/useResizable';
import { useBrowserRuntimeStore } from '../stores/browser-runtime';
import { useBrowserStore } from '../stores/browser';
import { usePlatform } from '../composables/usePlatform';
import { api } from '../api/client';
import { useSettingsStore } from '../stores/settings';
import CodeSidebar from '../components/code/CodeSidebar.vue';
import CodeEditorArea from '../components/code/CodeEditorArea.vue';
import DevReviewWorkbench from '../components/code/DevReviewWorkbench.vue';
import { projectSwitcherOpen, closeProjectSwitcher } from '../composables/useProjectSwitcher';
import CodeCommandPalette from '../components/code/CodeCommandPalette.vue';
import LeadToggle from '../components/workbench/LeadToggle.vue';
import WorkspaceDirDialog from '../components/WorkspaceDirDialog.vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import ChatDialogs from '../components/chat/ChatDialogs.vue';
import GitCommitDialog from '../components/git/GitCommitDialog.vue';
import GitCheckoutConflictDialog from '../components/git/GitCheckoutConflictDialog.vue';
import GitConflictResolver from '../components/git/GitConflictResolver.vue';
import GitRemoteDialog from '../components/git/GitRemoteDialog.vue';
import {
  registerWorkspaceSidebar,
  unregisterWorkspaceSidebar,
  updateWorkspaceSidebar,
} from '../stores/workspaceSidebar';

const code = useCodeStore();
const chatStore = useChatStore();
const spaceStore = useSpaceStore();
const settingsStore = useSettingsStore();
const gitStore = useGitStore();
const chat = useChat();

const sideR = useResizable('code_sidebar', 260, 180, 560);
const chatR = useResizable('code_chat', 420, 300, 900);
/** AI 模式右栏编辑器宽度（三屏结构，与编辑模式的分栏各自记忆宽度） */
const aiEditorR = useResizable('code_ai_editor', 520, 300, 1100);
const sideW = sideR.width;
const chatW = chatR.width;

// ===== 右栏「编辑器 ↔ 浏览器预览」互斥切换（2026-12-15）=====
// 与办公右栏同一机制：占位矩形同步给 App 根层常驻 BrowserPanel，不挂第二份 webview。
const browserRuntime = useBrowserRuntimeStore();
const { supportsBrowser } = usePlatform();
// 参考 Codex 布局（2026-12-16）：AI 模式右栏默认工位 = 浏览器预览（常驻，随时在它的 omnibox 输地址访问），
// 编辑器退为同级可切 tab。点文件/任务改码会自动切回编辑器（见下方 watch），不丢 IDE 能力。
const rightPane = ref<'editor' | 'browser'>('browser');
const browserUrlInput = ref('');
const browserSlotEl = ref<HTMLElement | null>(null);
const activeBrowserTab = computed(
  () => chatStore.previewTabs.find((t) => t.kind === 'browser' && t.id === chatStore.activeTabId) || null,
);
const browserSlotVisible = computed(
  () => rightPane.value === 'browser' && supportsBrowser && !!activeBrowserTab.value,
);
let browserSlotRO: ResizeObserver | null = null;
async function syncBrowserSlot() {
  if (!browserSlotVisible.value) {
    browserRuntime.hide();
    return;
  }
  await nextTick();
  if (!browserRuntime.showFor(browserSlotEl.value)) browserRuntime.hide();
}
watch([browserSlotVisible, browserSlotEl], async ([vis]) => {
  await syncBrowserSlot();
  browserSlotRO?.disconnect();
  browserSlotRO = null;
  if (vis && browserSlotEl.value && typeof ResizeObserver !== 'undefined') {
    browserSlotRO = new ResizeObserver(() => { void syncBrowserSlot(); });
    browserSlotRO.observe(browserSlotEl.value);
  }
});
watch(rightPane, (v) => {
  if (v !== 'browser') browserRuntime.hide();
});
onBeforeUnmount(() => {
  browserSlotRO?.disconnect();
  browserSlotRO = null;
  browserRuntime.hide();
});
function openBrowserHere(url?: string) {
  const u = url || 'about:blank';
  chatStore.openTab({ kind: 'browser', name: '浏览器', url: u });
  chatStore.activeTabId = chatStore.previewTabs[chatStore.previewTabs.length - 1]?.id || chatStore.activeTabId;
  rightPane.value = 'browser';
}

/** 一键样式微调（Codex 同款路径）：切到预览 + 确保有页面 + 直开样式批注。
 *  面板在 App 根层，函数够不到 → 走 browser store 的递增信号让 BrowserPanel 自己开。 */
const previewBrowserStore = useBrowserStore('preview');
async function openStyleTweak() {
  editorOpen.value = true;
  if (!chatStore.previewTabs.some((t) => t.kind === 'browser')) {
    chatStore.openTab({ kind: 'browser', name: '浏览器', url: 'about:blank' });
    chatStore.activeTabId = chatStore.previewTabs[chatStore.previewTabs.length - 1]?.id || chatStore.activeTabId;
  }
  rightPane.value = 'browser';
  await nextTick();
  (previewBrowserStore as any).styleTweakRequest = ((previewBrowserStore as any).styleTweakRequest || 0) + 1;
}
/** 最近一次有地址的预览 tab（「打开上次预览」入口） */
const lastPreviewUrl = computed(() => {
  for (let i = chatStore.previewTabs.length - 1; i >= 0; i--) {
    const t = chatStore.previewTabs[i];
    if (t.kind === 'browser' && t.url) return t.url;
  }
  return '';
});
// 任务/对话新开网页预览 → 自动切到浏览器面板（用户不用自己找）
watch(
  () => chatStore.previewTabs.filter((t) => t.kind === 'browser').map((t) => t.id).join('\u0000'),
  (nv, ov) => {
    if (nv && nv !== ov) rightPane.value = 'browser';
  },
);
// 点文件/任务修改卡定位源码 → 自动切回编辑器
watch(
  () => code.activeFile?.path || '',
  (p) => {
    if (p) rightPane.value = 'editor';
  },
);

/** AI 编辑器分隔条：拖拽=调宽，单击=收起/展开（位移 <4px 视为单击） */
let editorHandleDownX = 0;
function onEditorHandleDown(event: MouseEvent): void {
  editorHandleDownX = event.clientX;
  aiEditorR.startDrag(event, 'right');
}
function onEditorHandleClick(event: MouseEvent): void {
  if (Math.abs(event.clientX - editorHandleDownX) >= 4) return; // 拖过就不当单击
  editorOpen.value = !editorOpen.value;
}

const showDir = ref(false);
// openProjectSwitcher 死开关修复（2026-12-16）：顶栏删除后它的下拉宿主没了，命令面板/外部调用
// 设 projectSwitcherOpen=true 却无人渲染。这里把它接到现成的 WorkspaceDirDialog，一处恢复所有调用方。
watch(projectSwitcherOpen, (v) => { if (v) { showDir.value = true; closeProjectSwitcher(); } });
const chatCollapsed = ref(false);
const sideCollapsed = ref(false);
const paletteOpen = ref(false);

// ===== 主导方双形态（tasks 5a / 5e / 6b）=====
// ai  → 对话居中占主视觉，编辑器降为可开合的右/下区（AI 模式）
// human → 编辑器居中、任务在右栏（编辑模式，= 改造前现状，零结构改动）
const lead = computed<LeadMode>(() => leadOf(activeMode.value));
const reviewEditorOpen = ref(false);
watch(lead, (value) => { if (value === 'ai') reviewEditorOpen.value = false; });
/** AI 模式右栏编辑器展开态（三屏结构；默认展开，可收起为纯对话两屏） */
const editorOpen = ref(localStorage.getItem('yz:code:editorOpen') !== '0');
// 用户收起/展开编辑器是**持久意图**，重挂载（模式重定向弹回、切 lead、HMR）不应复位（与 consoleOpen 同口径）
watch(editorOpen, (v) => localStorage.setItem('yz:code:editorOpen', v ? '1' : '0'));

/** 切形态：只改 lead（重排 chatPlacement）——不换会话、不重开文件、不重连终端 */
function onLeadChange(v: LeadMode) {
  setLead(activeMode.value, v);
}

/** 右上角「打开右侧栏」：展开右栏并切到浏览器预览（新建任务已收敛到输入框直接输入） */
function openRightPane() { editorOpen.value = true; rightPane.value = 'browser'; }

/**
 * 点文件 → 自动展开 AI 模式右栏编辑器（决策 5a.1「点文件时自动展开」）。
 * 订阅 code.activePath：资源管理器双击 / Git 面板 / 面包屑等所有开文件路径都会经过它。
 */
watch(
  () => code.activePath,
  (p) => {
    // 跳过 rememberTabs 恢复阶段：重挂载不该把用户已收起的编辑器重新顶开
    if (p && lead.value === 'ai' && !code.restoringTabs) editorOpen.value = true;
  },
);

/**
 * 聊天「本次修改」卡点文件 → 顶开右栏编辑器。
 *
 * ★ 为什么不能只靠上面的 activePath watch：那个只在路径**变化**时触发；
 *   若该文件已经在标签里打开（很常见：刚被模型改过的文件用户先前看过），
 *   activePath 不变 ⇒ 编辑器保持收起 ⇒ 用户点了没有任何反应。
 */
watch(
  () => code.pendingDiff,
  (p) => {
    if (p && lead.value === 'ai') editorOpen.value = true;
  },
);

// 在子组件创建前就标记代码模式，确保 ChatMessageList 首次渲染时 isCodeMode 已为 true
setCodeModeActive(true);

const currentConvTitle = computed(
  () => chatStore.conversations.find((c) => c.id === chatStore.currentConvId)?.title || '任务',
);

function onDirSelected(dir: string) {
  code.setProjectDir(dir);
  showDir.value = false;
}

// ===== 项目目录下拉 =====
const projDropdownOpen = ref(false);
const projDropdownStyle = ref<Record<string, string>>({});
const recentDirs = computed(() => {
  const list = (settingsStore.settings.recentWorkspaceDirs || []).filter(Boolean);
  const set = new Set(list);
  if (code.projectDir && !set.has(code.projectDir)) set.add(code.projectDir);
  return Array.from(set);
});
function basename(p: string): string {
  const clean = p.replace(/[\\/]+$/, '');
  return clean.split(/[\\/]/).filter(Boolean).pop() || clean;
}
function toggleProjDropdown(e: MouseEvent) {
  if (!projDropdownOpen.value) {
    const pos = clampMenuPos(e, 280, 400);
    projDropdownStyle.value = { left: pos.x + 'px', top: pos.y + 'px' };
  }
  projDropdownOpen.value = !projDropdownOpen.value;
}
function selectProject(dir: string) {
  code.setProjectDir(dir);
  const list = (settingsStore.settings.recentWorkspaceDirs || []).filter((d) => d && d !== dir);
  list.unshift(dir);
  void settingsStore.update({ recentWorkspaceDirs: list.slice(0, 8) });
  projDropdownOpen.value = false;
}

/** 顶栏「打开新项目…」：关闭下拉，打开原生目录选择对话框 */
function onOpenNewProject() {
  projDropdownOpen.value = false;
  showDir.value = true;
}

// 下拉打开时，点击外部任意处关闭
function onDocClickClose() {
  if (projDropdownOpen.value) projDropdownOpen.value = false;
}
watch(projDropdownOpen, (open) => {
  if (open) document.addEventListener('click', onDocClickClose);
  else document.removeEventListener('click', onDocClickClose);
});
onBeforeUnmount(() => document.removeEventListener('click', onDocClickClose));

// 命令面板快捷键：Ctrl/Cmd+P（快速打开）与 Ctrl/Cmd+Shift+P（命令）
// Ctrl/Cmd+Shift+B：右栏切到浏览器预览（对齐 Codex 内置浏览器快捷键）
function onGlobalKeydown(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  if (e.shiftKey && e.altKey === false && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    editorOpen.value = true;
    rightPane.value = 'browser';
    return;
  }
  if (e.altKey) return;
  if (e.key.toLowerCase() !== 'p') return;
  e.preventDefault();
  paletteOpen.value = !paletteOpen.value;
}
onMounted(() => document.addEventListener('keydown', onGlobalKeydown));
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobalKeydown);
  document.removeEventListener('keydown', onGitKeydown);
});

// ===== 任务下拉面板 =====
const taskDropdownOpen = ref(false);
const taskDropdownStyle = ref<Record<string, string>>({});
function toggleTaskDropdown(e: MouseEvent) {
  if (!taskDropdownOpen.value) {
    const pos = clampMenuPos(e, 260, 400);
    taskDropdownStyle.value = { left: pos.x + 'px', top: pos.y + 'px' };
  }
  taskDropdownOpen.value = !taskDropdownOpen.value;
}
const codeVisibleSpaceIds = computed(() =>
  visibleTaskSpaceIds(spaceStore.spaces, chatStore.conversations, activeMode.value),
);
const currentSpaceConvs = computed(() => {
  const scopedIds = visibleTaskSpaceSubtreeIds(
    spaceStore.spaces,
    code.projectSpaceId,
    codeVisibleSpaceIds.value,
  );
  return chatStore.conversations.filter((c) =>
    !!c.spaceId
    && scopedIds.has(c.spaceId)
    && !c.archivedAt
    && !c.deletedAt
    && conversationVisibleInMode(c, activeMode.value),
  );
});
function selectTask(id: string) {
  void chat.selectConv(id);
  taskDropdownOpen.value = false;
}
function newTask() {
  void chat.startNewChat(code.projectSpaceId);
  taskDropdownOpen.value = false;
}
function onDocClickCloseTask() {
  if (taskDropdownOpen.value) taskDropdownOpen.value = false;
}
watch(taskDropdownOpen, (open) => {
  if (open) document.addEventListener('click', onDocClickCloseTask);
  else document.removeEventListener('click', onDocClickCloseTask);
});

// ===== 项目目录 → space 同步 =====
async function syncProjectSpace() {
  if (!code.projectDir) { code.setProjectSpaceId(null); return; }
  try {
    const sid = await spaceStore.findOrCreateByDirPath(code.projectDir, activeMode.value);
    code.setProjectSpaceId(sid);
  } catch { /* ignore */ }
}

let suppressProjectAutoOpen = false;

function latestTaskForCodeProject(spaceId: string | null): any | undefined {
  if (!spaceId) return undefined;
  const scopedIds = visibleTaskSpaceSubtreeIds(spaceStore.spaces, spaceId, codeVisibleSpaceIds.value);
  return chatStore.conversations
    .filter((conv) =>
      !!conv.spaceId
      && scopedIds.has(conv.spaceId)
      && !conv.archivedAt
      && !conv.deletedAt
      && conversationVisibleInMode(conv, activeMode.value),
    )
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
}

async function syncProjectDirFromConversation(): Promise<void> {
  const conv = chatStore.conversations.find((item) => item.id === chatStore.currentConvId);
  const sp = conv?.spaceId ? spaceStore.spaces.find((item) => item.id === conv.spaceId) : undefined;
  if (!sp?.dirPath || sp.dirPath === code.projectDir) return;
  // 当前任务来自另一个开发项目：目录跟随任务，但不要再自动打开一条任务覆盖它。
  suppressProjectAutoOpen = true;
  code.setProjectDir(sp.dirPath);
}

// 切换项目目录：同步 space → 恢复该项目最近任务；没有任务才进入新任务草稿。
watch(() => code.projectDir, async () => {
  const requestedDir = code.projectDir;
  await syncProjectSpace();
  if (code.projectDir !== requestedDir) return;
  await chatStore.loadConversations();
  if (code.projectDir !== requestedDir) return;
  if (suppressProjectAutoOpen) {
    suppressProjectAutoOpen = false;
    return;
  }
  const latest = latestTaskForCodeProject(code.projectSpaceId);
  if (latest) {
    if (latest.id !== chatStore.currentConvId) await chat.selectConv(latest.id);
  } else {
    await chat.startNewChat(code.projectSpaceId);
  }
});

// 外部打开开发任务、任务下拉切换时，编辑器/文件树跟随任务所属项目目录。
watch(() => chatStore.currentConvId, () => { void syncProjectDirFromConversation(); });

/** 收起对话栏：宽度归零（再次点击顶栏「代码」或刷新恢复） */
function toggleChat() {
  chatCollapsed.value = !chatCollapsed.value;
  chatW.value = chatCollapsed.value ? 0 : 420;
}

/** 收起/展开左侧栏 */
function toggleSidebar() {
  sideCollapsed.value = !sideCollapsed.value;
  sideW.value = sideCollapsed.value ? 0 : 260;
  updateWorkspaceSidebar('dev');
}
registerWorkspaceSidebar({
  key: 'dev',
  label: '开发侧栏',
  getCollapsed: () => sideCollapsed.value,
  toggle: toggleSidebar,
});
watch(sideCollapsed, () => updateWorkspaceSidebar('dev'));
onBeforeUnmount(() => unregisterWorkspaceSidebar('dev'));
// 「退出开发模式」按钮已删（决策 1）：模式切换统一走顶栏模式下拉；
// 旧 backToChat 的「清标记回 /chat」职责由模式下拉承担（setMode('office') + router.push）。


// ===== Git 状态（顶部 Git 区 + 底部状态栏：分支 + 改动数）=====
const gitBranch = ref<string | null>(null);
const gitDirty = ref(0);
const gitBusy = ref(false);
const gitLocalBranches = ref<string[]>([]);
const gitBranchDropdown = ref(false);
const gitBranchDropdownStyle = ref<Record<string, string>>({});
const gitSyncDropdown = ref(false);
const gitSyncDropdownStyle = ref<Record<string, string>>({});
const gitAhead = ref(0);
const gitBehind = ref(0);
const gitConflicts = ref<string[]>([]);
/**
 * 当前项目目录是不是 Git 仓库（探针结果）。
 * `false` = 后端明确回答"不是仓库" → 顶部 Git 区改成「初始化仓库」一个动作，
 * 且**不再**去拉 status/branches/conflicts（那些注定 400，见 stores/git.ts 的 probeGitRepo 注释）。
 * `null` = 还没探 / 探测失败 → 保持原样照旧拉取。
 */
const gitIsRepo = ref<boolean | null>(null);

// ===== 提交弹窗 / 冲突弹窗 =====
const commitOpen = ref(false);
const checkoutConflict = ref<{ visible: boolean; branch: string; files: string[] }>({
  visible: false, branch: '', files: [],
});
const conflictResolver = ref<{ visible: boolean; files: string[] }>({ visible: false, files: [] });

/** 清空顶部 Git 区的全部显示值（没有项目目录 / 项目目录不是 Git 仓库，两种情况共用） */
function clearGitState() {
  gitBranch.value = null; gitDirty.value = 0; gitLocalBranches.value = [];
  gitAhead.value = 0; gitBehind.value = 0; gitConflicts.value = [];
}

async function refreshGitStatusInner() {
  if (!code.projectDir) {
    gitIsRepo.value = null;
    clearGitState();
    return;
  }
  // ★ 先探针、再拉数据（2026-10-16 用户实报：项目目录不是 Git 仓库时，一次进入齐刷刷四条 400）。
  //   明确不是仓库 → 短路，一条请求都不发；探测失败（null）→ 当作未知照旧拉，
  //   不能把"后端没起来"伪装成"不是仓库"（口径见 stores/git.ts 的 probeGitRepo 注释）。
  const probe = await probeGitRepo(code.projectDir);
  gitIsRepo.value = probe;
  if (shouldSkipGitRead(probe)) {
    gitBranchDropdown.value = false;
    gitSyncDropdown.value = false;
    clearGitState();
    // ★ 连全局 git 单槽一起清（2026-10-16 用户实报：非 Git 目录的侧栏仍显示 master / 变更 1）。
    //   侧栏面板的变更列表是从 `gitStore.status` 算出来的；它不会因为本组件清了本地 ref 就跟着空，
    //   上一条打开过的仓库的变更会一直挂在界面上（还会被写进本目录的缓存，见 sanitizeSnapshotForPersist）。
    gitStore.clearRepoState();
    return;
  }
  const q = encodeURIComponent(code.projectDir);
  const [stRes, brRes, cfRes] = await Promise.all([
    api.get<{ current?: string; files?: unknown[] }>(`/git/status?repo=${q}`),
    api.get<string[]>(`/git/branches?repo=${q}`),
    api.get<string[]>(`/git/conflicts?repo=${q}`).catch(() => ({ data: [] as string[] })),
  ]);
  if ('error' in stRes) { gitBranch.value = null; gitDirty.value = 0; return; }
  const d = stRes.data || {};
  gitBranch.value = d.current || null;
  gitDirty.value = Array.isArray(d.files) ? d.files.length : 0;
  gitLocalBranches.value = 'data' in brRes
    ? (brRes.data || []).filter((b) => !b.startsWith('remotes/') && !b.startsWith('origin/HEAD'))
    : [];
  gitConflicts.value = 'data' in cfRes ? cfRes.data || [] : [];
  try {
    const ab = await gitStore.fetchAheadBehind(code.projectDir);
    gitAhead.value = ab.ahead || 0;
    gitBehind.value = ab.behind || 0;
  } catch { gitAhead.value = 0; gitBehind.value = 0; }
}

/**
 * 带合并语义的刷新入口（调用方一律用这个，不要再直接调 Inner）。
 *
 * 为什么需要合并：本组件自己的写操作（检出/新建分支/拉取/推送/获取）在 finally 里
 * 会调刷新，而这些写操作现在还会 bump `gitStore.statusVersion` → 下面那个跨区 watch
 * 也会调刷新。两条路几乎同时到 → 同一份数据请求多遍（提交一次能打出 3~4 个 /git/status）。
 *
 * 闸门保证：并发合并、结束后补跑一次；且 await 的调用方在整轮结束后才返回，
 * 所以 `await refreshGitStatus(); if (gitConflicts.value.length) …` 这类后续判断
 * 读到的仍是新数据（拉取后的冲突提示依赖这一点）。
 */
const refreshGitStatus = createRefreshGate(refreshGitStatusInner, 'CodeWorkbench.git');
function toggleGitBranch(e: MouseEvent) {
  if (!gitBranchDropdown.value) {
    const pos = clampMenuPos(e, 260, 400);
    gitBranchDropdownStyle.value = { left: pos.x + 'px', top: pos.y + 'px' };
  }
  gitSyncDropdown.value = false;
  gitBranchDropdown.value = !gitBranchDropdown.value;
}
function toggleGitSync(e: MouseEvent) {
  if (!gitSyncDropdown.value) {
    const pos = clampMenuPos(e, 240, 260);
    gitSyncDropdownStyle.value = { left: pos.x + 'px', top: pos.y + 'px' };
  }
  gitBranchDropdown.value = false;
  gitSyncDropdown.value = !gitSyncDropdown.value;
}

/**
 * 项目目录还不是 Git 仓库时的唯一动作：一键初始化（后端只做 `git init`，不提交）。
 *
 * 成功后 `initRepo` 会 bump statusVersion → 本组件与侧栏都会重新刷新，
 * 那一轮探针的结论就翻面成"是仓库"，于是分支/改动数自然出现。
 * 这里仍显式 await 一次刷新，是为了让按钮的 loading 与结果同步（否则提示先于数据跳出来）。
 */
async function onGitInit() {
  const repo = code.projectDir;
  if (!repo) return;
  gitBusy.value = true;
  try {
    const res = await gitStore.initRepo(repo);
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('已初始化 Git 仓库');
    await refreshGitStatus();
  } catch (err) {
    ElMessage.error((err as Error).message || '初始化 Git 仓库失败');
  } finally {
    gitBusy.value = false;
  }
}

/**
 * 切换分支：先做冲突预检（strategy=check），有冲突时弹窗让用户选 智能检出 / 强制检出
 */
async function checkoutGitBranch(b: string) {
  gitBranchDropdown.value = false;
  if (b === gitBranch.value) return;
  const repo = code.projectDir;
  if (!repo) return;
  gitBusy.value = true;
  try {
    const pre = await gitStore.checkout(repo, b, 'check');
    if (!('error' in pre) && pre.data.conflicts?.length) {
      checkoutConflict.value = { visible: true, branch: b, files: pre.data.conflicts };
      return;
    }
    const res = await gitStore.checkout(repo, b, 'normal');
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('已切换到 ' + b);
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    gitBusy.value = false;
    await refreshGitStatus();
  }
}

/** 智能检出 / 强制检出 完成后的收尾 */
async function onCheckoutResolved(payload: { ok: boolean; conflicts: string[]; message: string }) {
  if (payload.message) ElMessage.success(payload.message);
  await refreshGitStatus();
  if (payload.conflicts?.length) openConflictResolver(payload.conflicts);
}

/** 打开冲突解决器 */
function openConflictResolver(files: string[]) {
  if (!files.length) return;
  conflictResolver.value = { visible: true, files: [...files] };
}

async function onCreateBranch() {
  gitBranchDropdown.value = false;
  try {
    const { value } = await ElMessageBox.prompt('输入新分支名（基于当前分支创建并切换）', '新建分支', {
      confirmButtonText: '创建', cancelButtonText: '取消', inputPlaceholder: 'feature/xxx',
    });
    const name = (value || '').trim();
    if (!name) return;
    const res = await gitStore.createBranch(code.projectDir, name);
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('已创建并切换到 ' + name);
    await refreshGitStatus();
  } catch (e) {
    if ((e as Error).message && (e as Error).message !== 'cancel') ElMessage.error((e as Error).message);
  }
}

async function doGitPull() {
  gitSyncDropdown.value = false;
  gitBusy.value = true;
  try {
    const res = await gitStore.pull(code.projectDir, gitBranch.value || undefined);
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('拉取完成');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    gitBusy.value = false;
    await refreshGitStatus();
    // 拉取产生冲突（rebase/merge 冲突）时直接引导解决
    if (gitConflicts.value.length) openConflictResolver(gitConflicts.value);
  }
}
async function doGitPush() {
  gitSyncDropdown.value = false;
  gitBusy.value = true;
  try {
    const res = await gitStore.push(code.projectDir, gitBranch.value || undefined);
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('推送完成');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    gitBusy.value = false;
    await refreshGitStatus();
  }
}
/** 远程仓库地址弹窗：查看 / 修改 origin（此前顶栏只有拉取/推送，看不到推的是哪个仓库） */
const remoteDialogOpen = ref(false);
function openGitRemotes() {
  gitSyncDropdown.value = false;
  remoteDialogOpen.value = true;
}
/** 远程地址改动后刷新顶栏：换 origin 会改变领先 / 落后计数 */
function onGitRemotesChanged() {
  void refreshGitStatus();
}

async function doGitFetch() {
  gitSyncDropdown.value = false;
  gitBusy.value = true;
  try {
    const res = await gitStore.fetch(code.projectDir);
    if ('error' in res) throw new Error(res.error);
    ElMessage.success('已获取远程更新');
  } catch (err) {
    ElMessage.error((err as Error).message);
  } finally {
    gitBusy.value = false;
  }
}

/** 顶栏提交图标：直接打开提交弹窗（IDEA 式逐文件勾选） */
function openGitCommit() {
  commitOpen.value = true;
}
function onCommitted(payload: { pushed: boolean }) {
  void refreshGitStatus();
  if (payload.pushed) ElMessage.success('已提交并推送');
}

// 分支下拉 / 同步下拉打开时，点击外部任意处关闭
function onDocClickCloseGit() {
  if (gitBranchDropdown.value) gitBranchDropdown.value = false;
  if (gitSyncDropdown.value) gitSyncDropdown.value = false;
}
watch([gitBranchDropdown, gitSyncDropdown], ([b, s]) => {
  if (b || s) document.addEventListener('click', onDocClickCloseGit);
  else document.removeEventListener('click', onDocClickCloseGit);
});
onBeforeUnmount(() => document.removeEventListener('click', onDocClickCloseGit));

// Ctrl+K：打开提交弹窗（与 IDEA 一致）
function onGitKeydown(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.altKey || e.shiftKey) return;
  if (e.key.toLowerCase() !== 'k') return;
  if (!code.projectDir || !gitBranch.value) return;
  e.preventDefault();
  commitOpen.value = true;
}

watch(() => code.projectDir, () => void refreshGitStatus());

/**
 * 跨区同步：侧栏源码管理面板（ChatGitPanel）里提交/推送/检出后，顶栏这份快照不会自己更新
 * —— 两边各发各的请求、各存各的 ref。实测现象：侧栏已「变更 0 / ↑7」，顶栏还停在「↑1」。
 *
 * 订阅 store 的 statusVersion（写操作统一 bump）后重新拉取本组件这份。
 * 与操作方收尾刷新（finally 里那次）重合时由 refreshGitStatus 的闸门合并，
 * 不会重复打请求 —— 所以这里可以放心直接调。
 */
watch(() => gitStore.statusVersion, () => void refreshGitStatus());

onMounted(async () => {
  document.addEventListener('keydown', onGitKeydown);
  void refreshGitStatus();
  // 加载空间列表并同步当前项目目录对应的 space
  // 注意：loadSpaces 可能因数据库迁移问题失败，必须 catch，否则 mounted 钩子抛未处理异常
  void spaceStore.loadSpaces().then(async () => {
    await syncProjectSpace();
    await syncProjectDirFromConversation();
  }).catch((e) => {
    console.warn('[CodeWorkbench] 空间列表加载失败：', e);
  });
});
</script>

<style src="./chat.css"></style>

<style scoped>
.code-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 定位基准：右下角悬浮胶囊（LeadToggle）相对此容器定位 */
  position: relative;

  overflow: hidden;
}

/* ===== 顶栏 ===== */
.cp-top {
  display: flex; align-items: center; gap: 10px;
  height: 42px; padding: 0 12px; flex-shrink: 0;
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
  background: var(--glass-bg, #fff);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}
.cp-top-left { display: flex; align-items: center; gap: 8px; min-width: 0; position: relative; }
/* 只读模式徽标：回答「我在哪个模式」，不可点（切换一律走顶栏模式下拉） */
.cp-mode-badge {
  display: inline-flex; align-items: center; gap: 4px;
  height: 24px; padding: 0 9px; border-radius: 7px;
  font-size: 12px; font-weight: 500; flex-shrink: 0;
  color: var(--color-primary, #c2410c);
  background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent);
}
.cp-title { font-size: 13.5px; font-weight: 700; color: var(--color-text, #1a1a1a); }
.cp-proj {
  display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 9px; max-width: 320px;
  border: 1px solid var(--glass-border, #e7e4dc); border-radius: 8px;
  background: transparent; color: var(--color-text-secondary, #6b6b66);
  font-size: 12px; font-family: inherit; cursor: pointer; transition: all 0.15s ease;
}
.cp-proj:hover { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-proj-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-proj-caret { opacity: 0.6; flex-shrink: 0; transition: transform 0.15s ease; }
.cp-proj.open { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-proj.open .cp-proj-caret { transform: rotate(180deg); }

.cp-top-right { display: flex; align-items: center; gap: 8px; margin-left: auto; }

/* ===== IDEA 风格 Git 区 ===== */
.cp-git { display: flex; align-items: center; gap: 4px; margin-right: 4px; }
.cp-git-branch {
  display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 9px; max-width: 200px;
  border: 1px solid var(--glass-border, #e7e4dc); border-radius: 8px;
  background: transparent; color: var(--color-text-secondary, #6b6b66);
  font-size: 12px; font-family: inherit; cursor: pointer; transition: all 0.15s ease;
}
.cp-git-branch:hover { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-git-branch-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: "JetBrains Mono", monospace; }
.cp-git-caret { opacity: 0.6; flex-shrink: 0; }
.cp-git-dirty {
  flex-shrink: 0; font-size: 10px; font-weight: 700; line-height: 15px;
  min-width: 16px; text-align: center; border-radius: 8px; padding: 0 4px;
  background: color-mix(in srgb, var(--color-primary, #c2410c) 16%, transparent);
  color: var(--color-primary, #c2410c);
}
.cp-git-act {
  position: relative;
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--color-text-secondary, #6b6b66);
  cursor: pointer; transition: all 0.15s ease;
}
.cp-git-act:hover:not(:disabled) { border-color: var(--glass-border, #e7e4dc); color: var(--color-text, #1a1a1a); }
.cp-git-act:disabled { opacity: 0.35; cursor: not-allowed; }
.cp-git-act.is-on {
  border-color: var(--color-primary, #c2410c);
  background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent);
  color: var(--color-primary, #c2410c);
}
.cp-git-act.is-conflict { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.cp-git-act.is-conflict:hover { border-color: #b91c1c; color: #b91c1c; }
/* 非 Git 仓库时的唯一动作：虚线框 + 文字，明显区别于旁边的图标按钮（它是"请你动手"而不是"状态"） */
.cp-git-init {
  display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px;
  border: 1px dashed var(--glass-border, #e7e4dc); border-radius: 6px; background: transparent;
  color: var(--color-text, #1a1a1a); font-size: 12px; cursor: pointer;
}
.cp-git-init:hover:not(:disabled) { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-git-init:disabled { opacity: 0.35; cursor: not-allowed; }
.cp-git-init-label { white-space: nowrap; }
/* 角标：改动数 / 待推送 / 冲突数 */
.cp-git-badge {
  position: absolute; top: -4px; right: -4px;
  min-width: 14px; height: 14px; padding: 0 3px;
  border-radius: 7px; font-size: 9px; font-weight: 700; line-height: 14px; text-align: center;
  background: var(--color-primary, #c2410c); color: #fff;
}
.cp-git-badge.blue { background: #2563eb; }
.cp-git-badge.danger { background: #dc2626; }
.cp-git-commit {
  display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 10px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--glass-border, #e7e4dc); background: transparent;
  color: var(--color-text-secondary, #6b6b66);
  font-size: 12px; font-weight: 600; font-family: inherit; transition: all 0.15s ease;
}
.cp-git-commit:hover:not(:disabled) { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-git-commit:disabled { opacity: 0.35; cursor: not-allowed; }
.cp-git-count {
  font-size: 10px; font-weight: 700; line-height: 15px; min-width: 16px; text-align: center;
  border-radius: 8px; padding: 0 4px;
  background: var(--color-primary, #c2410c); color: #fff;
}
.cp-git-branch-dropdown { width: 260px; }
.cp-git-sync-dropdown { width: 240px; }
.cp-task-badge {
  margin-left: auto; font-size: 10px; font-weight: 700; padding: 0 5px; border-radius: 7px;
  background: #eff6ff; color: #2563eb;
}
.cp-env { display: flex; align-items: center; gap: 6px; }
.cp-env-set {
  display: inline-flex; align-items: center; gap: 4px;
  height: 24px; padding: 0 9px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--glass-border, #e7e4dc);
  background: transparent; color: var(--color-text-secondary, #6b6b66);
  font-size: 11.5px; font-family: inherit; transition: all 0.15s ease;
}
.cp-env-set:hover { border-color: var(--color-primary, #c2410c); color: var(--color-primary, #c2410c); }
.cp-env-set.active {
  border-color: var(--color-primary, #c2410c);
  background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent);
  color: var(--color-primary, #c2410c);
}

/* ===== 主体 ===== */
.cp-body { flex: 1; min-height: 0; display: flex; overflow: hidden; }

/* ===== AI 模式：三屏结构 = 左项目/文件/会话 │ 中智能体会话 │ 右代码编辑器 =====
   2026-12-12 修正：会话是主视觉居中，编辑器降为可开合的右区（与 mode.ts 约定一致）。
   用 width 过渡而非 translateX：收/展是「分栏宽度变化」，不是浮层。
   注意：CodeSidebar / CodeEditorArea / 会话 全部 v-show 保活。 */
.cp-ai-main {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  overflow: hidden;
  background: var(--glass-bg, #fff);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}
.cp-ai-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

/* 右栏编辑器：收起时宽度归零，会话自动占满 */
.cp-ai-editor-pane {
  flex: 0 0 var(--code-ai-editor-w, 520px);
  width: var(--code-ai-editor-w, 520px);
  min-width: 0;
  display: flex; flex-direction: column;
  background: var(--glass-bg, #fff);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border-left: 1px solid var(--glass-border, #e7e4dc);
  overflow: hidden;
  transition:
    flex-basis var(--motion-panel) var(--ease-out),
    width var(--motion-panel) var(--ease-out);
}
.cp-ai-editor-pane:not(.open) { flex-basis: 0; width: 0; border-left: none; }
.cp-ai-editor-head {
  display: flex; align-items: center; gap: 6px;
  height: 32px; padding: 0 10px; flex-shrink: 0;
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
}
/* 右栏标题：显示当前打开的文件名 */
.cp-drawer-title {
  font-size: 12px; font-weight: 600; color: var(--color-text, #1a1a1a);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cp-ai-editor-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
/* 右栏「编辑器 ↔ 预览」互斥切换 tab（2026-12-15） */
.cp-pane-tab {
  display: inline-flex; align-items: center; gap: 4px;
  height: 22px; padding: 0 8px; margin-left: 2px;
  border: none; border-radius: 6px; cursor: pointer;
  background: transparent; color: var(--color-text-secondary, #6b7280);
  font-size: 11.5px; font-weight: 600;
}
.cp-pane-tab:hover { background: var(--color-surface-raised, rgba(0, 0, 0, 0.05)); color: var(--color-text, #1a1a1a); }
.cp-pane-tab.active { background: var(--color-primary-bg, rgba(64, 128, 255, 0.12)); color: var(--color-primary, #4080ff); }
.cp-return-review { flex: none; }
/* 样式微调：右侧 22px 图标按钮（2026-12-16 从文字 tab 收拢为图标，去拥挤） */
.cp-pane-style-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; margin-left: 6px; padding: 0;
  border: none; border-radius: 6px; cursor: pointer;
  background: transparent; color: var(--color-text-secondary, #6b7280);
}
.cp-pane-style-btn:hover { background: rgba(249, 115, 22, 0.12); color: #f97316; }
/* 浏览器预览占位：矩形由 browser-runtime store 同步给 App 根层宿主 */
.cp-browser-slot-wrap { position: relative; }
.cp-browser-slot { flex: 1; width: 100%; height: 100%; }
.cp-browser-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; padding: 24px; text-align: center;
}
.cp-browser-empty-icon { color: var(--color-text-secondary, #8a8f98); }
.cp-browser-empty-title { font-size: 14px; font-weight: 600; color: var(--color-text, #1a1a1a); margin: 0; }
.cp-browser-empty-sub { font-size: 12px; color: var(--color-text-secondary, #8a8f98); margin: 0; max-width: 300px; line-height: 1.6; }
.cp-browser-empty-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.cp-browser-url {
  flex: 1 1 160px; min-width: 0; height: 30px; padding: 0 10px;
  border: 1px solid var(--color-border, #d9d9d9); border-radius: 8px;
  background: var(--color-surface, #fff); color: var(--color-text, #1a1a1a); font-size: 12.5px;
}
.cp-browser-url:focus { outline: none; border-color: var(--color-primary, #4080ff); }
.cp-browser-open {
  height: 30px; padding: 0 16px; border: none; border-radius: 8px; cursor: pointer;
  background: var(--color-primary, #4080ff); color: #fff; font-weight: 600; font-size: 12.5px;
}
.cp-browser-open.ghost { background: transparent; border: 1px solid var(--color-border, #d9d9d9); color: var(--color-text, #1a1a1a); font-weight: 500; }
.cp-drawer-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

.cp-side {
  flex: 0 0 var(--code-side-w, 260px);
  min-width: 0;
  background: var(--glass-bg, #fff);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border-right: 1px solid var(--glass-border, #e7e4dc);
  overflow: hidden;
}

/* 复用聊天页的拖拽条样式 */
.rs-handle {
  flex: 0 0 6px; width: 6px; cursor: col-resize; position: relative; z-index: 6;
  background: transparent; transition: background 0.15s ease;
}
.rs-handle::after {
  content: ''; position: absolute; top: 0; bottom: 0; left: 50%; width: 2px;
  transform: translateX(-50%); border-radius: 1px;
  background: var(--glass-border, #e7e4dc);
}
.rs-handle:hover, .rs-handle.dragging { background: color-mix(in srgb, var(--color-primary, #c2410c) 12%, transparent); }
.rs-handle:hover::after, .rs-handle.dragging::after { background: var(--color-primary, #c2410c); width: 3px; }

/* ===== 右侧对话栏 ===== */
.cp-chat {
  flex: 0 0 var(--code-chat-w, 420px);
  min-width: 0;
  display: flex; flex-direction: column;
  background: var(--glass-bg, #fff);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border-left: 1px solid var(--glass-border, #e7e4dc);
  overflow: hidden;
}
.cp-chat-head {
  display: flex; align-items: center; gap: 6px;
  height: 32px; padding: 0 10px; flex-shrink: 0;
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
}
.cp-chat-icon { color: var(--color-primary, #c2410c); }
.cp-chat-title {
  font-size: 12px; font-weight: 600; color: var(--color-text, #1a1a1a);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cp-chat-spacer { flex: 1; }
.cp-chat-btn {
  width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: 6px; background: transparent;
  color: var(--color-text-tertiary, #9c9b94); cursor: pointer;
}
.cp-chat-btn:hover { background: var(--glass-bg-hover, #f1efe9); color: var(--color-text, #1a1a1a); }
.cp-chat-msgs { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

/* ===== 任务下拉面板 ===== */
.cp-task-trigger {
  display: inline-flex; align-items: center; gap: 5px;
  height: 26px; padding: 0 8px; border-radius: 7px; border: none;
  background: transparent; cursor: pointer; font-family: inherit;
  transition: all 0.15s ease;
}
.cp-task-trigger:hover { background: var(--glass-bg-hover, #f1efe9); }
.cp-task-trigger.active { background: var(--glass-bg-hover, #f1efe9); }
.cp-task-caret { color: var(--color-text-tertiary, #9c9b94); transition: transform 0.15s ease; }
.cp-task-trigger.active .cp-task-caret { transform: rotate(180deg); }
.cp-task-dropdown {
  position: fixed; z-index: 9999; width: 260px; max-height: 400px; overflow-y: auto;
  background: var(--glass-bg, #fff); border: 1px solid var(--glass-border, #e7e4dc);
  border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.12);
  padding: 6px 0;
}
.cp-task-section {
  font-size: 10.5px; font-weight: 600; color: var(--color-text-tertiary, #9c9b94);
  padding: 6px 12px 3px; text-transform: uppercase; letter-spacing: 0.5px;
}
.cp-task-divider { height: 1px; margin: 4px 8px; background: var(--glass-border, #e7e4dc); }
.cp-task-item {
  display: flex; align-items: center; gap: 7px; padding: 6px 12px;
  cursor: pointer; border-radius: 6px; margin: 0 4px; transition: background 0.12s ease;
}
.cp-task-item:hover { background: var(--glass-bg-hover, #f1efe9); }
.cp-task-item.active { background: color-mix(in srgb, var(--color-primary, #c2410c) 10%, transparent); color: var(--color-primary, #c2410c); }
.cp-task-item-label { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.cp-task-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--color-text-tertiary, #9c9b94); flex-shrink: 0; }
.cp-task-item.active .cp-task-dot { background: var(--color-primary, #c2410c); }
.cp-task-empty { font-size: 11.5px; color: var(--color-text-tertiary, #9c9b94); padding: 4px 12px 8px; }
.cp-task-check { color: var(--color-primary, #c2410c); flex-shrink: 0; }
.cp-task-action { color: var(--color-primary, #c2410c); font-weight: 600; }
.cp-proj-dropdown { width: 280px; }

/* ===== 中窄屏降级（任务 10.1，768–1200px 过渡区间）=====
   AI 形态右编辑器默认 520px 固定宽：1100px 视口下（侧栏 260 + 编辑器 520）
   中间任务对话只剩 ~340px，900px 时更只剩 ~120px。策略与办公模式一致——
   优先保主对话区，右编辑器按比例收窄（用户仍可点「收起编辑器」完全关闭）。 */
@media (max-width: 1200px) {
  .cp-ai-editor-pane.open {
    flex-basis: min(var(--code-ai-editor-w, 520px), 42vw);
    width: min(var(--code-ai-editor-w, 520px), 42vw);
  }
}
@media (max-width: 960px) {
  .cp-ai-editor-pane.open {
    flex-basis: min(var(--code-ai-editor-w, 520px), 46vw);
    width: min(var(--code-ai-editor-w, 520px), 46vw);
  }
}

@media (max-width: 1100px) {
  .cp-chat { display: none; }
  .cp-env { display: none; }
}
</style>
