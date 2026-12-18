import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import type {
  CareerApplicationDraft,
  CareerBootstrap,
  CareerEvaluation,
  CareerExperience,
  CareerClaim,
  CareerJob,
  CareerListResponse,
  CareerProfile,
  CareerReminder,
  CareerResumeVersion,
  CareerStory,
  CareerTimelineEvent,
} from '@yan-zhi/shared';
import { verifyCareerFacts } from '@yan-zhi/shared';

const MAX_PROFILE_JSON = 256 * 1024;
const MAX_JOB_JSON = 256 * 1024;
const MAX_RESUME_JSON = 128 * 1024;
const MAX_STORY_JSON = 64 * 1024;
const MAX_APPLICATION_JSON = 128 * 1024;
const ENCRYPTED_PREFIX = 'career:v1:';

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

interface CareerEvaluationRow {
  evaluation_json: string;
}

interface CareerApplicationRow {
  application_json: string;
}

interface CareerReminderRow {
  reminder_json: string;
}

function plainJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function storedJson(value: unknown): string {
  return `${ENCRYPTED_PREFIX}${encrypt(plainJson(value))}`;
}

function parseCareerJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    const raw = value.startsWith(ENCRYPTED_PREFIX)
      ? decrypt(value.slice(ENCRYPTED_PREFIX.length))
      : value;
    return JSON.parse(raw) as T;
  } catch (error) {
    if (value.startsWith(ENCRYPTED_PREFIX)) {
      throw new Error(`求职数据解密失败：${error instanceof Error ? error.message : String(error)}`);
    }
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

function normalizeCareerExperiences(value: unknown): CareerExperience[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: CareerExperience[] = [];
  for (const raw of value.slice(0, 12)) {
    const item = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : {};
    const company = text(item.company, 120);
    const role = text(item.role, 120);
    if (!company || !role) continue;
    const period = text(item.period, 60);
    const key = `${company}\u0000${role}\u0000${period}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      id: text(item.id, 120) || `career-exp-${randomUUID()}`,
      company,
      role,
      period,
      description: text(item.description, 600),
    });
  }
  return result;
}

function text(value: unknown, maxLength: number, fallback = ''): string {
  return String(value ?? fallback).trim().slice(0, maxLength);
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function assertSize(value: unknown, limit: number, label: string): void {
  const size = Buffer.byteLength(plainJson(value), 'utf8');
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
    CREATE TABLE IF NOT EXISTS career_evaluation (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      evaluation_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_evaluation_user_created
      ON career_evaluation(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS career_application (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      application_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_application_user_updated
      ON career_application(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS career_reminder (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      reminder_json TEXT NOT NULL,
      due_at INTEGER NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_reminder_due
      ON career_reminder(user_id, status, due_at);
    CREATE TABLE IF NOT EXISTS career_job_feed (
      user_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      query_key TEXT NOT NULL,
      external_id TEXT NOT NULL,
      job_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, source_id, query_key, external_id)
    );
    CREATE INDEX IF NOT EXISTS idx_career_job_feed_expiry
      ON career_job_feed(user_id, source_id, expires_at);
  `);
  migrateCareerJsonColumns();
  schemaReady = true;
}

function migrateCareerJsonColumns(): void {
  const columns: Array<[table: string, column: string]> = [
    ['career_profile', 'profile_json'],
    ['career_job', 'job_json'],
    ['career_resume', 'resume_json'],
    ['career_story', 'story_json'],
    ['career_claim', 'claim_json'],
    ['career_evaluation', 'evaluation_json'],
    ['career_application', 'application_json'],
    ['career_reminder', 'reminder_json'],
  ];
  db.transaction(() => {
    for (const [table, column] of columns) {
      const rows = db.prepare(
        `SELECT rowid AS _career_rowid, ${column} AS _career_value
         FROM ${table}
         WHERE ${column} IS NOT NULL AND ${column} NOT LIKE '${ENCRYPTED_PREFIX}%'`,
      ).all() as Array<{ _career_rowid: number; _career_value: string }>;
      const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const row of rows) update.run(storedJson(parseCareerJson(row._career_value, null)), row._career_rowid);
    }
  })();
}

