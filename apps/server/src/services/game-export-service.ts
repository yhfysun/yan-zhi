// 独立游戏包导出（tasks/game-studio-self-developed/plan.md Task 8.1 / 8.2）
//
// 契约：
//   - 发布门槛：导出前必须通过静态校验（当前 revision 的 validate 证据 passed），
//     校验失败直接拒绝并返回诊断——质量门禁由真实证据决定（Task 6.5）；
//   - 包内容：工程源码与运行所需资产 + CREDITS.md（来源与许可）+ RELEASE.md（版本与哈希）；
//     **排除** evidence/（调试证据）、versions/（内部快照）与临时文件；
//   - 包有 sha256 哈希与清单（RELEASE.md），落库为 game_build 记录（manifestHash = 内容哈希），
//     并写一条 target='local-zip' 的发布记录（Task 8.2 本地游戏库的数据来源）；
//   - 解压到任意目录即可直接打开 index.html 运行，无需言智。
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../db.js';
import {
  GameStoreError,
  getGameProject,
  getGameBuild,
  insertGameBuild,
  insertGamePublication,
  listGameAssets,
  listGameAssetsMissingProvenance,
  listGameAssetsMissingAiDisclosure,
} from './game-project-store.js';
import { listProjectFiles, readProjectFile } from './game-workspace-store.js';
import { validateAndRecordGameProject } from './game-validator.js';
import type { GameProjectManifest } from '@yan-zhi/shared';
import { currentDeviceExecution } from './device-execution.js';
import {
  adapterFileStat,
  mkdirAdapter,
  writeAdapterBase64,
} from './platform-files.js';
import { joinAnyPath } from './path-any.js';

const EXCLUDED_DIR_PREFIXES = ['evidence/', 'versions/'];

export interface ExportGamePackageResult {
  buildId: string;
  zipPath: string;
  sha256: string;
  files: number;
  bytes: number;
  revision: number;
  publicationId?: string;
}

function exportRoot(): string {
  return path.join(dataDir, 'game-studio', 'exports');
}

interface PreparedGameExport {
  project: GameProjectManifest;
  files: Array<{ path: string; size: number; updatedAt: number }>;
  contentHash: string;
  zip: AdmZip;
}

function prepareGameExport(projectId: string): PreparedGameExport {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);

  // 1. 发布门槛：当前 revision 必须通过静态校验（就地补跑一次，证据入库）
  const validation = validateAndRecordGameProject(projectId);
  if (!validation.ok) {
    throw new GameStoreError('INVALID_INPUT', '发布门槛未通过：工程存在静态校验错误，请先修复再导出', {
      details: {
        diagnostics: validation.diagnostics.filter((d) => d.severity === 'error').map((d) => ({
          code: d.code, message: d.message, file: d.file, line: d.line,
        })),
        evidenceId: validation.evidenceId,
      },
    });
  }

  // 2. 素材许可审计：无许可信息的资产不能进入发布构建（Task 7.1）
  const missing = listGameAssetsMissingProvenance(projectId);
  if (missing.length) {
    throw new GameStoreError('INVALID_INPUT', `素材许可审计未通过：${missing.length} 个资产缺少 source/license/author`, {
      details: { assets: missing.map((a) => a.path) },
    });
  }

  // 2b. Steam AI 披露审计：AI 生成/绘制的素材必须写 aiDisclosure 才能进发布构建。
  //     对标 create-game-assets 的上架合规——AI 素材未披露直接卡住，不放到事后补救。
  const aiUndisclosed = listGameAssetsMissingAiDisclosure(projectId);
  if (aiUndisclosed.length) {
    throw new GameStoreError('INVALID_INPUT', `AI 披露审计未通过：${aiUndisclosed.length} 个 AI 生成素材缺少披露说明（aiDisclosure）`, {
      details: { assets: aiUndisclosed.map((a) => a.path) },
    });
  }

  // 3. 组包
  const files = listProjectFiles(projectId).filter((f) => {
    const p = f.path.replace(/\\/g, '/');
    return !EXCLUDED_DIR_PREFIXES.some((prefix) => p.startsWith(prefix));
  });
  if (!files.length) {
    throw new GameStoreError('INVALID_INPUT', '工程为空，无法导出');
  }

  const zip = new AdmZip();
  const manifest: GameProjectManifest = { ...project };
  const lines: string[] = [];
  for (const file of files) {
    const content = readProjectFile(projectId, file.path);
    zip.addFile(file.path, content);
    lines.push(`${file.path}  sha256=${createHash('sha256').update(content).digest('hex')}`);
  }

  // CREDITS.md：来源与许可（模板/素材逐项）
  const assets = listGameAssets(projectId);
  const creditLines = [
    '# 素材与来源Credits', '',
    `- 工程：${project.title}（${project.id}，revision ${project.currentRevision}）`,
    project.provenance ? `- 工程来源：${project.provenance.source}（许可 ${project.provenance.license}，作者 ${project.provenance.author}）` : '- 工程来源：原创',
    '',
    '| 文件 | 来源 | 许可 | 作者 | AI |',
    '| --- | --- | --- | --- | --- |',
    ...assets.map((a) => `| ${a.path} | ${a.provenance?.source || '-'} | ${a.provenance?.license || '-'} | ${a.provenance?.author || '-'} | ${a.provenance?.aiGenerated ? (a.provenance.aiDisclosure || '是（未披露）') : '-'} |`),
    '',
    '第三方代码/模板基于 Apache-2.0 等许可移植，来源记录见工程 provenance 与 build/game-studio/NOTICE.md。',
  ];
  const aiAssets = assets.filter((a) => a.provenance?.aiGenerated);
  if (aiAssets.length) {
    creditLines.push('', '## AI 生成素材披露', '', ...aiAssets.map((a) => `- ${a.path}：${a.provenance?.aiDisclosure || '（未披露）'}`));
  }
  zip.addFile('CREDITS.md', Buffer.from(creditLines.join('\n'), 'utf8'));

  // 4. 内容哈希 → RELEASE.md + zip 落盘
  const contentHash = createHash('sha256')
    .update(lines.join('\n'))
    .digest('hex');
  zip.addFile('RELEASE.md', Buffer.from([
    `# ${project.title} 发布包`, '',
    `- revision：${project.currentRevision}`,
    `- 内容哈希（sha256）：${contentHash}`,
    `- 导出时间：${new Date().toISOString()}`,
    `- 入口：${project.entry}`,
    '',
    '## 文件清单', '',
    ...lines,
  ].join('\n'), 'utf8'));
  return { project, files, contentHash, zip };
}

