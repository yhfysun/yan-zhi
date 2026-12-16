import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GameEngineKind, GameTargetId } from '@yan-zhi/shared';
import { detectExternalEngines, type DetectedEngine } from './game-engine-detection.js';
import { runGameProcess, type BuildRunner } from './game-process-runner.js';
import {
  GameStoreError,
  createGameReleaseOperation,
  getGameProject,
  insertGameBuild,
  updateGameReleaseOperation,
} from './game-project-store.js';
import { gameProjectDir, writeProjectFiles } from './game-workspace-store.js';

export type { BuildRunner };

export interface ExternalBuildInput {
  projectId: string;
  /** 旧外部引擎目标（Unity/Unreal）兼容字段。 */
  target?: string;
  /** Web / 微信小游戏 / 支付宝小游戏 / Steam 构建目标。 */
  targetId?: GameTargetId;
  /** Godot 可选：显式指定 export_presets.cfg 中的预设名。 */
  preset?: string;
  runner?: BuildRunner;
}

export interface ExternalBuildResult {
  buildId: string;
  status: string;
  logPath?: string;
  targetId?: GameTargetId;
  outputDir?: string;
  artifacts?: string[];
  operationId?: string;
}

interface BuildArtifactInfo {
  path: string;
  bytes: number;
  sha256: string;
}

interface CommandSpec {
  cmd: string;
  args: string[];
  outputDir: string;
  nativeManaged: boolean;
}

const COCOS_SUCCESS_EXIT_CODES = new Set([0, 36]); // Cocos Creator 3.8 官方文档：36 表示构建成功

interface UnityTargetSpec {
  unityTarget: string;
  outputName: string;
  outputIsFile: boolean;
}

function unityTargetFor(targetId: GameTargetId | undefined, legacyTarget?: string): UnityTargetSpec | null {
  if (!targetId && legacyTarget) {
    if (/standalonewindows/i.test(legacyTarget)) return { unityTarget: 'StandaloneWindows64', outputName: 'game.exe', outputIsFile: true };
    if (/standalonelinux/i.test(legacyTarget)) return { unityTarget: 'StandaloneLinux64', outputName: 'game.x86_64', outputIsFile: true };
    if (/standaloneosx|osxuniversal/i.test(legacyTarget)) return { unityTarget: 'StandaloneOSX', outputName: 'game.app', outputIsFile: false };
    if (/webgl/i.test(legacyTarget)) return { unityTarget: 'WebGL', outputName: 'web', outputIsFile: false };
  }
  if (!targetId || targetId === 'steam-windows') return { unityTarget: 'StandaloneWindows64', outputName: 'game.exe', outputIsFile: true };
  if (targetId === 'steam-linux') return { unityTarget: 'StandaloneLinux64', outputName: 'game.x86_64', outputIsFile: true };
  if (targetId === 'steam-macos') return { unityTarget: 'StandaloneOSX', outputName: 'game.app', outputIsFile: false };
  if (targetId === 'web') return { unityTarget: 'WebGL', outputName: 'web', outputIsFile: false };
  return null;
}

/**
 * Unity 批处理没有内置的“按目标导出播放器”命令；生成一个只调用 BuildPipeline 的 Editor 脚本，
 * 由 -executeMethod YanZhiBuild.Build 触发，输出路径与目标平台通过命令行参数传入。
 */
function ensureUnityBuildScript(projectPath: string): void {
  const editorDir = path.join(projectPath, 'Assets', 'Editor');
  const scriptPath = path.join(editorDir, 'YanZhiBuild.cs');
  const source = [
    'using System;',
    'using System.Collections.Generic;',
    'using UnityEditor;',
    'using UnityEditor.Build.Reporting;',
    '',
    'public static class YanZhiBuild',
    '{',
    '    private static string Arg(string name, string fallback)',
    '    {',
    '        var args = Environment.GetCommandLineArgs();',
    '        for (var i = 0; i < args.Length - 1; i++)',
    '            if (args[i] == name) return args[i + 1];',
    '        return fallback;',
    '    }',
    '',
    '    public static void Build()',
    '    {',
    '        var targetName = Arg("-yzBuildTarget", "StandaloneWindows64");',
    '        var output = Arg("-yzBuildOutput", "Build/game");',
    '        var target = (BuildTarget)Enum.Parse(typeof(BuildTarget), targetName, true);',
    '        var scenes = new List<string>();',
    '        foreach (var scene in EditorBuildSettings.scenes)',
    '            if (scene.enabled) scenes.Add(scene.path);',
    '        if (scenes.Count == 0)',
    '        {',
    '            var guids = AssetDatabase.FindAssets("t:Scene", new[] { "Assets" });',
    '            foreach (var guid in guids) scenes.Add(AssetDatabase.GUIDToAssetPath(guid));',
    '        }',
    '        scenes.Sort(StringComparer.Ordinal);',
    '        var options = new BuildPlayerOptions',
    '        {',
    '            scenes = scenes.ToArray(),',
    '            locationPathName = output,',
    '            target = target,',
    '            options = BuildOptions.None,',
    '        };',
    '        var report = BuildPipeline.BuildPlayer(options);',
    '        if (report.summary.result != BuildResult.Succeeded) EditorApplication.Exit(1);',
    '    }',
    '}',
    '',
  ].join('\n');
  fs.mkdirSync(editorDir, { recursive: true });
  if (!fs.existsSync(scriptPath) || fs.readFileSync(scriptPath, 'utf8') !== source) {
    fs.writeFileSync(scriptPath, source, 'utf8');
  }
}

