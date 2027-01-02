<template>
  <div class="csb">
    <!-- ===== 面板列（左侧只有这一列：Rail + 面板列 = 两列，原竖排活动栏收进顶部视图下拉，2027-01-02）=====
         视图入口：任务工作区 / 任务 / 资源管理器 / 搜索 / 源代码管理 / 运行与调试 /
         模型修改审查 / 代码图谱 / 插件 / 控制台 / 开发环境 -->
    <div class="csb-col">
      <div class="csb-top">
        <el-dropdown trigger="click" placement="bottom-start" popper-class="csb-view-menu" @command="onViewCommand">
          <button type="button" class="csb-view-btn" :aria-label="`切换侧栏视图：${currentLabel}`">
            <el-icon :size="15"><component :is="currentIcon" /></el-icon>
            <span class="csb-view-nm">{{ currentLabel }}</span>
            <el-icon class="csb-view-arrow" :size="12"><ArrowDown /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="it in VIEW_ITEMS"
                :key="it.key"
                :command="it.key"
                :class="{ 'is-on': it.key === currentViewKey }"
              >
                <el-icon :size="15"><component :is="it.icon" /></el-icon>
                <span>{{ it.label }}</span>
              </el-dropdown-item>
              <el-dropdown-item divided command="console">
                <el-icon :size="15"><Monitor /></el-icon>
                <span>控制台</span>
                <span v-if="code.consoleOpen" class="csb-dd-dot" aria-hidden="true"></span>
              </el-dropdown-item>
              <el-dropdown-item divided command="env">
                <el-icon :size="15"><Setting /></el-icon>
                <span>开发环境</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <div class="csb-panel">
        <AgentWorkcellsPanel v-show="leadTab === 'workcell'" :active="leadTab === 'workcell'" />
        <TaskListSection v-show="leadTab === 'task'" :space-id="code.projectSpaceId" />
        <ExplorerPanel v-show="leadTab === 'file' && view === 'explorer'" @pick-dir="emit('pick-dir')" @scope-search="onScopeSearch" />
        <FileSearchPanel
          v-show="leadTab === 'file' && view === 'search'"
          ref="fileSearchRef"
          mode="code"
          :dir="code.projectDir"
          v-model:scope="searchScope"
        />
        <div v-show="leadTab === 'file' && view === 'git'" class="csb-git">
          <ChatGitPanel ref="gitPanelRef" :repo="code.projectDir" @viewDiff="onViewDiff" />
        </div>
        <RunDebugPanel v-show="leadTab === 'file' && view === 'run'" />
        <CodeGraphPanel v-show="leadTab === 'file' && view === 'graph'" />

        <!-- 模型修改审查面板 -->
        <AiChangesReviewPanel v-show="leadTab === 'file' && view === 'review'" />

        <!-- 插件列表面板 -->
        <div v-show="leadTab === 'file' && view === 'plugins'" class="csb-plugin-list">
          <div class="plugin-list-header">插件</div>
          <div class="plugin-list-body">
            <div
              v-for="p in codePlugins"
              :key="p.id"
              class="plugin-card"
              @click="openPluginDialog(p)"
            >
              <div class="plugin-card-icon">{{ p.label.charAt(0) }}</div>
              <div class="plugin-card-info">
                <div class="plugin-card-name">{{ p.label }}</div>
                <div class="plugin-card-desc">{{ p.desc || p.route }}</div>
              </div>
            </div>
            <div v-if="!codePlugins.length" class="plugin-list-empty">
              暂无代码插件
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 插件弹窗 -->
    <el-dialog
      v-model="pluginDialogVisible"
      :title="pluginDialogTitle"
      width="85%"
      top="5vh"
      class="plugin-dialog"
      destroy-on-close
    >
      <div class="plugin-dialog-body">
        <!-- 视图走构建期生成表解析：未选插件的视图不在表里，不会被静态 import 拉回精简包 -->
        <component :is="activePluginView" v-if="activePluginView" />
      </div>
    </el-dialog>

    <!-- git 差异对比弹窗（点变更文件 / 打开差异按钮） -->
    <el-dialog
      v-model="diffDialog.open"
      :title="'差异对比 · ' + diffDialog.file"
      width="82%"
      top="4vh"
      class="csb-diff-dialog"
      destroy-on-close
    >
      <div v-loading="diffDialog.loading" class="csb-diff-body">
        <GitDiffViewer v-if="!diffDialog.loading" :diff-text="diffDialog.text" :file-name="diffDialog.file" />
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, nextTick, onMounted, watch, defineAsyncComponent, type Component } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowDown, Files, Search, Share, Aim, Setting, Monitor, Box, ChatDotRound, View, Connection, Collection } from '@element-plus/icons-vue';
import { useCodeStore, type SidebarView } from '../../stores/code';
import { usePluginStore } from '../../stores/plugin';
import { useGitStore } from '../../stores/git';
import { openSettingsDrawer } from '../../composables/useSettingsDrawer';
import ExplorerPanel from './panels/ExplorerPanel.vue';
import FileSearchPanel from './panels/FileSearchPanel.vue';
import RunDebugPanel from './panels/RunDebugPanel.vue';
import CodeGraphPanel from './panels/CodeGraphPanel.vue';
import AiChangesReviewPanel from './panels/AiChangesReviewPanel.vue';
import AgentWorkcellsPanel from './panels/AgentWorkcellsPanel.vue';
import ChatGitPanel from '../chat/ChatGitPanel.vue';
import GitDiffViewer from '../chat/GitDiffViewer.vue';
import { resolvePluginComponent } from '../../plugin-component-registry';
import TaskListSection from '../workbench/TaskListSection.vue';

