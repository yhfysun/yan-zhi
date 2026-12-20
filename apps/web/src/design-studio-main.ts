import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';
import DesignStudioWorkbench from '@yan-zhi/ui/views/DesignStudioWorkbench.vue';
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
const app = createApp(DesignStudioWorkbench, { liteAssets, standalone2d: true });
for (const [key, component] of Object.entries(Icons)) {
  app.component(key, component as any);
}
app.use(createPinia());
app.use(ElementPlus);
app.mount('#app');
