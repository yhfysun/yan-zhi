export type CareerBand = 'A' | 'B' | 'C' | 'D';
export type CareerDecision = 'review' | 'invest' | 'prepare' | 'applied' | 'interview' | 'skip';
export type CareerEvidenceStrength = 'strong' | 'partial' | 'missing';
export type CareerRiskSeverity = 'high' | 'medium' | 'low';
export type CareerEvaluationSource = 'rules' | 'ai';
export type CareerApplicationKind = 'cover' | 'email';
export type CareerApplicationStatus = 'draft' | 'verified';
export type CareerReminderStatus = 'pending' | 'acknowledged' | 'dismissed';
export type CareerDiscoveryCategory =
  | 'all'
  | 'tech'
  | 'sales'
  | 'finance'
  | 'design'
  | 'operations'
  | 'education'
  | 'engineering'
  | 'office'
  | 'remote';
export type CareerDiscoverySort = 'recommended' | 'latest' | 'hot' | 'match';
export type CareerAiFitLevel = 'strong' | 'possible' | 'stretch' | 'skip';

export interface CareerExperience {
  id: string;
  company: string;
  role: string;
  period: string;
  description: string;
}

export interface CareerProfile {
  headline: string;
  masterResumeText?: string;
  targetRoles: string[];
  locations: string[];
  workModes: string[];
  industries?: string[];
  experienceYears?: number | null;
  experiences?: CareerExperience[];
  educationLevel?: string;
  preferredCompanies?: string[];
  preferredSources?: string[];
  salaryFloor: number | null;
  currency: string;
  skills: string[];
  exclusions: string[];
  updatedAt: number;
}

export interface CareerDimension {
  label: string;
  score: number;
  weight?: number;
  weightSource?: 'jd-text' | 'jd-structure' | 'estimate';
}

export interface CareerGate {
  label: string;
  pass: boolean;
  detail: string;
}

export interface CareerRequirement {
  requirement: string;
  evidenceIds: string[];
  strength: CareerEvidenceStrength;
  note: string;
}

export interface CareerRisk {
  severity: CareerRiskSeverity;
  label: string;
  detail: string;
}

export interface CareerEvidence {
  id: string;
  title: string;
  detail: string;
  strength: CareerEvidenceStrength;
  source: string;
}

