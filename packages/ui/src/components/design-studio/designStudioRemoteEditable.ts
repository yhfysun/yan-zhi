import type { PlanFurniture, PlanOpening, PlanRoom, PlanWall } from './designStudioGeometry';
import type { PlanFloor, PlanSnapshot } from './designStudioPlanStore';
import type { FurnitureSnapshot } from './designStudioFurnitureStore';

export interface RemoteEditableFloorplan {
  floorCount: number;
  floors: string[];
}

interface ParsedPoint {
  sx: number;
  sy: number;
}

interface ParsedLabel {
  x: number;
  y: number;
  name: string;
  areaLabel: boolean;
  areaHint?: number;
}

interface ParsedOpening {
  id: string;
  wallId: string;
  kind: 'door' | 'window';
  center: number;
  width: number;
  double?: boolean;
  swing?: 1 | -1;
  hinge?: 'start' | 'end';
}

const REMOTE_FURNITURE: ReadonlyArray<{
  prefix: string;
  name: string;
  kind: PlanFurniture['kind'];
  height: number;
  material?: PlanFurniture['material'];
}> = [
  { prefix: '/house/HArmoire', name: '衣柜', kind: 'cabinet', height: 2200, material: 'oak' },
  { prefix: '/house/HBed', name: '床', kind: 'bed', height: 550, material: 'oak' },
  { prefix: '/house/HSafa', name: '沙发', kind: 'seating', height: 850, material: 'gray' },
  { prefix: '/house/HTV', name: '电视', kind: 'tv', height: 650, material: 'gray' },
  { prefix: '/house/HTable', name: '餐桌', kind: 'table', height: 750, material: 'oak' },
  { prefix: '/house/HSideTable', name: '边几', kind: 'table', height: 520, material: 'oak' },
  { prefix: '/house/HDesk', name: '书桌', kind: 'table', height: 750, material: 'oak' },
  { prefix: '/house/HPlay', name: '娱乐家具', kind: 'decor', height: 650, material: 'oak' },
  { prefix: '/house/HChair', name: '椅子', kind: 'seating', height: 850, material: 'oak' },
  { prefix: '/house/HDiningChair', name: '餐椅', kind: 'seating', height: 850, material: 'oak' },
  { prefix: '/house/HKitchenStove', name: '灶具', kind: 'appliance', height: 850, material: 'gray' },
  { prefix: '/house/HKitchenSink', name: '水槽', kind: 'appliance', height: 850, material: 'gray' },
  { prefix: '/house/HKitchenIcebox', name: '冰箱', kind: 'appliance', height: 1850, material: 'white' },
  { prefix: '/house/HKitchen', name: '橱柜', kind: 'cabinet', height: 900, material: 'oak' },
  { prefix: '/house/HHandsink', name: '洗手盆', kind: 'sanitary', height: 850, material: 'white' },
  { prefix: '/house/HClosestool', name: '坐便器', kind: 'sanitary', height: 760, material: 'white' },
  { prefix: '/house/HShowerroom', name: '淋浴区', kind: 'sanitary', height: 2100, material: 'white' },
  { prefix: '/house/HBathtub', name: '浴缸', kind: 'sanitary', height: 560, material: 'white' },
  { prefix: '/house/HPlay', name: '娱乐设施', kind: 'decor', height: 750, material: 'oak' },
  { prefix: '/house/HElectrical', name: '电器', kind: 'appliance', height: 900, material: 'gray' },
  { prefix: '/house/HLivAir', name: '挑空', kind: 'decor', height: 0, material: 'white' },
  { prefix: '/house/HElevator', name: '电梯', kind: 'decor', height: 2400, material: 'gray' },
  { prefix: '/house/HStaircase', name: '楼梯', kind: 'decor', height: 2800, material: 'gray' },
  { prefix: '/house/HGatehead', name: '门头台阶', kind: 'decor', height: 450, material: 'gray' },
];
const REMOTE_FURNITURE_BY_SPECIFICITY = [...REMOTE_FURNITURE]
  .sort((a, b) => b.prefix.length - a.prefix.length);

