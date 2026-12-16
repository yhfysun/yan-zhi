/**
 * 引擎/平台无关的广告桥接契约。
 *
 * 这里只封装平台官方广告组件，不假装存在一套可跨微信、支付宝、Steam 通用的第三方 SDK。
 * 本地预览使用 deterministic mock；Steam 默认买断/DLC，不进入广告桥。
 */
export type GameAdSource = 'wechat' | 'alipay' | 'mock' | 'custom';
export type GameAdPlacementKind = 'rewarded' | 'interstitial' | 'banner';

export interface GameAdPlacementConfig {
  id: string;
  kind: GameAdPlacementKind;
  adUnitId: string;
  enabled?: boolean;
}

export interface GameAdRewardedResult {
  shown: boolean;
  completed: boolean;
  source: GameAdSource;
  reason?: string;
}

export interface GameAdShownResult {
  shown: boolean;
  source: GameAdSource;
  reason?: string;
}

export interface GameAdEvent {
  placementId: string;
  kind: GameAdPlacementKind;
  phase: 'request' | 'shown' | 'completed' | 'closed' | 'failed' | 'blocked';
  source: GameAdSource;
  at: number;
  error?: string;
}

export interface GameAdBridge {
  readonly source: GameAdSource;
  showRewarded(placementId: string): Promise<GameAdRewardedResult>;
  showInterstitial(placementId: string): Promise<GameAdShownResult>;
  showBanner(placementId: string): Promise<GameAdShownResult & { close: () => void }>;
  getEvents(): GameAdEvent[];
}

export interface MockAdBridgeOptions {
  completeRewarded?: boolean;
  failPlacementIds?: string[];
  maxEvents?: number;
}

function resolvePlacement(
  placements: ReadonlyMap<string, GameAdPlacementConfig>,
  placementId: string,
  kinds: GameAdPlacementKind[],
): GameAdPlacementConfig | undefined {
  const placement = placements.get(placementId);
  if (!placement || placement.enabled === false) return undefined;
  return kinds.includes(placement.kind) ? placement : undefined;
}

