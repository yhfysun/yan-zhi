import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanText, candidates, parseVCard, parseAny, isValidPhone, isValidEmail } from './parse.js';

test('手机号+邮箱：从邮件签名抽取', () => {
  const r = scanText('张三\n手机：13812345678\n邮箱 zhangsan@example.com\n某某科技有限公司');
  assert.ok(r.phones.includes('13812345678'), 'phones=' + JSON.stringify(r.phones));
  assert.ok(r.emails.includes('zhangsan@example.com'));
  assert.equal(r.name, '张三');
  assert.ok(/某某科技/.test(r.company));
});
test('微信 wxid 直接识别', () => {
  const r = scanText('加我微信 wxid_a1b2c3d4 详聊');
  assert.equal(r.wechat, 'wxid_a1b2c3d4');
});
test('自定义微信号需关键词', () => {
  const ok = scanText('微信号: hello_kitty88');
  assert.equal(ok.wechat, 'hello_kitty88');
  const loose = scanText('项目编号 A1B2C3D4 无关');
  assert.equal(loose.wechat, ''); // 无关键词，不误判
});
test('QQ 号需关键词，不误抓长数字', () => {
  const r = scanText('我的QQ：123456789 订单号 987654321');
  assert.equal(r.qq, '123456789');
});
test('手机号防误判：长数字串不误取', () => {
  const r = scanText('卡号 6222021234567890123456 请核对');
  assert.equal(r.phones.length, 0, 'phones=' + JSON.stringify(r.phones));
});
test('带 +86 与前导空格/分隔', () => {
  const r = scanText('联系电话 138-1234-5678');
  assert.ok(r.phones.includes('13812345678'), 'phones=' + JSON.stringify(r.phones));
});
test('candidates 原子项', () => {
  const c = candidates('手机13800001111 邮箱a@b.com 微信wxid_zzzzzzzz');
  const kinds = c.map((x) => x.kind).sort();
  assert.deepEqual(kinds, ['email', 'phone', 'wechat']);
});
test('parseVCard', () => {
  const v = parseVCard('BEGIN:VCARD\nVERSION:3.0\nFN:李四\nTEL;TYPE=CELL:13900001111\nEMAIL:lisi@x.com\nORG:某公司\nTITLE:经理\nEND:VCARD');
  assert.equal(v.name, '李四');
  assert.ok(v.phones.includes('13900001111'), 'phones=' + JSON.stringify(v.phones));
  assert.ok(v.emails.includes('lisi@x.com'));
  assert.equal(v.company, '某公司');
  assert.equal(v.title, '经理');
});
test('parseAny 自动分流 vcard/mecard/text', () => {
  assert.equal(parseAny('BEGIN:VCARD\nFN:A\nEND:VCARD').type, 'vcard');
  assert.equal(parseAny('MECARD:N:王五;TEL:13911112222;;').type, 'mecard');
  assert.equal(parseAny('电话 13711112222').type, 'text');
});
test('校验函数', () => {
  assert.ok(isValidPhone('13800001111'));
  assert.ok(isValidEmail('a@b.com'));
  assert.ok(!isValidEmail('a@b'));
});
