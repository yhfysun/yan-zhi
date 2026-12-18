// CodeGraph 集成服务（2026-12-15 · CodeGraph 融入方案 V2-B1）
//
// ★ 为什么单独一个服务：把「跑 codegraph 命令 + 解析 + 安全边界」收在一处，路由层只做 HTTP。
// ★ 安全口径：
//   - 用户项目目录只作为子进程 **cwd** 传入，**绝不拼进命令行字符串 / argv**（npx 走 shell:true 时
//     Node 会把 argv 原样拼给 cmd.exe；把用户可控路径塞进 argv 等于塞进 shell）。命令本身全是静态串。
//   - 仅校验：绝对路径 + 存在 + 是目录；不猜、不越权列盘（目录由前端「选择项目目录」原生对话框给出）。
// ★ 语言覆盖现实（实测教训）：CodeGraph 支持 20+ 主流语言但**不含 GDScript/冷门语言**；init 会明确
//   报 "No supported source files found"。status 解析后透出 supported/active 让 UI 能优雅提示。
import { getPlatformAdapter, isAbsolutePath } from '@yan-zhi/core';
import { runCmd, lookupOnPath } from './exec-cmd.js';

export interface CgResult {
  ok: boolean;
  /** status: 解析后的 JSON（无索引/未装时可能为空对象或带 error 文本） */
  data?: any;
  /** 原始 stdout（解析失败或 init 文本回显时带回） */
  raw?: string;
  error?: string;
  /** 判定「此目录无 CodeGraph 支持的语言文件 / 尚未建图」，前端据此提示改用内置工具 */
  inactive?: boolean;
}

/** 解析启动器：全局 codegraph 优先，否则 npx 自动拉包（不打进安装包）。 */
export async function resolveLauncher(): Promise<{ file: string; prefix: string[]; viaNpx: boolean; available: boolean }> {
  const globalBin = await lookupOnPath('codegraph');
  if (globalBin) return { file: 'codegraph', prefix: [], viaNpx: false, available: true };
  const npx = await lookupOnPath('npx');
  if (npx) return { file: 'npx', prefix: ['-y', '@colbymchenry/codegraph'], viaNpx: true, available: true };
  return { file: '', prefix: [], viaNpx: false, available: false };
}

async function validateDir(dir: unknown): Promise<{ dir: string } | { error: string }> {
  const d = String(dir || '').trim();
  if (!d) return { error: '缺少目录参数' };
  if (!isAbsolutePath(d)) return { error: '目录必须是绝对路径' };
  try {
    const fs = getPlatformAdapter().fs;
    if (fs.stat) {
      if (!(await fs.stat(d)).isDir) return { error: '目录不存在或不是文件夹' };
    } else {
      await fs.readDir(d);
    }
  } catch {
    return { error: '目录不存在' };
  }
  return { dir: d };
}

async function run(dir: string, args: string[], timeoutMs: number): Promise<CgResult> {
  const launcher = await resolveLauncher();
  if (!launcher.available) return { ok: false, error: '未找到 codegraph / npx，无法运行 CodeGraph（需 Node 环境 + 首次联网拉包）' };
  const r = await runCmd(launcher.file, [...launcher.prefix, ...args], {
    cwd: dir,
    timeoutMs,
    shell: process.platform === 'win32',
    maxBuffer: 8 * 1024 * 1024,
    env: Object.assign({}, process.env, { CODEGRAPH_TELEMETRY: '0' }),
  });
  if (!r.ok) {
    return { ok: false, error: r.error || r.stderr || `命令退出码 ${r.code}`, raw: r.stdout };
  }
  return { ok: true, raw: (r.stdout || '') + (r.stderr || '') };
}

/** 读取项目图谱状态（归一化 codegraph status --json 的真实字段）。 */
/** 从 codegraph 的文本输出里取首个 JSON 对象/数组行并解析；失败返回 null。 */
function tryParseJson(raw: string): any {
  for (const s of (raw || '').split('\n')) {
    const t = s.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return JSON.parse(t); } catch { /* 逐行试，继续 */ }
    }
  }
  return null;
}

/** 把 affected/impact 的 JSON 归一化成 string[]（兼容数组本体 / 常见 key / 对象带 path|file|name 字段）。 */
function normPaths(parsed: any): string[] {
  if (!parsed) return [];
  const arr = Array.isArray(parsed) ? parsed
    : Array.isArray(parsed.affectedTests) ? parsed.affectedTests
    : Array.isArray(parsed.tests) ? parsed.tests
    : Array.isArray(parsed.files) ? parsed.files
    : Array.isArray(parsed.affected) ? parsed.affected
    : Array.isArray(parsed.symbols) ? parsed.symbols
    : [];
  return arr.map((x: any) => (typeof x === 'string' ? x : x?.path || x?.file || x?.name || x?.id || '')).filter(Boolean);
}

