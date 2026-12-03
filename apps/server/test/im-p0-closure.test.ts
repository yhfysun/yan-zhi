import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  cleanupImApprovals,
  createImApproval,
  findImApproval,
  listImApprovals,
  updateImApproval,
} from '../src/services/im-approval';
import {
  enqueueImOutboxText,
  flushImOutboxOnce,
  listImOutbox,
  markImOutboxUncertainSent,
  resetImOutboxSending,
  retryUncertainImOutbox,
  retryFailedImOutbox,
} from '../src/services/im-outbox';
import { updateImAccessPolicy } from '../src/services/im-access';
import { handleImInbound } from '../src/services/im';

function seedUser(): string {
  const userId = `user_${randomUUID()}`;
  db.prepare(
    'INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(userId, userId, 'x', Date.now());
  return userId;
}

function seedConnector(userId: string, enabled = 1): string {
  const connectorId = `connector_${randomUUID()}`;
  db.prepare(
    `INSERT INTO im_connector (
       id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at
     ) VALUES (?, ?, 'feishu', 'P0 测试机器人', '{}', NULL, ?, ?, ?)`,
  ).run(connectorId, userId, enabled, Date.now(), Date.now());
  return connectorId;
}

function rowsByChunk(userId: string, connectorId: string) {
  return listImOutbox(userId, connectorId, 20).sort((a, b) => a.chunkIndex - b.chunkIndex);
}

describe('IM outbox 分片可靠投递', () => {
  let userId = '';
  let connectorId = '';

  beforeEach(() => {
    userId = seedUser();
    connectorId = seedConnector(userId);
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  it('第一片失败后第二片必须等待，重试后才按顺序继续', async () => {
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_p0',
      receiveIdType: 'open_id',
      text: '甲'.repeat(2500),
    });
    const calls: string[] = [];
    const sender = vi.fn(async (_userId: string, _connectorId: string, input: { content?: string }) => {
      calls.push(String(input.content || ''));
      if (calls.length === 1) throw new Error('network');
      return { message_id: `om_${calls.length}` };
    });

    await expect(flushImOutboxOnce(10, userId, sender)).resolves.toBe(1);
    let rows = rowsByChunk(userId, connectorId);
    expect(calls).toHaveLength(1);
    expect(rows[0].status).toBe('retry');
    expect(rows[1].status).toBe('pending');

    db.prepare(
      "UPDATE im_outbox SET status = 'pending', next_retry_at = NULL WHERE user_id = ?",
    ).run(userId);
    await expect(flushImOutboxOnce(10, userId, sender)).resolves.toBe(2);
    rows = rowsByChunk(userId, connectorId);
    expect(calls).toHaveLength(3);
    expect(rows.map((row) => row.status)).toEqual(['sent', 'sent']);
  });

  it('重启恢复先恢复未完成的首片，再继续后续分片', async () => {
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_restart',
      receiveIdType: 'open_id',
      text: '乙'.repeat(2500),
    });
    const beforeRestart = rowsByChunk(userId, connectorId);
    db.prepare("UPDATE im_outbox SET status = 'sending' WHERE id = ?").run(beforeRestart[0].id);

    const blocked = vi.fn(async () => ({ message_id: 'should-not-send' }));
    await expect(flushImOutboxOnce(10, userId, blocked)).resolves.toBe(0);
    expect(blocked).not.toHaveBeenCalled();
    expect(resetImOutboxSending(userId)).toBe(1);

    const sentIndexes: number[] = [];
    await expect(flushImOutboxOnce(10, userId, async (_uid, _cid, input) => {
      const content = String(input.content || '');
      sentIndexes.push(beforeRestart.findIndex((row) => row.content === content) + 1);
      return { message_id: `om_${sentIndexes.length}` };
    })).resolves.toBe(2);
    expect(sentIndexes).toEqual([1, 2]);
  });

  it('并发 flush 只允许一个执行者推进同一批次，且不发生重复投递', async () => {
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_concurrent',
      receiveIdType: 'open_id',
      text: '丙'.repeat(2500),
    });
    const sent: string[] = [];
    let releaseFirst: (() => void) | null = null;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstContent = '';
    const sender = vi.fn(async (_uid: string, _cid: string, input: { content?: string }) => {
      const content = String(input.content || '');
      sent.push(content);
      if (!firstContent) {
        firstContent = content;
        await firstGate;
      }
      return { message_id: `om_${sent.length}` };
    });

    const first = flushImOutboxOnce(10, userId, sender);
    const second = flushImOutboxOnce(10, userId, sender);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    releaseFirst?.();
    await Promise.all([first, second]);

    const rows = rowsByChunk(userId, connectorId);
    expect(rows.map((row) => row.status)).toEqual(['sent', 'sent']);
    expect(new Set(sent).size).toBe(2);
    expect(sender).toHaveBeenCalledTimes(2);
  });

  it('不支持幂等的渠道在发送结果未知时进入 uncertain，后续分片不会越过', async () => {
    db.prepare("UPDATE im_connector SET provider = 'dingtalk' WHERE id = ?").run(connectorId);
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_uncertain',
      receiveIdType: 'open_id',
      text: '戊'.repeat(2500),
    });
    const rows = rowsByChunk(userId, connectorId);
    db.prepare("UPDATE im_outbox SET status = 'sending', attempts = 1 WHERE id = ?").run(rows[0].id);
    expect(resetImOutboxSending(userId)).toBe(1);
    expect(rowsByChunk(userId, connectorId).map((row) => row.status)).toEqual(['uncertain', 'pending']);
    const sender = vi.fn(async () => ({ message_id: 'should-not-send' }));
    await expect(flushImOutboxOnce(10, userId, sender)).resolves.toBe(0);
    expect(sender).not.toHaveBeenCalled();
  });

  it('待确认消息可人工标记已送达，释放后续分片继续发送', async () => {
    db.prepare("UPDATE im_connector SET provider = 'dingtalk' WHERE id = ?").run(connectorId);
    const ids = enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_manual_sent',
      receiveIdType: 'open_id',
      text: '己'.repeat(2500),
    });
    db.prepare(
      "UPDATE im_outbox SET status = 'uncertain', attempts = 1, last_error = '发送结果未知' WHERE id = ?",
    ).run(ids[0]);

    expect(markImOutboxUncertainSent(userId, ids[0], 'om_manual_confirmed')).toMatchObject({
      status: 'sent',
      externalMessageId: 'om_manual_confirmed',
    });
    const sender = vi.fn(async () => ({ message_id: 'om_next' }));
    await expect(flushImOutboxOnce(10, userId, sender)).resolves.toBe(1);
    expect(sender).toHaveBeenCalledTimes(1);
  });

  it('待确认消息只有明确确认重发才会重新排队，未确认时拒绝', async () => {
    db.prepare("UPDATE im_connector SET provider = 'dingtalk' WHERE id = ?").run(connectorId);
    const ids = enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_manual_retry',
      receiveIdType: 'open_id',
      text: '庚'.repeat(2500),
    });
    db.prepare(
      "UPDATE im_outbox SET status = 'uncertain', attempts = 1, last_error = '发送结果未知' WHERE id = ?",
    ).run(ids[0]);

    expect(() => retryUncertainImOutbox(userId, ids[0], { confirmDuplicate: false }))
      .toThrow('确认重复投递风险');
    expect(rowsByChunk(userId, connectorId)[0].status).toBe('uncertain');

    expect(retryUncertainImOutbox(userId, ids[0], { confirmDuplicate: true })).toMatchObject({
      status: 'pending',
      attempts: 0,
    });
    const sender = vi.fn(async () => ({ message_id: 'om_retry' }));
    await expect(flushImOutboxOnce(10, userId, sender)).resolves.toBe(2);
    expect(sender).toHaveBeenCalledTimes(2);
  });

  it('失败批次手动重试不会让后续分片越过队首', () => {
    enqueueImOutboxText({
      userId,
      connectorId,
      recipient: 'ou_retry',
      receiveIdType: 'open_id',
      text: '丁'.repeat(2500),
    });
    db.prepare(
      "UPDATE im_outbox SET status = 'failed', attempts = 8, last_error = 'network' WHERE user_id = ? AND chunk_index = 1",
    ).run(userId);
    expect(retryFailedImOutbox(userId, connectorId)).toBe(1);
    expect(rowsByChunk(userId, connectorId).map((row) => row.status)).toEqual(['pending', 'pending']);
  });
});

