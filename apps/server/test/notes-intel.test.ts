import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { v4 as uuid } from 'uuid';
import { db } from '../src/db.js';
import { notesIntelModule } from '../src/plugins/notes-intel.js';
import { storeMeetingReview, type MeetingReview } from '../src/services/meeting-review.js';

const USER_A = 'u_intel_a';
const USER_B = 'u_intel_b';
const noteIds: string[] = [];

interface Registered {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>, ctx?: { userId?: string }) => Promise<{
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  }>;
}

function activate(): Map<string, Registered> {
  const tools = new Map<string, Registered>();
  const ctx = {
    log: () => {},
    registerTool: (def: Registered) => { tools.set(def.name, def); return { dispose: () => {} }; },
  };
  (notesIntelModule.activate as (c: unknown) => void)(ctx as never);
  return tools;
}

function payload(result: Awaited<ReturnType<Registered['execute']>>) {
  return JSON.parse(result.content[0].text);
}

function makeNote(userId: string, title: string, content: string): string {
  const id = uuid();
  db.prepare(
    'INSERT INTO note (id, user_id, kind, title, content, data_json, source, occurred_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, 'note', title, content, '{}', 'manual', Date.now(), Date.now(), Date.now());
  noteIds.push(id);
  return id;
}

const review = (note: string): MeetingReview => ({
  version: 1,
  title: '考古会',
  generatedAt: Date.now(),
  decisions: [{ id: 'd1', text: `决议 ${note}`, evidence: '原话' }],
  actions: [{ id: 'a1', text: '行动项', owner: '张三', due: '', evidence: '' }],
  openQuestions: [],
});

beforeEach(() => {
  for (const u of [USER_A, USER_B]) {
    db.prepare('INSERT OR IGNORE INTO user (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(u, u, u, 'x', Date.now());
  }
});

afterEach(() => {
  for (const id of noteIds) db.prepare('DELETE FROM note_meeting_item WHERE note_id = ?').run(id);
  for (const id of noteIds) db.prepare('DELETE FROM note WHERE id = ?').run(id);
  noteIds.length = 0;
  db.prepare('DELETE FROM app_config WHERE key LIKE ?').run('meeting.backfill.doneAt:%');
});

describe('notes-intel：注册形态', () => {
  it('activate 后注册三个只读检索工具', () => {
    const tools = activate();
    expect([...tools.keys()].sort()).toEqual(['meeting_items_search', 'meeting_review_get', 'notes_search']);
    for (const t of tools.values()) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe('object');
    }
  });
});

describe('notes-intel：身份与隔离（失败关闭）', () => {
  it('★ 没有 ctx.userId 时一律拒绝，绝不回落到 guest', async () => {
    const tools = activate();
    makeNote('guest', '不该被读到', '内容');
    for (const name of ['notes_search', 'meeting_review_get', 'meeting_items_search']) {
      const r = await tools.get(name)!.execute({ text: '不该', noteId: 'x' }, undefined);
      expect(r.isError, name).toBe(true);
      expect(payload(r).error, name).toBe('UNAUTHENTICATED');
    }
  });

  it('A 的笔记不会出现在 B 的检索结果里', async () => {
    const tools = activate();
    makeNote(USER_A, 'Alpha 的芯片结论', '提到了芯片');
    makeNote(USER_B, 'Beta 的会议纪要', '也提到了芯片');
    const r = await tools.get('notes_search')!.execute({ text: '芯片' }, { userId: USER_B });
    const data = payload(r);
    expect(data.items.map((i: { title: string }) => i.title)).toEqual(['Beta 的会议纪要']);
  });

  it('读取不属于自己的 noteId ⇒ NOTE_NOT_FOUND（getNote 按用户过滤）', async () => {
    const tools = activate();
    const noteId = makeNote(USER_A, '别人的会议', '正文');
    const r = await tools.get('meeting_review_get')!.execute({ noteId }, { userId: USER_B });
    expect(r.isError).toBe(true);
    expect(payload(r).error).toBe('NOTE_NOT_FOUND');
  });
});

describe('notes-intel：工具输出', () => {
  it('notes_search 缺关键词时报错而不是全表扫', async () => {
    const tools = activate();
    const r = await tools.get('notes_search')!.execute({ text: '  ' }, { userId: USER_A });
    expect(r.isError).toBe(true);
    expect(payload(r).error).toBe('MISSING_TEXT');
  });

  it('meeting_review_get 返回决议/行动项/未决问题与原文依据', async () => {
    const tools = activate();
    const noteId = makeNote(USER_A, '收口会', '正文');
    storeMeetingReview(USER_A, noteId, review('一'));
    const r = await tools.get('meeting_review_get')!.execute({ noteId }, { userId: USER_A });
    const data = payload(r);
    expect(data.review.decisions[0].text).toContain('决议 一');
    expect(data.review.actions[0].owner).toBe('张三');
  });

  it('未收口的笔记给出 review:null 与提示，不当作错误', async () => {
    const tools = activate();
    const noteId = makeNote(USER_A, '没收口的会', '正文');
    const r = await tools.get('meeting_review_get')!.execute({ noteId }, { userId: USER_A });
    expect(r.isError).toBeFalsy();
    const data = payload(r);
    expect(data.review).toBeNull();
    expect(data.hint).toContain('还没有收口');
  });

  it('meeting_items_search 走索引表并可按 kind 过滤', async () => {
    const tools = activate();
    const noteId = makeNote(USER_A, '考古会', '正文');
    storeMeetingReview(USER_A, noteId, review('二'));
    const all = payload(await tools.get('meeting_items_search')!.execute({}, { userId: USER_A }));
    expect(all.total).toBe(2);
    const onlyAction = payload(await tools.get('meeting_items_search')!.execute({ kind: 'action' }, { userId: USER_A }));
    expect(onlyAction.items[0].owner).toBe('张三');
    // 非法 kind 被忽略而非拼进 SQL
    const weird = payload(await tools.get('meeting_items_search')!.execute({ kind: 'DROP TABLE' }, { userId: USER_A }));
    expect(weird.total).toBe(2);
  });

  it('limit 有上限，不能被用来一次拖走全部数据', async () => {
    const tools = activate();
    const noteId = makeNote(USER_A, '大会', '正文');
    storeMeetingReview(USER_A, noteId, review('三'));
    const r = payload(await tools.get('notes_search')!.execute({ text: '正文', limit: 100000 }, { userId: USER_A }));
    expect(r.items.length).toBeLessThanOrEqual(20);
  });
});