function fields(line: string, prefix: string): { id: string; values: string[] } | null {
  if (!line.startsWith(prefix)) return null;
  const parts = line.slice(prefix.length).replace(/^,/, '').split(',');
  return { id: parts[0] || '', values: parts.slice(1) };
}

function cleanRoomName(raw: string): string {
  return raw
    .replace(/^\d+:/, '')
    .replace(/\s*\d+(?:\.\d+)?㎡\s*$/, '')
    .trim();
}

function labelAreaHint(raw: string): number | undefined {
  const match = /(\d+(?:\.\d+)?)\s*(?:㎡|m2)/i.exec(raw);
  const area = Number(match?.[1]);
  return Number.isFinite(area) && area > 0 ? area : undefined;
}

function rectangle(x1: number, y1: number, x2: number, y2: number): Array<[number, number]> {
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
}

function segmentBlocked(
  from: { x: number; y: number },
  to: { x: number; y: number },
  walls: PlanWall[],
): boolean {
  const horizontalMove = Math.abs(from.y - to.y) <= 1;
  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x, to.x);
  const minY = Math.min(from.y, to.y);
  const maxY = Math.max(from.y, to.y);
  return walls.some((wall) => {
    if (wall.kind !== 'external' && wall.kind !== 'internal') return false;
    const wallHorizontal = Math.abs(wall.y1 - wall.y2) <= 1;
    if (horizontalMove) {
      if (wallHorizontal) return false;
      const wallX = (wall.x1 + wall.x2) / 2;
      if (wallX <= minX || wallX >= maxX) return false;
      return from.y >= Math.min(wall.y1, wall.y2) - 40 && from.y <= Math.max(wall.y1, wall.y2) + 40;
    }
    if (!wallHorizontal) return false;
    const wallY = (wall.y1 + wall.y2) / 2;
    if (wallY <= minY || wallY >= maxY) return false;
    return from.x >= Math.min(wall.x1, wall.x2) - 40 && from.x <= Math.max(wall.x1, wall.x2) + 40;
  });
}

/**
 * 把栅格连通域还原成真实正交轮廓多边形（而不是外接矩形）。
 * 外接矩形会把 L 形 / 环绕型客厅扩成整层，导致与卧室、厨房重叠并抢走所有点击。
 */
