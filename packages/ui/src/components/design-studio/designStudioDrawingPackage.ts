import {
  deriveDesignSiteContext,
  validateJiangxiRuralPlan,
  type JiangxiPlanReview,
} from '@yan-zhi/shared';
import { roomArea } from './designStudioGeometry';
import { buildJiangxiRuralPlanInput } from './designStudioJiangxiReview';
import {
  planOpeningSchedule,
  planRoomPolygons,
} from './designStudioPlanStore';
import { allFloorIds, floorLabel, floorModels } from './designStudioFloors';
import { createSitePlanSvg, currentSitePlan } from './designStudioSitePlan';
import { designSiteState } from './designStudioSiteStore';
import { designSiteContextInput } from './designStudioContextStore';
import { createPlanSvg } from './designStudioModel';
import type { DesignFloor } from './designStudioModel';

/**
 * 图纸交付包。
 *
 * 说明（重要）：本模块产出**打印就绪 HTML**，浏览器里 Ctrl/Cmd+P 即可存为 A3 横向 PDF，
 * 中文字体由系统承担。仓库内没有 PDF 写入依赖（只有 pdfjs 阅读器），
 * 自己拼 PDF 需要内嵌 CJK 字体才能正确显示中文，因此不走这条路 —— 宁可用浏览器打印，
 * 也不输出一份中文变方框的假 PDF。
 */

export interface AreaScheduleRow {
  floor: DesignFloor;
  floorLabel: string;
  name: string;
  areaM2: number;
}

export interface AreaScheduleSummary {
  rows: AreaScheduleRow[];
  byFloor: Array<{ floor: DesignFloor; label: string; totalM2: number }>;
  totalM2: number;
}

/** 面积表：按当前平面 store 的真实房间多边形算，整层写入 / 拉伸后依然准确 */
export function areaSchedule(floor?: DesignFloor): AreaScheduleRow[] {
  const floors = floor ? [floor] : floorModels().map((model) => model.id as DesignFloor);
  const rows: AreaScheduleRow[] = [];
  for (const item of floors) {
    for (const room of planRoomPolygons(item)) {
      const areaM2 = roomArea(room);
      if (!Number.isFinite(areaM2) || areaM2 <= 0) continue;
      rows.push({ floor: item, floorLabel: floorLabel(item), name: room.name, areaM2 });
    }
  }
  return rows;
}

export function areaScheduleSummary(): AreaScheduleSummary {
  const rows = areaSchedule();
  const byFloor = new Map<DesignFloor, number>();
  for (const row of rows) byFloor.set(row.floor, round1((byFloor.get(row.floor) ?? 0) + row.areaM2));
  return {
    rows,
    byFloor: [...byFloor.entries()].map(([floor, totalM2]) => ({ floor, label: floorLabel(floor), totalM2 })),
    totalM2: round1(rows.reduce((sum, row) => sum + row.areaM2, 0)),
  };
}

export interface DrawingPackage {
  html: string;
  sheets: string[];
  warnings: string[];
}

