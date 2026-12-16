import { describe, expect, it } from 'vitest';
import {
  createAlipayAdBridge,
  createMockAdBridge,
  createWechatAdBridge,
} from './ad-bridge';

const PLACEMENTS = [
  { id: 'reward', kind: 'rewarded' as const, adUnitId: 'adunit-reward' },
  { id: 'inter', kind: 'interstitial' as const, adUnitId: 'adunit-inter' },
];

describe('游戏 AdBridge', () => {
  it('本地 Mock 可复现记录请求、展示、关闭与完成事件，不产生真实网络请求', async () => {
    const bridge = createMockAdBridge(PLACEMENTS);
    const result = await bridge.showRewarded('reward');
    expect(result).toEqual({ shown: true, completed: true, source: 'mock' });
    expect(bridge.getEvents().map((item) => item.phase)).toEqual(['request', 'shown', 'closed', 'completed']);

    const missing = await bridge.showInterstitial('missing');
    expect(missing).toMatchObject({ shown: false, source: 'mock', reason: 'PLACEMENT_NOT_AVAILABLE' });
  });

  it('微信适配器调用 wx.createRewardedVideoAd 并以 onClose.isEnded 判定奖励', async () => {
    let closeHandler: ((value: { isEnded: boolean }) => void) | undefined;
    const wx = {
      createRewardedVideoAd: () => ({
        onClose(handler: (value: { isEnded: boolean }) => void) { closeHandler = handler; },
        offClose() {},
        onError() {},
        offError() {},
        show: () => {
          queueMicrotask(() => closeHandler?.({ isEnded: true }));
          return Promise.resolve();
        },
      }),
    };
    const bridge = createWechatAdBridge(wx, PLACEMENTS);
    const result = await bridge.showRewarded('reward');
    expect(result).toEqual({ shown: true, completed: true, source: 'wechat' });
    expect(bridge.getEvents().some((item) => item.phase === 'completed')).toBe(true);
  });

  it('支付宝适配器使用 my.createRewardedAd；缺少官方 API 时明确失败', async () => {
    const my = {
      createRewardedAd: ({ onClose }: { onClose?: (value: { isEnded: boolean }) => void }) => ({
        show: () => {
          onClose?.({ isEnded: false });
          return Promise.resolve();
        },
      }),
    };
    const bridge = createAlipayAdBridge(my, PLACEMENTS);
    expect(await bridge.showRewarded('reward')).toEqual({ shown: true, completed: false, source: 'alipay' });
    const unavailable = createAlipayAdBridge({}, PLACEMENTS);
    expect(await unavailable.showRewarded('reward')).toMatchObject({
      shown: false,
      source: 'alipay',
      reason: 'ALIPAY_REWARDED_API_MISSING',
    });
  });
});
