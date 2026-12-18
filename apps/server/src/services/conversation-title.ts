// 会话标题自动生成（2026-10-11；2026-12-17 改为只能尝试一次）—— 首个任务 completed 时由 LLM 概括对话内容生成短标题。
//
// ★ 为什么挂服务端而不是前端：模型选择、chatViaRow（统一出口）、CAS 写库都在服务端；
//   前端只负责收 conversation:title 事件刷新列表（无需刷新页面、无需轮询）。
//
// ★ 一次性语义（2026-12-17 用户实报「任务名称应该只有第一次发送任务生成一次，不是每次发送任务都生成」）：
//   旧实现失败（如 20s 超时）时 title_source 仍保留 'auto'，导致之后每发一条消息、任务完成就重试一次，
//   直到某次成功把标题改成后续任务的标题（实据：会话 914a4e4c 首条「你好」超时后，第 2~5 次发送反复
//   重试，最终标题被改成后面邮件任务的「查询邮箱需回复及复核邮件数量」）。
//   现在：
//   ① 只在会话的首个任务完成时尝试（llm_task 已有多个任务的存量会话不补生成）；
//   ② 尝试前原子占位 auto → 'generating'；无论成功/失败都落终态（'llm' / 'failed'），永不重试；
//   ③ CAS 写库 + 用户改名（'user'）优先，生成期间用户若改名不会被覆盖。
//
// ★ title_source 状态：
//   NULL = 存量会话 / 分叉等固定标题（行为不变，永不自动生成）；
//   'auto' = 新建会话、尚未尝试（首个任务完成时可生成一次）；
//   'generating' = 已占位、生成中（防并发/防重启后重试）；
//   'llm' = 已成功生成过（不再生成）；
//   'failed' = 已尝试但失败/无素材/非首个任务（不再重试，保留原小标题）；
//   'user' = 用户手动改名（PATCH title 时路由强制置位，永不覆盖）。
//
// ★ 依赖方向：只 import db / llm-call / logger，**不 import llm-task-manager**
//   （后者 import 本模块 —— 回推事件用下面的回调注入，避免循环依赖）。

import { db } from '../db.js';
import { chatViaRow } from './llm-call.js';
import { loadModelRow } from './model-row.js';
import { createLogger } from './logger.js';

const logger = createLogger('conversation-title');

/** 素材与调用参数（小而快：单条消息截 300 字、总量截 2000 字，标题再截 32 字兜底） */
const MAX_MESSAGES = 6;
const MAX_MSG_CHARS = 300;
const MAX_PROMPT_CHARS = 2000;
const MAX_TITLE_CHARS = 32;
const CALL_TIMEOUT_MS = 20_000;

/** 顶层注入的事件回推回调（由 llm-task-manager 启动时安装；未安装时静默跳过） */
let notifyTitleChanged: ((conversationId: string, title: string) => void) | null = null;

/** 由 llm-task-manager 在启动时安装（避免本模块反向 import 造成循环依赖） */
export function setTitleChangeNotifier(fn: (conversationId: string, title: string) => void): void {
  notifyTitleChanged = fn;
}

/** 该会话是否允许 LLM 生成标题（唯一判据：仍是未曾尝试过的 'auto'） */
export function shouldGenerateTitle(conversationId: string): boolean {
  try {
    const row = db.prepare('SELECT title_source FROM conversation WHERE id = ?').get(conversationId) as any;
    return row?.title_source === 'auto';
  } catch {
    return false;
  }
}

/**
 * 是否为首个任务：llm_task 表只应有当前这一条任务记录。
 * 会话已跑过多条任务（含老版本遗留的 'auto' 会话）时不再补生成，避免后续发送把老标题改掉。
 * 表缺失（单测/极老库）时放行，由上面的 title_source 判据兜底。
 */
function isFirstTask(conversationId: string): boolean {
  try {
    const row = db.prepare('SELECT COUNT(*) AS n FROM llm_task WHERE conversation_id = ?').get(conversationId) as any;
    return typeof row?.n !== 'number' || row.n <= 1;
  } catch {
    return true;
  }
}

/** 从消息行收集生成素材：user/assistant 正文，单条截断、总量截断 */
export function collectTitleMaterial(rows: Array<{ role: string; content: string | null }>): string {
  const parts: string[] = [];
  let total = 0;
  const valid = rows.filter((r) => {
    const text = (r.content || '').trim();
    return !!text && (r.role === 'user' || r.role === 'assistant');
  });
  // 标题概括用户意图：先拿 user 事实，再用 assistant 补上下文，避免模型推测反过来定义会话。
  const ordered = [
    ...valid.filter((r) => r.role === 'user'),
    ...valid.filter((r) => r.role === 'assistant'),
  ];
  for (const r of ordered) {
    if (parts.length >= MAX_MESSAGES) break;
    const text = (r.content || '').trim();
    const clipped = text.slice(0, MAX_MSG_CHARS);
    if (total + clipped.length > MAX_PROMPT_CHARS) break;
    parts.push(`${r.role}: ${clipped}`);
    total += clipped.length;
  }
  return parts.join('\n');
}

