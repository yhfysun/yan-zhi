import { defineStore } from 'pinia';
import { reactive, ref } from 'vue';

/**
 * 应用级浏览器运行时的可视区域。
 *
 * `<webview>` 必须挂在 App 根层才能跨菜单保活；聊天右栏只提供一块占位区域，
 * 由这里把占位矩形的屏幕坐标同步给根层宿主。visible=false 时宿主仍在 DOM 中，
 * 只是透明、禁用指针事件 —— 不能用 display:none/visibility:hidden，否则 guest
 * 会停止合成，正在执行的自动化动作会失去页面上下文。
 */
export const useBrowserRuntimeStore = defineStore('browser-runtime', () => {
  const visible = ref(false);
  const rect = reactive({ left: 0, top: 0, width: 0, height: 0 });

  function showFor(el: HTMLElement | null | undefined) {
    if (!el) {
      visible.value = false;
      return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      visible.value = false;
      return false;
    }
    rect.left = Math.round(r.left);
    rect.top = Math.round(r.top);
    rect.width = Math.round(r.width);
    rect.height = Math.round(r.height);
    visible.value = true;
    return true;
  }

  function hide() {
    visible.value = false;
  }

  return { visible, rect, showFor, hide };
});
