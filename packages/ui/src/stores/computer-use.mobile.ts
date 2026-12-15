import { defineStore } from 'pinia';

/**
 * 移动端 computer-use 构建替身。
 *
 * 手机无法控制桌面鼠标键盘；真正实现（API + 面板 + 会话状态机）由 Vite
 * 移动构建别名物理替换，避免把桌面控制插件打进 APK。
 */
export const useComputerUseStore = defineStore('computer-use-mobile', () => ({
  isPaused: (_convId?: string) => false,
  takePendingDraft: (_draftId?: string) => null,
  refreshingConversations: {} as Record<string, boolean>,
}));