function componentOutline(
  component: number[],
  cols: number,
  rows: number,
  cell: number,
  width: number,
  depth: number,
): Array<[number, number]> {
  const cells = new Set(component);
  const raw: Array<{ a: [number, number]; b: [number, number]; dir: number }> = [];
  const add = (ax: number, ay: number, bx: number, by: number, dir: number) => {
    raw.push({ a: [ax, ay], b: [bx, by], dir });
  };
  for (const index of component) {
    const x = index % cols;
    const y = Math.floor(index / cols);
    if (y === 0 || !cells.has(index - cols)) add(x, y, x + 1, y, 0);
    if (x + 1 >= cols || !cells.has(index + 1)) add(x + 1, y, x + 1, y + 1, 1);
    if (y + 1 >= rows || !cells.has(index + cols)) add(x + 1, y + 1, x, y + 1, 2);
    if (x === 0 || !cells.has(index - 1)) add(x, y + 1, x, y, 3);
  }
  const key = (ax: number, ay: number, bx: number, by: number) => `${ax},${ay}>${bx},${by}`;
  const present = new Set(raw.map((edge) => key(edge.a[0], edge.a[1], edge.b[0], edge.b[1])));
  const boundary = raw.filter((edge) => !present.has(key(edge.b[0], edge.b[1], edge.a[0], edge.a[1])));
  const outgoing = new Map<string, number[]>();
  boundary.forEach((edge, index) => {
    const k = `${edge.a[0]},${edge.a[1]}`;
    const list = outgoing.get(k);
    if (list) list.push(index);
    else outgoing.set(k, [index]);
  });
  const used = new Uint8Array(boundary.length);
  const loops: Array<Array<[number, number]>> = [];
  const turnRank: Record<number, number> = { 1: 0, 0: 1, 3: 2, 2: 3 };
  for (let start = 0; start < boundary.length; start += 1) {
    if (used[start]) continue;
    const points: Array<[number, number]> = [];
    let cursor: number | null = start;
    let guard = 0;
    while (cursor != null && !used[cursor] && guard <= boundary.length) {
      guard += 1;
      used[cursor] = 1;
      const edge: { a: [number, number]; b: [number, number]; dir: number } = boundary[cursor];
      points.push(edge.a);
      const nextKey: string = `${edge.b[0]},${edge.b[1]}`;
      const candidates: number[] = (outgoing.get(nextKey) || []).filter((item) => !used[item]);
      if (!candidates.length) {
        cursor = null;
        break;
      }
      let best: number = candidates[0];
      let bestRank: number = 99;
      for (const candidate of candidates) {
        const turn = (boundary[candidate].dir - edge.dir + 4) % 4;
        const rank = turnRank[turn] ?? 4;
        if (rank < bestRank) {
          bestRank = rank;
          best = candidate;
        }
      }
      cursor = best;
    }
    if (points.length >= 4) loops.push(points);
  }
  const signedArea = (points: Array<[number, number]>) => {
    let sum = 0;
    for (let i = 0; i < points.length; i += 1) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[(i + 1) % points.length];
      sum += x1 * y2 - x2 * y1;
    }
    return Math.abs(sum) / 2;
  };
  const outer = loops.sort((a, b) => signedArea(b) - signedArea(a))[0] || [];
  if (!outer.length) return [];
  // 合并共线点，输出简洁正交多边形（毫米，裁剪到楼层外包尺寸）
  const simplified: Array<[number, number]> = [];
  for (let i = 0; i < outer.length; i += 1) {
    const prev = outer[(i - 1 + outer.length) % outer.length];
    const current = outer[i];
    const next = outer[(i + 1) % outer.length];
    const sameX = prev[0] === current[0] && current[0] === next[0];
    const sameY = prev[1] === current[1] && current[1] === next[1];
    if (sameX || sameY) continue;
    simplified.push([
      Math.max(0, Math.min(width, Math.round(current[0] * cell))),
      Math.max(0, Math.min(depth, Math.round(current[1] * cell))),
    ]);
  }
  return simplified.length >= 4 ? simplified : [];
}

