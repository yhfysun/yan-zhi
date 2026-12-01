// 外部引擎（Unity/Unreal）检测与构建适配（plan.md Task 9.1/9.2/9.3）
//
// 契约：
//   - 只检测本机**官方安装**的编辑器（Hub/常见安装根 + 环境变量注入测试），绝不下载或安装引擎；
//   - 编辑器缺失时明确阻断（PREREQ_MISSING），不提供假构建；
//   - 构建调用官方命令行，日志与产物落 evidence/external/，构建记录落 game_build；
//   - runner 可注入（测试不依赖真实 Unity/Unreal）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { GameStoreError, getGameProject, insertGameBuild } from './game-project-store.js';
import { writeProjectFiles } from './game-workspace-store.js';

export interface DetectedEngine {
  version: string;
  path: string;
  kind: 'external-unity' | 'external-unreal';
}

export interface ExternalEngineDetection {
  unity: DetectedEngine[];
  unreal: DetectedEngine[];
  checkedRoots: string[];
}

function expandEnv(p: string): string {
  return p.replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? `%${name}%`);
}

function findUnityEditors(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const candidates = [
    process.env.YZ_UNITY_HUB_ROOT,
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor'),
    '/Applications/Unity/Hub/Editor',
  ].filter(Boolean) as string[];
  for (const root of candidates) {
    roots.push(root);
    if (!fs.existsSync(root)) continue;
    for (const versionDir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!versionDir.isDirectory()) continue;
      const exe = process.platform === 'darwin'
        ? path.join(root, versionDir.name, 'Unity.app')
        : path.join(root, versionDir.name, 'Editor', process.platform === 'win32' ? 'Unity.exe' : 'Unity');
      if (fs.existsSync(exe)) {
        engines.push({ version: versionDir.name, path: exe, kind: 'external-unity' });
      }
    }
  }
  return { engines, roots };
}

function findUnrealInstalls(): { engines: DetectedEngine[]; roots: string[] } {
  const roots: string[] = [];
  const engines: DetectedEngine[] = [];
  const baseCandidates = [
    process.env.YZ_UNREAL_ROOT,
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Epic Games'),
  ].filter(Boolean) as string[];
  for (const base of baseCandidates) {
    roots.push(base);
    if (!fs.existsSync(base)) continue;
    for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^UE_\d/.test(dir.name)) continue;
      const buildBat = path.join(base, dir.name, 'Engine', 'Build', 'BatchFiles', process.platform === 'win32' ? 'Build.bat' : 'Build.sh');
      if (fs.existsSync(buildBat)) {
        engines.push({ version: dir.name, path: buildBat, kind: 'external-unreal' });
      }
    }
  }
  return { engines, roots };
}

export function detectExternalEngines(): ExternalEngineDetection {
  const unity = findUnityEditors();
  const unreal = findUnrealInstalls();
  return { unity: unity.engines, unreal: unreal.engines, checkedRoots: [...unity.roots, ...unreal.roots] };
}

// ===== 构建适配 =====

export interface ExternalBuildInput {
  projectId: string;
  /** 构建目标（Unity: StandaloneWindows64 等；Unreal: Shipping/Development） */
  target?: string;
  runner?: (cmd: string, args: string[], cwd?: string) => Promise<{ exitCode: number; output: string }>;
}

/** Unity 官方批处理构建命令（不假设构建脚本存在：用 -executeMethod 需要工程内有静态方法，缺失时报真实错误） */
function unityBuildCommand(editorPath: string, projectPath: string, logFile: string, target: string): { cmd: string; args: string[] } {
  return {
    cmd: editorPath,
    args: ['-batchmode', '-quit', '-nographics', '-projectPath', projectPath, '-buildTarget', target, '-logFile', logFile],
  };
}

/** Unreal 官方 Build.bat 命令 */
function unrealBuildCommand(buildBat: string, projectPath: string, target: string): { cmd: string; args: string[] } {
  return {
    cmd: buildBat,
    args: [`${path.basename(projectPath)}Editor`, `${process.platform === 'win32' ? 'Win64' : 'Linux'} ${target}`],
  };
}

/** 默认进程执行：聚合 stdout/stderr 为日志 */
const defaultRunner = (cmd: string, args: string[], cwd?: string) =>
  new Promise<{ exitCode: number; output: string }>((resolve) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      output += '\n[言智] 构建超时被终止（30 分钟上限）';
      resolve({ exitCode: -1, output });
    }, 30 * 60 * 1000);
    child.stdout?.on('data', (d: Buffer) => { output += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { output += d.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); resolve({ exitCode: code ?? -1, output }); });
    child.on('error', (err) => { clearTimeout(timer); output += `\n[言智] 进程启动失败：${err.message}`; resolve({ exitCode: -1, output }); });
  });

export async function buildExternalGame(input: ExternalBuildInput): Promise<{ buildId: string; status: string; logPath?: string }> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);
  if (project.runtime !== 'external-unity' && project.runtime !== 'external-unreal') {
    throw new GameStoreError('INVALID_INPUT', `工程不是外部引擎工程（当前 ${project.runtime}）`);
  }

  const kind = project.runtime;
  const detection = detectExternalEngines();
  const engines = kind === 'external-unity' ? detection.unity : detection.unreal;

  // 阻断：编辑器未安装 → 明确前置条件，不提供假构建（plan.md Task 9.1）
  if (!engines.length) {
    throw new GameStoreError('PREREQ_MISSING', `${kind === 'external-unity' ? 'Unity' : 'Unreal'} 编辑器未在本机检出。请安装官方版本（Unity Hub / Epic Games 启动器），或设置 ${kind === 'external-unity' ? 'YZ_UNITY_HUB_ROOT' : 'YZ_UNREAL_ROOT'} 指向安装根后重试。`, {
      details: { checkedRoots: detection.checkedRoots },
    });
  }

  const externalPath = (project as typeof project & { externalPath?: string }).externalPath ?? '';
  if (!externalPath || !fs.existsSync(externalPath)) {
    throw new GameStoreError('INVALID_INPUT', `外部工程路径无效：${externalPath || '（未设置）'}`);
  }

  const editor = engines[0];
  const target = input.target ?? (kind === 'external-unity' ? 'StandaloneWindows64' : 'Shipping');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logRel = `evidence/external/${stamp}.log`;
  const logTmp = path.join(process.env.TEMP ?? os.tmpdir(), `yz-external-${stamp}.log`);

  const { cmd, args } = kind === 'external-unity'
    ? unityBuildCommand(editor.path, externalPath, logTmp, target)
    : unrealBuildCommand(editor.path, externalPath, target);

  const runner = input.runner ?? defaultRunner;
  const startedAt = Date.now();
  const { exitCode, output } = await runner(cmd, args);

  // 日志落工程证据目录（真实日志，成败都不删）
  const logContent = [
    `# 外部引擎构建日志（${kind} ${editor.version}）`,
    `# 工程：${externalPath}`,
    `# 目标：${target}`,
    `# 命令：${cmd} ${args.join(' ')}`,
    `# 耗时：${Math.round((Date.now() - startedAt) / 1000)}s，退出码：${exitCode}`,
    '', output || '(无输出)',
  ].join('\n');
  writeProjectFiles(project.id, [{ path: logRel, content: logContent }]);

  const build = insertGameBuild({
    projectId: project.id,
    revision: project.currentRevision,
    status: exitCode === 0 ? 'passed' : 'failed',
    artifacts: [logRel],
    error: exitCode === 0 ? undefined : `退出码 ${exitCode}（详见 ${logRel}）`,
  });

  return { buildId: build.id, status: build.status, logPath: logRel };
}

