// 邮件领域内核（纯函数、零依赖、离线可测）
// 输入：mailparser simpleParser 的规范化结果，或等价的 {from,to,cc,subject,date,text,html,headers}
// headers 约定为普通对象：键小写，值为 string | string[]（service 负责把 imapflow/mailparser 的 Map 转成这个形状）

const UNSUB_KEYS = ['退订', '取消订阅', 'unsubscribe', '退阅', '取消关注'];
const VERIFY_KEYS = ['验证码', '校验码', '动态码', '动态密码', 'verification code', 'verify code', 'code is', 'code:'];
const NOREPLY = /no-?reply|don-?not-?reply|noreply|notify|mailer-daemon/i;
// 需要回复的措辞信号（问句 / 请求 / 期待回复）
const REPLY_HINT = /[?？]|请|麻烦|能否|可否|可以.{0,8}吗|是否|什么时候|怎样|怎么样|帮忙|协助|盼复|尽快回复|方便.{0,4}吗|等你|回复我|confirm|reply|please|could you|can you|would you|looking forward/i;

// 判断一封邮件是否「可能需要你回复」：仅个人往来、非群发/系统、且带问句或已在回复线程
export function detectNeedsReply(p) {
  if (!p || p.category !== 'personal') return false;
  if (NOREPLY.test(p.fromEmail || '')) return false;
  if (p.listId) return false; // 邮件列表群发不算
  if (p.inReplyTo) return true; // 已在往来线程里，多半需要你接话
  return REPLY_HINT.test(String(p.subject || '') + ' ' + String(p.body || ''));
}

function first(v) { return Array.isArray(v) ? v[0] : v; }
function hdrStr(headers, k) { return String(first((headers && headers[k]) || (headers && headers[k.toLowerCase()]) || '') || '').trim(); }

// 粗粒度去标签（仅用于摘要/退订链接扫描，非安全渲染）
export function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ').trim();
}

