import { describe, it, expect } from 'vitest';
import { buildFormalSecurityReport, SECURITY_REPORT_TEMPLATE } from '../src/plugins/sec-lab/report-formal.js';
import type { ScanJob } from '../src/plugins/sec-lab-tools/scan/types.js';

const baseJob = (overrides: Partial<ScanJob> = {}): ScanJob => ({
  id: 'job_001',
  kind: 'url',
  target: 'https://demo.example.com',
  profile: 'deep',
  status: 'done',
  createdAt: 1_700_000_000_000,
  finishedAt: 1_700_000_045_000,
  createdBy: 'human',
  stages: [
    { name: '授权校验', status: 'done', durationMs: 120 },
    { name: '暴露面探测', status: 'done', durationMs: 12_000, note: '14 类模板' },
  ],
  artifacts: [{ kind: 'report', path: '/tmp/job_001.html' }],
  findings: [
    {
      title: 'JWT 弱 HMAC 密钥可离线破解',
      severity: 'critical',
      detail: '使用常见弱密钥签名，可伪造管理员令牌。定位：https://demo.example.com/api/me',
      remediation: '更换 32 字节以上随机密钥并轮换全部已签发令牌',
      evidence: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9...',
      ruleId: 'jwt_weak_hmac',
      location: 'https://demo.example.com/api/me',
      fingerprint: 'fp_jwt',
    },
    {
      title: '缺少安全响应头',
      severity: 'low',
      detail: '未设置 X-Content-Type-Options',
      remediation: '在反向代理层补充 security headers',
      ruleId: 'missing_headers',
      location: 'https://demo.example.com/',
      fingerprint: 'fp_headers',
    },
    {
      title: '历史基线已接受项',
      severity: 'info',
      detail: '旧版 Server 头泄露',
      ruleId: 'server_banner',
      location: 'https://demo.example.com/',
      fingerprint: 'fp_banner',
      suppressed: true,
    },
  ],
  ...overrides,
});

const AI_SLOP = ['综上所述', '总体来看', '值得注意的是', '建议持续优化', '赋能', '全面保障', '显著提升', '给智能体的执行说明', '一键搞定'];

describe('正式安全测试报告', () => {
  it('按 CVSS v3.1 定性等级统计，抑制项不计入有效发现', () => {
    const { markdown, counts, activeCount, title } = buildFormalSecurityReport({ job: baseJob() });
    expect(counts).toEqual({ critical: 1, high: 0, medium: 0, low: 1, info: 0 });
    expect(activeCount).toBe(2);
    expect(title).toContain('demo.example.com');
    expect(markdown).toContain('| 1 | 0 | 0 | 1 | 0 | 2 |');
    expect(markdown).toContain('F-01 JWT 弱 HMAC 密钥可离线破解');
    expect(markdown).not.toContain('F-03 历史基线已接受项');
    expect(markdown).toContain('基线抑制项：');
  });

  it('不编造 CVSS 基础分与向量', () => {
    const { markdown } = buildFormalSecurityReport({ job: baseJob() });
    expect(markdown).toContain('未计算 CVSS 基础分与向量');
    expect(markdown).not.toMatch(/CVSS:\d|CVSS\s+9\.\d/);
    expect(markdown).toContain('CVSS v3.1 定性等级');
  });

  it('有上一完成作业时展示新增/持续/已修复对比', () => {
    const prev = baseJob({
      id: 'job_000',
      findings: [
        { ...baseJob().findings[0], fingerprint: 'fp_jwt' },
        { title: '已修复项', severity: 'medium', detail: 'x', ruleId: 'old_rule', location: '/old', fingerprint: 'fp_old' },
      ],
    });
    const { markdown } = buildFormalSecurityReport({ job: baseJob(), previousJob: prev });
    expect(markdown).toContain('新增 1 / 持续 1 / 已修复 1');
  });

  it('未完成作业不生成通过结论，并列出真实错误', () => {
    const { markdown } = buildFormalSecurityReport({ job: baseJob({ status: 'failed', error: '目标超时' }) });
    expect(markdown).toContain('作业状态为 failed');
    expect(markdown).toContain('目标超时');
    expect(markdown).not.toContain('本次检测范围内未发现');
  });

  it('未发现有效项时声明仅限覆盖范围，不宣称系统安全', () => {
    const { markdown } = buildFormalSecurityReport({ job: baseJob({ findings: [] }) });
    expect(markdown).toContain('不代表系统不存在未被覆盖的漏洞');
    expect(markdown).toContain('存储型/DOM XSS');
  });

  it('去 AI 味：正文与空白模板不含套话或智能体指令', () => {
    const { markdown } = buildFormalSecurityReport({ job: baseJob() });
    for (const phrase of AI_SLOP) {
      expect(markdown).not.toContain(phrase);
      expect(SECURITY_REPORT_TEMPLATE).not.toContain(phrase);
    }
    expect(markdown).toContain('## 1. 执行摘要');
    expect(markdown).toContain('## 7. 复测与结论');
    expect(markdown).toContain('## 8. 附录');
  });

  it('空作业拒绝', () => {
    expect(() => buildFormalSecurityReport({ job: null as unknown as ScanJob })).toThrow('缺少有效的扫描作业');
  });
});
