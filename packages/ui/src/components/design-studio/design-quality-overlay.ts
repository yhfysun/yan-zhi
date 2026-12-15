// 智造设计 · 质量复核叠图（单文件 HTML，微信可直接打开，无需 DXF 软件）
//
// 为什么是 HTML 而非 DXF/PNG：#4——甲方在微信里打不开 DXF。单文件内联 SVG + 内联样式，
// 零外链、零依赖，任何浏览器（含微信内置）都能渲染；同一份 SVG 也可交给既有浏览器导出链路转 PNG。
// 纯函数：不依赖 DOM，输入平面几何 + 质检报告 → 输出完整 HTML 字符串（确定性，可快照测试）。

import { wallSegments, type PlanOpening, type PlanWall } from './designStudioGeometry';
import { sortFindings, type QualityFinding, type QualityReport } from './design-quality';

export interface OverlayOptions {
  title?: string;
  /** 标注楼层展示名（缺省用 floor id） */
  floorLabel?: string;
  /** 生成时间（ISO 或本地串），缺省用「复核快照」 */
  generatedAt?: string;
}

export interface OverlayFloor {
  floor: string;
  label?: string;
  walls: PlanWall[];
  openings: PlanOpening[];
  report: QualityReport;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function boundsOf(walls: PlanWall[]): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const wall of walls) {
    for (const [px, py] of [[wall.x1, wall.y1], [wall.x2, wall.y2]] as const) {
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
  return { minX, minY, maxX, maxY };
}

/** 单层叠图主体：SVG 图形 + 问题清单（或"通过"提示）。供单/多楼层复用。 */
function renderFloorInner(
  floor: string,
  walls: PlanWall[],
  openings: PlanOpening[],
  report: QualityReport,
  label: string,
): string {
  const findings = sortFindings(report.findings);
  const errorTargets = new Set<string>();
  const adviceTargets = new Set<string>();
  for (const finding of findings) {
    for (const target of finding.targets) {
      if (target.type !== 'wall' && target.type !== 'opening') continue;
      (finding.severity === 'error' ? errorTargets : adviceTargets).add(target.id);
    }
  }

  const box = boundsOf(walls);
  const pad = Math.max(600, (box.maxX - box.minX) * 0.06);
  const vb = {
    x: box.minX - pad,
    y: box.minY - pad,
    w: box.maxX - box.minX + pad * 2,
    h: box.maxY - box.minY + pad * 2,
  };

  const openingsByWall = new Map<string, PlanOpening[]>();
  for (const opening of openings) {
    const list = openingsByWall.get(opening.wallId) ?? [];
    list.push(opening);
    openingsByWall.set(opening.wallId, list);
  }

  const parts: string[] = [];
  for (const wall of walls) {
    const color = errorTargets.has(wall.id) ? '#e5484d' : adviceTargets.has(wall.id) ? '#e0a53a' : '#2b2f38';
    const width = errorTargets.has(wall.id) || adviceTargets.has(wall.id) ? 3 : 2;
    const seg = wallSegments(wall, openingsByWall.get(wall.id) ?? []);
    for (const line of [...seg.faces, ...seg.jambs]) {
      parts.push(`<line x1="${line.a[0]}" y1="${-line.a[1]}" x2="${line.b[0]}" y2="${-line.b[1]}" stroke="${color}" stroke-width="${width}" />`);
    }
  }
  for (const opening of openings) {
    const wall = walls.find((w) => w.id === opening.wallId);
    if (!wall) continue;
    const [ux, uy] = wall.x2 - wall.x1 === 0 ? [0, Math.sign(wall.y2 - wall.y1) || 1] : [Math.sign(wall.x2 - wall.x1) || 1, 0];
    const cx = wall.x1 + ux * opening.center;
    const cy = wall.y1 + uy * opening.center;
    const color = errorTargets.has(opening.id) ? '#e5484d' : '#2b2f38';
    parts.push(`<circle cx="${cx}" cy="${-cy}" r="140" fill="${color}" />`);
  }

  const svg = `<svg viewBox="${vb.x} ${-vb.y - vb.h} ${vb.w} ${vb.h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="复核叠图">${parts.join('')}</svg>`;

  const errorList = findings.filter((f) => f.severity === 'error');
  const adviceList = findings.filter((f) => f.severity === 'advice');
  const renderFinding = (f: QualityFinding) =>
    `<li class="${f.severity}"><strong>${esc(f.title)}</strong><span>${esc(f.message)}</span>${f.recommendation ? `<em>${esc(f.recommendation)}</em>` : ''}<code>${esc(f.targets.map((t) => t.id).join('、'))}</code></li>`;
  const listBlock = (heading: string, items: QualityFinding[]) =>
    items.length ? `<section class="findings"><h2>${esc(heading)}（${items.length}）</h2><ul>${items.map(renderFinding).join('')}</ul></section>` : '';

  const inner = errorList.length || adviceList.length
    ? `<div class="drawing">${svg}</div>${listBlock('需修复', errorList)}${listBlock('建议确认', adviceList)}`
    : `<div class="drawing">${svg}</div><div class="clean">${esc(label)}墙网通过复核，未发现问题。</div>`;
  return inner;
}

function shell(title: string, head: string, main: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; color: #1b1e24; background: #f5f6f8; }
  header { padding: 16px 20px; background: #fff; border-bottom: 1px solid #e6e8ec; }
  h1 { margin: 0 0 4px; font-size: 18px; }
  .meta { margin: 0 0 10px; color: #6b7280; font-size: 13px; }
  .badges { display: flex; gap: 8px; flex-wrap: wrap; }
  .badge { font-size: 12px; padding: 3px 10px; border-radius: 14px; border: 1px solid transparent; }
  .badge.error { color: #b42318; background: #fef3f2; border-color: #f7c1bd; }
  .badge.advice { color: #92600a; background: #fffaeb; border-color: #f5d78a; }
  .badge.ok { color: #3a6a12; background: #f2fbec; border-color: #cde8b8; }
  main { padding: 16px; }
  .floor-title { margin: 18px 0 8px; font-size: 15px; font-weight: 600; }
  .drawing { background: #fff; border: 1px solid #e6e8ec; border-radius: 10px; overflow: hidden; }
  .drawing svg { display: block; width: 100%; height: auto; }
  .drawing line, .drawing circle { vector-effect: non-scaling-stroke; }
  .findings { margin-top: 16px; background: #fff; border: 1px solid #e6e8ec; border-radius: 10px; padding: 12px 16px; }
  .findings h2 { font-size: 14px; margin: 0 0 8px; }
  .findings ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .findings li { border-left: 3px solid #ccc; padding: 6px 10px; background: #fafafa; border-radius: 4px; }
  .findings li.error { border-color: #e5484d; }
  .findings li.advice { border-color: #e0a53a; }
  .findings strong { display: inline-block; margin-right: 8px; }
  .findings span { color: #374151; }
  .findings em { display: block; color: #6b7280; font-style: normal; font-size: 13px; margin-top: 2px; }
  .findings code { display: inline-block; margin-top: 4px; color: #9098a6; font-size: 12px; }
  .clean { margin-top: 16px; padding: 14px 16px; background: #f2fbec; border: 1px solid #cde8b8; border-radius: 10px; color: #3a6a12; }
</style>
</head>
<body>
  <header>${head}</header>
  <main>${main}</main>
</body>
</html>`;
}

/**
 * 生成单层复核叠图（单文件 HTML，微信可直接打开）。
 */
export function buildQualityOverlayHtml(
  floor: string,
  walls: PlanWall[],
  openings: PlanOpening[],
  report: QualityReport,
  options: OverlayOptions = {},
): string {
  const label = options.floorLabel ?? floor;
  const stamp = options.generatedAt ?? '复核快照';
  const title = options.title ?? '出图前质量复核';
  const head = `
    <h1>${esc(title)}</h1>
    <p class="meta">${esc(label)} · 生成于 ${esc(stamp)}</p>
    <div class="badges">
      <span class="badge error">${report.errorCount} 项需修复</span>
      <span class="badge advice">${report.adviceCount} 项建议确认</span>
      <span class="badge ok">${report.checkedWalls} 面墙 / ${report.checkedOpenings} 个门窗已复核</span>
    </div>`;
  const main = renderFloorInner(floor, walls, openings, report, `${label}：`);
  return shell(`${title} · ${floor}`, head, main);
}

/** 生成多楼层合并的单文件复核叠图（便于一次转发全部）。 */
export function buildQualityOverlayDoc(
  floors: OverlayFloor[],
  options: OverlayOptions = {},
): string {
  const stamp = options.generatedAt ?? '复核快照';
  const title = options.title ?? '出图前质量复核';
  const totals = floors.reduce(
    (acc, f) => ({
      error: acc.error + f.report.errorCount,
      advice: acc.advice + f.report.adviceCount,
      walls: acc.walls + f.report.checkedWalls,
      openings: acc.openings + f.report.checkedOpenings,
    }),
    { error: 0, advice: 0, walls: 0, openings: 0 },
  );
  const head = `
    <h1>${esc(title)}</h1>
    <p class="meta">共 ${floors.length} 层 · 生成于 ${esc(stamp)}</p>
    <div class="badges">
      <span class="badge error">${totals.error} 项需修复</span>
      <span class="badge advice">${totals.advice} 项建议确认</span>
      <span class="badge ok">${totals.walls} 面墙 / ${totals.openings} 个门窗已复核</span>
    </div>`;
  const main = floors
    .map((f) => {
      const label = f.label ?? f.floor;
      return `<h2 class="floor-title">${esc(label)}</h2>${renderFloorInner(f.floor, f.walls, f.openings, f.report, `${label} `)}`;
    })
    .join('');
  return shell(title, head, main);
}
