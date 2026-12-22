// CodeGraph 集成服务（2026-12-15 · CodeGraph 融入方案 V2-B1）
//
// ★ 为什么单独一个服务：把「跑 codegraph 命令 + 解析 + 安全边界」收在一处，路由层只做 HTTP。
// ★ 安全口径：
//   - 用户项目目录只作为子进程 **cwd** 传入，**绝不拼进命令行字符串 / argv**（npx 走 shell:true 时
//     Node 会把 argv 原样拼给 cmd.exe；把用户可控路径塞进 argv 等于塞进 shell）。命令本身全是静态串。
//   - 仅校验：绝对路径 + 存在 + 是目录；不猜、不越权列盘（目录由前端「选择项目目录」原生对话框给出）。
// ★ 语言覆盖现实（实测教训）：CodeGraph 支持 20+ 主流语言但**不含 GDScript/冷门语言**；init 会明确
//   报 "No supported source files found"。status 解析后透出 supported/active 让 UI 能优雅提示。
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getPlatformAdapter, isAbsolutePath } from '@yan-zhi/core';
import { runCmd, lookupOnPath } from './exec-cmd.js';

const CODEGRAPH_NPX_PACKAGE = '@colbymchenry/codegraph@1.6.7';
const GRAPH_NODE_LIMIT = 36;
const GRAPH_EDGE_LIMIT = 60;
const GRAPH_OVERVIEW_EDGE_LIMIT = 24;
const GRAPH_RELATION_KINDS = "('calls','extends','implements','instantiates')";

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

export interface CgPendingChanges {
  added: number;
  modified: number;
  removed: number;
  total: number;
}

export interface CgGraphNode {
  id: string;
  label: string;
  kind: string;
  filePath: string;
  line: number;
  role: 'focus' | 'caller' | 'callee' | 'overview';
  weight?: number;
}

export interface CgGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  label: string;
  weight?: number;
}

export interface CgGraphData {
  mode: 'symbol' | 'overview' | 'empty';
  focusLabel: string;
  focusFilePath: string;
  nodes: CgGraphNode[];
  edges: CgGraphEdge[];
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
  message?: string;
}

