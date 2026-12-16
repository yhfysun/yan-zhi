import { describe, expect, it } from 'vitest';
import {
  defaultGameTargetIdsForEngine,
  isGameRuntimeCompatibleWithEngine,
  normalizeGameManifest,
  gameRuntimeOfEngine,
  normalizeGameTargetProfile,
} from './index';

describe('游戏工程引擎与多发布目标契约', () => {
  it('旧 manifest 没有 engine/targets 时自动兼容映射为 Web 目标', () => {
    const manifest = normalizeGameManifest({
      id: 'gp_legacy',
      title: '旧 Canvas 工程',
      runtime: 'canvas2d',
      orientation: 'portrait',
    });
    expect(manifest.engine).toBe('canvas');
    expect(manifest.targets).toEqual([
      { id: 'web', status: 'not-configured', profile: {} },
    ]);
  });

  it('不同引擎拥有不同默认目标', () => {
    expect(defaultGameTargetIdsForEngine('cocos')).toEqual([
      'web', 'wechat-minigame', 'alipay-minigame', 'steam-windows',
    ]);
    expect(defaultGameTargetIdsForEngine('godot')).toEqual([
      'web', 'steam-windows', 'steam-linux', 'steam-macos',
    ]);
    expect(defaultGameTargetIdsForEngine('unity')).toContain('steam-windows');
    expect(defaultGameTargetIdsForEngine('three')).toEqual(['web']);
  });

  it('目标去重并按引擎补默认值；profile 不保留未知敏感字段', () => {
    const manifest = normalizeGameManifest({
      id: 'gp_cocos',
      title: 'Cocos 游戏',
      runtime: 'canvas2d',
      engine: 'cocos',
      targets: [
        {
          id: 'wechat-minigame',
          status: 'configured',
          profile: {
            appId: 'wx123',
            appIdRef: 'vault:wx:game',
            subpackages: true,
            remoteResourceUrl: 'https://cdn.example.com/game',
            privateKey: 'MUST_NOT_BE_KEPT',
            token: 'secret',
          } as any,
        },
        { id: 'wechat-minigame', status: 'failed', profile: {} },
      ],
    });
    const wechat = manifest.targets.find((target) => target.id === 'wechat-minigame')!;
    expect(manifest.targets.filter((target) => target.id === 'wechat-minigame')).toHaveLength(1);
    expect(wechat.status).toBe('configured');
    expect(wechat.profile).toMatchObject({
      appId: 'wx123',
      appIdRef: 'vault:wx:game',
      subpackages: true,
      remoteResourceUrl: 'https://cdn.example.com/game',
    });
    expect((wechat.profile as any).privateKey).toBeUndefined();
    expect((wechat.profile as any).token).toBeUndefined();
  });

  it('profile 仅保留合法字段与广告位结构', () => {
    const profile = normalizeGameTargetProfile({
      remoteResourceUrl: 'javascript:alert(1)',
      steamAppId: ' 123 ',
      steamDepotId: '456',
      steamBranch: 'qa',
      adPlacements: [
        { kind: 'rewarded', adUnitId: 'ad-1', enabled: true },
        { kind: 'rewarded', adUnitId: 'ad-1', enabled: false },
        { kind: 'unknown', adUnitId: 'x' },
      ],
    });
    expect(profile.remoteResourceUrl).toBeUndefined();
    expect(profile.steamAppId).toBe('123');
    expect(profile.steamDepotId).toBe('456');
    expect(profile.steamBranch).toBe('qa');
    expect(profile.adPlacements).toEqual([
      { kind: 'rewarded', adUnitId: 'ad-1', enabled: true },
    ]);
  });

  it('旧 runtime 与 engine 的兼容判断保持显式', () => {
    expect(isGameRuntimeCompatibleWithEngine('canvas2d', 'canvas')).toBe(true);
    expect(isGameRuntimeCompatibleWithEngine('external-unity', 'unity')).toBe(true);
    expect(isGameRuntimeCompatibleWithEngine('canvas2d', 'cocos')).toBe(false);
    expect(isGameRuntimeCompatibleWithEngine('external-cocos', 'cocos')).toBe(true);
    expect(isGameRuntimeCompatibleWithEngine('external-godot', 'godot')).toBe(true);
    expect(gameRuntimeOfEngine('cocos')).toBe('external-cocos');
    expect(gameRuntimeOfEngine('godot')).toBe('external-godot');
  });

  it('Cocos / Godot 工程可保存自身 runtime，不再伪装成其它运行器', () => {
    const cocos = normalizeGameManifest({
      id: 'gp_cocos_runtime',
      title: 'Cocos 游戏',
      runtime: 'external-cocos',
      engine: 'cocos',
      orientation: 'landscape',
    });
    expect(cocos.runtime).toBe('external-cocos');
    expect(cocos.engine).toBe('cocos');
    expect(cocos.targets.map((target) => target.id)).toContain('wechat-minigame');

    const godot = normalizeGameManifest({
      id: 'gp_godot_runtime',
      title: 'Godot 游戏',
      runtime: 'external-godot',
      orientation: 'landscape',
    });
    expect(godot.engine).toBe('godot');
    expect(godot.targets.map((target) => target.id)).toContain('steam-windows');
  });
});