export async function cgStatus(dir: unknown): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  const r = await run(v.dir, ['status', '--json'], 60_000);
  if (!r.ok) return r;
  let parsed: any = tryParseJson(r.raw || '');
  if (!parsed) return { ok: true, raw: r.raw, inactive: /No supported source files|not initialized|no index/i.test(r.raw || '') || undefined };
  // 真实字段：initialized / fileCount / nodeCount / edgeCount / languages / unparsedLanguages / worktreeMismatch / pendingChanges
  const initialized = parsed.initialized === true;
  const nodeCount = Number(parsed.nodeCount) || 0;
  const inactive = !initialized || nodeCount === 0;
  return {
    ok: true,
    inactive: inactive || undefined,
    data: {
      initialized,
      fileCount: Number(parsed.fileCount) || 0,
      nodeCount,
      edgeCount: Number(parsed.edgeCount) || 0,
      lastIndexed: parsed.lastIndexed ?? null,
      languages: parsed.languages || parsed.filesByLanguage || null,
      unparsedLanguages: parsed.unparsedLanguages || null,
      worktreeMismatch: parsed.worktreeMismatch === true,
      pendingChanges: parsed.pendingChanges ?? null,
      backend: parsed.backend, journalMode: parsed.journalMode,
    },
  };
}

/** 为项目建图（--local-only 不污染 git；--yes 非交互）。超大仓（十万级文件）首次可能十几分钟。 */
export async function cgInit(dir: unknown): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  // 上次被中断会留锁文件，阻塞本次 —— 先尽力清一次（失败忽略）。
  await run(v.dir, ['unlock'], 20_000).catch(() => {});
  const r = await run(v.dir, ['init', '--local-only', '--yes'], 1_800_000);
  const inactive = /No supported source files|none in a language CodeGraph indexes/i.test(r.raw || '');
  return { ok: r.ok, raw: r.raw, inactive: inactive || undefined, error: r.error };
}

/** 增量同步（改了代码后手动刷；正常靠文件监听自动）。 */
export async function cgSync(dir: unknown): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  return run(v.dir, ['sync', '--quiet'], 180_000);
}

/** 影响半径：改某符号会牵连什么（CLI 等价于 MCP codegraph_impact）。 */
export async function cgImpact(dir: unknown, symbol: unknown, depth = 2): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  const sym = String(symbol || '').trim();
  if (!sym) return { ok: false, error: '缺少 symbol' };
  // ★ shell:true 下 argv 会被拼进 cmd → 符号名必须白名单，挡住 `& ; | $ ( ) 引号` 等元字符。
  if (!/^[A-Za-z0-9_.$/\-@]+$/.test(sym) || /[;&|`$"'\\\s]/.test(sym)) return { ok: false, error: '符号名含非法字符' };
  const d = Number(depth); const safeDepth = Number.isFinite(d) && d > 0 && d <= 5 ? String(Math.floor(d)) : '2';
  const r = await run(v.dir, ['impact', sym, '--depth', safeDepth, '--json'], 120_000);
  if (!r.ok) return r;
  const parsed = tryParseJson(r.raw || '');
  return parsed ? { ok: true, raw: r.raw, data: { paths: normPaths(parsed), parsed } } : r;
}

/** 受影响测试：给定改动文件，返回受牵连的测试文件（CLI `codegraph affected`）。 */
export async function cgAffected(dir: unknown, files: unknown): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  const raw = Array.isArray(files) ? files : String(files || '').split(/[\n,]/);
  // ★ shell:true 安全：只接受常规仓库相对/绝对路径字符，含空格或元字符的一律剔除（防命令拼接）。
  const safe = raw.map((f) => String(f || '').trim()).filter((f) => f && /^[A-Za-z0-9._\-/]+$/.test(f));
  if (!safe.length) return { ok: false, error: '没有合法文件路径（含空格/特殊字符的路径已跳过）' };
  const args = ['affected', ...safe.slice(0, 200), '--json']; // 上限 200，防命令过长
  const r = await run(v.dir, args, 120_000);
  if (!r.ok) return r;
  const parsed = tryParseJson(r.raw || '');
  return parsed ? { ok: true, raw: r.raw, data: { paths: normPaths(parsed), parsed } } : r;
}
