import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { insertMessage, loadMessages } from '../src/llm-task-manager.js';

const USER_ID = 'u_provider_state_test';
const CONV_ID = 'conv_provider_state_test';

describe('providerState 持久化', () => {
  beforeAll(() => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'provider_state_test', '!test-no-login', 0);
    db.prepare('DELETE FROM message WHERE conversation_id = ?').run(CONV_ID);
    db.prepare('DELETE FROM conversation WHERE id = ?').run(CONV_ID);
    db.prepare(
      'INSERT INTO conversation (id, user_id, title, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(CONV_ID, USER_ID, 'provider state test', 'default', 1, 1);
  });

  afterAll(() => {
    db.prepare('DELETE FROM message WHERE conversation_id = ?').run(CONV_ID);
    db.prepare('DELETE FROM conversation WHERE id = ?').run(CONV_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('assistant 的加密 reasoning 条目随消息落库并可恢复', () => {
    const providerState = {
      codexReasoningItems: [{
        type: 'reasoning',
        id: 'rs_persisted',
        encrypted_content: 'sealed-provider-state',
        summary: [],
      }],
    };
    const id = insertMessage(CONV_ID, USER_ID, 'assistant', '', { providerState });
    const restored = loadMessages(CONV_ID).find((message) => message.id === id);
    expect(restored?.providerState).toEqual(providerState);
  });
});
