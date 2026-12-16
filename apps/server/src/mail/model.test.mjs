import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, parseListUnsubscribe, stripHtml, quickRepliesFor, canOneClickUnsub, findUnsubLinkInHtml, detectNeedsReply, classifySyncError, detectSuspicious, buildDraftPrompt, buildStyleDraftPrompt, bucketOf, buildDigest, sanitizeEmailHtml } from './model.js';

function hdrs(o) { return o; }

test('一键退订：有 List-Unsubscribe + One-Click', () => {
  const m = parseMessage({
    from: { value: [{ address: 'News@Site.com', name: '站点' }] },
    to: { value: [{ address: 'me@x.com' }] },
    subject: '本周精选',
    text: 'hello',
    html: '<p>x</p>',
    date: new Date('2026-12-01T10:00:00Z'),
    'message-id': '<abc@mail>',
    headers: hdrs({
      'list-unsubscribe': '<https://site.com/u?id=1>, <mailto:u@site.com>',
      'list-unsubscribe-post': 'List-Unsubscribe=One-Click',
    }),
  });
  assert.equal(m.fromEmail, 'news@site.com');
  assert.equal(m.category, 'newsletter');
  assert.equal(m.unsub.http, 'https://site.com/u?id=1');
  assert.equal(m.unsub.mailto, 'mailto:u@site.com');
  assert.equal(m.unsub.oneClick, true);
  assert.ok(canOneClickUnsub(m));
  assert.equal(m.messageId, 'abc@mail');
  assert.equal(m.quickReplies[0].label, '礼貌退订');
});

test('无标准头：从 HTML 退订链接兜底，非一键', () => {
  const html = '<a href="https://blog.com/unsubscribe?e=1">点击退订</a>';
  const m = parseMessage({ from: 'me@blog.com', subject: '文章', html, headers: {} });
  assert.equal(m.unsub.http, 'https://blog.com/unsubscribe?e=1');
  assert.equal(m.unsub.oneClick, false);
  assert.equal(m.unsub.has, true);
});

test('One-Click 需 http 链接存在才为真（只有 mailto 不算）', () => {
  const m = parseMessage({ from: 'a@b.com', subject: 's', headers: { 'list-unsubscribe': '<mailto:x@y.com>', 'list-unsubscribe-post': 'List-Unsubscribe=One-Click' } });
  assert.equal(m.unsub.oneClick, false);
  assert.equal(m.unsub.mailto, 'mailto:x@y.com');
});

test('验证码邮件：命中 code、无快捷回复', () => {
  const m = parseMessage({ from: { value: [{ address: 'noreply@bank.com' }] }, subject: '登录验证码', text: '您的验证码是 882391，5 分钟内有效', headers: {} });
  assert.equal(m.category, 'verification');
  assert.equal(m.verifyCode, '882391');
  assert.deepEqual(m.quickReplies, []);
});

test('个人往来：4 条快捷回复、主题兜底', () => {
  const m = parseMessage({ from: { value: [{ address: 'friend@p.com', name: '李雷' }] }, to: { value: [{ address: 'me@x.com' }] }, subject: '', text: '周末一起吃饭吗', headers: {} });
  assert.equal(m.category, 'personal');
  assert.equal(m.subject, '（无主题）');
  assert.equal(m.quickReplies.length, 4);
});

test('交易类：命中订单/发票', () => {
  const m = parseMessage({ from: 'shop@e.com', subject: '你的订单已发货', text: '订单号 123', headers: {} });
  assert.equal(m.category, 'transaction');
  assert.ok(m.quickReplies.some((r) => r.label === '已收到'));
});

test('parseListUnsubscribe 裸 url', () => {
  const r = parseListUnsubscribe('https://x.com/u?a=1');
  assert.equal(r.http, 'https://x.com/u?a=1');
});

test('stripHtml 去标签与实体', () => {
  assert.equal(stripHtml('<p>Hi&nbsp;there &amp; you</p>'), 'Hi there & you');
});

test('findUnsubLinkInHtml 关键词命中', () => {
  const u = findUnsubLinkInHtml('<a href="http://a.com/x">unsubscribe</a><a href="http://a.com/y">首页</a>');
  assert.equal(u, 'http://a.com/x');
});

test('地址为纯字符串时提取邮箱', () => {
  const m = parseMessage({ from: 'Someone <s@x.com>', subject: 'hi', headers: {} });
  assert.equal(m.fromEmail, 's@x.com');
});

test('date 字符串转时间戳', () => {
const m = parseMessage({ from: 'a@b.com', subject: 's', date: '2026-01-02T03:04:05Z', headers: {} });
assert.equal(m.dateTs, Date.parse('2026-01-02T03:04:05Z'));
});

