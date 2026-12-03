import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import type {
  CareerBootstrap,
  CareerEvaluation,
  CareerClaim,
  CareerJob,
  CareerListResponse,
  CareerProfile,
  CareerResumeVersion,
  CareerStory,
} from '@yan-zhi/shared';

const MAX_PROFILE_JSON = 64 * 1024;
const MAX_JOB_JSON = 256 * 1024;
const MAX_RESUME_JSON = 128 * 1024;
const MAX_STORY_JSON = 64 * 1024;

interface CareerResumeRow {
  resume_json: string;
  created_at: number;
}

interface CareerStoryRow {
  story_json: string;
  created_at: number;
  updated_at: number;
}

interface CareerClaimRow {
  claim_json: string;
  created_at: number;
  updated_at: number;
}

function json(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function stringList(value: unknown, maxItems = 30, maxLength = 80): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, maxItems))]
    .map((item) => item.slice(0, maxLength));
}

function text(value: unknown, maxLength: number, fallback = ''): string {
  return String(value ?? fallback).trim().slice(0, maxLength);
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function assertSize(value: unknown, limit: number, label: string): void {
  const size = Buffer.byteLength(json(value), 'utf8');
  if (size > limit) throw new Error(`${label}过大`);
}

let schemaReady = false;

export function ensureCareerSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS career_profile (
      user_id TEXT PRIMARY KEY,
      profile_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS career_job (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      status TEXT NOT NULL,
      applied INTEGER NOT NULL DEFAULT 0,
      job_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_job_user_updated ON career_job(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS career_resume (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      resume_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_resume_user_created ON career_resume(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS career_story (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      story_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_story_user_updated ON career_story(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS career_claim (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      claim_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_claim_user_updated ON career_claim(user_id, updated_at DESC);
  `);
  schemaReady = true;
}

export function defaultCareerProfile(): CareerProfile {
  return {
    headline: '后端与 AI 应用平台工程师',
    targetRoles: ['高级后端工程师', 'AI 应用平台工程师', '平台工程负责人'],
    locations: ['上海'],
    workModes: ['混合办公', '现场办公', '远程'],
    salaryFloor: 30,
    currency: 'CNY_K',
    skills: ['Java', 'Python', 'Agent', 'LLM', '模型路由', 'Spring', '分布式系统', '可观测性'],
    exclusions: [],
    updatedAt: Date.now(),
  };
}

export function getCareerProfile(userId: string): CareerProfile {
  ensureCareerSchema();
  const row = db.prepare('SELECT profile_json FROM career_profile WHERE user_id = ?').get(userId) as {
    profile_json: string;
  } | undefined;
  return row ? parseJson(row.profile_json, defaultCareerProfile()) : defaultCareerProfile();
}

export function saveCareerProfile(userId: string, input: Partial<CareerProfile>): CareerProfile {
  ensureCareerSchema();
  const current = getCareerProfile(userId);
  const next: CareerProfile = {
    headline: text(input.headline, 120, current.headline),
    targetRoles: input.targetRoles === undefined ? current.targetRoles : stringList(input.targetRoles),
    locations: input.locations === undefined ? current.locations : stringList(input.locations),
    workModes: input.workModes === undefined ? current.workModes : stringList(input.workModes),
    salaryFloor: input.salaryFloor === undefined
      ? current.salaryFloor
      : (Number.isFinite(Number(input.salaryFloor)) ? Math.max(0, Number(input.salaryFloor)) : null),
    currency: text(input.currency, 16, current.currency),
    skills: input.skills === undefined ? current.skills : stringList(input.skills),
    exclusions: input.exclusions === undefined ? current.exclusions : stringList(input.exclusions),
    updatedAt: Date.now(),
  };
  assertSize(next, MAX_PROFILE_JSON, '职业档案');
  db.prepare(`
    INSERT INTO career_profile (user_id, profile_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at
  `).run(userId, json(next), next.updatedAt);
  return next;
}

function normalizeJob(userId: string, input: Partial<CareerJob>, existing?: CareerJob): CareerJob {
  const now = Date.now();
  const rawJdText = String(input.jdText ?? existing?.jdText ?? '');
  if (rawJdText.length > 30000) throw new Error('岗位 JD 过大');
  const score = clamp(Number(input.score ?? existing?.score ?? 0));
  const status = input.status ?? existing?.status ?? 'review';
  const job: CareerJob = {
    id: text(input.id ?? existing?.id, 120) || `career-${randomUUID()}`,
    company: text(input.company, 160, existing?.company || '待核验公司'),
    title: text(input.title, 200, existing?.title || '待解析岗位'),
    location: text(input.location, 120, existing?.location || '待核验'),
    workMode: text(input.workMode, 60, existing?.workMode || '待核验'),
    salary: text(input.salary, 80, existing?.salary || '待核验'),
    level: text(input.level, 60, existing?.level || '待核验'),
    source: text(input.source, 160, existing?.source || '用户导入'),
    verifiedAt: text(input.verifiedAt, 80, existing?.verifiedAt || '待核验'),
    capturedAt: text(input.capturedAt, 80, existing?.capturedAt || new Date(now).toISOString()),
    jdText: text(rawJdText, 30000),
    score,
    confidence: input.confidence ?? existing?.confidence ?? 'low',
    recommendation: input.recommendation ?? existing?.recommendation ?? 'observe',
    summary: text(input.summary, 3000, existing?.summary || ''),
    status,
    needsEvidence: Boolean(input.needsEvidence ?? existing?.needsEvidence ?? true),
    applied: status === 'applied' || status === 'interview' ? true : Boolean(input.applied ?? existing?.applied),
    dimensions: Array.isArray(input.dimensions) ? input.dimensions.slice(0, 12) : existing?.dimensions || [],
    gates: Array.isArray(input.gates) ? input.gates.slice(0, 20) : existing?.gates || [],
    requirements: Array.isArray(input.requirements) ? input.requirements.slice(0, 30) : existing?.requirements || [],
    risks: Array.isArray(input.risks) ? input.risks.slice(0, 20) : existing?.risks || [],
    evidence: Array.isArray(input.evidence) ? input.evidence.slice(0, 50) : existing?.evidence || [],
    evaluationVersion: text(input.evaluationVersion, 40, existing?.evaluationVersion || 'local-v1'),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  assertSize(job, MAX_JOB_JSON, '岗位记录');
  if (!job.company || !job.title) throw new Error('岗位名称不能为空');
  if (!userId) throw new Error('缺少用户');
  return job;
}

export function upsertCareerJob(userId: string, input: Partial<CareerJob>): CareerJob {
  ensureCareerSchema();
  const existing = input.id ? getCareerJob(userId, String(input.id)) : null;
  const job = normalizeJob(userId, input, existing || undefined);
  db.prepare(`
    INSERT INTO career_job (user_id, id, status, applied, job_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      status = excluded.status,
      applied = excluded.applied,
      job_json = excluded.job_json,
      updated_at = excluded.updated_at
  `).run(userId, job.id, job.status, job.applied ? 1 : 0, json(job), job.createdAt, job.updatedAt);
  return job;
}

export function getCareerJob(userId: string, id: string): CareerJob | null {
  ensureCareerSchema();
  const row = db.prepare('SELECT job_json FROM career_job WHERE user_id = ? AND id = ?').get(userId, id) as {
    job_json: string;
  } | undefined;
  return row ? parseJson<CareerJob | null>(row.job_json, null) : null;
}

export function updateCareerJob(userId: string, id: string, patch: Partial<CareerJob>): CareerJob {
  const existing = getCareerJob(userId, id);
  if (!existing) throw new Error('岗位不存在');
  return upsertCareerJob(userId, { ...existing, ...patch, id });
}

export function listCareerJobs(
  userId: string,
  options: { page?: number; pageSize?: number; status?: string; query?: string } = {},
): CareerListResponse<CareerJob> {
  ensureCareerSchema();
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(options.pageSize) || 50)));
  const where = ['user_id = ?'];
  const params: unknown[] = [userId];
  if (options.status && options.status !== 'all') {
    where.push('status = ?');
    params.push(options.status);
  }
  const keyword = text(options.query, 120).toLowerCase();
  const rows = db.prepare(`SELECT job_json FROM career_job WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`)
    .all(...params) as Array<{ job_json: string }>;
  const all = rows
    .map((row) => parseJson<CareerJob | null>(row.job_json, null))
    .filter((job): job is CareerJob => Boolean(job))
    .filter((job) => !keyword || `${job.company} ${job.title} ${job.location}`.toLowerCase().includes(keyword));
  const start = (page - 1) * pageSize;
  return {
    data: all.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      totalItems: all.length,
      totalPages: Math.max(1, Math.ceil(all.length / pageSize)),
    },
  };
}

function salaryFloorFromText(value: string): number | null {
  const hit = value.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[kK]/);
  if (hit) return Number(hit[1]);
  const single = value.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*[kK]/);
  return single ? Number(single[1]) : null;
}

export function evaluateCareerJob(userId: string, jobId: string, profile = getCareerProfile(userId)): CareerJob {
  const job = getCareerJob(userId, jobId);
  if (!job) throw new Error('岗位不存在');
  const haystack = `${job.title}\n${job.jdText ?? ''}`.toLowerCase();
  const skills = profile.skills.filter(Boolean);
  const matchedSkills = skills.filter((skill) => haystack.includes(skill.toLowerCase()));
  const requirements = skills.slice(0, 8).map((skill) => ({
    requirement: skill,
    evidenceIds: [],
    strength: matchedSkills.includes(skill) ? 'partial' as const : 'missing' as const,
    note: matchedSkills.includes(skill) ? `JD 明确提到 ${skill}，仍需绑定真实履历证据。` : `当前档案未覆盖 ${skill}。`,
  }));
  const salary = salaryFloorFromText(job.salary);
  const gates = [
    {
      label: '薪资范围',
      pass: profile.salaryFloor == null || salary == null || salary >= profile.salaryFloor,
      detail: salary == null ? '薪资需人工核验。' : `岗位下限 ${salary}K，个人底线 ${profile.salaryFloor ?? '未设置'}K。`,
    },
    {
      label: '地点与工作方式',
      pass: /远程/.test(job.workMode)
        || !profile.locations.length
        || profile.locations.some((location) => job.location.includes(location)),
      detail: profile.locations.length ? `目标地点：${profile.locations.join('、')}；岗位地点：${job.location}。` : '未设置地点偏好。',
    },
    {
      label: '岗位来源',
      pass: Boolean(job.source && !/未知|待核验/.test(job.source)),
      detail: `来源：${job.source || '未提供'}。`,
    },
  ];
  const failedGates = gates.filter((gate) => !gate.pass).length;
  const skillRatio = skills.length ? matchedSkills.length / Math.min(skills.length, 8) : 0;
  const overall = clamp(48 + skillRatio * 34 - failedGates * 8);
  const band = overall >= 80 ? 'A' : overall >= 65 ? 'B' : overall >= 50 ? 'C' : 'D';
  const recommendation = overall >= 80 ? 'invest' : overall >= 65 ? 'consider' : overall >= 50 ? 'observe' : 'skip';
  const evaluation: CareerEvaluation = {
    overall,
    band,
    confidence: (job.jdText?.length ?? 0) >= 200 ? 'medium' : 'low',
    recommendation,
    summary: `匹配 ${matchedSkills.length}/${Math.min(skills.length, 8)} 个目标能力，${failedGates} 项硬门槛待确认。当前为本地规则评估，需结合真实履历证据复核。`,
    dimensions: [
      { label: '核心要求', score: clamp(skillRatio * 100) },
      { label: '证据强度', score: 20 },
      { label: '层级成长', score: 60 },
      { label: '领域迁移', score: 55 },
      { label: '薪酬方式', score: gates[0].pass ? 80 : 20 },
      { label: '岗位可信度', score: gates[2].pass ? 70 : 25 },
    ],
    gates,
    requirements,
    risks: gates.filter((gate) => !gate.pass).map((gate) => ({
      severity: 'medium' as const,
      label: gate.label,
      detail: gate.detail,
    })),
    evaluatedAt: Date.now(),
  };
  return upsertCareerJob(userId, {
    ...job,
    score: evaluation.overall,
    confidence: evaluation.confidence,
    recommendation: evaluation.recommendation,
    summary: evaluation.summary,
    dimensions: evaluation.dimensions,
    gates: evaluation.gates,
    requirements: evaluation.requirements,
    risks: evaluation.risks,
    needsEvidence: evaluation.requirements.some((item) => item.strength !== 'strong'),
    evaluationVersion: 'career-rules-v1',
  });
}

export function saveCareerResumeVersion(userId: string, input: Partial<CareerResumeVersion>): CareerResumeVersion {
  ensureCareerSchema();
  const now = Date.now();
  const resume: CareerResumeVersion = {
    id: text(input.id, 120) || `resume-${randomUUID()}`,
    userId,
    jobId: text(input.jobId, 120),
    company: text(input.company, 160, '待核验公司'),
    jobTitle: text(input.jobTitle, 200, '待核验岗位'),
    headline: text(input.headline, 120),
    summary: text(input.summary, 3000),
    bullets: Array.isArray(input.bullets)
      ? input.bullets.slice(0, 30).map((bullet, index) => ({
        id: text(bullet.id, 80) || `bullet-${index + 1}`,
        text: text(bullet.text, 1200),
        claimIds: stringList(bullet.claimIds, 20, 80),
      })).filter((bullet) => bullet.text)
      : [],
    createdAt: Number(input.createdAt) || now,
  };
  if (!resume.jobId) throw new Error('简历必须绑定岗位');
  if (!resume.headline) throw new Error('简历标题不能为空');
  assertSize(resume, MAX_RESUME_JSON, '简历版本');
  db.prepare(`
    INSERT INTO career_resume (user_id, id, job_id, resume_json, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET resume_json = excluded.resume_json
  `).run(userId, resume.id, resume.jobId, json(resume), resume.createdAt);
  return resume;
}

export function listCareerResumeVersions(userId: string, jobId?: string): CareerResumeVersion[] {
  ensureCareerSchema();
  const rows = jobId
    ? db.prepare('SELECT resume_json FROM career_resume WHERE user_id = ? AND job_id = ? ORDER BY created_at DESC').all(userId, jobId)
    : db.prepare('SELECT resume_json FROM career_resume WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  return (rows as CareerResumeRow[])
    .map((row) => parseJson<CareerResumeVersion | null>(row.resume_json, null))
    .filter((item): item is CareerResumeVersion => Boolean(item));
}

export function saveCareerStory(userId: string, input: Partial<CareerStory>): CareerStory {
  ensureCareerSchema();
  const now = Date.now();
  const story: CareerStory = {
    id: text(input.id, 120) || `story-${randomUUID()}`,
    userId,
    title: text(input.title, 180),
    result: text(input.result, 1000),
    tags: stringList(input.tags, 20, 40),
    useCount: Math.max(0, Math.floor(Number(input.useCount) || 0)),
    situation: text(input.situation, 4000),
    task: text(input.task, 4000),
    action: text(input.action, 6000),
    reflection: text(input.reflection, 4000),
    createdAt: Number(input.createdAt) || now,
    updatedAt: now,
  };
  if (!story.title) throw new Error('故事标题不能为空');
  assertSize(story, MAX_STORY_JSON, '面试故事');
  db.prepare(`
    INSERT INTO career_story (user_id, id, story_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET story_json = excluded.story_json, updated_at = excluded.updated_at
  `).run(userId, story.id, json(story), story.createdAt, story.updatedAt);
  return story;
}

export function listCareerStories(userId: string): CareerStory[] {
  ensureCareerSchema();
  const rows = db.prepare('SELECT story_json FROM career_story WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  return (rows as CareerStoryRow[])
    .map((row) => parseJson<CareerStory | null>(row.story_json, null))
    .filter((item): item is CareerStory => Boolean(item));
}

export function saveCareerClaim(userId: string, input: Partial<CareerClaim>): CareerClaim {
  ensureCareerSchema();
  const now = Date.now();
  const allowed = new Set(['resume', 'cover', 'email', 'interview']);
  const claim: CareerClaim = {
    id: text(input.id, 120) || `claim-${randomUUID()}`,
    userId,
    title: text(input.title, 180),
    detail: text(input.detail, 6000),
    source: text(input.source, 300),
    strength: input.strength === 'partial' || input.strength === 'missing' ? input.strength : 'strong',
    verifiedAt: Number(input.verifiedAt) || now,
    allowedIn: Array.isArray(input.allowedIn)
      ? input.allowedIn.filter((item): item is CareerClaim['allowedIn'][number] => allowed.has(String(item)))
      : ['resume', 'cover', 'email', 'interview'],
    createdAt: Number(input.createdAt) || now,
    updatedAt: now,
  };
  if (!claim.title) throw new Error('证据标题不能为空');
  if (!claim.detail) throw new Error('证据内容不能为空');
  if (!claim.source) throw new Error('证据来源不能为空');
  assertSize(claim, MAX_STORY_JSON, '履历证据');
  db.prepare(`
    INSERT INTO career_claim (user_id, id, claim_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET claim_json = excluded.claim_json, updated_at = excluded.updated_at
  `).run(userId, claim.id, json(claim), claim.createdAt, claim.updatedAt);
  return claim;
}

export function listCareerClaims(userId: string): CareerClaim[] {
  ensureCareerSchema();
  const rows = db.prepare('SELECT claim_json FROM career_claim WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  return (rows as CareerClaimRow[])
    .map((row) => parseJson<CareerClaim | null>(row.claim_json, null))
    .filter((item): item is CareerClaim => Boolean(item));
}

export function getCareerBootstrap(userId: string): CareerBootstrap {
  return {
    profile: getCareerProfile(userId),
    jobs: listCareerJobs(userId, { page: 1, pageSize: 100 }).data,
    claims: listCareerClaims(userId).slice(0, 200),
    resumeVersions: listCareerResumeVersions(userId).slice(0, 100),
    stories: listCareerStories(userId).slice(0, 100),
    loadedAt: Date.now(),
  };
}
