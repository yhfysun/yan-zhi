<!--
  WorkspaceModeSwitch.vue — 顶栏形态切换器（工作 / 审查）

  规范（2026-12-17）：
  - 模式（Mode）= 办公、开发等一级工作面；形态（Form）= 工作、审查两种协作阶段。
  - 顶栏只保留一个左右层叠图标切换器：不显示中文，hover/focus 才显示「工作 / 审查」。
  - 办公：工作 = /chat，审查 = /office；其余模式：只写形态，不导航、不重建会话。
  - 只有真正实现两种形态的模式才显示；单一形态模式不伪造切换入口。
-->
<template>
  <div
    v-if="supported"
    class="workspace-lead-switch"
    role="group"
    aria-label="形态切换"
  >
    <FormStackSwitch
      :model-value="currentForm"
      :mode="currentMode"
      @update:model-value="pick"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  activeMode,
  formOf,
  setForm,
  setMode,
  type AppMode,
  type ModeForm,
} from '../../stores/mode';
import { modeKeyOfRoute } from '../../utils/modeWindow';
import FormStackSwitch from './FormStackSwitch.vue';

const router = useRouter();
const route = useRoute();

// 目前只有真正实现「工作 / 审查」两形态的模式才显示切换器。
// live / embedded / visual-learning 及自定义视觉模式仍是单一形态，硬显示会写出无人消费的状态位。
// game-studio 是运行时插件模式（不在 BaseMode 联合里），但已有完整形态语义。
// learning 暂保留历史“学习台 / 教练”双状态；按审计方案 P1 改为学习台 + 陪学抽屉后再移除。
const SUPPORTED = new Set<AppMode>([
  'office', 'dev', 'ops', 'sec', 'wf', 'rpa', 'clip', 'director',
  'design-studio', 'novel', 'shop', 'learning', 'career', 'game-studio',
]);

const currentMode = computed<AppMode>(() => {
  const routeMode = modeKeyOfRoute(route.path) as AppMode | null;
  return routeMode && routeMode !== 'office' ? routeMode : activeMode.value;
});

// 浏览器、资讯、设置等独立页面不属于工作台；它们不会改变 activeMode，
// 若继续按上一次模式渲染，形态切换就会出现在没有作用的位置。
const isWorkbenchRoute = computed(
  () => route.path === '/office' || modeKeyOfRoute(route.path) !== null,
);

const supported = computed(
  () => isWorkbenchRoute.value && SUPPORTED.has(currentMode.value),
);

const currentForm = computed<ModeForm>(() => formOf(currentMode.value));

async function pick(next: ModeForm): Promise<void> {
  if (next === currentForm.value) return;
  const mode = currentMode.value;

  if (mode === 'office') {
    setForm('office', next);
    await router.push(next === 'review' ? '/office' : '/chat');
    return;
  }

  // 防止插件路由已进入、activeMode 还停留在 office 时把形态写错到别的模式。
  if (activeMode.value !== mode) setMode(mode);
  // ★ 只写形态，不导航：工作 / 审查是同一模式内的两种工作面，
  //   推路由会把页面推走、回到工作台又强制改回默认形态。
  setForm(mode, next);
}
</script>

<style scoped>
.workspace-lead-switch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  -webkit-app-region: no-drag;
  pointer-events: auto;
}

@media (max-width: 900px), (hover: none) {
  .workspace-lead-switch {
    height: 44px;
  }
}
</style>
