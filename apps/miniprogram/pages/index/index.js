/**
 * 言智小程序壳首页：全屏 web-view。
 *
 * src 来自 ../../config.js（由 scripts/build-web-slim.cjs --mp-url=... 生成）。
 * 未生成时给出明确的降级提示，而不是白屏 —— 白屏在真机上无法定位原因。
 */
import { WEB_VIEW_SRC, BASE_URL } from '../../config.js';

Page({
  data: {
    src: WEB_VIEW_SRC,
    error: '',
  },

  onLoad() {
    if (!BASE_URL || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(BASE_URL)) {
      this.setData({
        error:
          '小程序壳尚未配置公网地址。请先执行：\n'
          + 'node scripts/build-web-slim.cjs --modes=<模式> --mp-url=https://<已备案域名>',
      });
    }
  },

  /** H5 通过 wx.miniProgram.postMessage 回传的消息（分享卡片等）。 */
  onMessage(e) {
    console.log('[miniprogram] 收到 H5 消息:', e && e.detail && e.detail.data);
  },

  /** web-view 加载失败（域名未配置 / 未备案 / 后端不可达）。 */
  onError(e) {
    console.error('[miniprogram] web-view 加载失败:', e && e.detail);
    this.setData({
      error: '页面加载失败：请确认域名已备案、已在小程序后台配置业务域名，且后端可访问。',
    });
  },
});
