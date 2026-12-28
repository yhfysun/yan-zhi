/**
 * 笔记检索面（2026-12-28，机制参考 Anarlog 的 MCP 接入）
 *
 * ★ 为什么只要注册工具、不用另写一套 MCP：inbound MCP 的 tools/list 直接取
 *   getToolRegistry()（mcp/inbound-server.ts:69），tools/call 也走注册表（:147），
 *   只读权限与 access key 校验都已在链路上 —— 注册即同时对外部 MCP 客户端和内部 agent 生效。
 *
 * 三个工具全部只读，且一律按 ctx.userId 过滤：
 *   ctx.userId 缺失时 **失败关闭**（不回落到 'guest'）—— 否则多用户部署下
 *   一次未带身份的调用就能读到别人的全部笔记。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { getNote } from '../notes/service.js';
import { readMeetingReview } from '../services/meeting-review.js';
import { searchMeetingItems, type MeetingItemKind } from '../services/meeting-archaeology.js';
import { db } from '../db.js';

export const notesIntelManifest: PluginManifest = {
  id: 'notes-intel',
  name: '笔记与会议决策检索',
  version: '0.1.0',
  category: '效率',
  description: '向已签发 access key 的外部 MCP 客户端与内部 agent 提供笔记检索、会议收口与跨会议决策考古（只读）。',
  permissions: [],
  contributes: {},
};

function textResult(payload: unknown, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], isError };
}

/** 失败关闭：拿不到调用者身份就不给读 */
function requireUserId(ctx?: { userId?: string }): string | null {
  const uid = String(ctx?.userId || '').trim();
  return uid || null;
}

const MAX_TEXT = 400;

function truncate(value: unknown, max = MAX_TEXT): string {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export const notesIntelModule: PluginModule = {
  activate(ctx) {
    ctx.registerTool({
      name: 'notes_search',
      description:
        '按关键词检索当前用户的笔记与计划（标题 + 正文）。只读、只返回摘要，最多 20 条。'
        + '用于回答「我之前记过什么」「哪篇笔记提到过 X」。',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '检索关键词（必填，1~100 字）。' },
          kind: { type: 'string', description: '可选：note（笔记）或 plan（计划）。' },
          limit: { type: 'number', description: '返回条数，默认 10，最大 20。' },
        },
        required: ['text'],
      },
      execute: async (args, toolCtx) => {
        const userId = requireUserId(toolCtx);
        if (!userId) return textResult({ error: 'UNAUTHENTICATED' }, true);
        const q = String(args?.text || '').trim().slice(0, 100);
        if (!q) return textResult({ error: 'MISSING_TEXT' }, true);
        const limit = Math.min(20, Math.max(1, Number(args?.limit) || 10));
        const kind = args?.kind === 'plan' ? 'plan' : args?.kind === 'note' ? 'note' : undefined;
        const rows = db.prepare(
          `SELECT id, title, content, kind, occurred_at, updated_at FROM note
             WHERE user_id = ? AND deleted_at IS NULL AND locked = 0
               AND (title LIKE ? OR content LIKE ?)
               ${kind ? 'AND kind = ?' : ''}
             ORDER BY updated_at DESC LIMIT ?`,
        ).all(...(kind ? [userId, `%${q}%`, `%${q}%`, kind, limit] : [userId, `%${q}%`, `%${q}%`, limit])) as Array<{
          id: string; title: string; content: string; kind: string; occurred_at: number | null; updated_at: number;
        }>;
        return textResult({
          query: q,
          total: rows.length,
          items: rows.map((r) => ({
            noteId: r.id,
            title: truncate(r.title, 120),
            kind: r.kind,
            excerpt: truncate(r.content),
            updatedAt: r.updated_at,
          })),
        });
      },
    });

    ctx.registerTool({
      name: 'meeting_review_get',
      description:
        '读取某篇会议笔记的收口结果：已达成的决议、行动项（含负责人/截止时间）、未决问题，以及每条的原文依据。'
        + '只读，noteId 必须是当前用户自己的笔记。',
      inputSchema: {
        type: 'object',
        properties: {
          noteId: { type: 'string', description: '笔记 id（notes_search 返回的 noteId）。' },
        },
        required: ['noteId'],
      },
      execute: async (args, toolCtx) => {
        const userId = requireUserId(toolCtx);
        if (!userId) return textResult({ error: 'UNAUTHENTICATED' }, true);
        const noteId = String(args?.noteId || '').trim();
        if (!noteId) return textResult({ error: 'MISSING_NOTE_ID' }, true);
        const note = getNote(userId, noteId);
        if (!note) return textResult({ error: 'NOTE_NOT_FOUND' }, true);
        const review = readMeetingReview(note);
        if (!review) return textResult({ noteId, title: note.title, review: null, hint: '该笔记还没有收口结果' });
        return textResult({
          noteId,
          title: note.title,
          review: {
            generatedAt: review.generatedAt,
            decisions: review.decisions.map((d) => ({ text: truncate(d.text, 300), evidence: truncate(d.evidence, 200) })),
            actions: review.actions.map((a) => ({
              text: truncate(a.text, 300), owner: a.owner || '', due: a.due || '', evidence: truncate(a.evidence, 200),
            })),
            openQuestions: review.openQuestions.map((q) => ({ text: truncate(q.text, 300), evidence: truncate(q.evidence, 200) })),
          },
        });
      },
    });

    ctx.registerTool({
      name: 'meeting_items_search',
      description:
        '跨会议检索决策/行动项/未决问题（「决策考古」）。可传多个条件，命中的是投影索引表，'
        + '因此能查到历史上不同会议里的同一类条目。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'decision | action | question，留空 = 全部。' },
          text: { type: 'string', description: '关键词（条目正文或原文依据里包含它）。' },
          owner: { type: 'string', description: '负责人包含匹配。' },
          status: { type: 'string', description: 'open | done | waived，留空 = 全部。' },
          since: { type: 'number', description: '起始时间（毫秒时间戳）。' },
          limit: { type: 'number', description: '返回条数，默认 20，最大 100。' },
        },
      },
      execute: async (args, toolCtx) => {
        const userId = requireUserId(toolCtx);
        if (!userId) return textResult({ error: 'UNAUTHENTICATED' }, true);
        const limit = Math.min(100, Math.max(1, Number(args?.limit) || 20));
        const rows = searchMeetingItems(userId, {
          kind: (['decision', 'action', 'question'] as const).includes(args?.kind as MeetingItemKind) ? args.kind as MeetingItemKind : undefined,
          text: String(args?.text || '').slice(0, 200) || undefined,
          owner: String(args?.owner || '').slice(0, 80) || undefined,
          status: (['open', 'done', 'waived'] as const).includes(args?.status as any) ? String(args.status) : undefined,
          since: Number(args?.since) || undefined,
          limit,
        });
        return textResult({
          total: rows.length,
          items: rows.map((r) => ({
            itemId: r.id,
            noteId: r.noteId,
            noteTitle: truncate(r.noteTitle, 120),
            kind: r.kind,
            text: truncate(r.text, 300),
            evidence: truncate(r.evidence, 200),
            owner: r.owner,
            due: r.due,
            status: r.status,
            occurredAt: r.occurredAt,
          })),
        });
      },
    });

    ctx.log('notes-intel：已注册 3 个只读检索工具');
  },
};