function unrealTargetFor(targetId: GameTargetId | undefined): { platform: 'Win64' | 'Linux' | 'Mac'; archiveName: string } | null {
  if (!targetId || targetId === 'steam-windows') return { platform: 'Win64', archiveName: 'Windows' };
  if (targetId === 'steam-linux') return { platform: 'Linux', archiveName: 'Linux' };
  if (targetId === 'steam-macos') return { platform: 'Mac', archiveName: 'Mac' };
  return null;
}

function findUnrealProjectFile(projectPath: string): string {
  if (!fs.existsSync(projectPath)) return '';
  if (fs.statSync(projectPath).isFile()) return projectPath.toLowerCase().endsWith('.uproject') ? projectPath : '';
  const entry = fs.readdirSync(projectPath, { withFileTypes: true })
    .find((item) => item.isFile() && item.name.toLowerCase().endsWith('.uproject'));
  return entry ? path.join(projectPath, entry.name) : '';
}

function cocosPlatformForTarget(targetId: GameTargetId): { platform: string; packagesKey: string } | null {
  if (targetId === 'web') return { platform: 'web-mobile', packagesKey: 'web-mobile' };
  if (targetId === 'wechat-minigame') return { platform: 'wechatgame', packagesKey: 'wechatgame' };
  if (targetId === 'alipay-minigame') return { platform: 'alipay-mini-game', packagesKey: 'alipay-mini-game' };
  if (targetId === 'steam-windows') return { platform: 'win32', packagesKey: 'win32' };
  return null;
}

function godotPlatformPatterns(targetId: GameTargetId): string[] {
  if (targetId === 'web') return ['web', 'html5'];
  if (targetId === 'steam-windows') return ['windows desktop', 'windows'];
  if (targetId === 'steam-linux') return ['linux', 'linux/x11'];
  if (targetId === 'steam-macos') return ['macos', 'mac osx'];
  return [];
}

function godotOutputExtension(targetId: GameTargetId): string {
  if (targetId === 'web') return 'html';
  if (targetId === 'steam-windows') return 'exe';
  if (targetId === 'steam-linux') return 'x86_64';
  if (targetId === 'steam-macos') return 'zip';
  return 'bin';
}

interface GodotPresetInfo {
  name: string;
  platform: string;
}

function parseGodotPresets(content: string): GodotPresetInfo[] {
  const result: GodotPresetInfo[] = [];
  let current: { name?: string; platform?: string } | null = null;
  let inOptions = false;
  const flush = () => {
    if (current?.name && current.platform) result.push({ name: current.name, platform: current.platform });
  };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    const section = line.match(/^\[preset\.(\d+)\]$/i);
    if (section) {
      flush();
      current = {};
      inOptions = false;
      continue;
    }
    if (/^\[preset\.\d+\.options\]$/i.test(line)) {
      inOptions = true;
      continue;
    }
    if (!current || inOptions) continue;
    if (line.startsWith('[')) {
      flush();
      current = null;
      continue;
    }
    const name = line.match(/^name\s*=\s*"((?:\\.|[^"])*)"/);
    if (name) current.name = name[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const platform = line.match(/^platform\s*=\s*"((?:\\.|[^"])*)"/);
    if (platform) current.platform = platform[1];
  }
  flush();
  return result;
}

