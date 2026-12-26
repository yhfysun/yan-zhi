// 智造设计 · 路径 B：应用侧几何结构化导出。
// 直接复用平面几何数据生成条件清单与掩膜配色，供去标注线稿、mask 合成和图生图条件使用。

import {
  furnitureFootprint,
  openingSpan,
  roomArea,
  roomCenter,
  type PlanFurniture,
  type PlanOpening,
  type PlanRoom,
  type PlanWall,
} from './designStudioGeometry';
import {
  DESIGN_GEOMETRY_SCHEMA,
  DESIGN_GEOMETRY_SCHEMA_VERSION,
  type DesignGeometryConditions,
  type DesignGeometryFurnitureCondition,
  type DesignGeometryOpeningCondition,
  type DesignGeometryRoomCondition,
} from '@yan-zhi/shared';

export type {
  DesignGeometryConditions,
  DesignGeometryFurnitureCondition,
  DesignGeometryOpeningCondition,
  DesignGeometryRoomCondition,
} from '@yan-zhi/shared';

/** 房间 mask 的唯一颜色表；每个颜色只对应一个房间。 */
export const PLAN_GEOMETRY_ROOM_COLORS = [
  '#ff3b30',
  '#34c759',
  '#0a84ff',
  '#ffcc00',
  '#af52de',
  '#ff9500',
  '#5ac8fa',
  '#ff2d55',
  '#30d158',
  '#64d2ff',
  '#bf5af2',
  '#ffd60a',
  '#ff6482',
  '#66d4cf',
  '#ff9f0a',
  '#8e8e93',
] as const;

export function geometryRoomColor(index: number): string {
  const safe = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return PLAN_GEOMETRY_ROOM_COLORS[safe % PLAN_GEOMETRY_ROOM_COLORS.length];
}

type GeometryBounds = {
  left: number;
  right: number;
  bottom: number;
  top: number;
  width: number;
  depth: number;
};

