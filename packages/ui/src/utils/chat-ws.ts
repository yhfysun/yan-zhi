// 聊天主链路 WebSocket 客户端（2026-10-20，SSE→WS 迁移）。
//
// ★ 单一长连接 + 请求/应答关联 + 事件分发。取代聊天主链路的「每任务一条 SSE 流」：
//   - create_task / subscribe_task / inject / tool_result / abort / pause / resume 走 `request`；
//   - 任务/会话事件经 `onTaskEvent` / `onConvEvent` 回调（与 SSE 的 event 结构一致，复用同一套事件 switch）。
//
// ★ 断线重连：指数退避（1s→15s）。重连后**必须重新订阅**（subscribe_task 的 since 由调用方按
//   taskEventCounts 传入），本模块不记忆订阅 —— 订阅生命周期由 store 管，这里只管传输。

import { API_BASE, getToken } from '../api/client';

type TaskEventCb = (taskId: string, event: any) => void;
type ConvEventCb = (conversationId: string, event: any) => void;

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  /** 请求是否已经真正发到某条连接上。未发出的请求跨断线保留，等下次 open 再发。 */
  sent: boolean;
  timer?: ReturnType<typeof setTimeout>;
  onOpen?: () => void;
}

let ws: WebSocket | null = null;
let msgSeq = 0;
let manualClose = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelay = 1000;

// ★★★ 心跳与半开连接探测（2026-10-26 用户实报「任务发出去后没了」）：
//   症状：后端重启后点发送，界面静默 30 秒才报「WS 请求超时: create_task」，
//     用户消息既不落库也不显示，连「调用失败」提示都写不进会话（addMessage 同样走 WS）。
//   根因：TCP **半开连接** —— 后端进程已死/已重启，而浏览器端 `socket.readyState`
//     仍是 OPEN。`send()` 不报错、消息石沉大海，`ensureSocket()` 只看 readyState
//     就复用了这条死连接。WebSocket 协议层没有自动保活，不主动探活就无从得知。
//   ⇒ 定时 ping + 无入站超时判定：把「连接还活着」从假设变成可观测量。
//     超时即 close，交给既有的 onclose → 指数退避重连。
const HEARTBEAT_INTERVAL_MS = 15_000;
/** 超过这个时长没有任何入站消息（含 pong）即判定连接已死 */
const HEARTBEAT_DEAD_MS = 35_000;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let lastInboundAt = 0;

function stopHeartbeat(): void {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
}

const pending = new Map<string, PendingRequest>();
const taskEventCbs = new Set<TaskEventCb>();
const convEventCbs = new Set<ConvEventCb>();
const closeCbs = new Set<() => void>();
/** 连接建立通知（供「等连接恢复再重发」这类一次性等待使用，见 waitForChatWsOpen） */
const openCbs = new Set<() => void>();

