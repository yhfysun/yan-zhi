/**
 * vitest 全局 setup —— 测试期的环境隔离（**所有**测试文件之前执行）。
 *
 * ★★★ 为什么必须有（2026-10-08 真实故障）：
 *   `db.ts` 在**模块顶层**就 `fs.mkdirSync(dataDir)` + 建库，而
 *   `dataDir = process.env.DATA_DIR || path.join(__dirname, '..')`。
 *   绝大多数测试没有设 DATA_DIR（100 个里只有 13 个设了），于是任何一个
 *   直接或间接 import 到 `src/db.js` 的测试（如 empty-args-and-compress.test.ts
 *   → llm-task-manager.js → db.js）都会在**源码目录** `apps/server/` 里建出一个
 *   `data.db`。后果：
 *     ① 源码树里常年躺着一个数据库文件，`git status` 脏、易被误打包；
 *     ② 更严重的是**污染真实数据**：dev 模式的 DB 一度就是这个路径，
 *        测试跑一次就会去打开/改动它（2026-10-08 该库发生 B 树损坏，
 *        表现正是「会话列表 500 / database disk image is malformed」）。
 *
 * ★ 为什么用全局 setup 而不是逐个测试补 DATA_DIR：
 *   逐个补是「每个新测试都要记得写」的约定，必漏（已经有 87 个漏了）。
 *   全局 setup 是**在入口处一次收口** —— 与「路径类入参必须有唯一解析出口」同理。
 *   已显式设了 DATA_DIR 的测试不受影响（这里只在未设时兜底）。
 *
 * ★ 每个测试文件独立进程/独立环境（vitest 默认 isolate），所以这里设的是
 *   该文件进程的 DATA_DIR，天然按文件隔离；目录在 afterAll 清理。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

/**
 * 启动时清扫「陈旧」的 yz-* 测试临时目录（含 yz-test-data-*）。
 *
 * ★ 为什么需要（2026-12-31 真实故障）：C 盘爆满，%TEMP% 下堆了 9589 个
 *   yz-test-data-* 目录（每个 ~8MB：data.db + wal + shm），合计 ~70GB。
 *   根源：每个测试文件在模块体里 mkdtempSync 建临时库，靠 afterAll 的
 *   rmSync 兜底。但测试进程一旦被强杀/崩溃（超时、Ctrl-C、内存爆掉），
 *   afterAll 根本不执行，目录就永久留下。累计跑几百次测试就堆到 70GB。
 *
 * ★ 为什么按 mtime 判定「陈旧」而不是「全删」：
 *   并发跑多个测试文件时，同一时刻可能有别的 vitest 进程正在用某个
 *   yz-test-data-*；全删会误伤正在运行的测试。只清「30 分钟前」的
 *   （接近 hookTimeout 上限的陈旧残留）即可，完全不碰活跃目录。
 *
 * ★ 只匹配 yz-test-data- 前缀：这是 SQLite 测试库的大头（~8MB/个），
 *   其余 yz-* 前缀（yz-acc-、yz-clip-、yz-unity- 等）多为轻量空目录或
 *   小夹具，一并清也无害，但保守起见只清大头 + 保证 afterAll 兜底不受影响。
 *
 * ★ 清理失败绝不能让测试失败（try/catch 全包；单个目录 rm 失败不影响其他）。
 */
export function sweepStaleTestTmp(root: string = os.tmpdir(), ttlMs: number = 30 * 60 * 1000): number {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return 0; // tmpdir 不可读，直接跳过
  }
  let removed = 0;
  const cutoff = Date.now() - ttlMs;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('yz-test-data-')) continue;
    const full = path.join(root, entry.name);
    try {
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoff) {
        fs.rmSync(full, { recursive: true, force: true });
        removed++;
      }
    } catch {
      /* 单个失败不影响其他，也不该让测试失败 */
    }
  }
  return removed;
}

// 在 setup 阶段（每次 vitest 进程启动）跑一次，清掉历史崩跑残留。
sweepStaleTestTmp();

// 仅当调用方没有显式指定时才兜底 —— 已隔离的测试（自己 mkdtemp 并设 DATA_DIR）
// 保持原样，避免把它们的预期目录改掉。
if (!process.env.DATA_DIR || !process.env.DATA_DIR.trim()) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-test-data-'));
  process.env.DATA_DIR = tmp;

  afterAll(() => {
    // 清理失败不该让测试失败（与项目既有约定一致：清理必须 try/catch）
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* 忽略 */
    }
  });
}

// ★ 同时拦一道更隐晦的路径：有些模块用 `process.env.DATA_DIR ? join(DATA_DIR,x) : resolve(x)`
//   这种「未设就落到 cwd」的写法（见 apps/server/src/index.ts / api-tool-executor.ts）。
//   DATA_DIR 设上之后这些分支也会走临时目录，不再污染仓库。

// ★ 2026-12-12：`getAuthMode()` 默认已从 guest 翻成 multi（见 rbac.ts）。既有测试此前依赖
//   「未设 env = guest」的透传，这里在未显式指定时钉回 guest，保持用例语义不变；
//   逐文件自行设 `YZ_AUTH_MODE='multi'/'guest'` 的（如 auth-media-query-token / sec-lab）在其
//   模块体里覆盖本值，不受影响。guest 代码分支彻底删除（选项 2）时一并移除本钉值。
if (!process.env.YZ_AUTH_MODE || !process.env.YZ_AUTH_MODE.trim()) {
  process.env.YZ_AUTH_MODE = 'guest';
}