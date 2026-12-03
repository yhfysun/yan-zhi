import { describe, expect, it } from 'vitest';
import type { CareerReminder } from '@yan-zhi/shared';
import { buildCareerNotificationPayloads } from './career-notifications';

const reminders: CareerReminder[] = [
  {
    id: 'reminder-job-1',
    jobId: 'job-1',
    company: '知行智能',
    jobTitle: '平台工程师',
    type: 'follow-up',
    note: '补充项目材料',
    dueAt: 1_800_000_000_000,
    status: 'pending',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'reminder-old',
    jobId: 'job-2',
    company: '旧公司',
    jobTitle: '后端工程师',
    type: 'note',
    note: '已确认',
    dueAt: 1,
    status: 'acknowledged',
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('career notification scheduling', () => {
  it('creates stable schedule payloads only for future pending reminders', () => {
    const payloads = buildCareerNotificationPayloads(reminders, 1_700_000_000_000);
    expect(payloads).toHaveLength(1);
    expect(payloads[0].id).toBeTypeOf('number');
    expect(payloads[0].title).toContain('知行智能');
    expect(payloads[0].body).toContain('补充项目材料');
    expect(payloads[0].schedule.at.getTime()).toBe(1_800_000_000_000);
    expect(payloads[0].id).toBeLessThanOrEqual(2_147_483_647);
  });

  it('uses stable ids across rebuilds', () => {
    const a = buildCareerNotificationPayloads(reminders, 1_700_000_000_000);
    const b = buildCareerNotificationPayloads(reminders, 1_700_000_000_001);
    expect(a[0].id).toBe(b[0].id);
  });
});