function recordExport(
  prepared: PreparedGameExport,
  zipPath: string,
  bytes: number,
): ExportGamePackageResult {
  const { project, files, contentHash } = prepared;
  const build = insertGameBuild({
    projectId: project.id,
    revision: project.currentRevision,
    status: 'passed',
    artifacts: [zipPath],
    manifestHash: contentHash,
  });
  const publication = insertGamePublication({
    projectId: project.id,
    revision: project.currentRevision,
    buildId: build.id,
    target: 'local-zip',
    status: 'published',
  });
  return {
    buildId: build.id,
    publicationId: publication.id,
    zipPath,
    sha256: contentHash,
    files: files.length + 2, // + CREDITS.md + RELEASE.md
    bytes,
    revision: project.currentRevision,
  };
}

function exportFilename(project: GameProjectManifest, contentHash: string): string {
  const slug = project.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
  return `${slug}-rev${project.currentRevision}-${contentHash.slice(0, 8)}.zip`;
}

export function exportGamePackage(projectId: string): ExportGamePackageResult {
  const prepared = prepareGameExport(projectId);
  const { project, contentHash, zip } = prepared;
  const outDir = path.join(exportRoot(), project.id);
  fs.mkdirSync(outDir, { recursive: true });
  const zipPath = path.join(outDir, exportFilename(project, contentHash));
  zip.writeZip(zipPath);
  const bytes = fs.statSync(zipPath).size;
  return recordExport(prepared, zipPath, bytes);
}

/** 绑定壳导出：ZIP 在内存组包后写壳工作区，服务器不落宿主机导出目录。 */
export async function exportGamePackageOnSurface(projectId: string): Promise<ExportGamePackageResult> {
  const device = currentDeviceExecution();
  if (!device?.capabilities.filesystem) return exportGamePackage(projectId);
  if (!device.workspaceDir) {
    throw new GameStoreError('INVALID_INPUT', '本机壳未提供授权工作区，无法导出游戏包');
  }
  const prepared = prepareGameExport(projectId);
  const outDir = joinAnyPath(device.workspaceDir, '.yan-zhi', 'game-studio', 'exports', prepared.project.id);
  await mkdirAdapter(outDir);
  const zipPath = joinAnyPath(outDir, exportFilename(prepared.project, prepared.contentHash));
  const buffer = prepared.zip.toBuffer();
  await writeAdapterBase64(zipPath, buffer.toString('base64'));
  const st = await adapterFileStat(zipPath);
  return recordExport(prepared, zipPath, st?.size || buffer.length);
}

export function getGameExportBuild(buildId: string) {
  return getGameBuild(buildId);
}
