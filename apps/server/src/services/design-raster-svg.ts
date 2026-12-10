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