// —— needsReply 需回复识别 ——
test('detectNeedsReply: 个人往来带问句 → true', () => {
  assert.equal(detectNeedsReply({ category: 'personal', fromEmail: 'li@corp.com', subject: '方案确认', body: '你什么时候方便？我们过一下', inReplyTo: '', listId: '' }), true);
});
test('detectNeedsReply: 已在回复线程 → true', () => {
  assert.equal(detectNeedsReply({ category: 'personal', fromEmail: 'li@corp.com', subject: 'Re: 排期', body: 'ok', inReplyTo: 'x@y', listId: '' }), true);
});
test('detectNeedsReply: noreply 发件 → false', () => {
  assert.equal(detectNeedsReply({ category: 'personal', fromEmail: 'no-reply@x.com', subject: '可以吗？', body: '', inReplyTo: '', listId: '' }), false);
});
test('detectNeedsReply: 邮件列表群发 → false', () => {
  assert.equal(detectNeedsReply({ category: 'personal', fromEmail: 'b@x.com', subject: '在吗？', body: '', inReplyTo: '', listId: 'news.x' }), false);
});
test('detectNeedsReply: 非个人分类 → false', () => {
  assert.equal(detectNeedsReply({ category: 'newsletter', fromEmail: 'b@x.com', subject: '在吗？', body: '', inReplyTo: '', listId: '' }), false);
});
test('detectNeedsReply: 个人但无请求信号 → false', () => {
  assert.equal(detectNeedsReply({ category: 'personal', fromEmail: 'b@x.com', subject: '周报存档', body: '见附件', inReplyTo: '', listId: '' }), false);
});
test('parseMessage: 个人问句邮件 needsReply=true', () => {
  const r = parseMessage({ from: { value: [{ address: 'wang@corp.com', name: '王' }] }, subject: '评审时间', text: '你周三方便吗？', headers: {} });
  assert.equal(r.category, 'personal');
  assert.equal(r.needsReply, true);
});
test('parseMessage: 订阅邮件 needsReply=false', () => {
  const r = parseMessage({ from: 'news@list.com', subject: '本周更新', text: '点击查看', headers: { 'list-unsubscribe': '<mailto:u@list.com>' } });
  assert.equal(r.category, 'newsletter');
  assert.equal(r.needsReply, false);
});

// —— classifySyncError 同步失败归因 ——
test('classifySyncError: Gmail 裸 Command failed → auth + 需授权码引导', () => {
  const r = classifySyncError('imap.gmail.com', 'Command failed');
  assert.equal(r.kind, 'auth'); assert.equal(r.needsCode, true); assert.equal(r.likelyWrongPassword, true);
});
test('classifySyncError: 163 认证失败 → likelyWrongPassword', () => {
  const r = classifySyncError('imap.163.com', 'LOGIN failed (failure): [AUTHENTICATIONFAILED] Invalid credentials');
  assert.equal(r.kind, 'auth'); assert.equal(r.likelyWrongPassword, true); assert.equal(r.provider, '网易邮箱');
});
test('classifySyncError: 网络错误优先于认证', () => {
  const r = classifySyncError('imap.163.com', 'getaddrinfo ENOTFOUND imap.163.com');
  assert.equal(r.kind, 'network'); assert.equal(r.likelyWrongPassword, false);
});
test('classifySyncError: 企业邮箱认证失败不引导授权码(needsCode=false)', () => {
  const r = classifySyncError('imap.mxhichina.com', 'LOGIN failed Invalid credentials');
  assert.equal(r.kind, 'auth'); assert.equal(r.needsCode, false); assert.equal(r.likelyWrongPassword, false);
});
test('classifySyncError: 未知主机+无信号 → unknown', () => {
  const r = classifySyncError('imap.somehost.tld', 'something odd');
  assert.equal(r.kind, 'unknown'); assert.equal(r.likelyWrongPassword, false);
});

// —— detectSuspicious / bucketOf / buildDigest ——
test('detectSuspicious: 仿冒银行+付款请求+链接 → true', () => {
  assert.equal(detectSuspicious({ fromEmail: 'secure@paypal-support.com', subject: '紧急：您的账户需立即验证', body: '点击此处 https://x.com/verify 确认付款请求' }), true);
});
test('detectSuspicious: 正常个人邮件 → false', () => {
  assert.equal(detectSuspicious({ fromEmail: 'li@corp.com', subject: '下周会议时间', body: '周二下午方便吗？' }), false);
});
test('bucketOf: 可疑优先于需回复', () => {
  assert.equal(bucketOf({ category: 'personal', needsReply: true, subject: '请确认付款', body: '点击 https://x 立即验证', fromEmail: 'no-reply@paypal.com' }), 'suspicious');
});
test('bucketOf: 需回复且拖了5天 → followup', () => {
  const now = Date.now();
  assert.equal(bucketOf({ category: 'personal', needsReply: true, dateTs: now - 5 * 86400000, subject: '在吗？', body: '方便吗' }, now), 'followup');
});
test('bucketOf: 需回复且新 → reply', () => {
  const now = Date.now();
  assert.equal(bucketOf({ category: 'personal', needsReply: true, dateTs: now - 3600000, subject: '在吗？', body: '方便吗' }, now), 'reply');
});
test('bucketOf: 订阅可退订 → clean', () => {
  assert.equal(bucketOf({ category: 'newsletter', needsReply: false, unsub: { has: true } }), 'clean');
});
test('bucketOf: 验证码 → fyi', () => {
  assert.equal(bucketOf({ category: 'verification', needsReply: false, unsub: { has: false } }), 'fyi');
});
test('buildDigest: 各桶计数拼句', () => {
  const d = buildDigest({ total: 50, reply: 3, followup: 2, suspicious: 1, clean: 20 });
  assert.ok(d.sentence.includes('50 封')); assert.ok(d.sentence.includes('1 封')); assert.ok(d.sentence.includes('需复核'));
});
test('buildDigest: 空收件箱', () => {
  assert.ok(buildDigest({ total: 0 }).sentence.includes('暂无'));
});

