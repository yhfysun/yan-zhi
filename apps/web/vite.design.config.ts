import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

/** 智造设计独立入口：不挂主应用路由、登录页和外壳。 */
export default defineConfig({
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
      { find: /^three$/, replacement: resolve(__dirname, '../../packages/ui/node_modules/three') },
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, '../../packages/ui/src') },
      { find: /^@yan-zhi\/core$/, replacement: resolve(__dirname, '../../packages/core/src/browser.ts') },
      { find: '@yan-zhi/core', replacement: resolve(__dirname, '../../packages/core/src') },
      { find: '@yan-zhi/shared', replacement: resolve(__dirname, '../../packages/shared/src') },
    ],
  },
  optimizeDeps: {
    exclude: ['@yan-zhi/ui', '@yan-zhi/core', '@yan-zhi/shared'],
    include: ['three'],
  },
  base: '/design/',
  publicDir: resolve(__dirname, 'public'),
  esbuild: {
    legalComments: 'none',
    drop: ['debugger'],
  },
  build: {
    outDir: 'dist-design',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: resolve(__dirname, 'design-studio.html'),
    },
  },
});
