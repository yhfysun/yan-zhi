import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createGameProject,
  deleteGameProject,
  insertGameBuild,
  listGameReleaseOperations,
  registerGameAsset,
} from '../src/services/game-project-store.js';
import { gameProjectDir } from '../src/services/game-workspace-store.js';
import { patchGameProjectTarget } from '../src/services/game-target-service.js';
import { uploadGameTarget } from '../src/services/game-release-adapter.js';

const tempDirs: string[] = [];
const projectIds: string[] = [];

function makeTool(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-release-tool-'));
  tempDirs.push(dir);
  const exe = path.join(dir, process.platform === 'win32' ? `${name}.exe` : name);
  fs.writeFileSync(exe, 'fake tool');
  return exe;
}

afterEach(() => {
  delete process.env.YZ_WECHAT_DEVTOOLS_PATH;
  delete process.env.YZ_ALIPAY_DEVTOOLS_PATH;
  delete process.env.YZ_ALIPAY_MINIDEV_PATH;
  delete process.env.YZ_STEAMCMD_PATH;
  for (const id of projectIds.splice(0)) deleteGameProject(id);
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('游戏平台开发版上传', () => {
  it('上传必须明确确认，confirm=false 直接拒绝', async () => {
    const project = createGameProject({ title: '确认门禁', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    await expect(uploadGameTarget({
      projectId: project.id,
      targetId: 'wechat-minigame',
      confirm: false,
    })).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
  });

  it('微信：调用官方开发者工具 CLI upload，只推进到 uploaded-dev', async () => {
    const cli = makeTool('wx-cli');
    process.env.YZ_WECHAT_DEVTOOLS_PATH = cli;
    const project = createGameProject({ title: '微信上传', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    const outRel = 'build-artifacts/cocos/wechat-minigame';
    const outAbs = path.join(gameProjectDir(project.id), ...outRel.split('/'));
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'project.config.json'), JSON.stringify({ appid: 'wx-test', compileType: 'game' }));
    fs.writeFileSync(path.join(outAbs, 'game.js'), 'console.log("minigame")');
    const build = insertGameBuild({
      projectId: project.id,
      revision: 0,
      target: 'wechat-minigame',
      status: 'passed',
      artifacts: [`${outRel}/game.js`],
      outputDir: outRel,
    });

    const seen: string[][] = [];
    const result = await uploadGameTarget({
      projectId: project.id,
      targetId: 'wechat-minigame',
      confirm: true,
      version: '1.2.3',
      runner: async (_cmd, args) => {
        seen.push(args);
        return { exitCode: 0, output: 'upload success' };
      },
    });
    expect(result.status).toBe('succeeded');
    expect(result.stage).toBe('uploaded-dev');
    expect(seen[0]).toEqual(['upload', '--project', outAbs, '-v', '1.2.3', '-d', '言智上传 rev 0']);
    const ops = listGameReleaseOperations(project.id);
    expect(ops[0]).toMatchObject({ action: 'upload-dev', status: 'succeeded', buildId: build.id });
    expect(ops.some((op) => ['submit-review', 'release'].includes(op.action))).toBe(false);
    const { getGameProject } = await import('../src/services/game-project-store.js');
    expect(getGameProject(project.id)?.targets.find((item) => item.id === 'wechat-minigame')?.status).toBe('uploaded-dev');
  });

  it('支付宝：调用官方 minidev upload，只推进到 uploaded-dev，不冒充提审', async () => {
    const cli = makeTool('minidev');
    process.env.YZ_ALIPAY_MINIDEV_PATH = cli;
    const project = createGameProject({ title: '支付宝上传', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    patchGameProjectTarget(project.id, 'alipay-minigame', {
      status: 'configured',
      profile: { appId: '2021000000000001' },
    });
    const outRel = 'build-artifacts/cocos/alipay-minigame';
    const outAbs = path.join(gameProjectDir(project.id), ...outRel.split('/'));
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'mini.project.json'), JSON.stringify({ appId: '2021000000000001' }));
    fs.writeFileSync(path.join(outAbs, 'game.js'), 'console.log("alipay minigame")');
    const build = insertGameBuild({
      projectId: project.id,
      revision: 0,
      target: 'alipay-minigame',
      status: 'passed',
      artifacts: [`${outRel}/game.js`],
      outputDir: outRel,
    });
    const seen: string[][] = [];
    const result = await uploadGameTarget({
      projectId: project.id,
      targetId: 'alipay-minigame',
      confirm: true,
      version: '1.2.3',
      runner: async (_cmd, args) => {
        seen.push(args);
        return { exitCode: 0, output: 'upload ok' };
      },
    });
    expect(result).toMatchObject({ status: 'succeeded', stage: 'uploaded-dev', externalRef: 'alipay-dev-version:1.2.3' });
    expect(seen[0]).toEqual([
      'upload', '-p', outAbs, '-a', '2021000000000001', '-v', '1.2.3',
      '--version-description', '言智上传 rev 0', '--game',
    ]);
    const ops = listGameReleaseOperations(project.id);
    expect(ops[0]).toMatchObject({ action: 'upload-dev', status: 'succeeded', buildId: build.id });
    expect(ops.some((op) => ['submit-review', 'release'].includes(op.action))).toBe(false);
    const { getGameProject } = await import('../src/services/game-project-store.js');
    expect(getGameProject(project.id)?.targets.find((item) => item.id === 'alipay-minigame')?.status).toBe('uploaded-dev');
  });

  it('Steam：生成 AppBuild/Depot VDF，上传到非 default 测试分支并解析 BuildID', async () => {
    const steamcmd = makeTool('steamcmd');
    process.env.YZ_STEAMCMD_PATH = steamcmd;
    const project = createGameProject({ title: 'Steam 上传', runtime: 'external-godot', engine: 'godot', userId: 'guest' });
    projectIds.push(project.id);
    patchGameProjectTarget(project.id, 'steam-windows', {
      status: 'configured',
      profile: { steamAppId: '123456', steamDepotId: '123457', steamBranch: 'qa' },
    });
    const outRel = 'build-artifacts/godot/steam-windows';
    const outAbs = path.join(gameProjectDir(project.id), ...outRel.split('/'));
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'game.exe'), 'fake exe');
    insertGameBuild({
      projectId: project.id,
      revision: 0,
      target: 'steam-windows',
      status: 'passed',
      artifacts: [`${outRel}/game.exe`],
      outputDir: outRel,
    });
    let vdfContent = '';
    let commandArgs: string[] = [];
    const result = await uploadGameTarget({
      projectId: project.id,
      targetId: 'steam-windows',
      confirm: true,
      steamUsername: 'builder_account',
      runner: async (_cmd, args) => {
        commandArgs = args;
        const vdfPath = args[args.indexOf('+run_app_build') + 1];
        vdfContent = fs.readFileSync(vdfPath, 'utf8');
        return { exitCode: 0, output: 'Successfully finished AppID 123456\nBuildID 98765' };
      },
    });
    expect(commandArgs.slice(0, 4)).toEqual(['+login', 'builder_account', '+run_app_build', commandArgs[3]]);
    expect(vdfContent).toContain('"AppID" "123456"');
    expect(vdfContent).toContain('"SetLive" "qa"');
    expect(vdfContent).toContain('"123457" "depot_build_123457.vdf"');
    expect(result).toMatchObject({ status: 'succeeded', externalRef: 'steam-build:98765', stage: 'uploaded-dev' });
    const { getGameProject } = await import('../src/services/game-project-store.js');
    expect(getGameProject(project.id)?.targets.find((item) => item.id === 'steam-windows')?.status).toBe('uploaded-dev');
  });

  it('Steam 缺少非 default 测试分支时不覆盖正式分支', async () => {
    const project = createGameProject({ title: 'Steam 拒绝正式分支', runtime: 'external-godot', engine: 'godot', userId: 'guest' });
    projectIds.push(project.id);
    patchGameProjectTarget(project.id, 'steam-windows', {
      status: 'configured',
      profile: { steamAppId: '123456', steamDepotId: '123457', steamBranch: 'default' },
    });
    const outRel = 'build-artifacts/godot/steam-windows';
    const outAbs = path.join(gameProjectDir(project.id), ...outRel.split('/'));
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'game.exe'), 'fake exe');
    insertGameBuild({
      projectId: project.id,
      revision: 0,
      target: 'steam-windows',
      status: 'passed',
      outputDir: outRel,
    });
    await expect(uploadGameTarget({
      projectId: project.id,
      targetId: 'steam-windows',
      confirm: true,
      steamUsername: 'builder_account',
    })).rejects.toMatchObject({ code: 'PREREQ_MISSING' });
  });

  it('素材来源或 AI 披露未通过审计时拒绝上传，且不调用外部工具', async () => {
    const cli = makeTool('wx-cli');
    process.env.YZ_WECHAT_DEVTOOLS_PATH = cli;
    const project = createGameProject({ title: '素材审计阻断上传', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    registerGameAsset({
      projectId: project.id,
      path: 'assets/hero.png',
      kind: 'image',
      provenance: { source: '', license: '', author: '' },
    });
    const outRel = 'build-artifacts/cocos/wechat-minigame';
    const outAbs = path.join(gameProjectDir(project.id), ...outRel.split('/'));
    fs.mkdirSync(outAbs, { recursive: true });
    fs.writeFileSync(path.join(outAbs, 'project.config.json'), JSON.stringify({ appid: 'wx-test', compileType: 'game' }));
    fs.writeFileSync(path.join(outAbs, 'game.js'), 'console.log("minigame")');
    insertGameBuild({
      projectId: project.id,
      revision: 0,
      target: 'wechat-minigame',
      status: 'passed',
      artifacts: [`${outRel}/game.js`],
      outputDir: outRel,
    });

    let runnerCalled = false;
    await expect(uploadGameTarget({
      projectId: project.id,
      targetId: 'wechat-minigame',
      confirm: true,
      runner: async () => {
        runnerCalled = true;
        return { exitCode: 0, output: 'should not run' };
      },
    })).rejects.toMatchObject({ code: 'PREREQ_MISSING' });
    expect(runnerCalled).toBe(false);
    expect(listGameReleaseOperations(project.id)).toEqual([]);
  });
});