export function defaultCareerProfile(): CareerProfile {
  return {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    industries: [],
    experienceYears: null,
    experiences: [],
    educationLevel: '',
    preferredCompanies: [],
    preferredSources: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
    exclusions: [],
    updatedAt: Date.now(),
  };
}

export function getCareerProfile(userId: string): CareerProfile {
  ensureCareerSchema();
  const row = db.prepare('SELECT profile_json FROM career_profile WHERE user_id = ?').get(userId) as {
    profile_json: string;
  } | undefined;
  return row ? parseCareerJson(row.profile_json, defaultCareerProfile()) : defaultCareerProfile();
}

export function saveCareerProfile(userId: string, input: Partial<CareerProfile>): CareerProfile {
  ensureCareerSchema();
  const current = getCareerProfile(userId);
  const next: CareerProfile = {
    headline: text(input.headline, 120, current.headline),
    masterResumeText: input.masterResumeText === undefined
      ? current.masterResumeText
      : text(input.masterResumeText, 200000),
    targetRoles: input.targetRoles === undefined ? current.targetRoles : stringList(input.targetRoles),
    locations: input.locations === undefined ? current.locations : stringList(input.locations),
    workModes: input.workModes === undefined ? current.workModes : stringList(input.workModes),
    industries: input.industries === undefined ? current.industries || [] : stringList(input.industries),
    experienceYears: input.experienceYears === undefined
      ? current.experienceYears ?? null
      : (Number.isFinite(Number(input.experienceYears))
        ? Math.max(0, Math.min(60, Number(input.experienceYears)))
        : null),
    experiences: input.experiences === undefined
      ? current.experiences || []
      : normalizeCareerExperiences(input.experiences),
    educationLevel: text(input.educationLevel, 40, current.educationLevel || ''),
    preferredCompanies: input.preferredCompanies === undefined
      ? current.preferredCompanies || []
      : stringList(input.preferredCompanies),
    preferredSources: input.preferredSources === undefined
      ? current.preferredSources || []
      : stringList(input.preferredSources),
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
  `).run(userId, storedJson(next), next.updatedAt);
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
    nextAction: text(input.nextAction, 300, existing?.nextAction || ''),
    nextActionAt: input.nextActionAt === null
      ? null
      : (Number(input.nextActionAt) || existing?.nextActionAt || null),
    timeline: Array.isArray(input.timeline) ? input.timeline.slice(-100) : existing?.timeline || [],
    evaluationVersion: text(input.evaluationVersion, 40, existing?.evaluationVersion || 'local-v1'),
    evaluationSource: input.evaluationSource === 'ai' || input.evaluationSource === 'rules'
      ? input.evaluationSource
      : existing?.evaluationSource,
    evaluationModel: text(input.evaluationModel, 160, existing?.evaluationModel || '') || undefined,
    sourceUrl: text(input.sourceUrl, 2000, existing?.sourceUrl || '') || undefined,
    availability: input.availability === 'open' || input.availability === 'closed' || input.availability === 'unknown'
      ? input.availability
      : existing?.availability || 'unknown',
    lastCheckedAt: Number(input.lastCheckedAt) || existing?.lastCheckedAt || undefined,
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
  `).run(userId, job.id, job.status, job.applied ? 1 : 0, storedJson(job), job.createdAt, job.updatedAt);
  syncCareerReminder(userId, job);
  return job;
}

export function getCareerJob(userId: string, id: string): CareerJob | null {
  ensureCareerSchema();
  const row = db.prepare('SELECT job_json FROM career_job WHERE user_id = ? AND id = ?').get(userId, id) as {
    job_json: string;
  } | undefined;
  return row ? parseCareerJson<CareerJob | null>(row.job_json, null) : null;
}

export function updateCareerJob(userId: string, id: string, patch: Partial<CareerJob>): CareerJob {
  const existing = getCareerJob(userId, id);
  if (!existing) throw new Error('岗位不存在');
  return upsertCareerJob(userId, { ...existing, ...patch, id });
}

