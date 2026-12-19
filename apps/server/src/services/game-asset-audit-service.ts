import { checkAssetsLedger, type LedgerDiagnostic } from './game-assets-ledger.js';
import {
  GameStoreError,
  getGameProject,
  listGameAssets,
  listGameAssetsMissingAiDisclosure,
  listGameAssetsMissingProvenance,
} from './game-project-store.js';
import {
  listProjectFiles,
  readProjectFile,
  readProjectTextFile,
} from './game-workspace-store.js';

export interface GameAssetAuditIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  file?: string;
  fix?: string;
  source: 'db' | 'csv';
}

export interface GameAssetAuditResult {
  ok: boolean;
  blocking: GameAssetAuditIssue[];
  warnings: GameAssetAuditIssue[];
  db: {
    registered: number;
    missingProvenance: string[];
    missingAiDisclosure: string[];
  };
  csv: {
    exists: boolean;
    diagnostics: LedgerDiagnostic[];
  };
}

/**
 * 素材台账只读审计：收口工具、路由与上传闸门三处口径。
 * - 阻断项：DB 已登记但缺来源/许可/作者、AI 生成未披露、CSV 中的 error 级问题；
 * - 提醒项：CSV 中未登记/缺台账等 warning，不阻断导入工程的首次平台构建上传。
 */
export function auditGameAssets(projectId: string): GameAssetAuditResult {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const files = listProjectFiles(projectId);
  const dbAssets = listGameAssets(projectId);
  const dbRegisteredPaths = new Set(dbAssets.map((asset) => String(asset.path).replace(/\\/g, '/')));
  let csvText: string | null = null;
  try {
    csvText = readProjectTextFile(projectId, 'design/assets.csv');
  } catch {
    csvText = null;
  }
  const ledgerDiagnostics = checkAssetsLedger({
    csvText,
    assetFilePaths: files.map((file) => file.path),
    dbRegisteredPaths,
    readPng: (path) => {
      try {
        return readProjectFile(projectId, path);
      } catch {
        return null;
      }
    },
  });
  const missingProvenance = listGameAssetsMissingProvenance(projectId).map((asset) => asset.path);
  const missingAiDisclosure = listGameAssetsMissingAiDisclosure(projectId).map((asset) => asset.path);

  const seen = new Set<string>();
  const pushUnique = (list: GameAssetAuditIssue[], issue: GameAssetAuditIssue): void => {
    const key = `${issue.code}:${issue.file || ''}:${issue.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(issue);
  };
  const blocking: GameAssetAuditIssue[] = [];
  const warnings: GameAssetAuditIssue[] = [];
  for (const path of missingProvenance) {
    pushUnique(blocking, {
      code: 'ASSET_PROVENANCE_MISSING',
      severity: 'error',
      message: `素材缺少来源/许可/作者：${path}`,
      file: path,
      fix: '用 game_asset_register 补齐 source、license、author 后再上传',
      source: 'db',
    });
  }
  for (const path of missingAiDisclosure) {
    pushUnique(blocking, {
      code: 'ASSET_AI_DISCLOSURE_MISSING',
      severity: 'error',
      message: `AI 生成素材缺少披露说明：${path}`,
      file: path,
      fix: '补齐 aiDisclosure（工具、预生成/实时、玩家可见性）后再上传',
      source: 'db',
    });
  }
  for (const diagnostic of ledgerDiagnostics) {
    const issue: GameAssetAuditIssue = {
      code: diagnostic.code,
      severity: diagnostic.severity === 'error' ? 'error' : 'warning',
      message: diagnostic.message,
      ...(diagnostic.file ? { file: diagnostic.file } : {}),
      ...(diagnostic.fix ? { fix: diagnostic.fix } : {}),
      source: 'csv',
    };
    if (diagnostic.severity === 'error') pushUnique(blocking, issue);
    else pushUnique(warnings, issue);
  }

  return {
    ok: blocking.length === 0,
    blocking,
    warnings,
    db: {
      registered: dbAssets.length,
      missingProvenance,
      missingAiDisclosure,
    },
    csv: {
      exists: csvText !== null,
      diagnostics: ledgerDiagnostics,
    },
  };
}
