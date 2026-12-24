// 回归：每条 assistant 消息持久化「真实执行模型」，且列表投影能读回。
// 修复 bug：消息头此前显示会话当前选择的模型，切模型后历史消息标签跟着变/丢失。
import { describe, it, expect, beforeAll } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fsSync from 'node:fs';

process.env.DATA_DIR = fsSync.mkdtempSync(path.join(os.tmpdir(), 'yz-msg-model-'));

let db: typeof import('../src/db.js').db;
let MESSAGE_LIST_COLS: string;
let insertMessage: typeof import('../src/llm-task-manager.js').insertMessage;
let updateMessageModel: typeof import('../src/llm-task-manager.js').updateMessageModel;

beforeAll(async () => {
  ({ db, MESSAGE_LIST_COLS } = await import('../src/db.js'));
  ({ insertMessage, updateMessageModel } = await import('../src/llm-task-manager.js'));
});

describe('message.model_id 落库 + 列表投影可读回', () => {
  it('insertMessage 写入 modelId 后，用 MESSAGE_LIST_COLS 能读到该列', () => {
    const now = Date.now();
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)')
      .run('guest', 'guest', '!test');
    db.prepare('INSERT OR IGNORE INTO conversation (id, title, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('c_model', '模型标签测试', 'guest', now, now);

    const mid = insertMessage('c_model', 'guest', 'assistant', '正文', { modelId: 'model_qwen_max' });

    // 投影必须包含新列，否则历史加载拿不到 → 头标签仍会回退到会话模型。
    expect(MESSAGE_LIST_COLS).toContain('model_id');

    const row = db.prepare(`SELECT ${MESSAGE_LIST_COLS} FROM message WHERE id = ?`).get(mid) as { model_id?: string };
    expect(row.model_id).toBe('model_qwen_max');
  });

  it('未传 modelId 时列为空（旧数据/系统提示条），展示端据此回退', () => {
    const mid = insertMessage('c_model', 'guest', 'assistant', '无模型', {});
    const row = db.prepare('SELECT model_id FROM message WHERE id = ?').get(mid) as { model_id: string | null };
    expect(row.model_id).toBeNull();
  });

  it('候选池故障转移后可把助手消息改成真实执行的备用模型', () => {
    const mid = insertMessage('c_model', 'guest', 'assistant', '正文', { modelId: 'model_primary' });
    updateMessageModel(mid, 'model_fallback');
    const row = db.prepare('SELECT model_id FROM message WHERE id = ?').get(mid) as { model_id: string | null };
    expect(row.model_id).toBe('model_fallback');
  });
});
