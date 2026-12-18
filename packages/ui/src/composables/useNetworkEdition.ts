import { computed } from 'vue';
import { isElectron, isShellMode } from '../api/client';
import { useAuthStore } from '../stores/auth';

/**
 * 是否「网络版」产品形态（Web / 网络版桌面轻量壳 / 企业移动端）。
 *
 * 不能用 authRequired / authMode 判断：本地企业版同样以 multi 多用户模式运行。
 * 真正的边界是：
 * - 本地个人版不是网络版；
 * - 带本机内嵌后端的完整桌面版（本地企业版）不是网络版；
 * - 桌面轻量壳（isShellMode）、Web 与企业移动端是网络版。
 */
export function isNetworkEditionProduct(input: {
  isElectron: boolean;
  isShellMode: boolean;
  isPersonalEdition: boolean;
}): boolean {
  if (input.isPersonalEdition) return false;
  if (input.isElectron && !input.isShellMode) return false;
  return true;
}

export function useNetworkEdition() {
  const authStore = useAuthStore();
  const isNetworkEdition = computed(() => isNetworkEditionProduct({
    isElectron,
    isShellMode,
    isPersonalEdition: authStore.isPersonalEdition,
  }));
  return { isNetworkEdition };
}
