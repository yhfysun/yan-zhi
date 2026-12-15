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
