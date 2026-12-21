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
      hint-storage-key="yz:form-switch:coach:v1"
      @update:model-value="pick"
    />
    <span class="sr-only" aria-live="polite">{{ liveMessage }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  activeMode,
  formOf,
  hasDualForms,
  setForm,
  setMode,
  type AppMode,
  type ModeForm,
} from '../../stores/mode';
import { modeKeyOfRoute } from '../../utils/modeWindow';
import FormStackSwitch from './FormStackSwitch.vue';

const router = useRouter();
const route = useRoute();

const currentMode = computed<AppMode>(() => {
  if (route.path === '/office') return 'office';
  const routeMode = modeKeyOfRoute(route.path) as AppMode | null;
  return routeMode && routeMode !== 'office' ? routeMode : activeMode.value;
});

// 浏览器、资讯、设置等独立页面不属于工作台；它们不会改变 activeMode，
// 若继续按上一次模式渲染，形态切换就会出现在没有作用的位置。
const isWorkbenchRoute = computed(
  () => route.path === '/office' || modeKeyOfRoute(route.path) !== null,
);

const supported = computed(
  () => isWorkbenchRoute.value && hasDualForms(currentMode.value),
);

const currentForm = computed<ModeForm>(() => formOf(currentMode.value));
const liveMessage = ref('');

async function pick(next: ModeForm): Promise<void> {
  if (next === currentForm.value) return;
  const mode = currentMode.value;
  liveMessage.value = `已切换到${next === 'review' ? '审查' : '工作'}形态`;

  if (mode === 'office') {
    if (activeMode.value !== 'office') setMode('office');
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
  gap: 2px;
  height: 28px;
  -webkit-app-region: no-drag;
  pointer-events: auto;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 900px), (hover: none) {
  .workspace-lead-switch {
    height: 44px;
  }
}
</style>
