// 智造设计 · 简单模式「风水参考」动态分析客户端。
// 把当前楼层真实布局回传给后端，由已配置的对话模型生成结论；失败返回可读 message。

import { api } from '../../api/client';

export type FengShuiOrientation = 'east' | 'south' | 'west' | 'north';
export type FengShuiFindingLevel = 'info' | 'warning' | 'folk';

export interface FengShuiEntranceInput {
  side: FengShuiOrientation | null;
  code?: string;
  widthMm?: number;
  roomName?: string;
}

export interface FengShuiRoomInput {
  id: string;
  name: string;
  kind: string;
  areaM2: number;
  centerX: number;
  centerY: number;
}

export interface FengShuiOpeningInput {
  kind: 'door' | 'window' | 'opening';
  code?: string;
  widthMm: number;
  side: FengShuiOrientation | null;
  adjacentRooms: string[];
}

export interface DesignFengShuiPayload {
  floor: string;
  orientation: FengShuiOrientation;
  outline: { widthMm: number; depthMm: number };
  entrance: FengShuiEntranceInput | null;
  rooms: FengShuiRoomInput[];
  openings: FengShuiOpeningInput[];
}

export interface DesignFengShuiFinding {
  title: string;
  detail: string;
  recommendation?: string;
  level: FengShuiFindingLevel;
}

export interface DesignFengShuiResult {
  orientation: FengShuiOrientation;
  summary: string;
  findings: DesignFengShuiFinding[];
}

export async function analyzeDesignFengShui(
  payload: DesignFengShuiPayload,
): Promise<
  { ok: true; data: DesignFengShuiResult }
  | { ok: false; message: string; status?: number }
> {
  const res = await api.post<DesignFengShuiResult>('/design/feng-shui', payload);
  if (res && typeof res === 'object' && 'data' in res) {
    return { ok: true, data: (res as { data: DesignFengShuiResult }).data };
  }
  const error = res as { error?: string; status?: number };
  return {
    ok: false,
    message: error?.error || '风水参考分析失败',
    ...(typeof error?.status === 'number' ? { status: error.status } : {}),
  };
}
