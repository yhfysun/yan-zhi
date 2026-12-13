import { computed, reactive, ref, watch } from 'vue';
import { useChatStore } from '../stores/chat';
import { api } from '../api/client';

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

/**
 * 轨迹汇总指标（供聊天页在「窗口最底部」渲染状态条）。
 *
 * 为什么不在 TrajectoryView 内部画：内嵌时视图是聊天列里的一个 flex 子项，
 * 它自己的底栏会落在**输入框上方**，成了页面中间的孤儿行（用户实反馈“放错位置了吧，
 * 应该是最下面的状态栏”）。DSH 是贴在窗口最底、输入框之下，所以把指标外提到这里，
 * 由聊天页决定渲染位置。
 */
export const trajSummary = reactive<{
  turns: number; steps: number; calls: number; toolCalls: number;
  totalTokens: number; tps: number; cacheHitPct: number | null; subAgents: number;
  // 对标 DSH 底部状态栏的三段详情
  modelMs: number; toolMs: number;
  promptTokens: number; completionTokens: number; cachedTokens: number;
  lastPromptTokens: number;
}>({
  turns: 0, steps: 0, calls: 0, toolCalls: 0, totalTokens: 0, tps: 0, cacheHitPct: null, subAgents: 0,
  modelMs: 0, toolMs: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, lastPromptTokens: 0,
});

export function setTrajSummary(s: Partial<typeof trajSummary>) {
  Object.assign(trajSummary, s);
}
export function clearTrajSummary() {
  Object.assign(trajSummary, {
    turns: 0, steps: 0, calls: 0, toolCalls: 0, totalTokens: 0, tps: 0, cacheHitPct: null, subAgents: 0,
    modelMs: 0, toolMs: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, lastPromptTokens: 0,
  });
}

/**
 * 拉取整会话汇总并写入 trajSummary —— 底部状态栏的唯一数据源。
 *
 * 为什么放在 bridge 而不是 TrajectoryView：状态栏要在「对话」「轨迹」两个页签都常驻
 * （对标 DSH：任何大模型任务都有轮/步/token/缓存命中）。而「对话」页签下并没有挂载
 * TrajectoryView，由视图来写指标就只能在轨迹态出现，且一卸载就被清空（用户反馈的
 * “只有轨迹才显示”“点了轨迹回不到对话态”）。改成 bridge 按当前会话主动拉，两个页签共用同一份、口径一致。
 */
let summarySeq = 0;
export async function refreshTrajSummary(convId?: string) {
  const store = useChatStore() as any;
  const id = convId ?? store.currentConvId;
  if (!id) { clearTrajSummary(); return; }
  const my = ++summarySeq;
  try {
    const r: any = await api.get(`/llm/trajectory/summary?conversationId=${encodeURIComponent(id)}`);
    if (my !== summarySeq) return; // 期间又切了会话，丢弃过期响应
    const s = r?.data?.summary;
    if (!s || !s.steps) { clearTrajSummary(); return; }
    const durMs = (s.firstAt && s.lastAt) ? (s.lastAt - s.firstAt) : 0;
    const tps = durMs > 1000 && s.completionTokens > 0 ? Math.round(s.completionTokens / (durMs / 1000)) : 0;
    const cacheHitPct = s.promptTokens ? Math.round((s.cachedTokens / s.promptTokens) * 100) : null;
    setTrajSummary({
      turns: s.turns || 0,
      steps: s.steps || 0,
      calls: s.calls || 0,
      toolCalls: s.toolCalls || 0,
      totalTokens: s.totalTokens || 0,
      tps,
      cacheHitPct,
      subAgents: s.subAgents || 0,
      modelMs: s.modelMs || 0,
      toolMs: s.toolMs || 0,
      promptTokens: s.promptTokens || 0,
      completionTokens: s.completionTokens || 0,
      cachedTokens: s.cachedTokens || 0,
      lastPromptTokens: s.lastPromptTokens || 0,
    });
  } catch {
    if (my === summarySeq) clearTrajSummary();
  }
}

let bound = false;
function bindOnce() {
  if (bound) return;
  bound = true;
  const store = useChatStore() as any;
  store.onTaskFinished?.((cid: string) => { if (cid === store.currentConvId) trajTick.value++; });
  // 新消息进 store → 自增。不再限定“轨迹态才自增”：底部状态栏要在对话态也随任务实时刷新；
  // 而重量级的 /trajectory 全量拉取只在 TrajectoryView 挂载（轨迹态）时才会响应 trajTick，互不影响。
  watch(() => store.messagesByConv?.[store.currentConvId]?.length ?? 0, () => { trajTick.value++; });
  // 切换 / 新建会话时回到「对话」页签，别把上一条会话的轨迹留在屏幕上
  watch(() => store.currentConvId, () => { trajTab.value = 'chat'; });
  // 底部状态栏常驻：进入会话即拉一次汇总，新消息 / 任务结束（trajTick 自增）时刷新
  watch(() => store.currentConvId, (id) => { void refreshTrajSummary(id); }, { immediate: true });
  watch(trajTick, () => { void refreshTrajSummary(); });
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
