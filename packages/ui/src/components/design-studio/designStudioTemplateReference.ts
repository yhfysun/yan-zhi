import {
  furnitureFootprint,
  openingSpan,
  roomCenter,
  type PlanFurniture,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from './designStudioGeometry';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function furnitureFill(item: PlanFurniture): string {
  const fills: Record<PlanFurniture['kind'], string> = {
    cabinet: '#dcefdc',
    appliance: '#e1e6f3',
    seating: '#dbe8f8',
    table: '#f7e1ad',
    bed: '#f1d5c0',
    sanitary: '#d7edf2',
    tv: '#cfd8e3',
    aircon: '#e2e8f0',
    decor: '#d9edcf',
  };
  return fills[item.kind];
}

function furnitureDetails(item: PlanFurniture, strokeWidth: number): string {
  const w = item.w;
  const h = item.h;
  const fx = (ratio: number) => -w / 2 + w * ratio;
  const fy = (ratio: number) => (0.5 - ratio) * h;
  const detail = `fill="none" stroke="#5f6b7a" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;

  if (item.kind === 'bed' && item.shape === 'rect') {
    return [
      `<rect x="${fx(0.12)}" y="${fy(0.94)}" width="${w * 0.34}" height="${h * 0.14}" rx="${Math.max(20, w * 0.05)}" fill="#fffaf5" stroke="#6b7280" stroke-width="${strokeWidth}" />`,
      `<rect x="${fx(0.54)}" y="${fy(0.94)}" width="${w * 0.34}" height="${h * 0.14}" rx="${Math.max(20, w * 0.05)}" fill="#fffaf5" stroke="#6b7280" stroke-width="${strokeWidth}" />`,
      `<line x1="${fx(0.08)}" y1="${fy(0.73)}" x2="${fx(0.92)}" y2="${fy(0.73)}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'seating' && item.shape === 'rect') {
    return [
      `<rect x="${fx(0.1)}" y="${fy(0.78)}" width="${w * 0.8}" height="${h * 0.56}" rx="${Math.max(24, w * 0.08)}" ${detail} />`,
      `<line x1="${fx(0.37)}" y1="${fy(0.78)}" x2="${fx(0.37)}" y2="${fy(0.22)}" ${detail} />`,
      `<line x1="${fx(0.64)}" y1="${fy(0.78)}" x2="${fx(0.64)}" y2="${fy(0.22)}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'table' && item.shape === 'circle') {
    return [
      `<circle cx="0" cy="0" r="${w * 0.34}" ${detail} />`,
      `<line x1="${-w * 0.34}" y1="0" x2="${w * 0.34}" y2="0" ${detail} />`,
      `<line x1="0" y1="${-w * 0.34}" x2="0" y2="${w * 0.34}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'table' && item.shape === 'rect') {
    return `<rect x="${fx(0.12)}" y="${fy(0.88)}" width="${w * 0.76}" height="${h * 0.76}" ${detail} />`;
  }
  if (item.kind === 'cabinet' && item.shape === 'rect') {
    return [
      `<line x1="${fx(0.18)}" y1="${fy(0.82)}" x2="${fx(0.82)}" y2="${fy(0.18)}" ${detail} />`,
      `<line x1="${fx(0.5)}" y1="${fy(0.9)}" x2="${fx(0.5)}" y2="${fy(0.1)}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'appliance' && item.shape === 'rect') {
    if (/冰箱|icebox|fridge/i.test(item.name)) {
      return [
        `<rect x="${fx(0.14)}" y="${fy(0.88)}" width="${w * 0.72}" height="${h * 0.76}" ${detail} />`,
        `<line x1="${fx(0.5)}" y1="${fy(0.88)}" x2="${fx(0.5)}" y2="${fy(0.12)}" ${detail} />`,
      ].join('');
    }
    if (/水槽|sink/i.test(item.name)) {
      return `<rect x="${fx(0.14)}" y="${fy(0.86)}" width="${w * 0.72}" height="${h * 0.72}" rx="${Math.min(w, h) * 0.16}" ${detail} />`;
    }
    const radius = Math.min(w, h) * 0.22;
    return [
      `<circle cx="${-w * 0.2}" cy="-${h * 0.16}" r="${radius}" ${detail} />`,
      `<circle cx="${w * 0.2}" cy="${h * 0.16}" r="${radius}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'sanitary' && item.shape === 'rect') {
    if (/淋浴|shower/i.test(item.name)) {
      return [
        `<circle cx="0" cy="0" r="${Math.min(w, h) * 0.3}" ${detail} />`,
        `<circle cx="${Math.min(w, h) * 0.12}" cy="${Math.min(w, h) * 0.12}" r="${Math.max(18, Math.min(w, h) * 0.05)}" fill="#64748b" />`,
      ].join('');
    }
    if (/坐便|马桶|toilet|closestool/i.test(item.name)) {
      return `<ellipse cx="0" cy="${h * 0.08}" rx="${w * 0.28}" ry="${h * 0.34}" ${detail} />`;
    }
    return `<rect x="${fx(0.15)}" y="${fy(0.84)}" width="${w * 0.7}" height="${h * 0.68}" rx="${Math.min(w, h) * 0.22}" ${detail} />`;
  }
  if (item.kind === 'tv' && item.shape === 'rect') {
    return `<rect x="${fx(0.22)}" y="${fy(0.82)}" width="${w * 0.56}" height="${h * 0.64}" rx="${Math.min(w, h) * 0.08}" fill="#f8fafc" stroke="#64748b" stroke-width="${strokeWidth}" />`;
  }
  if (item.kind === 'decor' && item.shape === 'rect') {
    const radius = Math.min(w, h) * 0.28;
    return [
      `<circle cx="0" cy="${-h * 0.08}" r="${radius}" ${detail} />`,
      `<line x1="0" y1="${-h * 0.08}" x2="0" y2="${h * 0.3}" ${detail} />`,
    ].join('');
  }
  if (item.kind === 'aircon' && item.shape === 'rect') {
    return [
      `<line x1="${fx(0.15)}" y1="${fy(0.55)}" x2="${fx(0.85)}" y2="${fy(0.55)}" ${detail} />`,
      `<line x1="${fx(0.15)}" y1="${fy(0.35)}" x2="${fx(0.85)}" y2="${fy(0.35)}" ${detail} />`,
    ].join('');
  }
  return '';
}

function renderFurniture(
  item: PlanFurniture,
  tx: (x: number) => number,
  ty: (y: number) => number,
  strokeWidth: number,
): string {
  const fill = furnitureFill(item);
  const shapeAttrs = `class="furniture-shape" data-furn-kind="${item.kind}" data-furn-shape="${item.shape}" data-furn-name="${escapeXml(item.name)}" fill="${fill}" stroke="#4b5563" stroke-width="${strokeWidth}"`;
  if (item.shape === 'circle') {
    const cx = tx(item.x);
    const cy = ty(item.y);
    const radius = Math.max(0, item.w / 2);
    const details = item.kind === 'table'
      ? furnitureDetails(item, Math.max(16, strokeWidth * 0.55))
      : '';
    return `<g><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius.toFixed(1)}" ${shapeAttrs} />${details}</g>`;
  }

  const footprint = furnitureFootprint(item);
  const cx = tx(item.x + item.w / 2);
  const cy = ty(item.y + item.h / 2);
  const rotation = Number(item.rotation) || 0;
  const details = furnitureDetails(item, Math.max(16, strokeWidth * 0.55));
  return `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${-rotation})">`
    + `<rect x="${(-item.w / 2).toFixed(1)}" y="${(-item.h / 2).toFixed(1)}" width="${item.w.toFixed(1)}" height="${item.h.toFixed(1)}" rx="${Math.min(item.w, item.h) * 0.08}" ${shapeAttrs} />`
    + `${details}`
    + `<title>${escapeXml(`${item.name} · ${footprint.w}×${footprint.h}mm`)}</title></g>`;
}

export function buildTemplateReferenceSvg(input: {
  widthMm: number;
  depthMm: number;
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  furniture: PlanFurniture[];
}): string {
  const pad = Math.max(250, Math.round(Math.max(input.widthMm, input.depthMm) * 0.025));
  const width = input.widthMm + pad * 2;
  const depth = input.depthMm + pad * 2;
  const tx = (x: number) => x + pad;
  const ty = (y: number) => input.depthMm - y + pad;
  const point = (x: number, y: number) => `${tx(x).toFixed(1)},${ty(y).toFixed(1)}`;
  const wallMap = new Map(input.walls.map((wall) => [wall.id, wall]));
  const lines: string[] = [];
  const furnitureStroke = Math.max(24, Math.min(46, Math.min(input.widthMm, input.depthMm) * 0.004));

  input.rooms.forEach((room, index) => {
    const points = room.polygon.map(([x, y]) => point(x, y)).join(' ');
    const name = `${room.name} ${room.roomId}`;
    const fill = /客厅|living/i.test(name) ? '#d7e3f4'
      : /卧室|老人|主卧|次卧|bedroom/i.test(name) ? '#eed8bf'
        : /厨房|餐厨|kitchen/i.test(name) ? '#d3e7da'
          : /卫生|卫浴|厕所|bathroom/i.test(name) ? '#c8e4ee'
            : /露台|阳台|庭院|terrace|balcony/i.test(name) ? '#d7ead2'
              : ['#e4deef', '#e9e4dc'][index % 2];
    lines.push(`<polygon points="${points}" fill="${fill}" />`);
  });

  for (const wall of input.walls) {
    lines.push(
      `<line x1="${tx(wall.x1).toFixed(1)}" y1="${ty(wall.y1).toFixed(1)}" `
      + `x2="${tx(wall.x2).toFixed(1)}" y2="${ty(wall.y2).toFixed(1)}" `
      + `stroke="#20242b" stroke-width="${Math.max(90, wall.thickness).toFixed(1)}" stroke-linecap="square" />`,
    );
  }

  for (const opening of input.openings) {
    const wall = wallMap.get(opening.wallId);
    if (!wall) continue;
    const span = openingSpan(wall, opening);
    const ax = tx(span.ax);
    const ay = ty(span.ay);
    const bx = tx(span.bx);
    const by = ty(span.by);
    lines.push(
      `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" `
      + `stroke="#ffffff" stroke-width="${Math.max(80, wall.thickness + 18).toFixed(1)}" stroke-linecap="butt" />`,
    );
    if (opening.kind === 'window') {
      const dx = bx - ax;
      const dy = by - ay;
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;
      const half = Math.max(35, wall.thickness * 0.36);
      for (const offset of [-half, 0, half]) {
        lines.push(
          `<line x1="${(ax + nx * offset).toFixed(1)}" y1="${(ay + ny * offset).toFixed(1)}" `
          + `x2="${(bx + nx * offset).toFixed(1)}" y2="${(by + ny * offset).toFixed(1)}" `
          + 'stroke="#60758c" stroke-width="24" stroke-linecap="butt" />',
        );
      }
    } else if (opening.kind === 'door') {
      const dx = bx - ax;
      const dy = by - ay;
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;
      const leaf = Math.max(500, opening.width * 0.9);
      const hingeX = ax;
      const hingeY = ay;
      const endX = hingeX + nx * leaf;
      const endY = hingeY + ny * leaf;
      lines.push(
        `<line x1="${hingeX.toFixed(1)}" y1="${hingeY.toFixed(1)}" x2="${endX.toFixed(1)}" y2="${endY.toFixed(1)}" `
        + 'stroke="#7c8794" stroke-width="28" stroke-linecap="round" />',
      );
    }
  }

  for (const item of input.furniture) {
    lines.push(renderFurniture(item, tx, ty, furnitureStroke));
  }

  const labelSize = Math.max(180, Math.min(300, Math.min(input.widthMm, input.depthMm) * 0.028));
  for (const room of input.rooms) {
    const [cx, cy] = roomCenter(room);
    lines.push(
      `<text x="${tx(cx).toFixed(1)}" y="${ty(cy).toFixed(1)}" text-anchor="middle" `
      + `dominant-baseline="central" fill="#151922" stroke="#ffffff" stroke-width="48" paint-order="stroke" `
      + `font-family="Arial, Microsoft YaHei, Noto Sans CJK SC, sans-serif" `
      + `font-size="${labelSize.toFixed(1)}" font-weight="700">${escapeXml(room.name || '房间')}</text>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${Math.round(depth)}" `
    + `viewBox="0 0 ${Math.round(width)} ${Math.round(depth)}">`
    + `<rect width="100%" height="100%" fill="#ffffff" />${lines.join('')}</svg>`;
}