/** 本地/无头试玩使用：不产生网络请求，结果可复现，事件可被证据链读取。 */
export function createMockAdBridge(
  inputPlacements: GameAdPlacementConfig[],
  options: MockAdBridgeOptions = {},
): GameAdBridge {
  const placements = new Map(inputPlacements.map((item) => [item.id, { ...item }]));
  const events: GameAdEvent[] = [];
  const failSet = new Set(options.failPlacementIds || []);
  const maxEvents = Math.max(10, options.maxEvents ?? 200);
  const push = (event: Omit<GameAdEvent, 'at' | 'source'>) => {
    events.push({ ...event, source: 'mock', at: Date.now() });
    if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
  };

  return {
    source: 'mock',
    async showRewarded(placementId) {
      const placement = resolvePlacement(placements, placementId, ['rewarded']);
      push({ placementId, kind: 'rewarded', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, completed: false, source: 'mock', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (failSet.has(placementId)) {
        push({ placementId, kind: 'rewarded', phase: 'failed', error: 'MOCK_AD_FAILURE' });
        return { shown: false, completed: false, source: 'mock', reason: 'MOCK_AD_FAILURE' };
      }
      const completed = options.completeRewarded !== false;
      push({ placementId, kind: 'rewarded', phase: 'shown' });
      push({ placementId, kind: 'rewarded', phase: 'closed' });
      if (completed) push({ placementId, kind: 'rewarded', phase: 'completed' });
      return { shown: true, completed, source: 'mock' };
    },
    async showInterstitial(placementId) {
      const placement = resolvePlacement(placements, placementId, ['interstitial']);
      push({ placementId, kind: 'interstitial', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'mock', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (failSet.has(placementId)) {
        push({ placementId, kind: 'interstitial', phase: 'failed', error: 'MOCK_AD_FAILURE' });
        return { shown: false, source: 'mock', reason: 'MOCK_AD_FAILURE' };
      }
      push({ placementId, kind: 'interstitial', phase: 'shown' });
      push({ placementId, kind: 'interstitial', phase: 'closed' });
      return { shown: true, source: 'mock' };
    },
    async showBanner(placementId) {
      const placement = resolvePlacement(placements, placementId, ['banner']);
      push({ placementId, kind: 'banner', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'mock', reason: 'PLACEMENT_NOT_AVAILABLE', close: () => {} };
      if (failSet.has(placementId)) {
        push({ placementId, kind: 'banner', phase: 'failed', error: 'MOCK_AD_FAILURE' });
        return { shown: false, source: 'mock', reason: 'MOCK_AD_FAILURE', close: () => {} };
      }
      push({ placementId, kind: 'banner', phase: 'shown' });
      return {
        shown: true,
        source: 'mock',
        close: () => push({ placementId, kind: 'banner', phase: 'closed' }),
      };
    },
    getEvents: () => events.slice(),
  };
}

type RuntimeApi = Record<string, (...args: any[]) => any>;

function toErrorText(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error || 'AD_FAILED');
}

function attachPromise<T>(value: Promise<T> | T | undefined): Promise<T> {
  return Promise.resolve(value as T | Promise<T>);
}

function bindWechatRewardedClose(ad: any): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const onClose = (result?: { isEnded?: boolean }) => {
      if (settled) return;
      settled = true;
      try { ad.offClose?.(onClose); } catch { /* runtime 无 offClose 时忽略 */ }
      resolve(result?.isEnded !== false);
    };
    const onError = (error: unknown) => {
      if (settled) return;
      settled = true;
      try { ad.offError?.(onError); } catch { /* ignore */ }
      resolve(false);
    };
    ad.onClose?.(onClose);
    ad.onError?.(onError);
  });
}

/** 微信小游戏官方广告组件适配器（wx.createRewardedVideoAd / createInterstitialAd / createBannerAd）。 */
export function createWechatAdBridge(
  wx: RuntimeApi,
  inputPlacements: GameAdPlacementConfig[],
): GameAdBridge {
  const placements = new Map(inputPlacements.map((item) => [item.id, { ...item }]));
  const events: GameAdEvent[] = [];
  const push = (event: Omit<GameAdEvent, 'at' | 'source'>) => {
    events.push({ ...event, source: 'wechat', at: Date.now() });
    if (events.length > 300) events.splice(0, events.length - 300);
  };

  return {
    source: 'wechat',
    async showRewarded(placementId) {
      const placement = resolvePlacement(placements, placementId, ['rewarded']);
      push({ placementId, kind: 'rewarded', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, completed: false, source: 'wechat', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (typeof wx.createRewardedVideoAd !== 'function') {
        push({ placementId, kind: 'rewarded', phase: 'failed', error: 'WX_REWARDED_API_MISSING' });
        return { shown: false, completed: false, source: 'wechat', reason: 'WX_REWARDED_API_MISSING' };
      }
      try {
        const ad = wx.createRewardedVideoAd({ adUnitId: placement.adUnitId });
        const closed = bindWechatRewardedClose(ad);
        try {
          await attachPromise(ad.show());
        } catch {
          await attachPromise(ad.load?.());
          await attachPromise(ad.show());
        }
        push({ placementId, kind: 'rewarded', phase: 'shown' });
        const completed = await closed;
        push({ placementId, kind: 'rewarded', phase: 'closed' });
        if (completed) push({ placementId, kind: 'rewarded', phase: 'completed' });
        return { shown: true, completed, source: 'wechat' };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'rewarded', phase: 'failed', error: message });
        return { shown: false, completed: false, source: 'wechat', reason: message };
      }
    },
    async showInterstitial(placementId) {
      const placement = resolvePlacement(placements, placementId, ['interstitial']);
      push({ placementId, kind: 'interstitial', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'wechat', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (typeof wx.createInterstitialAd !== 'function') {
        push({ placementId, kind: 'interstitial', phase: 'failed', error: 'WX_INTERSTITIAL_API_MISSING' });
        return { shown: false, source: 'wechat', reason: 'WX_INTERSTITIAL_API_MISSING' };
      }
      try {
        const ad = wx.createInterstitialAd({ adUnitId: placement.adUnitId });
        await attachPromise(ad.show());
        push({ placementId, kind: 'interstitial', phase: 'shown' });
        push({ placementId, kind: 'interstitial', phase: 'closed' });
        return { shown: true, source: 'wechat' };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'interstitial', phase: 'failed', error: message });
        return { shown: false, source: 'wechat', reason: message };
      }
    },
    async showBanner(placementId) {
      const placement = resolvePlacement(placements, placementId, ['banner']);
      push({ placementId, kind: 'banner', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'wechat', reason: 'PLACEMENT_NOT_AVAILABLE', close: () => {} };
      if (typeof wx.createBannerAd !== 'function') {
        push({ placementId, kind: 'banner', phase: 'failed', error: 'WX_BANNER_API_MISSING' });
        return { shown: false, source: 'wechat', reason: 'WX_BANNER_API_MISSING', close: () => {} };
      }
      try {
        const ad = wx.createBannerAd({ adUnitId: placement.adUnitId });
        await attachPromise(ad.show());
        push({ placementId, kind: 'banner', phase: 'shown' });
        return {
          shown: true,
          source: 'wechat',
          close: () => {
            try { ad.destroy?.(); } catch { /* ignore */ }
            push({ placementId, kind: 'banner', phase: 'closed' });
          },
        };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'banner', phase: 'failed', error: message });
        return { shown: false, source: 'wechat', reason: message, close: () => {} };
      }
    },
    getEvents: () => events.slice(),
  };
}

