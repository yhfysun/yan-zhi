import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { getNote, updateNote, type NoteItem } from '../notes/service.js';
import { callModel } from './memory-llm.js';
import { modelPriorityOrderSql } from './model-ranking.js';

export interface MeetingReviewDecision {
  id: string;
  text: string;
  evidence: string;
}

export interface MeetingReviewAction {
  id: string;
  text: string;
  owner: string;
  due: string;
  evidence: string;
  taskConversationId?: string;
}

export interface MeetingReviewQuestion {
  id: string;
  text: string;
  evidence: string;
}

export interface MeetingReview {
  version: 1;
  title: string;
  generatedAt: number;
  decisions: MeetingReviewDecision[];
  actions: MeetingReviewAction[];
  openQuestions: MeetingReviewQuestion[];
  committedAt?: number;
}

const TRANSCRIPT_LIMIT = 60_000;
const MAX_DECISIONS = 12;
const MAX_ACTIONS = 20;
const MAX_QUESTIONS = 12;

function cleanText(value: unknown, max = 500): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanEvidence(value: unknown): string {
  return cleanText(value, 240);
}

function extractJsonObject(raw: string): string {
  const text = String(raw || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON 对象');
  return text.slice(start, end + 1);
}

export function parseMeetingReviewOutput(raw: string, title: string, now = Date.now()): MeetingReview {
  let parsed: any;
  try {
    parsed = JSON.parse(extractJsonObject(raw));
  } catch (e: any) {
    throw new Error(`会议行动项 JSON 解析失败：${e?.message || e}`);
  }

  const decisions: MeetingReviewDecision[] = Array.isArray(parsed?.decisions)
    ? parsed.decisions.flatMap((item: unknown, index: number) => {
      const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      const text = cleanText(row.text);
      return text ? [{ id: `d${index + 1}`, text, evidence: cleanEvidence(row.evidence) }] : [];
    }).slice(0, MAX_DECISIONS)
    : [];

  const actions: MeetingReviewAction[] = Array.isArray(parsed?.actions)
    ? parsed.actions.flatMap((item: unknown, index: number) => {
      const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      const text = cleanText(row.text);
      return text ? [{
        id: `a${index + 1}`,
        text,
        owner: cleanText(row.owner, 80),
        due: cleanText(row.due, 120),
        evidence: cleanEvidence(row.evidence),
      }] : [];
    }).slice(0, MAX_ACTIONS)
    : [];

  const openQuestions: MeetingReviewQuestion[] = Array.isArray(parsed?.openQuestions)
    ? parsed.openQuestions.flatMap((item: unknown, index: number) => {
      const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      const text = cleanText(row.text);
      return text ? [{ id: `q${index + 1}`, text, evidence: cleanEvidence(row.evidence) }] : [];
    }).slice(0, MAX_QUESTIONS)
    : [];

  return {
    version: 1,
    title: cleanText(title, 120) || '会议记录',
    generatedAt: now,
    decisions,
    actions,
    openQuestions,
  };
}

export async function extractMeetingReview(
  model: any,
  input: { transcript: string; title: string },
): Promise<MeetingReview> {
  const transcript = String(input.transcript || '').trim();
  if (!transcript) throw new Error('转写文本为空');
  const trimmed = transcript.length > TRANSCRIPT_LIMIT
    ? transcript.slice(0, TRANSCRIPT_LIMIT) + '\n…（转写过长已截断）'
    : transcript;
  const raw = await callModel(model, [
    {
      role: 'system',
      content: [
        '你是会议收口整理员。只根据给定转写提取信息，不推测、不补写。',
        '只输出一个 JSON 对象，不要 Markdown 代码块、解释或额外文字。',
        '格式：',
        '{"decisions":[{"text":"已达成的明确决定","evidence":"原文短引"}],'
        + '"actions":[{"text":"具体行动项","owner":"明确出现的负责人，没有就空字符串","due":"明确出现的时间，没有就空字符串","evidence":"原文短引"}],'
        + '"openQuestions":[{"text":"尚未解决的问题","evidence":"原文短引"}]}',
        '规则：',
        '1. 决议必须是会议中已经同意或明确拍板的事项，讨论意见不算决议。',
        '2. 行动项必须是有人准备去做的下一步；不要把普通建议自动变成行动项。',
        '3. 负责人和截止时间只说原话里明确出现的内容，没有就留空，绝不猜测。',
        '4. evidence 只摘录能支持该条目的最短原文片段；找不到依据就不要输出该条。',
        '5. 没有内容时对应数组返回 []，严禁编造凑数。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `会议标题：${cleanText(input.title, 120) || '会议记录'}\n\n===== 转写原文 =====\n${trimmed}`,
    },
  ]);
  return parseMeetingReviewOutput(raw, input.title);
}

export function readMeetingReview(note: Pick<NoteItem, 'data'>): MeetingReview | null {
  const raw = note.data?.meetingReviewJson;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as MeetingReview;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.decisions)
      || !Array.isArray(parsed.actions) || !Array.isArray(parsed.openQuestions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 把收口结果投影到 note_meeting_item（跨会议检索用）。
 * ★ 先删同 noteId 的旧条目再插：一次收口 = 一套条目。
 *   与 updateNote 必须在同一事务里 —— 中途失败留下「笔记已更新但索引是旧的」
 *   比整体失败更难排查（重跑一次收口会变成两套条目）。
 */
function syncMeetingItemRows(userId: string, noteId: string, review: MeetingReview, occurredAt: number): void {
  db.prepare('DELETE FROM note_meeting_item WHERE note_id = ?').run(noteId);
  const insert = db.prepare(
    'INSERT INTO note_meeting_item (id, user_id, note_id, kind, text, evidence, owner, due, status, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const now = Date.now();
  for (const d of review.decisions) {
    insert.run(uuid(), userId, noteId, 'decision', d.text, d.evidence || '', '', '', 'open', occurredAt, now);
  }
  for (const a of review.actions) {
    insert.run(uuid(), userId, noteId, 'action', a.text, a.evidence || '', a.owner || '', a.due || '', 'open', occurredAt, now);
  }
  for (const q of review.openQuestions) {
    insert.run(uuid(), userId, noteId, 'question', q.text, q.evidence || '', '', '', 'open', occurredAt, now);
  }
}

export function storeMeetingReview(userId: string, noteId: string, review: MeetingReview): NoteItem {
  const note = getNote(userId, noteId);
  if (!note) throw new Error('笔记不存在');
  const occurredAt = Number(note.occurredAt) || Number(note.createdAt) || review.generatedAt || Date.now();
  const run = db.transaction(() => {
    const updated = updateNote(userId, noteId, {
      data: {
        ...note.data,
        meetingReviewJson: JSON.stringify(review),
      },
    });
    syncMeetingItemRows(userId, noteId, review, occurredAt);
    return updated;
  });
  return run();
}

function actionTitle(action: MeetingReviewAction): string {
  return action.text.replace(/\s+/g, ' ').trim().slice(0, 80) || '会议行动项';
}

export function commitMeetingActions(
  userId: string,
  noteId: string,
  actionIds: string[],
  executionProfile: string | null,
): {
  review: MeetingReview;
  created: Array<{ actionId: string; conversationId: string; title: string }>;
  skipped: string[];
} {
  const note = getNote(userId, noteId);
  if (!note) throw new Error('笔记不存在');
  const review = readMeetingReview(note);
  if (!review) throw new Error('这条笔记还没有会议行动项');
  const selected = new Set(actionIds.map(String).filter(Boolean));
  if (!selected.size) throw new Error('请至少勾选一个行动项');

  const model = db.prepare(
    `SELECT m.id, m.platform_id
     FROM model m JOIN platform p ON p.id = m.platform_id
     WHERE m.user_id = ? AND m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
     ORDER BY ${modelPriorityOrderSql('m')}, CASE WHEN m.is_default = 1 AND p.is_builtin = 0 THEN 0
                   WHEN m.is_default = 1 THEN 1 ELSE 2 END, m.created_at ASC
     LIMIT 1`,
  ).get(userId) as { id: string; platform_id: string } | undefined;
  const hasDefaultAgent = !!db.prepare(
    "SELECT 1 FROM agent WHERE id = 'a_default_assistant' AND (user_id = ? OR is_public = 1)",
  ).get(userId);
  const created: Array<{ actionId: string; conversationId: string; title: string }> = [];
  const skipped: string[] = [];
  const now = Date.now();

  const tx = db.transaction(() => {
    for (const action of review.actions) {
      if (!selected.has(action.id)) continue;
      if (action.taskConversationId) {
        skipped.push(action.id);
        continue;
      }
      const conversationId = uuid();
      const title = actionTitle(action);
      const meta = JSON.stringify({
        meetingAction: true,
        noteId,
        noteTitle: note.title,
        actionId: action.id,
        owner: action.owner,
        due: action.due,
        evidence: action.evidence,
      });
      db.prepare(
        `INSERT INTO conversation (
           id, user_id, title, agent_id, platform_id, model_id, space_id,
           mcp_servers_json, skill_ids_json, pinned, permission_mode, execution_profile,
           mode, modes_json, task_type, title_source, source, source_meta_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', '[]', 0, 'default', ?, 'office', NULL, NULL, NULL, NULL, ?, ?, ?)`,
      ).run(
        conversationId,
        userId,
        title,
        hasDefaultAgent ? 'a_default_assistant' : null,
        model?.platform_id || null,
        model?.id || null,
        executionProfile || null,
        meta,
        now,
        now,
      );
      action.taskConversationId = conversationId;
      created.push({ actionId: action.id, conversationId, title });
    }
    if (created.length) {
      review.committedAt = now;
      db.prepare('UPDATE note SET data_json = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
        JSON.stringify({
          ...note.data,
          meetingReviewJson: JSON.stringify(review),
        }),
        now,
        noteId,
        userId,
      );
    }
  });
  tx();
  return { review, created, skipped };
}
