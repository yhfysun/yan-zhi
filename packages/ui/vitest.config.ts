import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    // ★ 跨包子路径导入（@yan-zhi/core/platform/types、@yan-zhi/shared/page-agent 等）
    //   TS 侧由 tsconfig paths 解析，vitest 的 vite resolver 拿不到 ⇒ 一批 mount 测试
    //   在收集阶段就 Failed to resolve import（LearningV2 等）。用正则统一映射到源码。
    alias: [
      { find: /^@yan-zhi\/core\/(.+)$/, replacement: resolve(__dirname, '../core/src/$1') },
      { find: /^@yan-zhi\/shared\/(.+)$/, replacement: resolve(__dirname, '../shared/src/$1') },
      { find: /^@yan-zhi\/ui\/(.+)$/, replacement: resolve(__dirname, 'src/$1') },
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, 'src') },
    ],
    // 让 .ts 优先于 .js，避免误解析到 dist 下残留的 tsc 编译产物
    extensions: ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.cjs', '.json'],
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    // jsdom 用例的前置补丁（matchMedia 等浏览器 API），node 环境自动跳过
    setupFiles: ['./test-setup.ts'],
  },
});
