import { describe, it, expect } from 'vitest';
import { RemoteGestureRecognizer, joystickVector, type RemoteGestureEvent } from './remote-gesture';

function make(mode: 'direct' | 'pointer' = 'direct'): RemoteGestureRecognizer {
  return new RemoteGestureRecognizer({ mode, longPressMs: 450 });
}

function kinds(events: RemoteGestureEvent[]): string[] {
  return events.map((e) => e.kind);
}

describe('RemoteGestureRecognizer · 单指', () => {
  it('轻点（无位移）抬起时产生一次左键单击', () => {
    const g = make();
    expect(g.down(1, 100, 100, 0)).toEqual([]);
    expect(g.up(1, 101, 100, 120)).toEqual([{ kind: 'tap', x: 101, y: 100 }]);
  });

  it('位移超过阈值即成为拖拽：先按下再移动，且抬起时只发一次 up', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    const start = g.move(1, 130, 100);
    expect(kinds(start)).toEqual(['dragStart', 'dragMove']);
    expect(g.move(1, 160, 100).map((e) => e.kind)).toEqual(['dragMove']);
    expect(g.up(1, 160, 100, 200)).toEqual([{ kind: 'dragEnd', x: 160, y: 100 }]);
  });

  it('长按产生右键，且抬起时不再补左键单击', () => {
    const g = make();
    g.down(1, 50, 60, 0);
    expect(g.maybeLongPress(200)).toEqual([]);
    expect(g.maybeLongPress(460)).toEqual([{ kind: 'rightTap', x: 50, y: 60, fromTwoFinger: false }]);
    expect(g.up(1, 50, 60, 700)).toEqual([]);
  });

  it('指针模式：拖动只移动指针，不产生按下/抬起；轻点仍是单击', () => {
    const g = make('pointer');
    g.down(1, 10, 10, 0);
    expect(g.move(1, 30, 10)).toEqual([{ kind: 'pointerMove', dx: 20, dy: 0 }]);
    expect(g.up(1, 30, 10, 100)).toEqual([]);

    g.down(2, 40, 40, 1000);
    expect(g.up(2, 40, 40, 1080)).toEqual([{ kind: 'tap', x: 40, y: 40 }]);
  });
});

describe('RemoteGestureRecognizer · 双指', () => {
  it('双指滑动只滚轮，不会触发单击，且不会卡住左键', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    // 第一指落下后直接来第二指：不应产生任何按下残留
    expect(g.down(2, 140, 100, 20)).toEqual([]);
    // 双指同向下滑 = 内容向下 = 滚轮向下（delta 为负）
    const wheel = g.move(1, 100, 130);
    expect(kinds(wheel)).toEqual(['wheel']);
    expect(wheel[0]).toMatchObject({ kind: 'wheel' });
    expect((wheel[0] as { delta: number }).delta).toBeLessThan(0);
    expect(g.up(1, 100, 130, 300)).toEqual([]);
    expect(g.up(2, 140, 130, 320)).toEqual([]);
    // 双指结束后再轻点，应恢复为正常的左键单击（早期实现这里会一直失效）
    g.down(3, 200, 200, 500);
    expect(g.up(3, 200, 200, 560)).toEqual([{ kind: 'tap', x: 200, y: 200 }]);
  });

  it('拖拽过程中加入第二指会先抬左键，再进入双指滚动', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    g.move(1, 140, 100);
    expect(g.isDragging).toBe(true);
    const events = g.down(2, 180, 100, 100);
    expect(events).toEqual([{ kind: 'dragEnd', x: 140, y: 100 }]);
    expect(g.isDragging).toBe(false);
  });

  it('双指间距明显变化判定为捏合，不再发滚轮', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    g.down(2, 200, 100, 10);
    const zoom = g.move(1, 60, 100);
    expect(kinds(zoom)).toEqual(['zoom']);
    expect((zoom[0] as { ratio: number }).ratio).toBeGreaterThan(1);
    // 已锁定为捏合：后续只按间距变化缩放，不会再变成滚轮
    expect(kinds(g.move(1, 60, 180))).not.toContain('wheel');
  });

  it('双指滚动结束后先抬起一指，剩余手指继续移动不会变成拖拽', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    g.down(2, 140, 100, 20);
    g.move(1, 100, 140);
    expect(g.up(2, 140, 140, 200)).toEqual([]);
    expect(g.move(1, 100, 220)).toEqual([]);
    expect(g.up(1, 100, 220, 260)).toEqual([]);
  });

  it('双指轻点（几乎不移动）产生右键，而不是两次左键', () => {
    const g = make();
    g.down(1, 100, 100, 0);
    g.down(2, 140, 100, 30);
    expect(g.up(1, 100, 100, 120)).toEqual([{ kind: 'rightTap', x: 100, y: 100, fromTwoFinger: true }]);
    expect(g.up(2, 140, 100, 140)).toEqual([]);
  });
});