function deriveRooms(
  floorId: PlanFloor,
  width: number,
  depth: number,
  walls: PlanWall[],
  labels: ParsedLabel[],
): PlanRoom[] {
  const cell = Math.max(100, Math.round(Math.max(width, depth) / 96));
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(depth / cell));
  const count = cols * rows;
  const visited = new Uint8Array(count);
  const cellOwner = new Int16Array(count);
  cellOwner.fill(-1);
  const drafts: Array<{
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    centerX: number;
    centerY: number;
    areaM2: number;
    outline: Array<[number, number]>;
    cells: number[];
  }> = [];
  const directions: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const cellCenter = (index: number) => ({
    x: Math.min(width, (index % cols + 0.5) * cell),
    y: Math.min(depth, (Math.floor(index / cols) + 0.5) * cell),
  });

  for (let start = 0; start < count; start += 1) {
    if (visited[start]) continue;
    const queue = [start];
    const component: number[] = [];
    visited[start] = 1;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      component.push(current);
      const cx = current % cols;
      const cy = Math.floor(current / cols);
      const center = cellCenter(current);
      for (const [dx, dy] of directions) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const next = ny * cols + nx;
        if (visited[next]) continue;
        const target = cellCenter(next);
        if (segmentBlocked(center, target, walls)) continue;
        visited[next] = 1;
        queue.push(next);
      }
    }
    if (component.length < 2) continue;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    for (const index of component) {
      const center = cellCenter(index);
      sumX += center.x;
      sumY += center.y;
      const x = index % cols;
      const y = Math.floor(index / cols);
      minX = Math.min(minX, Math.max(0, x * cell));
      maxX = Math.max(maxX, Math.min(width, Math.min(width, (x + 1) * cell)));
      minY = Math.min(minY, Math.max(0, y * cell));
      maxY = Math.max(maxY, Math.min(depth, Math.min(depth, (y + 1) * cell)));
    }
    if (component.length * cell * cell < 1_000_000) continue;
    const outline = componentOutline(component, cols, rows, cell, width, depth);
    if (outline.length < 4) continue;
    const centerX = sumX / component.length;
    const centerY = sumY / component.length;
    let doubledArea = 0;
    for (let i = 0; i < outline.length; i += 1) {
      const [x1, y1] = outline[i];
      const [x2, y2] = outline[(i + 1) % outline.length];
      doubledArea += x1 * y2 - x2 * y1;
    }
    drafts.push({
      minX,
      minY,
      maxX,
      maxY,
      centerX,
      centerY,
      areaM2: Math.abs(doubledArea) / 2 / 1_000_000,
      outline,
      cells: component,
    });
  }

  // 源站同一开放空间允许放多个 HText（例如客厅 / 餐厅 / 玄关之间没有完整隔墙）。
  // 先按墙体拆连通域，再在有多标签的连通域内按最近标签做网格分区，避免把同一标签
  // 重复赋给多个区域，也避免开放空间只剩一个名字、其他房间凭空丢失。
  for (let draftIndex = 0; draftIndex < drafts.length; draftIndex += 1) {
    const draft = drafts[draftIndex];
    for (const index of draft.cells) cellOwner[index] = draftIndex;
  }

  const rooms: PlanRoom[] = [];
  for (let draftIndex = 0; draftIndex < drafts.length; draftIndex += 1) {
    const draft = drafts[draftIndex];
    const owners = labels.filter((label) => {
      const cx = Math.max(0, Math.min(cols - 1, Math.floor(label.x / cell)));
      const cy = Math.max(0, Math.min(rows - 1, Math.floor(label.y / cell)));
      return cellOwner[cy * cols + cx] === draftIndex;
    });
    if (!owners.length) continue;

    const buckets: number[][] = owners.map(() => []);
    for (const index of draft.cells) {
      const point = cellCenter(index);
      let best = 0;
      let distance = Number.POSITIVE_INFINITY;
      owners.forEach((label, labelIndex) => {
        const next = Math.hypot(label.x - point.x, label.y - point.y)
          + (label.areaLabel ? 0 : cell * 0.15);
        if (next < distance) {
          best = labelIndex;
          distance = next;
        }
      });
      buckets[best].push(index);
    }

    buckets.forEach((cells, labelIndex) => {
      if (cells.length < 2) return;
      const polygon = componentOutline(cells, cols, rows, cell, width, depth);
      if (polygon.length < 4) return;
      let doubledArea = 0;
      for (let index = 0; index < polygon.length; index += 1) {
        const [x1, y1] = polygon[index];
        const [x2, y2] = polygon[(index + 1) % polygon.length];
        doubledArea += x1 * y2 - x2 * y1;
      }
      if (Math.abs(doubledArea) / 2 < 1_000_000) return;
      const roomIndex = rooms.length + 1;
      rooms.push({
        id: `xz-${floorId}-room-${roomIndex}`,
        roomId: `xz-${floorId}-room-${roomIndex}`,
        name: owners[labelIndex].name,
        floor: floorId,
        polygon,
      });
    });
  }
  return rooms;
}

function normalizeFurnitureSize(
  name: string,
  rawW: number,
  rawH: number,
): { w: number; h: number; shape: 'rect' | 'circle' } {
  if (name === '餐桌') {
    const diameter = Math.max(600, Math.round((rawW + rawH) / 2));
    return { w: diameter, h: diameter, shape: 'circle' };
  }
  return { w: rawW, h: rawH, shape: 'rect' };
}

