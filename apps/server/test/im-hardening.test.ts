import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  migrateImConnectorSecrets,
  prepareImConnectorConfig,
  readImConnectorConfig,
  redactImConnectorConfig,
} from '../src/services/im-credentials';
import {
  ensureImAccessPolicy,
  evaluateImAccess,
  listImAccessAttempts,
  recordImAccessDenied,
  updateImAccessPolicy,
} from '../src/services/im-access';
import {
  enqueueImOutboxText,
  flushImOutboxOnce,
  listImOutbox,
  resetImOutboxSending,
  retryFailedImOutbox,
} from '../src/services/im-outbox';
import { handleImInbound, parseDingtalkInbound } from '../src/services/im';
import {
  advanceImConfirm,
  cancelImApprovalsForTask,
  countPendingImApprovals,
  createImApproval,
  findImApproval,
  parseImApprovalReply,
  updateImApproval,
} from '../src/services/im-approval';

function seedUser() {
  const userId = `user_${randomUUID()}`;
  db.prepare(
    'INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(userId, userId, 'x', Date.now());
  return userId;
}

function seedConnector(userId: string, config: Record<string, unknown>) {
  const id = `connector_${randomUUID()}`;
  db.prepare(
    `INSERT INTO im_connector (
       id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at
     ) VALUES (?, ?, 'feishu', '安全测试机器人', ?, NULL, 1, ?, ?)`,
  ).run(id, userId, JSON.stringify(config), Date.now(), Date.now());
  return id;
}

describe('IM 连接器凭据加密', () => {
  let userId = '';

  beforeEach(() => {
    userId = seedUser();
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('明文旧配置迁移后只保留脱敏字段，运行时仍能读取完整配置', () => {
    const connectorId = seedConnector(userId, {
      appId: 'cli_plain',
      appSecret: 'super-secret',
      verificationToken: 'verify-secret',
      goalTemplateId: 'goal-1',
    });

    expect(migrateImConnectorSecrets()).toBeGreaterThanOrEqual(1);
    const row = db.prepare('SELECT * FROM im_connector WHERE id = ?').get(connectorId) as any;
    expect(row.config_enc).toBeTruthy();
    expect(row.config_json).not.toContain('super-secret');
    expect(row.config_json).not.toContain('verify-secret');
    expect(readImConnectorConfig(row)).toMatchObject({
      appId: 'cli_plain',
      appSecret: 'super-secret',
      verificationToken: 'verify-secret',
    });
    expect(redactImConnectorConfig(row).secretConfigured).toMatchObject({
      appSecret: true,
      verificationToken: true,
    });
  });

  it('编辑时留空密钥不会冲掉旧密钥，填写新值会替换', () => {
    const first = prepareImConnectorConfig('feishu', {
      appId: 'cli_new',
      appSecret: 'secret-1',
      verificationToken: 'verify-1',
    });
    const row = {
      provider: 'feishu',
      config_json: first.safeConfigJson,
      config_enc: first.configEnc,
    };
    const second = prepareImConnectorConfig('feishu', {
      appId: 'cli_new',
      appSecret: '',
      verificationToken: 'verify-2',
    }, row);
    const next = {
      provider: 'feishu',
      config_json: second.safeConfigJson,
      config_enc: second.configEnc,
    };

    expect(readImConnectorConfig(next)).toMatchObject({
      appId: 'cli_new',
      appSecret: 'secret-1',
      verificationToken: 'verify-2',
    });
  });
});

describe('IM 入站访问控制', () => {
  let userId = '';

  beforeEach(() => {
    userId = seedUser();
  });

  afterEach(() => {
    db.prepare(
      'DELETE FROM im_inbound_event WHERE connector_id IN (SELECT id FROM im_connector WHERE user_id = ?)',
    ).run(userId);
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_access_policy WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_access_audit WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('默认拒绝陌生私聊，加入白名单后放行', () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    const policy = ensureImAccessPolicy(userId, connectorId);
    expect(evaluateImAccess(policy, {
      senderId: 'ou_stranger',
      chatId: 'ou_stranger',
      isGroup: false,
      mentioned: false,
    }).allowed).toBe(false);

    const updated = updateImAccessPolicy(userId, connectorId, {
      allowedUsers: ['ou_stranger'],
    });
    expect(evaluateImAccess(updated, {
      senderId: 'ou_stranger',
      chatId: 'ou_stranger',
      isGroup: false,
      mentioned: false,
    }).allowed).toBe(true);
  });

  it('群聊要求被 @，且群 ID 必须在白名单内', () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    const policy = updateImAccessPolicy(userId, connectorId, {
      allowedGroups: ['oc_group'],
      groupRequireMention: true,
    });

    expect(evaluateImAccess(policy, {
      senderId: 'ou_member',
      chatId: 'oc_group',
      isGroup: true,
      mentioned: false,
    }).allowed).toBe(false);
    expect(evaluateImAccess(policy, {
      senderId: 'ou_member',
      chatId: 'oc_group',
      isGroup: true,
      mentioned: true,
    }).allowed).toBe(true);
  });

  it('钉钉群消息直接读取平台 isInAtList，不依赖文本前缀猜测', () => {
    expect(parseDingtalkInbound({
      msgId: 'msg-1',
      msgtype: 'text',
      text: { content: '请处理这条消息' },
      conversationType: '2',
      isInAtList: true,
      senderStaffId: 'staff-1',
      openConversationId: 'cid-1',
    })).toMatchObject({
      isInAtList: true,
      openConversationId: 'cid-1',
    });
    expect(parseDingtalkInbound({
      isInAtList: false,
      text: { content: '@机器人 仅文本前缀' },
    }).isInAtList).toBe(false);
  });

  it('被拦截的身份写审计，管理页可读取并加入白名单', () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    ensureImAccessPolicy(userId, connectorId);
    recordImAccessDenied({
      userId,
      connectorId,
      senderId: 'ou_blocked',
      chatId: 'ou_blocked',
      reason: 'user_not_allowed',
    });
    expect(listImAccessAttempts(userId, connectorId)[0]).toMatchObject({
      senderId: 'ou_blocked',
      chatId: 'ou_blocked',
      reason: 'user_not_allowed',
    });
  });

  it('真实飞书入站先过 ACL；放行后才进入任务创建', async () => {
    const connectorId = seedConnector(userId, { appId: 'cli_acl' });
    ensureImAccessPolicy(userId, connectorId);
    const body = {
      header: { event_id: 'event-denied' },
      event: {
        sender: { sender_id: { open_id: 'ou_new' } },
        message: {
          message_id: 'om_denied',
          chat_id: 'ou_new',
          chat_type: 'p2p',
          content: JSON.stringify({ text: '你好' }),
        },
      },
    };
    await expect(handleImInbound(connectorId, userId, 'feishu', body)).resolves.toMatchObject({
      handled: false,
      reason: 'access_denied',
    });
    expect(listImAccessAttempts(userId, connectorId)[0]?.senderId).toBe('ou_new');

    updateImAccessPolicy(userId, connectorId, { allowedUsers: ['ou_new'] });
    await expect(handleImInbound(connectorId, userId, 'feishu', {
      ...body,
      header: { event_id: 'event-allowed' },
      event: { ...body.event, message: { ...body.event.message, message_id: 'om_allowed' } },
    })).resolves.toMatchObject({
      handled: true,
      reason: 'model_not_found',
    });
  });

  it('目标审批命令同样先过 ACL，撤权身份不能进入审批分支', async () => {
    const connectorId = seedConnector(userId, { appId: 'cli_acl_goal' });
    ensureImAccessPolicy(userId, connectorId);
    const body = {
      header: { event_id: 'event-goal-approval-denied' },
      event: {
        sender: { sender_id: { open_id: 'ou_revoked' } },
        message: {
          message_id: 'om_goal_approval_denied',
          chat_id: 'ou_revoked',
          chat_type: 'p2p',
          content: JSON.stringify({ text: '/goal approve goal_deadbeef' }),
        },
      },
    };

    await expect(handleImInbound(connectorId, userId, 'feishu', body)).resolves.toMatchObject({
      handled: false,
      reason: 'access_denied',
    });
  });
});

describe('IM 持久化 outbox', () => {
  let userId = '';

  beforeEach(() => {
    userId = seedUser();
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('长文本按平台上限分片，重启时发送中消息回到待发送', () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    const ids = enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_target',
      receiveIdType: 'open_id',
      text: '甲'.repeat(4000),
    });
    expect(ids.length).toBeGreaterThan(1);
    const rows = listImOutbox(userId, connectorId);
    expect(rows.length).toBe(ids.length);
    expect(rows[0].chunkTotal).toBe(ids.length);

    db.prepare("UPDATE im_outbox SET status = 'sending' WHERE user_id = ?").run(userId);
    expect(resetImOutboxSending(userId)).toBe(ids.length);
    expect(listImOutbox(userId, connectorId).every((row) => row.status === 'pending')).toBe(true);
  });

  it('运行中的 flush 不重置 sending 状态，避免并发重复投递', async () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    db.prepare('UPDATE im_connector SET enabled = 0 WHERE id = ?').run(connectorId);
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_target',
      receiveIdType: 'open_id',
      text: '处理中消息',
    });
    db.prepare("UPDATE im_outbox SET status = 'sending' WHERE user_id = ?").run(userId);

    await expect(flushImOutboxOnce(10, userId)).resolves.toBe(0);
    expect(listImOutbox(userId, connectorId)[0].status).toBe('sending');
  });

  it('失败消息可由用户显式重置后重新进入投递队列', () => {
    const connectorId = seedConnector(userId, { appId: 'x' });
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_target',
      receiveIdType: 'open_id',
      text: '失败消息',
    });
    db.prepare(
      "UPDATE im_outbox SET status = 'failed', attempts = 8, last_error = 'network' WHERE user_id = ?",
    ).run(userId);

    expect(retryFailedImOutbox(userId, connectorId)).toBe(1);
    expect(listImOutbox(userId, connectorId)[0]).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastError: null,
    });
  });
});

