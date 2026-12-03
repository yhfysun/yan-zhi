import { describe, expect, it } from 'vitest';
import { resumeToHtml } from '../src/career/resume-export.js';

describe('求职简历导出', () => {
  it('renders escaped ATS-friendly HTML from the current draft', () => {
    const html = resumeToHtml({
      headline: '<高级后端工程师>',
      company: 'A&B',
      jobTitle: '平台工程师',
      summary: '基于真实经历',
      bullets: [{ id: 'b1', text: '统一 4 家供应商', claimIds: ['CLM-1'] }],
    });
    expect(html).toContain('&lt;高级后端工程师&gt;');
    expect(html).toContain('A&amp;B');
    expect(html).toContain('统一 4 家供应商');
    expect(html).toContain('@page');
    expect(html).not.toContain('<高级后端工程师>');
  });
});
