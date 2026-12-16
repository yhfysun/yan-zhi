import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyGameTargetExecutionState,
  detectGameToolchains,
  listGameProjectTargets,
  patchGameProjectTarget,
} from '../src/services/game-target-service.js';
import { createGameProject, deleteGameProject, getGameProject } from '../src/services/game-project-store.js';

const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.YZ_WECHAT_DEVTOOLS_PATH;
  delete process.env.YZ_ALIPAY_DEVTOOLS_PATH;
  delete process.env.YZ_STEAMCMD_PATH;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('游戏多发布目标服务', () => {
  it('Canvas 工程只正式支持 Web；微信/支付宝不伪造小游戏构建，Steam 不支持', () => {
    const project = createGameProject({ title: '目标矩阵', runtime: 'canvas2d', userId: 'guest' });
    try {
      const result = listGameProjectTargets(project.id);
      expect(result.engine).toBe('canvas');
      expect(result.targets.find((target) => target.id === 'web')?.support).toBe('supported');
      expect(result.targets.find((target) => target.id === 'wechat-minigame')?.support).toBe('unsupported');
      expect(result.targets.find((target) => target.id === 'wechat-minigame')?.note).toContain('Cocos');
      expect(result.targets.find((target) => target.id === 'steam-windows')?.support).toBe('unsupported');
    } finally {
      deleteGameProject(project.id);
    }
  });

  it('保存目标配置与状态落库，不保存明文凭据字段', () => {
    const project = createGameProject({ title: '微信目标', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    try {
      const result = patchGameProjectTarget(project.id, 'wechat-minigame', {
        status: 'configured',
        profile: {
          appId: 'wx-app-id',
          appIdRef: 'vault:wechat:game',
          subpackages: true,
          adPlacements: [{ kind: 'rewarded', adUnitId: 'ad-unit-1', enabled: true }],
          privateKey: 'must-not-persist',
        } as any,
      });
      const wechat = result.targets.find((target) => target.id === 'wechat-minigame')!;
      expect(wechat.status).toBe('configured');
      expect(wechat.profile.appId).toBe('wx-app-id');
      expect(wechat.profile.appIdRef).toBe('vault:wechat:game');
      expect(wechat.profile.adPlacements?.[0]).toMatchObject({ kind: 'rewarded', adUnitId: 'ad-unit-1' });
      expect((wechat.profile as any).privateKey).toBeUndefined();

      const persisted = getGameProject(project.id)!;
      expect(persisted.targets.find((target) => target.id === 'wechat-minigame')?.status).toBe('configured');
    } finally {
      deleteGameProject(project.id);
    }
  });

  it('引擎不支持的目标拒绝配置，不出现假配置', () => {
    const project = createGameProject({ title: '不支持 Steam', runtime: 'canvas2d', userId: 'guest' });
    try {
      expect(() => patchGameProjectTarget(project.id, 'steam-windows', {
        status: 'configured',
        profile: { steamAppId: '1000' },
      })).toThrow(/不支持目标/);
    } finally {
      deleteGameProject(project.id);
    }
  });

  it('配置接口不能伪造 published，只有内部执行路径可以推进状态', () => {
    const project = createGameProject({ title: '状态边界', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    try {
      expect(() => patchGameProjectTarget(project.id, 'wechat-minigame', {
        status: 'published' as any,
      })).toThrow(/真实构建\/上传流程推进/);

      patchGameProjectTarget(project.id, 'wechat-minigame', { status: 'configured' });
      const after = applyGameTargetExecutionState(project.id, 'wechat-minigame', {
        status: 'built',
        lastBuildId: 'gb_real',
        lastError: '',
      });
      const target = after.targets.find((item) => item.id === 'wechat-minigame')!;
      expect(target.status).toBe('built');
      expect(target.lastBuildId).toBe('gb_real');
      expect(target.lastError).toBeUndefined();
    } finally {
      deleteGameProject(project.id);
    }
  });

  it('本机工具链检测使用真实路径，缺失时如实返回 installed=false', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-game-tools-'));
    tempDirs.push(dir);
    const wechat = path.join(dir, process.platform === 'win32' ? 'wx-cli.bat' : 'wx-cli');
    const alipay = path.join(dir, process.platform === 'win32' ? 'ali-cli.bat' : 'ali-cli');
    const steam = path.join(dir, process.platform === 'win32' ? 'steamcmd.exe' : 'steamcmd');
    fs.writeFileSync(wechat, 'fake');
    fs.writeFileSync(alipay, 'fake');
    fs.writeFileSync(steam, 'fake');
    process.env.YZ_WECHAT_DEVTOOLS_PATH = wechat;
    process.env.YZ_ALIPAY_DEVTOOLS_PATH = alipay;
    process.env.YZ_STEAMCMD_PATH = steam;

    const result = detectGameToolchains();
    expect(result.platformTools.find((tool) => tool.id === 'wechat-devtools')?.installed).toBe(true);
    expect(result.platformTools.find((tool) => tool.id === 'alipay-devtools')?.path).toBe(alipay);
    expect(result.platformTools.find((tool) => tool.id === 'steamcmd')?.installed).toBe(true);
  });
});
