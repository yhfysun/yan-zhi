// 智造设计 · 房间关系图 / 平面求解的前端客户端。
// 全部走服务端代理；失败返回可读 message，不抛异常，不静默降级。

import { api } from '../../api/client';
import type {
  DesignRoomGraph,
  DesignRoomGraphIssue,
  DesignSiteContextFinding,
  DesignSiteContextInput,
  DesignSolvedRoom,
  JiangxiHomesteadLandType,
  JiangxiPlanReview,
} from '@yan-zhi/shared';

export interface DesignRoomGraphSite {
  landType: JiangxiHomesteadLandType;
  plotAreaM2: number;
  buildingAreaM2?: number;
  plotWidthMm?: number;
  plotDepthMm?: number;
}

export interface RoomGraphResult {
  graph: DesignRoomGraph | null;
  issues: DesignRoomGraphIssue[];
  review: JiangxiPlanReview | null;
  contextFindings?: DesignSiteContextFinding[];
  blocked: boolean;
}

export interface SolveResult {
  rooms: DesignSolvedRoom[];
  issues: DesignRoomGraphIssue[];
  usedAreaM2: number;
  availableAreaM2: number;
}

function unwrap<T>(res: unknown, fallbackMessage: string): { ok: true; data: T } | { ok: false; message: string } {
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: T }).data };
  }
  const error = res as { error?: string };
  return { ok: false, message: error?.error || fallbackMessage };
}

export async function generateRoomGraph(payload: {
  requirement: string;
  site: DesignRoomGraphSite;
  context?: DesignSiteContextInput;
  floorplanId?: string;
}): Promise<{ ok: true; data: RoomGraphResult } | { ok: false; message: string }> {
  const res = await api.post<RoomGraphResult>('/api/design/room-graph/generate', payload);
  return unwrap<RoomGraphResult>(res, '生成房间关系图失败');
}

export async function reviewRoomGraph(payload: {
  graph: unknown;
  site: DesignRoomGraphSite;
}): Promise<{ ok: true; data: RoomGraphResult } | { ok: false; message: string }> {
  const res = await api.post<RoomGraphResult>('/api/design/room-graph/review', payload);
  return unwrap<RoomGraphResult>(res, '复核房间关系图失败');
}

export async function solveRoomGraph(payload: {
  graph: unknown;
  footprintWidthMm: number;
  footprintDepthMm: number;
}): Promise<{ ok: true; data: SolveResult } | { ok: false; message: string }> {
  const res = await api.post<SolveResult>('/api/design/room-graph/solve', payload);
  return unwrap<SolveResult>(res, '平面求解失败');
}
