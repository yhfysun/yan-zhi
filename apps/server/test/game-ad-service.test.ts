import { afterEach, describe, expect, it } from 'vitest';
import { testGameTargetAds } from '../src/services/game-ad-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { patchGameProjectTarget } from '../src/services/game-target-service.js';

const projectIds: string[] = [];
afterEach(() => {
  for (const id of projectIds.splice(0)) deleteGameProject(id);
});

describe('目标广告 Mock 测试', () => {
  it('微信目标按已配置广告位运行 AdBridge Mock 并产出确定性事件', async () => {
    const project = createGameProject({ title: '广告 Mock', runtime: 'external-cocos', engine: 'cocos', userId: 'guest' });
    projectIds.push(project.id);
    patchGameProjectTarget(project.id, 'wechat-minigame', {
      status: 'configured',
      profile: {
        appId: 'wx-ad-test',
        adPlacements: [
          { kind: 'rewarded', adUnitId: 'ad-reward-1', enabled: true },
          { kind: 'interstitial', adUnitId: 'ad-inter-1', enabled: true },
        ],
      },
    });
    const result = await testGameTargetAds(project.id, 'wechat-minigame');
    expect(result.ok).toBe(true);
    expect(result.source).toBe('mock');
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toMatchObject({ kind: 'rewarded', shown: true, completed: true });
    expect(result.events.some((event) => event.phase === 'completed')).toBe(true);
    expect(result.note).toContain('不代表');
  });

  it('未配置广告位返回 ok=false；Steam 明确不走广告桥', async () => {
    const project = createGameProject({ title: '广告边界', runtime: 'external-godot', engine: 'godot', userId: 'guest' });
    projectIds.push(project.id);
    const empty = await testGameTargetAds(project.id, 'web');
    expect(empty.ok).toBe(false);
    const steam = await testGameTargetAds(project.id, 'steam-windows');
    expect(steam.source).toBe('none');
    expect(steam.note).toContain('不使用统一广告桥');
  });
});
