// 智造设计 · 简单模式「风水参考」动态分析。
//
// 结论必须基于前端回传的当前楼层真实布局（房间 / 面积 / 门窗 / 入口 / 外包尺寸），
// 不接受任何写死的方位文案；没有可用模型或模型返回异常时直接报错，不静默降级。

import { chatViaRow } from './llm-call.js';
import { extractJsonObject } from './design-room-graph-ai.js';
import { resolveDesignAnalysisCandidates } from './design-model-config.js';

const AI_TIMEOUT_MS = 60_000;
const MAX_ROOMS = 40;
const MAX_OPENINGS = 80;
const MAX_FINDINGS = 8;

export type FengShuiOrientation = 'east' | 'south' | 'west' | 'north';
export type FengShuiFindingLevel = 'info' | 'warning' | 'folk';

const ORIENTATION_LABEL: Record<FengShuiOrientation, string> = {
  east: '东',
  south: '南',
  west: '西',
  north: '北',
};
const LEVELS = new Set<FengShuiFindingLevel>(['info', 'warning', 'folk']);
const OPENING_KINDS = new Set(['door', 'window', 'opening']);

export interface FengShuiEntranceInput {
  side: FengShuiOrientation | null;
  code?: string;
  widthMm?: number;
  roomName?: string;
}

export interface FengShuiRoomInput {
  id: string;
  name: string;
  kind: string;
  areaM2: number;
  centerX: number;
  centerY: number;
}

export interface FengShuiOpeningInput {
  kind: 'door' | 'window' | 'opening';
  code?: string;
  widthMm: number;
  side: FengShuiOrientation | null;
  adjacentRooms: string[];
}

export interface DesignFengShuiRequest {
  userId: string;
  floor: string;
  orientation: FengShuiOrientation;
  outline: { widthMm: number; depthMm: number };
  entrance: FengShuiEntranceInput | null;
  rooms: FengShuiRoomInput[];
  openings: FengShuiOpeningInput[];
}

export interface DesignFengShuiFinding {
  title: string;
  detail: string;
  recommendation?: string;
  level: FengShuiFindingLevel;
}

export interface DesignFengShuiResult {
  orientation: FengShuiOrientation;
  summary: string;
  findings: DesignFengShuiFinding[];
}

export class FengShuiAiError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
    this.name = 'FengShuiAiError';
  }
}

function isOrientation(value: unknown): value is FengShuiOrientation {
  return value === 'east' || value === 'south' || value === 'west' || value === 'north';
}

/** 截断用户/模型文本，避免超长内容进入提示词或响应。 */
function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function positiveNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function finiteNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 解析并收敛前端回传的布局数据。
 * 只做结构校验与字段白名单，不接受模型侧或调用方传入的任意提示词。
 */
