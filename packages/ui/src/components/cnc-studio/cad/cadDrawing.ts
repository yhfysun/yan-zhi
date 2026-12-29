import type { CadMeshPayload } from './cadEvaluator';

export type CadDrawingViewKind = 'front' | 'top' | 'right' | 'iso';

export interface CadDrawingView {
  id: string;
  name: string;
  partId: string;
  kind: CadDrawingViewKind;
  xMm: number;
  yMm: number;
  scale: number;
}

export interface CadDrawingDimension {
  id: string;
  viewId: string;
  partId: string;
  targetFeatureId?: string;
  label: string;
  valueMm: number;
  offsetXMm: number;
  offsetYMm: number;
}

export interface CadDrawingSheet {
  format: 'yanzhi.cad-drawing';
  version: 1;
  name: string;
  paper: 'A4' | 'A3';
  orientation: 'landscape' | 'portrait';
  views: CadDrawingView[];
  dimensions: CadDrawingDimension[];
}

export interface CadDrawingLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CadDrawingProjection {
  kind: CadDrawingViewKind;
  lines: CadDrawingLine[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  widthMm: number;
  heightMm: number;
}

export interface CadDrawingViewGeometry {
  view: CadDrawingView;
  projection: CadDrawingProjection;
  placedLines: CadDrawingLine[];
  dimensions: Array<{
    dimension: CadDrawingDimension;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    labelX: number;
    labelY: number;
    valueMm: number;
  }>;
}

export interface CadDrawingGeometry {
  widthMm: number;
  heightMm: number;
  views: CadDrawingViewGeometry[];
  svg: string;
}

const PAPER_SIZE: Record<CadDrawingSheet['paper'], { widthMm: number; heightMm: number }> = {
  A4: { widthMm: 297, heightMm: 210 },
  A3: { widthMm: 420, heightMm: 297 },
};

export const CAD_DRAWING_VIEW_LABELS: Record<CadDrawingViewKind, string> = {
  front: '主视图',
  top: '俯视图',
  right: '右视图',
  iso: '轴测图',
};

function viewId(): string {
  return `view_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function emptyProjection(kind: CadDrawingViewKind): CadDrawingProjection {
  return {
    kind,
    lines: [],
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    widthMm: 0,
    heightMm: 0,
  };
}

export function createCadDrawingView(options: {
  id?: string;
  name?: string;
  partId: string;
  kind: CadDrawingViewKind;
  xMm?: number;
  yMm?: number;
  scale?: number;
}): CadDrawingView {
  return {
    id: options.id || viewId(),
    name: options.name || CAD_DRAWING_VIEW_LABELS[options.kind],
    partId: options.partId,
    kind: options.kind,
    xMm: options.xMm ?? 0,
    yMm: options.yMm ?? 0,
    scale: Math.min(10, Math.max(0.05, options.scale ?? 1)),
  };
}

export function createDefaultCadDrawingSheet(
  partId: string,
  name = '工程图 A4',
): CadDrawingSheet {
  return {
    format: 'yanzhi.cad-drawing',
    version: 1,
    name,
    paper: 'A4',
    orientation: 'landscape',
    views: [
      createCadDrawingView({ partId, kind: 'front', xMm: 74, yMm: 122, scale: 1 }),
      createCadDrawingView({ partId, kind: 'top', xMm: 74, yMm: 48, scale: 1 }),
      createCadDrawingView({ partId, kind: 'right', xMm: 188, yMm: 122, scale: 1 }),
      createCadDrawingView({ partId, kind: 'iso', xMm: 220, yMm: 54, scale: 0.8 }),
    ],
    dimensions: [],
  };
}

export function normalizeCadDrawingSheet(raw: unknown): CadDrawingSheet {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const views = Array.isArray(source.views)
    ? source.views.slice(0, 32).map((item, index) => {
        const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        const kind: CadDrawingViewKind = row.kind === 'top'
          || row.kind === 'right'
          || row.kind === 'iso'
          ? row.kind
          : 'front';
        return createCadDrawingView({
          id: typeof row.id === 'string' ? row.id : undefined,
          name: typeof row.name === 'string' ? row.name : CAD_DRAWING_VIEW_LABELS[kind],
          partId: typeof row.partId === 'string' ? row.partId : '',
          kind,
          xMm: Number.isFinite(Number(row.xMm)) ? Number(row.xMm) : 70 + (index % 2) * 110,
          yMm: Number.isFinite(Number(row.yMm)) ? Number(row.yMm) : 120 - Math.floor(index / 2) * 70,
          scale: Number.isFinite(Number(row.scale)) ? Number(row.scale) : 1,
        });
      }).filter((view) => Boolean(view.partId))
    : [];
  const dimensions = Array.isArray(source.dimensions)
    ? source.dimensions.slice(0, 128).map((item, index) => {
        const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return {
          id: typeof row.id === 'string' ? row.id : `dimension_${index + 1}`,
          viewId: typeof row.viewId === 'string' ? row.viewId : '',
          partId: typeof row.partId === 'string' ? row.partId : '',
          ...(typeof row.targetFeatureId === 'string' ? { targetFeatureId: row.targetFeatureId } : {}),
          label: typeof row.label === 'string' ? row.label.slice(0, 80) : '尺寸',
          valueMm: Number.isFinite(Number(row.valueMm)) ? Math.max(0, Number(row.valueMm)) : 0,
          offsetXMm: Number.isFinite(Number(row.offsetXMm)) ? Number(row.offsetXMm) : 0,
          offsetYMm: Number.isFinite(Number(row.offsetYMm)) ? Number(row.offsetYMm) : -8,
        };
      })
    : [];
  return {
    format: 'yanzhi.cad-drawing',
    version: 1,
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 80) : '工程图',
    paper: source.paper === 'A3' ? 'A3' : 'A4',
    orientation: source.orientation === 'portrait' ? 'portrait' : 'landscape',
    views,
    dimensions,
  };
}

function projectPoint(
  x: number,
  y: number,
  z: number,
  kind: CadDrawingViewKind,
): [number, number] {
  if (kind === 'top') return [x, z];
  if (kind === 'right') return [-z, y];
  if (kind === 'iso') {
    return [
      (x - z) * Math.SQRT1_2,
      y + (x + z) * 0.4082482905,
    ];
  }
  return [x, y];
}

export function projectCadDrawingView(
  payload: CadMeshPayload | null | undefined,
  kind: CadDrawingViewKind,
): CadDrawingProjection {
  if (!payload || payload.edgeLines.length < 6) return emptyProjection(kind);
  const lines: CadDrawingLine[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let index = 0; index + 5 < payload.edgeLines.length; index += 6) {
    const start = projectPoint(
      payload.edgeLines[index],
      payload.edgeLines[index + 1],
      payload.edgeLines[index + 2],
      kind,
    );
    const end = projectPoint(
      payload.edgeLines[index + 3],
      payload.edgeLines[index + 4],
      payload.edgeLines[index + 5],
      kind,
    );
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 1e-6) continue;
    lines.push({
      x1: round(start[0]),
      y1: round(start[1]),
      x2: round(end[0]),
      y2: round(end[1]),
    });
    minX = Math.min(minX, start[0], end[0]);
    minY = Math.min(minY, start[1], end[1]);
    maxX = Math.max(maxX, start[0], end[0]);
    maxY = Math.max(maxY, start[1], end[1]);
  }
  if (!lines.length) return emptyProjection(kind);
  return {
    kind,
    lines,
    bounds: { minX, minY, maxX, maxY },
    widthMm: Math.max(0, maxX - minX),
    heightMm: Math.max(0, maxY - minY),
  };
}

function sheetDimensions(sheet: CadDrawingSheet): { widthMm: number; heightMm: number } {
  const base = PAPER_SIZE[sheet.paper];
  return sheet.orientation === 'portrait'
    ? { widthMm: base.heightMm, heightMm: base.widthMm }
    : base;
}

function svgNumber(value: number): string {
  return round(value, 2).toString();
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildCadDrawingGeometry(
  sheet: CadDrawingSheet,
  payloadsByPart: ReadonlyMap<string, CadMeshPayload | null | undefined>,
): CadDrawingGeometry {
  const size = sheetDimensions(sheet);
  const views: CadDrawingViewGeometry[] = [];
  for (const view of sheet.views) {
    const projection = projectCadDrawingView(payloadsByPart.get(view.partId), view.kind);
    const centerX = projection.bounds.minX + projection.widthMm / 2;
    const centerY = projection.bounds.minY + projection.heightMm / 2;
    const placedLines = projection.lines.map((line) => ({
      x1: view.xMm + (line.x1 - centerX) * view.scale,
      y1: view.yMm - (line.y1 - centerY) * view.scale,
      x2: view.xMm + (line.x2 - centerX) * view.scale,
      y2: view.yMm - (line.y2 - centerY) * view.scale,
    }));
    const viewDimensions = sheet.dimensions
      .filter((dimension) => dimension.viewId === view.id)
      .map((dimension) => {
        const x1 = view.xMm - (projection.widthMm * view.scale) / 2;
        const x2 = view.xMm + (projection.widthMm * view.scale) / 2;
        const y = view.yMm + (projection.heightMm * view.scale) / 2 + dimension.offsetYMm;
        return {
          dimension: {
            ...dimension,
            valueMm: dimension.valueMm || projection.widthMm,
          },
          x1,
          y1: y,
          x2: x2 + dimension.offsetXMm,
          y2: y,
          labelX: (x1 + x2) / 2 + dimension.offsetXMm,
          labelY: y - 2,
          valueMm: dimension.valueMm || projection.widthMm,
        };
      });
    const autoDimensions = viewDimensions.length
      ? viewDimensions
      : projection.widthMm > 0
        ? [{
            dimension: {
              id: `${view.id}_auto_width`,
              viewId: view.id,
              partId: view.partId,
              label: '宽',
              valueMm: projection.widthMm,
              offsetXMm: 0,
              offsetYMm: -8,
            },
            x1: view.xMm - (projection.widthMm * view.scale) / 2,
            y1: view.yMm + (projection.heightMm * view.scale) / 2 + 6,
            x2: view.xMm + (projection.widthMm * view.scale) / 2,
            y2: view.yMm + (projection.heightMm * view.scale) / 2 + 6,
            labelX: view.xMm,
            labelY: view.yMm + (projection.heightMm * view.scale) / 2 + 4,
            valueMm: projection.widthMm,
          }]
        : [];
    views.push({
      view,
      projection,
      placedLines,
      dimensions: autoDimensions,
    });
  }

  const lines: string[] = [];
  for (const item of views) {
    for (const line of item.placedLines) {
      lines.push(
        `<line x1="${svgNumber(line.x1)}" y1="${svgNumber(line.y1)}" x2="${svgNumber(line.x2)}" y2="${svgNumber(line.y2)}" />`,
      );
    }
    lines.push(
      `<text class="view-label" x="${svgNumber(item.view.xMm)}" y="${svgNumber(item.view.yMm + item.projection.heightMm * item.view.scale / 2 + 16)}" text-anchor="middle">${escapeXml(item.view.name)} · ${item.view.scale.toFixed(2)}×</text>`,
    );
    for (const dimension of item.dimensions) {
      lines.push(
        `<line class="dimension" x1="${svgNumber(dimension.x1)}" y1="${svgNumber(dimension.y1)}" x2="${svgNumber(dimension.x2)}" y2="${svgNumber(dimension.y2)}" />`,
        `<line class="dimension-tick" x1="${svgNumber(dimension.x1)}" y1="${svgNumber(dimension.y1 - 2)}" x2="${svgNumber(dimension.x1)}" y2="${svgNumber(dimension.y1 + 2)}" />`,
        `<line class="dimension-tick" x1="${svgNumber(dimension.x2)}" y1="${svgNumber(dimension.y2 - 2)}" x2="${svgNumber(dimension.x2)}" y2="${svgNumber(dimension.y2 + 2)}" />`,
        `<text class="dimension-label" x="${svgNumber(dimension.labelX)}" y="${svgNumber(dimension.labelY)}" text-anchor="middle">${svgNumber(dimension.valueMm)} mm</text>`,
      );
    }
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgNumber(size.widthMm)} ${svgNumber(size.heightMm)}" role="img" aria-label="${escapeXml(sheet.name)}">`,
    '<rect class="sheet" x="2" y="2" width="' + svgNumber(size.widthMm - 4) + '" height="' + svgNumber(size.heightMm - 4) + '" />',
    '<g class="geometry">',
    ...lines,
    '</g>',
    '<g class="title-block">',
    `<text x="${svgNumber(size.widthMm - 8)}" y="${svgNumber(size.heightMm - 12)}" text-anchor="end">${escapeXml(sheet.name)}</text>`,
    `<text x="${svgNumber(size.widthMm - 8)}" y="${svgNumber(size.heightMm - 6)}" text-anchor="end">言智建模工作室 · 单位 mm</text>`,
    '</g>',
    '</svg>',
  ].join('');

  return {
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    views,
    svg,
  };
}
