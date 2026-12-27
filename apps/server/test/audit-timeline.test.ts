import { describe, expect, it } from 'vitest';
import { recordAuditEvent, listAuditTimeline, countAuditByCategory } from '../src/services/audit-timeline.js';

const U = 'u_audit_test';

describe('audit-timeline（全量审计时间线）', () => {
  it('写入并按时间倒序列出，支持 category 过滤', () => {
    recordAuditEvent({ userId: U, category: 'tool', action: 'mail_list', decision: 'ok' });
    recordAuditEvent({ userId: U, category: 'review', action: 'mail_send_reply', decision: 'sentinel-ask', reason: '不可逆对外动作' });
    recordAuditEvent({ userId: U, category: 'credential', action: 'vault.use', target: 'https://api.example.com', decision: 'ok' });

    const all = listAuditTimeline(U, { limit: 10 });
    expect(all.length).toBe(3);
    expect(all[0].action).toBe('vault.use');

    const review = listAuditTimeline(U, { category: 'review' });
    expect(review).toHaveLength(1);
    expect(review[0].decision).toBe('sentinel-ask');
    expect(review[0].reason).toContain('不可逆');
  });

  it('按类别计数', () => {
    const counts = countAuditByCategory(U);
    expect(counts.tool).toBe(1);
    expect(counts.review).toBe(1);
    expect(counts.credential).toBe(1);
  });

  it('缺少 userId 或 action 时静默跳过（fail-open）', () => {
    expect(() => recordAuditEvent({ category: 'tool', action: 'x' })).not.toThrow();
    expect(() => recordAuditEvent({ userId: U, category: 'tool', action: '' })).not.toThrow();
    expect(listAuditTimeline(U, { limit: 50 })).toHaveLength(3);
  });

  it('limit 上限与 before 游标生效', () => {
    const rows = listAuditTimeline(U, { limit: 1 });
    expect(rows).toHaveLength(1);
    const older = listAuditTimeline(U, { before: rows[0].createdAt, limit: 50 });
    expect(older.every((r) => r.createdAt < rows[0].createdAt)).toBe(true);
  });
});
