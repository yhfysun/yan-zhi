/**
 * A2 · L3 任务 SOP 固化复用回流（2026-12-30）。
 *
 * 元数据存在 `skill_draft.overview_json.sopProvenance`（不碰 DDL —— skill_draft 是
 * core/schema.ts 与 server/db.ts 双份 DDL，改列易漂移）。
 * 晋升判据：reuseCount ≥ 2 且 savedTurnsEstimate > 0 才标 promoted，
 * 但**不自动发布为正式技能**，仍沿用现有「用户确认后发布」的人工闸门。
 *
 * 纯函数、零 IO，可穷举单测。
 */
/** 复用达到该次数且确有节省轮次，才标记为可晋升为正式 SOP */
export const SOP_REUSE_MIN_COUNT = 2;

export interface SopProvenance {
  sourceTaskId: string;
  /** 首次验证成功的任务会话 id 对应的时间 */
  firstSuccessAt: number;
  /** 被后续任务复用的次数（同一任务幂等，不重复计数） */
  reuseCount: number;
  /** 复用累计估计节省的轮次 */
  savedTurnsEstimate: number;
  /** 关联的经验档案 topic，用于任务收尾匹配回流 */
  topic?: string;
  /** 满足晋升条件时置 true；仅标记，不静默发布 */
  promoted?: boolean;
}

export type DraftOverview = Record<string, unknown> & { sopProvenance?: SopProvenance };

export function makeSopProvenance(
  sourceTaskId: string,
  opts: { topic?: string; now?: number } = {},
): SopProvenance {
  return {
    sourceTaskId,
    firstSuccessAt: opts.now ?? Date.now(),
    reuseCount: 0,
    savedTurnsEstimate: 0,
    ...(opts.topic ? { topic: opts.topic } : {}),
  };
}

export function withSopProvenance(
  overview: unknown,
  provenance: SopProvenance,
): DraftOverview {
  const base = overview && typeof overview === 'object' && !Array.isArray(overview)
    ? { ...(overview as Record<string, unknown>) }
    : {};
  return { ...base, sopProvenance: provenance };
}

export function readSopProvenance(overview: unknown): SopProvenance | null {
  if (!overview || typeof overview !== 'object') return null;
  const p = (overview as Record<string, unknown>).sopProvenance as Partial<SopProvenance> | undefined;
  if (!p || typeof p !== 'object' || typeof p.sourceTaskId !== 'string') return null;
  return {
    sourceTaskId: p.sourceTaskId,
    firstSuccessAt: typeof p.firstSuccessAt === 'number' ? p.firstSuccessAt : 0,
    reuseCount: typeof p.reuseCount === 'number' && p.reuseCount > 0 ? Math.floor(p.reuseCount) : 0,
    savedTurnsEstimate: typeof p.savedTurnsEstimate === 'number' && p.savedTurnsEstimate > 0
      ? Math.floor(p.savedTurnsEstimate) : 0,
    ...(typeof p.topic === 'string' ? { topic: p.topic } : {}),
    ...(p.promoted ? { promoted: true } : {}),
  };
}

export function shouldPromoteSop(p: SopProvenance | null): boolean {
  return !!p && p.reuseCount >= SOP_REUSE_MIN_COUNT && p.savedTurnsEstimate > 0;
}

/**
 * 一次任务成功复用某 SOP 后回流计数。
 * 同一 taskId 重复调用幂等；savedTurns 必须 >0 才计入节省轮次。
 */
export function recordSopReuse(
  overview: unknown,
  taskId: string,
  savedTurns: number,
): DraftOverview {
  const prev = readSopProvenance(overview);
  const p: SopProvenance = prev
    ? { ...prev }
    : makeSopProvenance(taskId);
  if (p.sourceTaskId === taskId) return withSopProvenance(overview, p);
  if (prev) {
    p.reuseCount = prev.reuseCount + 1;
    p.savedTurnsEstimate = prev.savedTurnsEstimate + (Number.isFinite(savedTurns) && savedTurns > 0 ? Math.floor(savedTurns) : 0);
  }
  if (shouldPromoteSop(p)) p.promoted = true;
  return withSopProvenance(overview, p);
}

/**
 * 任务收尾时计算需要回流的草稿列表（纯函数，调用方负责落库）。
 * 只回流「关联 topic 命中本次成功经验」且非本任务自身生成的草稿；
 * 同一任务重复调用幂等（recordSopReuse 内部按 taskId 去重）。
 */
export function computeSopReuseUpdates(
  drafts: readonly { id: string; title: string; overview: unknown }[],
  opts: { taskId: string; topics: readonly string[]; savedTurns?: number },
): Array<{ id: string; overview: DraftOverview }> {
  const topics = opts.topics.filter(Boolean);
  if (!opts.taskId || !topics.length) return [];
  const updates: Array<{ id: string; overview: DraftOverview }> = [];
  for (const d of drafts) {
    const p = readSopProvenance(d.overview);
    if (!p || p.sourceTaskId === opts.taskId) continue;
    const related = (p.topic && topics.some((t) => t === p.topic || t.includes(p.topic!) || p.topic!.includes(t)))
      || topics.some((t) => d.title && (d.title.includes(t) || t.includes(d.title)));
    if (!related) continue;
    updates.push({ id: d.id, overview: recordSopReuse(d.overview, opts.taskId, opts.savedTurns ?? 1) });
  }
  return updates;
}