// 解析 RFC 2369 List-Unsubscribe 头：<url1>, <mailto:..>
export function parseListUnsubscribe(value) {
  const out = { http: '', mailto: '' };
  const s = String(value || '');
  const urls = s.match(/<([^>]+)>/g) || [];
  for (let raw of urls) {
    const u = raw.replace(/[<>]/g, '').trim();
    if (/^mailto:/i.test(u)) { if (!out.mailto) out.mailto = u; }
    else if (/^https?:\/\//i.test(u)) { if (!out.http) out.http = u; }
  }
  // 无尖括号的裸形式兜底
  if (!out.http) { const m = s.match(/https?:\/\/[^\s,>]+/i); if (m) out.http = m[0]; }
  if (!out.mailto) { const m = s.match(/mailto:[^\s,>]+/i); if (m) out.mailto = m[0]; }
  return out;
}

// 从 HTML 正文里找退订链接（无标准头时的兜底）
export function findUnsubLinkInHtml(html) {
  const src = String(html || '');
  const anchors = src.match(/<a\b[^>]*>([\s\S]*?)<\/a>/gi) || [];
  for (const a of anchors) {
    const text = stripHtml(a);
    const href = (a.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const isUnsub = UNSUB_KEYS.some((k) => text.toLowerCase().includes(k.toLowerCase()) || href.toLowerCase().includes('unsubscribe') || href.includes('退订'));
    if (isUnsub && /^https?:\/\//i.test(href)) return href;
  }
  return '';
}

// 从地址对象/字符串取 {email,name}
function pickAddr(from) {
  if (!from) return { email: '', name: '' };
  if (typeof from === 'string') {
    const m = from.match(/([^<>@]+@[^<>@]+)/); return { email: m ? m[1].trim() : from.trim(), name: '' };
  }
  if (Array.isArray(from.value) && from.value.length) {
    const v = from.value[0];
    return { email: String(v.address || '').toLowerCase(), name: String(v.name || from.name || '').trim() };
  }
  if (from.address) return { email: String(from.address).toLowerCase(), name: String(from.name || '').trim() };
  return { email: String(from.value || from.text || from.name || ''), name: String(from.name || '').trim() };
}

function addrList(to) {
  if (!to) return [];
  const arr = Array.isArray(to.value) ? to.value : (Array.isArray(to) ? to : []);
  return arr.map((x) => String(x.address || x).toLowerCase()).filter(Boolean);
}

// 主解析：产出入库用的规范化消息 + 退订 + 分类 + 快捷回复建议
export function parseMessage(raw) {
  const from = pickAddr(raw && raw.from);
  const subject = String((raw && raw.subject) || '').trim() || '（无主题）';
  const text = String((raw && raw.text) || '');
  const html = String((raw && raw.html) || '');
  const headers = (raw && raw.headers) || {};

  let unsub = parseListUnsubscribe(hdrStr(headers, 'list-unsubscribe'));
  const post = hdrStr(headers, 'list-unsubscribe-post').toLowerCase();
  if (!unsub.http) unsub.http = findUnsubLinkInHtml(html);
  const oneClick = /one-click/i.test(post) && !!unsub.http;
  const hasUnsub = !!(unsub.http || unsub.mailto);

  const bodyForScan = text || stripHtml(html);
  const lower = (subject + ' ' + bodyForScan).toLowerCase();
  const verifyHit = VERIFY_KEYS.some((k) => lower.includes(k.toLowerCase()));
  const code = verifyHit ? ((bodyForScan.match(/(?:验证码|校验码|动态码|code)[^0-9A-Za-z]{0,8}(\d{4,8}|[A-Z0-9]{6,8})/i) || [])[1] || '') : '';

  let category = 'personal';
  if (verifyHit && code) category = 'verification';
  else if (hasUnsub || NOREPLY.test(from.email) || UNSUB_KEYS.some((k) => lower.includes(k.toLowerCase()))) category = 'newsletter';
  else if (/发票|对账|支付|交易|订单|receipt|payment|invoice|账单/.test(lower)) category = 'transaction';
  else if (/系统|通知|安全提醒|security|alert|warning|验证登录|登录提醒/.test(lower)) category = 'system';

  const snippet = (bodyForScan.replace(/\s+/g, ' ').trim()).slice(0, 160);
  const listId = hdrStr(headers, 'list-id');
  const irt = String((raw && raw['in-reply-to']) || hdrStr(headers, 'in-reply-to') || '').replace(/[<>]/g, '').trim();
  const needsReply = detectNeedsReply({ category, fromEmail: from.email, subject, body: bodyForScan, inReplyTo: irt, listId });

  return {
    fromEmail: from.email,
    fromName: from.name,
    to: addrList(raw && raw.to),
    subject,
    snippet,
    dateTs: toTs(raw && raw.date),
    category,
    verifyCode: code || '',
    unsub: { has: hasUnsub, oneClick, http: unsub.http, mailto: unsub.mailto },
    quickReplies: quickRepliesFor(category, from),
    messageId: String((raw && (raw['message-id'] || (raw.headers && (raw.headers['message-id'])))) || '').replace(/[<>]/g, '').trim(),
    inReplyTo: irt,
    needsReply,
  };
}

function toTs(d) {
  if (!d) return 0;
  if (d instanceof Date) return d.getTime();
  const n = Date.parse(String(d));
  return Number.isFinite(n) ? n : 0;
}

// 快捷回复：按分类给确定性模板（个人往来才建议回复）
export function quickRepliesFor(category, from) {
  const who = (from && (from.name || from.email)) || '';
  if (category === 'verification') return [];
  if (category === 'newsletter') {
    return [{ label: '礼貌退订', text: '请把我从你们的邮件列表中移除，谢谢。' }];
  }
  if (category === 'transaction') {
    return [
      { label: '已收到', text: '好的，已收到，谢谢。' },
      { label: '需要更正', text: '这里有误，麻烦更正后再发我一次，谢谢。' },
    ];
  }
  return [
    { label: '好的/收到', text: '好的，收到。' },
    { label: '稍后回复', text: '收到，我稍后详细回复你。' },
    { label: '致谢', text: `谢谢${who ? '，' + (who.split(/[ ]/)[0]) : ''}！` },
    { label: '确认时间', text: '可以，这个时间没问题。' },
  ];
}

// 判断该消息是否支持「真·一键退订」(RFC 8058)
export function canOneClickUnsub(parsed) {
  return !!(parsed && parsed.unsub && parsed.unsub.oneClick && parsed.unsub.http);
}

// 起草回复的提示词（纯函数、可测）：让模型据来信内容起草，禁止编造事实/承诺。
export function buildDraftPrompt(msg, tone = '') {
  const from = String(msg.fromName || msg.fromEmail || '对方');
  const subject = String(msg.subject || '');
  const body = String(msg.body || msg.snippet || '').slice(0, 4000);
  const toneHint = tone ? `语气要求：${tone}。` : '语气：自然、简洁、礼貌。';
  const system = '你是邮件回复助手。只根据来信内容起草中文回复，绝不编造未提供的事实、价格、日期或承诺；' +
    '如需用户补充的信息，用方括号占位（如[时间]）。' + toneHint + '只输出回复正文，不要解释、不要署名以外的多余内容。';
  const user = `来信主题：${subject}\n发件人：${from}\n来信内容：\n${body}\n\n请据此起草一封回复。`;
  return [
    { id: 'sys', conversationId: '', role: 'system', createdAt: 0, content: system },
    { id: 'u1', conversationId: '', role: 'user', createdAt: 0, content: user },
  ];
}

// —— 同步失败归因（纯函数、可测）：把 IMAP/SMTP 异常分类，识别「填了登录密码而非授权码」这类可指导的失败 ——
const NET_ERR = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|network|getaddrinfo|socket hang|connect|代理|网络/i;
// imapflow 登录被拒常见措辞（含 Gmail 的裸 "Command failed"）
const AUTH_ERR = /auth|login|credential|password|invalid|\[ALERT\]|FAILED|plaintext|command failed|认证|登录|授权|密码/i;
const HOST_PROVIDER = [
  [/(163|126|yeah\.net)/i, { provider: '网易邮箱', needsCode: true }],
  [/(qq\.com|exmail)/i, { provider: '腾讯邮箱', needsCode: true }],
  [/(gmail|google)/i, { provider: 'Gmail', needsCode: true }],
  [/(feishu|lark)/i, { provider: '飞书邮箱', needsCode: true }],
  [/(mxhichina|aliyun)/i, { provider: '阿里企业邮箱', needsCode: false }],
  [/(office365|microsoft|outlook|hotmail|live)/i, { provider: 'Outlook', needsCode: true }],
];
export function classifySyncError(host, errText) {
  const s = String(errText || '');
  let provider = ''; let needsCode = false;
  for (const [re, m] of HOST_PROVIDER) { if (re.test(String(host || ''))) { provider = m.provider; needsCode = m.needsCode; break; } }
  let kind = 'unknown';
  if (NET_ERR.test(s)) kind = 'network';
  else if (AUTH_ERR.test(s)) kind = 'auth';
  // 只有「像认证失败 + 该服务商需要授权码」才值得引导去取授权码
  const likelyWrongPassword = kind === 'auth' && needsCode;
  return { kind, provider, needsCode, likelyWrongPassword };
}

// —— Copilot 决策队列：把邮件归入 需回复/需跟进/可疑/可清理/仅知悉（纯函数、可测）——
// 可疑＝涉钱/凭证/紧急操作 + (仿冒发件人 或 要求点链接)。命中归「需复核」，不是垃圾，提示别急着点。
const SUSPICIOUS_KW = /(密码重置|重置密码|立即验证|验证.{0,4}(账户|账号|身份)|账户.{0,4}(异常|冻结|suspend)|可疑活动|异常登录|紧急|urgent|汇款|转账|付款请求|payment (?:request|due)|invoice (?:overdue|pending)|verify your (?:account|password|identity)|click (?:here|to verify)|点击.{0,6}(验证|确认|激活)|confirm.{0,8}(payment|password|account))/i;
const SUSPICIOUS_SENDER = /(paypal|apple|app-?store|bank|银行|alipay|支付宝|wechat|微信|microsoft|google|amazon|netflix|paypal)/i;
export function detectSuspicious(p) {
  if (!p) return false;
  const s = (String(p.subject || '') + ' ' + String(p.body || p.snippet || '')).slice(0, 2500);
  if (!SUSPICIOUS_KW.test(s)) return false;
  const from = String(p.fromEmail || '');
  const linky = /(https?:\/\/[^\s]+)|(点\s*击|click here)/i.test(s);
  // 关键词 + 仿冒类发件人 或 要求点链接 → 需复核
  return SUSPICIOUS_SENDER.test(from) || linky;
}

// 单封归入哪个决策桶。now 可注入便于测试。
export function bucketOf(p, now = Date.now()) {
  if (!p) return 'fyi';
  if (detectSuspicious(p)) return 'suspicious';
  if (p.needsReply) {
    const ageDays = (now - (p.dateTs || now)) / 86400000;
    return ageDays >= 3 ? 'followup' : 'reply';
  }
  if (p.category === 'newsletter' || (p.unsub && p.unsub.has)) return 'clean';
  return 'fyi';
}

export const BUCKET_LABELS = { reply: '需回复', followup: '需跟进', suspicious: '需复核', clean: '可清理', fyi: '仅知悉' };

// 今日简报：规则为主（离线可跑），产出一句话 + 各桶计数。
export function buildDigest(counts) {
  const c = counts || {};
  const parts = [];
  if (c.suspicious) parts.push(`${c.suspicious} 封涉及付款/验证，先别点、需复核`);
  if (c.reply) parts.push(`${c.reply} 封等你回复`);
  if (c.followup) parts.push(`${c.followup} 封拖久了该跟进`);
  if (c.clean) parts.push(`${c.clean} 封可清理/退订`);
  const total = c.total || 0;
  const head = total ? `收件箱 ${total} 封` : '收件箱';
  return { sentence: head + (parts.length ? '：' + parts.join('，') : '，暂无需要你处理的'), counts: c };
}

// —— 邮件 HTML 安全渲染（白名单重建，杜绝 XSS/注入）——
const EMAIL_DROP_BLOCK = /<(script|style|iframe|object|embed|form|noscript|template)[\s\S]*?<\/\1>/gi;
const EMAIL_DROP_SELF = /<(link|meta|base)\b[^>]*>/gi;
const EMAIL_OK = new Set(['p','br','div','span','b','strong','i','em','u','s','strike','del','a','img','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','h1','h2','h3','h4','h5','h6','blockquote','pre','code','font']);
const SAFE_STYLE = ['color','background-color','text-align','font-size','font-weight','font-style','text-decoration'];
function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function dec(s){ return String(s||'').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#0?39;/g,"'").replace(/&apos;/gi,"'").replace(/&nbsp;/g,' ').replace(/&amp;/gi,'&'); }
function safeHref(u){ const s=String(u||'').trim(); return (/^(javascript|data|vbscript):/i.test(s))?'':s; }
function safeImg(u){ const s=String(u||'').trim(); return /^https?:\/\//i.test(s)?s:''; }
function safeStyle(v){ const o=[]; for(const d of String(v||'').split(';')){ const i=d.indexOf(':'); if(i<0)continue; const p=d.slice(0,i).trim().toLowerCase(); const val=d.slice(i+1).trim(); if(!SAFE_STYLE.includes(p))continue; if(/url\s*\(|expression|javascript|import|@|\\/i.test(val))continue; o.push(p+':'+val.replace(/["';<>]/g,'')); } return o.join(';'); }
export function sanitizeEmailHtml(html){
  let src=String(html||'').replace(/<!--[\s\S]*?-->/g,' ');
  src=src.replace(/<![^>]*>/g,' '); // 剥离 <!DOCTYPE ...> 等声明，避免被当成正文文字转义显示
  src=src.replace(EMAIL_DROP_BLOCK,' ').replace(EMAIL_DROP_SELF,' ');
  const out=[]; let last=0; let m;
  const TAG=/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  const attr=(block,k)=>{ const mm=new RegExp(k+'\\s*=\\s*(?:"([^"]*)"|'+"'"+'([^'+"'"+']*)'+"'"+'|([^\\s>]+))','i').exec(block); return mm?(mm[1]!=null?mm[1]:(mm[2]!=null?mm[2]:mm[3])):''; };
  while((m=TAG.exec(src))){
    out.push(esc(dec(src.slice(last,m.index)))); last=m.index+m[0].length;
    const closing=m[1]==='/'; const name=m[2].toLowerCase();
    if(!EMAIL_OK.has(name)) continue;
    if(name==='br'){ out.push('<br>'); continue; }
    if(closing){ out.push('</'+name+'>'); continue; }
    const a=m[3]||'';
    if(name==='a'){ const href=safeHref(attr(a,'href')); if(!href){ out.push(''); continue; } out.push('<a href="'+href.replace(/"/g,'')+'" target="_blank" rel="noopener noreferrer nofollow">'); continue; }
    if(name==='img'){ const s2=safeImg(attr(a,'src')); const alt=esc(attr(a,'alt')); if(!s2){ out.push(alt?('['+alt+']'):''); continue; } out.push('<img src="'+s2.replace(/"/g,'')+'" alt="'+alt+'" loading="lazy" referrerpolicy="no-referrer" style="max-width:100%;height:auto">'); continue; }
    const st=safeStyle(attr(a,'style'));
    if(name==='td'||name==='th'){ let x=''; const cs=attr(a,'colspan'), rs=attr(a,'rowspan'); if(/^\d+$/.test(cs))x+=' colspan="'+cs+'"'; if(/^\d+$/.test(rs))x+=' rowspan="'+rs+'"'; out.push('<'+name+(st?(' style="'+st+'"'):'')+x+'>'); continue; }
    out.push('<'+name+(st?(' style="'+st+'"'):'')+'>');
  }
  out.push(esc(dec(src.slice(last))));
  return out.join('');
}

// —— AI 写新邮件·学用户历史发件风格（纯函数、可测）：把已发送邮件作为 few-shot 范例 ——
export function buildStyleDraftPrompt({ examples = [], topic = '', toName = '', tone = '' } = {}) {
  const ex = (Array.isArray(examples) ? examples : [])
    .map((e) => ({ s: String(e.subject || '').trim(), b: String(e.body || '').trim().slice(0, 1200) }))
    .filter((e) => e.b)
    .slice(0, 6);
  const toneHint = tone ? `语气：${tone}。` : '';
  const system = '你是一位邮件写作助手。请严格模仿下面“我的历史邮件”的称呼、语气、结构与署名习惯来起草一封新邮件；' +
    '绝不编造未提供的事实、金额、日期或承诺，缺的信息用方括号占位（如[金额][日期]）。' + toneHint +
    '只输出邮件正文（可含简短问候与署名），不要解释、不要用 Markdown 代码块包裹。';
  const exBlock = ex.length
    ? '\n\n我的历史邮件范例（学它们的风格，不要照抄内容）：\n' + ex.map((e, i) => `【范例${i + 1}${e.s ? ' 主题:' + e.s : ''}】\n${e.b}`).join('\n---\n')
    : '';
  const user = `请写一封新邮件。\n收件对象：${toName || '对方'}\n主题/要点：${topic || '（见正文要求）'}${exBlock}`;
  return [
    { id: 'sys', conversationId: '', role: 'system', createdAt: 0, content: system },
    { id: 'u1', conversationId: '', role: 'user', createdAt: 0, content: user },
  ];
}

