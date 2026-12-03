import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db, dataDir } from '../src/db';
import { feishuProvider } from '../src/services/im/providers/feishu';
import {
  enqueueImOutboxDelivery,
  listImOutbox,
} from '../src/services/im-outbox';
import { queueImFileMessage, queueImTaskCompletionDelivery } from '../src/services/im';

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
    JSON.stringify({ appId: 'cli_outbound', appSecret: 'secret' }),
    Date.now(),
    Date.now(),
  );
  return connectorId;
}

function seedConversation(userId: string): string {
  const conversationId = `conv_${randomUUID()}`;
  db.prepare(
    `INSERT INTO conversation (id, user_id, title, created_at, updated_at)
     VALUES (?, ?, '附件回传', ?, ?)`,
  ).run(conversationId, userId, Date.now(), Date.now());
  return conversationId;
}

describe('IM 出站附件', () => {
  let userId = '';
  let connectorId = '';
  let conversationId = '';
  let attachmentDir = '';

  beforeEach(async () => {
    userId = seedUser();
    connectorId = seedConnector(userId);
    conversationId = seedConversation(userId);
    attachmentDir = join(dataDir, 'test-im-outbound', userId);
    await mkdir(attachmentDir, { recursive: true });
  });

  afterEach(async () => {
    globalThis.fetch = ORIGINAL_FETCH;
    db.prepare('DELETE FROM im_outbox WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM conversation_file WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM conversation WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM im_connector WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user WHERE id = ?').run(userId);
    await rm(attachmentDir, { recursive: true, force: true });
    await rm(join(dataDir, 'im-outbound', userId), { recursive: true, force: true });
  });

  it('飞书图片附件使用原生图片上传与图片消息', async () => {
    const calls: string[] = [];
    let sentBody: any = null;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      calls.push(href);
      if (href.includes('tenant_access_token')) {
        return new Response(JSON.stringify({ tenant_access_token: 'tenant-token', expire: 7200 }), {
          status: 200,
        });
      }
      if (href.includes('/im/v1/images')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { image_key: 'img_outbound' },
        }), { status: 200 });
      }
      if (href.includes('/im/v1/messages')) {
        sentBody = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({
          code: 0,
          data: { message_id: 'om_outbound_image' },
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as any;

    await feishuProvider.send(
      { appId: 'cli_outbound', appSecret: 'secret' },
      {
        to: 'ou_file',
        receiveIdType: 'open_id',
        file: {
          name: 'preview.png',
          mimeType: 'image/png',
          kind: 'image',
          data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
        },
      },
    );

    expect(calls.some((url) => url.includes('/im/v1/images'))).toBe(true);
    expect(calls.some((url) => url.includes('/im/v1/files'))).toBe(false);
    expect(sentBody).toMatchObject({
      msg_type: 'image',
      content: JSON.stringify({ image_key: 'img_outbound' }),
    });
  });

  it('同一批文字分片严格先于附件发送', async () => {
    enqueueImOutboxDelivery({
      userId,
      connectorId,
      recipient: 'ou_order',
      receiveIdType: 'open_id',
      text: '甲'.repeat(2500),
      files: [{
        name: 'report.txt',
        mimeType: 'text/plain',
        kind: 'file',
        data: Buffer.from('report').toString('base64'),
      }],
    });
    const rows = listImOutbox(userId, connectorId).sort((a, b) => a.chunkIndex - b.chunkIndex);
    expect(rows.map((row) => row.chunkIndex)).toEqual([1, 2, 3]);
    expect(rows[2].file?.name).toBe('report.txt');

    const sent: string[] = [];
    const { flushImOutboxOnce } = await import('../src/services/im-outbox');
    await flushImOutboxOnce(10, userId, async (_userId, _connectorId, input) => {
      sent.push(input.file?.name || String(input.content || ''));
      return { message_id: `om_${sent.length}` };
    });
    expect(sent[0]).toBe('甲'.repeat(1800));
    expect(sent[1]).toBe('甲'.repeat(700));
    expect(sent[2]).toBe('report.txt');
  });

  it('任务完成只回传本次新增且不超过 20MB 的交付附件', async () => {
    const startedAt = Date.now();
    const validPath = join(attachmentDir, 'report.txt');
    const oldPath = join(attachmentDir, 'old.txt');
    await writeFile(validPath, 'hello');
    await writeFile(oldPath, 'old');
    const insertFile = db.prepare(
      `INSERT INTO conversation_file
       (id, conversation_id, user_id, space_id, name, path, category, mime_type, size, source, message_id, created_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'agent', NULL, ?)`,
    );
    insertFile.run(randomUUID(), conversationId, userId, 'report.txt', validPath, 'deliverable', 'text/plain', 5, startedAt + 1);
    const validFileId = (db.prepare(
      'SELECT id FROM conversation_file WHERE conversation_id = ? AND name = ?',
    ).get(conversationId, 'report.txt') as { id: string }).id;
    db.prepare(
      'INSERT INTO conversation_file_task (file_id, task_id, created_at) VALUES (?, ?, ?)',
    ).run(validFileId, 'task_explicit', startedAt + 1);
    insertFile.run(randomUUID(), conversationId, userId, 'old.txt', oldPath, 'deliverable', 'text/plain', 3, startedAt - 1);
    insertFile.run(randomUUID(), conversationId, userId, 'unowned.txt', oldPath, 'deliverable', 'text/plain', 3, startedAt + 4);
    insertFile.run(randomUUID(), conversationId, userId, 'huge.bin', join(attachmentDir, 'huge.bin'), 'deliverable', 'application/octet-stream', 21 * 1024 * 1024, startedAt + 2);
    const hugeFileId = (db.prepare(
      'SELECT id FROM conversation_file WHERE conversation_id = ? AND name = ?',
    ).get(conversationId, 'huge.bin') as { id: string }).id;
    db.prepare(
      'INSERT INTO conversation_file_task (file_id, task_id, created_at) VALUES (?, ?, ?)',
    ).run(hugeFileId, 'task_explicit', startedAt + 2);
    insertFile.run(randomUUID(), conversationId, userId, 'debug.log', join(attachmentDir, 'debug.log'), 'intermediate', 'text/plain', 2, startedAt + 3);

    const queued = await queueImTaskCompletionDelivery({
      userId,
      connectorId,
      recipient: 'ou_result',
      receiveIdType: 'open_id',
      conversationId,
      taskId: 'task_explicit',
      text: '任务完成。',
    });

    expect(queued).toMatchObject({ textRows: 1, fileRows: 1, skippedFiles: 1 });
    const rows = listImOutbox(userId, connectorId).sort((a, b) => a.chunkIndex - b.chunkIndex);
    expect(rows).toHaveLength(2);
    expect(rows[0].content).toContain('任务完成');
    expect(rows[0].content).toContain('1 个交付附件未回传');
    expect(rows[1].file).toMatchObject({
      name: 'report.txt',
      path: validPath,
      kind: 'file',
    });
  });

  it('手动附件落盘后进入持久化 outbox，而不是把 base64 塞进队列', async () => {
    const queued = await queueImFileMessage(userId, connectorId, {
      to: 'ou_manual_file',
      receiveIdType: 'open_id',
      file: {
        name: 'manual.txt',
        mimeType: 'text/plain',
        kind: 'file',
        data: Buffer.from('manual').toString('base64'),
      },
    });
    expect(queued).toMatchObject({
      queued: true,
      file: { name: 'manual.txt', kind: 'file' },
    });
    const row = listImOutbox(userId, connectorId)[0];
    expect(row.file?.path).toContain(join('im-outbound', userId, connectorId));
    expect(JSON.stringify(row.file)).not.toContain('bWFudWFs');
    await expect(readFile(String(row.file?.path), 'utf8')).resolves.toBe('manual');
  });
});