function syncCareerReminder(userId: string, job: CareerJob): void {
  const reminderId = `career-reminder-${job.id}`;
  if (!job.nextActionAt) {
    db.prepare("DELETE FROM career_reminder WHERE user_id = ? AND id = ? AND status = 'pending'")
      .run(userId, reminderId);
    return;
  }
  const now = Date.now();
  const latest = [...(job.timeline || [])].reverse().find((event) => event.at === job.nextActionAt);
  const reminder: CareerReminder = {
    id: reminderId,
    userId,
    jobId: job.id,
    company: job.company,
    jobTitle: job.title,
    type: latest?.type || 'follow-up',
    note: job.nextAction || latest?.note || '查看求职下一步',
    dueAt: job.nextActionAt,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(`
    INSERT INTO career_reminder (
      user_id, id, job_id, reminder_json, due_at, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      reminder_json = excluded.reminder_json,
      job_id = excluded.job_id,
      due_at = excluded.due_at,
      status = CASE
        WHEN career_reminder.due_at = excluded.due_at AND career_reminder.status = 'acknowledged'
          THEN career_reminder.status
        ELSE 'pending'
      END,
      updated_at = excluded.updated_at
  `).run(
    userId,
    reminder.id,
    reminder.jobId,
    storedJson(reminder),
    reminder.dueAt,
    reminder.status,
    reminder.createdAt,
    reminder.updatedAt,
  );
}

export function listAllCareerJobs(userId: string): CareerJob[] {
  ensureCareerSchema();
  const rows = db.prepare('SELECT job_json FROM career_job WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId) as Array<{ job_json: string }>;
  return rows
    .map((row) => parseCareerJson<CareerJob | null>(row.job_json, null))
    .filter((job): job is CareerJob => Boolean(job));
}

export function listCareerJobs(
  userId: string,
  options: { page?: number; pageSize?: number; status?: string; query?: string } = {},
): CareerListResponse<CareerJob> {
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(options.pageSize) || 50)));
  const keyword = text(options.query, 120).toLowerCase();
  const all = listAllCareerJobs(userId)
    .filter((job) => !options.status || options.status === 'all' || job.status === options.status)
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
  const hasProfile = Boolean(skills.length || profile.targetRoles.length || String(profile.headline || '').trim());
  const overall = hasProfile
    ? clamp(48 + skillRatio * 34 - failedGates * 8)
    : clamp(60 - failedGates * 5);
  const band = overall >= 80 ? 'A' : overall >= 65 ? 'B' : overall >= 50 ? 'C' : 'D';
  const recommendation = overall >= 80 ? 'invest' : overall >= 65 ? 'consider' : overall >= 50 ? 'observe' : 'skip';
  const evaluation: CareerEvaluation = {
    id: `career-eval-${job.id}-${Date.now()}-rules`,
    jobId: job.id,
    overall,
    band,
    confidence: (job.jdText?.length ?? 0) >= 200 ? 'medium' : 'low',
    recommendation,
    summary: hasProfile
      ? `匹配 ${matchedSkills.length}/${Math.min(skills.length, 8)} 个目标能力，${failedGates} 项硬门槛待确认。当前为本地规则评估，需结合真实履历证据复核。`
      : `尚未设置求职目标，当前只完成来源与基础门槛检查（${failedGates} 项待确认）。设置目标后可重新评估匹配度。`,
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
    source: 'rules',
    promptVersion: 'career-rules-v1',
  };
  const saved = upsertCareerJob(userId, {
    ...job,
    score: evaluation.overall,
    confidence: evaluation.confidence,
    recommendation: evaluation.recommendation,
    summary: evaluation.summary,
    dimensions: evaluation.dimensions,
    gates: evaluation.gates,
    requirements: evaluation.requirements,
    risks: evaluation.risks,
    needsEvidence: !hasProfile || evaluation.requirements.some((item) => item.strength !== 'strong'),
    evaluationVersion: 'career-rules-v1',
    evaluationSource: 'rules',
    evaluationModel: undefined,
  });
  saveCareerEvaluation(userId, evaluation);
  return saved;
}