function selectGodotPreset(presets: GodotPresetInfo[], targetId: GameTargetId, explicit?: string): GodotPresetInfo | null {
  if (explicit?.trim()) {
    const exact = presets.find((preset) => preset.name === explicit.trim());
    if (exact) return exact;
  }
  const patterns = godotPlatformPatterns(targetId);
  return presets.find((preset) => patterns.some((pattern) => preset.platform.toLowerCase().includes(pattern))) || null;
}

function scanBuildArtifacts(rootDir: string, projectRoot: string): BuildArtifactInfo[] {
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) return [];
  const out: BuildArtifactInfo[] = [];
  const walk = (dir: string): void => {
    if (out.length >= 3000) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= 3000) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const buffer = fs.readFileSync(full);
      out.push({
        path: path.relative(projectRoot, full).replace(/\\/g, '/'),
        bytes: buffer.byteLength,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      });
    }
  };
  walk(rootDir);
  return out;
}

function resolveDefaultTargetId(engine: GameEngineKind): GameTargetId | undefined {
  if (engine === 'cocos') return 'wechat-minigame';
  if (engine === 'godot' || engine === 'unity' || engine === 'unreal') return 'steam-windows';
  return undefined;
}

function verifyProjectMarker(engine: GameEngineKind, projectPath: string): void {
  if (engine === 'godot') {
    if (!fs.existsSync(path.join(projectPath, 'project.godot'))) {
      throw new GameStoreError('INVALID_INPUT', 'Godot 工程缺少 project.godot；请创建或导入标准 Godot 工程');
    }
    if (!fs.existsSync(path.join(projectPath, 'export_presets.cfg'))) {
      throw new GameStoreError('PREREQ_MISSING', 'Godot 工程缺少 export_presets.cfg，请先在 Godot 编辑器中保存导出预设');
    }
  }
  if (engine === 'cocos') {
    const assetsDir = path.join(projectPath, 'assets');
    const hasMetadata = ['project.json', 'package.json', 'settings'].some((name) => fs.existsSync(path.join(projectPath, name)));
    if (!fs.existsSync(assetsDir) || !hasMetadata) {
      throw new GameStoreError('INVALID_INPUT', 'Cocos 工程缺少 assets/ 与 project.json/package.json/settings；请导入标准 Cocos Creator 工程');
    }
  }
  if (engine === 'unity') {
    if (!fs.existsSync(path.join(projectPath, 'Assets'))) {
      throw new GameStoreError('INVALID_INPUT', 'Unity 工程缺少 Assets/ 目录；请设置正确的外部工程绝对路径');
    }
  }
  if (engine === 'unreal') {
    if (!findUnrealProjectFile(projectPath)) {
      throw new GameStoreError('INVALID_INPUT', 'Unreal 工程缺少 .uproject 文件；请设置正确的工程目录或 .uproject 路径');
    }
  }
}

function writeBuildEvidenceFiles(
  projectId: string,
  stamp: string,
  folder: 'external' | 'build',
  logContent: string,
  artifacts: BuildArtifactInfo[],
  meta: Record<string, unknown>,
): { logPath: string; manifestPath: string; manifestHash: string } {
  const logPath = `evidence/${folder}/${stamp}.log`;
  const manifestPath = `evidence/${folder}/${stamp}.manifest.json`;
  const manifestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(artifacts.map((item) => ({ path: item.path, bytes: item.bytes, sha256: item.sha256 }))))
    .digest('hex');
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    manifestHash,
    ...meta,
    artifacts,
  };
  writeProjectFiles(projectId, [
    { path: logPath, content: logContent },
    { path: manifestPath, content: `${JSON.stringify(manifest, null, 2)}\n` },
  ]);
  return { logPath, manifestPath, manifestHash };
}

async function recordBlockedBuildOperation(projectId: string, targetId: GameTargetId | undefined, message: string): Promise<void> {
  if (!targetId) return;
  try {
    createGameReleaseOperation({
      projectId,
      target: targetId,
      action: 'build',
      status: 'blocked',
      error: message,
    });
    const targetService = await import('./game-target-service.js');
    targetService.applyGameTargetExecutionState(projectId, targetId, {
      status: 'preflight-failed',
      lastError: message,
    });
  } catch { /* 阻塞记录失败不能覆盖原始前置条件错误 */ }
}

async function applyTargetState(
  projectId: string,
  targetId: GameTargetId | undefined,
  patch: { status: 'building' | 'built' | 'failed' | 'preflight-failed'; lastBuildId?: string; lastError?: string },
): Promise<void> {
  if (!targetId) return;
  const targetService = await import('./game-target-service.js');
  targetService.applyGameTargetExecutionState(projectId, targetId, patch);
}

