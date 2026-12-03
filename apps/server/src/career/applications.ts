import type {
  CareerApplicationDraft,
  CareerApplicationKind,
  CareerClaim,
  CareerJob,
  CareerProfile,
} from '@yan-zhi/shared';
import { callCareerModel } from './model-call.js';
import {
  getCareerJob,
  getCareerProfile,
  listCareerClaims,
  saveCareerApplicationDraft,
} from './service.js';

export interface CareerApplicationInvoke {
  (userId: string, prompt: string): Promise<{ content: string; model: string }>;
}

export interface GenerateCareerApplicationOptions {
  invoke?: CareerApplicationInvoke;
}

export function buildCareerApplicationTemplate(
  job: CareerJob,
  profile: CareerProfile,
  claims: readonly CareerClaim[],
  kind: CareerApplicationKind,
  now = Date.now(),
): CareerApplicationDraft {
  const selected = claims
    .filter((claim) => claim.allowedIn.includes(kind === 'email' ? 'email' : 'cover'))
    .filter((claim) => claim.strength !== 'missing')
    .slice(0, 4);
  const evidenceLines = selected.map((claim) => `- ${claim.detail}`).join('\n');
  const content = kind === 'cover'
    ? [
      `您好，`,
      '',
      `我关注到 ${job.company} 的“${job.title}”岗位。我的经历集中在${profile.targetRoles.slice(0, 2).join('、') || profile.headline || '相关领域'}，以下内容均来自可核验履历：`,
      '',
      evidenceLines || '- 当前还没有可用于求职信的履历证据。',
      '',
      `我希望进一步了解岗位的业务目标与团队分工，并补充与岗位直接相关的作品或项目说明。感谢您的时间。`,
      '',
      profile.headline || '',
    ].join('\n')
    : [
      `主题：应聘 ${job.company} ${job.title}`,
      '',
      '您好，',
      '',
      `我在官方渠道看到 ${job.company} 的“${job.title}”岗位，希望申请并附上定制简历。以下匹配信息均来自已核验履历：`,
      '',
      evidenceLines || '- 当前还没有可用于申请邮件的履历证据。',
      '',
      '如方便，期待进一步沟通岗位职责、团队阶段和后续流程。感谢阅读。',
      '',
      profile.headline || '',
    ].join('\n');
  return {
    id: `career-application-${job.id}-${kind}-${now}`,
    jobId: job.id,
    company: job.company,
    jobTitle: job.title,
    kind,
    subject: kind === 'email' ? `应聘 ${job.company} ${job.title}` : `${job.company} · ${job.title} 求职信`,
    content,
    claimIds: selected.map((claim) => claim.id),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
  };
}

function extractJson(value: string): Record<string, unknown> {
  const trimmed = value.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const raw = fenced ? fenced[1] : trimmed;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回申请材料 JSON');
  return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
}

export async function generateCareerApplicationDraftWithAi(
  userId: string,
  jobId: string,
  kind: CareerApplicationKind,
  claimIds: string[],
  options: GenerateCareerApplicationOptions = {},
): Promise<CareerApplicationDraft> {
  const job = getCareerJob(userId, jobId);
  if (!job) throw new Error('岗位不存在');
  const profile = getCareerProfile(userId);
  const allowed = listCareerClaims(userId).filter((claim) => (
    claim.allowedIn.includes(kind === 'email' ? 'email' : 'cover')
    && claim.strength !== 'missing'
  ));
  const allowedIds = new Set(allowed.map((claim) => claim.id));
  const selectedIds = [...new Set(claimIds)].filter((id) => allowedIds.has(id));
  if (!selectedIds.length) throw new Error('请选择至少一条可用于申请材料的履历证据');
  const selected = allowed.filter((claim) => selectedIds.includes(claim.id));
  const prompt = [
    '你是求职材料起草助手。只改写用户选中的真实证据，不新增事实、数字、职级或职责。',
    '只返回 JSON：{"subject":"","content":"","claimIds":[]}。',
    'claimIds 必须与输入证据完全对应，不得新增。',
    `材料类型：${kind === 'email' ? '申请邮件' : '求职信'}`,
    `岗位：${job.company} · ${job.title}`,
    `候选人标题：${profile.headline}`,
    `岗位 JD：\n${String(job.jdText || '').slice(0, 12000)}`,
    `选中证据：\n${JSON.stringify(selected.map((claim) => ({
      id: claim.id,
      title: claim.title,
      detail: claim.detail,
      source: claim.source,
    })))}`,
  ].join('\n');
  const result = options.invoke
    ? await options.invoke(userId, prompt)
    : await callCareerModel(userId, [
      { role: 'system', content: '你输出稳定 JSON，不编造候选人的任何经历。' },
      { role: 'user', content: prompt },
    ], 1800);
  const parsed = extractJson(result.content);
  const returnedIds = Array.isArray(parsed.claimIds)
    ? parsed.claimIds.map(String).filter((id) => allowedIds.has(id))
    : selectedIds;
  if (returnedIds.some((id) => !selectedIds.includes(id))) {
    throw new Error('AI 申请材料引用了未选择的履历证据');
  }
  return saveCareerApplicationDraft(userId, {
    jobId: job.id,
    company: job.company,
    jobTitle: job.title,
    kind,
    subject: String(parsed.subject || ''),
    content: String(parsed.content || ''),
    claimIds: returnedIds.length ? returnedIds : selectedIds,
  });
}