export function saveCareerEvaluation(userId: string, input: CareerEvaluation): CareerEvaluation {
  ensureCareerSchema();
  const now = Number(input.evaluatedAt) || Date.now();
  const evaluation: CareerEvaluation = {
    ...input,
    id: text(input.id, 160) || `career-eval-${randomUUID()}`,
    userId,
    jobId: text(input.jobId, 120),
    overall: clamp(Number(input.overall)),
    band: input.band,
    confidence: input.confidence,
    recommendation: input.recommendation,
    summary: text(input.summary, 3000),
    dimensions: Array.isArray(input.dimensions) ? input.dimensions.slice(0, 12) : [],
    gates: Array.isArray(input.gates) ? input.gates.slice(0, 20) : [],
    requirements: Array.isArray(input.requirements) ? input.requirements.slice(0, 30) : [],
    risks: Array.isArray(input.risks) ? input.risks.slice(0, 20) : [],
    evaluatedAt: now,
    source: input.source === 'ai' ? 'ai' : 'rules',
    model: text(input.model, 160) || undefined,
    promptVersion: text(input.promptVersion, 80) || undefined,
  };
  if (!evaluation.jobId) throw new Error('评估必须绑定岗位');
  assertSize(evaluation, MAX_JOB_JSON, '岗位评估');
  db.prepare(`
    INSERT INTO career_evaluation (user_id, id, job_id, evaluation_json, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      evaluation_json = excluded.evaluation_json,
      job_id = excluded.job_id,
      created_at = excluded.created_at
  `).run(userId, evaluation.id!, evaluation.jobId, storedJson(evaluation), evaluation.evaluatedAt);
  return evaluation;
}

export function listCareerEvaluations(userId: string, jobId?: string): CareerEvaluation[] {
  ensureCareerSchema();
  const rows = jobId
    ? db.prepare(
      'SELECT evaluation_json FROM career_evaluation WHERE user_id = ? AND job_id = ? ORDER BY created_at DESC',
    ).all(userId, jobId)
    : db.prepare(
      'SELECT evaluation_json FROM career_evaluation WHERE user_id = ? ORDER BY created_at DESC',
    ).all(userId);
  return (rows as CareerEvaluationRow[])
    .map((row) => parseCareerJson<CareerEvaluation | null>(row.evaluation_json, null))
    .filter((item): item is CareerEvaluation => Boolean(item));
}

