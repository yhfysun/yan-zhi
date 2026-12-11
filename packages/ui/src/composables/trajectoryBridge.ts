import { computed, ref, watch } from 'vue';
import { useChatStore } from '../stores/chat';

export type TrajTab = 'chat' | 'traj';

/**
 * 会话轨迹的共享接线（2026-12-11）。
 *
 * 为什么要抽出来：轨迹同时有两个宿主 —— 桌面聊天页的内嵌「对话 | 轨迹」页签，
 * 以及移动端顶栏的全屏抽屉。实时刷新信号、流式半截正文这些接线如果两边各写一份，
 * 必然会漂移（历史上“顶栏入口被做成无文字小图标导致用户找不到”就是同类问题）。
 * 这里做模块级单例，两边读同一份状态。
 */
export const trajTab = ref<TrajTab>('chat');
/** 移动端全屏抽屉开关（桌面走内嵌页签，不用抽屉） */
export const trajDrawerOpen = ref(false);
/** 事件式刷新信号：新消息进 store / 任务结束 → 自增，驱动 TrajectoryView 重新拉取（替代固定轮询） */
export const trajTick = ref(0);

let bound = false;
function bindOnce() {
  if (bound) return;
  bound = true;
  const store = useChatStore() as any;
  const active = () => trajTab.value === 'traj' || trajDrawerOpen.value;
  store.onTaskFinished?.((cid: string) => { if (cid === store.currentConvId) trajTick.value++; });
  watch(() => store.messagesByConv?.[store.currentConvId]?.length ?? 0, () => { if (active()) trajTick.value++; });
  // 切换 / 新建会话时回到「对话」页签，别把上一条会话的轨迹留在屏幕上
  watch(() => store.currentConvId, () => { trajTab.value = 'chat'; });
}

export function useTrajectoryBridge() {
  bindOnce();
  const store = useChatStore() as any;
  const convId = computed<string>(() => store.currentConvId || '');
  const live = computed<boolean>(() => !!store.streaming);
  /** 流式半截正文：任务运行中把当前会话最后一条助手消息的实时正文喂给轨迹视图，显示“正在输出…” */
  const streamingText = computed<string>(() => {
    if (!store.streaming) return '';
    const arr = store.messagesByConv?.[store.currentConvId] || [];
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i].role === 'assistant') return arr[i].content || '';
    return '';
  });
  return { store, convId, live, streamingText, trajTab, trajDrawerOpen, trajTick };
}
