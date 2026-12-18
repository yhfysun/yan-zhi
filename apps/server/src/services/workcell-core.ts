/**
 * Workcell 领域核心 · **Node 端唯一实现**（2026-12-05 · Selune-Agent工程机制接入方案 §4/§5.1/§7.1）
 *
 * ★ 为什么实现放在 server 侧，而不是 packages/core：
 *   ① 这个模块顶层依赖 node:os / node:fs / node:path，而 @yan-zhi/core 是前后端共享包
 *      （前端从包根导入）⇒ 放进 core 就会被 Vite 打进浏览器图，浏览器一访问 homedir
 *      就抛 "Module node:os has been externalized for browser compatibility"。
 *   ② 更关键的是**插件打包**：原先这里用相对路径 re-export
 *      '../../../../packages/core/src/workcell/workcell-core.js'，而插件后端 bundle
 *      （esbuild）只按**原始 specifier** 外部化工作区包 —— 相对路径会被解析后内联，
 *      于是 core 整包被复制进 clip-mode 插件包（第二份宿主单例），
 *      build-plugins 的硬闸直接报错「工作区源码被打包进插件包」。
 *      实现留在 server 侧后，插件 bundle 里的这份只是纯函数工具，不牵动 core。
 *
 * ★ 这个模块刻意**只放纯函数**，不放任何数据库或进程调用：
 * - 目录守卫（`assertInsideWorkcellRoot`）是整套方案的**安全边界**，
 *   必须在没有 Electron / router / DB 依赖的环境里能真跑、被真测；
 * - 生命周期状态机（`nextWorkcellStatus` / `canTransition`）是**判定集合**，
 *   不能散落在多个 if 分支里各判一次（同一语义只能有一处实现）。
 *
 * ★ 为什么不用 `resolveToolPath`：它明确不做路径规范化（`..` 原样保留），
 *   越界判断交给上层「询问式」path guard —— 那在 Workcell 场景下等于「弹窗问用户」，
 *   而方案要求的是**程序性拒绝**（不能指向用户任意路径）。两者语义不同，不能混用。
 */

import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { realpathSync } from 'node:fs';

/** Workcell 生命周期状态（方案 §5.1） */
export type WorkcellStatus =
  | 'requested'
  | 'creating'
  | 'ready'
  | 'running'
  | 'verifying'
  | 'review_pending'
  | 'merge_pending'
  | 'merged'
  | 'rejected'
  | 'failed'
  | 'cleaned'
  | 'unknown';

/**
 * 合法状态迁移表 —— 唯一实现，判定集合只此一处。
 *
 * ★ 关于 `cleaned`：清理是**终态操作**，任何未清理的状态都应能走到它。
 *   （重启回收会把中间态标成 unknown；用户放弃任务时会从 running/verifying 直接清理。
 *    若不给这些态留 cleaned 出口，清理动作就会抛「非法迁移」—— 工作区删不掉，
 *    磁盘与分支被永久泄漏，比状态语义不严更糟。）
 */
const WORKCELL_TRANSITIONS: Record<WorkcellStatus, WorkcellStatus[]> = {
  requested: ['creating', 'failed', 'cleaned'],
  creating: ['ready', 'running', 'failed', 'cleaned'],
  ready: ['running', 'failed', 'cleaned'],
  running: ['verifying', 'failed', 'cleaned'],
  verifying: ['review_pending', 'failed', 'rejected', 'cleaned'],
  review_pending: ['running', 'merge_pending', 'rejected', 'failed', 'verifying', 'cleaned'],
  merge_pending: ['merged', 'rejected', 'failed', 'cleaned'],
  merged: ['cleaned'],
  rejected: ['cleaned'],
  failed: ['creating', 'running', 'cleaned'],
  cleaned: [],
  // ★ unknown 也允许走向 cleaned：重启回收把中间态标记成 unknown 后，
  //   用户确认现场后仍需能清理掉这个 worktree 与分支。
  unknown: ['cleaned'],
};

export function canTransition(from: WorkcellStatus, to: WorkcellStatus): boolean {
  return (WORKCELL_TRANSITIONS[from] || []).includes(to);
}

/**
 * 计算下一个状态；非法迁移抛错而不是静默接受。
 * ★ 用异常而不是返回 null：调度器漏判时会立刻炸，而不是把任务悄悄推到错误状态。
 */