function sourceDoorDirection(
  wall: PlanWall,
  direction: string,
  gateLike: boolean,
): Pick<PlanOpening, 'swing' | 'hinge'> {
  const horizontal = Math.abs(wall.y1 - wall.y2) <= 1;
  const ux = Math.sign(wall.x2 - wall.x1);
  const uy = Math.sign(wall.y2 - wall.y1);
  let sideX = 0;
  let sideY = 0;
  let hinge: PlanOpening['hinge'] | undefined;

  if (horizontal) {
    sideY = direction.includes('Top') ? 1 : -1;
    if (!gateLike) {
      const hingeAtLowX = direction.includes('Left');
      hinge = (hingeAtLowX ? wall.x1 <= wall.x2 : wall.x1 >= wall.x2) ? 'start' : 'end';
    }
  } else {
    sideX = direction.includes('Left') ? -1 : 1;
    if (!gateLike) {
      const hingeAtHighY = direction.includes('Top');
      hinge = (hingeAtHighY ? wall.y1 >= wall.y2 : wall.y1 <= wall.y2) ? 'start' : 'end';
    }
  }
  // doorSymbols 的 swing=1 指向墙轴线左侧法线 (-uy, ux)。
  const swing: 1 | -1 = (-uy * sideX + ux * sideY) >= 0 ? 1 : -1;
  return { swing, ...(hinge ? { hinge } : {}) };
}

