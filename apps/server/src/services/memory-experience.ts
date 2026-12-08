// 任务收尾经验卡：把一次长任务的结论沉淀成可检索、可审核的结构化经验。
// 不绕过治理：只写 memory_candidate，由既有候选→决策→正式记忆链路决定生效。
// 四段固定结构（场景/问题/做法/结果）便于下一轮按同一口径复用。
import { randomUUID } from 'node:crypto';
import { createLogger } from './logger.js';
import { callModel, findDefaultModel } from './memory-llm.js';
import { submitMemoryCandidates } from './memory-candidates.js';
import { createMemoryNode, type MemoryNodeRow } from './memory-map.js';

const logger = createLogger('memory-experience');

export interface ExperienceCaptureInput {
  userId: string;
  conversationId: string;
  summary: string;
  outcome: 'completed' | 'max_steps' | 'aborted' | 'failed' | 'empty_args_loop' | 'loop_guard_stop';
  agentId?: string | null;
  spaceId?: string | null;
  taskType?: string | null;
}

export interface ExperienceCard {
  scene: string;
  problem: string;
  approach: string;
  result: string;
}

const FIELDS: Array<keyof ExperienceCard> = ['scene', 'problem', 'approach', 'result'];
const LABELS: Record<keyof ExperienceCard, string> = {
  scene: '场景', problem: '问题', approach: '做法', result: '结果',
};

function cut(text: string, max = 200): string {
  return String(text || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

/** 解析四段文本；缺任一段视为坏输出，本次不沉淀。 */
export function parseExperienceCard(raw: string): ExperienceCard | null {
  const card: Partial<ExperienceCard> = {};
  for (const line of String(raw || '').split('\n')) {
    const match = line.match(/^\s*(场景|问题|做法|结果)\s*[：:]\s*(.+)$/);
    if (!match) continue;
    const key = FIELDS.find((f) => LABELS[f] === match[1]);
    if (key && !card[key]) card[key] = cut(match[2]);
  }
  if (FIELDS.some((f) => !card[f])) return null;
  return card as ExperienceCard;
}

export function formatExperienceCard(card: ExperienceCard): string {
  return FIELDS.map((f) => `${LABELS[f]}：${card[f]}`).join('\n');
}

/** 用记忆整理同款模型生成经验卡；失败返回 null，绝不抛。 */
export async function buildExperienceCard(
  input: ExperienceCaptureInput,
  call?: (messages: Array<{ role: string; content: string }>) => Promise<string>,
): Promise<ExperienceCard | null> {
  const summary = String(input.summary || '').trim();
  if (!summary) return null;
  // 无可用模型时静默放弃（2026-12-08）：收尾是高频路径，每次都 warn 是噪音
  if (!call && !findDefaultModel(input.userId)) return null;
  const invoke = call || (async (messages) => {
    const model = findDefaultModel(input.userId);
    if (!model) throw new Error('没有可用的经验卡模型');
    return callModel(model, messages);
  });
  try {
    const raw = await invoke([
      {
        role: 'system',
        content: '你是经验卡整理器。把一次任务收尾结论整理成四段：场景、问题、做法、结果。'
          + '每段一行且不超过 120 字，保留具体命令/路径/参数/结论，不要客套、不要 Markdown。'
          + '严格按「场景：…\\n问题：…\\n做法：…\\n结果：…」输出。',
      },
      {
        role: 'user',
        content: `任务状态：${input.outcome}\n任务类型：${input.taskType || '一般任务'}\n收尾结论：\n${summary.slice(0, 4000)}`,
      },
    ]);
    return parseExperienceCard(raw);
  } catch (e: any) {
    logger.warn('[memory-experience] 经验卡生成失败:', e?.message || e);
    return null;
  }
}

/** 经验主题节点路径：按空间 + 任务类型分层，缺失时落 general。 */
export function experienceNodePath(spaceId?: string | null, taskType?: string | null): string {
  const seg = (v: string | null | undefined, fallback: string) => {
    const s = String(v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+|-+$/g, '');
    return s || fallback;
  };
  return `/experience/${seg(spaceId, 'personal')}/${seg(taskType, 'general')}`;
}

/**
 * 收尾挂接入口（fire-and-forget）。幂等键含 conv + taskType + outcome，
 * 同一会话重复收尾不会重复生成候选；候选带节点路径标记，审核后可在记忆地图看到来源。
 */
export async function captureMemoryExperience(
  input: ExperienceCaptureInput,
  call?: (messages: Array<{ role: string; content: string }>) => Promise<string>,
): Promise<{ created: number; pending: number }> {
  const card = await buildExperienceCard(input, call);
  if (!card) return { created: 0, pending: 0 };
  try {
    const path = experienceNodePath(input.spaceId, input.taskType);
    let node: MemoryNodeRow | undefined;
    try {
      node = createMemoryNode({
        userId: input.userId,
        title: `${input.taskType || '任务'}经验`,
        path,
        kind: 'experience',
        scopeType: input.spaceId ? 'space' : 'global',
        scopeId: input.spaceId || null,
        source: { source: 'memory-experience', conversationId: input.conversationId },
      });
    } catch { /* 节点创建失败不影响候选沉淀 */ }
    const result = await submitMemoryCandidates(input.userId, [{
      action: 'add',
      memoryType: input.agentId ? 'agent' : 'profile',
      kind: 'experience',
      scopeType: 'workspace',
      scopeId: input.spaceId || null,
      agentId: input.agentId || null,
      conversationId: input.conversationId,
      title: `经验：${card.scene.slice(0, 40)}`,
      content: formatExperienceCard(card),
      sourceType: 'assistant_inference',
      source: {
        source: 'memory-experience',
        conversationId: input.conversationId,
        outcome: input.outcome,
        taskType: input.taskType || null,
        nodePath: path,
        nodeId: node?.id || null,
      },
      reasons: ['任务收尾自动提炼的结构化经验，待确认后生效'],
      confidence: 0.7,
      risk: 'medium',
      idempotencyKey: `experience:${input.conversationId}:${input.taskType || 'general'}:${input.outcome}`,
    }]);
    return { created: result.created, pending: result.pending };
  } catch (e: any) {
    logger.warn('[memory-experience] 经验候选写入失败:', e?.message || e);
    return { created: 0, pending: 0 };
  }
}
