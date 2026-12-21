import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';
import DesignStudioWorkbench from '@yan-zhi/ui/views/DesignStudioWorkbench.vue';
import { getToken, setToken } from '@yan-zhi/ui/api/client';
import { setPlatformAdapter } from '@yan-zhi/core/platform/types';
import 'element-plus/dist/index.css';
import '@yan-zhi/ui/styles/tokens.css';
import '@yan-zhi/ui/styles/motion.css';
import '@yan-zhi/ui/styles/overlay.css';
import '@yan-zhi/ui/styles/menu.css';
import '@yan-zhi/ui/styles/surface.css';
import '@yan-zhi/ui/styles/element-unify.css';
import './design-studio-main.css';
import { webAdapter } from './platform';

setPlatformAdapter({
  ...webAdapter,
  llmProxyBase: '/api/llm',
});

const params = new URLSearchParams(window.location.search);
const liteAssets = params.get('assets') !== 'full';

async function ensureDesignSession(): Promise<void> {
  const existing = getToken();
  if (existing) {
    try {
      const me = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${existing}` } });
      if (me.ok) return;
    } catch { /* 下面重新取访客身份 */ }
    setToken(null);
  }
  try {
    const response = await fetch('/api/auth/guest', { method: 'POST' });
    if (!response.ok) return;
    const payload = await response.json() as { token?: string };
    if (payload?.token) setToken(payload.token);
  } catch {
    // 访客身份获取失败时仍渲染本地编辑能力；联网 AI 能力会给出可读的登录/配置错误。
  }
}

void ensureDesignSession().finally(() => {
  const app = createApp(DesignStudioWorkbench, { liteAssets, standalone2d: true });
  for (const [key, component] of Object.entries(Icons)) {
    app.component(key, component as any);
  }
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount('#app');
});