const emit = defineEmits<{ 'pick-dir': [] }>();

const code = useCodeStore();
const pluginStore = usePluginStore();

/**
 * 左栏选中项：task = 任务列表；file = 文件类面板（由 view 决定具体哪个）。
 * 原来由竖排活动栏切换（用户拍板 2026-09-16），2027-01-02 改收进面板列顶部的视图下拉，
 * 左侧只留 Rail + 面板列两列（用户反馈「开发模式左侧栏太多了」）。
 */
const leadTab = ref<'workcell' | 'task' | 'file'>('file');

/** 视图下拉清单（顺序即菜单顺序；控制台/开发环境作为命令项在模板里追加） */
const VIEW_ITEMS: Array<{ key: SidebarView | 'workcell' | 'task'; label: string; icon: Component }> = [
  { key: 'workcell', label: '任务工作区', icon: Collection },
  { key: 'task', label: '任务', icon: ChatDotRound },
  { key: 'explorer', label: '资源管理器', icon: Files },
  { key: 'search', label: '搜索', icon: Search },
  { key: 'git', label: '源代码管理', icon: Share },
  { key: 'run', label: '运行与调试', icon: Aim },
  { key: 'review', label: '模型修改审查', icon: View },
  { key: 'graph', label: '代码图谱', icon: Connection },
  { key: 'plugins', label: '插件', icon: Box },
];

const currentViewKey = computed<string>(() => {
  if (leadTab.value === 'workcell') return 'workcell';
  if (leadTab.value === 'task') return 'task';
  return view.value;
});
const currentItem = computed(() => VIEW_ITEMS.find((it) => it.key === currentViewKey.value) ?? VIEW_ITEMS[2]);
const currentLabel = computed(() => currentItem.value.label);
const currentIcon = computed<Component>(() => currentItem.value.icon);

function onViewCommand(cmd: string) {
  if (cmd === 'console') { code.toggleConsole(); return; }
  if (cmd === 'env') { openEnv(); return; }
  if (cmd === 'workcell' || cmd === 'task') { leadTab.value = cmd; return; }
  openFileView(cmd as SidebarView);
}

/** 点文件类图标：切到文件面板并定位到对应视图 */
function openFileView(v: SidebarView) {
  leadTab.value = 'file';
  view.value = v;
}

const view = computed<SidebarView>({
  get: () => code.sidebarView,
  set: (v) => { code.sidebarView = v; },
});

/** 搜索范围（资源管理器右击「在此文件夹中搜索」设置，联动搜索面板） */
const searchScope = ref<{ rel: string; label: string } | null>(null);
const fileSearchRef = ref<InstanceType<typeof FileSearchPanel> | null>(null);

/** 代码类型插件（kind='code'）：从已启用插件中过滤，取首个路由作为入口 */
const codePlugins = computed(() =>
  pluginStore.enabledPlugins
    .filter((p) => p.manifest.kind === 'code')
    .map((p) => ({
      id: p.manifest.id,
      label: p.manifest.name,
      route: p.manifest.contributes?.routes?.[0]?.path || '',
      desc: p.manifest.description,
    })),
);

/** 插件弹窗 */
const pluginDialogVisible = ref(false);
const pluginDialogTitle = ref('');
const activePluginId = ref('');
function openPluginDialog(p: { id: string; label: string }) {
  activePluginId.value = p.id;
  pluginDialogTitle.value = p.label;
  pluginDialogVisible.value = true;
}

/**
 * 插件弹窗内容：按清单的 routes[].component 走构建期生成表解析。
 * 静态 import 会把未选插件的视图拉回精简包（2026-12-05 CI：basic/lite 档
 * verify-plugin-prune 抓到 CicdConsole / JavaSuite 的 import 路径）。
 * 路径字符串来自运行时下发的 manifest，不写进前端源码，裁剪表没有就返回 null。
 */
const pluginViewCache = new Map<string, Component>();
const activePluginView = computed<Component | null>(() => {
  const plugin = pluginStore.enabledPlugins.find((p) => p.manifest.id === activePluginId.value);
  const componentPath = plugin?.manifest.contributes?.routes?.[0]?.component;
  if (typeof componentPath !== 'string' || !componentPath) return null;
  let view = pluginViewCache.get(componentPath);
  if (!view) {
    const loader = resolvePluginComponent(componentPath);
    if (!loader) return null;
    view = defineAsyncComponent(loader as () => Promise<never>);
    pluginViewCache.set(componentPath, view);
  }
  return view;
});

function onScopeSearch(scope: { rel: string; label: string }) {
  searchScope.value = scope;
  view.value = 'search';
  void nextTick(() => fileSearchRef.value?.focusQuery());
}

