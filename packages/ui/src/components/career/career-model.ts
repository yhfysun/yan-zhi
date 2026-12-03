import type {
  CareerEvidence,
  CareerFeedJob,
  CareerJob,
  CareerResumeDraft,
  CareerResumeVersion,
} from './career-types';

export type CareerFilter = 'all' | 'high' | 'evidence' | 'applied';

export function careerBand(score: number): 'A' | 'B' | 'C' | 'D' {
  if (score >= 80) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  return 'D';
}

export function careerRecommendationLabel(job: CareerJob): string {
  if (job.recommendation === 'invest') return '值得投入';
  if (job.recommendation === 'consider') return '可以沟通';
  if (job.recommendation === 'observe') return '先观察';
  return '不建议投递';
}

export function filterCareerJobs(jobs: readonly CareerJob[], filter: CareerFilter, query: string): CareerJob[] {
  const keyword = query.trim().toLowerCase();
  return jobs.filter((job) => {
    const hitQuery = !keyword
      || `${job.company} ${job.title} ${job.location}`.toLowerCase().includes(keyword);
    if (!hitQuery) return false;
    if (filter === 'high') return job.score >= 75;
    if (filter === 'evidence') return job.needsEvidence;
    if (filter === 'applied') return job.applied;
    return true;
  });
}

export function mergeCareerFeedJobs(feeds: readonly (readonly CareerFeedJob[])[]): CareerFeedJob[] {
  const seen = new Set<string>();
  return feeds
    .flat()
    .sort((a, b) => b.matchScore - a.matchScore || b.publishedAt - a.publishedAt)
    .filter((job) => {
      const fields = [job.company, job.title, job.location].map((value) => (
        value.toLowerCase().replace(/\s+/g, '')
      ));
      const key = fields.every(Boolean)
        ? fields.join('|')
        : `${job.sourceId}|${job.externalId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function buildTailoredResume(
  job: CareerJob,
  selectedEvidence: readonly CareerEvidence[],
): CareerResumeDraft {
  const usable = selectedEvidence.filter((item) => item.strength !== 'missing');
  const headline = job.title.split('·').at(-1)?.trim() || job.title;
  return {
    jobId: job.id,
    company: job.company,
    title: job.title,
    headline,
    summary: `围绕 ${job.company} 当前岗位，突出 ${usable.slice(0, 2).map((item) => item.title).join('、')} 等可核验经历，不新增原履历之外的事实。`,
    bullets: usable.map((item) => ({
      id: `draft-${item.id}`,
      text: item.detail,
      claimIds: [item.id],
    })),
    omitted: selectedEvidence
      .filter((item) => item.strength === 'missing')
      .map((item) => `${item.title}：${item.detail}`),
  };
}

export function createResumeVersion(
  draft: CareerResumeDraft,
  now = new Date(),
): CareerResumeVersion {
  return {
    id: `resume-${draft.jobId}-${now.getTime()}`,
    jobId: draft.jobId,
    company: draft.company,
    jobTitle: draft.title,
    headline: draft.headline.trim(),
    summary: draft.summary.trim(),
    bullets: draft.bullets
      .map((item) => ({ ...item, text: item.text.trim() }))
      .filter((item) => item.text.length > 0),
    createdAt: now.getTime(),
    parentVersionId: draft.parentVersionId,
    restoredFromVersionId: draft.restoredFromVersionId,
    changeNote: draft.changeNote,
    verification: draft.verification,
  };
}
