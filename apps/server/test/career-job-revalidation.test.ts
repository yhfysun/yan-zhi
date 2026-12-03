import { describe, expect, it } from 'vitest';
import { detectJobAvailability } from '../src/career/job-revalidation.js';

describe('career job availability', () => {
  it('marks pages with closed or expired wording as closed', () => {
    expect(detectJobAvailability('该职位已下线，感谢关注')).toBe('closed');
    expect(detectJobAvailability('岗位停止招聘')).toBe('closed');
    expect(detectJobAvailability('This job is no longer accepting applications')).toBe('closed');
  });

  it('marks normal job detail content as open', () => {
    expect(detectJobAvailability('岗位职责：负责平台架构设计。任职要求：本科及以上学历。')).toBe('open');
    expect(detectJobAvailability('职位描述\n负责 Java 服务开发\n任职资格\n3 年以上经验')).toBe('open');
  });

  it('keeps ambiguous pages unknown', () => {
    expect(detectJobAvailability('公司介绍')).toBe('unknown');
    expect(detectJobAvailability('')).toBe('unknown');
  });
});