export interface DrawingPackageOptions {
  projectName?: string;
  revision?: number;
  date?: string;
  scale?: string;
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 生成图集 HTML：封面说明 → 总平面 → 各层平面 → 门窗表 → 面积表 → 规则审查。
 * 每张图一个 `.sheet`，`@page` 为 A3 横向，打印即成 PDF。
 */
export function createDrawingPackage(options: DrawingPackageOptions = {}): DrawingPackage {
  const warnings: string[] = [];
  const sheets: Sheet[] = [];

  const site = designSiteState();
  const sitePlan = currentSitePlan();
  const floors = allFloorIds() as DesignFloor[];
  const builtFloors = floors.filter((floor) => planRoomPolygons(floor).length > 0);

  if (sitePlan.issues.some((issue) => issue.level === 'error')) {
    warnings.push('总平面存在阻断问题（建筑超出基地），总平面图仅供参考');
  }

  const project = `江西农村宅基地住宅 · 基地 ${round1(site.plotWidthMm / 1000)}m×${round1(site.plotDepthMm / 1000)}m`;

  // ---- 封面 / 设计说明 ----
  const context = deriveDesignSiteContext(designSiteContextInput());
  const review: JiangxiPlanReview = validateJiangxiRuralPlan(buildJiangxiRuralPlanInput());
  const softNotes = context.findings.filter((c) => c.kind === 'folk-preference');
  const hardNotes = context.findings.filter((c) => c.kind !== 'folk-preference');

  sheets.push(sheet(
    '设计说明与依据',
    `
<h2>项目概况</h2>
<ul>
  <li>${esc(project)}</li>
  <li>层数：${floorModels().length} 层（${floorModels().map((m) => floorLabel(m.id)).join(' / ')}）</li>
  <li>建筑占地：${sitePlan.metrics.buildingFootprintM2} ㎡ · 建筑面积合计：${areaScheduleSummary().totalM2} ㎡</li>
  <li>建筑密度：${sitePlan.metrics.buildingCoveragePercent} % · 宅基地限额：${sitePlan.metrics.homesteadLimitM2} ㎡</li>
  <li>硬地铺装 ${sitePlan.metrics.pavedAreaM2} ㎡ · 软地 ${sitePlan.metrics.gardenAreaM2} ㎡ · 围墙 ${round1(sitePlan.metrics.wallTotalLengthMm / 1000)} m</li>
</ul>
<h2>环境上下文结论</h2>
<ul>
${hardNotes.map((c) => `<li>${esc(c.message)}</li>`).join('') || '<li>未采集到环境上下文输入</li>'}
</ul>
${softNotes.length > 0 ? `<h2>民俗偏好（软性参考，非强制）</h2>
<ul>
${softNotes.map((c) => `<li class="soft">${esc(c.message)}</li>`).join('')}
</ul>` : ''}
<h2>规则审查</h2>
<p>结论：${review.summary.blocked ? '存在阻断项，需修正后报建' : '可继续深化'}（error ${review.summary.errors} / warning ${review.summary.warnings} / pass ${review.summary.passed}）</p>
<ul>
${review.findings.map((f) => `<li class="${f.status}">[${esc(f.status)}] ${esc(f.message)}</li>`).join('') || '<li>无</li>'}
</ul>
<h2>出图约定</h2>
<ul>
  <li>平面与总平单位 mm，1:1 建模；打印比例 1:100（A3 横向）。</li>
  <li>坐标 y 轴：几何内部向北，图纸上北下南，临路侧落在图下方。</li>
  <li>本图集中面积、门窗数量均由当前模型实时推导，改模型重出图即同步。</li>
</ul>`,
  ));

  // ---- 总平面 ----
  sheets.push(sheet('总平面图', createSitePlanSvg(sitePlan), true));

  // ---- 各层平面 ----
  for (const floor of builtFloors) {
    sheets.push(sheet(`${floorLabel(floor)} 平面图`, createPlanSvg(floor), true));
  }
  if (builtFloors.length === 0) {
    warnings.push('当前没有已绘制平面的楼层，图集未包含平面图纸');
  }

  // ---- 门窗表 ----
  const scheduleRows = builtFloors.flatMap((floor) =>
    planOpeningSchedule(floor).map((row) => ({ floor, ...row })),
  );
  const merged = mergeOpeningRows(scheduleRows);
  sheets.push(sheet(
    '门窗表',
    `
${table(
  ['楼层', '编号', '名称', '宽(mm)', '窗台/门槛(mm)', '洞口高(mm)', '数量'],
  merged.map((row) => [
    row.floors.map(floorLabel).join(' / '),
    row.code,
    row.name,
    String(row.width),
    String(row.bottom),
    String(row.top),
    String(row.count),
  ]),
)}
${merged.length === 0 ? '<p class="warn">当前模型没有带编号的门窗，请先绘制或由 AI 方案写入。</p>' : ''}`,
  ));

  // ---- 面积表 ----
  const summary = areaScheduleSummary();
  sheets.push(sheet(
    '面积表',
    `
${table(
  ['楼层', '房间', '面积(㎡)'],
  summary.rows.map((row) => [row.floorLabel, row.name, String(row.areaM2)]),
)}
<h2>分层小计</h2>
${table(
  ['楼层', '套内面积合计(㎡)'],
  summary.byFloor.map((row) => [row.label, String(row.totalM2)]),
)}
<p><strong>全楼合计：${summary.totalM2} ㎡</strong>（按房间净面积累加，不含墙体）</p>`,
  ));

  const meta = {
    projectName: options.projectName?.trim() || project,
    revision: Math.max(1, Math.round(options.revision ?? 1)),
    date: options.date?.trim() || new Date().toISOString().slice(0, 10),
    scale: options.scale?.trim() || '1:100',
  };
  const directory = table(
    ['序号', '图名', '图幅', '比例'],
    [
      ['00', '图纸目录', 'A3 横向', meta.scale],
      ...sheets.map((item, index) => [
        String(index + 1).padStart(2, '0'),
        item.title,
        'A3 横向',
        meta.scale,
      ]),
    ],
  );
  sheets.unshift(sheet('图纸目录', directory));

  return {
    html: document(sheets, meta),
    sheets: sheets.map((s) => s.title),
    warnings,
  };
}

interface Sheet {
  title: string;
  body: string;
  landscapeFull?: boolean;
}

function sheet(title: string, body: string, landscapeFull = false): Sheet {
  return { title, body, landscapeFull };
}

function document(
  sheets: Sheet[],
  meta: { projectName: string; revision: number; date: string; scale: string },
): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${esc(meta.projectName)} 图集</title>
<style>
  @page { size: A3 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #111; }
  .sheet { page-break-after: always; border: 1.2mm solid #111; padding: 6mm; margin: 0 0 8mm; background: #fff; }
  .sheet-frame { min-height: 180mm; display: flex; flex-direction: column; }
  .sheet-content { flex: 1; min-height: 0; }
  .sheet-titleblock { display: grid; grid-template-columns: 2fr 1.2fr 0.8fr 0.8fr; border-top: 0.6mm solid #111; margin-top: 4mm; font-size: 8.5pt; }
  .sheet-titleblock div { padding: 1.6mm 2mm; border-right: 0.25mm solid #666; }
  .sheet-titleblock div:last-child { border-right: 0; }
  .sheet:last-child { page-break-after: auto; }
  .sheet h1 { font-size: 18pt; margin: 0 0 4mm; border-bottom: 0.6mm solid #111; padding-bottom: 2mm; }
  .sheet h2 { font-size: 12pt; margin: 5mm 0 2mm; }
  .sheet ul { margin: 0 0 3mm; padding-left: 6mm; }
  .sheet li { font-size: 9.5pt; line-height: 1.7; }
  .sheet li.soft { color: #7a5a00; }
  .sheet li.error { color: #b00020; }
  .sheet li.warning { color: #7a5a00; }
  .sheet li.pass { color: #14653a; }
  svg { width: 100%; height: auto; display: block; border: 0.3mm solid #ccc; }
  table { border-collapse: collapse; width: 100%; font-size: 9pt; }
  th, td { border: 0.25mm solid #666; padding: 1.4mm 2mm; text-align: left; }
  th { background: #f1efe9; }
  .warn { color: #b00020; font-size: 9.5pt; }
  .print-tip { padding: 4mm; background: #f7f4ec; font-size: 9.5pt; }
  @media print { .no-print { display: none !important; } .sheet { margin: 0; border-width: 0.8mm; } }
</style>
</head>
<body>
<div class="no-print print-tip">
  本页是打印就绪图集：按 <strong>Ctrl / Cmd + P</strong> → 纸张 A3、方向横向 → 目标「另存为 PDF」即可出图。
</div>
${sheets.map((s) => `<section class="sheet"><div class="sheet-frame"><div class="sheet-content"><h1>${esc(s.title)}</h1>${s.body}</div><footer class="sheet-titleblock"><div>项目：${esc(meta.projectName)}</div><div>图名：${esc(s.title)}</div><div>版次：rev ${meta.revision}<br/>日期：${esc(meta.date)}</div><div>比例：${esc(meta.scale)}<br/>单位：mm</div></footer></div></section>`).join('\n')}
</body>
</html>`;
}

function table(headers: string[], rows: string[][]): string {
  const head = headers.map((h) => `<th>${esc(h)}</th>`).join('');
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`)
    .join('');
  return rows.length > 0
    ? `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
    : `<p class="warn">暂无可展示的图纸数据，先生成或导入图纸</p>`;
}

interface MergedOpeningRow {
  code: string;
  name: string;
  width: number;
  bottom: number;
  top: number;
  count: number;
  floors: DesignFloor[];
}

function mergeOpeningRows(
  rows: Array<{ floor: DesignFloor; code: string; name: string; width: number; bottom: number; top: number; count: number }>,
): MergedOpeningRow[] {
  const map = new Map<string, MergedOpeningRow>();
  for (const row of rows) {
    const key = `${row.code}|${row.width}|${row.bottom}|${row.top}`;
    const found = map.get(key);
    if (found) {
      found.count += row.count;
      if (!found.floors.includes(row.floor)) found.floors.push(row.floor);
    } else {
      map.set(key, {
        code: row.code,
        name: row.name,
        width: row.width,
        bottom: row.bottom,
        top: row.top,
        count: row.count,
        floors: [row.floor],
      });
    }
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code) || a.width - b.width);
}