export function nextWorkcellStatus(from: WorkcellStatus, to: WorkcellStatus): WorkcellStatus {
  if (from === to) return from;
  if (!canTransition(from, to)) {
    throw new Error(`非法 Workcell 状态迁移：${from} → ${to}`);
  }
  return to;
}

/** 终态集合：这些状态不再自动流转 */
export function isTerminalWorkcellStatus(status: WorkcellStatus): boolean {
  return status === 'merged' || status === 'rejected'
    || status === 'cleaned' || status === 'unknown';
}

/** 是否处于「有执行者在写」的阶段 —— 互斥锁只在这段窗口内生效 */
export function isExclusiveWorkcellStatus(status: WorkcellStatus): boolean {
  return status === 'creating' || status === 'running' || status === 'verifying';
}

/** 需要人工介入的状态 */
export function needsHumanWorkcellStatus(status: WorkcellStatus): boolean {
  return status === 'rejected' || status === 'failed' || status === 'unknown';
}

/* ------------------------------------------------------------------ *
 * 目录守卫（方案 §7.1：Workcell 只能创建在配置的临时根目录下）
 * ------------------------------------------------------------------ */

/** 默认根目录：系统临时目录下的 yan-zhi/workcells */
export function defaultWorkcellRoot(): string {
  return join(tmpdir(), 'yan-zhi', 'workcells');
}

/**
 * 解析真实路径（跟随符号链接）后再判定。
 * 失败时返回 null —— 调用方应拒绝，而不是"拿不到就放行"。
 */
function tryRealPath(target: string): string | null {
  try {
    return realpathSync.native(target);
  } catch {
    return null;
  }
}

/**
 * 判断 candidate 是否落在 root 之内。
 * ★ 判定用 `relative()` 的结果而不是 `startsWith` —— 前者能正确处理
 *   `/tmp/yan-zhi/workcells-evil` 与 `/tmp/yan-zhi/workcells` 的前缀混淆。
 */
export function isInsideRoot(root: string, candidate: string): boolean {
  if (!root || !candidate) return false;
  const rootAbs = resolve(root);
  const candAbs = resolve(candidate);
  if (rootAbs === candAbs) return true;
  const rel = relative(rootAbs, candAbs);
  if (!rel) return true;
  if (rel.startsWith('..')) return false;
  if (isAbsolute(rel)) return false;
  return true;
}

/**
 * 程序性路径守卫：candidate 必须落在 root 之内，否则抛错。
 *
 * ★ 与「询问式 path guard」的区别：这里是**直接拒绝**。
 *   守卫做三件事，缺一不可：
 *   ① 规范化后判定（挡住 `..` 与混合分隔符）
 *   ② 符号链接解析（挡住「根目录里放个软链指向外面」）
 *   ③ 根目录自身也解析（根目录若是软链，判定要用它的真实位置）
 */
export function assertInsideWorkcellRoot(root: string, candidate: string): string {
  const rootAbs = resolve(root);
  const candAbs = resolve(candidate);
  if (!isInsideRoot(rootAbs, candAbs)) {
    throw new Error(`路径越界：${candAbs} 不在 Workcell 根目录 ${rootAbs} 内`);
  }
  // 根目录可能还不存在（首次创建），真实路径拿不到时只做规范化判定；
  // 候选路径存在时才做符号链接解析。
  const realRoot = tryRealPath(rootAbs);
  const realCand = tryRealPath(candAbs);
  const effectiveRoot = realRoot || rootAbs;
  if (realCand && !isInsideRoot(effectiveRoot, realCand)) {
    throw new Error(`路径越界（符号链接）：${realCand} 指向 Workcell 根目录 ${effectiveRoot} 之外`);
  }
  return candAbs;
}

/**
 * 生成 Workcell 的工作目录路径（尚不创建）。
 * @param root  根目录
 * @param id    Workcell ID（用作目录名）
 * @param repoKey 仓库标识（目录名里放一点仓库信息，便于人工排查）
 */