function pickEditor(engine: GameEngineKind, detection: ReturnType<typeof detectExternalEngines>): DetectedEngine | undefined {
  if (engine === 'unity') return detection.unity[0];
  if (engine === 'unreal') return detection.unreal[0];
  if (engine === 'cocos') return detection.cocos[0];
  if (engine === 'godot') return detection.godot[0];
  return undefined;
}

function engineLabel(engine: GameEngineKind): string {
  if (engine === 'unity') return 'Unity';
  if (engine === 'unreal') return 'Unreal';
  if (engine === 'cocos') return 'Cocos Creator';
  if (engine === 'godot') return 'Godot';
  return engine;
}

function engineEnvHint(engine: GameEngineKind): string {
  if (engine === 'unity') return 'YZ_UNITY_HUB_ROOT';
  if (engine === 'unreal') return 'YZ_UNREAL_ROOT';
  if (engine === 'cocos') return 'YZ_COCOS_CREATOR_PATH';
  return 'YZ_GODOT_PATH';
}

export async function buildExternalGame(input: ExternalBuildInput): Promise<ExternalBuildResult> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  const engine = project.engine;
  if (!['cocos', 'godot', 'unity', 'unreal'].includes(engine)) {
    throw new GameStoreError('INVALID_INPUT', `工程不是外部引擎工程（当前 ${engine}）`);
  }

  const targetId = input.targetId || resolveDefaultTargetId(engine);
  if (targetId) {
    const targetService = await import('./game-target-service.js');
    const capability = targetService.targetCapabilitiesForEngine(engine).find((item) => item.id === targetId);
    if (!capability || capability.support === 'unsupported') {
      const message = `引擎 ${engine} 不支持目标 ${targetId}（${capability?.note || '未配置'}）`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('INVALID_INPUT', message, { details: { engine, targetId } });
    }
  }

  const detection = detectExternalEngines();
  const editor = pickEditor(engine, detection);
  if (!editor) {
    const message = `${engineLabel(engine)} 编辑器未在本机检出。请安装官方版本，或设置 ${engineEnvHint(engine)} 指向安装根后重试。`;
    await recordBlockedBuildOperation(project.id, targetId, message);
    throw new GameStoreError('PREREQ_MISSING', message, {
      details: { checkedRoots: detection.checkedRoots },
    });
  }

  const workspacePath = gameProjectDir(project.id);
  const externalPath = (project as typeof project & { externalPath?: string }).externalPath ?? '';
  const nativeProject = engine === 'cocos' || engine === 'godot';
  const projectPath = nativeProject ? workspacePath : externalPath;
  if (!projectPath || !fs.existsSync(projectPath)) {
    throw new GameStoreError('INVALID_INPUT', `外部工程路径无效：${projectPath || '（未设置）'}`);
  }
  verifyProjectMarker(engine, projectPath);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const legacyTarget = input.target;
  const outputRoot = path.join(workspacePath, 'build-artifacts', engine);
  let temporaryConfigPath = '';
  let temporaryLogPath = '';
  let spec: CommandSpec;

  if (engine === 'unity') {
    const unitySpec = unityTargetFor(targetId, legacyTarget);
    if (!unitySpec) {
      const message = `Unity 当前不支持目标 ${targetId || legacyTarget || 'default'} 的自动构建`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('INVALID_INPUT', message);
    }
    const outputDir = path.join(outputRoot, targetId || 'steam-windows');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    ensureUnityBuildScript(projectPath);
    const outputLocation = unitySpec.outputIsFile
      ? path.join(outputDir, unitySpec.outputName)
      : outputDir;
    temporaryLogPath = path.join(process.env.TEMP ?? os.tmpdir(), `yz-unity-${stamp}.log`);
    spec = {
      cmd: editor.path,
      args: [
        '-batchmode', '-quit', '-nographics',
        '-projectPath', projectPath,
        '-buildTarget', unitySpec.unityTarget,
        '-executeMethod', 'YanZhiBuild.Build',
        '-yzBuildTarget', unitySpec.unityTarget,
        '-yzBuildOutput', outputLocation,
        '-logFile', temporaryLogPath,
      ],
      outputDir,
      nativeManaged: true,
    };
  } else if (engine === 'unreal') {
    const unrealSpec = unrealTargetFor(targetId);
    if (!unrealSpec) {
      const message = `Unreal 当前不支持目标 ${targetId || 'default'} 的自动打包`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('INVALID_INPUT', message);
    }
    const hostPlatform = process.platform === 'win32' ? 'Win64' : process.platform === 'darwin' ? 'Mac' : 'Linux';
    if (unrealSpec.platform !== hostPlatform) {
      const message = `Unreal ${unrealSpec.platform} 打包需要 ${unrealSpec.platform} 主机上的对应引擎工具链；当前主机为 ${hostPlatform}`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('PREREQ_MISSING', message);
    }
    const uatPath = path.join(
      path.dirname(editor.path),
      process.platform === 'win32' ? 'RunUAT.bat' : 'RunUAT.sh',
    );
    if (!fs.existsSync(uatPath)) {
      const message = `Unreal 安装缺少 RunUAT（${uatPath}），无法执行 BuildCookRun 打包`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('PREREQ_MISSING', message);
    }
    const uproject = findUnrealProjectFile(projectPath);
    const outputDir = path.join(outputRoot, targetId || 'steam-windows');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    spec = {
      cmd: uatPath,
      args: [
        'BuildCookRun',
        `-project=${uproject}`,
        '-noP4',
        `-platform=${unrealSpec.platform}`,
        '-clientconfig=Shipping',
        '-build',
        '-cook',
        '-stage',
        '-pak',
        `-archivedirectory=${outputDir}`,
        '-utf8output',
        '-unattended',
        '-nocompileeditor',
      ],
      outputDir,
      nativeManaged: true,
    };
  } else if (engine === 'godot') {
    if (!targetId) throw new GameStoreError('INVALID_INPUT', 'Godot 构建必须指定 targetId');
    const presetFile = fs.readFileSync(path.join(projectPath, 'export_presets.cfg'), 'utf8');
    const presets = parseGodotPresets(presetFile);
    const preset = selectGodotPreset(presets, targetId, input.preset);
    if (!preset) {
      const message = `Godot 工程没有适用于 ${targetId} 的导出预设。请在 Godot 编辑器中创建并保存预设（${godotPlatformPatterns(targetId).join(' / ')}）。`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('PREREQ_MISSING', message, { details: { targetId, availablePresets: presets } });
    }
    const outputDir = path.join(outputRoot, targetId);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const outputFile = path.join(outputDir, `game.${godotOutputExtension(targetId)}`);
    spec = {
      cmd: editor.path,
      args: ['--headless', '--path', projectPath, '--export-release', preset.name, outputFile],
      outputDir,
      nativeManaged: true,
    };
  } else {
    if (!targetId) throw new GameStoreError('INVALID_INPUT', 'Cocos Creator 构建必须指定 targetId');
    const mapped = cocosPlatformForTarget(targetId);
    if (!mapped) {
      const message = `Cocos Creator 当前不支持目标 ${targetId} 的一键构建`;
      await recordBlockedBuildOperation(project.id, targetId, message);
      throw new GameStoreError('INVALID_INPUT', message);
    }
    const outputDir = path.join(outputRoot, targetId);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputRoot, { recursive: true });
    const projectTarget = project.targets.find((item) => item.id === targetId);
    const buildConfig: Record<string, unknown> = {
      name: project.title,
      platform: mapped.platform,
      buildPath: outputRoot,
      outputName: targetId,
      debug: false,
      md5Cache: false,
      sourceMaps: false,
    };
    const appId = projectTarget?.profile.appId;
    if (appId && (targetId === 'wechat-minigame' || targetId === 'alipay-minigame')) {
      buildConfig.packages = {
        [mapped.packagesKey]: {
          appid: appId,
          ...(projectTarget?.profile.remoteResourceUrl ? { remoteServerAddress: projectTarget.profile.remoteResourceUrl } : {}),
        },
      };
    }
    temporaryConfigPath = path.join(process.env.TEMP ?? os.tmpdir(), `yz-cocos-build-${stamp}.json`);
    fs.writeFileSync(temporaryConfigPath, JSON.stringify(buildConfig, null, 2), 'utf8');
    spec = {
      cmd: editor.path,
      args: ['--project', projectPath, '--build', `configPath=${temporaryConfigPath};platform=${mapped.platform};`],
      outputDir,
      nativeManaged: true,
    };
  }

  await applyTargetState(project.id, targetId, { status: 'building' });
  const operation = targetId
    ? createGameReleaseOperation({
        projectId: project.id,
        target: targetId,
        action: 'build',
        status: 'running',
        details: { engine, editorVersion: editor.version, legacyTarget },
      })
    : null;

  const runner = input.runner ?? ((cmd, args, cwd) => runGameProcess(cmd, args, cwd));
  const startedAt = Date.now();
  let runResult: { exitCode: number; output: string } = { exitCode: -1, output: '' };
  try {
    runResult = await runner(spec.cmd, spec.args);
  } catch (error) {
    runResult = { exitCode: -1, output: `[言智] 构建执行异常：${(error as Error)?.message ?? String(error)}` };
  } finally {
    if (temporaryConfigPath) {
      try { fs.rmSync(temporaryConfigPath, { force: true }); } catch { /* 临时配置清理失败不影响构建结果 */ }
    }
    if (temporaryLogPath && fs.existsSync(temporaryLogPath)) {
      try {
        const fileLog = fs.readFileSync(temporaryLogPath, 'utf8');
        if (fileLog.trim()) {
          runResult.output = [runResult.output, '[编辑器日志]', fileLog].filter(Boolean).join('\n');
        }
      } catch { /* 日志读取失败不覆盖真实退出码 */ }
      try { fs.rmSync(temporaryLogPath, { force: true }); } catch { /* 临时日志清理失败不影响构建结果 */ }
    }
  }

  const { exitCode, output } = runResult;
  const processSucceeded = engine === 'cocos' ? COCOS_SUCCESS_EXIT_CODES.has(exitCode) : exitCode === 0;
  const scannedArtifacts = spec.nativeManaged ? scanBuildArtifacts(spec.outputDir, workspacePath) : [];
  const artifactMissing = spec.nativeManaged && processSucceeded && scannedArtifacts.length === 0;
  const succeeded = processSucceeded && !artifactMissing;

  const logContent = [
    `# 外部引擎构建日志（${engine} ${editor.version}）`,
    `# 工程：${projectPath}`,
    `# 目标：${targetId || legacyTarget || 'default'}`,
    `# 命令：${spec.cmd} ${spec.args.join(' ')}`,
    `# 耗时：${Math.round((Date.now() - startedAt) / 1000)}s，退出码：${exitCode}`,
    ...(artifactMissing ? ['# 进程退出成功，但目标目录没有发现任何构建产物（按失败处理）'] : []),
    '',
    output || '(无输出)',
  ].join('\n');
  const evidence = writeBuildEvidenceFiles(
    project.id,
    stamp,
    spec.nativeManaged ? 'build' : 'external',
    logContent,
    scannedArtifacts,
    {
      projectId: project.id,
      revision: project.currentRevision,
      engine,
      editorVersion: editor.version,
      target: targetId || legacyTarget || 'default',
      exitCode,
    },
  );
  const artifactPaths = [
    evidence.logPath,
    evidence.manifestPath,
    ...scannedArtifacts.slice(0, 200).map((item) => item.path),
  ];
  const errorMessage = succeeded
    ? undefined
    : artifactMissing
      ? 'BUILD_ARTIFACT_MISSING：进程返回成功，但目标目录没有构建产物'
      : `退出码 ${exitCode}（详见 ${evidence.logPath}）`;
  const build = insertGameBuild({
    projectId: project.id,
    revision: project.currentRevision,
    status: succeeded ? 'passed' : 'failed',
    artifacts: artifactPaths,
    ...(targetId ? { target: targetId } : {}),
    ...(spec.nativeManaged ? { outputDir: path.relative(workspacePath, spec.outputDir).replace(/\\/g, '/') } : {}),
    toolVersions: { [engine]: editor.version },
    manifestHash: evidence.manifestHash,
    error: errorMessage,
  });
  if (operation) {
    updateGameReleaseOperation(operation.id, {
      status: succeeded ? 'succeeded' : 'failed',
      logPath: evidence.logPath,
      ...(errorMessage ? { error: errorMessage } : {}),
      details: {
        engine,
        editorVersion: editor.version,
        exitCode,
        artifactCount: scannedArtifacts.length,
        manifestHash: evidence.manifestHash,
      },
    });
  }
  await applyTargetState(project.id, targetId, {
    status: succeeded ? 'built' : 'failed',
    lastBuildId: build.id,
    ...(errorMessage ? { lastError: errorMessage } : { lastError: '' }),
  });

  return {
    buildId: build.id,
    status: build.status,
    logPath: evidence.logPath,
    ...(targetId ? { targetId } : {}),
    ...(spec.nativeManaged ? { outputDir: path.relative(workspacePath, spec.outputDir).replace(/\\/g, '/') } : {}),
    artifacts: artifactPaths,
    ...(operation ? { operationId: operation.id } : {}),
  };
}