function roomBounds(room: DesignGeometryRoomCondition): GeometryBounds {
  const xs = room.polygon.map(([x]) => x);
  const ys = room.polygon.map(([, y]) => y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const bottom = Math.min(...ys);
  const top = Math.max(...ys);
  return {
    left: Math.round(left),
    right: Math.round(right),
    bottom: Math.round(bottom),
    top: Math.round(top),
    width: Math.round(right - left),
    depth: Math.round(top - bottom),
  };
}

function positionWithinBounds(
  center: [number, number],
  bounds: Pick<GeometryBounds, 'left' | 'right' | 'bottom' | 'top'>,
): string {
  const width = Math.max(1, bounds.right - bounds.left);
  const depth = Math.max(1, bounds.top - bounds.bottom);
  const xRatio = (center[0] - bounds.left) / width;
  const yRatio = (center[1] - bounds.bottom) / depth;
  const vertical = yRatio > 0.66 ? '上方' : yRatio < 0.34 ? '下方' : '中部';
  const horizontal = xRatio < 0.34 ? '偏左' : xRatio > 0.66 ? '偏右' : '居中';
  return `${vertical}${horizontal}`;
}

function roomShapeLabel(room: DesignGeometryRoomCondition): string {
  const xs = new Set(room.polygon.map(([x]) => Math.round(x)));
  const ys = new Set(room.polygon.map(([, y]) => Math.round(y)));
  if (room.polygon.length === 4 && xs.size === 2 && ys.size === 2) return '矩形独立房间';
  return '非矩形/L形连通空间（整体是一个房间，内部不得新增墙体）';
}

export interface PlanGeometryAssets {
  /** 纯墙线/门窗结构 SVG（无文字、无家具、无房间底色），供网关直接栅格化。 */
  lineworkSvg: string;
  /** 干净户型线稿 SVG：保留房间名、房间底色、家具与墙门窗，去掉轴号/尺寸/门窗编号/面积/图签。 */
  cleanPlanSvg: string;
  /** 仅墙/门窗/家具等线条的透明叠加 SVG，用于最终合成。 */
  overlaySvg: string;
  wallMaskSvg: string;
  openingMaskSvg: string;
  roomMaskSvg: string;
  contourMaskSvg: string;
  furnitureMaskSvg: string;
  roomMaskPalette: Record<string, string>;
}

export interface DesignGeometryConditionsInput {
  floor: string;
  floorLabel: string;
  storeyCount: number;
  widthMm: number;
  depthMm: number;
  walls: PlanWall[];
  openings: PlanOpening[];
  rooms: PlanRoom[];
  furniture: PlanFurniture[];
}

function pointInPolygon(x: number, y: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [xi, yi] = polygon[index];
    const [xj, yj] = polygon[previous];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function roomIdForPoint(rooms: PlanRoom[], x: number, y: number): string {
  const hit = rooms.find((room) => room.polygon.length >= 3 && pointInPolygon(x, y, room.polygon));
  return hit?.roomId || '';
}

/**
 * 把当前平面几何转成网关可直接消费的结构化条件。
 * 坐标全部为 mm，与原平面几何一致；maskColor 与 roomMaskSvg 中该房间的填充颜色一致。
 */
export function buildDesignGeometryConditions(input: DesignGeometryConditionsInput): DesignGeometryConditions {
  const rooms = input.rooms.map((room, index) => ({
    id: room.id,
    roomId: room.roomId,
    name: room.name || room.roomId || `房间${index + 1}`,
    areaM2: roomArea(room),
    polygon: room.polygon.map(([x, y]) => [x, y] as [number, number]),
    center: roomCenter(room),
    maskColor: geometryRoomColor(index),
  }));
  const wallMap = new Map(input.walls.map((wall) => [wall.id, wall]));
  const openings = input.openings.map((opening) => {
    const wall = wallMap.get(opening.wallId);
    const span = wall ? openingSpan(wall, opening) : { ax: 0, ay: 0, bx: 0, by: 0 };
    return {
      id: opening.id,
      code: opening.code || '',
      kind: opening.kind,
      wallId: opening.wallId,
      center: opening.center,
      width: opening.width,
      double: !!opening.double,
      ...(opening.swing ? { swing: opening.swing } : {}),
      span: {
        a: [span.ax, span.ay] as [number, number],
        b: [span.bx, span.by] as [number, number],
      },
    };
  });
  const furniture = input.furniture.map((item) => {
    const footprint = furnitureFootprint(item);
    const cx = footprint.x + footprint.w / 2;
    const cy = footprint.y + footprint.h / 2;
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      shape: item.shape,
      x: footprint.x,
      y: footprint.y,
      w: footprint.w,
      h: footprint.h,
      height: item.height,
      rotation: item.rotation ?? 0,
      roomId: roomIdForPoint(input.rooms, cx, cy),
      center: [cx, cy] as [number, number],
    };
  });
  return {
    schema: DESIGN_GEOMETRY_SCHEMA,
    schemaVersion: DESIGN_GEOMETRY_SCHEMA_VERSION,
    floor: input.floor,
    floorLabel: input.floorLabel,
    storey_count: Math.max(1, Math.round(Number(input.storeyCount) || 1)),
    width_mm: Math.max(0, Math.round(Number(input.widthMm) || 0)),
    depth_mm: Math.max(0, Math.round(Number(input.depthMm) || 0)),
    rooms,
    openings,
    furniture,
  };
}

/** 平面效果图提示词：整段必须是一个合法 JSON 字符串，包含几何条件、材质、镜头与门扇规则。 */
export function buildDesignRenderPromptJson(conditions: DesignGeometryConditions): string {
  const roomIndexById = new Map(conditions.rooms.map((room, index) => [room.roomId, index + 1]));
  const furnitureCounts = conditions.furniture.reduce<Record<string, number>>((counts, item) => {
    counts[item.kind] = (counts[item.kind] || 0) + 1;
    return counts;
  }, {});
  const bedCount = conditions.furniture.filter((item) => item.kind === 'bed').length;
  const floorBounds: GeometryBounds = {
    left: 0,
    right: Math.max(0, conditions.width_mm),
    bottom: 0,
    top: Math.max(0, conditions.depth_mm),
    width: Math.max(0, conditions.width_mm),
    depth: Math.max(0, conditions.depth_mm),
  };
  const roomBoundsById = new Map(conditions.rooms.map((room) => [room.roomId, roomBounds(room)]));
  return JSON.stringify({
    schema: 'yanzhi.design.render_request',
    schemaVersion: 2,
    task: 'floorplan_to_realistic_topdown',
    instruction: '根据输入线稿与结构化几何条件渲染写实俯视室内平面效果图。输入线稿是唯一结构依据；墙体、门窗、房间数量、房间边界、家具种类和位置必须严格保持不变，整层平面完整入画。不得凭想象补房间、补床或重新划分功能区。',
    reference_priority: {
      structure: '墙线、门窗、房间边界与连通关系全部以输入线稿为准',
      geometry: '下方 rooms 清单是穷尽清单，仅用于逐项核对，不得按文字重新设计户型',
    },
    floor: conditions.floor,
    floor_label: conditions.floorLabel,
    storey_count: conditions.storey_count,
    width_mm: conditions.width_mm,
    depth_mm: conditions.depth_mm,
    room_count: conditions.rooms.length,
    layout_lock: {
      room_count: conditions.rooms.length,
      bed_count: bedCount,
      furniture_counts: furnitureCounts,
      rooms: `房间总数必须严格等于 ${conditions.rooms.length}；禁止新增、拆分、合并、替换或改名。不得把客厅、餐厅、玄关、过道或空白地面改造成新的卧室/房间。`,
      beds: `床的总数必须严格等于 ${bedCount}；禁止额外添加床，禁止把餐桌、沙发、柜体或其他空地误画成床。`,
      walls: '只允许使用输入线稿中已经存在的墙；禁止为了切出新房间而增加任何隔墙。',
      furniture: '每个家具只能保留在 furniture.room_id 指定的房间内，不得复制、减少或换到其他房间。',
      positions: '每件家具必须同时按 room_ref、position_in_room、center 与 distance_to_room_edges_mm 定位；上下左右以图面方向为准，禁止自行挪动餐桌、床、沙发、灶具或洁具。',
    },
    coordinate_system: {
      origin: '左下角',
      x_axis: '从左到右',
      y_axis: '从下到上，y 值越大越靠上/北',
      image_direction: '图面上方=北/上，图面下方=南/下，图面左侧=西/左，图面右侧=东/右',
      unit: 'mm',
    },
    rooms: conditions.rooms.map((room, index) => {
      const bounds = roomBounds(room);
      const assignedFurniture = conditions.furniture
        .filter((item) => item.roomId === room.roomId)
        .map((item) => `${item.name}(${item.kind})`);
      return {
        id: room.roomId,
        ref: `R${index + 1}`,
        name: room.name,
        area_m2: Math.round(room.areaM2 * 10) / 10,
        position: positionWithinBounds(room.center, floorBounds),
        shape: roomShapeLabel(room),
        bounds_mm: {
          left: bounds.left,
          right: bounds.right,
          bottom: bounds.bottom,
          top: bounds.top,
        },
        size_mm: {
          width: bounds.width,
          depth: bounds.depth,
        },
        distance_to_floor_edges_mm: {
          left: bounds.left,
          right: Math.max(0, conditions.width_mm - bounds.right),
          bottom: bounds.bottom,
          top: Math.max(0, conditions.depth_mm - bounds.top),
        },
        center: room.center,
        polygon_mm: room.polygon.map(([x, y]) => [Math.round(x), Math.round(y)]),
        furniture: assignedFurniture,
        mask_color: room.maskColor,
      };
    }),
    openings: conditions.openings.map((opening) => ({
      code: opening.code,
      kind: opening.kind,
      wall_id: opening.wallId,
      center: opening.center,
      width: opening.width,
      double: opening.double,
      ...(opening.swing ? { swing: opening.swing } : {}),
      span: opening.span,
    })),
    furniture: conditions.furniture.map((item, index) => {
      const footprintBounds = {
        left: item.center[0] - item.w / 2,
        right: item.center[0] + item.w / 2,
        bottom: item.center[1] - item.h / 2,
        top: item.center[1] + item.h / 2,
      };
      const roomBoundsValue = roomBoundsById.get(item.roomId);
      const roomIndex = roomIndexById.get(item.roomId);
      const roomName = roomIndex ? conditions.rooms[roomIndex - 1]?.name || '' : '';
      return {
        ref: `F${index + 1}`,
        name: item.name,
        kind: item.kind,
        shape: item.shape,
        size_mm: { width: item.w, depth: item.h, height: item.height },
        center: item.center,
        rotation: item.rotation,
        room_ref: roomIndex ? `R${roomIndex}` : '',
        room_name: roomName,
        room_id: item.roomId,
        position_on_floor: positionWithinBounds(item.center, floorBounds),
        position_in_room: roomBoundsValue
          ? positionWithinBounds(item.center, roomBoundsValue)
          : '未绑定房间',
        distance_to_room_edges_mm: roomBoundsValue
          ? {
              left: Math.max(0, Math.round(footprintBounds.left - roomBoundsValue.left)),
              right: Math.max(0, Math.round(roomBoundsValue.right - footprintBounds.right)),
              bottom: Math.max(0, Math.round(footprintBounds.bottom - roomBoundsValue.bottom)),
              top: Math.max(0, Math.round(roomBoundsValue.top - footprintBounds.top)),
            }
          : null,
      };
    }),
    door_rendering: {
      placement: '只按 openings 中 kind=door 的门洞位置、宽度、单开/双开与 swing 渲染，不得移动门洞或增减门',
      orientation: '正上方垂直俯视：门框贴墙，门扇水平开启，开启弧线贴地；禁止门扇竖立、漂浮、倾斜或穿墙',
      lock: '门锁与把手只放在门扇自由端；单开门每扇一个，双开门左右对称各一个；五金简洁真实，禁止黑色大圆块、多余把手或乱码五金',
    },
    style: {
      material: '暖白墙面、原木地板、真实家具材质',
      lighting: '柔和自然光影',
      tone: '现代居家风格',
    },
    camera: '正上方90°垂直俯视室内平面效果图',
    constraints: [
      '禁止轴测、立面、透视或整栋房屋',
      '不出现文字、数字、尺寸线、轴号或水印',
      '房间功能按 rooms 名称与位置对应，家具按 furniture 轮廓与位置保留',
      `严格只绘制 ${conditions.rooms.length} 个房间；不得增加任何卧室或功能房`,
      `床的总数必须严格等于 ${bedCount}，不得新增床或重复绘制已有家具`,
      '标为非矩形/L形连通空间的房间必须保持开放连通，禁止在内部补墙、分隔或改成其他房间',
      '所有家具按 position_in_room 与 distance_to_room_edges_mm 原样摆放；圆桌必须保持圆形并留在所属房间，不得移动到厨房、卧室或过道',
    ],
  });
}