describe('RemoteGestureRecognizer · 安全性', () => {
  it('cancel 会把已按下的左键补起来', () => {
    const g = make();
    g.down(1, 10, 10, 0);
    g.move(1, 40, 10);
    expect(g.cancel()).toEqual([{ kind: 'dragEnd', x: 40, y: 10 }]);
    expect(g.isDragging).toBe(false);
  });

  it('长按后继续拖动不会变成拖拽', () => {
    const g = make();
    g.down(1, 10, 10, 0);
    expect(g.maybeLongPress(500)).toHaveLength(1);
    expect(g.move(1, 90, 10)).toEqual([]);
    expect(g.up(1, 90, 10, 600)).toEqual([]);
  });

  it('第三指落下不改变当前手势状态', () => {
    const g = make();
    g.down(1, 10, 10, 0);
    g.down(2, 50, 10, 10);
    expect(g.down(3, 90, 10, 20)).toEqual([]);
  });
});

describe('RemoteGestureRecognizer · 三指切屏', () => {
  function makeSwitch(): RemoteGestureRecognizer {
    return new RemoteGestureRecognizer({ mode: 'direct', longPressMs: 450, enableThreeFingerSwitch: true, threeFingerSwitchPx: 140 });
  }
  // 起始三指：重心 (140,100)
  function threeDown(g: RemoteGestureRecognizer): void {
    g.down(1, 100, 100, 0);
    g.down(2, 140, 100, 5);
    g.down(3, 180, 100, 10);
  }

  it('未启用（默认）时三指横向只平移，绝不出切屏（回归护栏）', () => {
    const g = make();
    threeDown(g);
    const ev = g.move(1, 700, 100);
    expect(kinds(ev)).toEqual(['pan']);
    expect(kinds(ev)).not.toContain('switchDisplay');
  });

  it('启用后三指横向甩动超阈值 → 一次切屏（dir=1，向右）', () => {
    const g = makeSwitch();
    threeDown(g);
    const ev = g.move(1, 700, 100); // 重心右移 200px
    expect(ev).toEqual([{ kind: 'switchDisplay', dir: 1 }]);
  });

  it('向左甩动 → dir=-1，且一次手势只触发一次（之后回落到平移）', () => {
    const g = makeSwitch();
    g.down(1, 180, 100, 0);
    g.down(2, 140, 100, 5);
    g.down(3, 100, 100, 10); // 重心 (140,100)
    expect(g.move(1, 180, 100).length).toBe(0); // 小幅不动
    const sw = g.move(3, -500, 100);            // 重心大幅左移
    expect(sw.some((e) => e.kind === 'switchDisplay')).toBe(true);
    const left = sw.find((e) => e.kind === 'switchDisplay') as { dir: 1 | -1 } | undefined;
    expect(left?.dir).toBe(-1);
    // 已 fired：继续移动只平移，不再重复切屏
    const more = g.move(3, -900, 100);
    expect(kinds(more)).not.toContain('switchDisplay');
  });

  it('启用后三指竖直移动仍是平移，不误判切屏', () => {
    const g = makeSwitch();
    threeDown(g);
    const ev = g.move(1, 100, 500); // 重心下移 ~133 → 竖直意图
    expect(kinds(ev)).toEqual(['pan']);
    expect(kinds(ev)).not.toContain('switchDisplay');
  });
});

