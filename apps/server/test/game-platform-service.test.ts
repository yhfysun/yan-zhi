import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  autoConfigureGameTargetFromConnections,
  connectGamePlatform,
  disconnectGamePlatform,
  listGamePlatformConnections,
  replaceGamePlatformResources,
} from '../src/services/game-platform-service.js';
import { createGameProject, deleteGameProject, getGameProject } from '../src/services/game-project-store.js';
import { GameStoreError } from '../src/services/game-project-store.js';

const createdProjects: string[] = [];
afterEach(() => {
  for (const id of createdProjects.splice(0)) deleteGameProject(id);
});

describe('游戏平台连接中心', () => {
  it('凭据只加密落库、接口不回显明文，资源同步后自动匹配 AppID 与广告位', () => {
    const connection = connectGamePlatform({
      userId: 'u_platform_a',
      platform: 'wechat',
      accountLabel: '言智测试主体',
      authMode: 'api-token',
      secret: { appSecret: 'must-never-return', privateKey: 'private-key-plain' },
      metadata: { owner: '言智', token: 'must-not-store-in-metadata' },
    });
    expect(connection.hasSecret).toBe(true);
    expect(JSON.stringify(connection)).not.toContain('must-never-return');
    expect(JSON.stringify(connection)).not.toContain('private-key-plain');
    expect(JSON.stringify(connection.metadata)).not.toContain('must-not-store-in-metadata');

    const encrypted = (db.prepare('SELECT secret_enc FROM platform_connection WHERE id = ?').get(connection.id) as { secret_enc: string }).secret_enc;
    expect(encrypted).toBeTruthy();
    expect(encrypted).not.toContain('must-never-return');
    expect(encrypted.split(':')).toHaveLength(3);

    const synced = replaceGamePlatformResources('u_platform_a', connection.id, [
      { type: 'minigame', externalId: 'wx-game-001', name: '灯笼跳跃' },
      { type: 'ad-unit', externalId: 'adunit-reward-1', name: '激励视频', metadata: { kind: 'rewarded' } },
      { type: 'ad-unit', externalId: 'adunit-insert-1', name: '插屏广告', metadata: { kind: 'interstitial' } },
    ]);
    expect(synced.status).toBe('connected');
    expect(synced.resources).toHaveLength(3);

    const project = createGameProject({
      title: '自动匹配微信',
      runtime: 'external-cocos',
      engine: 'cocos',
      userId: 'u_platform_a',
    });
    createdProjects.push(project.id);
    const configured = autoConfigureGameTargetFromConnections(project.id, 'wechat-minigame', 'u_platform_a');
    const wechat = configured.targets.targets.find((item) => item.id === 'wechat-minigame')!;
    expect(wechat.status).toBe('configured');
    expect(wechat.profile.appId).toBe('wx-game-001');
    expect(wechat.profile.adPlacements).toEqual(expect.arrayContaining([
      { kind: 'rewarded', adUnitId: 'adunit-reward-1', enabled: true },
      { kind: 'interstitial', adUnitId: 'adunit-insert-1', enabled: true },
    ]));

    const disconnected = disconnectGamePlatform('u_platform_a', connection.id);
    expect(disconnected).toBe(true);
    const after = listGamePlatformConnections('u_platform_a').find((item) => item.id === connection.id)!;
    expect(after.status).toBe('disconnected');
    expect(after.hasSecret).toBe(false);
    expect(after.resources).toHaveLength(0);
  });

  it('同账号多个小游戏不猜测，返回候选清单要求选择', () => {
    const connection = connectGamePlatform({
      userId: 'u_platform_b',
      platform: 'alipay',
      authMode: 'browser-session',
      status: 'connected',
    });
    replaceGamePlatformResources('u_platform_b', connection.id, [
      { type: 'minigame', externalId: 'ali-game-a', name: '游戏 A' },
      { type: 'minigame', externalId: 'ali-game-b', name: '游戏 B' },
    ]);
    const project = createGameProject({
      title: '支付宝多候选',
      runtime: 'external-cocos',
      engine: 'cocos',
      userId: 'u_platform_b',
    });
    createdProjects.push(project.id);
    expect.assertions(3);
    try {
      autoConfigureGameTargetFromConnections(project.id, 'alipay-minigame', 'u_platform_b');
    } catch (error) {
      expect(error).toBeInstanceOf(GameStoreError);
      expect((error as GameStoreError).code).toBe('RESOURCE_AMBIGUOUS');
      expect((error as GameStoreError).details?.candidates).toHaveLength(2);
    }
  });

  it('多候选中作品标题唯一强匹配时自动选中，不打扰用户', () => {
    const connection = connectGamePlatform({
      userId: 'u_platform_title_match',
      platform: 'wechat',
      authMode: 'browser-session',
      status: 'connected',
    });
    replaceGamePlatformResources('u_platform_title_match', connection.id, [
      { type: 'minigame', externalId: 'wx-lantern', name: '灯笼跳跃' },
      { type: 'minigame', externalId: 'wx-stars', name: '彗星守卫' },
    ]);
    const project = createGameProject({
      title: '灯笼跳跃 Remix',
      runtime: 'external-cocos',
      engine: 'cocos',
      userId: 'u_platform_title_match',
    });
    createdProjects.push(project.id);

    const result = autoConfigureGameTargetFromConnections(project.id, 'wechat-minigame', 'u_platform_title_match');
    const target = result.targets.targets.find((item) => item.id === 'wechat-minigame')!;
    expect(target.profile.appId).toBe('wx-lantern');
    expect(result.matchedResources[0].name).toBe('灯笼跳跃');
  });

  it('Steam 唯一 App/Depot 自动写入目标并保留测试分支', () => {
    const connection = connectGamePlatform({
      userId: 'u_platform_c',
      platform: 'steam',
      authMode: 'browser-session',
      status: 'connected',
      metadata: { username: 'builder_account' },
    });
    replaceGamePlatformResources('u_platform_c', connection.id, [
      { type: 'app', externalId: '123456', name: '星空跳跃' },
      { type: 'depot', externalId: '123457', name: 'Windows 内容', metadata: { appId: '123456' } },
    ]);
    const project = createGameProject({
      title: 'Steam 自动匹配',
      runtime: 'external-godot',
      engine: 'godot',
      userId: 'u_platform_c',
    });
    createdProjects.push(project.id);
    const result = autoConfigureGameTargetFromConnections(project.id, 'steam-windows', 'u_platform_c');
    const profile = result.targets.targets.find((item) => item.id === 'steam-windows')?.profile;
    expect(profile).toMatchObject({
      steamAppId: '123456',
      steamDepotId: '123457',
      steamBranch: 'qa',
    });
    expect(getGameProject(project.id)?.targets.find((item) => item.id === 'steam-windows')?.profile.steamAppId).toBe('123456');
  });
});
