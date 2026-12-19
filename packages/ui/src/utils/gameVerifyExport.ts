import { api } from '../api/client';

export interface GameVerifyDiagnostic {
  code: string;
  message: string;
  file?: string;
  line?: number;
}

export interface GameVerifyCheck {
  id: string;
  label: string;
  status: string;
  gate?: boolean;
  diagnostics?: GameVerifyDiagnostic[];
}

export interface GameVerifyReport {
  ok: boolean;
  checks: GameVerifyCheck[];
  revision?: number;
  generatedAt?: number;
}

export interface GameExportResult {
  buildId: string;
  zipPath: string;
  sha256: string;
  files?: number;
  bytes?: number;
  revision?: number;
}

export type GameVerifyExportOutcome =
  | { ok: true; report: GameVerifyReport; exported: GameExportResult }
  | { ok: false; stage: 'verify'; error: string }
  | { ok: false; stage: 'verify'; error: string; report: GameVerifyReport }
  | { ok: false; stage: 'export'; error: string; report: GameVerifyReport };

function apiError(response: unknown): string {
  const row = response as { error?: string | { message?: string }; data?: { error?: { message?: string }; message?: string } };
  const nested = row?.data?.error?.message || row?.data?.message;
  if (nested) return String(nested);
  if (typeof row?.error === 'string') return row.error;
  if (row?.error && typeof row.error === 'object' && row.error.message) return String(row.error.message);
  return '';
}

/**
 * 一键验收并导出独立游戏包：先跑六道聚合验收，只有硬门全部通过才导出 ZIP。
 * 编辑器质量区与发布中心共用同一契约，避免两条入口的验收口径漂移。
 */
export async function verifyAndExportGame(projectId: string): Promise<GameVerifyExportOutcome> {
  let report: GameVerifyReport;
  try {
    const verifyResult = await api.post<GameVerifyReport>(
      `/plugin/game-studio/projects/${projectId}/verify`,
      {},
    );
    if (!('data' in verifyResult) || !verifyResult.data?.checks) {
      return { ok: false, stage: 'verify', error: apiError(verifyResult) || '验收执行失败' };
    }
    report = verifyResult.data;
  } catch (error) {
    return { ok: false, stage: 'verify', error: (error as Error)?.message || '验收执行失败' };
  }
  if (!report.ok) {
    return { ok: false, stage: 'verify', error: '验收未通过：有硬门未通过，已停止导出', report };
  }
  try {
    const exportResult = await api.post<GameExportResult>(
      `/plugin/game-studio/projects/${projectId}/export`,
      {},
    );
    if (!('data' in exportResult) || !exportResult.data?.sha256) {
      return { ok: false, stage: 'export', error: apiError(exportResult) || '导出失败', report };
    }
    return { ok: true, report, exported: exportResult.data };
  } catch (error) {
    return { ok: false, stage: 'export', error: (error as Error)?.message || '导出失败', report };
  }
}

export function formatExportInfo(result: GameExportResult, fallbackRevision = 0): string {
  const rev = result.revision ?? fallbackRevision;
  return `rev ${rev} · sha256 ${result.sha256.slice(0, 12)}…（${result.zipPath}）`;
}
