import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

/**
 * 轻量壳专用构建。
 *
 * 主工作台与所有设计素材、模型、贴图都从远程后端按需加载，不进入安装包。
 * 这里只保留远控采集窗和“远控中”悬浮卡片这两个必须离线可用的隐藏辅助页。
 */
export default defineConfig({
  root: __dirname,
  plugins: [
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
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, '../../packages/ui/src') },
      { find: /^@yan-zhi\/core$/, replacement: resolve(__dirname, '../../packages/core/src/browser.ts') },
      { find: '@yan-zhi/core', replacement: resolve(__dirname, '../../packages/core/src') },
      { find: '@yan-zhi/shared', replacement: resolve(__dirname, '../../packages/shared/src') },
    ],
  },
  base: './',
  publicDir: false,
  esbuild: {
    legalComments: 'none',
    drop: ['debugger'],
  },
  build: {
    target: 'es2022',
    outDir: resolve(__dirname, 'shell-dist'),
    emptyOutDir: true,
    sourcemap: false,
    manifest: false,
    rollupOptions: {
      input: {
        capture: resolve(__dirname, 'capture.html'),
        'rc-card': resolve(__dirname, 'rc-card.html'),
      },
    },
  },
});
