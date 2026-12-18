/**
 * 远控手势识别（纯逻辑，可直接单测）。
 *
 * 目标行为对齐 UU 远控移动端：
 *   单指轻点 = 左键单击        长按 = 右键单击
 *   单指拖动 = 直接模式拖拽 / 指针模式移动指针
 *   双指上下滑 = 滚轮          双指捏合 = 本地缩放
 *   双指轻点 = 右键单击
 *
 * 关键不变式（修「点着点着就单击无用」）：
 *   任何进入双指、cancel、断线路径都必须结束可能已按下的左键 —— 早期实现只在
 *   「正在拖拽」时补 up，双指滚动常常在 down 之后开始，左键就一直卡在按下状态，
 *   后续所有点击都被系统当成拖拽。
 */

export type RemoteGestureMode = 'direct' | 'pointer';

export interface RemoteGestureOptions {
  mode: RemoteGestureMode;
  /** 单指位移超过该值就不再算轻点（px） */
  tapSlop?: number;
  /** 长按判定时长（ms） */
  longPressMs?: number;
  /** 双指中点纵向位移达到该值 → 判定为滚动（px） */
  scrollStartPx?: number;
  /** 双指间距变化达到该值 → 判定为捏合（px） */
  pinchStartPx?: number;
  /** 手指纵向每移动 1px 换算的滚轮增量 */
  wheelStep?: number;
  /** 双指轻点持续上限（ms） */
  twoFingerTapMs?: number;
  /** 是否启用「三指左右滑=切屏」。默认 false → 三指纯平移，保持既有行为与不变式 */
  enableThreeFingerSwitch?: boolean;
  /** 三指横向重心位移达到该值且明显横向占优 → 判定切屏（px） */
  threeFingerSwitchPx?: number;
  /** §4.3 是否启用「双指双击=定点缩放」。默认 false → 双指单点仍=右键，行为不变 */
  enableTwoFingerDoubleTapZoom?: boolean;
  /** 两次双指轻点的最大间隔（ms），超过则只当右键 */
  twoFingerDoubleTapMs?: number;
  /** 两次双指轻点的中心点最大距离（px），超过则只当两次独立右键 */
  twoFingerDoubleTapSlop?: number;
}

export type RemoteGestureEvent =
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'rightTap'; x: number; y: number; fromTwoFinger: boolean }
  | { kind: 'dragStart'; x: number; y: number }
  | { kind: 'dragMove'; x: number; y: number }
  | { kind: 'dragEnd'; x: number; y: number }
  | { kind: 'pointerMove'; dx: number; dy: number }
  | { kind: 'wheel'; x: number; y: number; delta: number }
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'zoom'; ratio: number; anchorX: number; anchorY: number }
  /** 三指左右滑（仅当 enableThreeFingerSwitch=true 且横向占优超阈值时触发，一次手势最多一次） */
  | { kind: 'switchDisplay'; dir: 1 | -1 }
  /** §4.3 双指双击定点缩放（仅当 enableTwoFingerDoubleTapZoom=true；第一次轻点被延迟，故不与右键冲突） */
  | { kind: 'zoomAt'; x: number; y: number };

interface PointerEntry { x: number; y: number }

interface TwoFingerState {
  startDist: number;
  lastDist: number;
  startMidY: number;
  startMidX: number;
  lastMidY: number;
  lastMidX: number;
  intent: 'none' | 'scroll' | 'pinch' | 'pan';
  moved: boolean;
  downAt: number;
  /** 滚轮余量：像素位移换算后不足 1 个单位的部分留到下一次，避免慢滑丢事件 */
  wheelAcc: number;
}

