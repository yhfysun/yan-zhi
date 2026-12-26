// 智造设计 · 路径 B：服务端校验应用导出的结构化几何载荷。
// 校验通过后原样透传给本机推理网关，网关按 mask 合成，不再从位图颜色阈值猜几何。

import {
  DESIGN_GEOMETRY_SCHEMA,
  DESIGN_GEOMETRY_SCHEMA_VERSION,
  type DesignGeometryAssetBundle,
  type DesignGeometryConditions,
  type DesignGeometryPayload,
} from '@yan-zhi/shared';

const MAX_LINEWORK_SVG_CHARS = 4 * 1024 * 1024;
const MAX_MASK_DATA_URL_CHARS = 4 * 1024 * 1024;
const MAX_LIST_ITEMS = 2000;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/i;
const OPENING_KINDS = new Set(['door', 'window', 'opening']);
const FURNITURE_KINDS = new Set([
  'cabinet', 'appliance', 'seating', 'table', 'bed', 'sanitary', 'tv', 'aircon', 'decor',
]);
const FURNITURE_SHAPES = new Set(['rect', 'circle']);

export type DesignGeometryPayloadParseResult =
  | { ok: true; value: DesignGeometryPayload }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

function isText(value: unknown, max = 240): value is string {
  return typeof value === 'string' && value.length <= max;
}

function isPngDataUrl(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= MAX_MASK_DATA_URL_CHARS
    && PNG_DATA_URL.test(value);
}

function validateRooms(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) return 'rooms 必须是数组且不超过 2000 项';
  for (const room of value) {
    if (!isRecord(room)) return 'rooms 项必须是对象';
    if (!isText(room.id, 120) || !isText(room.roomId, 120) || !isText(room.name, 160)) {
      return 'rooms 项缺少合法的 id / roomId / name';
    }
    if (!isFiniteNumber(room.areaM2) || room.areaM2 < 0) return 'rooms.areaM2 必须是非负数字';
    if (!Array.isArray(room.polygon) || room.polygon.length > 512 || !room.polygon.every(isPoint)) {
      return 'rooms.polygon 必须是坐标点数组';
    }
    if (!isPoint(room.center)) return 'rooms.center 必须是 [x, y]';
    if (!isText(room.maskColor, 40)) return 'rooms.maskColor 必须是颜色字符串';
  }
  return null;
}

function validateOpenings(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) return 'openings 必须是数组且不超过 2000 项';
  for (const opening of value) {
    if (!isRecord(opening)) return 'openings 项必须是对象';
    if (!isText(opening.id, 120) || !isText(opening.code, 40) || !isText(opening.wallId, 120)) {
      return 'openings 项缺少合法的 id / code / wallId';
    }
    if (!OPENING_KINDS.has(String(opening.kind))) return 'openings.kind 非法';
    if (!isFiniteNumber(opening.center) || !isFiniteNumber(opening.width) || opening.width < 0) {
      return 'openings.center / width 非法';
    }
    if (typeof opening.double !== 'boolean') return 'openings.double 必须是布尔值';
    if (opening.swing !== undefined && opening.swing !== 1 && opening.swing !== -1) {
      return 'openings.swing 只能是 1 或 -1';
    }
    if (!isRecord(opening.span) || !isPoint(opening.span.a) || !isPoint(opening.span.b)) {
      return 'openings.span 必须包含 a / b 两个坐标点';
    }
  }
  return null;
}

function validateFurniture(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) return 'furniture 必须是数组且不超过 2000 项';
  for (const item of value) {
    if (!isRecord(item)) return 'furniture 项必须是对象';
    if (!isText(item.id, 120) || !isText(item.name, 160) || !isText(item.roomId, 120)) {
      return 'furniture 项缺少合法的 id / name / roomId';
    }
    if (!FURNITURE_KINDS.has(String(item.kind)) || !FURNITURE_SHAPES.has(String(item.shape))) {
      return 'furniture.kind / shape 非法';
    }
    for (const key of ['x', 'y', 'w', 'h', 'height', 'rotation'] as const) {
      if (!isFiniteNumber(item[key])) return `furniture.${key} 必须是数字`;
    }
    if (!isPoint(item.center)) return 'furniture.center 必须是 [x, y]';
  }
  return null;
}

function validateConditions(value: unknown): { error?: string; value?: DesignGeometryConditions } {
  if (!isRecord(value)) return { error: 'geometry.conditions 必须是对象' };
  if (value.schema !== DESIGN_GEOMETRY_SCHEMA) return { error: `geometry.conditions.schema 必须为 ${DESIGN_GEOMETRY_SCHEMA}` };
  if (value.schemaVersion !== DESIGN_GEOMETRY_SCHEMA_VERSION) return { error: 'geometry.conditions.schemaVersion 必须为 1' };
  if (!isText(value.floor, 120) || !isText(value.floorLabel, 160)) return { error: 'conditions 缺少合法的 floor / floorLabel' };
  if (!isFiniteNumber(value.storey_count) || !Number.isInteger(value.storey_count) || value.storey_count < 1 || value.storey_count > 200) {
    return { error: 'conditions.storey_count 必须是 1~200 的整数' };
  }
  if (!isFiniteNumber(value.width_mm) || !isFiniteNumber(value.depth_mm) || value.width_mm < 0 || value.depth_mm < 0) {
    return { error: 'conditions.width_mm / depth_mm 必须是非负数字' };
  }
  const error = validateRooms(value.rooms) || validateOpenings(value.openings) || validateFurniture(value.furniture);
  if (error) return { error };
  return { value: value as unknown as DesignGeometryConditions };
}

