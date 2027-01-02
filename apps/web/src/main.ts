// Web 端入口
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import * as Icons from '@element-plus/icons-vue';
import App from './App.vue';
import router from '@yan-zhi/ui/router';
import { initPluginHostBridge } from '@yan-zhi/ui/plugin-host-bridge';
import { API_BASE } from '@yan-zhi/ui/api/client';
import { installTransportEncryption } from '@yan-zhi/ui/api/transport-crypto';
import { setPlatformAdapter } from '@yan-zhi/core/platform/types';
import { initSchema } from '@yan-zhi/core/db/schema';
import { webAdapter } from './platform';

const log = (...args: unknown[]) => console.log('[Web]', ...args);
const logErr = (...args: unknown[]) => console.error('[Web]', ...args);
const mobileShellPreview = import.meta.env.DEV
  && new URLSearchParams(window.location.search).get('shell') === 'mobile';

log('Web 端启动中...');
log('平台适配器:', webAdapter.platform);

// 注入 Web 平台适配器（LLM 请求走后端代理，避免 CORS 且隐藏 API Key）
setPlatformAdapter({
  ...webAdapter,
  platform: mobileShellPreview ? 'mobile' : webAdapter.platform,
  llmProxyBase: '/api/llm',
});
log('平台适配器已注入');

// 接口参数传输加密：在首个业务请求前装好全局 fetch 信封层（WebCrypto 不支持时自动跳过）
installTransportEncryption({ apiBase: API_BASE });

// 插件前端 bundle 依赖宿主桥提供共享依赖；必须在挂载/同步插件路由前就绪。
initPluginHostBridge();
log('插件宿主桥已挂载');

// 初始化数据库
initSchema((sql) => webAdapter.db.exec(sql))
  .then(() => {
    log('数据库 schema 初始化完成');
    const app = createApp(App);
    for (const [key, comp] of Object.entries(Icons)) {
      app.component(key, comp as any);
    }
    app.use(createPinia());
    app.use(router);
    app.use(ElementPlus);
    app.mount('#app');
    log('Vue 应用已挂载');
  })
  .catch((err) => {
    logErr('数据库初始化失败:', err);
    const app = createApp(App);
    for (const [key, comp] of Object.entries(Icons)) {
      app.component(key, comp as any);
    }
    app.use(createPinia());
    app.use(router);
    app.use(ElementPlus);
    app.mount('#app');
    logErr('Vue 应用已降级挂载（数据库不可用）');
  });
