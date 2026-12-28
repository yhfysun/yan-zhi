// 任务托管模板（2026-12-27，借鉴灵光「任务代理/定时任务模板」）：
// 把定时任务 + 目标 + 凭证 + 审批 + 审计 + 主动反馈包装成可直接启用的事务模板。
// 风险分级：read=只读可自动；reversible=可逆（先备份/回收站）可自动；irreversible=对外/不可逆，默认停用且需显式确认。
export type TaskTemplateRisk = 'read' | 'reversible' | 'irreversible';

export interface TaskTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  schedule: { cronExpr?: string; intervalMinutes?: number };
  prompt: string;
  risk: TaskTemplateRisk;
  requiresApproval: boolean;
  defaultEnabled: boolean;
  credentialKinds?: string[];
}

export const TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: 'price-watch',
    name: '盯价提醒',
    category: '生活托管',
    description: '每天检查目标商品/服务价格，降价才提醒；只读不自动下单。',
    schedule: { cronExpr: '30 9 * * *' },
    prompt: '只读检查我指定的商品/服务价格；如果价格低于目标价，给出变化、链接与建议，但不要下单、不要支付、不要发送任何外部消息。',
    risk: 'read',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'renewal-reminder',
    name: '续费/到期提醒',
    category: '生活托管',
    description: '每周检查订阅、会员、域名、证书等到期日并提前提醒。',
    schedule: { cronExpr: '0 10 * * 1' },
    prompt: '只读检查我的订阅/会员/域名/证书等到期时间；列出 30 天内到期项和续费金额，不要自动续费或付款。',
    risk: 'read',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'daily-brief',
    name: '每日简报',
    category: '效率',
    description: '每天汇总今日待办、日程、学习任务与重要提醒。',
    schedule: { cronExpr: '0 8 * * *' },
    prompt: '汇总今天的待办、日程、学习任务和未读提醒，按优先级列出 3–5 条；只读，不修改任何任务。',
    risk: 'read',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'site-inspection',
    name: '网站巡检',
    category: '运维',
    description: '定时只读检查网站可用性/页面变化，异常时报告原因。',
    schedule: { cronExpr: '0 9 * * *' },
    prompt: '只读检查指定网站是否可访问、关键页面内容是否正常；记录状态码与异常原因，不执行任何写操作。',
    risk: 'read',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'temp-cleanup',
    name: '临时文件清理',
    category: '效率',
    description: '每周清理临时目录：先列清单并移入回收站/备份，可撤销。',
    schedule: { cronExpr: '0 3 * * 0' },
    prompt: '列出可清理的临时文件并估算空间；先备份/移入回收站，确认可恢复后再清理。不要删除任何业务文件或未备份数据。',
    risk: 'reversible',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'learning-backup',
    name: '学习数据备份',
    category: '学习',
    description: '每天自动生成英语单词线备份快照（最多保留 10 份）。',
    schedule: { cronExpr: '0 3 * * *' },
    prompt: '调用学习数据备份能力生成一份快照并报告词数/答题记录数；不要修改学习进度。',
    risk: 'reversible',
    requiresApproval: false,
    defaultEnabled: true,
  },
  {
    id: 'outbound-report',
    name: '对外发送周报',
    category: '办公',
    description: '生成周报并对外发送；不可逆，默认停用，需显式确认并在发送前人工审批。',
    schedule: { cronExpr: '0 18 * * 5' },
    prompt: '先生成周报草稿并列出收件人/发送渠道；在用户明确确认前不要发送、不要发布。确认后再执行发送并记录审计。',
    risk: 'irreversible',
    requiresApproval: true,
    defaultEnabled: false,
  },
];

export function listTaskTemplates(): TaskTemplate[] {
  return TASK_TEMPLATES.map((t) => ({ ...t, schedule: { ...t.schedule } }));
}

export function getTaskTemplate(id: string): TaskTemplate | null {
  const found = TASK_TEMPLATES.find((t) => t.id === String(id || ''));
  return found ? { ...found, schedule: { ...found.schedule } } : null;
}

/** 简单变量替换：{{key}}；未提供变量保留占位符便于用户补充 */
export function renderTaskTemplatePrompt(template: TaskTemplate, variables: Record<string, unknown> = {}): string {
  return String(template.prompt || '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (all, key) => {
    const v = variables[key];
    return v === undefined || v === null ? all : String(v);
  });
}
