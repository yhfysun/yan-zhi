import { onBeforeUnmount, ref, type Ref } from 'vue';

export const CHAT_READING_WIDTH_STORAGE_KEY = 'yz_chat_reading_width';
export const CHAT_READING_WIDTH_DEFAULT = 760;
export const CHAT_READING_WIDTH_MIN = 560;
export const CHAT_READING_WIDTH_MAX = 1120;
export const CHAT_READING_EDGE_GAP = 24;

export type ChatReadingSide = 'left' | 'right';

export function clampChatReadingWidth(value: number, max = CHAT_READING_WIDTH_MAX): number {
  if (!Number.isFinite(value)) return CHAT_READING_WIDTH_DEFAULT;
  return Math.min(max, Math.max(CHAT_READING_WIDTH_MIN, Math.round(value)));
}

export function readStoredChatReadingWidth(storage?: Pick<Storage, 'getItem'>): number {
  try {
    const raw = storage?.getItem(CHAT_READING_WIDTH_STORAGE_KEY);
    if (raw == null || raw === '') return CHAT_READING_WIDTH_DEFAULT;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < CHAT_READING_WIDTH_MIN || parsed > CHAT_READING_WIDTH_MAX) {
      return CHAT_READING_WIDTH_DEFAULT;
    }
    return Math.round(parsed);
  } catch {
    return CHAT_READING_WIDTH_DEFAULT;
  }
}

export function chatReadingMaxForColumn(columnWidth: number): number {
  const available = Math.floor(columnWidth - CHAT_READING_EDGE_GAP * 2);
  return Math.max(
    CHAT_READING_WIDTH_MIN,
    Math.min(CHAT_READING_WIDTH_MAX, available),
  );
}

/**
 * 居中阅读列宽度：左右手柄镜像拖动（边缘移动 1px = 总宽度变化 2px）。
 * CSS 负责在窄容器里继续收拢，存储值保留用户偏好的最大宽度。
 */
export function useChatReadingWidth(columnRef: Ref<HTMLElement | null>) {
  const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
  const width = ref(readStoredChatReadingWidth(storage));
  const dragging = ref(false);
  const activeSide = ref<ChatReadingSide | null>(null);

  let startX = 0;
  let startWidth = width.value;
  let dragMax = CHAT_READING_WIDTH_MAX;
  let pointerId: number | null = null;
  let capturedTarget: HTMLElement | null = null;

  function maxForColumn(): number {
    return chatReadingMaxForColumn(columnRef.value?.clientWidth || CHAT_READING_WIDTH_MAX + CHAT_READING_EDGE_GAP * 2);
  }

  function persist(): void {
    try {
      storage?.setItem(CHAT_READING_WIDTH_STORAGE_KEY, String(width.value));
    } catch {
      // 无痕模式或存储空间不可用时，仅保留本次会话内的宽度。
    }
  }

  function applyWidth(next: number, max = maxForColumn()): void {
    width.value = clampChatReadingWidth(next, max);
  }

  function onPointerMove(e: PointerEvent): void {
    if (!dragging.value || (pointerId != null && e.pointerId !== pointerId)) return;
    const delta = activeSide.value === 'left' ? startX - e.clientX : e.clientX - startX;
    applyWidth(startWidth + delta * 2, dragMax);
  }

  function stopDrag(e?: PointerEvent): void {
    if (!dragging.value) return;
    if (e && pointerId != null && e.pointerId !== pointerId) return;
    dragging.value = false;
    activeSide.value = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', stopDrag);
    window.removeEventListener('pointercancel', stopDrag);
    if (capturedTarget && pointerId != null) {
      try {
        capturedTarget.releasePointerCapture(pointerId);
      } catch {
        // 指针已释放时浏览器会抛错，不影响收尾。
      }
    }
    capturedTarget = null;
    pointerId = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    persist();
  }

  function startDrag(e: PointerEvent, side: ChatReadingSide): void {
    if (e.button !== 0) return;
    dragMax = maxForColumn();
    startWidth = Math.min(width.value, dragMax);
    startX = e.clientX;
    activeSide.value = side;
    dragging.value = true;
    pointerId = e.pointerId;
    capturedTarget = e.currentTarget as HTMLElement | null;
    try {
      capturedTarget?.setPointerCapture(pointerId);
    } catch {
      // 某些 WebView 不支持 pointer capture，window 监听仍能完成拖动。
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  }

  function step(delta: number): void {
    const max = maxForColumn();
    applyWidth(Math.min(width.value, max) + delta, max);
    persist();
  }

  function reset(): void {
    width.value = CHAT_READING_WIDTH_DEFAULT;
    persist();
  }

  onBeforeUnmount(() => stopDrag());

  return {
    width,
    dragging,
    activeSide,
    startDrag,
    step,
    reset,
  };
}
