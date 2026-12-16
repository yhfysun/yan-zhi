// 办公·邮件/通讯录 内置 agent 工具：让聊天/办公模式的智能体能直接查邮件、起草、（经确认后）发送、退订、读写联系人。
// 范式同 notes/news/learning：BuiltInTool + registry.register + setOfficeToolUser 注入当前用户（按 uid 隔离）。
// 安全：只读/起草类自动执行；发送/退订/写入类必须 confirm=true（智能体须先获用户明确同意），落实 Copilot「不可逆动作必人审」。
import type { BuiltInTool, ToolRegistry } from '@yan-zhi/core';
import { mailService } from '../mail/service.js';
import { contactsService } from '../contacts/service.js';

let currentUserId = '';
export function setOfficeToolUser(userId: string): void { currentUserId = userId || ''; }

function toolOk(data: unknown) { return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], isError: false }; }
function toolError(message: string) { return { content: [{ type: 'text' as const, text: message }], isError: true }; }
function needUser() { return currentUserId || ''; }
function needConfirm(name: string) { return `「${name}」会真实执行不可逆动作，必须用户明确同意后在参数里传 confirm=true 才能调用。当前未确认，已拦截。`; }

// —— 只读：今日简报 / 邮件列表 / 读邮件 ——
class MailDigestTool implements BuiltInTool {
  name = 'mail_digest';
  description = '查看邮箱今日简报与决策队列计数（需回复/需跟进/需复核/可清理/仅知悉各多少封）+ 各桶代表邮件。适用：用户问"有什么邮件要处理/今天邮箱情况"。';
  inputSchema = { type: 'object', properties: {}, required: [] };
  async execute() {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { return toolOk(mailService.digest(uid)); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class MailListTool implements BuiltInTool {
  name = 'mail_list';
  description = '列出邮件。可按决策桶过滤：reply(需回复)/followup(需跟进)/suspicious(需复核)/clean(可清理)/fyi(仅知悉)，或按关键词搜索。适用：用户想看某类邮件。';
  inputSchema = { type: 'object', properties: { bucket: { type: 'string', enum: ['reply', 'followup', 'suspicious', 'clean', 'fyi', 'all'], description: '决策桶，缺省 all' }, query: { type: 'string', description: '关键词（发件人/主题/正文）' }, limit: { type: 'number', description: '最多返回封数，默认 20' } }, required: [] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try {
      const bucket = String(args.bucket || 'all');
      const r = mailService.listMessages(uid, { category: bucket, q: String(args.query || '') });
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
      const items = (r.items || []).slice(0, limit).map((m: any) => ({ id: m.id, from: m.fromName || m.fromEmail, subject: m.subject, snippet: m.snippet, dateTs: m.dateTs, bucket: m.bucket, needsReply: m.needsReply, seen: m.seen, unsubable: !!(m.unsub && m.unsub.has) }));
      return toolOk({ count: (r.items || []).length, items });
    } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class MailReadTool implements BuiltInTool {
  name = 'mail_read';
  description = '读取一封邮件全文 + 快捷回复建议。适用：用户要看某封邮件内容。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '邮件 id（来自 mail_list/mail_digest）' } }, required: ['id'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { const m = mailService.getMessage(uid, String(args.id || '')); return m ? toolOk(m) : toolError('邮件不存在'); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
// —— 起草（无副作用）——
class MailDraftReplyTool implements BuiltInTool {
  name = 'mail_draft_reply';
  description = '为某封邮件生成回复草稿（不发送）。返回可直接编辑的文本草稿。适用：用户想回复某封邮件、或问"帮我起草回复"。发送需另用 mail_send_reply 且经用户确认。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '邮件 id' }, tone: { type: 'string', description: '语气，如「更正式」「简短」「热情」，可空' } }, required: ['id'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { const r = await mailService.composeDraft(uid, String(args.id || ''), String(args.tone || '')); return toolOk(r); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
// —— 写/不可逆：必须 confirm=true ——
class MailSendReplyTool implements BuiltInTool {
  name = 'mail_send_reply';
  description = '真实发送一封回复邮件（不可逆）。★ 必须先向用户展示草稿并获其明确同意，再传 confirm=true 调用。未确认禁止调用。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '被回复的邮件 id' }, text: { type: 'string', description: '回复正文' }, toAll: { type: 'boolean', description: '是否回复全部' }, confirm: { type: 'boolean', description: '用户已明确同意发送，必须为 true' } }, required: ['id', 'text', 'confirm'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError(needConfirm('mail_send_reply 发送邮件'));
    try { const r = await mailService.sendReply(uid, String(args.id || ''), String(args.text || ''), !!args.toAll); return r.ok ? toolOk({ sent: true }) : toolError(r.error || '发送失败'); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class MailUnsubscribeTool implements BuiltInTool {
  name = 'mail_unsubscribe';
  description = '对某封邮件执行退订（不可逆）。支持一键(RFC8058)的会真实发出退订请求；不支持的返回退订链接/方式供用户手动。★ 须先获用户同意并传 confirm=true。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '邮件 id' }, confirm: { type: 'boolean', description: '用户已明确同意退订，必须为 true' } }, required: ['id', 'confirm'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError(needConfirm('mail_unsubscribe 退订'));
    try { const r = await mailService.oneClickUnsub(uid, String(args.id || '')); return toolOk(r); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
// —— 通讯录 ——
class ContactListTool implements BuiltInTool {
  name = 'contact_list';
  description = '列出/搜索联系人（姓名/公司/职位/地址/电话/邮箱/微信/QQ）。返回含 id，改删时用。适用：用户问"有没有某人的联系方式/我的联系人"，或改前先查。';
  inputSchema = { type: 'object', properties: { query: { type: 'string', description: '关键词，可空' } }, required: [] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { const r = contactsService.list(uid, String(args.query || '')); return toolOk(r); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class ContactGetTool implements BuiltInTool {
  name = 'contact_get';
  description = '读取一个联系人详情。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '联系人 id' } }, required: ['id'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { const c = contactsService.get(uid, String(args.id || '')); return c ? toolOk(c) : toolError('联系人不存在'); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class ContactTimelineTool implements BuiltInTool {
  name = 'contact_timeline';
  description = '查看与某联系人的往来邮件时间线 + 最近联系时间 + 距今多少天(久未联系)。适用：用户问"我和某人上次聊到啥/多久没联系了"。';
  inputSchema = { type: 'object', properties: { id: { type: 'string', description: '联系人 id' } }, required: ['id'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { return toolOk(contactsService.timeline(uid, String(args.id || ''))); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class ContactStaleTool implements BuiltInTool {
  name = 'contact_stale';
  description = '列出久未联系的人（有往来但超过 N 天没联系，默认 30 天）。适用：用户问"我该跟进谁/好久没联系的人"。';
  inputSchema = { type: 'object', properties: { days: { type: 'number', description: '阈值天数，默认 30' } }, required: [] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { return toolOk(contactsService.stale(uid, Number(args.days) || 30)); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class ContactRecognizeTool implements BuiltInTool {
  name = 'contact_recognize';
  description = '从一段文本（名片文字/邮件签名/vCard/聊天里贴的联系方式）识别出结构化联系人候选（姓名/电话/邮箱/微信/QQ/公司/职位/地址），不保存。返回 source 标明用了大模型(llm)还是规则兜底(rules)。适用：用户粘贴名片文字或说"把这个人存进通讯录"。';
  inputSchema = { type: 'object', properties: { text: { type: 'string', description: '名片/签名/邮件正文片段' } }, required: ['text'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    try { return toolOk(await contactsService.recognizeSmart(uid, String(args.text || ''))); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}
class ContactAddTool implements BuiltInTool {
  name = 'contact_add';
  description = '新增一个联系人（写入）。★ 须先与用户确认信息无误并传 confirm=true。可先 contact_recognize 得到候选再补充。';
  inputSchema = { type: 'object', properties: { name: { type: 'string' }, phones: { type: 'array', items: { type: 'string' } }, emails: { type: 'array', items: { type: 'string' } }, wechat: { type: 'string' }, qq: { type: 'string' }, company: { type: 'string' }, title: { type: 'string' }, address: { type: 'string' }, note: { type: 'string' }, confirm: { type: 'boolean', description: '用户已确认要保存，必须 true' } }, required: ['name', 'confirm'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError(needConfirm('contact_add 保存联系人'));
    try { const r = contactsService.add(uid, { name: String(args.name || ''), phones: args.phones || [], emails: args.emails || [], wechat: args.wechat || '', qq: args.qq || '', company: args.company || '', title: args.title || '', address: args.address || '', note: args.note || '', source: 'agent' }); return r.ok ? toolOk(r) : toolError((r as any).error || '保存失败'); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

// 修改联系人（增量）——写操作，需确认
class ContactUpdateTool implements BuiltInTool {
  name = 'contact_update';
  description = '修改已有联系人：只传要改的字段（如 company/title/address/phones/emails/note/tags），其余保持不动。★ 先用 contact_get 查现值、向用户复述改动并获确认后传 confirm=true。';
  inputSchema = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, phones: { type: 'array', items: { type: 'string' } }, emails: { type: 'array', items: { type: 'string' } }, wechat: { type: 'string' }, qq: { type: 'string' }, company: { type: 'string' }, title: { type: 'string' }, address: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, note: { type: 'string' }, confirm: { type: 'boolean', description: '用户已确认此修改，必须 true' } }, required: ['id', 'confirm'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError(needConfirm('contact_update 修改联系人'));
    try {
      const patch: Record<string, unknown> = {};
      for (const k of ['name', 'phones', 'emails', 'wechat', 'qq', 'company', 'title', 'address', 'tags', 'note']) if (args[k] !== undefined) patch[k] = args[k];
      if (!Object.keys(patch).length) return toolError('没有要修改的字段');
      const r = contactsService.patch(uid, String(args.id), patch);
      return r.ok ? toolOk(r) : toolError((r as any).error || '修改失败');
    } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

// 删除联系人——不可逆，需确认
class ContactDeleteTool implements BuiltInTool {
  name = 'contact_delete';
  description = '删除联系人（不可逆）。★ 必须复述姓名并请用户明确同意后传 confirm=true。建议删前先 contact_get 确认对象无误。';
  inputSchema = { type: 'object', properties: { id: { type: 'string' }, confirm: { type: 'boolean', description: '用户已明确同意删除，必须 true' } }, required: ['id', 'confirm'] };
  async execute(args: Record<string, unknown>) {
    const uid = needUser(); if (!uid) return toolError('当前会话没有用户态');
    if (args.confirm !== true) return toolError(needConfirm('contact_delete 删除联系人'));
    try { return toolOk(contactsService.remove(uid, String(args.id))); } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

const TOOLS: BuiltInTool[] = [
  new MailDigestTool(), new MailListTool(), new MailReadTool(), new MailDraftReplyTool(),
  new MailSendReplyTool(), new MailUnsubscribeTool(),
  new ContactListTool(), new ContactGetTool(), new ContactTimelineTool(), new ContactStaleTool(), new ContactRecognizeTool(), new ContactAddTool(), new ContactUpdateTool(), new ContactDeleteTool(),
];
export const OFFICE_READ_TOOL_NAMES = ['mail_digest', 'mail_list', 'mail_read', 'mail_draft_reply', 'contact_list', 'contact_get', 'contact_recognize'];
export const OFFICE_WRITE_TOOL_NAMES = ['mail_send_reply', 'mail_unsubscribe', 'contact_add', 'contact_update', 'contact_delete'];
export const OFFICE_TOOL_NAMES = TOOLS.map((t) => t.name);

export function registerOfficeTools(registry: ToolRegistry): void {
  for (const t of TOOLS) registry.register(t);
}
