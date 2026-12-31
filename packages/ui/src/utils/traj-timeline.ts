/**
 * 轨迹泳道时间轴 · 间隙归类（纯函数，可单测）。
 *
 * 2026-12-31 用户实报回归：「等待时间都重叠了和工具执行时间」。
 * 根因：工具步的 durationMs 只是「模型生成工具调用」的耗时；调用发出 → 工具结果落库
 * 才是真正的工具执行时间。旧实现把「上一步结束 → 下一步开始」的空白一律画进等待泳道，
 * 于是工具执行窗口全被误标成"等待"。
 *
 * 归类口径（仅时长维度，线性时间轴，位置直接按时间比例计算——不借用消叠后的块位置，
 * 消叠会挪块，快照必然错位）：
 *   · 工具步（有 toolCalls）：[生成结束 curEnd, 结果落库 resultAt] = 工具执行
 *     （浅色斜纹，画进工具泳道）。resultAt 缺失（旧会话无埋点）退化为整段近似工具执行。
 *     其后 [resultAt, next.createdAt] 才是空闲 / 等待用户。
 *   · 其余步：[curEnd, next.createdAt] = 空闲 / 等待用户输入（next 是 user 消息时）。
 *   · 低于阈值的碎片不画，避免糊成噪点。
 */

export interface GapStepLike {
  id: string;
  type: string;
  createdAt: number;
  durationMs?: number | null;
  toolCalls?: { resultAt?: number | null }[] | null;
}

export interface TlExecBlock {
  /** 工具执行窗：挂在发起调用的工具步上，点击可聚焦该步 */
  id: string;
  left: number;
  width: number;
  exec: true;
  tip: string;
}

export interface TlGapBlock {
  id: string;
  left: number;
  width: number;
  ms: number;
  waitingUser: boolean;
  tip: string;
}

export interface GapFormatters {
  fmtTime: (ts: number) => string;
  fmtDur: (ms: number) => string;
}

export interface GapOpts {
  /** 时间轴起点（首步 createdAt）与总跨度 ms（线性时间轴坐标基准） */
  t0: number;
  span: number;
  /** 空闲/等待的最小展示阈值 ms；工具执行窗的最小展示阈值 ms */
  minGapMs: number;
  minToolMs: number;
}

/** 最小可视宽度（%）：比这还窄的碎片画出来也是噪点 */
const MIN_VISUAL_PCT = 0.3;

export function computeTrajGaps(
  list: GapStepLike[],
  opts: GapOpts & GapFormatters,
): { exec: TlExecBlock[]; gaps: TlGapBlock[] } {
  const { t0, span, minGapMs, minToolMs, fmtTime, fmtDur } = opts;
  const exec: TlExecBlock[] = [];
  const gaps: TlGapBlock[] = [];
  const s = span > 0 ? span : 1;
  const pos = (t: number) => Math.max(0, Math.min(100, ((t - t0) / s) * 100));

  for (let i = 0; i < list.length - 1; i++) {
    const cur = list[i];
    const next = list[i + 1];
    if (!cur || !next || typeof next.createdAt !== 'number') continue;
    const curEnd = cur.createdAt + (Number(cur.durationMs) || 0);
    const isToolStep = cur.type === 'tool' && Array.isArray(cur.toolCalls) && cur.toolCalls.length > 0;
    let idleStart = curEnd;

    if (isToolStep) {
      const rAts = (cur.toolCalls as { resultAt?: number | null }[])
        .map((tc) => Number(tc?.resultAt) || 0)
        .filter((v) => v > curEnd);
      // 旧会话无 resultAt：以「下一步开始」近似为执行结束（整段归工具执行，不再误标等待）
      const toolEnd = rAts.length ? Math.max(curEnd, ...rAts) : Math.max(curEnd, next.createdAt);
      idleStart = toolEnd;
      const toolMs = toolEnd - curEnd;
      if (toolMs >= minToolMs) {
        const l = pos(curEnd);
        const w = pos(toolEnd) - l;
        if (w >= MIN_VISUAL_PCT) {
          exec.push({
            id: cur.id, left: l, width: w, exec: true,
            tip: `工具执行 ${fmtDur(toolMs)}（${fmtTime(curEnd)} → ${fmtTime(toolEnd)}）`,
          });
        }
      }
    }

    const idleMs = next.createdAt - idleStart;
    if (idleMs < minGapMs) continue;
    const l = pos(idleStart);
    const w = pos(next.createdAt) - l;
    if (w < MIN_VISUAL_PCT) continue;
    const waitingUser = next.type === 'user';
    gaps.push({
      id: next.id, left: l, width: w, ms: idleMs, waitingUser,
      tip: `${waitingUser ? '等待用户输入' : '空闲'} ${fmtDur(idleMs)}（${fmtTime(idleStart)} → ${fmtTime(next.createdAt)}）`,
    });
  }
  return { exec, gaps };
}
