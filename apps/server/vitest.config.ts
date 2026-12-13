import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    extensions: ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.cjs', '.json'],
    // core/db/schema.ts 从 @yan-zhi/shared/page-agent 子路径取页面指令 DDL；
    // TS 侧由 tsconfig paths 解析，vitest 的 vite resolver 需要显式 alias，
    // 否则任何 import 到 core 的测试都在收集阶段报 Failed to load url。
    alias: {
      '@yan-zhi/shared/page-agent': path.resolve(__dirname, '../../packages/shared/src/page-agent.ts'),
      // 通用子路径（@yan-zhi/shared/code-video 等）：与 tsconfig.base.json 的 paths 对齐，
      // 放在精确项之后，不覆盖 page-agent 特例。
      '@yan-zhi/shared': path.resolve(__dirname, '../../packages/shared/src'),
    },
  },
  // ★ 依赖/SSR 缓存固定到项目内 tmp/（2026-10-16）。
  //   默认 vitest 会把缓存写到系统临时目录（%TEMP%\<随机>\ssr\...）；
  //   本机沙箱对该路径只有读权限 ⇒ 写缓存 EPERM，**正在 transform 的测试文件被静默丢掉**，
  //   表现为「同一份代码每次跑出不同文件数」（164/163/165 files），极易误判成回归。
  //   显式指定后 EPERM 归零，全量 165 files / 2611 passed 稳定复现。
  cacheDir: './tmp/vitest-cache',
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // 全量并行时会同时跑 ffmpeg、SQLite、Git 与 SFTP 实跑；纯读取型测试在这种
    // CPU/IO 竞争下可能超过 15s。CI 2 核 runner 更慢：memory 系列（embedding 批处理）
    // 与 code-video 真实渲染 e2e 在 30s 下被误判超时（本机单跑全绿），放宽到 180s。
    testTimeout: 180000,
    // 全量并行时会在 beforeAll 里启动本地 Git/SFTP/数据库等真实依赖；
    // 10s 默认 hook 超时会在机器负载高时误报，测试本身并未卡死。
    hookTimeout: 300000,
    // ★ 全局环境隔离：给未显式设 DATA_DIR 的测试兜一个临时目录。
    //   没有它的话，任何 import 到 src/db.js 的测试（db.ts 顶层就 mkdir + 建库）
    //   都会在**源码目录** apps/server/ 里建 data.db —— 实测正是它污染了 dev 的真实库
    //   （2026-10-08 该库 B 树损坏 → 会话接口 500）。详见 setup 文件注释。
    setupFiles: ['./test/setup-env-isolation.ts'],
  },
});