/** 清洗模型输出：去引号/换行/前后缀词、trim、截断；无有效内容返回 null */
export function sanitizeTitle(raw: string): string | null {
  let s = String(raw || '').trim();
  // 常见污染：模型包引号、带 "标题：" / "Title:" 前缀、多行输出
  s = s.replace(/^["'「『]|["'」』]$/g, '').trim();
  s = s.replace(/^(标题|Title)\s*[:：]\s*/i, '').trim();
  s = s.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  if (!s) return null;
  return s.slice(0, MAX_TITLE_CHARS);
}

/** 生成用的模型行：优先任务自带模型（正在用的必然可用），查不到回退用户默认模型 */

/** 内存防抖：同会话并发 completed 只放行第一个 */
const generating = new Set<string>();

/**
 * 首个任务完成时尝试生成标题（fire-and-forget，绝不抛错 —— 标题是锦上添花）。
 * 判据不满足 / 已有多个任务 / 无素材 / 无模型 / LLM 失败 / CAS 不命中 → 全部静默返回，
 * 且本次尝试后 title_source 不再回到 'auto'，后续任务完成不会再次生成。
 */
export async function generateTitleFor(conversationId: string, userId: string,
  taskModel?: { platformId?: string; modelId?: string }): Promise<void> {
  if (!shouldGenerateTitle(conversationId)) return;
  if (generating.has(conversationId)) return;
  try {
    // ★ 原子占位：只有仍为 'auto' 才由本次调用接管。
    //   占位后无论成功失败都不回退 'auto'（生成期间进程重启会留在 'generating'，同样不会再重试）。
    const claimed = db.prepare(
      `UPDATE conversation SET title_source = 'generating' WHERE id = ? AND title_source = 'auto'`,
    ).run(conversationId);
    if (claimed.changes === 0) return;
    generating.add(conversationId);
    try {
      if (!isFirstTask(conversationId)) {
        logger.info(`[title] 会话 ${conversationId} 非首个任务，跳过`);
        return;
      }

      // 素材：会话全部消息里取前几条（ASC，用户首轮意图 + 模型首轮回应最有代表性）
      const rows = db.prepare(
        'SELECT role, content FROM message WHERE conversation_id = ? ORDER BY created_at ASC, id ASC',
      ).all(conversationId) as Array<{ role: string; content: string | null }>;
      const material = collectTitleMaterial(rows);
      if (!material) return;

      const model = loadModelRow(userId, taskModel?.platformId, taskModel?.modelId);
      if (!model) return;

      const { content } = await chatViaRow(model, [
        {
          role: 'system',
          content: '你是会话标题生成器。根据对话内容生成一个不超过16个字的中文标题，概括用户要做的事。'
            + '必须以用户明确表述为准，不得把 assistant 的推测、平台规则结论或错误判断当成事实；'
            + '主体、平台、类目等关键词沿用用户明确写出的说法。只输出标题本身，不要任何解释、引号或标点结尾。',
        },
        { role: 'user', content: material.slice(0, MAX_PROMPT_CHARS) },
      ], {
        maxTokens: model.protocol === 'anthropic' ? 64 : undefined,
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });

      const title = sanitizeTitle(content);
      if (!title) return;

      // ★ CAS 写库：只有仍是本次占位 'generating' 才落（生成期间用户改名 → 'user' → 不命中即丢弃）
      const r = db.prepare(
        `UPDATE conversation SET title = ?, title_source = 'llm', updated_at = ? WHERE id = ? AND title_source = 'generating'`,
      ).run(title, Date.now(), conversationId);
      if (r.changes > 0) {
        logger.info(`[title] 会话 ${conversationId} 标题已生成: ${title}`);
        try { notifyTitleChanged?.(conversationId, title); } catch { /* 回推失败不影响 */ }
      }
    } finally {
      // 未成功路径（超时/空输出/无模型/非首任务）统一落 'failed' 终态，后续发送不再重试。
      // 成功已是 'llm'、用户改名已是 'user'，WHERE 不命中，不会误覆盖。
      try {
        db.prepare(
          `UPDATE conversation SET title_source = 'failed' WHERE id = ? AND title_source = 'generating'`,
        ).run(conversationId);
      } catch { /* 占位残留 'generating' 同样不会再生成，无需阻断收尾 */ }
      generating.delete(conversationId);
    }
  } catch (e: any) {
    // 静默：标题生成是尽力而为，失败保留原标题且不再重试
    logger.info(`[title] 会话 ${conversationId} 标题生成跳过: ${e?.message || e}`);
  }
}