export function evaluateCareerJobsBatch(
  userId: string,
  ids: string[] = [],
): { evaluated: number; failed: number; jobs: CareerJob[]; errors: Array<{ id: string; error: string }> } {
  const profile = getCareerProfile(userId);
  const selected = ids.length
    ? ids.slice(0, 50)
    : listCareerJobs(userId, { page: 1, pageSize: 50 }).data.map((job) => job.id);
  const jobs: CareerJob[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  for (const id of [...new Set(selected)]) {
    try {
      jobs.push(evaluateCareerJob(userId, id, profile));
    } catch (error) {
      errors.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return {
    evaluated: jobs.length,
    failed: errors.length,
    jobs,
    errors,
  };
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
    parentVersionId: text(input.parentVersionId, 120) || undefined,
    restoredFromVersionId: text(input.restoredFromVersionId, 120) || undefined,
    changeNote: text(input.changeNote, 300) || undefined,
    verification: input.verification && typeof input.verification === 'object'
      ? input.verification
      : undefined,
  };
  if (!resume.jobId) throw new Error('简历必须绑定岗位');
  if (!resume.headline) throw new Error('简历标题不能为空');
  assertSize(resume, MAX_RESUME_JSON, '简历版本');
  db.prepare(`
    INSERT INTO career_resume (user_id, id, job_id, resume_json, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET resume_json = excluded.resume_json
  `).run(userId, resume.id, resume.jobId, storedJson(resume), resume.createdAt);
  return resume;
}

export function listCareerResumeVersions(userId: string, jobId?: string): CareerResumeVersion[] {
  ensureCareerSchema();
  const rows = jobId
    ? db.prepare('SELECT resume_json FROM career_resume WHERE user_id = ? AND job_id = ? ORDER BY created_at DESC').all(userId, jobId)
    : db.prepare('SELECT resume_json FROM career_resume WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  return (rows as CareerResumeRow[])
    .map((row) => parseCareerJson<CareerResumeVersion | null>(row.resume_json, null))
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
  `).run(userId, story.id, storedJson(story), story.createdAt, story.updatedAt);
  return story;
}

export function listCareerStories(userId: string): CareerStory[] {
  ensureCareerSchema();
  const rows = db.prepare('SELECT story_json FROM career_story WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  return (rows as CareerStoryRow[])
    .map((row) => parseCareerJson<CareerStory | null>(row.story_json, null))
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
  `).run(userId, claim.id, storedJson(claim), claim.createdAt, claim.updatedAt);
  return claim;
}

export function listCareerClaims(userId: string): CareerClaim[] {
  ensureCareerSchema();
  const rows = db.prepare('SELECT claim_json FROM career_claim WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  return (rows as CareerClaimRow[])
    .map((row) => parseCareerJson<CareerClaim | null>(row.claim_json, null))
    .filter((item): item is CareerClaim => Boolean(item));
}

export function deleteCareerClaim(userId: string, id: string): void {
  ensureCareerSchema();
  const result = db.prepare('DELETE FROM career_claim WHERE user_id = ? AND id = ?').run(userId, id);
  if (!result.changes) throw new Error('证据不存在');
}

export function verifyCareerResume(
  userId: string,
  draft: Pick<CareerResumeVersion, 'summary' | 'bullets'>,
): ReturnType<typeof verifyCareerFacts> {
  const profile = getCareerProfile(userId);
  return verifyCareerFacts(draft, listCareerClaims(userId), profile.skills);
}

export function saveCareerApplicationDraft(
  userId: string,
  input: Partial<CareerApplicationDraft>,
): CareerApplicationDraft {
  ensureCareerSchema();
  const now = Date.now();
  const kind = input.kind === 'email' ? 'email' : 'cover';
  const claimIds = stringList(input.claimIds, 50, 120);
  const claims = new Map(listCareerClaims(userId).map((claim) => [claim.id, claim]));
  const allowedClaimIds = claimIds.filter((id) => claims.has(id));
  if (claimIds.some((id) => !claims.has(id))) throw new Error('申请材料引用了不存在的履历证据');
  const allowedScope = kind === 'email' ? 'email' : 'cover';
  if (allowedClaimIds.some((id) => !claims.get(id)?.allowedIn.includes(allowedScope))) {
    throw new Error('申请材料引用了未授权用于该场景的履历证据');
  }
  const content = text(input.content, 12000);
  if (!content) throw new Error('申请材料内容不能为空');
  const verification = verifyCareerFacts({
    summary: content,
    bullets: [{
      id: 'application-body',
      text: content,
      claimIds: allowedClaimIds,
    }],
  }, [...claims.values()], getCareerProfile(userId).skills);
  const draft: CareerApplicationDraft = {
    id: text(input.id, 120) || `career-application-${randomUUID()}`,
    userId,
    jobId: text(input.jobId, 120),
    company: text(input.company, 160, '待核验公司'),
    jobTitle: text(input.jobTitle, 200, '待核验岗位'),
    kind,
    subject: text(input.subject, 300),
    content,
    claimIds: allowedClaimIds,
    status: verification.passed ? 'verified' : 'draft',
    verification,
    createdAt: Number(input.createdAt) || now,
    updatedAt: now,
  };
  if (!draft.jobId) throw new Error('申请材料必须绑定岗位');
  if (kind === 'email' && !draft.subject) throw new Error('申请邮件必须填写主题');
  assertSize(draft, MAX_APPLICATION_JSON, '申请材料');
  db.prepare(`
    INSERT INTO career_application (user_id, id, job_id, application_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      application_json = excluded.application_json,
      job_id = excluded.job_id,
      updated_at = excluded.updated_at
  `).run(userId, draft.id, draft.jobId, storedJson(draft), draft.createdAt, draft.updatedAt);
  return draft;
}

export function listCareerApplicationDrafts(userId: string, jobId?: string): CareerApplicationDraft[] {
  ensureCareerSchema();
  const rows = jobId
    ? db.prepare(
      'SELECT application_json FROM career_application WHERE user_id = ? AND job_id = ? ORDER BY updated_at DESC',
    ).all(userId, jobId)
    : db.prepare(
      'SELECT application_json FROM career_application WHERE user_id = ? ORDER BY updated_at DESC',
    ).all(userId);
  return (rows as CareerApplicationRow[])
    .map((row) => parseCareerJson<CareerApplicationDraft | null>(row.application_json, null))
    .filter((item): item is CareerApplicationDraft => Boolean(item));
}

export function listCareerReminders(userId: string): CareerReminder[] {
  ensureCareerSchema();
  const rows = db.prepare(
    'SELECT reminder_json FROM career_reminder WHERE user_id = ? ORDER BY due_at ASC',
  ).all(userId);
  return (rows as CareerReminderRow[])
    .map((row) => parseCareerJson<CareerReminder | null>(row.reminder_json, null))
    .filter((item): item is CareerReminder => Boolean(item));
}

export function dueCareerReminders(userId: string, now = Date.now()): CareerReminder[] {
  ensureCareerSchema();
  const rows = db.prepare(`
    SELECT reminder_json
    FROM career_reminder
    WHERE user_id = ? AND status = 'pending' AND due_at <= ?
    ORDER BY due_at ASC
    LIMIT 30
  `).all(userId, now);
  return (rows as CareerReminderRow[])
    .map((row) => parseCareerJson<CareerReminder | null>(row.reminder_json, null))
    .filter((item): item is CareerReminder => Boolean(item));
}

export function acknowledgeCareerReminders(userId: string, ids: string[], now = Date.now()): number {
  ensureCareerSchema();
  let acknowledged = 0;
  db.transaction(() => {
    for (const id of ids.slice(0, 100)) {
      const row = db.prepare(
        'SELECT reminder_json FROM career_reminder WHERE user_id = ? AND id = ?',
      ).get(userId, id) as CareerReminderRow | undefined;
      if (!row) continue;
      const reminder = parseCareerJson<CareerReminder | null>(row.reminder_json, null);
      if (!reminder) continue;
      const next: CareerReminder = {
        ...reminder,
        status: 'acknowledged',
        updatedAt: now,
      };
      const result = db.prepare(`
        UPDATE career_reminder
        SET reminder_json = ?, status = 'acknowledged', updated_at = ?
        WHERE user_id = ? AND id = ? AND status = 'pending'
      `).run(storedJson(next), now, userId, id);
      acknowledged += Number(result.changes || 0);
    }
  })();
  return acknowledged;
}

export function getCareerBootstrap(userId: string): CareerBootstrap {
  return {
    profile: getCareerProfile(userId),
    jobs: listCareerJobs(userId, { page: 1, pageSize: 100 }).data,
    claims: listCareerClaims(userId).slice(0, 200),
    resumeVersions: listCareerResumeVersions(userId).slice(0, 100),
    stories: listCareerStories(userId).slice(0, 100),
    evaluations: listCareerEvaluations(userId).slice(0, 200),
    applicationDrafts: listCareerApplicationDrafts(userId).slice(0, 200),
    reminders: listCareerReminders(userId).slice(0, 200),
    loadedAt: Date.now(),
  };
}

export function importCareerBootstrap(userId: string, payload: Partial<CareerBootstrap>): CareerBootstrap {
  if (payload.profile) saveCareerProfile(userId, payload.profile);
  for (const claim of (payload.claims || []).slice(0, 500)) saveCareerClaim(userId, claim);
  for (const job of (payload.jobs || []).slice(0, 500)) upsertCareerJob(userId, job);
  for (const resume of (payload.resumeVersions || []).slice(0, 500)) saveCareerResumeVersion(userId, resume);
  for (const story of (payload.stories || []).slice(0, 500)) saveCareerStory(userId, story);
  for (const evaluation of (payload.evaluations || []).slice(0, 500)) saveCareerEvaluation(userId, evaluation);
  for (const draft of (payload.applicationDrafts || []).slice(0, 500)) saveCareerApplicationDraft(userId, draft);
  return getCareerBootstrap(userId);
}

export function clearCareerData(userId: string): void {
  ensureCareerSchema();
  db.transaction(() => {
    db.prepare('DELETE FROM career_profile WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_job WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_resume WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_story WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_claim WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_evaluation WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_application WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_reminder WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM career_job_feed WHERE user_id = ?').run(userId);
  })();
}
