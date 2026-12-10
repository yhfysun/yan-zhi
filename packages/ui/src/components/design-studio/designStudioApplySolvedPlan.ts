// 智造设计 · 把平面求解结果写入当前项目的平面 store。
//
// 链路终点（交接文档第五节 4）：用户审阅 → 写入墙网/房间/门窗。
// 写入前先拍快照，失败整体回滚；3D 与 2D 通过 planWalls/planOpenings/planRoomPolygons 自动联动。

import type { DesignSolvedRoom } from '@yan-zhi/shared';
import { buildPlanFromRoomRects } from './designStudioRoomRects';
import {
  allPlanFloors,
  planOutlineSize,
  restorePlan,
  setFloorPlan,
  snapshotPlan,
  type PlanFloor,
} from './designStudioPlanStore';

export interface ApplySolvedPlanResult {
  ok: boolean;
  message: string;
  issues: string[];
  floors: PlanFloor[];
}

function toPlanFloor(floor: number): PlanFloor | null {
  const key = `floor${floor}` as PlanFloor;
  return allPlanFloors().includes(key) ? key : null;
}

/**
 * 按楼层分组写入。求解结果超出当前楼层注册表时返回失败并说明原因，
 * 不做截断或静默降级。
 */
export function applySolvedRoomsToPlan(rooms: DesignSolvedRoom[]): ApplySolvedPlanResult {
  const issues: string[] = [];
  if (!rooms?.length) {
    return { ok: false, message: '没有可写入的求解结果', issues: ['没有可写入的求解结果'], floors: [] };
  }

  const grouped = new Map<number, DesignSolvedRoom[]>();
  for (const room of rooms) {
    const list = grouped.get(room.floor) ?? [];
    list.push(room);
    grouped.set(room.floor, list);
  }

  const unsupported = [...grouped.keys()].filter((floor) => toPlanFloor(floor) == null);
  if (unsupported.length) {
    const message = `求解结果包含当前项目未注册的楼层（${unsupported.join('、')}）`;
    return { ok: false, message, issues: [message], floors: [] };
  }

  const snapshot = snapshotPlan();
  const written: PlanFloor[] = [];
  for (const [floor, floorRooms] of [...grouped.entries()].sort((a, b) => a[0] - b[0])) {
    const planFloor = toPlanFloor(floor) as PlanFloor;
    const plan = buildPlanFromRoomRects(floorRooms, planFloor);
    issues.push(...plan.issues);
    const result = setFloorPlan(planFloor, plan);
    if (!result.ok) {
      restorePlan(snapshot); // 任一层失败都整体回滚，避免出现半套平面
      return { ok: false, message: result.message, issues: [...issues, result.message], floors: [] };
    }
    written.push(planFloor);
  }

  const outline = planOutlineSize(written[0]);
  return {
    ok: true,
    message: `已写入 ${written.join('、')}：外轮廓 ${outline.widthMm} × ${outline.depthMm} mm`,
    issues,
    floors: written,
  };
}
