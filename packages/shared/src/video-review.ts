/**
 * 逐帧批注审片层（2026-12-11 · motlab 机制融合，P3 最小落地）。
 *
 * 只借 motlab 的**审片交互范式**：时间轴逐帧 → 框选/圈注/时间段备注 → selection.json
 * → Agent 按编号逐条改。不引入 WebCodecs 渲染引擎、不建第二套视频模式、不加用户侧按钮。
 *
 * 本模块是纯逻辑（无 DOM / Node 依赖），三端共用：定义 selection.json 的 schema、
 * 校验与「按编号消费」的确定性顺序。真正的 viewer 由调用方复用现有浏览器预览容器。
 */

export type VideoReviewNoteKind = 'box' | 'draw' | 'range';

export interface VideoReviewNote {
  /** 稳定的 1 起编号（Agent 按此逐条处理，编号唯一） */
  id: number;
  /** 场景 id（对应 storyboard.scenes 或 motlab 的 scene 页） */
  sceneId: string;
  /** 批注发生的秒数（逐帧定位，≥0） */
  timeSec: number;
  /** 批注类型：box=拖框 / draw=铅笔圈注 / range=时间段 */
  kind: VideoReviewNoteKind;
  /** 归一化坐标 0~1；box = [x1,y1,x2,y2]，draw = 折线点序列，range 可空 */
  geometry?: number[];
  /** range 的结束秒数（仅 kind='range' 必填，且 > timeSec） */
  endSec?: number;
  /** 用户的备注文字（必填，非空） */
  text: string;
}

export interface VideoReviewSelection {
  schemaVersion: 1;
  /** 关联的视频/项目标识 */
  target: string;
  notes: VideoReviewNote[];
  createdAt?: number;
}

export interface VideoReviewValidationResult {
  ok: boolean;
  errors: string[];
  selection: VideoReviewSelection | null;
}

const KINDS = new Set<VideoReviewNoteKind>(['box', 'draw', 'range']);
const MAX_NOTES = 500;
const MAX_TEXT = 2000;
const MAX_GEOMETRY = 200;

function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function finiteNonNegative(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 校验并归一化 selection.json；任一条非法即整体拒绝（避免 Agent 拿到半截数据） */
export function validateVideoReviewSelection(input: unknown): VideoReviewValidationResult {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ['selection 必须是对象'], selection: null };
  if (input.schemaVersion !== 1) errors.push('schemaVersion 必须为 1');
  const target = typeof input.target === 'string' ? input.target.trim() : '';
  if (!target) errors.push('target 不能为空');

  const rawNotes = Array.isArray(input.notes) ? input.notes : [];
  if (!rawNotes.length) errors.push('notes 不能为空');
  if (rawNotes.length > MAX_NOTES) errors.push(`notes 超过上限 ${MAX_NOTES}`);

  const seenIds = new Set<number>();
  const notes: VideoReviewNote[] = [];
  for (let i = 0; i < Math.min(rawNotes.length, MAX_NOTES); i++) {
    const n = rawNotes[i];
    const at = `notes[${i}]`;
    if (!isObject(n)) { errors.push(`${at} 必须是对象`); continue; }
    const id = Number(n.id);
    if (!Number.isInteger(id) || id < 1) errors.push(`${at}.id 必须是 ≥1 的整数`);
    else if (seenIds.has(id)) errors.push(`${at}.id 重复：${id}`);
    else seenIds.add(id);

    const sceneId = typeof n.sceneId === 'string' ? n.sceneId.trim() : '';
    if (!sceneId) errors.push(`${at}.sceneId 不能为空`);
    if (!finiteNonNegative(n.timeSec)) errors.push(`${at}.timeSec 必须是 ≥0 的有限数`);
    if (!KINDS.has(n.kind)) errors.push(`${at}.kind 必须是 box/draw/range`);

    const text = typeof n.text === 'string' ? n.text.trim().slice(0, MAX_TEXT) : '';
    if (!text) errors.push(`${at}.text 不能为空`);

    const geometry = Array.isArray(n.geometry) ? n.geometry.slice(0, MAX_GEOMETRY) : undefined;
    if (geometry) {
      if (geometry.some((v: unknown) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)) {
        errors.push(`${at}.geometry 必须是 0~1 的归一化坐标`);
      }
      if (n.kind === 'box' && geometry.length !== 4) errors.push(`${at}.geometry box 必须是 [x1,y1,x2,y2]`);
      if (n.kind === 'draw' && geometry.length < 2) errors.push(`${at}.geometry draw 至少 2 个点`);
    }
    if (n.kind === 'range') {
      if (!finiteNonNegative(n.endSec) || n.endSec <= n.timeSec) {
        errors.push(`${at}.endSec 必须 > timeSec`);
      }
    }
    notes.push({
      id,
      sceneId,
      timeSec: Number(n.timeSec) || 0,
      kind: KINDS.has(n.kind) ? n.kind : 'box',
      ...(geometry ? { geometry } : {}),
      ...(finiteNonNegative(n.endSec) ? { endSec: Number(n.endSec) } : {}),
      text,
    });
  }

  if (errors.length) return { ok: false, errors, selection: null };
  return {
    ok: true,
    errors: [],
    selection: {
      schemaVersion: 1,
      target,
      notes: notes.sort((a, b) => a.id - b.id),
      ...(typeof input.createdAt === 'number' ? { createdAt: input.createdAt } : {}),
    },
  };
}

/**
 * 按编号消费：把校验后的批注排成「(编号, 指令文本)」序列，供 Agent 逐条处理。
 * 编号唯一且递增；空批注已在校验阶段拒绝，这里不再触发无意义的重渲染/重跑。
 */
export function toAgentInstructions(selection: VideoReviewSelection): Array<{ id: number; instruction: string }> {
  return [...selection.notes]
    .sort((a, b) => a.id - b.id)
    .map((note) => {
      const where = note.kind === 'range'
        ? `场景 ${note.sceneId} 的 ${note.timeSec.toFixed(2)}s–${note.endSec?.toFixed(2)}s`
        : `场景 ${note.sceneId} 的 ${note.timeSec.toFixed(2)}s`;
      return {
        id: note.id,
        instruction: `批注 #${note.id}（${where}，${note.kind}）：${note.text}。只修改这一处，不动其他内容。`,
      };
    });
}
