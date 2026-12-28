import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { v4 as uuid } from 'uuid';
import { db } from '../src/db.js';
import { storeMeetingReview, type MeetingReview } from '../src/services/meeting-review.js';
import {
  backfillMeetingItems,
  searchMeetingItems,
  setMeetingItemStatus,
  traceTopic,
} from '../src/services/meeting-archaeology.js';

const USER = 'u_arch_test';
const USER_B = 'u_arch_test_b';
const noteIds: string[] = [];

function review(over: Partial<MeetingReview> = {}): MeetingReview {
  return {
    version: 1,
    title: '例会',
    generatedAt: Date.now(),
    decisions: [
      { id: 'd1', text: '决定采用 SQLite 投影表', evidence: '「就建一张表吧」' },
      { id: 'd2', text: '日报走用户自建定时任务', evidence: '「别在服务端加定时器」' },
    ],
    actions: [
      { id: 'a1', text: '补齐分发单测', owner: '张三', due: '下周三', evidence: '「张三下周搞定」' },
    ],
    openQuestions: [
      { id: 'q1', text: 'AGENTS.md 要不要进 git', evidence: '「这个还没定」' },
    ],
    ...over,
  };
}

function makeNote(title: string, occurredAt: number, userId = USER): string {
  const id = uuid();
  db.prepare(
    'INSERT INTO note (id, user_id, kind, title, content, data_json, source, occurred_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, 'note', title, '正文', '{}', 'manual', occurredAt, occurredAt, occurredAt);
  noteIds.push(id);
  return id;
}

beforeEach(() => {
  for (const u of [USER, USER_B]) {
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

describe('决策考古：索引与真相源同步', () => {
  it('★ 同一笔记重跑收口 ⇒ 只剩最新一套（不留历史副本）', () => {
    const noteId = makeNote('第一次例会', Date.now());
    storeMeetingReview(USER, noteId, review());
    expect(searchMeetingItems(USER, {}).length).toBe(4);
    storeMeetingReview(USER, noteId, review({ decisions: [{ id: 'd9', text: '只留这一条决议', evidence: 'x' }] }));
    const rows = searchMeetingItems(USER, {});
    // 注意：review() 的默认 actions/openQuestions 仍在（只替换了 decisions），所以总数是 3 而不是 1；
    // 关键断言是「同一 noteId 不会留下两套决议」。
    expect(rows.filter((r) => r.kind === 'decision')).toHaveLength(1);
    expect(rows.find((r) => r.text === '决定采用 SQLite 投影表')).toBeUndefined();
    expect(rows).toHaveLength(3);
  });

  it('kind / owner / status / 关键词过滤', () => {
    const noteId = makeNote('规划会', Date.now());
    storeMeetingReview(USER, noteId, review());
    expect(searchMeetingItems(USER, { kind: 'action' })).toHaveLength(1);
    expect(searchMeetingItems(USER, { kind: 'decision' })).toHaveLength(2);
    expect(searchMeetingItems(USER, { owner: '张三' })).toHaveLength(1);
    expect(searchMeetingItems(USER, { owner: '李四' })).toHaveLength(0);
    expect(searchMeetingItems(USER, { text: 'SQLite' })).toHaveLength(1);
    expect(searchMeetingItems(USER, { status: 'done' })).toHaveLength(0);
  });

  it('状态流转只影响自己，且非法状态被拒', () => {
    const noteId = makeNote('状态会', Date.now());
    storeMeetingReview(USER, noteId, review({ openQuestions: [], actions: [] }));
    const [row] = searchMeetingItems(USER, { kind: 'decision' });
    expect(setMeetingItemStatus(USER, row.id, 'done')).toBe(true);
    expect(searchMeetingItems(USER, { kind: 'decision', status: 'done' })).toHaveLength(1);
    expect(setMeetingItemStatus(USER, row.id, 'whatever')).toBe(false);
    // 另一条未受影响
    expect(searchMeetingItems(USER, { kind: 'decision', status: 'open' }).length).toBeGreaterThan(0);
  });

  it('★ 跨用户隔离：B 查不到 A 的条目', () => {
    const noteId = makeNote('A 的会议', Date.now());
    storeMeetingReview(USER, noteId, review());
    expect(searchMeetingItems(USER_B, {}).length).toBe(0);
    expect(traceTopic(USER_B, 'SQLite 投影表')).toHaveLength(0);
  });
});

describe('决策考古：演化链', () => {
  it('同一话题按时间升序跨会议排列', () => {
    const t0 = Date.parse('2026-10-01T10:00:00Z');
    const n1 = makeNote('十月会议', t0);
    const n2 = makeNote('十二月会议', t0 + 60 * 86400000);
    storeMeetingReview(USER, n1, review({
      decisions: [{ id: 'x1', text: '先不上投影表，用 data_json', evidence: '' }],
      actions: [], openQuestions: [],
    }));
    storeMeetingReview(USER, n2, review({
      decisions: [{ id: 'x2', text: '改为上投影表', evidence: '' }],
      actions: [], openQuestions: [],
    }));
    const chain = traceTopic(USER, '投影表');
    expect(chain.length).toBeGreaterThanOrEqual(2);
    expect(chain[0].occurredAt).toBeLessThan(chain[chain.length - 1].occurredAt);
    expect(chain[0].text).toContain('先不上');
  });

  it('空话题不查全表', () => {
    const noteId = makeNote('空话题会', Date.now());
    storeMeetingReview(USER, noteId, review());
    expect(traceTopic(USER, '   ')).toHaveLength(0);
  });
});

describe('决策考古：历史回填', () => {
  it('把只存在 data_json 里的旧收口灌进索引表，且只跑一次', () => {
    const noteId = makeNote('历史会议', Date.now());
    // ★ 真实形态：meetingReviewJson 的值本身是**字符串**（storeMeetingReview 存 JSON.stringify 的结果）
    db.prepare('UPDATE note SET data_json = ? WHERE id = ?').run(
      JSON.stringify({ meetingReviewJson: JSON.stringify(review()) }),
      noteId,
    );
    expect(searchMeetingItems(USER, {}).length).toBe(0);
    const first = backfillMeetingItems(USER);
    expect(first.written).toBeGreaterThan(0);
    expect(searchMeetingItems(USER, {}).length).toBe(4);
    // 第二次直接跳过（不产生重复）
    const second = backfillMeetingItems(USER);
    expect(second.scanned).toBe(0);
    expect(searchMeetingItems(USER, {}).length).toBe(4);
  });

  it('坏收口数据只跳过该条，不影响整体', () => {
    const noteId = makeNote('坏数据会议', Date.now());
    // 外层是合法 JSON、内层收口串坏了 ⇒ readMeetingReview 返回 null ⇒ skipped
    db.prepare('UPDATE note SET data_json = ? WHERE id = ?').run(
      JSON.stringify({ meetingReviewJson: '{坏掉的' }),
      noteId,
    );
    const r = backfillMeetingItems(USER);
    expect(r.scanned).toBe(1);
    expect(r.written).toBe(0);
    expect(r.skipped).toBe(1);
  });
});
