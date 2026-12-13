import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    // 让 .ts 优先于 .js，避免误解析到 src 下残留的 tsc 编译产物（.js）
    extensions: ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.cjs', '.json'],
    // 跨包子路径导入（@yan-zhi/shared/page-agent 等）：TS 侧由 tsconfig paths 解析，
    // vitest 的 vite resolver 拿不到 ⇒ import 到 core/db/schema.ts 的测试在收集阶段
    // 就 Failed to load url。与 apps/server/vitest.config.ts 同口径。
    alias: {
      '@yan-zhi/shared/page-agent': path.resolve(__dirname, '../../packages/shared/src/page-agent.ts'),
      '@yan-zhi/shared/*': path.resolve(__dirname, '../../packages/shared/src/*'),
      '@yan-zhi/shared': path.resolve(__dirname, '../../packages/shared/src'),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/tool/builtin/*.ts'],
      reporter: ['text', 'json', 'html'],
      reportsDirectory: 'coverage',
    },
  },
});
