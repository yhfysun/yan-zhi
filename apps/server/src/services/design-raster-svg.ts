// 智造设计 · 栅格识别结果（模型返回的 SVG）纯清洗与校验。
//
// 为什么独立成文件：栅格服务主体（design-raster-floorplan-ai.ts）耦合 DB 取模型行与
// LLM 调用，难以做纯单测；而"模型吐回来的 SVG 文本怎么清理、哪些一律拒绝入库"是
// T4 的关键护栏（绝不绕过确定性解析器、绝不静默放过位图/transform）。把这段逻辑抽到
// 零依赖叶子模块后，可在不触碰网络/数据库的前提下完整回归。

export interface RasterSvgGuard {
  ok: boolean;
  /** ok=false 时给用户的可读中文原因；ok=true 时为空串 */
  message: string;
}

export interface RasterSvgFromJsonResult {
  svg: string;
  warnings: string[];
}

const VALID_KINDS = new Set([
  'living', 'bedroom', 'elderBedroom', 'dining', 'kitchen', 'bathroom',
  'storage', 'farmTool', 'corridor', 'stair', 'terrace',
]);

const KIND_ALIASES: Record<string, string> = {
  living: 'living', '客厅': 'living', '起居室': 'living', '堂屋': 'living',
  bedroom: 'bedroom', '卧室': 'bedroom', '主卧': 'bedroom', '次卧': 'bedroom', '书房': 'bedroom',
  elderBedroom: 'elderBedroom', '老人房': 'elderBedroom',
  dining: 'dining', '餐厅': 'dining', '餐厨': 'dining',
  kitchen: 'kitchen', '厨房': 'kitchen',
  bathroom: 'bathroom', '卫生间': 'bathroom', '厕所': 'bathroom', '洗手间': 'bathroom',
  storage: 'storage', '储藏': 'storage', '储物间': 'storage',
  farmTool: 'farmTool', '农机': 'farmTool', '农具间': 'farmTool', '车库': 'storage',
  corridor: 'corridor', '走廊': 'corridor', '过道': 'corridor', '玄关': 'corridor', '门厅': 'corridor',
  stair: 'stair', '楼梯': 'stair',
  terrace: 'terrace', '露台': 'terrace', '阳台': 'terrace',
};

function finiteNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isFinite(n) ? n : null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeRoomKind(rawKind: unknown, rawName: unknown): string {
  const kind = typeof rawKind === 'string' ? rawKind.trim() : '';
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  return KIND_ALIASES[kind]
    || KIND_ALIASES[kind.toLowerCase()]
    || KIND_ALIASES[name]
    || (VALID_KINDS.has(kind) ? kind : 'storage');
}

function decodeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 弱视觉模型更容易稳定输出“归一化房间 JSON”，而不是手写 SVG。
 * 这里把 JSON 房间表确定性地转成与 parser 完全一致的 SVG，并做边界钳位与重叠提示。
 */
