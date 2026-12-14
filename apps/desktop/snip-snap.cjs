// 截图 P3-1「控件级元素吸附」纯逻辑（对标 PixPin 单击选中按钮/文本块而非整窗，2026-12-14）。
// 无 electron / 无 DOM 依赖，可被 node --test / vitest 直接覆盖。main.cjs 复用之。
//
// 输入来自 UIA 助手 `--ui --point x y` 的一行 JSON：光标命中元素及其祖先矩形链（物理像素）。
//   [{x,y,width,height,name,type,depth}, ...]，depth 0 = 光标处最深元素，越大越外层。

/** 解析助手输出行为对象数组（容错：任何异常 → []）。只保留几何合法的项。 */
function parseElementLine(line) {
  try {
    const arr = JSON.parse(String(line || '').trim());
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((e) => e && Number.isFinite(e.x) && Number.isFinite(e.y)
        && Number.isFinite(e.width) && Number.isFinite(e.height))
      .map((e) => ({
        x: e.x, y: e.y, width: e.width, height: e.height,
        name: String(e.name || ''), type: String(e.type || ''),
        depth: Number.isFinite(e.depth) ? e.depth : 0,
      }));
  } catch {
    return [];
  }
}

/**
 * 从候选矩形链里挑「最该被选中」的一个。
 * 规则（PixPin 体感）：
 *  - 面积下限：太小的（<minSide×minSide）多半是光标/装饰，跳过，除非只有它。
 *  - 面积上限：占屏比超过 maxAreaFrac 的（整窗/整屏背景）不当控件，跳过，除非没有更小的。
 *  - 其余取**面积最小**者 = 最贴近光标处的具体控件。
 * rects 已是同一坐标系（逻辑或物理均可，规则是相对的）。
 */
function pickBestElement(rects, opts) {
  const o = opts || {};
  const minSide = o.minSide != null ? o.minSide : 8;
  const maxAreaFrac = o.maxAreaFrac != null ? o.maxAreaFrac : 0.85;
  const list = Array.isArray(rects) ? rects.filter((r) => r && r.width > 0 && r.height > 0) : [];
  if (!list.length) return null;
  // 参考面积：所有候选里的最大者，近似「所在窗/屏」尺度，用于比例上限
  const maxArea = list.reduce((m, r) => Math.max(m, r.width * r.height), 0);
  const areaCap = maxArea * maxAreaFrac;
  let best = null, bestArea = Infinity, anyWithinCap = false;
  for (const r of list) {
    const a = r.width * r.height;
    if (a > areaCap) continue;            // 像整窗/背景，先排除
    anyWithinCap = true;
    if (a >= minSide * minSide && a < bestArea) { bestArea = a; best = r; }
  }
  if (best) return best;
  // 没有满足面积下限的：退化取最小的
  let tiny = null, tinyArea = Infinity;
  for (const r of list) {
    const a = r.width * r.height;
    if (a < tinyArea) { tinyArea = a; tiny = r; }
  }
  if (tiny && (anyWithinCap || list.length === 1)) return tiny;
  return tiny || null;
}

/**
 * 把物理像素矩形换算成目标显示器内的逻辑像素（与 list-windows 同口径）。
 * b=显示器物理原点，sf=scaleFactor。返回 {x,y,width,height,...} 逻辑坐标，越界裁剪到屏内。
 */
function physicalToLogical(rect, bounds, sf) {
  const s = sf || 1;
  const x = (rect.x - (bounds ? bounds.x * s : 0)) / s;
  const y = (rect.y - (bounds ? bounds.y * s : 0)) / s;
  return { x, y, width: rect.width / s, height: rect.height / s, name: rect.name, type: rect.type, depth: rect.depth };
}

/** 把逻辑矩形 clip 到 [0,sw]×[0,sh]，保留可见部分的真实边界；clip 后过小 → null */
function clipToScreen(rect, sw, sh) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  const x1 = rect.x + rect.width, y1 = rect.y + rect.height;
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const w = Math.min(sw, x1) - x;
  const h = Math.min(sh, y1) - y;
  if (w < 2 || h < 2) return null;
  return { x, y, width: w, height: h };
}

module.exports = { parseElementLine, pickBestElement, physicalToLogical, clipToScreen };
