/**
 * 言智微信小程序壳（web-view 套壳 H5）。
 *
 * ★ 本工程**不含任何业务逻辑**，只有一个 <web-view> 指向已部署的 H5。
 *   原因：小程序运行时不能内嵌 Node 后端，而言智的全部能力都在后端
 *   （对话 / 智能体 / 工具 / 插件宿主）。所以小程序 = 公网后端 + H5 前端。
 *
 * ★ 部署前置（缺任一条 <web-view> 直接白屏，微信不做降级）：
 *   1) 小程序主体必须是**企业**（个人主体不支持 web-view 业务域名）；
 *   2) 域名已完成 **ICP 备案**且为 HTTPS；
 *   3) 域名已在小程序后台「开发 → 开发管理 → 开发设置 → 业务域名」里配置；
 *   4) 后端用 scripts/package-server-linux.cjs 出包，nginx 反代 /api 到后端端口。
 *
 * 详细步骤见同目录 README.md。
 */
App({
  onLaunch() {
    // 壳本身没有状态；H5 在 web-view 内自行完成登录与初始化。
    console.log('[miniprogram] 言智壳已启动');
  },
  onShow() {
    // 从后台回到前台时不需要额外动作：web-view 内的 H5 自己恢复。
  },
  onError(err) {
    console.error('[miniprogram] 壳异常:', err);
  },
  globalData: {},
});