describe('joystickVector · §4.2 方向杆归一化向量', () => {
  const R = 34;
  it('位移在死区内 → 不激活、零向量（防误触/抖动）', () => {
    expect(joystickVector(2, 2, R)).toEqual({ x: 0, y: 0, active: false });
    expect(joystickVector(0, 0, R).active).toBe(false);
  });
  it('纯右推 → x=+满、y=0，方向正确', () => {
    const v = joystickVector(R, 0, R);
    expect(v.active).toBe(true);
    expect(v.x).toBeCloseTo(1, 4);
    expect(v.y).toBeCloseTo(0, 4);
  });
  it('纯下推 → y=+满（屏幕坐标下为正=向下）', () => {
    const v = joystickVector(0, R, R);
    expect(v.x).toBeCloseTo(0, 4);
    expect(v.y).toBeCloseTo(1, 4);
  });
  it('超出半径 → 模长封顶为 1（不会越推越快）', () => {
    const v = joystickVector(R * 4, 0, R);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 4);
    expect(v.x).toBeGreaterThan(0);
  });
  it('半程 → 模长约 0.5，且方向与入参同向', () => {
    const v = joystickVector(R * 0.5, 0, R);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(0.5, 4);
    expect(v.x).toBeGreaterThan(0);
    expect(v.y).toBeCloseTo(0, 6);
  });
  it('非法输入（NaN/非正半径）→ 安全返回零向量', () => {
    expect(joystickVector(NaN, 5, R).active).toBe(false);
    expect(joystickVector(5, 5, 0).active).toBe(false);
  });
});

describe('RemoteGestureRecognizer · §4.3 双指双击=定点缩放', () => {
  function makeDbl(): RemoteGestureRecognizer {
    return new RemoteGestureRecognizer({ mode: 'direct', longPressMs: 450, enableTwoFingerDoubleTapZoom: true });
  }
  // 一次双指轻点（几乎不移动），返回两次 up 的事件合并
  function tap(g: RemoteGestureRecognizer, id1: number, id2: number, x: number, y: number, t: number): RemoteGestureEvent[] {
    g.down(id1, x, y, t);
    g.down(id2, x + 50, y, t + 5);
    return g.up(id1, x, y, t + 40).concat(g.up(id2, x + 50, y, t + 45));
  }

  it('未启用（默认）→ 双指单点仍即时右键、不产生待决（回归护栏）', () => {
    const g = make();
    const ev = tap(g, 1, 2, 200, 200, 0);
    expect(ev).toEqual([{ kind: 'rightTap', x: 200, y: 200, fromTwoFinger: true }]);
    expect(g.hasPendingTwoTap).toBe(false);
  });

  it('启用：单次双指轻点被延迟 → 到点 flush 落回右键', () => {
    const g = makeDbl();
    expect(tap(g, 1, 2, 200, 200, 0)).toEqual([]); // 首次延迟，不立即右键
    expect(g.hasPendingTwoTap).toBe(true);
    expect(g.flushTwoFingerTap(200)).toEqual([]); // 40→200=160<280 未到点
    expect(g.flushTwoFingerTap(400)).toEqual([{ kind: 'rightTap', x: 200, y: 200, fromTwoFinger: true }]); // 360>=280
    expect(g.hasPendingTwoTap).toBe(false);
  });

  it('启用：窗口内、中心点附近的第二次轻点 → 升级为 zoomAt', () => {
    const g = makeDbl();
    expect(tap(g, 1, 2, 200, 200, 0)).toEqual([]); // 首次延迟
    const second = tap(g, 3, 4, 210, 205, 150); // 130ms 后、位移 ~11px
    expect(second).toEqual([{ kind: 'zoomAt', x: 210, y: 205 }]);
    expect(g.hasPendingTwoTap).toBe(false);
  });

  it('启用：两次点相距过远 → 不是双击，先补发首次右键再把本次挂起（绝不丢右键）', () => {
    const g = makeDbl();
    expect(tap(g, 1, 2, 200, 200, 0)).toEqual([]); // 首次延迟
    const far = tap(g, 3, 4, 800, 200, 150); // 位移 600px>slop
    expect(far).toEqual([{ kind: 'rightTap', x: 200, y: 200, fromTwoFinger: true }]); // 补发首次
    expect(g.hasPendingTwoTap).toBe(true); // 本次转为新的待决
    expect(g.flushTwoFingerTap(500)).toEqual([{ kind: 'rightTap', x: 800, y: 200, fromTwoFinger: true }]);
  });

  it('启用：间隔过久（先被 flush 成右键）后第三次独立点 → 不串成双击', () => {
    const g = makeDbl();
    expect(tap(g, 1, 2, 200, 200, 0)).toEqual([]);
    expect(g.flushTwoFingerTap(400)).toEqual([{ kind: 'rightTap', x: 200, y: 200, fromTwoFinger: true }]);
    // flush 后 pending 清空；再来一次点应是新延迟，不是 zoom
    expect(tap(g, 3, 4, 205, 200, 500)).toEqual([]);
    expect(g.hasPendingTwoTap).toBe(true);
  });
});
