<!--
  AppStatusBar.vue — 应用底部状态栏（2026-10-31）
  桌面应用的标志性元素：模式 / 当前上下文 / 模型 / 运行状态常驻可见，
  不用回头找入口就知道"我现在在哪、在跑什么"。
  「当前上下文」随模式换口径（办公=工作区 / 开发=项目 / 店铺=项目 /
  运维=连接 / 安全=授权目标 / 工作流=当前工作流 / 剪辑=项目），见 territory。
  web 与 desktop 共用；移动端不渲染（TabBar 已占底部）。
-->
<template>
  <footer class="app-statusbar" role="status" aria-live="polite">
    <span class="st-item">
      <span class="st-dot" :class="{ busy }"></span>
      <strong>{{ pageLabel }}</strong>
    </span>
    <template v-if="workbenchRoute">
      <span class="st-sep"></span>
      <span class="st-item">工作方式 <b>{{ leadLabel }}</b></span>
      <template v-if="territory">
        <span class="st-sep"></span>
        <span class="st-item">当前 <b>{{ currentLabel }}</b></span>
      </template>
    </template>
    <span v-if="modelLabel" class="st-sep"></span>
    <span v-if="modelLabel" class="st-item st-model">
      <el-icon :size="11"><Cpu /></el-icon>
      <b>{{ modelLabel }}</b>
    </span>
    <span class="st-right">
      <span class="st-item">
        <el-icon :size="11"><Refresh /></el-icon>
        {{ busy ? '任务运行中' : '同步正常' }}
      </span>
      <span class="st-item st-clock">
        <el-icon :size="11"><Clock /></el-icon>
        {{ currentTime }}
      </span>
    </span>
  </footer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Clock, Cpu, Refresh } from '@element-plus/icons-vue';
import { useRoute } from 'vue-router';
import { useSettingsStore } from '../stores/settings';
import { useChatStore } from '../stores/chat';
import { usePlatformStore } from '../stores/platform';
import { activeLead, activeMode, modeDefOf, type AppMode } from '../stores/mode';
import { useCodeStore } from '../stores/code';
import { workbenchContextOf } from '../stores/workbenchContext';
import { officePanel } from '../stores/officeWorkbench';
import { modeKeyOfRoute } from '../utils/modeWindow';

const settingsStore = useSettingsStore();
const chatStore = useChatStore();
const platformStore = usePlatformStore();
const codeStore = useCodeStore();
const route = useRoute();
const now = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval> | null = null;

/**
 * 底栏第一项必须跟当前页面走。
 *
 * 顶栏「浏览器 / 资讯 / 更多」都是独立功能页，不会改变 activeMode；若这里继续读
 * activeMode，用户从工作台点进功能页后，页面已经切换、底栏却还写着上一个工作台。
 */
const routeMode = computed<AppMode | null>(() => {
  if (route.path === '/office') return 'office';
  return (modeKeyOfRoute(route.path) as AppMode | null) || null;
});
const workbenchRoute = computed(() => routeMode.value !== null);
const pageLabel = computed(() => {
  if (routeMode.value) return modeDefOf(routeMode.value).label.replace(/模式$/, '');
  const title = route.meta?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  return modeDefOf(activeMode.value).label.replace(/模式$/, '');
});
const leadLabel = computed(() => (
  activeMode.value === 'office'
    ? (officePanel.value === 'manual' ? '人工' : 'AI')
    : (activeLead.value === 'ai' ? 'AI' : '人工')
));

/** 工作区取路径最后一段；未设置时给明确文案，不显示空串 */
const workspaceName = computed(() => {
  const dir = (settingsStore.settings.workspaceDir || '').trim();
  if (!dir) return '';
  const parts = dir.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || dir;
});

/** 兼容未挂载店铺控制台时的会话标题；正常由 ShopConsole 回填稳定项目上下文。 */
const convTitle = computed(() => {
  const conv = chatStore.conversations.find((c) => c.id === chatStore.currentConvId);
  return (conv?.title || '').trim();
});

/**
 * 第二个状态项 = 「我现在在哪个上下文里干活」。
 * ★ 各模式口径不同（2026-11-02 实报：店铺运营模式下显示「工作区 未设置」答非所问）：
 *   店铺是**项目**（稳定项目，可由多条任务会话组成），开发是**项目目录**，办公才是**工作区**；
 *   运维/安全/工作流/剪辑的当前项在各自工作台内部，由它们回填到 workbenchContext
 *   （连接 / 目标 / 工作流 / 剪辑项目）—— 没挂载过就不知道，整项不渲染，不硬凑。
 */
const territory = computed<{ label: string; value: string } | null>(() => {
  switch (activeMode.value) {
    case 'office':
      return { label: '工作区', value: workspaceName.value || '未设置' };
    case 'dev':
      return { label: '项目', value: codeStore.projectName || '未选择项目' };
    case 'shop':
      return workbenchContextOf('shop')
        || { label: '项目', value: convTitle.value || '未选择项目' };
    default:
      return workbenchContextOf(activeMode.value);
  }
});
const currentLabel = computed(() => {
  if (activeMode.value === 'office') return workspaceName.value || '本机工作台';
  return territory.value?.value || '本机工作台';
});

/**
 * 当前会话的模型优先，其次设置里的默认模型。
 * ★ 显示**展示名**（alias 优先，其次 modelId），解析不到整项隐藏：
 *   以前直接渲染 modelId，用户看到的是 `e8aa6005-…` 这种内部 id（2026-11-02 实报）。
 */
const modelLabel = computed(() => {
  const conv = chatStore.conversations.find((c) => c.id === chatStore.currentConvId);
  const id = (conv?.modelId || settingsStore.settings.defaultModelId || '').trim();
  if (!id) return '';
  const m = platformStore.resolveModel(id, conv?.platformId);
  return m ? (m.alias || m.modelId || '').trim() : '';
});

const busy = computed(() => !!chatStore.streaming);
const currentTime = computed(() => new Date(now.value).toLocaleTimeString('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}));

onMounted(() => {
  now.value = Date.now();
  clockTimer = setInterval(() => { now.value = Date.now(); }, 30_000);
});
onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = null;
});
</script>

<style scoped>
.app-statusbar {
  flex: 0 0 26px;
  height: 26px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  border-top: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface) 94%, var(--el-fill-color-light));
  color: var(--color-text-tertiary);
  font-size: 11px;
  user-select: none;
  overflow: hidden;
  white-space: nowrap;
}
.st-item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.st-item strong { color: var(--color-text); font-size: 11px; font-weight: 650; }
.st-item b { overflow: hidden; color: var(--color-text-secondary); font-weight: 550; text-overflow: ellipsis; }
.st-sep { width: 1px; height: 13px; background: color-mix(in srgb, var(--color-border) 76%, transparent); }
.st-right { margin-left: auto; display: inline-flex; align-items: center; gap: 16px; }
.st-model { min-width: 0; max-width: 240px; }
.st-clock { font-variant-numeric: tabular-nums; }
.st-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: var(--color-success);
  flex: 0 0 auto;
}
.st-dot.busy {
  background: var(--color-warning);
  animation: stPulse 1.4s ease-in-out infinite;
}
@keyframes stPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
</style>
