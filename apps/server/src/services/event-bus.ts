/**
 * 进程内事件总线（2026-12-15 §4.4）：给 Agent 提供"被外部事件唤醒"的骨架。
 *
 * 现状：Agent 只能被「用户消息 / 定时 cron / IM 命令」触发。本总线补一个通用出站/订阅面：
 * 入站 webhook（routes/hooks）与内部生产者 emit 事件，消费者（goal runner 等）on 订阅。
 *
 * ★ 刻意保持极小、零依赖、进程内、纯函数式订阅（可单测）；跨进程投递不在本轮（那是 P2 外置队列）。
 */

export type BusHandler = (payload: unknown, meta: { type: string; at: number }) => void | Promise<void>;

const listeners = new Map<string, Set<BusHandler>>();
const anyListeners = new Set<BusHandler>();

/** 订阅某事件类型（或 '*' 订阅全部）；返回取消订阅函数。 */
export function on(type: string, handler: BusHandler): () => void {
  const bucket = type === '*' ? anyListeners : (listeners.get(type) ?? new Set());
  bucket.add(handler);
  if (type !== '*') listeners.set(type, bucket);
  return () => { (type === '*' ? anyListeners : listeners.get(type))?.delete(handler); };
}

/**
 * 发布事件。**绝不影响主链路**：handler 异常吞掉；返回被投递的监听者数量。
 * 调用方不应 await 这个结果去做业务判断。
 */
export function emit(type: string, payload?: unknown, meta?: { at?: number }): number {
  const m = { type, at: meta?.at ?? Date.now() };
  let n = 0;
  const bucket = listeners.get(type);
  if (bucket) for (const h of bucket) { n++; try { void h(payload, m); } catch { /* ignore */ } }
  for (const h of anyListeners) { n++; try { void h(payload, m); } catch { /* ignore */ } }
  return n;
}

/** 仅测试用：清空所有订阅。 */
export function __resetBus(): void {
  listeners.clear();
  anyListeners.clear();
}