function parseFloor(
  raw: string,
  floorNumber: number,
): {
  floorId: PlanFloor;
  widthMm: number;
  depthMm: number;
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  furniture: PlanFurniture[];
} {
  const lines = raw.split(/\r\r\n|\n\n|\r?\n/).map((line) => line.trim()).filter(Boolean);
  const floorId = `floor${floorNumber}`;
  const sizeLine = lines.find((line) => line.startsWith('/house/Size')) || '';
  const sizeValues = sizeLine ? sizeLine.slice('/house/Size'.length).split(',').slice(1).map(Number) : [];
  const widthHint = sizeValues[0] || 0;
  const rawPoints = new Map<string, ParsedPoint>();
  for (const line of lines) {
    const item = fields(line, '/house/HInterPoint');
    if (!item) continue;
    const sx = Number(item.values[0]);
    const sy = Number(item.values[2]);
    if (Number.isFinite(sx) && Number.isFinite(sy)) rawPoints.set(item.id, { sx, sy });
  }
  const points = [...rawPoints.values()];
  const minSx = points.length ? Math.min(...points.map((point) => point.sx)) : 0;
  const minSy = points.length ? Math.min(...points.map((point) => point.sy)) : 0;
  const maxSx = Math.max(...points.map((point) => point.sx), minSx + 1);
  const maxSy = Math.max(...points.map((point) => point.sy), minSy + 1);
  const scale = widthHint > 0 ? widthHint / Math.max(1, maxSx - minSx) : 10;
  const widthMm = Math.round((maxSx - minSx) * scale);
  const depthMm = Math.round((maxSy - minSy) * scale);
  const toPlan = (point: ParsedPoint): { x: number; y: number } => ({
    x: (point.sx - minSx) * scale,
    y: depthMm - (point.sy - minSy) * scale,
  });

  const walls: PlanWall[] = [];
  const wallBySource = new Map<string, PlanWall>();
  const rawWallLines: Array<{ id: string; p1: string; p2: string; thickness: number; type: string }> = [];
  for (const line of lines) {
    const item = fields(line, '/house/HWall');
    if (!item) continue;
    rawWallLines.push({
      id: item.id,
      p1: item.values[0],
      p2: item.values[1],
      thickness: Number(item.values[2]) || 24,
      type: item.values[4] || 'Wall',
    });
  }
  for (const item of rawWallLines) {
    const p1 = rawPoints.get(item.p1);
    const p2 = rawPoints.get(item.p2);
    if (!p1 || !p2) continue;
    const a = toPlan(p1);
    const b = toPlan(p2);
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const boundary = Math.abs(midX) <= 100 || Math.abs(midX - widthMm) <= 100
      || Math.abs(midY) <= 100 || Math.abs(midY - depthMm) <= 100;
    const external = boundary && item.type !== 'Balustrade';
    const thickness = item.type === 'Balustrade' ? 100 : external ? 240 : 120;
    const wall: PlanWall = {
      id: `xz-${floorId}-w-${item.id}`,
      floor: floorId,
      x1: Math.round(a.x),
      y1: Math.round(a.y),
      x2: Math.round(b.x),
      y2: Math.round(b.y),
      thickness,
      kind: external ? 'external' : 'internal',
    };
    walls.push(wall);
    wallBySource.set(item.id, wall);
  }

  const openings: PlanOpening[] = [];
  let doorNo = 0;
  let windowNo = 0;
  for (const line of lines) {
    const win = fields(line, '/house/HWin');
    if (win) {
      const wall = wallBySource.get(win.values[0]);
      if (!wall) continue;
      const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
      const width = Math.max(300, Math.round(Number(win.values[2]) || 900));
      openings.push({
        id: `xz-${floorId}-win-${win.id}`,
        wallId: wall.id,
        kind: 'window',
        center: Math.round(Math.max(width / 2, Math.min(length - width / 2, length * (Number(win.values[1]) || 0.5)))),
        width,
        sillHeight: 900,
        lintelHeight: 2400,
        code: `C${++windowNo}`,
      });
      continue;
    }
    const door = fields(line, '/house/HDoor');
    if (!door) continue;
    if (door.values[3] === 'None') continue;
    const wall = wallBySource.get(door.values[0]);
    if (!wall) continue;
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    const width = Math.max(600, Math.round(Number(door.values[2]) || 900));
    const doorType = door.values[3] || '';
    const isGate = /Gate|Yard/i.test(doorType);
    const direction = door.values[4] || '';
    const geometry = sourceDoorDirection(wall, direction, /Gate|Yard|Plug|Shutter/i.test(doorType));
    openings.push({
      id: `xz-${floorId}-door-${door.id}`,
      wallId: wall.id,
      kind: 'door',
      center: Math.round(Math.max(width / 2, Math.min(length - width / 2, length * (Number(door.values[1]) || 0.5)))),
      width,
      double: isGate && width >= 1500,
      ...geometry,
      sillHeight: 0,
      lintelHeight: isGate ? 2700 : 2100,
      code: `M${++doorNo}`,
    });
  }

  const labels: ParsedLabel[] = [];
  for (const line of lines) {
    const text = fields(line, '/house/HText');
    if (!text) continue;
    const x1 = Number(text.values[0]);
    const y1 = Number(text.values[1]);
    const x2 = Number(text.values[2]);
    const y2 = Number(text.values[3]);
    const rawLabel = text.values[4] || '';
    const name = cleanRoomName(rawLabel);
    if (!name) continue;
    const point = toPlan({ sx: (x1 + x2) / 2, sy: (y1 + y2) / 2 });
    labels.push({
      ...point,
      name,
      areaLabel: text.values[5] === 'True',
      ...(labelAreaHint(rawLabel) ? { areaHint: labelAreaHint(rawLabel) } : {}),
    });
  }
  // 源站的墙体会在门窗位置留出缺口；房间分区必须把两类洞口都补成临时挡板，
  // 否则相邻房间会从窗户串成同一个连通域，导致客厅/餐厅/露台等被吞并。
  const roomBarriers: PlanWall[] = [...walls];
  for (const opening of openings) {
    const wall = walls.find((item) => item.id === opening.wallId);
    if (!wall) continue;
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
    const ux = (wall.x2 - wall.x1) / length;
    const uy = (wall.y2 - wall.y1) / length;
    const start = Math.max(0, opening.center - opening.width / 2);
    const end = Math.min(length, opening.center + opening.width / 2);
    roomBarriers.push({
      ...wall,
      id: `${wall.id}-${opening.kind}-barrier-${opening.id}`,
      x1: wall.x1 + ux * start,
      y1: wall.y1 + uy * start,
      x2: wall.x1 + ux * end,
      y2: wall.y1 + uy * end,
      thickness: 1,
      kind: 'internal',
    });
  }
  const rooms = deriveRooms(floorId, widthMm, depthMm, roomBarriers, labels);
  const furniture: PlanFurniture[] = [];
  for (const line of lines) {
    const definition = REMOTE_FURNITURE_BY_SPECIFICITY.find((item) => line.startsWith(item.prefix));
    if (!definition) continue;
    const item = fields(line, definition.prefix);
    if (!item) continue;
    const sx1 = Number(item.values[0]);
    const sy1 = Number(item.values[1]);
    const sx2 = Number(item.values[2]);
    const sy2 = Number(item.values[3]);
    if (![sx1, sy1, sx2, sy2].every(Number.isFinite)) continue;
    const a = toPlan({ sx: sx1, sy: sy1 });
    const b = toPlan({ sx: sx2, sy: sy2 });
    const rawX = Math.min(a.x, b.x);
    const rawY = Math.min(a.y, b.y);
    const rawW = Math.abs(b.x - a.x);
    const rawH = Math.abs(b.y - a.y);
    if (rawW < 100 || rawH < 100) continue;
    const size = normalizeFurnitureSize(definition.name, Math.round(rawW), Math.round(rawH));
    const centerX = rawX + rawW / 2;
    const centerY = rawY + rawH / 2;
    const x = Math.round(size.shape === 'circle' ? centerX : centerX - size.w / 2);
    const y = Math.round(size.shape === 'circle' ? centerY : centerY - size.h / 2);
    furniture.push({
      id: `xzf-${floorId}-${definition.prefix.split('/').at(-1)}-${item.id}`,
      name: definition.name,
      floor: floorId,
      kind: definition.kind,
      shape: size.shape,
      x,
      y,
      w: size.w,
      h: size.h,
      height: definition.height,
      rotation: 0,
      ...(definition.material ? { material: definition.material } : {}),
    });
  }
  return { floorId, widthMm, depthMm, walls, openings, rooms, furniture };
}

