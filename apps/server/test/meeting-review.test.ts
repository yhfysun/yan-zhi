import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { createNote, deleteNote, updateNote } from '../src/notes/service.js';
import {
  commitMeetingActions,
  parseMeetingReviewOutput,
  readMeetingReview,
} from '../src/services/meeting-review.js';

const userId = 'guest';
const createdNotes: string[] = [];
const createdConversations: string[] = [];

afterEach(() => {
  for (const id of createdConversations.splice(0)) {
    db.prepare('DELETE FROM conversation WHERE id = ?').run(id);
  }
  for (const id of createdNotes.splice(0)) {
    try { deleteNote(userId, id); } catch { /* 已清理 */ }
  }
});

describe('会议收口', () => {
  it('只解析模型返回的 JSON，并保留“未明确就为空”的负责人与时间', () => {
    const review = parseMeetingReviewOutput(
      '```json\n{"decisions":[{"text":"周五上线测试版","evidence":"那就周五上线测试版"}],'
      + '"actions":[{"text":"发出邀请","evidence":"Mina 明天发邀请"},{"text":"整理数据"}],'
      + '"openQuestions":[{"text":"是否开放给企业客户"}]}\n```',
      '版本讨论会',
      1_700_000_000_000,
    );
    expect(review.decisions[0]).toMatchObject({ id: 'd1', text: '周五上线测试版' });
    expect(review.actions[0]).toMatchObject({ id: 'a1', text: '发出邀请', owner: '', due: '' });
    expect(review.actions[1]).toMatchObject({ id: 'a2', text: '整理数据', evidence: '' });
    expect(review.openQuestions[0]).toMatchObject({ id: 'q1', text: '是否开放给企业客户' });
  });

  it('模型输出非 JSON 时明确报错，不把文本猜测成行动项', () => {
    expect(() => parseMeetingReviewOutput('明天 Mina 发邀请，周五上线。', '会议')).toThrow(/JSON/);
  });

  it('确认后创建办公模式任务，重复提交同一行动项不会重复建任务', () => {
    const note = createNote(userId, {
      title: '版本讨论会',
      content: '需要 Mina 发邀请，周五上线测试版。',
      source: 'manual',
    });
    createdNotes.push(note.id);
    const review = parseMeetingReviewOutput(JSON.stringify({
      decisions: [{ text: '周五上线测试版', evidence: '那就周五上线测试版' }],
      actions: [{
        text: 'Mina 发出测试邀请',
        owner: 'Mina',
        due: '明天中午前',
        evidence: 'Mina 明天中午前发邀请',
      }],
      openQuestions: [],
    }), note.title);
    updateNote(userId, note.id, { data: { meetingReviewJson: JSON.stringify(review) } });

    const first = commitMeetingActions(userId, note.id, ['a1'], 'local_desktop');
    expect(first.created).toHaveLength(1);
    expect(first.review.actions[0].taskConversationId).toBeTruthy();
    const convId = first.created[0].conversationId;
    createdConversations.push(convId);
    const row = db.prepare('SELECT mode, modes_json, platform_id, model_id, source_meta_json FROM conversation WHERE id = ?').get(convId) as any;
    expect(row.mode).toBe('office');
    expect(row.modes_json).toBeNull();
    expect(JSON.parse(row.source_meta_json)).toMatchObject({
      meetingAction: true,
      noteId: note.id,
      actionId: 'a1',
      owner: 'Mina',
      due: '明天中午前',
    });

    const second = commitMeetingActions(userId, note.id, ['a1'], 'local_desktop');
    expect(second.created).toHaveLength(0);
    expect(second.skipped).toEqual(['a1']);
    const stored = readMeetingReview({
      data: { meetingReviewJson: JSON.stringify(first.review) },
    });
    expect(stored?.actions[0].taskConversationId).toBe(convId);
  });
});
