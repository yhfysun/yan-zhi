/**
 * 嵌入式 P1/P2 后端协调器的类型安全前端客户端。
 *
 * 边界（与方案 §九一致）：前端**不直接**读写串口、不执行本机命令；一切走
 * `/plugin/embedded-mode/*`。真实串口/TCP 会话在服务器侧的 serial-bridge 里，
 * 前端只做「打开 → 轮询帧 → 写入 → 关闭」。返回沿用 apiFetch 的 `{ data } | ApiError`。
 */
import { apiFetch, type ApiError } from './client';
import type { EmbeddedBoardProfile, EmbeddedLessonEvidence } from '@yan-zhi/shared';

const BASE = '/plugin/embedded-mode';

export type EmbeddedApiResult<T> = { data: T } | ApiError;

export interface EmbeddedStatusDto {
  ready: boolean;
  features: {
    toolchain: boolean;
    realSerial: boolean;
    tcpBridge: boolean;
    evidence: boolean;
    protocols: boolean;
  };
}

/** 后端裁剪过的板卡 DTO（含 manualFlash 标记，比 shared profile 多一个 UI 需要的字段）。 */
export interface EmbeddedBoardDto {
  id: string;
  vendor: string;
  chip: string;
  frameworks: readonly string[];
  defaultBaud: number;
  toolchain?: string;
  connect?: string;
  requirements: readonly string[];
  docsUrl: string;
  moduleSupport?: Record<string, string>;
  manualFlash: boolean;
}

export interface EmbeddedPortsDto {
  available: boolean;
  ports: Array<{ path: string; manufacturer?: string; serialNumber?: string; pnpId?: string }>;
  hint?: string;
}

export interface EmbeddedToolchainDto {
  action: 'detect' | 'build' | 'flash' | 'monitor';
  ok: boolean;
  kind: string;
  message: string;
  hint?: string;
  detail?: string;
  manualFlash?: boolean;
}

export interface EmbeddedSessionDto {
  ok: boolean;
  sessionId: string;
  kind: 'serial' | 'tcp';
  label: string;
}

/** 与 serial-bridge 的 BridgeFrameDto 对齐。 */
export interface EmbeddedFrameDto {
  seq: number;
  at: number;
  direction: string;
  source: string;
  hex: string;
  ascii: string;
  parsedOk: boolean;
  parsedCommand?: number;
  parsedReason?: string;
}

export interface EmbeddedFramesDto {
  frames: EmbeddedFrameDto[];
  closed: boolean;
  reconnectable?: boolean;
  lastSummary?: string;
}

export interface EmbeddedEvidenceDto {
  evidence: EmbeddedLessonEvidence | null;
}

export function embeddedStatus(): Promise<EmbeddedApiResult<EmbeddedStatusDto>> {
  return apiFetch<EmbeddedStatusDto>(`${BASE}/status`);
}

export function embeddedBoards(): Promise<EmbeddedApiResult<{ boards: EmbeddedBoardDto[] }>> {
  return apiFetch<{ boards: EmbeddedBoardDto[] }>(`${BASE}/boards`);
}

export function embeddedPorts(): Promise<EmbeddedApiResult<EmbeddedPortsDto>> {
  return apiFetch<EmbeddedPortsDto>(`${BASE}/ports`);
}

export function embeddedDetect(boardId: string): Promise<EmbeddedApiResult<EmbeddedToolchainDto>> {
  return apiFetch<EmbeddedToolchainDto>(`${BASE}/toolchain/detect`, {
    method: 'POST',
    body: JSON.stringify({ boardId }),
  });
}