/** 解析启动器：优先使用与当前索引格式匹配的 npx 固定版本，离线时可回落全局命令。 */
export async function resolveLauncher(): Promise<{ file: string; prefix: string[]; viaNpx: boolean; available: boolean }> {
  const npx = await lookupOnPath('npx');
  if (npx) return { file: 'npx', prefix: ['-y', CODEGRAPH_NPX_PACKAGE], viaNpx: true, available: true };
  const globalBin = await lookupOnPath('codegraph');
  if (globalBin) return { file: 'codegraph', prefix: [], viaNpx: false, available: true };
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

/** 将不同版本的 pendingChanges 输出归一成稳定计数，避免 0 被当成“有未同步改动”。 */
export function normalizePendingChanges(raw: unknown): CgPendingChanges {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const total = Math.max(0, Math.floor(raw));
    return { added: total, modified: 0, removed: 0, total };
  }
  if (!raw || typeof raw !== 'object') return { added: 0, modified: 0, removed: 0, total: 0 };
  const source = raw as Record<string, unknown>;
  const count = (key: string): number => {
    const value = Number(source[key]);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  };
  const added = count('added');
  const modified = count('modified');
  const removed = count('removed');
  return { added, modified, removed, total: added + modified + removed };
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
      pendingChanges: normalizePendingChanges(parsed.pendingChanges),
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

/**
 * 直接读取 `.codegraph/codegraph.db` 的只读图谱视图。
 *
 * 不启动浏览器或额外子进程：概览取全仓最高频的跨文件调用，指定符号/当前文件时取
 * 一跳调用邻域。数据库由 CodeGraph 自己维护，本函数只在只读连接里查询。
 */
export async function cgGraph(dir: unknown, options: { symbol?: unknown; file?: unknown } = {}): Promise<CgResult> {
  const v = await validateDir(dir);
  if ('error' in v) return { ok: false, error: v.error };
  const dbPath = path.join(v.dir, '.codegraph', 'codegraph.db');
  if (!fs.existsSync(dbPath)) {
    return { ok: true, inactive: true, data: emptyGraph('尚未生成 CodeGraph 索引') };
  }

  let conn: Database.Database | null = null;
  try {
    conn = new Database(dbPath, { readonly: true, fileMustExist: true });
    const tables = new Set(
      (conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>)
        .map((row) => row.name),
    );
    if (!tables.has('nodes') || !tables.has('edges')) {
      return { ok: false, error: 'CodeGraph 索引结构无法识别，请重新建图' };
    }

    const totalNodes = Number((conn.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count?: number })?.count || 0);
    const totalEdges = Number((conn.prepare('SELECT COUNT(*) AS count FROM edges').get() as { count?: number })?.count || 0);
    if (!totalNodes) return { ok: true, data: emptyGraph('索引中没有可展示的符号') };

    const rawSymbol = String(options.symbol || '').trim().slice(0, 240);
    const rawFile = String(options.file || '').trim().replace(/\\/g, '/').slice(0, 1000);
    let focus: any = null;

    if (rawSymbol) {
      focus = conn.prepare(`
        SELECT id, name, kind, qualified_name, file_path, start_line
        FROM nodes
        WHERE lower(name) = lower(?) OR lower(qualified_name) = lower(?)
        ORDER BY
          CASE WHEN lower(name) = lower(?) THEN 0 ELSE 1 END,
          CASE kind
            WHEN 'component' THEN 0 WHEN 'function' THEN 1 WHEN 'method' THEN 2
            WHEN 'class' THEN 3 WHEN 'interface' THEN 4 ELSE 5
          END,
          file_path ASC, start_line ASC
        LIMIT 1
      `).get(rawSymbol, rawSymbol, rawSymbol) as any;
      if (!focus && rawSymbol.length >= 2) {
        const escaped = rawSymbol.replace(/[\\%_]/g, '\\$&');
        focus = conn.prepare(`
          SELECT id, name, kind, qualified_name, file_path, start_line
          FROM nodes
          WHERE lower(name) LIKE lower(?) ESCAPE '\\'
          ORDER BY
            CASE kind
              WHEN 'component' THEN 0 WHEN 'function' THEN 1 WHEN 'method' THEN 2
              WHEN 'class' THEN 3 WHEN 'interface' THEN 4 ELSE 5
            END,
            file_path ASC, start_line ASC
          LIMIT 1
        `).get(`%${escaped}%`) as any;
      }
      if (!focus) {
        const data = emptyGraph(`未找到符号「${rawSymbol}」`);
        data.focusLabel = rawSymbol;
        return { ok: true, data };
      }
    } else if (rawFile) {
      focus = conn.prepare(`
        SELECT n.id, n.name, n.kind, n.qualified_name, n.file_path, n.start_line
        FROM nodes n
        WHERE n.file_path = ?
          AND n.kind IN ('component','function','method','class','interface','route')
        ORDER BY (
          SELECT COUNT(*) FROM edges e
          WHERE (e.source = n.id OR e.target = n.id)
            AND e.kind IN ${GRAPH_RELATION_KINDS}
        ) DESC, n.start_line ASC
        LIMIT 1
      `).get(rawFile) as any;
    }

    if (focus) {
      const incoming = conn.prepare(`
        SELECT e.kind AS edge_kind, e.line, e.provenance,
               s.id AS node_id, s.name, s.kind, s.file_path, s.start_line
        FROM edges e JOIN nodes s ON s.id = e.source
        WHERE e.target = ? AND e.kind IN ${GRAPH_RELATION_KINDS}
        ORDER BY e.line ASC
        LIMIT ?
      `).all(focus.id, GRAPH_EDGE_LIMIT) as any[];
      const outgoing = conn.prepare(`
        SELECT e.kind AS edge_kind, e.line, e.provenance,
               t.id AS node_id, t.name, t.kind, t.file_path, t.start_line
        FROM edges e JOIN nodes t ON t.id = e.target
        WHERE e.source = ? AND e.kind IN ${GRAPH_RELATION_KINDS}
        ORDER BY e.line ASC
        LIMIT ?
      `).all(focus.id, GRAPH_EDGE_LIMIT) as any[];

      const nodes = new Map<string, CgGraphNode>();
      const edges = new Map<string, CgGraphEdge>();
      nodes.set(String(focus.id), {
        id: String(focus.id),
        label: String(focus.name || focus.qualified_name || '当前符号'),
        kind: String(focus.kind || 'symbol'),
        filePath: String(focus.file_path || ''),
        line: Number(focus.start_line) || 0,
        role: 'focus',
      });
      const addEdge = (source: string, target: string, kind: string, line: number) => {
        if (edges.size >= GRAPH_EDGE_LIMIT) return;
        const id = `${source}->${target}:${kind}:${line}`;
        if (edges.has(id)) return;
        edges.set(id, { id, source, target, kind, label: relationLabel(kind) });
      };
      for (const row of incoming) {
        if (nodes.size >= GRAPH_NODE_LIMIT) break;
        const id = String(row.node_id);
        if (!nodes.has(id)) {
          nodes.set(id, {
            id,
            label: String(row.name || '调用方'),
            kind: String(row.kind || 'symbol'),
            filePath: String(row.file_path || ''),
            line: Number(row.start_line) || 0,
            role: 'caller',
          });
        }
        addEdge(id, String(focus.id), String(row.edge_kind || 'calls'), Number(row.line) || 0);
      }
      for (const row of outgoing) {
        if (nodes.size >= GRAPH_NODE_LIMIT) break;
        const id = String(row.node_id);
        if (!nodes.has(id)) {
          nodes.set(id, {
            id,
            label: String(row.name || '被调用方'),
            kind: String(row.kind || 'symbol'),
            filePath: String(row.file_path || ''),
            line: Number(row.start_line) || 0,
            role: 'callee',
          });
        }
        addEdge(String(focus.id), id, String(row.edge_kind || 'calls'), Number(row.line) || 0);
      }
      const data: CgGraphData = {
        mode: 'symbol',
        focusLabel: String(focus.name || ''),
        focusFilePath: String(focus.file_path || ''),
        nodes: [...nodes.values()],
        edges: [...edges.values()],
        totalNodes,
        totalEdges,
        truncated: incoming.length >= GRAPH_EDGE_LIMIT || outgoing.length >= GRAPH_EDGE_LIMIT
          || nodes.size >= GRAPH_NODE_LIMIT,
      };
      return { ok: true, data };
    }

    const overview = conn.prepare(`
      SELECT s.file_path AS source_path, t.file_path AS target_path, COUNT(*) AS weight
      FROM edges e
      JOIN nodes s ON s.id = e.source
      JOIN nodes t ON t.id = e.target
      WHERE e.kind = 'calls'
        AND s.file_path <> ''
        AND t.file_path <> ''
        AND s.file_path <> t.file_path
      GROUP BY s.file_path, t.file_path
      ORDER BY weight DESC
      LIMIT ?
    `).all(GRAPH_OVERVIEW_EDGE_LIMIT) as Array<{ source_path: string; target_path: string; weight: number }>;
    if (!overview.length) {
      return { ok: true, data: emptyGraph('索引中暂无跨文件调用关系') };
    }
    const nodes = new Map<string, CgGraphNode>();
    const edges: CgGraphEdge[] = [];
    for (const row of overview) {
      const source = String(row.source_path || '').replace(/\\/g, '/');
      const target = String(row.target_path || '').replace(/\\/g, '/');
      if (!source || !target) continue;
      const makeNode = (filePath: string): CgGraphNode => ({
        id: `file:${filePath}`,
        label: path.posix.basename(filePath),
        kind: 'file',
        filePath,
        line: 1,
        role: 'overview',
        weight: Number(row.weight) || 0,
      });
      if (!nodes.has(`file:${source}`)) nodes.set(`file:${source}`, makeNode(source));
      if (!nodes.has(`file:${target}`)) nodes.set(`file:${target}`, makeNode(target));
      edges.push({
        id: `file:${source}->file:${target}:calls`,
        source: `file:${source}`,
        target: `file:${target}`,
        kind: 'calls',
        label: `${Number(row.weight) || 0} 次调用`,
        weight: Number(row.weight) || 0,
      });
    }
    return {
      ok: true,
      data: {
        mode: 'overview',
        focusLabel: '全仓调用热点',
        focusFilePath: '',
        nodes: [...nodes.values()],
        edges,
        totalNodes,
        totalEdges,
        truncated: overview.length >= GRAPH_OVERVIEW_EDGE_LIMIT,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: `读取代码图谱失败：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    try { conn?.close(); } catch { /* 只读连接关闭失败不影响结果 */ }
  }
}

function relationLabel(kind: string): string {
  if (kind === 'extends') return '继承';
  if (kind === 'implements') return '实现';
  if (kind === 'instantiates') return '实例化';
  return '调用';
}

function emptyGraph(message: string): CgGraphData {
  return {
    mode: 'empty',
    focusLabel: '',
    focusFilePath: '',
    nodes: [],
    edges: [],
    totalNodes: 0,
    totalEdges: 0,
    truncated: false,
    message,
  };
}
