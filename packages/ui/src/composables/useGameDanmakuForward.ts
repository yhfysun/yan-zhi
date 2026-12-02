/**
 * 游戏工作室 · 直播弹幕转发（宿主 → 游戏 iframe）。
 *
 * 复用直播那条弹幕通道（GET /live/danmaku?since=N 轮询），把每个事件清洗后
 * postMessage 给预览 iframe：
 *   { source: 'yz-danmaku', kind, user, text, giftId?, giftName?, value?, count?, at }
 *
 * 设计要点（与 danmaku-integration-plan 一致）：
 * - 只走轮询，不接平台直连：谁把弹幕送进来（平台桥/手动模拟）本项目不关心；
 * - 只传给 iframe，宿主数据不出隔离边界；
 * - 礼物金额只传数值，昵称/文本截断，避免超长弹幕拖垮游戏渲染；
 * - 直播源未连接 / 请求失败 → 静默，不影响游戏本身。
 */
import { onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { api } from '../api/client';

export interface ForwardedDanmaku {
  kind: 'comment' | 'gift' | 'follow';
  user: string;
  text: string;
  giftId?: string;
  giftName?: string;
  value?: number;
  count?: number;
  at: number;
}

export const DANMAKU_USER_MAX = 24;
export const DANMAKU_TEXT_MAX = 120;

/** 昵称/文本截断 + kind 归一；空文本的纯礼物也允许通过（礼物没有文字很正常） */
export function normalizeForwardEvent(raw: Record<string, unknown>, now = Date.now()): ForwardedDanmaku | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawKind = String(raw.kind ?? raw.type ?? 'comment');
  const kind: ForwardedDanmaku['kind'] = rawKind === 'gift' ? 'gift' : rawKind === 'follow' ? 'follow' : 'comment';
  const user = String(raw.user ?? raw.from ?? 'anonymous').slice(0, DANMAKU_USER_MAX);
  // 压缩连续空白后再截断：纯空白评论等于没有内容，不该占游戏的一条事件
  const text = String(raw.text ?? raw.content ?? '').replace(/\s+/g, ' ').trim().slice(0, DANMAKU_TEXT_MAX);
  if (!text.trim() && kind === 'comment') return null;
  const ev: ForwardedDanmaku = { kind, user, text, at: Number(raw.at) || now };
  if (kind === 'gift') {
    ev.giftId = String(raw.giftId ?? raw.gift_id ?? raw.action ?? '').slice(0, 32);
    ev.giftName = String(raw.giftName ?? raw.gift_name ?? '').slice(0, 24);
    ev.value = Number(raw.value ?? raw.coins ?? 0) || 0;
    ev.count = Number(raw.count ?? 1) || 1;
  }
  return ev;
}

export interface UseGameDanmakuForwardOptions {
  /** 目标 iframe（拿到 contentWindow 后投递） */
  target: Ref<HTMLIFrameElement | null | undefined>;
  enabled: Ref<boolean>;
  intervalMs?: number;
}

export function useGameDanmakuForward(opts: UseGameDanmakuForwardOptions) {
  const sent = ref(0);
  const ready = ref(false);
  let timer = 0;
  let since = 0;
  let polling = false;

  function post(ev: ForwardedDanmaku): boolean {
    const win = opts.target.value?.contentWindow;
    if (!win) return false;
    try {
      win.postMessage({ source: 'yz-danmaku', ...ev }, '*');
      sent.value += 1;
      return true;
    } catch {
      return false;
    }
  }

  /** 游戏侧桥就绪（iframe 内的 danmaku-bridge.js 上报） */
  function onMessage(event: MessageEvent): void {
    const data = event.data as { source?: string } | null;
    if (data?.source === 'yz-danmaku-ready' && event.source === opts.target.value?.contentWindow) {
      ready.value = true;
    }
  }

  async function tick(): Promise<void> {
    if (polling || !opts.enabled.value) return;
    polling = true;
    try {
      const r = await api.get<any>(`/live/danmaku?since=${since}`);
      const data = (r as any)?.data ?? r;
      const last = Number(data?.lastSeq);
      if (Number.isFinite(last) && last > since) since = last;
      const items = Array.isArray(data?.items) ? data.items : [];
      for (const item of items) {
        const ev = normalizeForwardEvent(item as Record<string, unknown>);
        if (ev) post(ev);
      }
    } catch {
      // 直播源未开播 / 请求失败：静默，下一轮重试
    } finally {
      polling = false;
    }
  }

  /**
   * 对齐水位：开播前的存量弹幕不应一次性灌进游戏。
   * 拉一个不可能的 seq，只把 lastSeq 记下来。
   */
  async function seekToHead(): Promise<void> {
    try {
      const r = await api.get<any>(`/live/danmaku?since=${Number.MAX_SAFE_INTEGER - 1}`);
      const data = (r as any)?.data ?? r;
      const last = Number(data?.lastSeq);
      if (Number.isFinite(last)) since = last;
    } catch { /* 忽略 */ }
  }

  async function start(): Promise<void> {
    if (timer) return;
    await seekToHead();
    window.addEventListener('message', onMessage);
    timer = window.setInterval(() => { void tick(); }, opts.intervalMs ?? 1500);
  }

  function stop(): void {
    if (timer) { clearInterval(timer); timer = 0; }
    window.removeEventListener('message', onMessage);
    ready.value = false;
  }

  watch(opts.enabled, (on) => { if (on) void start(); else stop(); }, { immediate: false });
  onBeforeUnmount(stop);

  return { sent, ready, start, stop, pushLocal: post };
}
