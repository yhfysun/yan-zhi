<template>
  <!-- 桌面端本地根组件：自定义标题栏 + 共享应用外壳 -->
  <div class="desktop-root" :data-shell="shellActive ? 'v2' : 'legacy'">
    <!--
      bare 路由（独立子窗口视图，如 /diff-window）不渲染 WebTopBar：
      子窗口自己画标题栏（含拖拽区与窗口控制），再叠一条应用标题栏就会出现
      「两条标题栏 / 窗口里还有一整套应用导航」的错位。
      注意主窗口自己的标题栏不受影响（只有 bare 路由才跳过）。
    -->
    <WebTopBar v-if="!isBareRoute" :auth-mode="isAuthRoute" />
    <div class="desktop-body" :data-shell="shellActive ? 'v2' : 'legacy'">
      <AppRail
        v-if="showRail"
        :active-route="route.path"
        :active-mode="activeMode"
        @navigate="railNavigate"
        @pack-click="railPackClick"
        @mode-click="railModeClick"
      />
      <SharedApp />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
// 自定义标题栏（窗口控制 + 顶部横排菜单），desktop 与 web 共用同一份
import WebTopBar from '@yan-zhi/ui/components/WebTopBar.vue';
// 共享应用外壳（web/mobile/desktop 三端共用）
import SharedApp from '@yan-zhi/ui/App.vue';

const route = useRoute();
const router = useRouter();
// ===== App Shell v2（应用全面重构总方案 §三，批次 2，2027-01-02）=====
// Rail 图标轨：桌面端左侧 56px 导航（一级入口 + 4 场景包 hover 面板 + 设置）。
// 灰度回退：localStorage['yz-shell-v2'] === '0' 时回到 legacy 顶栏布局。
// 模式路由一律来自 scene-packs 真相源（generated/build-modes 派生），不另写 mode 判断。
import AppRail from '@yan-zhi/ui/components/shell/AppRail.vue';
import { SCENE_PACKS } from '@yan-zhi/ui/utils/scene-packs';
import { navLayout } from '@yan-zhi/ui/utils/nav-layout';
import { activeMode, setMode } from '@yan-zhi/ui/stores/mode';
import { ref as _vueRef } from 'vue';

const shellV2 = _vueRef(localStorage.getItem('yz-shell-v2') !== '0');
window.addEventListener('yz-shell-v2-change', (e) => { shellV2.value = (e as CustomEvent<string>).detail !== '0'; });
const shellActive = computed(() => shellV2.value && !isBareRoute.value && !isAuthRoute.value);
const showRail = computed(() => shellActive.value && navLayout.value.showRail);
function railNavigate(route: string) {
  void router.push(route);
}
function railModeClick(modeKey: string, route: string) {
  // 必须先切 activeMode：路由守卫「模式记忆」会把 /chat 回弹到当前模式工作台
  setMode(modeKey as Parameters<typeof setMode>[0]);
  void router.push(route);
}
function railPackClick(packKey: string) {
  const first = SCENE_PACKS.find((p) => p.key === packKey)?.modes[0];
  if (!first) return;
  setMode(first.key as Parameters<typeof setMode>[0]);
  void router.push(first.route);
}

/** 独立窗口视图：不套应用标题栏（与 packages/ui / apps/web 同一判定口径） */
const isBareRoute = computed(() => route.meta?.bare === true);
/** 登录/初始化页只保留拖拽区与窗口控制按钮，不显示应用菜单。 */
const isAuthRoute = computed(() => route.name === 'login' || route.name === 'setup');
const authWindowCompact = ref(false);

watch(isAuthRoute, async (enabled) => {
  let compact = false;
  try {
    compact = enabled && (await (window as any).electronAPI?.setAuthWindowMode?.(true)) === true;
    if (!enabled) await (window as any).electronAPI?.setAuthWindowMode?.(false);
  } catch { /* 非桌面端或主进程尚未就绪 */ }
  // 路由快速切换时只接受当前状态对应的结果。
  if (isAuthRoute.value !== enabled) return;
  authWindowCompact.value = compact;
  document.documentElement.classList.toggle('yz-auth-window-compact', compact);
}, { immediate: true });

onBeforeUnmount(() => {
  document.documentElement.classList.remove('yz-auth-window-compact');
});
</script>

<style>
/* 根容器：纵向铺满整屏，应用标题栏 + 主体自适应填充 */
.desktop-root {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 主体区域：吃掉剩余高度，内部共享 .app-shell 以 height:100% 填满 */
.desktop-body {
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: row;
}

/* Rail 在前、SharedApp 占满剩余宽度；SharedApp 内部 .app-shell 已按 flex:1 铺满 */
.desktop-body > :not(.yz-rail) {
  flex: 1 1 0;
  min-width: 0;
}

/* 笔记沉浸态整窗化：由 Notes.vue 在 html 上打标，退出即恢复。 */
html.yz-notes-immersive .title-bar {
  display: none !important;
}

/* 学习沉浸态整窗化：由 LearningV2 在 html 上打标，退出即恢复。 */
html.yz-learning-study .title-bar {
  display: none !important;
}

/* v2 壳（AppRail + 主画布）：模式下拉由 Rail 场景包接管，顶栏去掉重复的横排下拉 */
.desktop-root[data-shell="v2"] .titlebar-mode-switcher {
  display: none;
}
</style>
