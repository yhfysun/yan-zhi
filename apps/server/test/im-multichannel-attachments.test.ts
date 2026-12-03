import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db, dataDir } from '../src/db';
import { ensureImAccessPolicy, updateImAccessPolicy } from '../src/services/im-access';
import {
  handleDingtalkInbound,
  handleWechatInbound,
  handleWechatPersonalInbound,
  parseDingtalkInbound,
  parseWechatInbound,
} from '../src/services/im';

const ORIGINAL_FETCH = globalThis.fetch;

function seedUser(): string {
  const userId = `user_${randomUUID()}`;
  db.prepare(
    'INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(userId, userId, 'x', Date.now());
  return userId;
}

function seedConnector(userId: string, provider: string, config: Record<string, unknown>): string {
  const connectorId = `connector_${randomUUID()}`;
  db.prepare(
    `INSERT INTO im_connector (
       id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at
     ) VALUES (?, ?, ?, '多渠道路由', ?, NULL, 1, ?, ?)`,
  ).run(connectorId, userId, provider, JSON.stringify(config), Date.now(), Date.now());
  ensureImAccessPolicy(userId, connectorId);
  updateImAccessPolicy(userId, connectorId, { allowedUsers: ['ou_owner', 'staff_owner', 'wx_owner'] });
  return connectorId;
}

describe('IM 多通道入站附件', () => {
  let userId = '';

  beforeEach(() => {
    userId = seedUser();
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    db.prepare(
      'DELETE FROM im_inbound_event WHERE connector_id IN (SELECT id FROM im_connector WHERE user_id = ?)',
    ).run(userId);
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_access_policy WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
    void rm(join(dataDir, 'im-attachments', userId), { recursive: true, force: true });
    void rm(join(dataDir, 'test-personal-media', userId), { recursive: true, force: true });
  });

  it('企业微信图片按 MediaId 下载并进入任务文本', async () => {
    const connectorId = seedConnector(userId, 'wechat', {
      corpId: 'corp',
      secret: 'secret',
      agentId: '100001',
    });
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('/gettoken')) {
        return new Response(JSON.stringify({ errcode: 0, access_token: 'wecom-token' }));
      }
      if (String(url).includes('/media/get')) {
        return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as any;
    const xml = `<xml><MsgType><![CDATA[image]]></MsgType><MsgId>wx_msg</MsgId><FromUserName><![CDATA[wx_owner]]></FromUserName><ToUserName><![CDATA[corp]]></ToUserName><AgentID>100001</AgentID><MediaId><![CDATA[media_1]]></MediaId></xml>`;
    const parsed = parseWechatInbound(xml);
    expect(parsed).toMatchObject({ msgType: 'image', mediaId: 'media_1' });

    await expect(handleWechatInbound(connectorId, userId, parsed)).resolves.toMatchObject({
      handled: true,
      reason: 'model_not_found',
    });
    const row = db.prepare(
      'SELECT content, file_json FROM im_inbound_event WHERE external_id = ?',
    ).get('wx_msg') as any;
    expect(row.content).toContain('已存档:');
    expect(JSON.parse(row.file_json)[0]).toMatchObject({ kind: 'image', mimeType: 'image/png' });
  });

  it('钉钉图片通过 downloadCode 换取下载地址并落盘', async () => {
    const connectorId = seedConnector(userId, 'dingtalk', {
      clientId: 'ding-client',
      clientSecret: 'ding-secret',
      robotCode: 'robot',
    });
    globalThis.fetch = vi.fn(async (url: string) => {
      const href = String(url);
      if (href.includes('/oauth2/accessToken')) {
        return new Response(JSON.stringify({ accessToken: 'ding-token' }));
      }
      if (href.includes('/robot/messageFiles/download')) {
        return new Response(JSON.stringify({ downloadUrl: 'https://example.com/ding-file' }));
      }
      if (href === 'https://example.com/ding-file') {
        return new Response('file-body', {
          status: 200,
          headers: {
            'content-type': 'text/plain',
            'content-disposition': 'attachment; filename="ding.txt"',
          },
        });
      }
      return new Response('not found', { status: 404 });
    }) as any;
    const payload = {
      msgId: 'ding_msg',
      msgtype: 'file',
      senderStaffId: 'staff_owner',
      conversationType: '1',
      content: { downloadCode: 'code_1', fileName: 'ding.txt' },
    };
    expect(parseDingtalkInbound(payload)).toMatchObject({
      msgtype: 'file',
      downloadCode: 'code_1',
      fileName: 'ding.txt',
    });

    await expect(handleDingtalkInbound(connectorId, userId, payload)).resolves.toMatchObject({
      handled: true,
      reason: 'model_not_found',
    });
    const row = db.prepare(
      'SELECT content, file_json FROM im_inbound_event WHERE external_id = ?',
    ).get('ding_msg') as any;
    expect(row.content).toContain('文件附件:');
    expect(JSON.parse(row.file_json)[0]).toMatchObject({ name: 'ding.txt', kind: 'file' });
  });

  it('个人微信桥接媒体路径复用同一套附件存储', async () => {
    const connectorId = seedConnector(userId, 'wechat-personal', {
      bridgeToken: 'bridge-token',
    });
    const directory = join(dataDir, 'test-personal-media', userId);
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'voice.txt');
    await writeFile(path, 'voice');

    await expect(handleWechatPersonalInbound(connectorId, userId, {
      messageId: 'personal_media',
      fromUser: 'wx_owner',
      mediaPath: path,
      fileName: 'voice.txt',
      mimeType: 'text/plain',
      kind: 'file',
    })).resolves.toMatchObject({
      handled: true,
      reason: 'model_not_found',
    });
    const row = db.prepare(
      'SELECT content, file_json FROM im_inbound_event WHERE external_id = ?',
    ).get('personal_media') as any;
    expect(row.content).toContain('文件附件:');
    expect(JSON.parse(row.file_json)[0]).toMatchObject({ name: 'voice.txt', kind: 'file' });
  });
});