const DEFAULTS = {
  tapSlop: 8,
  longPressMs: 450,
  scrollStartPx: 10,
  pinchStartPx: 24,
  // 手指 1px 换算的滚轮单位：Windows 一格是 120，滑 80px ≈ 3 格，跟手；
  // 旧值 1.5 时滑 80px 只有 120（1 格），体感就是「双指下滑没反应」。
  wheelStep: 5,
  // 双指同落同起的真实耗时很少低于 300ms；旧值 260ms 让双指右键几乎打不出来。
  twoFingerTapMs: 420,
  // 三指切屏阈值：横向甩动 ~140px 才触发，避免与「三指竖直平移」互相误判
  enableThreeFingerSwitch: false,
  threeFingerSwitchPx: 140,
  // §4.3 双指双击缩放（默认关）：间隔 280ms、中心点位移 ≤40px 才算「双击」
  enableTwoFingerDoubleTapZoom: false,
  twoFingerDoubleTapMs: 280,
  twoFingerDoubleTapSlop: 40,
};

function distance(a: PointerEntry, b: PointerEntry): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export class RemoteGestureRecognizer {
  private readonly opt: Required<RemoteGestureOptions>;
  private pointers = new Map<number, PointerEntry>();
  private primary: number | null = null;
  private start: PointerEntry | null = null;
  private last: PointerEntry | null = null;
  private downAt = 0;
  private longPending = false;
  private longFired = false;
  private moved = false;
  private dragging = false;
  private two: TwoFingerState | null = null;
  /** 三指平移状态（双指保留给滚动，平移移到三指） */
  private three: { lastX: number; lastY: number; startX: number; startY: number; fired: boolean } | null = null;
  /** 双指手势结束后，剩下那根手指不许退化成单指拖动（否则滚完一抬手就误拖） */
  private suppressSingle = false;
  /** §4.3 被延迟的首次双指轻点：等待是否在窗口内出现第二次 → 升级缩放，否则落回右键 */
  private pendingTwoTap: { x: number; y: number; at: number } | null = null;

  constructor(options: RemoteGestureOptions) {
    this.opt = { ...DEFAULTS, ...options };
  }

  get mode(): RemoteGestureMode {
    return this.opt.mode;
  }

  setMode(mode: RemoteGestureMode): void {
    this.opt.mode = mode;
  }

  /** 运行期开关「三指左右滑=切屏」：多屏且未缩放平移时开，单屏/缩放时关，避免劫持平移 */
  setThreeFingerSwitch(enabled: boolean): void {
    this.opt.enableThreeFingerSwitch = enabled;
  }

  /** §4.3 运行期开关「双指双击=定点缩放」；关闭时双指单点立刻=右键（默认行为，零回归） */
  setTwoFingerDoubleTap(enabled: boolean): void {
    this.opt.enableTwoFingerDoubleTapZoom = enabled;
    if (!enabled) this.pendingTwoTap = null;
  }

  /** 是否有被延迟的首次双指轻点待决（调用方据此安排 flush 定时器） */
  get hasPendingTwoTap(): boolean {
    return this.pendingTwoTap !== null;
  }

  /**
   * §4.3 到点落定被延迟的双指轻点：若仍未等到第二次 → 作为右键补发。
   * 由调用方在 twoFingerDoubleTapMs 后调用（识别器本身不持定时器，保持纯逻辑可测）。
   */
  flushTwoFingerTap(now: number): RemoteGestureEvent[] {
    const p = this.pendingTwoTap;
    if (!p) return [];
    if (now - p.at < this.opt.twoFingerDoubleTapMs) return [];
    this.pendingTwoTap = null;
    return [{ kind: 'rightTap', x: p.x, y: p.y, fromTwoFinger: true }];
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  /** 无任何手势进行中（用于决定是否给新手指设指针捕获，见 RemoteControl 舞台按下处理） */
  get isIdle(): boolean {
    return this.pointers.size === 0;
  }

  reset(): void {
    this.pointers.clear();
    this.primary = null;
    this.start = null;
    this.last = null;
    this.downAt = 0;
    this.longPending = false;
    this.longFired = false;
    this.moved = false;
    this.dragging = false;
    this.two = null;
    this.three = null;
    this.suppressSingle = false;
    this.pendingTwoTap = null;
  }

  down(id: number, x: number, y: number, now: number): RemoteGestureEvent[] {
    this.pointers.set(id, { x, y });
    if (this.pointers.size === 1) {
      this.primary = id;
      this.start = { x, y };
      this.last = { x, y };
      this.downAt = now;
      this.longPending = true;
      this.longFired = false;
      this.moved = false;
      this.dragging = false;
      return [];
    }
    if (this.pointers.size === 2) {
      const events: RemoteGestureEvent[] = [];
      this.suppressSingle = true;
      // 第二指落下：先把可能按下的左键抬起来，再进入双指手势
      if (this.dragging && this.last) {
        events.push({ kind: 'dragEnd', x: this.last.x, y: this.last.y });
        this.dragging = false;
      }
      this.longPending = false;
      const pts = [...this.pointers.values()];
      const d = distance(pts[0], pts[1]);
      this.two = {
        startDist: d,
        lastDist: d,
        startMidY: (pts[0].y + pts[1].y) / 2,
        startMidX: (pts[0].x + pts[1].x) / 2,
        lastMidY: (pts[0].y + pts[1].y) / 2,
        lastMidX: (pts[0].x + pts[1].x) / 2,
        intent: 'none',
        moved: false,
        downAt: now,
        wheelAcc: 0,
      };
      return events;
    }
    // 第三指落下：接管为「三指平移」——双指保留给滚动（高频小动作，两指易误触成
    // 捏合/拖拽；三指语义清晰）。已有双指手势立即取消。
    if (this.pointers.size >= 3 && !this.three) {
      const p3 = [...this.pointers.values()];
      const cx3 = p3.reduce((s, p) => s + p.x, 0) / p3.length;
      const cy3 = p3.reduce((s, p) => s + p.y, 0) / p3.length;
      this.three = { lastX: cx3, lastY: cy3, startX: cx3, startY: cy3, fired: false };
      this.two = null;
      this.suppressSingle = true;
      return [];
    }
    return [];
  }

  move(id: number, x: number, y: number): RemoteGestureEvent[] {
    const p = this.pointers.get(id);
    if (!p) return [];
    p.x = x;
    p.y = y;

    // 三指平移优先：三指重心移动 = pan 事件（本地画面平移）
    if (this.three) {
      if (this.pointers.size < 3) {
        this.three = null;
        return [];
      }
      const p3 = [...this.pointers.values()];
      const cx = p3.reduce((s, q) => s + q.x, 0) / p3.length;
      const cy = p3.reduce((s, q) => s + q.y, 0) / p3.length;
      const t3 = this.three;
      // 三指切屏：仅当启用且尚未判定方向时。横向甩动明显占优超阈值 → 切屏；
      // 竖直明显占优超阈值 → 锁定为平移（本次手势不再尝试切屏）。单屏/未启用时完全不介入。
      if (this.opt.enableThreeFingerSwitch && !t3.fired) {
        const ddx = cx - t3.startX;
        const ddy = cy - t3.startY;
        if (Math.abs(ddx) >= this.opt.threeFingerSwitchPx && Math.abs(ddx) > Math.abs(ddy) * 1.6) {
          t3.fired = true;
          t3.lastX = cx; t3.lastY = cy;
          return [{ kind: 'switchDisplay', dir: ddx > 0 ? 1 : -1 }];
        }
        if (Math.abs(ddy) >= this.opt.threeFingerSwitchPx && Math.abs(ddy) > Math.abs(ddx) * 1.6) {
          t3.fired = true; // 认定为竖直意图 = 平移，后续不再判切屏
        }
      }
      const dx = cx - t3.lastX;
      const dy = cy - t3.lastY;
      t3.lastX = cx;
      t3.lastY = cy;
      if (dx === 0 && dy === 0) return [];
      return [{ kind: 'pan', dx, dy }];
    }

    if (this.two) {
      const pts = [...this.pointers.values()];
      if (pts.length < 2) return [];
      const d = distance(pts[0], pts[1]);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const t = this.two;
      if (t.intent === 'none') {
        if (Math.abs(d - t.startDist) >= this.opt.pinchStartPx) t.intent = 'pinch';
        // 双指拖动永远滚动远端：平移已移给三指（fill 模式下双指拖动此前被 pan 吃掉，
        // 用户体感「双指滚动变成移动」）。
        else if (Math.abs(midY - t.startMidY) >= this.opt.scrollStartPx
          || Math.abs(midX - t.startMidX) >= this.opt.scrollStartPx) t.intent = 'scroll';
        else return [];
      }
      t.moved = true;
      if (t.intent === 'pinch') {
        const ratio = d / Math.max(1, t.lastDist);
        t.lastDist = d;
        t.lastMidX = midX;
        t.lastMidY = midY;
        if (Math.abs(ratio - 1) < 0.01) return [];
        return [{ kind: 'zoom', ratio, anchorX: midX, anchorY: midY }];
      }
      if (t.intent === 'pan') {
        // 放大/铺满时：双指拖动平移本地画面，而不是把滚动注入远端
        const dx = midX - t.lastMidX;
        const dy = midY - t.lastMidY;
        t.lastMidX = midX;
        t.lastMidY = midY;
        if (dx === 0 && dy === 0) return [];
        return [{ kind: 'pan', dx, dy }];
      }
      const dy = midY - t.lastMidY;
      t.lastMidY = midY;
      t.lastMidX = midX;
      if (dy === 0) return [];
      // 像素累积：慢速小幅滑动不会被取整抹成 0（旧实现滑得慢就等于完全没反应）
      t.wheelAcc += -dy * this.opt.wheelStep;
      const raw = Math.trunc(t.wheelAcc);
      if (raw === 0) return [];
      t.wheelAcc -= raw;
      const delta = Math.max(-400, Math.min(400, raw));
      return [{ kind: 'wheel', x: midX, y: midY, delta }];
    }

    if (this.primary !== id) return [];
    if (this.suppressSingle || this.longFired) return [];

    const total = Math.hypot(x - this.start!.x, y - this.start!.y);
    if (total > this.opt.tapSlop) {
      this.longPending = false;
      this.moved = true;
    }

    if (this.opt.mode === 'pointer') {
      const dx = x - this.last!.x;
      const dy = y - this.last!.y;
      this.last = { x, y };
      return this.moved ? [{ kind: 'pointerMove', dx, dy }] : [];
    }

    if (!this.moved) return [];
    const events: RemoteGestureEvent[] = [];
    if (!this.dragging) {
      this.dragging = true;
      events.push({ kind: 'dragStart', x: this.start!.x, y: this.start!.y });
    }
    this.last = { x, y };
    events.push({ kind: 'dragMove', x, y });
    return events;
  }

  up(id: number, x: number, y: number, now: number): RemoteGestureEvent[] {
    const p = this.pointers.get(id);
    if (!p) return [];
    p.x = x;
    p.y = y;
    this.pointers.delete(id);

    // 三指任一抬起：结束三指平移，剩余手指不退化为单指拖动（防误触）
    if (this.three) {
      if (this.pointers.size < 3) {
        this.three = null;
        this.pointers.clear();
        this.primary = null;
        this.dragging = false;
        this.longPending = false;
        this.suppressSingle = false;
      }
      return [];
    }

    if (this.two) {
      const t = this.two;
      if (this.pointers.size < 2) {
        this.two = null;
        if (!t.moved && t.intent === 'none' && now - t.downAt <= this.opt.twoFingerTapMs) {
          this.pointers.clear();
          this.primary = null;
          this.dragging = false;
          this.longPending = false;
          this.suppressSingle = false;
          // §4.3 启用「双指双击=缩放」时：首次轻点被延迟（返回 []），到点无第二次才由 flush 落回右键；
          // 若在窗口内、中心点附近出现第二次双指轻点 → 升级为定点缩放。关闭时（默认）行为逐字节不变=即时右键。
          if (this.opt.enableTwoFingerDoubleTapZoom) {
            const pend = this.pendingTwoTap;
            if (pend) {
              const dt = now - pend.at;
              const near = Math.hypot(p.x - pend.x, p.y - pend.y) <= this.opt.twoFingerDoubleTapSlop;
              if (dt <= this.opt.twoFingerDoubleTapMs && near) {
                this.pendingTwoTap = null;
                return [{ kind: 'zoomAt', x: p.x, y: p.y }];
              }
              // 不是双击：先把上一次被延迟的右键补发，再把本次当作新的待决（绝不静默丢弃上一次右键）
              this.pendingTwoTap = { x: p.x, y: p.y, at: now };
              return [{ kind: 'rightTap', x: pend.x, y: pend.y, fromTwoFinger: true }];
            }
            this.pendingTwoTap = { x: p.x, y: p.y, at: now };
            return [];
          }
          return [{ kind: 'rightTap', x: p.x, y: p.y, fromTwoFinger: true }];
        }
      }
      if (this.pointers.size === 0) {
        this.primary = null;
        this.dragging = false;
        this.longPending = false;
        this.suppressSingle = false;
      }
      return [];
    }

    if (this.primary !== id) {
      if (this.pointers.size === 0) this.primary = null;
      return [];
    }

    const events: RemoteGestureEvent[] = [];
    if (this.dragging) {
      events.push({ kind: 'dragEnd', x, y });
    } else if (this.longPending && !this.longFired && !this.moved) {
      events.push({ kind: 'tap', x, y });
    }
    this.reset();
    return events;
  }

  /** 长按计时器到点：仍处于「单指按下且未移动」才升级为右键 */
  maybeLongPress(now: number): RemoteGestureEvent[] {
    if (this.two || this.suppressSingle) return [];
    if (!this.longPending || this.longFired || this.moved || this.dragging) return [];
    if (!this.primary || this.pointers.size !== 1) return [];
    if (now - this.downAt < this.opt.longPressMs) return [];
    this.longPending = false;
    this.longFired = true;
    const p = this.pointers.get(this.primary);
    return p ? [{ kind: 'rightTap', x: p.x, y: p.y, fromTwoFinger: false }] : [];
  }

  /** 取消（pointercancel / 页面隐藏 / 断开）：必须把按下状态补一个抬键 */
  cancel(): RemoteGestureEvent[] {
    const events: RemoteGestureEvent[] = [];
    if (this.dragging && this.last) events.push({ kind: 'dragEnd', x: this.last.x, y: this.last.y });
    this.reset();
    return events;
  }
}

/**
 * §4.2 方向杆（虚拟摇杆）：把「推杆相对中心点的位移」换算成归一化移动向量。
 *
 * 纯函数、零依赖，便于单测。驱动层据此按固定步长持续连发 movePointerBy，
 * 实现「手指按住不动即可让指针连续微移」，治「桌下角/托盘小目标点不准——
 * 要反复拖好几下」。与现有「拖移控制器」互补：控制器管「甩到哪」，方向杆管「一点点挪」。
 *
 * - deadzone：位移 ≤ radius*deadzone 视为未推动（防抖/防误触）。
 * - 线性区：deadzone..radius 之间模长随推杆幅度增长（0..1）。
 * - 封顶：超出 radius 钳到 1（满速）。
 * 返回的 x/y 已乘模长（范围 -1..1），方向为推杆方向。
 */
export function joystickVector(
  dx: number,
  dy: number,
  radius: number,
  deadzone = 0.18,
): { x: number; y: number; active: boolean } {
  if (!(radius > 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    return { x: 0, y: 0, active: false };
  }
  const len = Math.hypot(dx, dy);
  if (len <= radius * deadzone) return { x: 0, y: 0, active: false };
  const mag = Math.min(1, len / radius);
  const inv = len > 0 ? 1 / len : 0;
  return { x: dx * inv * mag, y: dy * inv * mag, active: true };
}