describe('IM 审批生命周期清理', () => {
  let userId = '';
  let connectorId = '';

  beforeEach(() => {
    userId = seedUser();
    connectorId = seedConnector(userId);
  });

  afterEach(() => {
    db.prepare('DELETE FROM im_approval WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM llm_task WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_conversation_map WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
  });

  function createApproval(expiresAt?: number) {
    return createImApproval({
      userId,
      connectorId,
      conversationId: 'conv_p0',
      taskId: 'task_p0',
      callId: `call_${randomUUID()}`,
      kind: 'tool_auth',
      senderId: 'ou_owner',
      replyTo: 'ou_owner',
      receiveIdType: 'open_id',
      payload: { toolName: 'file_write' },
      expiresAt,
    });
  }

  function bindApprovalIdentity(senderId = 'ou_owner'): void {
    db.prepare(
      `INSERT INTO im_conversation_map (
         connector_id, external_user, conversation_id, created_at
       ) VALUES (?, ?, 'conv_p0', ?)
       ON CONFLICT(connector_id, external_user)
       DO UPDATE SET conversation_id = excluded.conversation_id, created_at = excluded.created_at`,
    ).run(connectorId, senderId, Date.now());
    updateImAccessPolicy(userId, connectorId, {
      allowedUsers: ['ou_owner', 'ou_other'],
      allowedCommands: ['*'],
    });
  }

  function feishuReply(messageId: string, senderId: string, text: string) {
    return {
      header: { event_id: messageId },
      event: {
        sender: { sender_id: { open_id: senderId } },
        message: {
          message_id: messageId,
          chat_id: senderId,
          chat_type: 'p2p',
          content: JSON.stringify({ text }),
        },
      },
    };
  }

  it('过期审批进入 expired 终态，并通过 resolveToolResult 回传拒绝结果', () => {
    const approval = createApproval(Date.now() - 1);
    const resolve = vi.fn();
    expect(cleanupImApprovals({ now: Date.now(), resolve })).toMatchObject({ expired: 1 });
    expect(listImApprovals(userId, { connectorId, limit: 10 })[0]).toMatchObject({
      id: approval.id,
      status: 'expired',
      expiresAt: expect.any(Number),
    });
    expect(resolve).toHaveBeenCalledWith(approval, expect.stringContaining('deny'));
  });

  it('服务重启后的孤儿审批被清理，不长期停留在 pending', () => {
    const approval = createApproval(Date.now() + 60_000);
    const resolve = vi.fn();
    expect(cleanupImApprovals({ now: Date.now(), resolve })).toMatchObject({ orphaned: 1 });
    expect(findImApproval(userId, connectorId, 'conv_p0', 'ou_owner', 'ou_owner')).toBeNull();
    expect(listImApprovals(userId, { connectorId, limit: 10 })[0].status).toBe('cancelled');
    expect(resolve).toHaveBeenCalledWith(approval, expect.any(String));
  });

  it('机器人禁用时清理待审批项', () => {
    createApproval(Date.now() + 60_000);
    db.prepare('UPDATE im_connector SET enabled = 0 WHERE id = ?').run(connectorId);
    const resolve = vi.fn();
    expect(cleanupImApprovals({ now: Date.now(), resolve })).toMatchObject({ cancelled: 1 });
    expect(listImApprovals(userId, { connectorId, limit: 10 })[0].status).toBe('cancelled');
  });

  it('任务已终止时待审批项进入 cancelled 终态', () => {
    const approval = createApproval(Date.now() + 60_000);
    db.prepare(
      `INSERT INTO llm_task (
         id, user_id, conversation_id, origin, status, step, created_at, updated_at
       ) VALUES (?, ?, 'conv_p0', 'im', 'completed', 1, ?, ?)`,
    ).run(approval.taskId, userId, Date.now(), Date.now());
    const resolve = vi.fn();
    expect(cleanupImApprovals({ now: Date.now(), resolve })).toMatchObject({ cancelled: 1 });
    expect(listImApprovals(userId, { connectorId, limit: 10 })[0].status).toBe('cancelled');
  });

  it('错误身份查找不到审批，终态审批也不能再次作为 pending 回复', () => {
    const approval = createApproval(Date.now() + 60_000);
    expect(findImApproval(userId, connectorId, 'conv_p0', 'ou_other', 'ou_owner')).toBeNull();
    updateImApproval(approval.id, { status: 'approved' });
    expect(findImApproval(userId, connectorId, 'conv_p0', 'ou_owner', 'ou_owner')).toBeNull();
  });

  it('过期回复、重复回复和误身份回复都不会继续任务审批', async () => {
    bindApprovalIdentity();
    const expired = createApproval(Date.now() - 1);
    await expect(handleImInbound(
      connectorId,
      userId,
      'feishu',
      feishuReply('event-expired', 'ou_owner', '同意'),
    )).resolves.toMatchObject({ handled: true });
    expect(listImApprovals(userId, { connectorId, limit: 10 }).find((item) => item.id === expired.id)?.status)
      .toBe('expired');

    db.prepare('DELETE FROM im_approval WHERE user_id = ?').run(userId);
    const pending = createApproval(Date.now() + 60_000);
    await expect(handleImInbound(
      connectorId,
      userId,
      'feishu',
      feishuReply('event-wrong', 'ou_other', '同意'),
    )).resolves.toMatchObject({ handled: true });
    expect(listImApprovals(userId, { connectorId, limit: 10 }).find((item) => item.id === pending.id)?.status)
      .toBe('pending');

    await expect(handleImInbound(
      connectorId,
      userId,
      'feishu',
      feishuReply('event-once', 'ou_owner', '同意'),
    )).resolves.toMatchObject({ handled: true });
    expect(listImApprovals(userId, { connectorId, limit: 10 }).find((item) => item.id === pending.id)?.status)
      .toBe('approved');
    await expect(handleImInbound(
      connectorId,
      userId,
      'feishu',
      feishuReply('event-twice', 'ou_owner', '同意'),
    )).resolves.toMatchObject({ handled: true });
    expect(listImApprovals(userId, { connectorId, limit: 10 }).find((item) => item.id === pending.id)?.status)
      .toBe('approved');
  });
});
