import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { db, dataDir } from '../src/db';
import { ensureImAccessPolicy, updateImAccessPolicy } from '../src/services/im-access';
import { handleImInbound, parseFeishuInbound } from '../src/services/im';

const ORIGINAL_FETCH = globalThis.fetch;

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
     ) VALUES (?, ?, 'feishu', '附件机器人', ?, NULL, 1, ?, ?)`,
  ).run(
    connectorId,
    userId,
    JSON.stringify({ appId: `cli_${randomUUID()}`, appSecret: 'secret', verificationToken: 'verify' }),
    Date.now(),
    Date.now(),
  );
  return connectorId;
}

function feishuEvent(input: {
  eventId: string;
  messageId: string;
  senderId: string;
  messageType: string;
  content: Record<string, unknown>;
}) {
  return {
    header: { event_id: input.eventId },
    event: {
      sender: { sender_id: { open_id: input.senderId } },
      message: {
        message_id: input.messageId,
        message_type: input.messageType,
        chat_id: input.senderId,
        chat_type: 'p2p',
        content: JSON.stringify(input.content),
      },
    },
  };
}

describe('IM 入站附件', () => {
  let userId = '';
  let connectorId = '';

  beforeEach(() => {
    userId = seedUser();
    connectorId = seedConnector(userId);
    ensureImAccessPolicy(userId, connectorId);
    updateImAccessPolicy(userId, connectorId, {
      allowedUsers: ['ou_attachment'],
      allowedCommands: ['*'],
    });
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    db.prepare('DELETE FROM im_inbound_event WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_access_policy WHERE connector_id = ?').run(connectorId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
    rmSync(join(dataDir, 'im-attachments', userId), { recursive: true, force: true });
  });

  it('飞书图片消息解析出 message_id、图片键和附件类型', () => {
    const parsed = parseFeishuInbound(feishuEvent({
      eventId: 'event-image',
      messageId: 'om_image',
      senderId: 'ou_attachment',
      messageType: 'image',
      content: { image_key: 'img_v3_123' },
    }));

    expect(parsed).toMatchObject({
      messageId: 'event-image',
      platformMessageId: 'om_image',
      messageType: 'image',
      attachments: [{
        kind: 'image',
        key: 'img_v3_123',
      }],
    });
  });

  it('图片消息先下载到受控目录，再作为已存档路径进入任务文本', async () => {
    const body = feishuEvent({
      eventId: 'event-image-download',
      messageId: 'om_image_download',
      senderId: 'ou_attachment',
      messageType: 'image',
      content: { image_key: 'img_v3_download' },
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('tenant_access_token')) {
        return new Response(JSON.stringify({
          tenant_access_token: 'tenant-token',
          expire: 7200,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (String(url).includes('/resources/img_v3_download')) {
        return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'content-disposition': 'attachment; filename="photo.png"',
          },
        });
      }
      return new Response('not found', { status: 404 });
    }) as any;
    globalThis.fetch = fetchMock;

    const result = await handleImInbound(connectorId, userId, 'feishu', body);
    expect(result).toMatchObject({ handled: true, reason: 'model_not_found' });

    const inbound = db.prepare(
      'SELECT content, file_json FROM im_inbound_event WHERE connector_id = ? AND external_id = ?',
    ).get(connectorId, 'event-image-download') as any;
    expect(inbound.content).toContain('已存档:');
    expect(inbound.content).toContain('photo.png');
    const storedPath = String(inbound.content).match(/已存档:\s*([^\n]+)/)?.[1]?.trim() || '';
    expect(storedPath).toContain(join('im-attachments', userId, connectorId, 'om_image_download'));
    expect(existsSync(storedPath)).toBe(true);
    expect(readFileSync(storedPath)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(JSON.parse(inbound.file_json)).toMatchObject([{
      kind: 'image',
      name: 'photo.png',
      mimeType: 'image/png',
      path: storedPath,
    }]);

    const duplicate = await handleImInbound(connectorId, userId, 'feishu', body);
    expect(duplicate).toMatchObject({ handled: false, reason: 'duplicate' });
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes('/resources/'))).toHaveLength(1);
  });

  it('未知身份不能触发附件下载或落盘', async () => {
    const body = feishuEvent({
      eventId: 'event-image-denied',
      messageId: 'om_image_denied',
      senderId: 'ou_unknown',
      messageType: 'image',
      content: { image_key: 'img_v3_denied' },
    });
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    await expect(handleImInbound(connectorId, userId, 'feishu', body)).resolves.toMatchObject({
      handled: false,
      reason: 'access_denied',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(existsSync(join(dataDir, 'im-attachments', userId))).toBe(false);
    expect(db.prepare(
      'SELECT reason FROM im_access_audit WHERE connector_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(connectorId)).toMatchObject({ reason: 'user_not_allowed' });
  });

  it('附件下载失败只向会话回通用中文提示', async () => {
    const body = feishuEvent({
      eventId: 'event-image-failed',
      messageId: 'om_image_failed',
      senderId: 'ou_attachment',
      messageType: 'image',
      content: { image_key: 'img_v3_failed' },
    });
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('tenant_access_token')) {
        return new Response(JSON.stringify({
          tenant_access_token: 'tenant-token',
          expire: 7200,
        }), { status: 200 });
      }
      return new Response('internal upstream detail', { status: 500 });
    }) as any;

    await expect(handleImInbound(connectorId, userId, 'feishu', body)).resolves.toMatchObject({
      handled: true,
      reason: 'attachment_download_failed',
    });
    expect(db.prepare(
      'SELECT content FROM im_outbox WHERE user_id = ? AND connector_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(userId, connectorId)).toMatchObject({
      content: '附件下载失败，请稍后重试或重新发送。',
    });
  });

  it('文件附件名去掉目录穿越，并以文件附件路径进入任务文本', async () => {
    const body = feishuEvent({
      eventId: 'event-file-download',
      messageId: 'om_file_download',
      senderId: 'ou_attachment',
      messageType: 'file',
      content: { file_key: 'file_v3_download', file_name: '../../机密.txt' },
    });
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('tenant_access_token')) {
        return new Response(JSON.stringify({ tenant_access_token: 't', expire: 7200 }), { status: 200 });
      }
      return new Response('hello', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }) as any;

    await handleImInbound(connectorId, userId, 'feishu', body);
    const inbound = db.prepare(
      'SELECT content FROM im_inbound_event WHERE connector_id = ? AND external_id = ?',
    ).get(connectorId, 'event-file-download') as any;
    expect(inbound.content).toContain('文件附件:');
    expect(inbound.content).toContain('机密.txt');
    expect(inbound.content).not.toContain('../../机密.txt');
  });
});
