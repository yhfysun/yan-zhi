import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GameTargetId } from '@yan-zhi/shared';
import { db } from '../db.js';
import {
  GameStoreError,
  createGameReleaseOperation,
  getGameBuild,
  getGameProject,
  listGameBuilds,
  updateGameReleaseOperation,
} from './game-project-store.js';
import { gameProjectDir, writeProjectFiles } from './game-workspace-store.js';
import { detectGameToolchains } from './game-target-service.js';
import { runGameProcess, type BuildRunner } from './game-process-runner.js';

export interface UploadGameTargetInput {
  projectId: string;
  targetId: GameTargetId;
  /** 外部上传必须由用户明确确认。 */
  confirm: boolean;
  buildId?: string;
  version?: string;
  description?: string;
  steamUsername?: string;
  userId?: string;
  runner?: BuildRunner;
}

export interface UploadGameTargetResult {
  operationId: string;
  targetId: GameTargetId;
  buildId: string;
  status: 'succeeded' | 'failed';
  stage: 'uploaded-dev';
  logPath: string;
  externalRef?: string;
}

function stampForFile(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function resolveUploadBuild(projectId: string, targetId: GameTargetId, buildId?: string) {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  const build = buildId
    ? getGameBuild(buildId)
    : listGameBuilds(projectId, 100).find((item) =>
        item.status === 'passed' && item.target === targetId && item.revision === project.currentRevision);
  if (!build || build.projectId !== project.id) {
    throw new GameStoreError('PREREQ_MISSING', `没有找到目标 ${targetId} 的可用构建；请先执行真实构建`);
  }
  if (build.status !== 'passed') {
    throw new GameStoreError('PREREQ_MISSING', `构建 ${build.id} 状态为 ${build.status}，不能上传`);
  }
  if (build.target && build.target !== targetId) {
    throw new GameStoreError('INVALID_INPUT', `构建 ${build.id} 属于目标 ${build.target}，不是 ${targetId}`);
  }
  if (build.revision !== project.currentRevision) {
    throw new GameStoreError('STALE_BUILD', `构建基于 revision ${build.revision}，当前已是 ${project.currentRevision}；请重新构建后再上传`);
  }
  if (!build.outputDir) {
    throw new GameStoreError('PREREQ_MISSING', '构建记录没有产物目录，无法上传');
  }
  const outputDir = path.join(gameProjectDir(project.id), ...build.outputDir.split('/'));
  if (!fs.existsSync(outputDir) || !fs.statSync(outputDir).isDirectory()) {
    throw new GameStoreError('PREREQ_MISSING', `构建产物目录不存在：${build.outputDir}`);
  }
  return { project, build, outputDir };
}

function resolveWechatBuildDir(outputDir: string): string | null {
  if (fs.existsSync(path.join(outputDir, 'project.config.json'))) return outputDir;
  for (const entry of fs.readdirSync(outputDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(outputDir, entry.name);
    if (fs.existsSync(path.join(nested, 'project.config.json'))) return nested;
  }
  return null;
}

function vdfQuote(value: string): string {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function buildSteamAppVdf(input: {
  appId: string;
  depotId: string;
  branch: string;
  contentRoot: string;
  buildOutput: string;
  description: string;
  depotFileName: string;
}): string {
  return `"AppBuild"
{
  "AppID" ${vdfQuote(input.appId)}
  "Desc" ${vdfQuote(input.description)}
  "BuildOutput" ${vdfQuote(input.buildOutput)}
  "ContentRoot" ${vdfQuote(input.contentRoot)}
  "SetLive" ${vdfQuote(input.branch)}
  "Preview" "0"
  "Depots"
  {
    ${vdfQuote(input.depotId)} ${vdfQuote(input.depotFileName)}
  }
}
`;
}

function buildSteamDepotVdf(depotId: string, contentRoot: string): string {
  return `"DepotBuildConfig"
{
  "DepotID" ${vdfQuote(depotId)}
  "ContentRoot" ${vdfQuote(contentRoot)}
  "FileMapping"
  {
    "LocalPath" "*"
    "DepotPath" "."
    "recursive" "1"
  }
  "FileExclusion" "*.pdb"
  "FileExclusion" "*.tmp"
}
`;
}

function steamUsernameFromConnections(userId: string): string | undefined {
  const rows = db.prepare(
    `SELECT metadata_json FROM platform_connection
     WHERE user_id = ? AND platform = 'steam'
       AND status IN ('connected','pending-login','needs-verification')
     ORDER BY updated_at DESC`,
  ).all(userId) as Array<{ metadata_json?: string }>;
  for (const row of rows) {
    try {
      const metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
      const username = metadata.username || metadata.steamUsername || metadata.accountName;
      if (typeof username === 'string' && username.trim()) return username.trim();
    } catch { /* 跳过损坏元数据 */ }
  }
  return undefined;
}

function writeReleaseLog(projectId: string, stamp: string, content: string): string {
  const logPath = `evidence/releases/${stamp}.log`;
  writeProjectFiles(projectId, [{ path: logPath, content }]);
  return logPath;
}

/**
 * 上传“开发版”到平台。
 * - 微信：调用官方开发者工具 CLI upload，只上传体验/开发版本，不冒充提审或上线；
 * - Steam：生成 AppBuild/Depot VDF，调用 steamcmd run_app_build 到非 default 测试分支；
 * - 支付宝：官方 CLI/API 不稳定，明确返回不支持自动上传，由开发者工具打开产物完成人工上传；
 * - 任何上传都必须 confirm=true，并且只接受当前 revision 的真实 passed 构建。
 */
export async function uploadGameTarget(input: UploadGameTargetInput): Promise<UploadGameTargetResult> {
  if (!input.confirm) {
    throw new GameStoreError('CONFIRMATION_REQUIRED', '上传开发版前必须由用户明确确认（confirm=true），并核对目标账号与构建版本');
  }
  if (input.targetId !== 'wechat-minigame' && !input.targetId.startsWith('steam-')) {
    throw new GameStoreError(
      'UNSUPPORTED',
      input.targetId === 'alipay-minigame'
        ? '支付宝小游戏暂不提供无审核自动上传；请在发布中心打开官方开发者工具，由官方工具完成登录、上传和提审'
        : `目标 ${input.targetId} 不支持平台上传`,
    );
  }

  const { project, build, outputDir } = resolveUploadBuild(input.projectId, input.targetId, input.buildId);
  const targetConfig = project.targets.find((item) => item.id === input.targetId);
  const stamp = stampForFile();
  const operation = createGameReleaseOperation({
    projectId: project.id,
    buildId: build.id,
    target: input.targetId,
    action: 'upload-dev',
    status: 'running',
    details: { version: input.version || '', buildRevision: build.revision },
  });
  const runner = input.runner ?? ((cmd, args, cwd) => runGameProcess(cmd, args, cwd));

  if (input.targetId === 'wechat-minigame') {
    const toolchain = detectGameToolchains().platformTools.find((item) => item.id === 'wechat-devtools');
    if (!toolchain?.installed || !toolchain.path) {
      const message = '未检测到微信开发者工具 CLI。请安装官方开发者工具并在设置中开启服务端口，再重试上传。';
      updateGameReleaseOperation(operation.id, { status: 'blocked', error: message });
      throw new GameStoreError('PREREQ_MISSING', message);
    }
    const projectDir = resolveWechatBuildDir(outputDir);
    if (!projectDir) {
      const message = '微信构建产物缺少 project.config.json，无法被官方开发者工具识别；请检查构建目标与项目配置';
      updateGameReleaseOperation(operation.id, { status: 'blocked', error: message });
      throw new GameStoreError('PREREQ_MISSING', message);
    }
    const version = String(input.version || `0.1.${build.revision}`).trim();
    const description = String(input.description || `言智上传 rev ${build.revision}`).trim();
    const args = ['upload', '--project', projectDir, '-v', version, '-d', description];
    const startedAt = Date.now();
    const result = await runner(toolchain.path, args);
    const succeeded = result.exitCode === 0;
    const logPath = writeReleaseLog(project.id, stamp, [
      '# 微信小游戏开发版上传',
      `# 构建：${build.id} · revision ${build.revision}`,
      `# 版本：${version}`,
      `# 命令：${toolchain.path} ${args.join(' ')}`,
      `# 退出码：${result.exitCode} · 耗时：${Math.round((Date.now() - startedAt) / 1000)}s`,
      '',
      result.output || '(无输出)',
    ].join('\n'));
    const error = succeeded ? undefined : `微信开发者工具 CLI 退出码 ${result.exitCode}（详见 ${logPath}）`;
    updateGameReleaseOperation(operation.id, {
      status: succeeded ? 'succeeded' : 'failed',
      logPath,
      externalRef: succeeded ? `wechat-dev-version:${version}` : undefined,
      error,
      details: { version, buildRevision: build.revision, exitCode: result.exitCode },
    });
    if (succeeded) {
      const targetService = await import('./game-target-service.js');
      targetService.applyGameTargetExecutionState(project.id, input.targetId, {
        status: 'uploaded-dev',
        lastBuildId: build.id,
        lastError: '',
      });
    } else {
      const targetService = await import('./game-target-service.js');
      targetService.applyGameTargetExecutionState(project.id, input.targetId, {
        status: 'failed',
        lastBuildId: build.id,
        lastError: error,
      });
    }
    return {
      operationId: operation.id,
      targetId: input.targetId,
      buildId: build.id,
      status: succeeded ? 'succeeded' : 'failed',
      stage: 'uploaded-dev',
      logPath,
      ...(succeeded ? { externalRef: `wechat-dev-version:${version}` } : {}),
    };
  }

  // Steam 测试分支上传
  const appId = String(targetConfig?.profile.steamAppId || '').trim();
  const depotId = String(targetConfig?.profile.steamDepotId || '').trim();
  const branch = String(targetConfig?.profile.steamBranch || '').trim();
  if (!appId || !depotId || !branch || branch === 'default') {
    const message = 'Steam 上传必须配置 AppID、DepotID 和非 default 的测试分支（例如 qa），避免自动覆盖正式分支';
    updateGameReleaseOperation(operation.id, { status: 'blocked', error: message });
    throw new GameStoreError('PREREQ_MISSING', message);
  }
  const toolchain = detectGameToolchains().platformTools.find((item) => item.id === 'steamcmd');
  if (!toolchain?.installed || !toolchain.path) {
    const message = '未检测到 steamcmd。请安装 Steamworks ContentBuilder 或设置 YZ_STEAMCMD_PATH。';
    updateGameReleaseOperation(operation.id, { status: 'blocked', error: message });
    throw new GameStoreError('PREREQ_MISSING', message);
  }
  const username = String(
    input.steamUsername
      || steamUsernameFromConnections(String(input.userId || 'guest'))
      || '',
  ).trim();
  if (!username) {
    const message = '缺少 Steam 构建账号用户名。请先在 SteamCMD 完成登录并在连接中心记录账号名，无需保存密码。';
    updateGameReleaseOperation(operation.id, { status: 'blocked', error: message });
    throw new GameStoreError('PREREQ_MISSING', message);
  }

  const vdfDirRel = `evidence/releases/${stamp}`;
  const vdfDirAbs = path.join(gameProjectDir(project.id), ...vdfDirRel.split('/'));
  const depotFileName = `depot_build_${depotId}.vdf`;
  const appVdfRel = `${vdfDirRel}/app_build.vdf`;
  const depotVdfRel = `${vdfDirRel}/${depotFileName}`;
  const appVdfAbs = path.join(gameProjectDir(project.id), ...appVdfRel.split('/'));
  const contentRoot = outputDir.replace(/\\/g, '/');
  const buildOutput = path.join(vdfDirAbs, 'output').replace(/\\/g, '/');
  const description = String(input.description || `言智 ${input.targetId} rev ${build.revision}`).trim();
  writeProjectFiles(project.id, [
    {
      path: appVdfRel,
      content: buildSteamAppVdf({
        appId,
        depotId,
        branch,
        contentRoot,
        buildOutput,
        description,
        depotFileName,
      }),
    },
    { path: depotVdfRel, content: buildSteamDepotVdf(depotId, contentRoot) },
  ]);
  fs.mkdirSync(path.join(vdfDirAbs, 'output'), { recursive: true });

  const args = ['+login', username, '+run_app_build', appVdfAbs, '+quit'];
  const startedAt = Date.now();
  const result = await runner(toolchain.path, args, os.tmpdir());
  const succeeded = result.exitCode === 0;
  const remoteBuildId = result.output.match(/BuildID\s*[:=]?\s*(\d+)/i)?.[1];
  const externalRef = remoteBuildId ? `steam-build:${remoteBuildId}` : `steam-branch:${branch}`;
  const logPath = writeReleaseLog(project.id, stamp, [
    '# Steam 测试分支上传',
    `# 构建：${build.id} · revision ${build.revision}`,
    `# AppID：${appId} · DepotID：${depotId} · 分支：${branch}`,
    `# 账号：${username}`,
    `# 命令：${toolchain.path} ${args.join(' ')}`,
    `# 退出码：${result.exitCode} · 耗时：${Math.round((Date.now() - startedAt) / 1000)}s`,
    '',
    result.output || '(无输出)',
  ].join('\n'));
  const error = succeeded ? undefined : `steamcmd 退出码 ${result.exitCode}（详见 ${logPath}）`;
  updateGameReleaseOperation(operation.id, {
    status: succeeded ? 'succeeded' : 'failed',
    logPath,
    externalRef: succeeded ? externalRef : undefined,
    error,
    details: {
      appId,
      depotId,
      branch,
      buildRevision: build.revision,
      exitCode: result.exitCode,
      remoteBuildId,
    },
  });
  const targetService = await import('./game-target-service.js');
  targetService.applyGameTargetExecutionState(project.id, input.targetId, {
    status: succeeded ? 'uploaded-dev' : 'failed',
    lastBuildId: build.id,
    ...(error ? { lastError: error } : { lastError: '' }),
  });
  if (succeeded) {
    const timestamp = Date.now();
    db.prepare(
      `UPDATE platform_connection
       SET status = 'connected', last_verified_at = ?, updated_at = ?
       WHERE user_id = ? AND platform = 'steam' AND status != 'disconnected'`,
    ).run(timestamp, timestamp, String(input.userId || 'guest'));
  }
  return {
    operationId: operation.id,
    targetId: input.targetId,
    buildId: build.id,
    status: succeeded ? 'succeeded' : 'failed',
    stage: 'uploaded-dev',
    logPath,
    ...(succeeded ? { externalRef } : {}),
  };
}
