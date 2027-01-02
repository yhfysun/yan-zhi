// 工作台 → 底部状态栏的「当前上下文」回填口
//
// 状态栏第二项要回答「我现在在哪个上下文里干活」，但每个模式的口径不一样：
// 办公=工作区目录、开发=项目目录、店铺=当前会话（项目），
// 而运维/安全/工作流/剪辑的当前项只活在各自工作台内部（局部 ref 或模块级会话）。
// 那些就地计算不出来的，由工作台在自己的状态变化时回填到这里（模式 key → 一项），
// 状态栏只认这一份，不反向去 import 各插件的内部状态。
//
// ★ 隔离契约（2027-01-01）：
//   - 同一个模式内切换会话时，旧会话的项目/目标/连接上下文绝不能残留到新会话；
//   - 因此支持按 (mode, conversationId) 分桶写入，读取时按当前会话严格匹配；
//   - 仍保留旧的 mode 级写入签名以兼容既有工作台与测试；
//   - 切模式 / 切会话时调用 clearWorkbenchContext 立即清理，避免陈旧状态被回填。
import { reactive } from 'vue';

export interface WorkbenchContext {
  label: string;
  value: string;
}

interface ModeBucket {
  /** 兼容旧调用：未传 conversationId 时写入的 mode 级上下文 */
  fallback: WorkbenchContext | null;
  /** 按会话隔离的上下文：key = conversationId */
  byConversation: Record<string, WorkbenchContext | null>;
}

const registry = reactive<Record<string, ModeBucket>>({});

function bucketOf(mode: string): ModeBucket {
  if (!registry[mode]) registry[mode] = { fallback: null, byConversation: {} };
  return registry[mode];
}

/**
 * 回填当前上下文。
 * 传 conversationId 时写入会话分桶（推荐，状态栏只在同会话读取）；
 * 不传时写入 mode 级兼容槽位。
 */
export function setWorkbenchContext(mode: string, ctx: WorkbenchContext | null, conversationId?: string): void {
  const bucket = bucketOf(mode);
  if (conversationId) bucket.byConversation[conversationId] = ctx;
  // fallback 仅供旧调用方（不传 conversationId）读取；状态栏严格按当前会话读分桶，
  // 且切会话/切模式会清整个 bucket，不会出现旧会话残留。
  bucket.fallback = ctx;
}

/**
 * 读取当前上下文。
 * 传 conversationId 时**只**返回该会话的上下文，绝不回落到其它会话（防串会话）；
 * 不传时返回 mode 级兼容槽位。
 */
export function workbenchContextOf(mode: string, conversationId?: string): WorkbenchContext | null {
  const bucket = registry[mode];
  if (!bucket) return null;
  if (conversationId) return bucket.byConversation[conversationId] ?? null;
  return bucket.fallback ?? null;
}

/** 切模式 / 切会话时清理：不传 mode 则整表清空 */
export function clearWorkbenchContext(mode?: string): void {
  if (mode) delete registry[mode];
  else for (const key of Object.keys(registry)) delete registry[key];
}
