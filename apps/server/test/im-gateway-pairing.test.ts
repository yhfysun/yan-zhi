import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  defaultImCommandPolicy,
  executeImCommand,
  isImCommandAllowed,
  parseImCommand,
} from '../src/services/im-commands';
import {
  bindImSession,
  listImSessions,
  switchImSession,
} from '../src/services/im-session';
import {
  createImPairingCode,
  consumeImPairingCode,
  listImPairingCodes,
  revokeImPairingCode,
} from '../src/services/im-pairing';
import { ensureImAccessPolicy, listImAccessAttempts } from '../src/services/im-access';
import { handleImInbound } from '../src/services/im';
import { listImOutbox } from '../src/services/im-outbox';

function seedUser(): string {
  const userId = `user_${randomUUID()}`;
  db.prepare(
    'INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(userId, userId, 'x', Date.now());
  return userId;
}

function seedConnector(userId: string): string {
  const connectorId = `connector_${randomUUID()}`;
  db.prepare(
    `INSERT INTO im_connector (
       id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at
     ) VALUES (?, ?, 'feishu', '命令测试机器人', '{}', NULL, 1, ?, ?)`,
  ).run(connectorId, userId, Date.now(), Date.now());
  return connectorId;
}

function seedConversation(userId: string, title: string): string {
  const id = `conv_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO conversation (
       id, user_id, title, agent_id, platform_id, model_id, space_id,
       mcp_servers_json, skill_ids_json, pinned, permission_mode, mode, created_at, updated_at
     ) VALUES (?, ?, ?, 'a_default_assistant', NULL, NULL, NULL, '[]', '[]', 0, 'readonly', 'office', ?, ?)`,
  ).run(id, userId, title, now, now);
  return id;
}

function seedModel(userId: string): { platformId: string; modelId: string } {
  const platformId = `platform_${randomUUID()}`;
  const modelId = `model_${randomUUID()}`;
  db.prepare(
    `INSERT INTO platform (
       id, user_id, name, protocol, api_url, headers_json, status, llm_enabled, is_builtin, is_public, created_at
     ) VALUES (?, ?, '命令测试平台', 'openai', 'http://localhost', '{}', 1, 1, 0, 0, ?)`,
  ).run(platformId, userId, Date.now());
  db.prepare(
    `INSERT INTO model (
       id, platform_id, user_id, model_id, alias, type, enabled, visible, is_default, is_builtin, is_public, created_at
     ) VALUES (?, ?, ?, 'gpt-test', '测试模型', 'llm', 1, 1, 1, 0, 0, ?)`,
  ).run(modelId, platformId, userId, Date.now());
  return { platformId, modelId };
}