export interface CareerClaim {
  id: string;
  userId?: string;
  title: string;
  detail: string;
  source: string;
  strength: CareerEvidenceStrength;
  verifiedAt: number;
  allowedIn: Array<'resume' | 'cover' | 'email' | 'interview'>;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerEvaluation {
  id?: string;
  userId?: string;
  jobId?: string;
  overall: number;
  band: CareerBand;
  confidence: 'high' | 'medium' | 'low';
  recommendation: 'invest' | 'consider' | 'observe' | 'skip';
  summary: string;
  dimensions: CareerDimension[];
  gates: CareerGate[];
  requirements: CareerRequirement[];
  risks: CareerRisk[];
  evaluatedAt: number;
  source?: CareerEvaluationSource;
  model?: string;
  promptVersion?: string;
}

export interface CareerTimelineEvent {
  id: string;
  type: 'follow-up' | 'interview' | 'offer' | 'note';
  at: number;
  note: string;
}

export interface CareerJob {
  id: string;
  company: string;
  title: string;
  location: string;
  workMode: string;
  salary: string;
  level: string;
  source: string;
  verifiedAt: string;
  capturedAt: string;
  jdText?: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  recommendation: CareerEvaluation['recommendation'];
  summary: string;
  status: CareerDecision;
  needsEvidence: boolean;
  applied: boolean;
  dimensions: CareerDimension[];
  gates: CareerGate[];
  requirements: CareerRequirement[];
  risks: CareerRisk[];
  evidence: CareerEvidence[];
  nextAction?: string;
  nextActionAt?: number | null;
  timeline?: CareerTimelineEvent[];
  evaluationVersion?: string;
  evaluationSource?: CareerEvaluationSource;
  evaluationModel?: string;
  sourceUrl?: string;
  availability?: 'open' | 'closed' | 'unknown';
  lastCheckedAt?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerResumeBullet {
  id: string;
  text: string;
  claimIds: string[];
}

export interface CareerResumeDraft {
  jobId: string;
  company: string;
  title: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  omitted: string[];
  parentVersionId?: string;
  restoredFromVersionId?: string;
  changeNote?: string;
  verification?: CareerFactVerification;
}

export interface CareerResumeVersion {
  id: string;
  userId?: string;
  jobId: string;
  company: string;
  jobTitle: string;
  headline: string;
  summary: string;
  bullets: CareerResumeBullet[];
  createdAt: number;
  parentVersionId?: string;
  restoredFromVersionId?: string;
  changeNote?: string;
  verification?: CareerFactVerification;
}

export interface CareerFactIssue {
  code:
    | 'missing_claim'
    | 'unknown_claim'
    | 'unsupported_metric'
    | 'inflated_ownership'
    | 'inflated_expertise'
    | 'unsupported_skill'
    | 'unsupported_company'
    | 'unsupported_date'
    | 'inflated_title';
  severity: 'high' | 'medium';
  message: string;
  field: 'summary' | `bullet:${string}`;
  claimIds: string[];
}

export interface CareerFactVerification {
  passed: boolean;
  checkedAt: number;
  issues: CareerFactIssue[];
  checkedFacts: string[];
  checkedClaims: number;
}

export interface CareerApplicationDraft {
  id: string;
  userId?: string;
  jobId: string;
  company: string;
  jobTitle: string;
  kind: CareerApplicationKind;
  subject: string;
  content: string;
  claimIds: string[];
  status: CareerApplicationStatus;
  verification?: CareerFactVerification;
  createdAt: number;
  updatedAt: number;
}

export interface CareerReminder {
  id: string;
  userId?: string;
  jobId: string;
  company: string;
  jobTitle: string;
  type: CareerTimelineEvent['type'];
  note: string;
  dueAt: number;
  status: CareerReminderStatus;
  createdAt: number;
  updatedAt: number;
}

export interface CareerFeedJob {
  sourceId: string;
  sourceName: string;
  externalId: string;
  company: string;
  title: string;
  location: string;
  workMode?: string;
  salary: string;
  education: string;
  industry: string;
  tags: string[];
  description?: string;
  publishedAt: number;
  detailUrl: string;
  fetchedAt: number;
  matchScore: number;
  matchReasons: string[];
  category?: Exclude<CareerDiscoveryCategory, 'all'>;
  heatScore?: number;
  isNew?: boolean;
  inFunnel?: boolean;
  existingJobId?: string;
  ai?: CareerAiJobVerdict;
}

export interface CareerAiJobVerdict {
  fitScore: number;
  fitLevel: CareerAiFitLevel;
  reason: string;
  gaps: string[];
  nextStep: string;
  model?: string;
}

export interface CareerFeedResult {
  sourceId: string;
  sourceName: string;
  query: string;
  jobs: CareerFeedJob[];
  cached: boolean;
  fetchedAt: number;
  expiresAt: number;
  total: number;
}

export interface CareerAutoSyncResult {
  jobs: CareerJob[];
  discoveries?: CareerFeedJob[];
  discovery?: CareerDiscoveryResult;
  profileConfigured?: boolean;
  imported: number;
  duplicates: number;
  skipped: number;
  queries: string[];
  sourceIds: string[];
  errors: Array<{ sourceId: string; query: string; message: string }>;
  syncedAt: number;
}

export interface CareerDiscoverySourceStatus {
  id: string;
  name: string;
  status: 'ok' | 'error';
  count: number;
  cached: boolean;
  fetchedAt: number;
  access: 'public' | 'login' | 'portal';
  kind: 'domestic' | 'remote' | 'portal';
  error?: string;
}

export interface CareerDiscoveryCategoryCount {
  key: CareerDiscoveryCategory;
  label: string;
  count: number;
}

export interface CareerDiscoveryResult {
  jobs: CareerFeedJob[];
  sources: CareerDiscoverySourceStatus[];
  categories: CareerDiscoveryCategoryCount[];
  category: CareerDiscoveryCategory;
  sort: CareerDiscoverySort;
  query: string;
  profileConfigured: boolean;
  updatedAt: number;
  total: number;
}

export interface CareerAiRecommendationResult {
  items: CareerFeedJob[];
  summary: string;
  model: string;
  generatedAt: number;
  candidateCount: number;
  profileConfigured: boolean;
}

export interface CareerStory {
  id: string;
  userId?: string;
  title: string;
  result: string;
  tags: string[];
  useCount: number;
  situation: string;
  task: string;
  action: string;
  reflection: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface CareerBootstrap {
  profile: CareerProfile;
  jobs: CareerJob[];
  claims: CareerClaim[];
  resumeVersions: CareerResumeVersion[];
  stories: CareerStory[];
  evaluations?: CareerEvaluation[];
  applicationDrafts?: CareerApplicationDraft[];
  reminders?: CareerReminder[];
  loadedAt: number;
}

export interface CareerListResponse<T> {
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface CareerApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

function normalizeFactText(value: string): string {
  return value
    .replace(/[，。；：、（）()【】[\]“”"'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function metricTokens(value: string): string[] {
  const matches = value.match(/\d+(?:[.,]\d+)?\s*(?:%|％|万|亿|k|K|w|W|家|个|人|天|月|年)?/g) || [];
  return [...new Set(matches.map((item) => item.replace(/\s+/g, '').replace(/％/g, '%')))];
}

function containsEquivalentMetric(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;
  const numeric = token.replace(/[^\d.,]/g, '');
  if (!numeric) return false;
  const escaped = numeric.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\d])${escaped}(?:$|[^\\d])`).test(haystack);
}

const DATE_EXPRESSION_SOURCE =
  String.raw`(?:19|20)\d{2}\s*(?:[-/.]\s*(?:0?[1-9]|1[0-2])(?:\s*[-/.]\s*(?:0?[1-9]|[12]\d|3[01]))?|年\s*(?:0?[1-9]|1[0-2])\s*月(?:\s*(?:0?[1-9]|[12]\d|3[01])\s*[日号]?)?)`;

function withoutDateExpressions(value: string): string {
  return value.replace(new RegExp(DATE_EXPRESSION_SOURCE, 'g'), ' ');
}

function dateTokens(value: string): string[] {
  const matches = value.match(new RegExp(DATE_EXPRESSION_SOURCE, 'g')) || [];
  return [...new Set(matches.map((item) => {
    const parts = item.match(/\d+/g) || [];
    return [
      parts[0],
      parts[1]?.padStart(2, '0'),
      parts[2]?.padStart(2, '0'),
    ].filter(Boolean).join('-');
  }))];
}

/**
 * Deterministic export guard shared by the editor and API.
 *
 * This is intentionally conservative: it cannot prove prose is true, but it blocks
 * unsupported numbers and the most common resume overclaims before material leaves the app.
 */
export function verifyCareerFacts(
  draft: Pick<CareerResumeDraft, 'summary' | 'bullets'>,
  claims: readonly CareerClaim[],
  skillTerms: readonly string[] = [],
  now = Date.now(),
): CareerFactVerification {
  const claimById = new Map(claims.map((item) => [item.id, item]));
  const issues: CareerFactIssue[] = [];
  const checkedFacts = new Set<string>();
  const linkedClaimIds = new Set<string>();

  for (const bullet of draft.bullets) {
    const field = `bullet:${bullet.id}` as const;
    const linked = bullet.claimIds
      .map((id) => claimById.get(id))
      .filter((item): item is CareerClaim => Boolean(item));
    for (const id of bullet.claimIds) {
      if (claimById.has(id)) linkedClaimIds.add(id);
      else {
        issues.push({
          code: 'unknown_claim',
          severity: 'high',
          message: `证据 ${id} 不存在，无法核验这条经历。`,
          field,
          claimIds: [id],
        });
      }
    }
    if (!bullet.claimIds.length || !linked.length) {
      issues.push({
        code: 'missing_claim',
        severity: 'high',
        message: '这条经历没有绑定真实履历证据。',
        field,
        claimIds: bullet.claimIds,
      });
      continue;
    }

    const evidenceText = normalizeFactText(linked.map((item) => `${item.title} ${item.detail}`).join(' '));
    for (const token of metricTokens(withoutDateExpressions(bullet.text))) {
      checkedFacts.add(token);
      if (!containsEquivalentMetric(evidenceText, token)) {
        issues.push({
          code: 'unsupported_metric',
          severity: 'high',
          message: `数字或范围“${token}”在引用证据中找不到。`,
          field,
          claimIds: bullet.claimIds,
        });
      }
    }

    if (/负责|主导|牵头/.test(bullet.text) && /参与|协助/.test(evidenceText) && !/负责|主导|牵头/.test(evidenceText)) {
      issues.push({
        code: 'inflated_ownership',
        severity: 'high',
        message: '原证据是“参与/协助”，当前表述改成了“负责/主导/牵头”。',
        field,
        claimIds: bullet.claimIds,
      });
    }
    if (/精通|专家|深度掌握/.test(bullet.text) && !/精通|专家|深度掌握/.test(evidenceText)) {
      issues.push({
        code: 'inflated_expertise',
        severity: 'high',
        message: '引用证据没有出现“精通/专家/深度掌握”这类能力结论。',
        field,
        claimIds: bullet.claimIds,
      });
    }

    for (const skill of skillTerms) {
      const needle = skill.trim();
      if (!needle || !bullet.text.toLowerCase().includes(needle.toLowerCase())) continue;
      checkedFacts.add(needle);
      if (!evidenceText.toLowerCase().includes(needle.toLowerCase())) {
        issues.push({
          code: 'unsupported_skill',
          severity: 'high',
          message: `技术或能力“${needle}”没有出现在引用证据中。`,
          field,
          claimIds: bullet.claimIds,
        });
      }
    }

    const companiesOf = (value: string) => [
      ...new Set(
        (value.match(/[\u4e00-\u9fa5A-Za-z0-9（）()]{2,40}(?:股份有限公司|有限公司|集团|银行|研究院|大学)/g) || [])
          .map((item) => item.trim()),
      ),
    ];
    for (const company of companiesOf(bullet.text)) {
      checkedFacts.add(company);
      if (!evidenceText.includes(company)) {
        issues.push({
          code: 'unsupported_company',
          severity: 'high',
          message: `公司名“${company}”在引用证据中找不到。`,
          field,
          claimIds: bullet.claimIds,
        });
      }
    }
    const evidenceDates = new Set(dateTokens(evidenceText));
    for (const date of dateTokens(bullet.text)) {
      checkedFacts.add(date);
      if (!evidenceDates.has(date)) {
        issues.push({
          code: 'unsupported_date',
          severity: 'high',
          message: `日期“${date}”在引用证据中找不到对应时间。`,
          field,
          claimIds: bullet.claimIds,
        });
      }
    }
    const seniorityPattern = /高级|资深|负责人|主管|经理|总监/;
    if (seniorityPattern.test(bullet.text) && !seniorityPattern.test(evidenceText)) {
      issues.push({
        code: 'inflated_title',
        severity: 'high',
        message: '当前表述包含更高职级或职责头衔，但引用证据没有相同结论。',
        field,
        claimIds: bullet.claimIds,
      });
    }
  }

  const summaryEvidence = normalizeFactText(
    [...linkedClaimIds]
      .map((id) => claimById.get(id))
      .filter((item): item is CareerClaim => Boolean(item))
      .map((item) => `${item.title} ${item.detail}`)
      .join(' '),
  );
  for (const token of metricTokens(withoutDateExpressions(draft.summary))) {
    checkedFacts.add(token);
    if (!containsEquivalentMetric(summaryEvidence, token)) {
      issues.push({
        code: 'unsupported_metric',
        severity: 'high',
        message: `概述中的数字或范围“${token}”在已引用证据中找不到。`,
        field: 'summary',
        claimIds: [...linkedClaimIds],
      });
    }
  }

  const deduped = issues.filter((issue, index, all) => (
    all.findIndex((item) => item.code === issue.code && item.field === issue.field && item.message === issue.message) === index
  ));
  return {
    passed: !deduped.some((issue) => issue.severity === 'high'),
    checkedAt: now,
    issues: deduped,
    checkedFacts: [...checkedFacts],
    checkedClaims: linkedClaimIds.size,
  };
}