describe('IM 审批回复解析', () => {
  it('识别中英文批准/拒绝，其他文本只在自由回答时有效', () => {
    expect(parseImApprovalReply('同意')).toBe('approve');
    expect(parseImApprovalReply('yes')).toBe('approve');
    expect(parseImApprovalReply('拒绝')).toBe('reject');
    expect(parseImApprovalReply('no')).toBe('reject');
    expect(parseImApprovalReply('这是自由回答', true)).toBe('answer');
    expect(parseImApprovalReply('这是自由回答', false)).toBeNull();
  });

  it('多页确认逐页推进，最后一页返回完整结果', () => {
    const first = advanceImConfirm({
      title: '发布确认',
      pages: [
        { question: '发布到哪里？', options: ['测试环境', '生产环境'] },
        { question: '是否继续？', options: ['继续', '取消'] },
      ],
      index: 0,
      answers: [],
    }, '测试环境');
    expect(first.done).toBe(false);
    expect(first.state?.index).toBe(1);

    const second = advanceImConfirm(first.state!, '继续');
    expect(second.done).toBe(true);
    expect(JSON.parse(second.result || '{}')).toMatchObject({
      cancelled: false,
      answers: [
        { question: '发布到哪里？', answer: '测试环境' },
        { question: '是否继续？', answer: '继续' },
      ],
    });
  });

  it('审批记录按任务和发起身份查找，终态后不再重复返回', () => {
    const userId = seedUser();
    const connectorId = `connector_${randomUUID()}`;
    db.prepare(
      `INSERT INTO im_connector (
         id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at
       ) VALUES (?, ?, 'feishu', '审批机器人', '{}', NULL, 1, ?, ?)`,
    ).run(connectorId, userId, Date.now(), Date.now());
    const approval = createImApproval({
      userId,
      connectorId,
      conversationId: 'conv-1',
      taskId: 'task-1',
      callId: 'call-1',
      kind: 'tool_auth',
      senderId: 'ou_owner',
      replyTo: 'ou_owner',
      receiveIdType: 'open_id',
      payload: { toolName: 'file_write' },
    });
    expect(findImApproval(userId, connectorId, 'conv-1', 'ou_owner', 'ou_owner')).toMatchObject({
      id: approval.id,
      callId: 'call-1',
    });
    expect(countPendingImApprovals(userId, connectorId)).toBe(1);
    updateImApproval(approval.id, { status: 'approved' });
    expect(findImApproval(userId, connectorId, 'conv-1', 'ou_owner', 'ou_owner')).toBeNull();
    expect(cancelImApprovalsForTask('task-1')).toBe(0);
    db.prepare('DELETE FROM im_approval WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });
});
