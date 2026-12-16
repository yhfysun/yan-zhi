import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 关键：在 import db/service 之前把 DATA_DIR 指到独立临时库，绝不碰真实 data.db
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-mail-'));
process.env.DATA_DIR = tmp;

const { mailService } = await import('./service.js');
const { encrypt, decrypt } = await import('../utils/crypto.js');

const UID = 'test-uid';

test('账号：新增 → 列表不泄露密码 → 移除', () => {
  const r = mailService.addAccount(UID, { email: 'Me@163.com', imapHost: 'imap.163.com', user: 'me@163.com', password: 'authcode-123', label: '我的163' });
  assert.equal(r.ok, true);
  assert.equal(r.account.email, 'me@163.com');
  assert.equal(r.account.imapPort, 993);
  assert.ok(!('password' in r.account) && !('secret' in r.account) && !JSON.stringify(r.account).includes('authcode-123'), '账号返回不得含明文密码');

  const { items } = mailService.listAccounts(UID);
  assert.equal(items.length, 1);
  assert.equal(items[0].label, '我的163');

  const raw = mailService.getAccountRaw(UID, r.account.id);
  assert.notEqual(raw.secret_enc, 'authcode-123', '明文不得落库');
  assert.equal(decrypt(raw.secret_enc), 'authcode-123', '可正确解密');

  const del = mailService.removeAccount(UID, r.account.id);
  assert.equal(del.ok, true);
  assert.equal(mailService.listAccounts(UID).count, 0);
});

test('账号：缺字段被拒', () => {
  const bad = mailService.addAccount(UID, { email: 'x@y.com' });
  assert.equal(bad.ok, false);
  assert.ok(bad.error);
});

test('空态：无消息时 list/stats 正常', () => {
  const { items, count } = mailService.listMessages(UID);
  assert.equal(count, 0);
  assert.deepEqual(items, []);
  const s = mailService.stats(UID);
  assert.equal(s.total, 0);
  assert.equal(s.unread, 0);
});

test('encrypt/decrypt 往返（机器绑定主密钥）', () => {
  const c = encrypt('hello-密码-123');
  assert.notEqual(c, 'hello-密码-123');
  assert.equal(decrypt(c), 'hello-密码-123');
});

test('recipientHistory：聚合收发地址、大小写归一、按最近排序', async () => {
  const { db } = await import('../db.js');
  mailService.listMessages(UID); // 预热建表：触发 ensureDedup 补 dedup 列
  const ins = db.prepare(`INSERT INTO mail_message (id,uid,account_id,message_id,from_email,from_name,to_emails,date_ts,created,dedup)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const t = Date.now();
  ins.run('m1', UID, 'acct-t', 'i1', 'alice@a.com', 'Alice', JSON.stringify(['me@x.com']), t - 2000, t, 'd1');
  ins.run('m2', UID, 'acct-t', 'i2', 'bob@b.com', '', JSON.stringify(['me@x.com', 'carol@c.com']), t - 1000, t, 'd2');
  ins.run('m3', UID, 'acct-t', 'i3', 'Me@X.com ', '我', JSON.stringify(['alice@a.com']), t, t, 'd3');
  const list = mailService.recipientHistory(UID);
  const byEmail = Object.fromEntries(list.map((h) => [h.email, h]));
  assert.equal(byEmail['me@x.com'].count, 3, '收2+发1=3');
  assert.equal(byEmail['me@x.com'].name, '我', '发件名应被采集');
  assert.equal(byEmail['alice@a.com'].count, 2);
  assert.equal(byEmail['carol@c.com'].count, 1);
  assert.equal(list[0].email, 'me@x.com', '最近活跃排最前');
  // 隔离性：别的 uid 看不到
  assert.equal(mailService.recipientHistory('other-uid').length, 0);
});