// —— buildDraftPrompt ——
test('buildDraftPrompt: 含来信主题/正文 + system 禁编造', () => {
  const m = buildDraftPrompt({ fromName: '张三', fromEmail: 'z@a.com', subject: '排期确认', body: '下周二可以吗' }, '更正式');
  assert.equal(m.length, 2); assert.equal(m[0].role, 'system'); assert.equal(m[1].role, 'user');
  assert.ok(m[0].content.includes('绝不编造')); assert.ok(m[0].content.includes('更正式'));
  assert.ok(m[1].content.includes('排期确认')); assert.ok(m[1].content.includes('下周二可以吗'));
});

// —— sanitizeEmailHtml 安全 ——
test('sanitize: 剥离 script 及其内容', () => {
  const h = sanitizeEmailHtml('<p>hi</p><script>alert(1)</script>');
  assert.ok(!/script|alert/i.test(h)); assert.ok(h.includes('hi'));
});
test('sanitize: img onerror 事件被去除', () => {
  const h = sanitizeEmailHtml('<img src="https://x/a.png" onerror="alert(1)">');
  assert.ok(!/onerror/i.test(h)); assert.ok(/src="https:\/\/x\/a.png"/.test(h));
});
test('sanitize: javascript: 链接被丢(降级为文本)', () => {
  const h = sanitizeEmailHtml('<a href="javascript:alert(1)">点我</a>');
  assert.ok(!/javascript:/i.test(h)); assert.ok(h.includes('点我'));
});
test('sanitize: data: 图片被丢', () => {
  const h = sanitizeEmailHtml('<img src="data:image/svg+xml,<svg onload=alert(1)>">');
  assert.ok(!/data:/i.test(h));
});
test('sanitize: 保留正常段落/链接/表格/图片', () => {
  const h = sanitizeEmailHtml('<table><tr><td>a</td></tr></table><p>正文 <a href="https://ok.com">链</a> <img src="https://i.com/x.png"></p>');
  assert.ok(h.includes('<table>') && h.includes('<td>') && h.includes('href="https://ok.com"') && h.includes('src="https://i.com/x.png"'));
  assert.ok(/rel="[^"]*noopener/.test(h));
});
test('sanitize: style 白名单(留 color 去 url/behavior)', () => {
  const h = sanitizeEmailHtml('<span style="color:red;background:url(x)">t</span>');
  assert.ok(/color:red/.test(h)); assert.ok(!/url\(/i.test(h));
});
test('sanitize: 剥离 DOCTYPE 声明，不显示成正文', () => {
  const h = sanitizeEmailHtml('<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><html><body><p>正文</p></body></html>');
  assert.ok(!/DOCTYPE/i.test(h), '不应残留 DOCTYPE');
  assert.ok(!/html|body/i.test(h.replace(/<[^>]*>/g, '')), '标签外不应有 html/body 文字');
  assert.ok(/>正文</.test(h), '正文应保留');
});
test('buildStyleDraftPrompt: 把历史发件作为范例注入 prompt', () => {
  const msgs = buildStyleDraftPrompt({ examples: [{ subject: '催款', body: '王总您好，烦请于本周五前付款，谢谢。' }, { subject: '会议', body: '李工好，下周一下午2点开会，请确认。' }], topic: '提醒对账', tone: '礼貌' });
  const sys = msgs.find((m) => m.role === 'system').content;
  const usr = msgs.find((m) => m.role === 'user').content;
  assert.ok(/历史邮件/.test(sys) && /范例1/.test(usr) && /催款/.test(usr), '应嵌入历史范例');
  assert.ok(/提醒对账/.test(usr), '应带入主题/要点');
  assert.ok(/礼貌/.test(sys), '语气应进 system');
});
test('buildStyleDraftPrompt: 无范例也不报错、仍能起草', () => {
  const msgs = buildStyleDraftPrompt({ examples: [], topic: '报价' });
  assert.equal(msgs.length, 2);
  assert.ok(/报价/.test(msgs.find((m) => m.role === 'user').content));
});