function openEnv() {
  void openSettingsDrawer('env');
}

// ===== git 差异弹窗（用户拍板：点变更文件开 diff 对比，全屏弹窗即可，不必进编辑器）=====
const gitStore = useGitStore();
/**
 * git 面板引用：用于在「切到源码管理视图」时确保数据已加载。
 * 面板自身也会在挂载/工作目录变化时初始化，这里只做兜底刷新，
 * 避免用户在别处做了 git 操作（如顶部提交）后切回来看到旧数据。
 */
const gitPanelRef = ref<InstanceType<typeof ChatGitPanel> | null>(null);
const diffDialog = ref<{ open: boolean; loading: boolean; text: string; file: string }>({
  open: false, loading: false, text: '', file: '',
});

// 切到源码管理视图 → 刷新一次，保证与顶部状态栏（每次直接请求 /git/status）同源
watch([view, leadTab], ([v, t]) => {
  if (v === 'git' && t === 'file') {
    void nextTick(() => gitPanelRef.value?.refresh?.());
  }
});

async function onViewDiff(payload: { path: string; staged: boolean; repoPath?: string }) {
  const repo = payload.repoPath || code.projectDir || '';
  if (!repo) { ElMessage.warning('未选择项目目录，无法查看差异'); return; }
  diffDialog.value = { open: true, loading: true, text: '', file: payload.path };
  try {
    const text = await gitStore.diff(repo, { file: payload.path, staged: payload.staged });
    diffDialog.value.text = text || '// 无差异';
  } catch {
    diffDialog.value.text = '// 加载差异失败';
  } finally {
    diffDialog.value.loading = false;
  }
}

onMounted(() => {
  if (!pluginStore.loaded) pluginStore.refresh();
});
</script>

<style scoped>
.csb { display: flex; height: 100%; min-height: 0; overflow: hidden; }

/* 内容列：面板列（活动栏已收进顶部视图下拉） */
.csb-col { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }

/* 面板列顶部：视图切换下拉（替代原 42px 竖排活动栏） */
.csb-top {
  flex: 0 0 auto;
  padding: 6px 8px;
  border-bottom: var(--hairline) solid var(--color-border);
}
.csb-top :deep(.el-dropdown) { display: block; }
.csb-view-btn {
  display: flex; align-items: center; gap: 6px;
  width: 100%; height: var(--ctl-h-md);
  padding: 0 8px;
  border: none;
  border-radius: var(--radius-card);
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  cursor: pointer;
  text-align: left;
}
.csb-view-btn:hover { background: var(--color-surface-hover); }
.csb-view-btn:focus-visible { outline: var(--focus-ring); outline-offset: -1px; }
.csb-view-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.csb-view-arrow { color: var(--color-text-tertiary); flex-shrink: 0; }
.csb-dd-dot {
  margin-left: auto; width: 6px; height: 6px; border-radius: var(--radius-pill);
  background: var(--color-primary);
}

.csb-panel { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
.csb-panel > * { flex: 1; min-height: 0; }
.csb-git { display: flex; flex-direction: column; overflow: hidden; }

/* 插件列表面板 */
.csb-plugin-list { display: flex; flex-direction: column; overflow: hidden; }
.plugin-list-header {
  padding: 10px 14px; font-size: 13px; font-weight: 600;
  color: var(--color-text-secondary, #6b6b66);
  border-bottom: 1px solid var(--glass-border, #e7e4dc);
}
.plugin-list-body { flex: 1; overflow-y: auto; padding: 8px; }
.plugin-card {
  display: flex; align-items: center; gap: 10px;
  padding: 10px; border-radius: 8px; cursor: pointer;
  transition: background 0.15s;
}
.plugin-card:hover { background: var(--glass-bg-hover, #eeebe3); }
.plugin-card-icon {
  width: 32px; height: 32px; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 16px; font-weight: 600;
  background: color-mix(in srgb, var(--color-primary, #c2410c) 15%, transparent);
  color: var(--color-primary, #c2410c);
}
.plugin-card-info { flex: 1; min-width: 0; }
.plugin-card-name { font-size: 14px; font-weight: 500; }
.plugin-card-desc { font-size: 12px; color: var(--color-text-secondary, #999); margin-top: 2px; }
.plugin-list-empty { padding: 20px; text-align: center; color: var(--color-text-secondary, #999); font-size: 13px; }

/* 插件弹窗 */
.plugin-dialog-body { height: 75vh; overflow: auto; }

/* git 差异对比弹窗 */
.csb-diff-body { min-height: 300px; max-height: 78vh; overflow: auto; }
</style>

<style>
/* 弹窗全局样式（非 scoped，el-dialog 渲染在 body 上） */
.plugin-dialog .el-dialog__body { padding: 0; }
/* 视图下拉菜单（popper 挂在 body，scoped 无效） */
.csb-view-menu .el-dropdown-menu__item { display: flex; align-items: center; gap: 8px; font-size: var(--font-size-sm); }
.csb-view-menu .el-dropdown-menu__item.is-on { color: var(--color-primary); font-weight: 600; }
</style>
