import type { CareerJob } from '@yan-zhi/shared';
import { updateCareerJob, getCareerJob } from './service.js';
import { readPublicJobPage } from './url-import.js';

export function detectJobAvailability(text: string): 'open' | 'closed' | 'unknown' {
  const value = String(text || '').toLowerCase();
  if (/已下线|停止招聘|职位已关闭|岗位已关闭|招聘已结束|不再接受申请|no longer accepting|position closed|job expired/i.test(value)) {
    return 'closed';
  }
  if (/岗位职责|工作职责|任职要求|任职资格|职位描述|职位要求|responsibilities|qualifications|job description/i.test(value)) {
    return 'open';
  }
  return 'unknown';
}

export async function revalidateCareerJob(userId: string, jobId: string): Promise<CareerJob> {
  const job = getCareerJob(userId, jobId);
  if (!job) throw new Error('岗位不存在');
  const checkedAt = Date.now();
  const sourceUrl = String(job.sourceUrl || '').trim();
  if (!sourceUrl) {
    return updateCareerJob(userId, jobId, {
      availability: 'unknown',
      lastCheckedAt: checkedAt,
      risks: [
        ...job.risks.filter((risk) => risk.label !== '岗位状态'),
        {
          severity: 'medium',
          label: '岗位状态',
          detail: '没有可复查的岗位链接，请回到来源页面确认。',
        },
      ],
    });
  }
  try {
    const page = await readPublicJobPage(sourceUrl, {
      trustedPublicHosts: ['job.ncss.cn', 'job.mohrss.gov.cn'],
    });
    const availability = detectJobAvailability(page.jdText);
    return updateCareerJob(userId, jobId, {
      availability,
      lastCheckedAt: checkedAt,
      verifiedAt: new Date(checkedAt).toISOString().slice(0, 10),
      risks: [
        ...job.risks.filter((risk) => risk.label !== '岗位状态'),
        ...(availability === 'unknown'
          ? [{
            severity: 'low' as const,
            label: '岗位状态',
            detail: '页面可读取，但无法确认是否仍在招聘。',
          }]
          : []),
      ],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const closed = /HTTP 404|HTTP 410|已下线|停止招聘|职位不存在|页面不存在/i.test(message);
    return updateCareerJob(userId, jobId, {
      availability: closed ? 'closed' : 'unknown',
      lastCheckedAt: checkedAt,
      risks: [
        ...job.risks.filter((risk) => risk.label !== '岗位状态'),
        {
          severity: closed ? 'high' : 'medium',
          label: '岗位状态',
          detail: closed ? '岗位页面已失效，可能已经关闭。' : `岗位状态复查失败：${message}`,
        },
      ],
    });
  }
}