function validateAssets(value: unknown): { error?: string; value?: DesignGeometryAssetBundle } {
  if (!isRecord(value)) return { error: 'geometry.assets 必须是对象' };
  const linework = value.linework_svg;
  if (typeof linework !== 'string' || !linework.trim() || linework.length > MAX_LINEWORK_SVG_CHARS) {
    return { error: 'geometry.assets.linework_svg 不能为空且不能超过 4MB' };
  }
  if (!/<svg\b/i.test(linework.slice(0, 240))) return { error: 'geometry.assets.linework_svg 必须是 SVG' };
  if (/<text\b/i.test(linework)) return { error: 'geometry.assets.linework_svg 不能包含文字标注' };
  const planSvg = value.plan_svg;
  if (planSvg !== undefined) {
    if (typeof planSvg !== 'string' || !planSvg.trim() || planSvg.length > MAX_LINEWORK_SVG_CHARS) {
      return { error: 'geometry.assets.plan_svg 不能为空且不能超过 4MB' };
    }
    if (!/<svg\b/i.test(planSvg.slice(0, 240))) return { error: 'geometry.assets.plan_svg 必须是 SVG' };
  }
  for (const key of ['wall_mask_png', 'opening_mask_png', 'room_mask_png'] as const) {
    if (!isPngDataUrl(value[key])) return { error: `geometry.assets.${key} 必须是 PNG data URL` };
  }
  for (const key of ['contour_mask_png', 'furniture_mask_png', 'overlay_png'] as const) {
    if (value[key] !== undefined && !isPngDataUrl(value[key])) {
      return { error: `geometry.assets.${key} 必须是 PNG data URL` };
    }
  }
  const palette = value.room_mask_palette;
  if (palette !== undefined) {
    if (!isRecord(palette)) return { error: 'geometry.assets.room_mask_palette 必须是对象' };
    for (const [roomId, color] of Object.entries(palette)) {
      if (!isText(roomId, 120) || !isText(color, 40)) return { error: 'room_mask_palette 必须是房间到颜色的映射' };
    }
  }
  return {
    value: {
      linework_svg: linework,
      ...(typeof planSvg === 'string' ? { plan_svg: planSvg } : {}),
      wall_mask_png: value.wall_mask_png as string,
      opening_mask_png: value.opening_mask_png as string,
      room_mask_png: value.room_mask_png as string,
      ...(typeof value.contour_mask_png === 'string' ? { contour_mask_png: value.contour_mask_png } : {}),
      ...(typeof value.furniture_mask_png === 'string' ? { furniture_mask_png: value.furniture_mask_png } : {}),
      ...(typeof value.overlay_png === 'string' ? { overlay_png: value.overlay_png } : {}),
      ...(palette ? { room_mask_palette: palette as Record<string, string> } : {}),
    },
  };
}

/** 校验可选的结构化几何载荷；缺失时由路由决定跳过。 */
export function parseDesignGeometryPayload(raw: unknown): DesignGeometryPayloadParseResult {
  if (!isRecord(raw)) return { ok: false, error: 'geometry 必须是对象' };
  if (raw.schema !== DESIGN_GEOMETRY_SCHEMA) return { ok: false, error: `geometry.schema 必须为 ${DESIGN_GEOMETRY_SCHEMA}` };
  if (raw.schemaVersion !== DESIGN_GEOMETRY_SCHEMA_VERSION) return { ok: false, error: 'geometry.schemaVersion 必须为 1' };
  const conditions = validateConditions(raw.conditions);
  if (conditions.error || !conditions.value) return { ok: false, error: conditions.error || 'geometry.conditions 非法' };
  const assets = validateAssets(raw.assets);
  if (assets.error || !assets.value) return { ok: false, error: assets.error || 'geometry.assets 非法' };
  return {
    ok: true,
    value: {
      schema: DESIGN_GEOMETRY_SCHEMA,
      schemaVersion: DESIGN_GEOMETRY_SCHEMA_VERSION,
      conditions: conditions.value,
      assets: assets.value,
    },
  };
}

/** 管理后台请求日志只记录结构摘要，不落盘整份 mask base64。 */
export function summarizeDesignGeometryPayload(payload: DesignGeometryPayload): Record<string, unknown> {
  const { conditions, assets } = payload;
  return {
    storey_count: conditions.storey_count,
    floor: conditions.floor,
    floorLabel: conditions.floorLabel,
    rooms: conditions.rooms.length,
    openings: conditions.openings.length,
    furniture: conditions.furniture.length,
    linework_svg_bytes: Buffer.byteLength(assets.linework_svg, 'utf8'),
    masks: [
      'wall_mask_png',
      'opening_mask_png',
      'room_mask_png',
      ...(assets.contour_mask_png ? ['contour_mask_png'] : []),
      ...(assets.furniture_mask_png ? ['furniture_mask_png'] : []),
      ...(assets.overlay_png ? ['overlay_png'] : []),
    ],
  };
}
