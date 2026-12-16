import { createMockAdBridge, type GameAdEvent, type GameAdPlacementConfig } from '@yan-zhi/shared';
import { GameStoreError, getGameProject } from './game-project-store.js';

export interface GameAdMockTestResult {
  projectId: string;
  targetId: string;
  ok: boolean;
  source: 'mock' | 'none';
  placements: GameAdPlacementConfig[];
  results: Array<{
    placementId: string;
    kind: string;
    shown: boolean;
    completed?: boolean;
    reason?: string;
  }>;
  events: GameAdEvent[];
  note: string;
}

/**
 * 用本地 Mock 运行目标广告位，不产生网络请求。
 * Steam 明确不提供平台广告桥；微信/支付宝需要先在目标配置里完成广告位。
 */
export async function testGameTargetAds(projectId: string, targetId: string): Promise<GameAdMockTestResult> {
  const project = getGameProject(projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
  if (targetId.startsWith('steam-')) {
    return {
      projectId,
      targetId,
      ok: true,
      source: 'none',
      placements: [],
      results: [],
      events: [],
      note: 'Steam 不使用统一广告桥；默认按买断、DLC 或 Steam 内购设计变现。',
    };
  }
  if (targetId !== 'wechat-minigame' && targetId !== 'alipay-minigame' && targetId !== 'web') {
    throw new GameStoreError('INVALID_INPUT', `目标 ${targetId} 不支持广告 Mock 测试`);
  }
  const target = project.targets.find((item) => item.id === targetId);
  const configured = (target?.profile.adPlacements || []).filter((item) =>
    item.enabled !== false && (item.adUnitId || item.adUnitIdRef),
  );
  const placements: GameAdPlacementConfig[] = configured.map((item) => ({
    id: String(item.adUnitId || item.adUnitIdRef),
    kind: item.kind,
    adUnitId: String(item.adUnitId || item.adUnitIdRef),
    enabled: true,
  }));
  if (!placements.length) {
    return {
      projectId,
      targetId,
      ok: false,
      source: 'none',
      placements: [],
      results: [],
      events: [],
      note: '尚未配置广告位。连接微信/支付宝账号并同步广告位后，再自动匹配到目标。',
    };
  }
  const bridge = createMockAdBridge(placements, { completeRewarded: true });
  const results: GameAdMockTestResult['results'] = [];
  for (const placement of placements) {
    if (placement.kind === 'rewarded') {
      const result = await bridge.showRewarded(placement.id);
      results.push({
        placementId: placement.id,
        kind: placement.kind,
        shown: result.shown,
        completed: result.completed,
        ...(result.reason ? { reason: result.reason } : {}),
      });
    } else if (placement.kind === 'interstitial') {
      const result = await bridge.showInterstitial(placement.id);
      results.push({
        placementId: placement.id,
        kind: placement.kind,
        shown: result.shown,
        ...(result.reason ? { reason: result.reason } : {}),
      });
    } else {
      const result = await bridge.showBanner(placement.id);
      result.close();
      results.push({
        placementId: placement.id,
        kind: placement.kind,
        shown: result.shown,
        ...(result.reason ? { reason: result.reason } : {}),
      });
    }
  }
  return {
    projectId,
    targetId,
    ok: results.every((item) => item.shown),
    source: 'mock',
    placements,
    results,
    events: bridge.getEvents(),
    note: '本地 Mock 测试只验证配置和 AdBridge 事件契约，不代表微信/支付宝线上广告已通过平台审核。',
  };
}
