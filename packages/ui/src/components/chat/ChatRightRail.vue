<!-- ChatRightRail.vue — 聊天页右侧悬浮工具轨（2027-01-02，对齐 Trae/Codex）
     替代顶栏「右侧栏视图」下拉：上下文 / 浏览器 / 调研来源 / Git / 控制台 / 展开收起右侧栏，
     全部收成右侧一列小图标按钮，悬停有 title 提示，点击直接开对应面板。 -->
<template>
  <!-- 侧栏（右侧面板/上下文栏）展开时收起悬浮图标轨，避免按钮悬在面板边上；关掉面板后自动回来 -->
  <nav v-if="!store.rightPanelOpen && !contextSidebarOpen" class="chat-right-rail" data-yz-id="chat-right-rail" aria-label="右侧栏工具">
    <button
      type="button"
      class="rail-btn"
      :class="{ on: contextSidebarOpen }"
      title="上下文栏"
      aria-label="上下文栏"
      :aria-pressed="contextSidebarOpen"
      @click="toggleContextSidebar"
    >
      <el-icon :size="16"><DataLine /></el-icon>
    </button>
    <button
      v-if="supportsBrowser"
      type="button"
      class="rail-btn"
      :class="{ on: isActive('browser') }"
      title="浏览器预览"
      aria-label="浏览器预览"
      @click="openBrowser"
    >
      <el-icon :size="16"><Monitor /></el-icon>
    </button>
    <button
      v-if="researchSources.length"
      type="button"
      class="rail-btn"
      :class="{ on: isActive('research') }"
      :title="`本次调研来源（${researchSources.length}）`"
      aria-label="本次调研来源"
      @click="openResearchTab"
    >
      <el-icon :size="16"><Search /></el-icon>
    </button>
    <button
      type="button"
      class="rail-btn"
      :class="{ on: isActive('git') }"
      :disabled="!canOpenGit"
      :title="canOpenGit ? 'Git 文件' : '未设置工作目录或当前为远程目录'"
      aria-label="Git 文件"
      @click="openGit"
    >
      <el-icon :size="16"><FolderOpened /></el-icon>
    </button>
    <button
      type="button"
      class="rail-btn"
      :class="{ on: isActive('console') }"
      title="控制台"
      aria-label="控制台"
      @click="openConsole"
    >
      <el-icon :size="16"><Platform /></el-icon>
    </button>
    <span class="rail-sep" aria-hidden="true"></span>
    <button
      type="button"
      class="rail-btn"
      :class="{ on: store.rightPanelOpen }"
      :title="store.rightPanelOpen ? '收起右侧栏' : '展开右侧栏'"
      :aria-label="store.rightPanelOpen ? '收起右侧栏' : '展开右侧栏'"
      :aria-pressed="store.rightPanelOpen"
      @click="store.rightPanelOpen = !store.rightPanelOpen"
    >
      <el-icon :size="16"><Fold v-if="store.rightPanelOpen" /><Expand v-else /></el-icon>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Expand, Fold, DataLine, Monitor, Search, FolderOpened, Platform } from '@element-plus/icons-vue';
import { useChat } from '../../composables/chat/useChat';
import { usePlatform } from '../../composables/usePlatform';
import { useSettingsStore } from '../../stores/settings';

const {
  store,
  contextSidebarOpen,
  toggleContextSidebar,
  researchSources,
  openResearchTab,
  hasWorkspaceDir,
  activeRemoteWorkspace,
} = useChat();
const { supportsBrowser } = usePlatform();
const settingsStore = useSettingsStore();

const canOpenGit = computed(() => hasWorkspaceDir.value && !activeRemoteWorkspace.value);
const activeKind = computed(() => store.previewTabs.find((t) => t.id === store.activeTabId)?.kind || '');
function isActive(kind: string): boolean {
  return store.rightPanelOpen && activeKind.value === kind;
}
function openBrowser(): void {
  store.openTab({ kind: 'browser', name: '浏览器', url: '' });
}
function openGit(): void {
  if (!canOpenGit.value) return;
  const dir = settingsStore.settings.workspaceDir || '';
  const repoName = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Git';
  store.openTab({ kind: 'git', name: repoName, repoPath: dir });
}
function openConsole(): void {
  store.openTab({ kind: 'console', name: '控制台' });
}
</script>

<style scoped>
.chat-right-rail {
  position: absolute;
  top: 62px;
  right: 10px;
  z-index: 18;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 12px;
  border: 1px solid var(--color-border-light, var(--color-border));
  background: color-mix(in srgb, var(--surface-float, var(--color-surface)) 94%, transparent);
  box-shadow: 0 4px 16px color-mix(in srgb, var(--color-text) 10%, transparent);
}
.rail-btn {
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background .15s ease, color .15s ease;
}
.rail-btn:hover {
  background: var(--color-surface-hover, var(--color-bg-secondary));
  color: var(--color-text);
}
.rail-btn.on {
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}
.rail-btn:disabled {
  opacity: .35;
  cursor: not-allowed;
}
.rail-btn:disabled:hover {
  background: transparent;
  color: var(--color-text-secondary);
}
.rail-sep {
  width: 18px;
  height: 1px;
  margin: 2px 0;
  background: var(--color-border-light, var(--color-border));
}
@media (max-width: 900px) {
  .chat-right-rail { display: none; }
}
</style>
