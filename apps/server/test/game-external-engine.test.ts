// 外部引擎检测与构建适配测试（plan.md Task 9.1/9.2/9.3 验收）
// 用 env 注入假引擎根目录 + mock runner：验证检测、阻断语义、命令形状、日志落证、构建记录。
// 真实 Unity/Unreal 构建由人工在装好编辑器的机器上验收（plan.md Task 9.2 Verification 约定）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectExternalEngines, buildExternalGame } from '../src/services/game-external-engine.js';
import { createGameProject, deleteGameProject, getGameBuild, listGameEvidence, type GameEvidenceKind } from '../src/services/game-project-store.js';
import { listProjectFiles, readProjectTextFile } from '../src/services/game-workspace-store.js';

const tempRoots: string[] = [];

function makeFakeUnityRoot(version = '2022.3.50f1'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unity-hub-'));
  tempRoots.push(root);
  const exeDir = path.join(root, version, 'Editor');
  fs.mkdirSync(exeDir, { recursive: true });
  const exe = path.join(exeDir, process.platform === 'win32' ? 'Unity.exe' : 'Unity');
  fs.writeFileSync(exe, '# fake editor');
  return root;
}

function makeFakeUnrealRoot(version = 'UE_5.4'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unreal-root-'));
  tempRoots.push(root);
  const batDir = path.join(root, version, 'Engine', 'Build', 'BatchFiles');
  fs.mkdirSync(batDir, { recursive: true });
  const bat = path.join(batDir, process.platform === 'win32' ? 'Build.bat' : 'Build.sh');
  fs.writeFileSync(bat, '# fake build');
  return root;
}

afterEach(() => {
  delete process.env.YZ_UNITY_HUB_ROOT;
  delete process.env.YZ_UNREAL_ROOT;
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('外部引擎检测（Task 9.1）', () => {
  it('未安装任何引擎：检出为空并报告扫描过的根目录（不报错、不假装）', () => {
    const detection = detectExternalEngines();
    expect(detection.unity).toHaveLength(0);
    expect(detection.unreal).toHaveLength(0);
    expect(detection.checkedRoots.length).toBeGreaterThan(0);
  });

  it('env 注入假 Unity Hub / Unreal 根：正确检出版本与路径', () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot('6000.0.20f1');
    process.env.YZ_UNREAL_ROOT = makeFakeUnrealRoot('UE_5.4');
    const detection = detectExternalEngines();
    expect(detection.unity).toHaveLength(1);
    expect(detection.unity[0].version).toBe('6000.0.20f1');
    expect(detection.unity[0].kind).toBe('external-unity');
    expect(fs.existsSync(detection.unity[0].path)).toBe(true);
    expect(detection.unreal).toHaveLength(1);
    expect(detection.unreal[0].version).toBe('UE_5.4');
    expect(detection.unreal[0].kind).toBe('external-unreal');
  });
});

describe('外部引擎构建（Task 9.2/9.3）', () => {
  it('编辑器未检出：PREREQ_MISSING 明确阻断，不提供假构建', async () => {
    const project = createGameProject({ title: 'Unity 工程', runtime: 'external-unity', externalPath: 'C:/Games/MyUnityGame', userId: 'guest' });
    try {
      await buildExternalGame({ projectId: project.id });
      expect.unreachable('应该被阻断');
    } catch (e) {
      const err = e as { code?: string; message?: string; details?: { checkedRoots?: string[] } };
      expect(err.code).toBe('PREREQ_MISSING');
      expect(err.message).toContain('Unity');
      expect(err.details?.checkedRoots).toBeTruthy();
    }
    deleteGameProject(project.id);
  });

  it('canvas2d 工程调用构建被拒（只服务外部引擎工程）', async () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot();
    const project = createGameProject({ title: '普通工程', runtime: 'canvas2d', userId: 'guest' });
    try {
      await buildExternalGame({ projectId: project.id });
      expect.unreachable('应该拒绝');
    } catch (e) {
      expect((e as { code?: string }).code).toBe('INVALID_INPUT');
    }
    deleteGameProject(project.id);
  });

  it('外部工程路径无效：INVALID_INPUT', async () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot();
    const project = createGameProject({ title: '路径无效', runtime: 'external-unity', externalPath: 'C:/not/exist', userId: 'guest' });
    try {
      await buildExternalGame({ projectId: project.id });
      expect.unreachable('应该拒绝');
    } catch (e) {
      expect((e as { code?: string; message?: string }).message).toContain('外部工程路径无效');
    }
    deleteGameProject(project.id);
  });

  it('mock runner 构建成功：Unity 官方命令形状 + 日志落证据目录 + 构建记录 passed', async () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot();
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unity-proj-'));
    tempRoots.push(projectRoot);
    const project = createGameProject({ title: 'Unity 构建成功', runtime: 'external-unity', externalPath: projectRoot, userId: 'guest' });
    const seen: Array<{ cmd: string; args: string[] }> = [];

    const result = await buildExternalGame({
      projectId: project.id,
      runner: async (cmd, args) => {
        seen.push({ cmd, args });
        return { exitCode: 0, output: 'Build succeeded\n15 errors-free lines' };
      },
    });

    expect(result.status).toBe('passed');
    // Unity 官方批处理参数：batchmode/quit/projectPath/buildTarget/logFile
    expect(seen).toHaveLength(1);
    expect(seen[0].args).toContain('-batchmode');
    expect(seen[0].args).toContain('-quit');
    expect(seen[0].args).toContain('-projectPath');
    expect(seen[0].args).toContain('-buildTarget');

    // 日志真实落盘到工程 evidence/external/
    const files = listProjectFiles(project.id);
    const logFile = files.find((f) => f.path.startsWith('evidence/external/') && f.path.endsWith('.log'));
    expect(logFile).toBeTruthy();
    const log = readProjectTextFile(project.id, logFile!.path);
    expect(log).toContain('Build succeeded');
    expect(log).toContain('退出码：0');

    // 构建记录 passed 且引用日志
    const build = getGameBuild(result.buildId);
    expect(build?.status).toBe('passed');
    expect(build?.artifacts).toContain(logFile!.path);

    // 日志也登记为证据（visual 类承载外部构建产物信息）
    expect(listGameEvidence(project.id, { kind: 'validate' as GameEvidenceKind })).toBeTruthy();
    deleteGameProject(project.id);
  });

  it('mock runner 构建失败：构建记录 failed + 真实日志可查', async () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot();
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unity-proj-'));
    tempRoots.push(projectRoot);
    const project = createGameProject({ title: 'Unity 构建失败', runtime: 'external-unity', externalPath: projectRoot, userId: 'guest' });

    const result = await buildExternalGame({
      projectId: project.id,
      runner: async () => ({ exitCode: 1, output: 'error CS1002: ; expected' }),
    });

    expect(result.status).toBe('failed');
    const build = getGameBuild(result.buildId);
    expect(build?.status).toBe('failed');
    expect(build?.error).toContain('退出码 1');
    const log = readProjectTextFile(project.id, result.logPath!);
    expect(log).toContain('error CS1002');
    deleteGameProject(project.id);
  });
});
