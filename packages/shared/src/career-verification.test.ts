import { describe, expect, it } from 'vitest';
import {
  verifyCareerFacts,
  type CareerClaim,
  type CareerResumeDraft,
} from './career';

function claim(overrides: Partial<CareerClaim> = {}): CareerClaim {
  return {
    id: 'claim-1',
    title: '模型网关',
    detail: '参与统一 4 家模型供应商接口，推理成本下降 18%。',
    source: '主简历 · 项目经历',
    strength: 'strong',
    verifiedAt: 1,
    allowedIn: ['resume', 'cover', 'email', 'interview'],
    ...overrides,
  };
}

function draft(overrides: Partial<CareerResumeDraft> = {}): CareerResumeDraft {
  return {
    jobId: 'job-1',
    company: '目标公司',
    title: '平台工程师',
    headline: '平台工程师',
    summary: '具备平台工程经验。',
    bullets: [{
      id: 'bullet-1',
      text: '参与统一 4 家模型供应商接口，推理成本下降 18%。',
      claimIds: ['claim-1'],
    }],
    omitted: [],
    ...overrides,
  };
}

describe('career fact verification', () => {
  it('passes when metrics and scope are traceable to referenced evidence', () => {
    const result = verifyCareerFacts(draft(), [claim()]);

    expect(result.passed).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.checkedFacts).toContain('18%');
    expect(result.checkedClaims).toBe(1);
  });

  it('rejects unsupported metrics and unbound statements', () => {
    const result = verifyCareerFacts(draft({
      bullets: [
        { id: 'bullet-1', text: '推理成本下降 35%。', claimIds: ['claim-1'] },
        { id: 'bullet-2', text: '负责跨部门平台迁移。', claimIds: [] },
      ],
    }), [claim()]);

    expect(result.passed).toBe(false);
    expect(result.issues.some((item) => item.code === 'unsupported_metric')).toBe(true);
    expect(result.issues.some((item) => item.code === 'missing_claim')).toBe(true);
  });

  it('rejects inflated ownership and expertise wording', () => {
    const result = verifyCareerFacts(draft({
      bullets: [{
        id: 'bullet-1',
        text: '负责统一 4 家模型供应商接口，精通推理成本优化，成本下降 18%。',
        claimIds: ['claim-1'],
      }],
    }), [claim()]);

    expect(result.passed).toBe(false);
    expect(result.issues.some((item) => item.code === 'inflated_ownership')).toBe(true);
    expect(result.issues.some((item) => item.code === 'inflated_expertise')).toBe(true);
  });

  it('rejects unsupported company names and higher job titles', () => {
    const result = verifyCareerFacts(draft({
      bullets: [{
        id: 'bullet-1',
        text: '2023 年在星河科技有限公司担任高级平台负责人，主导模型网关建设。',
        claimIds: ['claim-1'],
      }],
    }), [claim({
      detail: '2023 年在知行智能担任平台工程师，参与模型网关建设。',
    })]);

    expect(result.passed).toBe(false);
    expect(result.issues.some((item) => item.code === 'unsupported_company')).toBe(true);
    expect(result.issues.some((item) => item.code === 'inflated_title')).toBe(true);
  });

  it('normalizes equivalent dates and rejects changed date claims', () => {
    const equivalent = verifyCareerFacts(draft({
      bullets: [{
        id: 'bullet-1',
        text: '2023-05 在知行智能参与模型网关建设。',
        claimIds: ['claim-1'],
      }],
    }), [claim({
      detail: '2023年5月在知行智能参与模型网关建设。',
    })]);
    expect(equivalent.passed).toBe(true);
    expect(equivalent.checkedFacts).toContain('2023-05');

    const changed = verifyCareerFacts(draft({
      bullets: [{
        id: 'bullet-1',
        text: '2023-06 在知行智能参与模型网关建设。',
        claimIds: ['claim-1'],
      }],
    }), [claim({
      detail: '2023年5月在知行智能参与模型网关建设。',
    })]);
    expect(changed.passed).toBe(false);
    expect(changed.issues.some((item) => item.code === 'unsupported_date')).toBe(true);
  });
});