export function parseFengShuiRequest(
  body: Record<string, unknown>,
): { ok: true; value: Omit<DesignFengShuiRequest, 'userId'> } | { ok: false; error: string } {
  const orientation = body.orientation;
  if (!isOrientation(orientation)) {
    return { ok: false, error: 'orientation 必须是 east / south / west / north 之一' };
  }
  const outlineRaw = body.outline as Record<string, unknown> | undefined;
  const widthMm = positiveNumber(outlineRaw?.widthMm);
  const depthMm = positiveNumber(outlineRaw?.depthMm);
  if (!widthMm || !depthMm) {
    return { ok: false, error: 'outline 需包含正数 widthMm 与 depthMm' };
  }
  if (!Array.isArray(body.rooms) || body.rooms.length === 0) {
    return { ok: false, error: 'rooms 不能为空：需要当前楼层的真实房间布局' };
  }
  const rooms: FengShuiRoomInput[] = [];
  for (const raw of body.rooms.slice(0, MAX_ROOMS)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = clip(item.id, 80);
    const name = clip(item.name, 60);
    const areaM2 = positiveNumber(item.areaM2);
    const centerX = finiteNumber(item.centerX);
    const centerY = finiteNumber(item.centerY);
    if (!id || !name || !areaM2 || centerX == null || centerY == null) continue;
    rooms.push({
      id,
      name,
      kind: clip(item.kind, 30) || 'other',
      areaM2: Math.round(areaM2 * 100) / 100,
      centerX: Math.round(centerX),
      centerY: Math.round(centerY),
    });
  }
  if (!rooms.length) {
    return { ok: false, error: 'rooms 中没有合法的房间数据（需包含 id、name、areaM2、centerX、centerY）' };
  }

  const openings: FengShuiOpeningInput[] = [];
  if (Array.isArray(body.openings)) {
    for (const raw of body.openings.slice(0, MAX_OPENINGS)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const kind = String(item.kind || '');
      const width = positiveNumber(item.widthMm);
      if (!OPENING_KINDS.has(kind) || !width) continue;
      const adjacentRaw = Array.isArray(item.adjacentRooms) ? item.adjacentRooms : [];
      openings.push({
        kind: kind as FengShuiOpeningInput['kind'],
        ...(clip(item.code, 24) ? { code: clip(item.code, 24) } : {}),
        widthMm: Math.round(width),
        side: isOrientation(item.side) ? item.side : null,
        adjacentRooms: adjacentRaw.map((name) => clip(name, 60)).filter(Boolean).slice(0, 3),
      });
    }
  }

  let entrance: FengShuiEntranceInput | null = null;
  const entranceRaw = body.entrance;
  if (entranceRaw && typeof entranceRaw === 'object') {
    const item = entranceRaw as Record<string, unknown>;
    const width = positiveNumber(item.widthMm);
    const code = clip(item.code, 24);
    const roomName = clip(item.roomName, 60);
    const side = isOrientation(item.side) ? item.side : null;
    if (side || code || roomName) {
      entrance = {
        side,
        ...(code ? { code } : {}),
        ...(width ? { widthMm: Math.round(width) } : {}),
        ...(roomName ? { roomName } : {}),
      };
    }
  }

  return {
    ok: true,
    value: {
      floor: clip(body.floor, 20) || 'floor1',
      orientation,
      outline: { widthMm: Math.round(widthMm), depthMm: Math.round(depthMm) },
      entrance,
      rooms,
      openings,
    },
  };
}

export function buildFengShuiPrompts(request: DesignFengShuiRequest): { system: string; user: string } {
  const system = [
    '你是住宅平面布局顾问，负责结合「当前真实平面数据」与用户选定的大门实际朝向，给出居住环境与文化参考。',
    '你的唯一输出是一个 JSON 对象，不要 Markdown、不要代码块围栏、不要额外解释文字。',
    '硬性规则：',
    '1. 只能依据【当前楼层真实布局】里的房间、面积、门窗与入口信息推理。缺少场外山水、道路、邻居、噪声、实测日照等数据时不得编造，只能提示需现场核实。',
    '2. 不得做吉凶、财运、健康、灾祸等断言；传统说法只能作为民俗文化视角，并同时落到采光、通风、遮阳、隐私、入户动线、防潮保温等可执行建议。',
    '3. 提到房间名、数量、面积、门窗位置时必须与数据一致；不要臆造“门冲床、门对墙、厕所对厨房”等数据没有体现的关系。',
    '4. 用户选择的是大门实际朝向（east=东、south=南、west=西、north=北），入口位置以 entrance 为准。只围绕这个朝向分析，不假设其他入口。',
    '5. 输出 3~6 条 findings，中文，简洁具体；summary 用 1~2 句先概括朝向与当前布局最值得注意的特征。',
    '输出 JSON 结构：',
    '{"summary":"...","findings":[{"title":"...","detail":"...","recommendation":"...","level":"info|warning|folk"}]}',
  ].join('\n');

  const roomLines = request.rooms
    .map((room) => `- ${room.name}（${room.kind}，约 ${room.areaM2}㎡，中心 x=${room.centerX} / y=${room.centerY} mm）`)
    .join('\n');
  const doorLines = request.openings
    .filter((item) => item.kind === 'door')
    .map((item) => `- ${item.code || '门'}：宽 ${item.widthMm}mm，外墙方位 ${item.side ? ORIENTATION_LABEL[item.side] : '未在外墙边'}，关联房间 ${item.adjacentRooms.join('、') || '未识别'}`)
    .join('\n') || '（无）';
  const windowLines = request.openings
    .filter((item) => item.kind === 'window')
    .map((item) => `- ${item.code || '窗'}：宽 ${item.widthMm}mm，外墙方位 ${item.side ? ORIENTATION_LABEL[item.side] : '未在外墙边'}，关联房间 ${item.adjacentRooms.join('、') || '未识别'}`)
    .join('\n') || '（无）';
  const entrance = request.entrance
    ? [
        request.entrance.side ? `位于平面图${ORIENTATION_LABEL[request.entrance.side]}侧` : '方位未落在建筑外缘',
        request.entrance.code ? `编号 ${request.entrance.code}` : '',
        request.entrance.widthMm ? `宽 ${request.entrance.widthMm}mm` : '',
        request.entrance.roomName ? `进入后是「${request.entrance.roomName}」` : '',
      ].filter(Boolean).join('，')
    : '未能从平面门窗中识别出明确入口（不得假设入口位置）';

  const user = [
    `【当前楼层】${request.floor}`,
    `【建筑外包尺寸】${request.outline.widthMm} × ${request.outline.depthMm} mm`,
    `【用户选定的大门实际朝向】${ORIENTATION_LABEL[request.orientation]}（${request.orientation}）`,
    `【识别到的真实入口】${entrance}`,
    `【房间清单（${request.rooms.length} 个）】\n${roomLines}`,
    `【门】\n${doorLines}`,
    `【窗】\n${windowLines}`,
    '请仅依据以上数据输出 JSON 分析结论。',
  ].join('\n\n');

  return { system, user };
}

