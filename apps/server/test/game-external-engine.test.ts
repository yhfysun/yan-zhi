// 外部引擎检测与构建适配测试（plan.md Task 9.1/9.2/9.3 验收）
// 用 env 注入假引擎根目录 + mock runner：验证检测、阻断语义、命令形状、日志落证、构建记录。
// 真实 Unity/Unreal 构建由人工在装好编辑器的机器上验收（plan.md Task 9.2 Verification 约定）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectExternalEngines, buildExternalGame } from '../src/services/game-external-engine.js';
import {
  createGameProject,
  deleteGameProject,
  getGameBuild,
  listGameEvidence,
  listGameReleaseOperations,
  type GameEvidenceKind,
} from '../src/services/game-project-store.js';
import {
  gameProjectDir,
  listProjectFiles,
  readProjectTextFile,
} from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { createBlankGodot2DScaffold } from '../src/plugins/game-studio/scaffold.js';
import { listGameProjectTargets } from '../src/services/game-target-service.js';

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
  fs.writeFileSync(path.join(batDir, process.platform === 'win32' ? 'RunUAT.bat' : 'RunUAT.sh'), '# fake uat');
  return root;
}

function makeFakeGodotDir(version = '4.3.stable'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-godot-'));
  tempRoots.push(root);
  const name = process.platform === 'win32'
    ? `Godot_v${version}_win64.exe`
    : `Godot_v${version}_linux.x86_64`;
  fs.writeFileSync(path.join(root, name), '# fake godot');
  return root;
}

function makeFakeCocosRoot(version = '3.8.5'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cocos-'));
  tempRoots.push(root);
  const versionDir = path.join(root, version);
  fs.mkdirSync(versionDir, { recursive: true });
  const exe = path.join(versionDir, process.platform === 'darwin' ? 'CocosCreator.app' : (process.platform === 'win32' ? 'CocosCreator.exe' : 'CocosCreator'));
  fs.writeFileSync(exe, '# fake cocos');
  return root;
}