export function buildWorkcellPath(root: string, id: string, repoKey?: string): string {
  const safeId = sanitizePathSegment(id, 'Workcell ID');
  const safeRepo = sanitizePathSegment(repoKey || 'repo', '仓库标识').slice(0, 40) || 'repo';
  const dir = join(resolve(root), `${safeRepo}-${safeId}`);
  // 生成阶段也过一遍守卫：拼接结果必须仍在根内
  return assertInsideWorkcellRoot(root, dir);
}

/**
 * 清洗路径片段：去掉路径分隔符与 `..` 这类危险片段。
 * ★ 注意：仅替换「非白名单字符」是不够的 —— `.` 本身合法，
 *   所以 `../../evil` 清洗后仍留有 `..` 片段（虽然拼出的绝对路径仍在根内，
 *   但目录名里带 `..` 是典型的危险模式，别留下）。
 */
function sanitizePathSegment(value: string, label: string): string {
  const raw = String(value || '');
  if (!raw.trim()) throw new Error(`${label} 不能为空`);
  const cleaned = raw
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_');   // 连续点（.. / ...）整体打掉
  if (!cleaned) throw new Error(`${label} 不能为空`);
  return cleaned;
}

/** 分支名守卫（方案 §7.1：禁止以 - 开头、禁止 .. 和非法字符） */
export function assertSafeWorkcellBranch(branch: string): string {
  const value = String(branch || '').trim();
  if (!value) throw new Error('分支名不能为空');
  if (value.startsWith('-')) throw new Error(`非法分支名：${value}（不能以 - 开头）`);
  if (value.includes('..')) throw new Error(`非法分支名：${value}（不能包含 ..）`);
  if (!/^[A-Za-z0-9._/-]+$/.test(value)) throw new Error(`非法分支名：${value}`);
  return value;
}

/** 默认 worktree 根目录（用户可配）。优先环境变量，其次系统临时目录。 */
export function resolveWorkcellRoot(explicit?: string | null): string {
  const fromEnv = process.env.YANZHI_WORKCELL_ROOT?.trim();
  const chosen = explicit?.trim() || fromEnv || defaultWorkcellRoot();
  return resolve(chosen);
}

/** 供诊断用：当前根目录与用户主目录的关系（不用于判定，仅展示） */
export function describeWorkcellRoot(root: string): { root: string; isTemp: boolean; isHome: boolean } {
  const abs = resolve(root);
  return {
    root: abs,
    isTemp: isInsideRoot(tmpdir(), abs),
    isHome: isInsideRoot(homedir(), abs),
  };
}

/* ------------------------------------------------------------------ *
 * 合并队列（方案 §5.1 合并队列 / 用户已确认：默认关闭）
 * ------------------------------------------------------------------ */

/** 合并决策 */
export type MergeDecision =
  | { action: 'merge'; reason: string }
  | { action: 'needs_rebase'; reason: string }
  | { action: 'blocked'; reason: string };

/**
 * 判定一个 Workcell 能否进入合并队列。
 * @param baseUnchanged base revision 是否仍与创建时一致
 * @param autoMergeEnabled 自动合并总闸（用户已确认：**默认关闭**）
 */
export function evaluateMergeEligibility(input: {
  status: WorkcellStatus;
  hasBlockingFindings: boolean;
  baseUnchanged: boolean;
  autoMergeEnabled: boolean;
}): MergeDecision {
  if (input.hasBlockingFindings) {
    return { action: 'blocked', reason: '存在未解决的阻断问题' };
  }
  if (input.status !== 'review_pending' && input.status !== 'merge_pending') {
    return { action: 'blocked', reason: `当前状态 ${input.status} 不具备合并资格` };
  }
  if (!input.baseUnchanged) {
    return { action: 'needs_rebase', reason: 'base revision 已变化，需先变基或人工处理冲突' };
  }
  if (!input.autoMergeEnabled) {
    // 默认口径：不自动合并，只进入待合并队列，由用户确认。
    return { action: 'merge', reason: '自动合并已关闭，进入待合并队列等待用户确认' };
  }
  return { action: 'merge', reason: 'base 未变化，允许合并' };
}

/** 自动打回次数上限（用户已确认：同一轮最多 2 次） */
export const MAX_AUTO_REJECT_ROUNDS = 2;

/** 是否还能自动打回；超过上限转人工 */
export function canAutoReject(rejectCount: number): boolean {
  return Number(rejectCount) < MAX_AUTO_REJECT_ROUNDS;
}