export function rasterJsonToSvg(
  raw: unknown,
  scaleMmPerUnit = 1,
): RasterSvgFromJsonResult | null {
  let root = recordOf(raw);
  if (!root) return null;
  if (root.svg && typeof root.svg === 'object' && !Array.isArray(root.svg)) {
    root = recordOf(root.svg);
    if (!root) return null;
  }
  if (root.data && typeof root.data === 'object' && !Array.isArray(root.data) && !root.floors && !root.rooms) {
    root = recordOf(root.data);
    if (!root) return null;
  }

  const rawFloors: Array<Record<string, unknown>> = Array.isArray(root.floors)
    ? root.floors.map(recordOf).filter((item): item is Record<string, unknown> => !!item)
    : Array.isArray(root.rooms)
      ? [{ floor: 1, width: root.width, depth: root.depth, rooms: root.rooms }]
      : [];
  if (!rawFloors.length) return null;

  const scale = Number.isFinite(scaleMmPerUnit) && scaleMmPerUnit > 0 ? scaleMmPerUnit : 1;
  const warnings = new Set<string>();
  const parts: string[] = [];
  let maxRight = 0;
  let maxBottom = 0;
  let generated = 0;

  rawFloors.forEach((floorRaw, floorIndex) => {
    const floor = Math.max(1, Math.trunc(finiteNumber(floorRaw.floor) ?? floorIndex + 1));
    const roomsRaw = Array.isArray(floorRaw.rooms)
      ? floorRaw.rooms.map(recordOf).filter((item): item is Record<string, unknown> => !!item)
      : [];
    if (!roomsRaw.length) return;

    const rawRooms = roomsRaw.map((room) => {
      const x = finiteNumber(room.x ?? room.left) ?? 0;
      const y = finiteNumber(room.y ?? room.top) ?? 0;
      const width = finiteNumber(room.w ?? room.width) ?? 0;
      const height = finiteNumber(room.h ?? room.height ?? room.depth) ?? 0;
      const name = typeof room.name === 'string'
        ? room.name.trim()
        : typeof room.label === 'string'
          ? room.label.trim()
          : '';
      return { room, x, y, width, height, name };
    }).filter((item) => item.width > 0 && item.height > 0);
    if (!rawRooms.length) return;

    const explicitWidth = finiteNumber(floorRaw.width);
    const explicitDepth = finiteNumber(floorRaw.depth);
    const derivedWidth = Math.max(...rawRooms.map((item) => item.x + item.width), 1);
    const derivedDepth = Math.max(...rawRooms.map((item) => item.y + item.height), 1);
    const canvasWidth = explicitWidth && explicitWidth > 0 ? explicitWidth : derivedWidth;
    const canvasDepth = explicitDepth && explicitDepth > 0 ? explicitDepth : derivedDepth;
    const longSide = Math.max(canvasWidth, canvasDepth, 1);
    // 归一化平面统一映射到长边 12m；不依赖模型给的是 0..100 还是 0..1000。
    const toMm = (value: number): number => (value / longSide) * 12_000;
    const totalWidth = toMm(canvasWidth);
    const totalDepth = toMm(canvasDepth);
    const outputWidth = totalWidth / scale;
    const outputDepth = totalDepth / scale;
    const toUserUnit = (mm: number): number => Math.round((mm / scale) * 10) / 10;
    const normalizedRooms = rawRooms.map((item) => {
      const x = Math.max(0, Math.min(totalWidth - 300, toMm(item.x)));
      const y = Math.max(0, Math.min(totalDepth - 300, toMm(item.y)));
      const width = Math.min(Math.max(0, totalWidth - x), toMm(item.width));
      const height = Math.min(Math.max(0, totalDepth - y), toMm(item.height));
      return { ...item, xMm: x, yMm: y, widthMm: width, depthMm: height };
    }).filter((item) => item.widthMm >= 300 && item.depthMm >= 300);

    for (let i = 0; i < normalizedRooms.length; i += 1) {
      for (let j = i + 1; j < normalizedRooms.length; j += 1) {
        const a = normalizedRooms[i];
        const b = normalizedRooms[j];
        const ox = Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
        const oy = Math.min(a.yMm + a.depthMm, b.yMm + b.depthMm) - Math.max(a.yMm, b.yMm);
        if (ox > 100 && oy > 100) {
          warnings.add(`第 ${floor} 层有房间轮廓重叠，已保留识别位置，应用后请复核`);
          break;
        }
      }
    }

    for (const [index, room] of normalizedRooms.entries()) {
      generated += 1;
      const kind = normalizeRoomKind(room.room.kind ?? room.room.type, room.name);
      const name = room.name || kind;
      const id = `room-${floor}-${index + 1}`;
      const x = toUserUnit(room.xMm);
      const y = toUserUnit(room.yMm);
      const width = toUserUnit(room.widthMm);
      const height = toUserUnit(room.depthMm);
      maxRight = Math.max(maxRight, x + width);
      maxBottom = Math.max(maxBottom, y + height);
      parts.push(
        `<rect id="${id}" data-room-id="${id}" data-kind="${kind}" data-name="${decodeXml(name)}" `
        + `data-floor="${floor}" x="${x}" y="${y}" width="${width}" height="${height}" `
        + 'fill="none" stroke="#111827"/>',
      );
    }
    maxRight = Math.max(maxRight, outputWidth);
    maxBottom = Math.max(maxBottom, outputDepth);
  });

  if (!generated || !parts.length) return null;
  const width = Math.max(1, Math.round(maxRight * 10) / 10);
  const height = Math.max(1, Math.round(maxBottom * 10) / 10);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`,
    warnings: [...warnings],
  };
}

/**
 * 拆掉大模型常见的脏包裹：Markdown 代码围栏（```svg / ```json / ```）、
 * 前导 <?xml ...?> 声明与 <!DOCTYPE svg>，以及首尾空白。
 * 只做"剥外壳"，不解析、不改坐标，保证后续仍交给 parseFloorplanSvg 确定性处理。
 */
export function unwrapModelSvg(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  // 代码围栏：去掉第一行的 ```lang 与最后一行的 ```
  const fence = /^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/;
  const fenced = fence.exec(text);
  if (fenced) text = fenced[1].trim();
  // XML 声明与 doctype（可能出现在围栏内外）
  text = text.replace(/<\?xml[^>]*\?>/gi, '').trim();
  text = text.replace(/<!doctype[^>]*>/gi, '').trim();
  return text;
}

/**
 * 对拆壳后的 SVG 文本做入库前护栏，返回 ok=false + 原因 表示应拒绝：
 *   - 空 / 非文本
 *   - 仍含内嵌位图 <image>（栅格没法结构化）
 *   - 含带 transform 的分组（坐标换算不受支持）
 *   - 没有任何 <rect>（没有房间矩形）
 * 这些判据与解析器/既有服务保持一致，避免"绕过确定性解析器另搞一套识别"。
 */
export function guardRasterSvg(svg: string): RasterSvgGuard {
  const value = typeof svg === 'string' ? svg.trim() : '';
  if (!value) return { ok: false, message: 'AI 返回结果里没有可解析的 svg 内容，请重试' };
  if (/<image\b/i.test(value)) return { ok: false, message: 'AI 返回的 SVG 仍包含位图，不能入库' };
  if (/<g\b[^>]*\stransform\s*=/i.test(value)) return { ok: false, message: 'AI 返回的 SVG 包含 transform，不能入库' };
  if (!/<rect\b/i.test(value)) return { ok: false, message: 'AI 矢量化结果没有房间矩形，请重试' };
  return { ok: true, message: '' };
}