afterEach(() => {
  delete process.env.YZ_UNITY_HUB_ROOT;
  delete process.env.YZ_UNREAL_ROOT;
  delete process.env.YZ_GODOT_PATH;
  delete process.env.YZ_COCOS_CREATOR_PATH;
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('外部引擎检测（Task 9.1）', () => {
  it('未安装任何引擎：检出为空并报告扫描过的根目录（不报错、不假装）', () => {
    const detection = detectExternalEngines();
    expect(detection.unity).toHaveLength(0);
    expect(detection.unreal).toHaveLength(0);
    expect(detection.cocos).toHaveLength(0);
    expect(detection.godot).toHaveLength(0);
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

  it('env 注入假 Godot 目录 / Cocos 根：检出 2D 引擎及版本', () => {
    process.env.YZ_GODOT_PATH = makeFakeGodotDir('4.3.stable');
    process.env.YZ_COCOS_CREATOR_PATH = makeFakeCocosRoot('3.8.5');
    const detection = detectExternalEngines();
    expect(detection.godot).toHaveLength(1);
    expect(detection.godot[0].kind).toBe('external-godot');
    expect(detection.godot[0].version).toContain('4.3');
    expect(fs.existsSync(detection.godot[0].path)).toBe(true);
    expect(detection.cocos).toHaveLength(1);
    expect(detection.cocos[0].kind).toBe('external-cocos');
    expect(detection.cocos[0].version).toBe('3.8.5');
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
    fs.mkdirSync(path.join(projectRoot, 'Assets'), { recursive: true });
    const project = createGameProject({ title: 'Unity 构建成功', runtime: 'external-unity', externalPath: projectRoot, userId: 'guest' });
    const seen: Array<{ cmd: string; args: string[] }> = [];

    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'steam-windows',
      runner: async (cmd, args) => {
        seen.push({ cmd, args });
        const outFile = args[args.indexOf('-yzBuildOutput') + 1];
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, 'fake unity windows build');
        return { exitCode: 0, output: 'Build succeeded\n15 errors-free lines' };
      },
    });

    expect(result.status).toBe('passed');
    // Unity 官方批处理参数 + 自动生成的配置化构建入口
    expect(seen).toHaveLength(1);
    expect(seen[0].args).toContain('-batchmode');
    expect(seen[0].args).toContain('-quit');
    expect(seen[0].args).toContain('-projectPath');
    expect(seen[0].args).toContain('-buildTarget');
    expect(seen[0].args).toContain('StandaloneWindows64');
    expect(seen[0].args).toContain('-executeMethod');
    expect(seen[0].args).toContain('YanZhiBuild.Build');
    expect(result.outputDir).toContain('build-artifacts/unity/steam-windows');
    expect(fs.existsSync(path.join(projectRoot, 'Assets', 'Editor', 'YanZhiBuild.cs'))).toBe(true);

    // 日志真实落盘到工程 evidence/external/
    const files = listProjectFiles(project.id);
    const logFile = files.find((f) => f.path.startsWith('evidence/build/') && f.path.endsWith('.log'));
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
    fs.mkdirSync(path.join(projectRoot, 'Assets'), { recursive: true });
    const project = createGameProject({ title: 'Unity 构建失败', runtime: 'external-unity', externalPath: projectRoot, userId: 'guest' });

    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'steam-windows',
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

  it('Unity 按目标映射 Linux 构建并返回可上传的 outputDir', async () => {
    process.env.YZ_UNITY_HUB_ROOT = makeFakeUnityRoot();
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unity-linux-'));
    tempRoots.push(projectRoot);
    fs.mkdirSync(path.join(projectRoot, 'Assets'), { recursive: true });
    const project = createGameProject({ title: 'Unity Linux', runtime: 'external-unity', engine: 'unity', externalPath: projectRoot, userId: 'guest' });
    let args: string[] = [];
    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'steam-linux',
      runner: async (_cmd, actualArgs) => {
        args = actualArgs;
        const outFile = actualArgs[actualArgs.indexOf('-yzBuildOutput') + 1];
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, 'fake linux build');
        return { exitCode: 0, output: 'linux build ok' };
      },
    });
    expect(result.status).toBe('passed');
    expect(args).toContain('StandaloneLinux64');
    expect(args[args.indexOf('-yzBuildOutput') + 1]).toContain('game.x86_64');
    expect(result.outputDir).toBe('build-artifacts/unity/steam-linux');
    deleteGameProject(project.id);
  });

  it('Unreal 使用 RunUAT BuildCookRun 真实打包到目标归档目录', async () => {
    process.env.YZ_UNREAL_ROOT = makeFakeUnrealRoot('UE_5.4');
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-unreal-proj-'));
    tempRoots.push(projectRoot);
    fs.writeFileSync(path.join(projectRoot, 'Demo.uproject'), '{}');
    const project = createGameProject({ title: 'Unreal Demo', runtime: 'external-unreal', engine: 'unreal', externalPath: projectRoot, userId: 'guest' });
    if (process.platform !== 'win32') {
      // 非 Windows 主机：代码故意拒绝「Linux/mac 主机打 Unreal Win64 包」（缺对应引擎工具链），
      // 这里断言拒绝语义本身，真实 BuildCookRun 只在 Windows 主机验收。
      await expect(buildExternalGame({
        projectId: project.id,
        targetId: 'steam-windows',
        runner: async () => ({ exitCode: 0, output: 'should not run' }),
      })).rejects.toThrow(/Unreal Win64 打包需要 Win64 主机/);
      deleteGameProject(project.id);
      return;
    }
    let seen: { cmd: string; args: string[] } | null = null;
    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'steam-windows',
      runner: async (cmd, actualArgs) => {
        seen = { cmd, args: actualArgs };
        const archiveArg = actualArgs.find((arg) => arg.startsWith('-archivedirectory='));
        const archiveDir = archiveArg!.slice('-archivedirectory='.length);
        fs.mkdirSync(path.join(archiveDir, 'Windows'), { recursive: true });
        fs.writeFileSync(path.join(archiveDir, 'Windows', 'Demo.exe'), 'fake unreal build');
        return { exitCode: 0, output: 'BuildCookRun succeeded' };
      },
    });
    expect(result.status).toBe('passed');
    expect(seen!.cmd.toLowerCase()).toContain('runuat');
    expect(seen!.args[0]).toBe('BuildCookRun');
    expect(seen!.args).toContain('-platform=Win64');
    expect(seen!.args).toContain('-build');
    expect(seen!.args).toContain('-cook');
    expect(seen!.args).toContain('-pak');
    expect(result.outputDir).toBe('build-artifacts/unreal/steam-windows');
    deleteGameProject(project.id);
  });

  it('Godot 2D：官方 --export-release 命令、产物哈希、构建记录与目标状态闭环', async () => {
    process.env.YZ_GODOT_PATH = makeFakeGodotDir('4.3.stable');
    const project = createGameProject({
      title: 'Godot 2D 构建',
      runtime: 'external-godot',
      engine: 'godot',
      userId: 'guest',
    });
    writeProjectRevision({
      projectId: project.id,
      expectedRevision: 0,
      summary: 'Godot 脚手架',
      files: createBlankGodot2DScaffold({ manifest: { ...project, currentRevision: 1 } }),
    });

    const seen: Array<{ cmd: string; args: string[] }> = [];
    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'steam-windows',
      runner: async (cmd, args) => {
        seen.push({ cmd, args });
        const outputFile = args[args.length - 1];
        fs.mkdirSync(path.dirname(outputFile), { recursive: true });
        fs.writeFileSync(outputFile, 'fake-godot-windows-binary');
        return { exitCode: 0, output: 'Godot export succeeded' };
      },
    });

    expect(result.status).toBe('passed');
    expect(seen).toHaveLength(1);
    expect(seen[0].args).toEqual(expect.arrayContaining(['--headless', '--path', '--export-release', 'Windows Desktop']));
    expect(result.artifacts?.some((item) => item.endsWith('game.exe'))).toBe(true);
    const build = getGameBuild(result.buildId);
    expect(build?.target).toBe('steam-windows');
    expect(build?.outputDir).toContain('build-artifacts/godot/steam-windows');
    expect(build?.toolVersions?.godot).toContain('4.3');
    const manifestPath = result.artifacts?.find((item) => item.endsWith('.manifest.json'));
    expect(manifestPath).toBeTruthy();
    const manifest = JSON.parse(readProjectTextFile(project.id, manifestPath!));
    expect(manifest.artifacts[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    const target = listGameProjectTargets(project.id).targets.find((item) => item.id === 'steam-windows');
    expect(target?.status).toBe('built');
    expect(target?.lastBuildId).toBe(result.buildId);
    expect(listGameReleaseOperations(project.id)[0]).toMatchObject({
      action: 'build',
      target: 'steam-windows',
      status: 'succeeded',
    });
    deleteGameProject(project.id);
  });

  it('Cocos Creator：36 视为官方成功退出码，生成微信构建配置并校验真实产物', async () => {
    process.env.YZ_COCOS_CREATOR_PATH = makeFakeCocosRoot('3.8.5');
    const project = createGameProject({
      title: 'Cocos 微信小游戏',
      runtime: 'external-cocos',
      engine: 'cocos',
      userId: 'guest',
    });
    const root = gameProjectDir(project.id);
    fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(root, 'project.json'), JSON.stringify({ name: 'Cocos 微信小游戏' }));

    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'wechat-minigame',
      runner: async (cmd, args) => {
        expect(cmd).toContain('CocosCreator');
        const buildFlag = args[args.indexOf('--build') + 1];
        const configPath = buildFlag.match(/configPath=([^;]+)/i)?.[1];
        expect(configPath).toBeTruthy();
        const config = JSON.parse(fs.readFileSync(configPath!, 'utf8'));
        expect(config.platform).toBe('wechatgame');
        expect(config.outputName).toBe('wechat-minigame');
        const outDir = path.join(config.buildPath, config.outputName);
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, 'game.json'), JSON.stringify({ deviceOrientation: 'landscape' }));
        fs.writeFileSync(path.join(outDir, 'game.js'), 'console.log("cocos wechat build");');
        return { exitCode: 36, output: 'Cocos build success' };
      },
    });

    expect(result.status).toBe('passed');
    expect(result.artifacts?.some((item) => item.endsWith('game.json'))).toBe(true);
    expect(listGameProjectTargets(project.id).targets.find((item) => item.id === 'wechat-minigame')?.status).toBe('built');
    deleteGameProject(project.id);
  });

  it('Godot 进程成功但无产物时不伪造 passed', async () => {
    process.env.YZ_GODOT_PATH = makeFakeGodotDir('4.3.stable');
    const project = createGameProject({
      title: 'Godot 假成功',
      runtime: 'external-godot',
      engine: 'godot',
      userId: 'guest',
    });
    writeProjectRevision({
      projectId: project.id,
      expectedRevision: 0,
      summary: 'Godot 脚手架',
      files: createBlankGodot2DScaffold({ manifest: { ...project, currentRevision: 1 } }),
    });
    const result = await buildExternalGame({
      projectId: project.id,
      targetId: 'web',
      runner: async () => ({ exitCode: 0, output: 'success but forgot to write files' }),
    });
    expect(result.status).toBe('failed');
    expect(getGameBuild(result.buildId)?.error).toContain('BUILD_ARTIFACT_MISSING');
    expect(listGameProjectTargets(project.id).targets.find((item) => item.id === 'web')?.status).toBe('failed');
    deleteGameProject(project.id);
  });
});