/** ws:// 地址：API_BASE 形如 http(s)://host[:port]/api，去掉 /api 换 ws 协议再挂 /ws/chat */
function wsUrl(): string {
  const base = API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`;
  const origin = base.replace(/\/api\/?$/, '');
  const url = origin.replace(/^http/, 'ws') + '/ws/chat';
  // ★ multi 多用户模式（2026-11-02 实报「WS 订阅无限重试」）：浏览器 WS 带不了 Authorization 头，
  //   服务端 wsUpgradeAuthorized 只认 header 或 ?token=；漏掉 token 时非回环连接会被全部拒绝。
  const token = getToken();
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
}

export function chatWsUrl(): string {
  return wsUrl();
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(): void {
  if (manualClose || reconnectTimer || ws) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(reconnectDelay * 2, 15000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function removePending(id: string): PendingRequest | null {
  const p = pending.get(id);
  if (!p) return null;
  pending.delete(id);
  if (p.timer) clearTimeout(p.timer);
  if (p.onOpen) openCbs.delete(p.onOpen);
  return p;
}

/** 断线只拒绝已经发出的请求；还没发出去的请求继续排队，等重连后发送。 */
function rejectSentPending(): void {
  for (const [id, p] of [...pending]) {
    if (!p.sent) continue;
    removePending(id);
    p.reject(new Error('WS 已断开'));
  }
}

function connect(): void {
  manualClose = false;
  clearReconnectTimer();
  // 任何调用方都不能在旧连接仍 OPEN/CONNECTING 时再造一条；否则旧 socket 会失去引用
  // 但保持打开，既占内存又会持续派发消息。
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  let sock: WebSocket;
  try {
    sock = new WebSocket(wsUrl());
  } catch {
    ws = null;
    scheduleReconnect();
    return;
  }
  ws = sock;

  sock.onopen = () => {
    if (sock !== ws) return;
    reconnectDelay = 1000;
    lastInboundAt = Date.now();
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      // 连接已被替换（重连换了新 socket）→ 旧计时器自行退出，不误判新连接
      if (sock !== ws || sock.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastInboundAt > HEARTBEAT_DEAD_MS) {
        // 半开：对端早就不在了。close 触发 onclose → 按退避重连，下一次发送走新连接
        try { sock.close(); } catch { /* onclose 兜底 */ }
        return;
      }
      try { sock.send(JSON.stringify({ type: 'ping' })); } catch { /* onclose 兜底 */ }
    }, HEARTBEAT_INTERVAL_MS);
    for (const cb of [...openCbs]) {
      if (sock !== ws) break;
      try { cb(); } catch { /* 单个回调异常不影响其余 */ }
    }
  };
  sock.onerror = () => { /* onclose 兜底 */ };

  sock.onmessage = (ev) => {
    if (sock !== ws) return;
    lastInboundAt = Date.now();
    let msg: any;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg && typeof msg.id === 'string' && pending.has(msg.id)) {
      const p = removePending(msg.id)!;
      if (msg.type === 'error') p.reject(new Error(msg.error || 'WS 请求失败'));
      else p.resolve(msg);
      return;
    }
    if (msg?.type === 'task_event' && msg.event) {
      for (const cb of [...taskEventCbs]) { try { cb(msg.taskId, msg.event); } catch { /* 单个回调异常不影响其余 */ } }
      return;
    }
    if (msg?.type === 'conv_event' && msg.event) {
      for (const cb of [...convEventCbs]) { try { cb(msg.conversationId, msg.event); } catch { /* 同上 */ } }
    }
  };

  sock.onclose = () => {
    // 旧 socket 的迟到 onclose 不能清掉当前连接/订阅，否则会把新连接一起弄丢。
    if (sock !== ws) return;
    ws = null;
    stopHeartbeat();
    rejectSentPending();
    // ★ 必须先登记退避定时器，再通知业务层：回调里若立即发起 request/subscribe，
    //   ensureSocket 会看到「正在退避」并排队，而不是抢建第二条连接与定时器互相顶替。
    scheduleReconnect();
    for (const cb of [...closeCbs]) { try { cb(); } catch { /* 单个回调异常不影响其余 */ } }
  };
}

function ensureSocket(): WebSocket | null {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return ws;
  // 退避期间只返回 null 让调用方排队；连接只由退避定时器或首次建连拉起。
  if (!ws && !reconnectTimer) connect();
  return ws;
}

/** 单向发送（不等待应答） */
export function sendChatWs(type: string, payload: Record<string, unknown> = {}): void {
  const frame = JSON.stringify({ type, ...payload });
  const sendNow = (): boolean => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try { ws.send(frame); } catch { /* onclose 兜底 */ }
    return true;
  };
  if (sendNow()) return;

  let done = false;
  let expireTimer: ReturnType<typeof setTimeout> | null = null;
  const onOpen = () => {
    if (done) return;
    done = true;
    if (expireTimer) clearTimeout(expireTimer);
    openCbs.delete(onOpen);
    sendNow();
  };
  openCbs.add(onOpen);
  expireTimer = setTimeout(() => {
    done = true;
    openCbs.delete(onOpen);
  }, 60_000);
  ensureSocket();
  if (ws?.readyState === WebSocket.OPEN) onOpen();
}

/** 请求/应答：返回 Promise，resolve 服务端 `ok` 帧（含 data），reject `error` 帧 */
export function requestChatWs<T = any>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = `c${++msgSeq}`;
    const frame = JSON.stringify({ id, type, ...payload });
    const entry: PendingRequest = { resolve, reject, sent: false };
    const fire = () => {
      const sock = ws;
      if (!sock || sock.readyState !== WebSocket.OPEN) return;
      openCbs.delete(fire);
      entry.sent = true;
      try {
        sock.send(frame);
      } catch (e) {
        const p = removePending(id);
        p?.reject(e instanceof Error ? e : new Error('WS 发送失败'));
        try { sock.close(); } catch { /* onclose 兜底 */ }
      }
    };
    entry.onOpen = fire;
    pending.set(id, entry);

    ensureSocket();
    if (ws?.readyState === WebSocket.OPEN) fire();
    else openCbs.add(fire);

    entry.timer = setTimeout(() => {
      if (!pending.has(id)) return;
      const wasSent = entry.sent;
      removePending(id);
      reject(new Error(`WS 请求超时: ${type}`));
      // ★ 超时即视为连接可能已半开（心跳最多 35s 才发现，用户可能正好落在这个窗口里）：
      //   主动关闭触发重连，避免用户重试时又对着同一条死连接等满 30 秒。
      if (wasSent && ws && ws.readyState === WebSocket.OPEN) {
        try { ws.close(); } catch { /* onclose 兜底 */ }
      }
    }, 30000);
  });
}

/** 订阅任务事件，返回退订函数（重连后需调用方重新订阅） */
export function onTaskEvent(cb: TaskEventCb): () => void {
  taskEventCbs.add(cb);
  ensureSocket();
  return () => { taskEventCbs.delete(cb); };
}

/** 订阅会话事件，返回退订函数 */
export function onConvEvent(cb: ConvEventCb): () => void {
  convEventCbs.add(cb);
  ensureSocket();
  return () => { convEventCbs.delete(cb); };
}

export function closeChatWs(): void {
  manualClose = true;
  stopHeartbeat();
  clearReconnectTimer();
  const sock = ws;
  ws = null;
  for (const id of [...pending.keys()]) {
    const p = removePending(id);
    p?.reject(new Error('WS 已关闭'));
  }
  try { sock?.close(); } catch { /* 已断开 */ }
}

export function isChatWsOpen(): boolean {
  return !!ws && ws.readyState === WebSocket.OPEN;
}

/**
 * 等连接重新可用（已连上则立即 resolve，否则等到下次 onopen 或超时）。
 *
 * ★ 用途（2026-10-26）：发送恰好撞上后端重启时，`create_task` 被拒成 `WS 已断开`，
 *   而重连是**指数退避**（1s→15s）。立刻重发只会又落在"还没连上"的窗口里 ——
 *   必须先等新连接真的 OPEN，再由调用方重发。
 * ★ 这里**只等、不主动 connect**：连接由本模块的退避重连负责拉起，
 *   否则会和退避定时器各开一条 socket 互相顶替。
 */
export function waitForChatWsOpen(timeoutMs: number): Promise<boolean> {
  if (isChatWsOpen()) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean) => {
      if (timer) { clearTimeout(timer); timer = null; }
      openCbs.delete(onOpen);
      resolve(ok);
    };
    const onOpen = () => finish(true);
    openCbs.add(onOpen);
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

/**
 * 订阅「连接断开」通知，返回退订函数。
 *
 * ★ 断开意味着**服务端所有订阅已随连接释放**（server 端 close 时统一清 subs），
 *   需要续传的调用方（chat store 的任务/会话订阅）在此挂回调做重订。
 *   socket 本身的重连仍由本模块负责（指数退避），两层互不替代：
 *   这里只负责「断了这个事实」，重订由业务层按 since 游标发起。
 */
export function onChatWsClose(cb: () => void): () => void {
  closeCbs.add(cb);
  return () => { closeCbs.delete(cb); };
}