/**
 * 支付宝小游戏广告适配器。
 * 支付宝不同基座版本的回调风格有差异：同时兼容 Promise 返回与 onClose/onError 注册。
 * 缺少官方 API 时返回明确原因，不静默假装展示。
 */
export function createAlipayAdBridge(
  my: RuntimeApi,
  inputPlacements: GameAdPlacementConfig[],
): GameAdBridge {
  const placements = new Map(inputPlacements.map((item) => [item.id, { ...item }]));
  const events: GameAdEvent[] = [];
  const push = (event: Omit<GameAdEvent, 'at' | 'source'>) => {
    events.push({ ...event, source: 'alipay', at: Date.now() });
    if (events.length > 300) events.splice(0, events.length - 300);
  };

  return {
    source: 'alipay',
    async showRewarded(placementId) {
      const placement = resolvePlacement(placements, placementId, ['rewarded']);
      push({ placementId, kind: 'rewarded', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, completed: false, source: 'alipay', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (typeof my.createRewardedAd !== 'function') {
        push({ placementId, kind: 'rewarded', phase: 'failed', error: 'ALIPAY_REWARDED_API_MISSING' });
        return { shown: false, completed: false, source: 'alipay', reason: 'ALIPAY_REWARDED_API_MISSING' };
      }
      try {
        let completed = false;
        const ad = await attachPromise(my.createRewardedAd({
          adUnitId: placement.adUnitId,
          onClose: (result?: { isEnded?: boolean }) => { completed = result?.isEnded !== false; },
          onError: () => { completed = false; },
        }));
        const result = await attachPromise(ad?.show?.());
        if (typeof result === 'object' && result && 'completed' in result) {
          completed = !!(result as { completed?: boolean }).completed;
        } else if (typeof result === 'object' && result && 'isEnded' in result) {
          completed = (result as { isEnded?: boolean }).isEnded !== false;
        } else if (typeof result === 'boolean') {
          completed = result;
        }
        push({ placementId, kind: 'rewarded', phase: 'shown' });
        push({ placementId, kind: 'rewarded', phase: 'closed' });
        if (completed) push({ placementId, kind: 'rewarded', phase: 'completed' });
        return { shown: true, completed, source: 'alipay' };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'rewarded', phase: 'failed', error: message });
        return { shown: false, completed: false, source: 'alipay', reason: message };
      }
    },
    async showInterstitial(placementId) {
      const placement = resolvePlacement(placements, placementId, ['interstitial']);
      push({ placementId, kind: 'interstitial', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'alipay', reason: 'PLACEMENT_NOT_AVAILABLE' };
      if (typeof my.createInterstitialAd !== 'function') {
        push({ placementId, kind: 'interstitial', phase: 'failed', error: 'ALIPAY_INTERSTITIAL_API_MISSING' });
        return { shown: false, source: 'alipay', reason: 'ALIPAY_INTERSTITIAL_API_MISSING' };
      }
      try {
        const ad = await attachPromise(my.createInterstitialAd({ adUnitId: placement.adUnitId }));
        await attachPromise(ad?.show?.());
        push({ placementId, kind: 'interstitial', phase: 'shown' });
        push({ placementId, kind: 'interstitial', phase: 'closed' });
        return { shown: true, source: 'alipay' };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'interstitial', phase: 'failed', error: message });
        return { shown: false, source: 'alipay', reason: message };
      }
    },
    async showBanner(placementId) {
      const placement = resolvePlacement(placements, placementId, ['banner']);
      push({ placementId, kind: 'banner', phase: placement ? 'request' : 'blocked' });
      if (!placement) return { shown: false, source: 'alipay', reason: 'PLACEMENT_NOT_AVAILABLE', close: () => {} };
      if (typeof my.createBannerAd !== 'function') {
        push({ placementId, kind: 'banner', phase: 'failed', error: 'ALIPAY_BANNER_API_MISSING' });
        return { shown: false, source: 'alipay', reason: 'ALIPAY_BANNER_API_MISSING', close: () => {} };
      }
      try {
        const ad = await attachPromise(my.createBannerAd({ adUnitId: placement.adUnitId }));
        await attachPromise(ad?.show?.());
        push({ placementId, kind: 'banner', phase: 'shown' });
        return {
          shown: true,
          source: 'alipay',
          close: () => {
            try { ad?.destroy?.(); } catch { /* ignore */ }
            push({ placementId, kind: 'banner', phase: 'closed' });
          },
        };
      } catch (error) {
        const message = toErrorText(error);
        push({ placementId, kind: 'banner', phase: 'failed', error: message });
        return { shown: false, source: 'alipay', reason: message, close: () => {} };
      }
    },
    getEvents: () => events.slice(),
  };
}
