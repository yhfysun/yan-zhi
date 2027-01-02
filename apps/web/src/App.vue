<!--
  Web 端本地根组件：顶部 WebTopBar + 共享应用外壳
  与 apps/desktop/src/App.vue 结构对称，区别仅是不挂载 BrowserView。

  bare 路由（如 /diff-window 独立窗口视图）不渲染 WebTopBar：
  那条路由的定位就是「整窗自绘标题栏」，再叠一条应用顶栏会变成
  「窗口里还有一整套应用导航」的错位；桌面端开独立窗口时同理。
-->
<template>
  <div class="web-root" :data-shell="shellActive ? 'v2' : 'legacy'">
    <WebTopBar v-if="!isBareRoute && !mobileShell && !isAuthRoute" />
    <div class="web-body" :data-shell="shellActive ? 'v2' : 'legacy'">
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
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import WebTopBar from '@yan-zhi/ui/components/WebTopBar.vue';
import SharedApp from '@yan-zhi/ui/App.vue';
import { useMobileShell } from '@yan-zhi/ui/composables/useMobileShell';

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
const shellActive = computed(() => shellV2.value && !mobileShell.value && !isBareRoute.value && !isAuthRoute.value);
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

/** 独立窗口视图：不套应用顶栏（与 packages/ui 的 App.vue 同一判定口径） */
const isBareRoute = computed(() => route.meta?.bare === true);
/** 企业登录/初始化页使用完整品牌页，不叠桌面端全局导航。 */
const isAuthRoute = computed(() => route.name === 'login' || route.name === 'setup');
/** Web 窄屏与 Capacitor 共用同一套移动壳；宽屏仍保留桌面 WebTopBar。 */
const mobileShell = useMobileShell();
</script>

<style>
/* 根容器：纵向铺满整屏，应用标题栏 + 主体自适应填充 */
.web-root {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 主体区域：吃掉剩余高度，内部共享 .app-shell 以 height:100% 填满 */
.web-body {
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: row;
}

/* Rail 在前、SharedApp 占满剩余宽度；SharedApp 内部 .app-shell 已按 flex:1 铺满 */
.web-body > :not(.yz-rail) {
  flex: 1 1 0;
  min-width: 0;
}

/* 学习态整窗化：学习面板打开时由 LearningV2 在 html 上打标，
   全局顶栏让位，整窗只显示学习内容（退出学习自动恢复）。 */
html.yz-learning-study .title-bar { display: none !important; }
/* 笔记沉浸态同样整窗化：编辑器自己提供返回与保存，不再叠全局导航。 */
html.yz-notes-immersive .title-bar { display: none !important; }
/* v2 壳（AppRail + 主画布）：模式下拉由 Rail 场景包接管，顶栏去掉重复的横排下拉 */
.web-root[data-shell="v2"] .titlebar-mode-switcher { display: none; }
</style>