export function buildRemoteEditableSnapshot(input: RemoteEditableFloorplan): {
  snapshot: PlanSnapshot;
  furnitureSnapshot: FurnitureSnapshot;
  floorCount: number;
  widthMm: number;
  depthMm: number;
} {
  const floorPlans: Record<PlanFloor, { walls: PlanWall[]; openings: PlanOpening[] }> = {};
  const customRooms: Record<PlanFloor, PlanRoom[]> = {};
  const furnitureFloors: Record<PlanFloor, PlanFurniture[]> = {};
  const outlineAdjusted: Record<PlanFloor, boolean> = {};
  const roomPolygons: Record<PlanFloor, Record<string, Array<[number, number]>>> = {};
  const parsed = input.floors.slice(0, input.floorCount).map((floor, index) => parseFloor(floor, index + 1));
  for (const floor of parsed) {
    floorPlans[floor.floorId] = { walls: floor.walls, openings: floor.openings };
    customRooms[floor.floorId] = floor.rooms;
    furnitureFloors[floor.floorId] = floor.furniture;
    roomPolygons[floor.floorId] = {};
    outlineAdjusted[floor.floorId] = true;
  }
  const empty = { walls: [], openings: [] };
  const emptyFurniture: PlanFurniture[] = [];
  return {
    floorCount: parsed.length,
    widthMm: parsed[0]?.widthMm || 0,
    depthMm: parsed[0]?.depthMm || 0,
    snapshot: {
      geometryVersion: 2,
      floor1: floorPlans.floor1 || empty,
      floor2: floorPlans.floor2 || empty,
      floor3: floorPlans.floor3 || empty,
      floors: floorPlans,
      roomNames: {},
      roomPolygons,
      customRooms,
      outlineAdjusted,
    },
    furnitureSnapshot: {
      version: 3,
      floor1: furnitureFloors.floor1 || emptyFurniture,
      floor2: furnitureFloors.floor2 || emptyFurniture,
      floor3: furnitureFloors.floor3 || emptyFurniture,
      floors: furnitureFloors,
    },
  };
}