describe('IM 统一命令网关', () => {
  let userId = '';
  let connectorId = '';
  let conversationA = '';
  let conversationB = '';

  beforeEach(() => {
    userId = seedUser();
    connectorId = seedConnector(userId);
    conversationA = seedConversation(userId, '私聊会话 A');
    conversationB = seedConversation(userId, '私聊会话 B');
    bindImSession(connectorId, 'ou_owner', conversationA, userId);
    bindImSession(connectorId, 'ou_owner', conversationB, userId);
    db.prepare(
      'UPDATE im_conversation_map SET conversation_id = ? WHERE connector_id = ? AND external_user = ?',
    ).run(conversationA, connectorId, 'ou_owner');
    ensureImAccessPolicy(userId, connectorId);
    db.prepare(
      `UPDATE im_access_policy
       SET allowed_users_json = '["ou_owner"]', allowed_commands_json = '["*"]'
       WHERE connector_id = ? AND user_id = ?`,
    ).run(connectorId, userId);
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_inbound_event WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_identity_session WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_pairing_code WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_access_audit WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_access_policy WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_conversation_map WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM conversation WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('解析菜单、帮助和会话命令，未知斜杠命令不落到普通对话', () => {
    expect(parseImCommand('/menu')).toMatchObject({ name: 'menu', args: '' });
    expect(parseImCommand('/help')).toMatchObject({ name: 'help' });
    expect(parseImCommand('/session 2')).toMatchObject({ name: 'session', args: '2' });
    expect(parseImCommand('/steer 补充：先检查测试')).toMatchObject({
      name: 'steer',
      args: '补充：先检查测试',
    });
    expect(parseImCommand('/unknown')).toMatchObject({ name: 'unknown' });
    expect(parseImCommand('普通消息')).toBeNull();
  });

  it('命令权限按机器人策略收口', () => {
    const policy = { ...defaultImCommandPolicy(), allowedCommands: ['help', 'session'] };
    expect(isImCommandAllowed(policy, 'help')).toBe(true);
    expect(isImCommandAllowed(policy, 'stop')).toBe(false);
  });

  it('私聊可列出并切换归属于当前身份、当前用户的会话', () => {
    const policy = { ...defaultImCommandPolicy(), allowedCommands: ['*'] };
    const listed = executeImCommand({
      userId,
      connectorId,
      provider: 'feishu',
      externalUser: 'ou_owner',
      senderId: 'ou_owner',
      isGroup: false,
      text: '/session',
      policy,
    });
    expect(listed.ok).toBe(true);
    expect(listed.reply).toContain('私聊会话 A');
    expect(listed.reply).toContain('私聊会话 B');

    const switched = executeImCommand({
      userId,
      connectorId,
      provider: 'feishu',
      externalUser: 'ou_owner',
      senderId: 'ou_owner',
      isGroup: false,
      text: '/session 2',
      policy,
    });
    expect(switched.ok).toBe(true);
    expect(switchImSession(userId, connectorId, 'ou_owner', conversationB)).toMatchObject({
      conversationId: conversationB,
    });
    expect(listImSessions(userId, connectorId, 'ou_owner').find((item) => item.active)?.conversationId)
      .toBe(conversationB);
  });

  it('群聊只返回当前会话和工作区，不泄露其他私聊标题', () => {
    const policy = { ...defaultImCommandPolicy(), allowedCommands: ['*'] };
    const sessions = executeImCommand({
      userId,
      connectorId,
      provider: 'feishu',
      externalUser: 'ou_owner',
      senderId: 'ou_owner',
      isGroup: true,
      text: '/session',
      policy,
    });
    expect(sessions.reply).toContain('群聊仅使用当前会话');
    expect(sessions.reply).not.toContain('私聊会话 B');
  });

  it('切换到无归属的会话或授权用户外的会话会被拒绝', () => {
    const outsider = seedUser();
    const strangerConversation = seedConversation(outsider, '不属于当前用户');
    db.prepare(
      `INSERT INTO im_identity_session (
         connector_id, external_user, conversation_id, last_used_at, created_at
       ) VALUES (?, 'ou_owner', ?, ?, ?)`,
    ).run(connectorId, strangerConversation, Date.now(), Date.now());
    expect(switchImSession(userId, connectorId, 'ou_owner', strangerConversation)).toBeNull();
    db.prepare('DELETE FROM im_identity_session WHERE conversation_id = ?').run(strangerConversation);
    db.prepare('DELETE FROM conversation WHERE id = ?').run(strangerConversation);
    db.prepare('DELETE FROM user WHERE id = ?').run(outsider);
  });

  it('模型命令只列当前用户可用的模型并可切换当前会话', () => {
    const { platformId, modelId } = seedModel(userId);
    db.prepare('UPDATE conversation SET platform_id = ?, model_id = ? WHERE id = ?')
      .run(platformId, modelId, conversationA);
    const policy = { ...defaultImCommandPolicy(), allowedCommands: ['*'] };
    const result = executeImCommand({
      userId,
      connectorId,
      provider: 'feishu',
      externalUser: 'ou_owner',
      senderId: 'ou_owner',
      isGroup: false,
      text: '/models',
      policy,
    });
    expect(result.ok).toBe(true);
    expect(result.reply).toContain('测试模型');

    const switched = executeImCommand({
      userId,
      connectorId,
      provider: 'feishu',
      externalUser: 'ou_owner',
      senderId: 'ou_owner',
      isGroup: false,
      text: '/model 1',
      policy,
    });
    expect(switched.ok).toBe(true);
    expect(db.prepare('SELECT model_id FROM conversation WHERE id = ?').get(conversationA))
      .toMatchObject({ model_id: modelId });
  });

  it('入站命令先过 ACL 与命令权限，飞书帮助回复写入原生卡片', async () => {
    db.prepare(
      `UPDATE im_access_policy
       SET allowed_commands_json = '["help"]'
       WHERE connector_id = ? AND user_id = ?`,
    ).run(connectorId, userId);
    await expect(handleImInbound(connectorId, userId, 'feishu', {
      header: { event_id: 'event-command-denied' },
      event: {
        sender: { sender_id: { open_id: 'ou_owner' } },
        message: {
          message_id: 'event-command-denied',
          chat_id: 'ou_owner',
          chat_type: 'p2p',
          content: JSON.stringify({ text: '/stop' }),
        },
      },
    })).resolves.toMatchObject({ handled: true });
    expect(listImOutbox(userId, connectorId)[0]?.content).toContain('没有执行该命令的权限');
    expect(listImAccessAttempts(userId, connectorId)[0]?.reason).toBe('command_denied:stop');

    await expect(handleImInbound(connectorId, userId, 'feishu', {
      header: { event_id: 'event-command-help' },
      event: {
        sender: { sender_id: { open_id: 'ou_owner' } },
        message: {
          message_id: 'event-command-help',
          chat_id: 'ou_owner',
          chat_type: 'p2p',
          content: JSON.stringify({ text: '/help' }),
        },
      },
    })).resolves.toMatchObject({ handled: true });
    const row = db.prepare(
      'SELECT card_json FROM im_outbox WHERE user_id = ? AND connector_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(userId, connectorId) as { card_json?: string | null } | undefined;
    expect(row?.card_json).toContain('"tag":"markdown"');
  });
});

describe('IM 一次性配对', () => {
  let userId = '';
  let connectorId = '';

  beforeEach(() => {
    userId = seedUser();
    connectorId = seedConnector(userId);
    ensureImAccessPolicy(userId, connectorId);
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_inbound_event WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_pairing_code WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_access_audit WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_access_policy WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('配对码只返回一次明文，列表和数据库不保存明文', () => {
    const created = createImPairingCode(userId, connectorId, {
      targetKind: 'user',
      targetId: 'ou_pair',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    expect(created).toMatchObject({ code: expect.stringMatching(/^[A-Z2-9]{10}$/) });
    const stored = db.prepare('SELECT * FROM im_pairing_code WHERE id = ?').get(created.id) as any;
    expect(stored.code_hash).not.toBe(created.code);
    expect(JSON.stringify(listImPairingCodes(userId, connectorId))).not.toContain(created.code);
  });

  it('未知身份普通消息仍被拒绝，只有发送有效 /pair 后才加入白名单', async () => {
    await expect(handleImInbound(connectorId, userId, 'feishu', {
      header: { event_id: 'event-before-pair' },
      event: {
        sender: { sender_id: { open_id: 'ou_new_pair' } },
        message: {
          message_id: 'event-before-pair',
          chat_id: 'ou_new_pair',
          chat_type: 'p2p',
          content: JSON.stringify({ text: '你好' }),
        },
      },
    })).resolves.toMatchObject({ handled: false, reason: 'access_denied' });

    const created = createImPairingCode(userId, connectorId, {
      targetKind: 'user',
      targetId: 'ou_new_pair',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    await expect(handleImInbound(connectorId, userId, 'feishu', {
      header: { event_id: 'event-pair-ok' },
      event: {
        sender: { sender_id: { open_id: 'ou_new_pair' } },
        message: {
          message_id: 'event-pair-ok',
          chat_id: 'ou_new_pair',
          chat_type: 'p2p',
          content: JSON.stringify({ text: `/pair ${created.code}` }),
        },
      },
    })).resolves.toMatchObject({ handled: true });
    expect(ensureImAccessPolicy(userId, connectorId).allowedUsers).toContain('ou_new_pair');
  });

  it('配对码只能在目标身份使用一次，成功后加入私聊白名单', () => {
    const created = createImPairingCode(userId, connectorId, {
      targetKind: 'user',
      targetId: 'ou_pair',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    const wrong = consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_other',
      chatId: 'ou_other',
      isGroup: false,
      code: created.code,
      confirmed: false,
    });
    expect(wrong.ok).toBe(false);

    const accepted = consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_pair',
      chatId: 'ou_pair',
      isGroup: false,
      code: created.code,
      confirmed: false,
    });
    expect(accepted.ok).toBe(true);
    const policy = ensureImAccessPolicy(userId, connectorId);
    expect(policy.allowedUsers).toContain('ou_pair');
    const reused = consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_pair',
      chatId: 'ou_pair',
      isGroup: false,
      code: created.code,
      confirmed: false,
    });
    expect(reused.ok).toBe(false);
    const audit = db.prepare(
      'SELECT reason FROM im_access_audit WHERE connector_id = ? ORDER BY created_at DESC',
    ).all(connectorId) as Array<{ reason: string }>;
    expect(audit.some((row) => row.reason === 'pair_target_mismatch')).toBe(true);
  });

  it('群聊配对必须明确确认目标群', () => {
    const created = createImPairingCode(userId, connectorId, {
      targetKind: 'group',
      targetId: 'oc_group_pair',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    const missingConfirm = consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_member',
      chatId: 'oc_group_pair',
      isGroup: true,
      code: created.code,
      confirmed: false,
    });
    expect(missingConfirm.ok).toBe(false);
    const accepted = consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_member',
      chatId: 'oc_group_pair',
      isGroup: true,
      code: created.code,
      confirmed: true,
    });
    expect(accepted.ok).toBe(true);
    expect(ensureImAccessPolicy(userId, connectorId).allowedGroups).toContain('oc_group_pair');
  });

  it('过期或撤销的配对码不可使用', () => {
    const expired = createImPairingCode(userId, connectorId, {
      targetKind: 'user',
      targetId: 'ou_expired',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    db.prepare('UPDATE im_pairing_code SET expires_at = ? WHERE id = ?')
      .run(Date.now() - 1, expired.id);
    expect(consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_expired',
      chatId: 'ou_expired',
      isGroup: false,
      code: expired.code,
      confirmed: false,
    }).ok).toBe(false);

    const revoked = createImPairingCode(userId, connectorId, {
      targetKind: 'user',
      targetId: 'ou_revoked',
      ttlMs: 60_000,
      maxAttempts: 3,
    });
    expect(revokeImPairingCode(userId, connectorId, revoked.id)).toBe(true);
    expect(consumeImPairingCode({
      userId,
      connectorId,
      senderId: 'ou_revoked',
      chatId: 'ou_revoked',
      isGroup: false,
      code: revoked.code,
      confirmed: false,
    }).ok).toBe(false);
  });
});
