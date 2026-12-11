// ★ Octop 对照优化 ⑤（2026-12-11）：手写档案 ↔ 自动记忆异步对账。
//
// 背景：空间 MEMORY.md / 用户档案是「人工权威」来源，但此前手改后，旧的、已与之矛盾的
//   自动记忆不会退位（自动记忆仍会作为已核实事实注入）。
// 做法：用户在空间档案里手改写入新事实后，后台异步检出「同主题、不同值」的活跃长期记忆，
//   生成 supersede 候选送进既有治理队列。
// 安全底线：① 只走 supersede 候选，supersede 永不自动批准（见 shouldAutoApproveMemoryCandidate）
//   ⇒ 真正停用旧记忆必须经人工确认，绝不误删；② 检测器偏保守（要求同主题 + 值型 token 互斥），
//   宁可漏报不误报；③ 全程 best-effort，异常吞掉，绝不影响档案写入本身。
import { db } from '../db.js';
import { submitMemoryCandidates, type MemoryCandidateInput } from './memory-candidates.js';
import { createLogger } from './logger.js';

const logger = createLogger('memory-profile-reconcile');

/** 值型 token：数字（含 30、1.5、2026、07-01 等）与拉丁/编码类词（型号、代号）。日期/数值冲突的主要信号。 */
function valueTokens(s: string): string[] {
  return (s.match(/\d[\d.,:\/\-]*|[A-Za-z][A-Za-z0-9_\-]{2,}/g) || []).map((t) => t.toLowerCase());
}

/** 主题 token：CJK 二元组。用于判断「在谈同一件事」。 */
function topicTokens(s: string): string[] {
  const out: string[] = [];
  for (const seg of s.match(/[\u4e00-\u9fff]+/g) || []) {
    for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
  }
  return [...new Set(out)];
}

/**
 * 判定「新档案行 handLine 与旧记忆 oldContent 是否疑似矛盾」。
 * 命中条件（全满足）：
 *   1) 有 ≥1 个共享 CJK 主题二元组（同主题）；
 *   2) 两侧都含值型 token；
 *   3) 值集合互不相同（各含对方没有的值）⇒ 典型如「保留期 30 天」vs「保留期 90 天」；
 *   4) 二者整体并非近似相同（避免把复述当冲突）。
 * 这是一个刻意保守、零依赖的启发式：只抓「同一属性改了值」这一类高置信冲突，
 * 语义级矛盾交给人工确认。
 */
export function looksContradictory(handLine: string, oldContent: string): boolean {
  const a = String(handLine || '').trim();
  const b = String(oldContent || '').trim();
  if (!a || !b) return false;
  if (a === b || b.includes(a) || a.includes(b)) return false;

  const ta = new Set(topicTokens(a));
  const tbo = topicTokens(b);
  let sharedTopic = 0;
  for (const t of tbo) if (ta.has(t)) sharedTopic++;
  if (sharedTopic < 1) return false;

  const va = valueTokens(a);
  const vb = valueTokens(b);
  if (!va.length || !vb.length) return false;
  const sa = new Set(va);
  const sb = new Set(vb);
  const onlyInA = va.some((x) => !sb.has(x));
  const onlyInB = vb.some((x) => !sa.has(x));
  // 必须存在「互斥的值」，且不能是完全不搭的两组值（至少有一个公共值锚定同一属性，如单位/型号/字段名）。
  const commonValue = va.some((x) => sb.has(x));
  return onlyInA && onlyInB && (commonValue || sharedTopic >= 2);
}

/** 取该用户可用于对账的活跃长期记忆（agent/profile 维度；排除 session/daily、已停用、已证据失效）。 */
function loadReconcilableMemories(userId: string): Array<{ id: string; content: string; kind: string; agentId: string | null }> {
  const rows = db.prepare(
    `SELECT id, content, COALESCE(kind, 'fact') AS kind, agent_id
     FROM memory
     WHERE user_id = ? AND COALESCE(status, 'active') = 'active' AND type = 'agent'`,
  ).all(userId) as any[];
  return rows
    .map((r) => ({ id: String(r.id), content: String(r.content || ''), kind: String(r.kind || 'fact'), agentId: r.agent_id || null }))
    .filter((r) => r.content.trim());
}

/**
 * 对账主入口：给定用户手改写入的档案行集合，检出疑似矛盾的旧记忆并生成 supersede 候选（人审）。
 * 返回生成的候选数。全程不自动批准。
 */
export async function reconcileProfileWithHandEdits(
  userId: string,
  spaceId: string,
  handLines: string[],
  opts: { maxPerLine?: number } = {},
): Promise<number> {
  const lines = [...new Set((handLines || []).map((s) => String(s || '').trim()).filter((s) => s.length >= 2))];
  if (!lines.length) return 0;
  const memories = loadReconcilableMemories(userId);
  if (!memories.length) return 0;

  const maxPerLine = Math.max(1, opts.maxPerLine ?? 3);
  const candidates: MemoryCandidateInput[] = [];
  const seenTargets = new Set<string>();

  for (const line of lines) {
    let picked = 0;
    for (const mem of memories) {
      if (seenTargets.has(mem.id)) continue;
      if (!looksContradictory(line, mem.content)) continue;
      seenTargets.add(mem.id);
      candidates.push({
        action: 'supersede',
        memoryType: 'agent',
        kind: mem.kind,
        scopeType: 'agent',
        scopeId: mem.agentId || userId,
        agentId: mem.agentId,
        conversationId: null,
        title: `档案对账：建议停用旧记忆`,
        content: line,
        targetIds: [mem.id],
        // 手改档案无消息 id 证据，用 manual 源，跳过消息证据校验但仍停在人审（supersede 不自动批准）。
        sourceType: 'manual',
        risk: 'medium',
        confidence: 0.5,
        // 幂等键含目标记忆 id，避免同一手改行多个冲突目标相互覆盖。
        idempotencyKey: `profile-reconcile:${userId}:${mem.id}:${line}`,
        source: {
          viaProfileEdit: true,
          spaceId,
          authority: 'user_profile',
          evidenceQuote: line,
          conflictsMemoryId: mem.id,
          conflictsMemoryContent: mem.content,
        },
        reasons: ['用户在空间档案中手改了长期事实，疑似与此条自动记忆的取值矛盾。确认后置换旧记忆（旧记忆进入可恢复墓碑）。'],
      });
      if (++picked >= maxPerLine) break;
    }
  }

  if (!candidates.length) return 0;
  try {
    const r = await submitMemoryCandidates(userId, candidates);
    if (r.created) logger.info(`[profile-reconcile] 空间 ${spaceId} 手改触发 ${r.created} 条对账候选（待人工确认）`);
    return r.created;
  } catch (e: any) {
    logger.warn('[profile-reconcile] 对账候选提交失败（不影响档案写入）:', e?.message || e);
    return 0;
  }
}
