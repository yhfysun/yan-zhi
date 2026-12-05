<template>
  <div
    v-if="supported"
    class="workspace-lead-switch"
    role="group"
    aria-label="工作方式"
  >
    <button
      type="button"
      class="workspace-lead-option"
      :class="{ active: currentLead === 'ai' }"
      :aria-pressed="currentLead === 'ai'"
      aria-label="AI 协作"
      title="AI 协作：由智能体推进任务"
      @click="pick('ai')"
    >
      <Sparkles :size="15" />
      <span>AI 协作</span>
    </button>
    <button
      type="button"
      class="workspace-lead-option"
      :class="{ active: currentLead === 'human' }"
      :aria-pressed="currentLead === 'human'"
      aria-label="人工工作台"
      :title="humanHint"
      @click="pick('human')"
    >
      <UserRound :size="15" />
      <span>{{ humanLabel }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Sparkles, UserRound } from 'lucide-vue-next';
import {
  activeMode,
  leadOf,
  setLead,
  setMode,
  type AppMode,
  type LeadMode,
} from '../../stores/mode';
import { officePanel, setOfficePanel } from '../../stores/officeWorkbench';
import { modeKeyOfRoute } from '../../utils/modeWindow';

const router = useRouter();
const route = useRoute();

// game-studio 是运行时插件模式（不在 BaseMode 联合里），但它在 mode.ts 的 DEFAULT_LEAD 里
// 有 'human' 默认值、也有 setLead 语义 —— 漏在这里就等于「工作室只有一个模式」。
const SUPPORTED = new Set<AppMode>(['office', 'dev', 'ops', 'sec', 'wf', 'rpa', 'clip', 'director', 'design-studio', 'novel', 'shop', 'learning', 'career', 'game-studio']);
const currentMode = computed<AppMode>(() => {
  const routeMode = modeKeyOfRoute(route.path) as AppMode | null;
  return routeMode && routeMode !== 'office' ? routeMode : activeMode.value;
});
// 浏览器、资讯、设置等独立页面不属于工作台；它们不会改变 activeMode，
// 若继续按上一次模式渲染，AI/人工切换就会出现在没有作用的位置。
const isWorkbenchRoute = computed(
  () => route.path === '/office' || modeKeyOfRoute(route.path) !== null,
);
const supported = computed(
  () => isWorkbenchRoute.value && SUPPORTED.has(currentMode.value),
);
const currentLead = computed<LeadMode>(() => (
  currentMode.value === 'office'
    ? (officePanel.value === 'manual' ? 'human' : 'ai')
    : leadOf(currentMode.value)
));
const humanLabel = computed(() => {
  if (currentMode.value === 'dev') return '编辑';
  if (currentMode.value === 'wf') return '运行';
  if (currentMode.value === 'rpa') return '脚本';
  if (currentMode.value === 'clip') return '时间轴';
  if (currentMode.value === 'director') return '导演台';
  if (currentMode.value === 'design-studio') return '设计台';
  if (currentMode.value === 'novel') return '写作台';
  if (currentMode.value === 'shop') return '工作台';
  if (currentMode.value === 'learning') return '学习台';
  if (currentMode.value === 'career') return '求职台';
  if (currentMode.value === 'game-studio') return '制作';
  if (currentMode.value === 'ops' || currentMode.value === 'sec') return '控制台';
  return '人工';
});
const humanHint = computed(() => {
  if (currentMode.value === 'office') return '人工：直接编辑本机文件';
  if (currentMode.value === 'dev') return '人工：进入编辑器工作台';
  if (currentMode.value === 'clip') return '人工：进入时间轴工作台';
  if (currentMode.value === 'director') return '人工：进入作品库 / 分镜 / 3D 演播台';
  if (currentMode.value === 'design-studio') return '人工：进入空间 / 室内 / 结构 / 机械设计工作台';
  if (currentMode.value === 'novel') return '人工：进入小说作品库与章节写作台';
  if (currentMode.value === 'shop') return '人工：进入店铺运营工作台';
  if (currentMode.value === 'wf') return '人工：进入工作流运行台';
  if (currentMode.value === 'rpa') return '人工：进入自动化脚本工作台';
  if (currentMode.value === 'learning') return '人工：进入学习台';
  if (currentMode.value === 'career') return '人工：进入岗位漏斗与定制简历工作台';
  if (currentMode.value === 'game-studio') return '人工：进入游戏工作室（工程库 / 编辑器）';
  return '人工：进入命令与监控工作台';
});

async function pick(next: LeadMode): Promise<void> {
  if (next === currentLead.value) return;
  const mode = currentMode.value;
  if (mode === 'office') {
    setOfficePanel(next === 'human' ? 'manual' : 'ai');
    await router.push(next === 'human' ? '/office' : '/chat');
    return;
  }
  // 防止插件路由已进入、activeMode 还停留在 office 时把 lead 写错模式。
  if (activeMode.value !== mode) setMode(mode);
  // ★ 只写 lead，不导航：小说工作室的 AI/人工是同一页面的两种排布（书稿居中 vs 会话居中），
  //   推路由会把页面推走、回到写作台又强制 human → 实测「页面内切不了」。
  setLead(mode, next);
}
</script>

<style scoped>
.workspace-lead-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  padding: 2px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--el-fill-color) 72%, transparent);
  -webkit-app-region: no-drag;
  pointer-events: auto;
}

.workspace-lead-option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 66px;
  height: 24px;
  gap: 5px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  transition: color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}

.workspace-lead-option:hover {
  color: var(--color-text);
  background: color-mix(in srgb, var(--el-bg-color) 78%, transparent);
}

.workspace-lead-option.active {
  color: var(--color-primary);
  background: var(--el-bg-color);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--color-text) 12%, transparent);
}

.workspace-lead-option:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 55%, transparent);
  outline-offset: 1px;
}

@media (max-width: 900px), (hover: none) {
  .workspace-lead-switch {
    height: 56px;
    padding: 3px;
    border-radius: 12px;
  }

  .workspace-lead-option {
    width: auto;
    min-width: 76px;
    height: 48px;
    padding: 0 12px;
    border-radius: 9px;
  }

}
</style>
