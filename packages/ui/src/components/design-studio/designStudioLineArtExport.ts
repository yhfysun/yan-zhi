import type { DesignFloor } from './designStudioModel';
import { createPlanSvg } from './designStudioModel';
import {
  axonometric,
  elevationForFace,
  sectionAt,
  type ElevationFace,
} from './designStudioLineDrawings';
import { floorLabel } from './designStudioFloors';

export type DesignLineArtMode = 'plan' | 'elevation' | 'section' | 'axon';

export interface DesignLineArtOptions {
  mode: DesignLineArtMode;
  floor: DesignFloor;
  face?: ElevationFace;
  title?: string;
  revision?: number;
}

export const DESIGN_LINE_ART_MODES: ReadonlyArray<{
  key: DesignLineArtMode;
  label: string;
  description: string;
}> = [
  { key: 'plan', label: '平面线稿', description: '从当前楼层平面确定性导出' },
  { key: 'elevation', label: '立面线稿', description: '东南西北四向立面与门窗洞口' },
  { key: 'section', label: '剖面线稿', description: '楼层、楼板、墙体与屋面关系' },
  { key: 'axon', label: '轴测线稿', description: '整栋体块与楼层堆叠轴测' },
];

export const DESIGN_ELEVATION_FACE_LABELS: Record<ElevationFace, string> = {
  south: '南',
  north: '北',
  east: '东',
  west: '西',
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function svgShell(input: {
  viewBox: string;
  width?: number;
  height?: number;
  title: string;
  body: string;
}): string {
  const width = input.width || 1600;
  const height = input.height || 1000;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${input.viewBox}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeXml(input.title)}">
  <title>${escapeXml(input.title)}</title>
  <rect x="${input.viewBox.split(' ')[0]}" y="${input.viewBox.split(' ')[1]}" width="${input.viewBox.split(' ')[2]}" height="${input.viewBox.split(' ')[3]}" fill="#ffffff"/>
  ${input.body}
</svg>`;
}

function titleMarkup(x: number, y: number, title: string, subtitle: string, fontSize: number): string {
  return `<g fill="#111827" font-family="Arial, 'Microsoft YaHei', sans-serif">
    <text x="${x}" y="${y}" font-size="${fontSize * 1.25}" font-weight="700">${escapeXml(title)}</text>
    <text x="${x}" y="${y + fontSize * 1.15}" font-size="${fontSize * 0.72}" fill="#6b7280">${escapeXml(subtitle)}</text>
  </g>`;
}

function createElevationSvg(options: DesignLineArtOptions): string {
  const face = options.face || 'south';
  const e = elevationForFace(face, options.floor);
  const height = e.height;
  const flip = (y: number) => height - y;
  const viewBox = `${-1600} -1100 ${e.width + 4200} ${height + 1900}`;
  const fontSize = Math.max(160, Math.max(e.width, height) * 0.018);
  const title = options.title || `${floorLabel(options.floor)} · ${DESIGN_ELEVATION_FACE_LABELS[face]}立面线稿`;
  const subtitle = `rev ${options.revision ?? '-'} · 单位 mm · 确定性模型派生`;
  const floorLines = e.floorLines.map((line) => (
    `<line x1="${line.x1}" y1="${flip(line.y1)}" x2="${line.x2}" y2="${flip(line.y2)}"/>`
  )).join('');
  const openings = e.openings.map((opening) => (
    `<rect x="${opening.x}" y="${flip(opening.y + opening.h)}" width="${opening.w}" height="${opening.h}" fill="#ffffff" stroke-width="1.6"/>`
  )).join('');
  const labels = e.floorLabels.map((label) => (
    `<text x="-180" y="${flip(label.y) - fontSize * 0.35}" text-anchor="end">${escapeXml(label.text)}</text>`
  )).join('');
  return svgShell({
    viewBox,
    title,
    body: `<g fill="none" stroke="#111827" stroke-width="2" vector-effect="non-scaling-stroke">
      <rect x="${e.outline.x}" y="${flip(e.outline.y + e.outline.h)}" width="${e.outline.w}" height="${e.outline.h}" stroke-width="2.6"/>
      <g stroke="#374151" stroke-width="1.2" vector-effect="non-scaling-stroke">${floorLines}</g>
      <g>${openings}</g>
      <line x1="${e.groundLine.x1}" y1="${flip(e.groundLine.y1)}" x2="${e.groundLine.x2}" y2="${flip(e.groundLine.y2)}" stroke-width="2.8"/>
    </g>
    <g fill="#4b5563" font-family="Arial, 'Microsoft YaHei', sans-serif" font-size="${fontSize}">${labels}</g>
    ${titleMarkup(-1350, -650, title, subtitle, fontSize)}`,
  });
}

function createSectionSvg(options: DesignLineArtOptions): string {
  const s = sectionAt();
  const height = s.height;
  const flip = (y: number) => height - y;
  const viewBox = `${-900} -1100 ${s.width + 4600} ${height + 1900}`;
  const fontSize = Math.max(160, Math.max(s.width, height) * 0.018);
  const title = options.title || `${floorLabel(options.floor)} · 剖面线稿`;
  const subtitle = `rev ${options.revision ?? '-'} · 单位 mm · 确定性模型派生`;
  const slabs = s.slabs.map((slab) => (
    `<rect x="${slab.x}" y="${flip(slab.y + slab.h)}" width="${slab.w}" height="${slab.h}"/>`
  )).join('');
  const walls = s.sideWalls.map((wall) => (
    `<line x1="${wall.x1}" y1="${flip(wall.y1)}" x2="${wall.x2}" y2="${flip(wall.y2)}"/>`
  )).join('');
  const labels = s.levelLabels.map((label) => (
    `<text x="${s.width + 260}" y="${flip(label.y) + fontSize * 0.25}">${escapeXml(label.text)}</text>`
  )).join('');
  return svgShell({
    viewBox,
    title,
    body: `<g fill="#ffffff" stroke="#111827" stroke-width="1.8" vector-effect="non-scaling-stroke">
      ${slabs}
      <rect x="${s.roof.x}" y="${flip(s.roof.y + s.roof.h)}" width="${s.roof.w}" height="${s.roof.h}" fill="#f3f4f6" stroke-width="2.2"/>
    </g>
    <g fill="none" stroke="#111827" stroke-width="2.6" vector-effect="non-scaling-stroke">
      ${walls}
      <line x1="${s.groundLine.x1}" y1="${flip(s.groundLine.y1)}" x2="${s.groundLine.x2}" y2="${flip(s.groundLine.y2)}"/>
    </g>
    <g fill="#4b5563" font-family="Arial, 'Microsoft YaHei', sans-serif" font-size="${fontSize}">${labels}</g>
    ${titleMarkup(-650, -650, title, subtitle, fontSize)}`,
  });
}

function createAxonSvg(options: DesignLineArtOptions): string {
  const a = axonometric();
  const height = Math.max(1, a.height);
  const flip = (y: number) => height - y;
  const viewBox = `-${Math.max(500, a.width * 0.08)} -1100 ${a.width + Math.max(1000, a.width * 0.16)} ${height + 1900}`;
  const fontSize = Math.max(160, Math.max(a.width, height) * 0.02);
  const title = options.title || `${floorLabel(options.floor)} · 轴测线稿`;
  const subtitle = `rev ${options.revision ?? '-'} · 单位 mm · 确定性模型派生`;
  const edges = a.edges.map((edge) => (
    `<line x1="${edge.x1}" y1="${flip(edge.y1)}" x2="${edge.x2}" y2="${flip(edge.y2)}"/>`
  )).join('');
  return svgShell({
    viewBox,
    title,
    body: `<g fill="none" stroke="#111827" stroke-width="2" vector-effect="non-scaling-stroke">${edges}</g>
    ${titleMarkup(0, -650, title, subtitle, fontSize)}`,
  });
}

export function createDesignLineArtSvg(options: DesignLineArtOptions): string {
  if (options.mode === 'plan') return createPlanSvg(options.floor);
  if (options.mode === 'elevation') return createElevationSvg(options);
  if (options.mode === 'section') return createSectionSvg(options);
  return createAxonSvg(options);
}

export function lineArtFileStem(options: Pick<DesignLineArtOptions, 'mode' | 'floor' | 'face'>): string {
  if (options.mode === 'elevation') {
    return `${floorLabel(options.floor)}-${DESIGN_ELEVATION_FACE_LABELS[options.face || 'south']}立面线稿`;
  }
  const label = DESIGN_LINE_ART_MODES.find((item) => item.key === options.mode)?.label || '工程线稿';
  return `${floorLabel(options.floor)}-${label}`;
}

/**
 * 把确定性线稿 SVG 栅格化为白底 PNG。全程在本地画布完成，不截当前窗口，
 * 所以导出尺寸和内容不受侧栏、缩放或屏幕大小影响。
 */
export async function rasterizeLineArtSvg(
  svg: string,
  options: { longSide?: number; minLongSide?: number; background?: 'white' | 'transparent' } = {},
): Promise<string> {
  const viewBox = /viewBox=["']([^"']+)["']/i.exec(svg)?.[1] || '';
  const [, , rawWidth, rawHeight] = viewBox.trim().split(/\s+/).map(Number);
  const viewWidth = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1600;
  const viewHeight = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 1000;
  const longSide = Math.max(
    options.minLongSide ?? 1200,
    Math.min(4096, options.longSide || 2400),
  );
  const scale = longSide / Math.max(viewWidth, viewHeight);
  const width = Math.max(1, Math.round(viewWidth * scale));
  const height = Math.max(1, Math.round(viewHeight * scale));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('线稿 SVG 渲染失败'));
      element.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法创建 PNG 导出画布');
    if (options.background !== 'transparent') {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