/** 把模型输出收敛成白名单结构；格式不合法返回 null，由调用方转成明确错误。 */
export function normalizeFengShuiResult(raw: unknown, orientation: FengShuiOrientation): DesignFengShuiResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const object = raw as Record<string, unknown>;
  const summary = clip(object.summary, 400);
  if (!summary || !Array.isArray(object.findings)) return null;
  const findings: DesignFengShuiFinding[] = [];
  for (const item of object.findings.slice(0, MAX_FINDINGS)) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const title = clip(entry.title, 60);
    const detail = clip(entry.detail, 320);
    if (!title || !detail) continue;
    const recommendation = clip(entry.recommendation, 240);
    const levelRaw = String(entry.level || 'info') as FengShuiFindingLevel;
    findings.push({
      title,
      detail,
      ...(recommendation ? { recommendation } : {}),
      level: LEVELS.has(levelRaw) ? levelRaw : 'info',
    });
  }
  if (!findings.length) return null;
  return { orientation, summary, findings };
}

/**
 * 调大模型基于真实布局做分析。
 * 没有模型 / 调用失败 / 输出非 JSON 均抛 FengShuiAiError，由路由转成可读错误。
 */
export async function generateFengShuiAnalysis(request: DesignFengShuiRequest): Promise<DesignFengShuiResult> {
  const candidates = resolveDesignAnalysisCandidates(request.userId).slice(0, 4);
  if (!candidates.length) {
    throw new FengShuiAiError(
      '没有可用的对话模型，请先在「模型平台」配置并启用一个 LLM 后再使用风水参考',
      'LLM_NOT_CONFIGURED',
      412,
    );
  }

  const { system, user } = buildFengShuiPrompts(request);
  let lastError: FengShuiAiError | null = null;
  for (const model of candidates) {
    let content = '';
    try {
      const response = await chatViaRow(
        model,
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        { maxTokens: 1800, temperature: 0.4, signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );
      content = response.content || '';
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const message = error instanceof Error ? error.message : String(error);
      if (name === 'AbortError' || name === 'TimeoutError') {
        lastError = new FengShuiAiError(`${model.label} 响应超时，请稍后重试`, 'AI_TIMEOUT', 504);
      } else if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up/i.test(message)) {
        lastError = new FengShuiAiError(`${model.label} 连接失败，请检查网络或模型平台配置`, 'AI_CALL_FAILED', 502);
      } else {
        lastError = new FengShuiAiError(`${model.label} 调用失败：${message}`, 'AI_CALL_FAILED', 502);
      }
      continue;
    }

    const parsed = extractJsonObject(content);
    if (!parsed) {
      lastError = new FengShuiAiError(`${model.label} 返回格式异常（不是 JSON 分析结果），请重试`, 'AI_FORMAT_INVALID', 502);
      continue;
    }
    const normalized = normalizeFengShuiResult(parsed, request.orientation);
    if (!normalized) {
      lastError = new FengShuiAiError(`${model.label} 没有给出可用的分析结论，请重试`, 'AI_RESULT_EMPTY', 502);
      continue;
    }
    return normalized;
  }
  throw lastError ?? new FengShuiAiError('风水参考分析失败，请稍后重试', 'AI_CALL_FAILED', 502);
}
