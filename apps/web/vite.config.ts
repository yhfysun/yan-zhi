import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

const PROD_API_PORT = 3001;
const DEV_API_PORT = 3002;
const configuredApiPort = Number(process.env.YANZHI_API_PORT);
const apiProxyPort = Number.isInteger(configuredApiPort) && configuredApiPort > 0 && configuredApiPort < 65536
  && configuredApiPort !== PROD_API_PORT
  ? configuredApiPort
  : DEV_API_PORT;

export default defineConfig({
  plugins: [
    // 关键：<webview> 是 Electron 提供的自定义元素（custom element），
    // 不在 HTML 标准标签集里，Vue 默认会尝试当组件解析 → "Failed to resolve component: webview"。
    // 注册到 isCustomElement 后编译器跳过它、走原生 createElement，渲染层才能拿到 Electron 提供的 webview 实例。
    vue({
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag === 'webview',
        },
      },
    }),
  ],
  resolve: {
    extensions: ['.ts', '.mjs', '.js', '.vue', '.json'],
    alias: [
      // three 收口到唯一物理实例（packages/ui 下）。不能用 resolve.dedupe：它强制从 apps
      // 根解析而 three 只装在 packages/ui → Rollup failed to resolve。^three$ 精确匹配裸
      // 导入，避免字符串前缀劫持 three/addons/*（真身在 examples/jsm）。
      { find: /^three$/, replacement: resolve(__dirname, '../../packages/ui/node_modules/three') },
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, '../../packages/ui/src') },
      { find: /^@yan-zhi\/core$/, replacement: resolve(__dirname, '../../packages/core/src/browser.ts') },
      { find: '@yan-zhi/core', replacement: resolve(__dirname, '../../packages/core/src') },
      { find: '@yan-zhi/shared', replacement: resolve(__dirname, '../../packages/shared/src') },
    ],
  },
  // workspace 包为源码软链：排除预打包，使改 packages/* 源码后前端实时热更。
  // three 必须在 resolve 层去重：workspace 源码软链 + 预打包排除会产生两份 THREE 实例
  optimizeDeps: {
    exclude: ['@yan-zhi/ui', '@yan-zhi/core', '@yan-zhi/shared'],
    include: ['three'],
  },
  server: {
    port: 5173,
    // /api 代理目标固定走 dev 端口 3002，不得落到正式版 3001。
    proxy: {
      '/api': {
        // ★★ 必须用 127.0.0.1 而不是 localhost（2026-10-07 实测踩到）：
        //   Node 18+ 的 DNS 解析顺序会把 localhost 优先解析到 **::1**，而本机
        //   IPv6 是黑洞（curl -6 直接失败）→ 代理报 `AggregateError [ECONNREFUSED]`
        //   → 前端所有 /api 请求 500，但**直连 127.0.0.1:3001 完全正常**。
        //   症状极具误导性："后端明明起了，界面却全加载不出来"。
        target: `http://127.0.0.1:${apiProxyPort}`,
        changeOrigin: true,
        // 运维控制台的交互终端走 WebSocket（/api/plugin/ops-shell/term/ws）：
        // 不开这一项，dev 下 upgrade 请求不会被转发，前端只能回退到 SSE 通道。
        ws: true,
      },
    },
  },
  // 生产构建加固：不输出 sourcemap、去掉注释与 debugger。
  esbuild: {
    legalComments: 'none',
    drop: ['debugger'],
  },
  build: {
    sourcemap: false,
  },
});
