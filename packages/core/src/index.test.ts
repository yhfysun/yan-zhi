import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const entryPath = join(dirname(fileURLToPath(import.meta.url)), 'index.ts');
const entrySource = readFileSync(entryPath, 'utf8');

/**
 * 浏览器入口的 Node-only 隔离（2026-12-05 实报回归）
 *
 * 背景：workcell-core.ts 顶层 import node:os，曾被 export * 挂到 @yan-zhi/core 包根。
 * 前端 main.ts 从包根导入 → Vite 外部化 node:os → 浏览器访问 homedir 抛
 * "Module node:os has been externalized for browser compatibility"，桌面端白屏。
 *
 * 这里用源码锚点钉住"不能加回去"——属于结构约束，运行期测试无法覆盖浏览器模块图。
 */
describe('@yan-zhi/core 包根入口：Node-only 模块隔离', () => {
  it('不得从包根 export workcell-core（它顶层依赖 node:os/fs/path）', () => {
    expect(entrySource).not.toMatch(
      /export\s+\*\s+from\s+['"]\.\/workcell\/workcell-core['"]/,
    );
  });

  it('保留 Node-only 隔离判据注释，防止后续误加回', () => {
    expect(entrySource).toContain('Vite 外部化后一访问 homedir 就抛 Uncaught Error');
  });
});
