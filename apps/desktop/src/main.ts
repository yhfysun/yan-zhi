// 桌面端入口（Electron）
import { createApp, type Component } from 'vue';
import { createPinia } from 'pinia';

console.log('[desktop] Electron 桌面端启动中...');
console.log('[desktop] 平台适配器: desktop');
const nativeApiBase = String((window as any).electronAPI?.apiBase || '/api');
console.log(`[desktop] 后端基址: ${nativeApiBase}`);
console.log(`[desktop] 实例: ${(window as any).electronAPI?.isDevInstance ? '开发' : '生产'}`);

// 首屏就绪信号：主进程收到后才 show 主窗并销毁 splash。
// 必须等 Vue 真正 mount —— dev 下 vite 重跑依赖预构建时，窗口会先以背景色（近黑）亮出来，
// 提前放行就是用户实报的「脚本启动黑屏」。
const notifyUiReady = () => {
  try { (window as any).electronAPI?.notifyUiReady?.(); } catch { /* 非桌面端忽略 */ }
};

let rootComponent: Component | null = null;

// 注入桌面平台适配器（LLM 请求走后端代理，避免 CORS 且隐藏 API Key）
// ★ 基址随实例（生产 3001 / 开发 3002）—— 由 preload 下发，不写死。
// ★ 轻量壳（无本机后端）：必须跟随生效后端地址（登录页手填 > 打包内置 server-base.json），
//   否则 LLM 代理仍打 127.0.0.1，壳包只能聊天界面打不开模型。
const effectiveApiBase = (): string => {
  try {
    const saved = (localStorage.getItem('yz_server_base') || '').trim().replace(/\/+$/, '');
    if (saved) return `${saved}/api`;
  } catch { /* localStorage 不可用则走默认 */ }
  const baked = String((window as any).electronAPI?.serverBase || '').replace(/\/+$/, '');
  return baked ? `${baked}/api` : nativeApiBase;
};

async function mountApp(): Promise<void> {
  const [
    { default: ElementPlus },
    Icons,
    { default: router },
    { initPluginHostBridge },
    { setPlatformAdapter },
    { initSchema, seedBuiltinSkills, seedBuiltinPageCommands },
    { registerDesktopM1NfcDriver },
    { desktopAdapter },
    transportCrypto,
    clientApi,
    appModule,
  ] = await Promise.all([
    import('element-plus'),
    import('@element-plus/icons-vue'),
    import('@yan-zhi/ui/router'),
    import('@yan-zhi/ui/plugin-host-bridge'),
    import('@yan-zhi/core/platform/types'),
    import('@yan-zhi/core/db/schema'),
    import('./m1-nfc-desktop'),
    import('./platform'),
    import('@yan-zhi/ui/api/transport-crypto'),
    import('@yan-zhi/ui/api/client'),
    import('./App.vue'),
    import('element-plus/dist/index.css'),
  ]);
  const Root = appModule.default;
  rootComponent = Root;

  setPlatformAdapter({ ...desktopAdapter, llmProxyBase: `${effectiveApiBase()}/llm` });
  console.log('[desktop] 平台适配器已注入');
  transportCrypto.installTransportEncryption({ apiBase: clientApi.API_BASE });
  console.log('[desktop] 接口参数传输加密层已安装');

  // M1 NFC 真机驱动：桌面无内置射频，只有主进程接了读卡器（electronAPI.m1Nfc）才会注册。
  registerDesktopM1NfcDriver();

  // 插件宿主桥（mode-pluginization）：任何插件前端装载之前必须挂好 window.__YZ_HOST__。
  initPluginHostBridge();
  console.log('[desktop] 插件宿主桥已挂载');

  if (!isRemoteGuestEntry()) {
    try {
      await initSchema((sql) => desktopAdapter.db.exec(sql));
      await seedBuiltinSkills((sql, params) => desktopAdapter.db.exec(sql, params));
      await seedBuiltinPageCommands((sql, params) => desktopAdapter.db.exec(sql, params));
      console.log('[desktop] 数据库 schema 初始化完成');
    } catch (err) {
      console.error(`[desktop] 数据库初始化失败: ${String(err)}`);
    }
  }

  const app = createApp(Root);
  for (const [key, comp] of Object.entries(Icons)) {
    app.component(key, comp as any);
  }
  app.use(createPinia());
  app.use(router);
  app.use(ElementPlus);
  app.mount('#app');
  console.log('[desktop] Vue 应用已挂载');
  notifyUiReady();
}

/** 普通浏览器打开壳的本机 `/remote`：没有 Electron preload，也没有桌面数据库。 */
function isRemoteGuestEntry(): boolean {
  try {
    const pathname = location.pathname.replace(/\/+$/, '');
    const hash = location.hash || '';
    return pathname === '/remote' || hash.startsWith('#/remote');
  } catch {
    return false;
  }
}

void mountApp();