export function embeddedBuild(args: { boardId: string; project: string; buildDir?: string }): Promise<EmbeddedApiResult<EmbeddedToolchainDto>> {
  return apiFetch<EmbeddedToolchainDto>(`${BASE}/toolchain/build`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function embeddedFlash(args: { boardId: string; port: string; baud?: number; project?: string; confirm: true }): Promise<EmbeddedApiResult<EmbeddedToolchainDto>> {
  return apiFetch<EmbeddedToolchainDto>(`${BASE}/toolchain/flash`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

export function embeddedOpenSerial(req: {
  kind: 'serial' | 'tcp';
  port?: string;
  baud?: number;
  host?: string;
  tcpPort?: number;
  /** §1.3 TCP 远程桥鉴权/加密/心跳（仅 tcp 生效）。 */
  token?: string;
  tls?: boolean;
  heartbeatMs?: number;
  reconnect?: boolean;
}): Promise<EmbeddedApiResult<EmbeddedSessionDto>> {
  return apiFetch<EmbeddedSessionDto>(`${BASE}/serial/open`, {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

/** §6.2 全片擦除：显式确认（confirm=true），后端审计。 */
export function embeddedErase(args: { boardId: string; port?: string; confirm: true }): Promise<EmbeddedApiResult<EmbeddedToolchainDto>> {
  return apiFetch<EmbeddedToolchainDto>(`${BASE}/toolchain/erase`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

/** §2.3 arduino-cli core 安装引导（update-index → core install，可离线 --additional-urls）。 */
export function embeddedCoreInstall(args: { ref: string; additionalUrls?: string[] }): Promise<EmbeddedApiResult<{ ok: boolean; ref: string; steps: Array<{ argv: string[]; ok: boolean; code: number; digest: string }> }>> {
  return apiFetch(`${BASE}/toolchain/core-install`, {
    method: 'POST',
    body: JSON.stringify(args),
  });
}

/** §6.2 烧录/擦除审计（按当前用户隔离）。 */
export function embeddedFlashAudit(params: { boardId?: string; action?: 'flash' | 'erase' } = {}): Promise<EmbeddedApiResult<{ audit: Array<{ id: string; boardId: string; chip: string; action: string; ok: boolean; kind: string; port: string; message: string; createdAt: number }> }>> {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null) as [string, string][]).toString();
  return apiFetch(`${BASE}/audit/flash${q ? `?${q}` : ''}`);
}

export function embeddedWrite(id: string, payload: string): Promise<EmbeddedApiResult<{ ok: boolean; seq: number }>> {
  return apiFetch<{ ok: boolean; seq: number }>(`${BASE}/serial/${encodeURIComponent(id)}/write`, {
    method: 'POST',
    body: JSON.stringify({ payload }),
  });
}

export function embeddedFrames(id: string, since = 0): Promise<EmbeddedApiResult<EmbeddedFramesDto>> {
  return apiFetch<EmbeddedFramesDto>(`${BASE}/serial/${encodeURIComponent(id)}/frames?since=${since}`);
}

export function embeddedClose(id: string): Promise<EmbeddedApiResult<{ ok: boolean; summary: string }>> {
  return apiFetch<{ ok: boolean; summary: string }>(`${BASE}/serial/${encodeURIComponent(id)}/close`, {
    method: 'POST',
  });
}

export function embeddedListSessions(): Promise<EmbeddedApiResult<{ sessions: Array<{ id: string; kind: string; label: string; closed: boolean; frameCount: number }> }>> {
  return apiFetch(`${BASE}/serial`);
}

export function embeddedPushEvidence(evidence: EmbeddedLessonEvidence): Promise<EmbeddedApiResult<{ ok: boolean; id: string }>> {
  return apiFetch<{ ok: boolean; id: string }>(`${BASE}/evidence`, {
    method: 'POST',
    body: JSON.stringify({ evidence }),
  });
}

export function embeddedLatestEvidence(params: { coursePackageId: string; lessonId: string; experimentId: string }): Promise<EmbeddedApiResult<EmbeddedEvidenceDto>> {
  const q = new URLSearchParams(params).toString();
  return apiFetch<EmbeddedEvidenceDto>(`${BASE}/evidence/latest?${q}`);
}

// ── 二轮新增：报告 / 排障联动 / 知识库 / 进阶 / 远程实验室 ──

/** 学习报告 DTO（shared LearningReport 的服务端形态，含文字摘要）。 */
export interface EmbeddedReportDto {
  report: {
    coursePackageId: string;
    total: number;
    mastered: number;
    realMastered: number;
    coverage: number;
    experiments: Array<{ experimentId: string; title: string; module: number; passed: boolean; hasRealPass: boolean; latestStatus: string }>;
    byModule: Record<string, { total: number; mastered: number }>;
  };
  summary: string;
}

export function embeddedReport(coursePackageId = '嵌入式开发'): Promise<EmbeddedApiResult<EmbeddedReportDto>> {
  return apiFetch<EmbeddedReportDto>(`${BASE}/evidence/report?coursePackageId=${encodeURIComponent(coursePackageId)}`);
}

export interface EmbeddedTroubleshootDto {
  context: { boardId: string; chip: string; toolchain: string; action: string; kind: string; ok: boolean; digest: string; suggestions: string[] };
  faultCases: Array<{ id: string; cause: string; fix: string }>;
}

export function embeddedTroubleshoot(args: { boardId: string; action?: string; ok?: boolean; kind?: string; message?: string }): Promise<EmbeddedApiResult<EmbeddedTroubleshootDto>> {
  return apiFetch<EmbeddedTroubleshootDto>(`${BASE}/troubleshoot`, { method: 'POST', body: JSON.stringify(args) });
}

export function embeddedKnowledge(boardId?: string): Promise<EmbeddedApiResult<{ knowledge: unknown }>> {
  return apiFetch(boardId ? `${BASE}/knowledge/${encodeURIComponent(boardId)}` : `${BASE}/knowledge`);
}

export function embeddedAdvanced(): Promise<EmbeddedApiResult<{ modules: Record<string, unknown>; experiments: unknown[] }>> {
  return apiFetch(`${BASE}/advanced`);
}

export interface EmbeddedLabDeviceDto {
  id: string; label: string; boardId: string; host: string; tcpPort: number; serialPort?: string;
  status: 'idle' | 'occupied' | 'maintenance' | 'offline'; hold?: { userId: string; startedAt: number; releaseAt: number } | null;
}

export function embeddedLabList(): Promise<EmbeddedApiResult<{ devices: EmbeddedLabDeviceDto[]; utilization: { total: number; occupied: number; idle: number; utilization: number } }>> {
  return apiFetch(`${BASE}/lab`);
}

export function embeddedLabRegister(device: EmbeddedLabDeviceDto): Promise<EmbeddedApiResult<{ ok: boolean }>> {
  return apiFetch(`${BASE}/lab/devices`, { method: 'POST', body: JSON.stringify({ device }) });
}

export function embeddedLabSchedule(args: { boardId?: string; durationMs: number }): Promise<EmbeddedApiResult<{ ok: boolean; deviceId?: string; startAt?: number; releaseAt?: number; waitMs?: number; reason?: string; endpoint?: EmbeddedLabDeviceDto }>> {
  return apiFetch(`${BASE}/lab/schedule`, { method: 'POST', body: JSON.stringify(args) });
}

export function embeddedLabRelease(id: string): Promise<EmbeddedApiResult<{ ok: boolean }>> {
  return apiFetch(`${BASE}/lab/${encodeURIComponent(id)}/release`, { method: 'POST' });
}

export type { EmbeddedBoardProfile };
