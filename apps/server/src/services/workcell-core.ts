/**
 * Workcell 核心的 Node 端唯一入口（2026-12-05）
 *
 * ★ 为什么不从 '@yan-zhi/core' 包根导入：
 *   workcell-core.ts 顶层依赖 node:os / node:fs / node:path，而 @yan-zhi/core 是
 *   前后端共享包（前端 main.ts 从包根导入）。一旦在 core/src/index.ts 里
 *   export * 这个模块，Vite 就会把 node:os 外部化，浏览器一访问 homedir
 *   就抛 "Module node:os has been externalized for browser compatibility"。
 *
 * ★ 为什么用相对路径而不是 '@yan-zhi/core/workcell/workcell-core'：
 *   本仓 server 生产产物是 tsc 编译到 apps/server/dist，bundle 不改写 package
 *   子路径；相对路径在源码（tsx 解析 .js → .ts）与 dist（真实 .js 产物）
 *   两端都能落点，fix-esm-extensions.cjs 也不会误改。
 *
 * 判定与守卫的唯一实现仍在 packages/core/src/workcell/workcell-core.ts，
 * 这里只做转发，不再复制任何逻辑。
 */
export * from '../../../../packages/core/src/workcell/workcell-core.js';
