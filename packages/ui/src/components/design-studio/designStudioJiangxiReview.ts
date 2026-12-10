import type { JiangxiOrientation, JiangxiRuralPlanInput, JiangxiRoomKind } from '@yan-zhi/shared';
import {
  STAIRCASE,
  roomArea,
  wallAabb,
  presetRooms,
} from './designStudioGeometry';
import { activePresetName, planWalls } from './designStudioPlanStore';
import { designSiteState } from './designStudioSiteStore';
import type { PlanRoom } from './designStudioGeometry';
import type { DesignFloor } from './designStudioModel';
import { allFloorIds, floorLevel } from './designStudioFloors';

// ★ 楼层序号由楼层注册表派生（floorLevel），不再硬编码三层映射

function roomKind(room: PlanRoom): JiangxiRoomKind {
  const name = room.name;
  if (name.includes('老人房')) return 'elderBedroom';
  if (name.includes('主卧') || name.includes('次卧') || name.includes('卧室') || name.includes('书房')) return 'bedroom';
  if (name.includes('厨房') || name.includes('餐厨')) return 'kitchen';
  if (name.includes('卫生间') || name.includes('公卫')) return 'bathroom';
  if (name.includes('餐厅')) return 'dining';
  if (name.includes('玄关')) return 'corridor';
  if (name.includes('储藏') || name.includes('衣帽间')) return 'storage';
  if (name.includes('农机')) return 'farmTool';
  if (name.includes('庭院') || name.includes('露台')) return 'terrace';
  return 'living';
}

function rectangleSize(polygon: Array<[number, number]>): { widthMm: number; depthMm: number } {
  const xs = polygon.map((point) => point[0]);
  const ys = polygon.map((point) => point[1]);
  return {
    widthMm: Math.round(Math.max(...xs) - Math.min(...xs)),
    depthMm: Math.round(Math.max(...ys) - Math.min(...ys)),
  };
}

function roomOrientation(
  room: PlanRoom,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
): JiangxiOrientation {
  const totals = room.polygon.reduce<[number, number]>((center, point) => [center[0] + point[0], center[1] + point[1]], [0, 0]);
  const [cx, cy] = [totals[0] / room.polygon.length, totals[1] / room.polygon.length];
  const dx = cx - (bounds.minX + bounds.maxX) / 2;
  const dy = cy - (bounds.minY + bounds.maxY) / 2;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'east' : 'west';
  return dy < 0 ? 'south' : 'north';
}

export function buildJiangxiRuralPlanInput(): JiangxiRuralPlanInput {
  const preset = activePresetName();
  const allFloors: DesignFloor[] = allFloorIds();
  const floors = allFloors.filter((floor) => planWalls(floor).length > 0);
  const bounds = planWalls('floor1').reduce((box, wall) => {
    const aabb = wallAabb(wall);
    return {
      minX: Math.min(box.minX, aabb.minX),
      minY: Math.min(box.minY, aabb.minY),
      maxX: Math.max(box.maxX, aabb.maxX),
      maxY: Math.max(box.maxY, aabb.maxY),
    };
  }, { minX: Number.POSITIVE_INFINITY, minY: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, maxY: Number.NEGATIVE_INFINITY });

  const rooms = floors.flatMap((floor) => presetRooms(preset, floor).map((room) => ({
    id: room.id,
    kind: roomKind(room),
    floor: floorLevel(floor),
    areaM2: roomArea(room),
    ...rectangleSize(room.polygon),
    orientation: roomOrientation(room, bounds),
  })));

  const site = designSiteState();
  const stairWidth = STAIRCASE.x2 - STAIRCASE.x1;

  return {
    site: {
      landType: site.landType,
      plotAreaM2: Math.round(((site.plotWidthMm * site.plotDepthMm) / 1_000_000) * 10) / 10,
    },
    rooms,
    staircase: {
      treadWidthMm: Math.round((STAIRCASE.y2 - STAIRCASE.y1) / STAIRCASE.steps),
      riserHeightMm: Math.round((STAIRCASE.rise * 1000) / STAIRCASE.steps),
      flightWidthMm: stairWidth,
      landingWidthMm: 1200,
      platformHeadroomMm: 2000,
      cantilever: false,
      atEndOrCorner: false,
    },
    courtyard: preset === 'courtyard' ? {
      wallHeightMm: 1800,
      supportsParking: true,
      supportsFarmEquipment: true,
      supportsDrying: true,
      supportsVegetableGarden: true,
    } : undefined,
  };
}
