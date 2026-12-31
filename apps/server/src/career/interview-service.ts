// 模拟面试会话存取 + 定期复盘读侧（2026-12-31，求职优化）。
//
// 与 career/service.ts 同款约定：
//   - SQLite 建表 IF NOT EXISTS、JSON 列存对象、assertSize 尺寸护栏；
//   - 按 user_id 隔离，读不到 = 不存在；
//   - 题库生成默认走 interview-practice.buildInterviewQuestionBank（确定性），
//     AI 增强由 routes 层注入生成器（CareerRouterOptions.startInterview），失败回退确定性题库。
// 复盘口径见 interview-practice.ts 头注释（交互协议来自 WorkBuddy 求职文章截图逆向）。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { getCareerJob, listCareerClaims } from './service.js';
import { buildInterviewQuestionBank, aggregateInterviewRetros, type CareerInterviewQuestion, type InterviewRetroSessionInput, type CareerRetroSummary } from './interview-practice.js';

const MAX_QUESTIONS_JSON = 128 * 1024;
const MAX_ANSWER_CHARS = 16 * 1024;
const MAX_NOTE_CHARS = 4 * 1024;

function assertSize(text: string, max: number, label: string): void {
  if (text && text.length > max) throw new Error(`${label}过大（>${max} 字符）`);
}

interface InterviewRow {
  id: string;
  user_id: string;
  job_id: string | null;
  job_title: string;
  company: string;
  questions_json: string;
  status: string;
  created_at: number;
  finished_at: number | null;
}

interface AnswerRow {
  id: string;
  interview_id: string;
  user_id: string;
  question_index: number;
  answer: string;
  stuck: number;
  note: string | null;
  created_at: number;
}

try {
  db.exec(`CREATE TABLE IF NOT EXISTS career_interview (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    job_id TEXT,
    job_title TEXT NOT NULL,
    company TEXT,
    questions_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ongoing',
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_career_interview_user ON career_interview(user_id, created_at)');
  db.exec(`CREATE TABLE IF NOT EXISTS career_interview_answer (
    id TEXT PRIMARY KEY,
    interview_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    question_index INTEGER NOT NULL,
    answer TEXT NOT NULL,
    stuck INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    created_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_career_interview_answer ON career_interview_answer(interview_id, question_index)');
} catch (error) {
  throw new Error(`career_interview 建表失败：${error instanceof Error ? error.message : String(error)}`);
}

export interface CareerInterviewSession {
  id: string;
  userId?: string;
  jobId?: string | null;
  jobTitle: string;
  company?: string;
  questions: CareerInterviewQuestion[];
  status: 'ongoing' | 'finished';
  createdAt: number;
  finishedAt?: number | null;
  answers?: CareerInterviewAnswer[];
}

export interface CareerInterviewAnswer {
  id: string;
  interviewId: string;
  questionIndex: number;
  answer: string;
  stuck: boolean;
  note?: string | null;
  createdAt: number;
}

function rowToSession(row: InterviewRow): CareerInterviewSession {
  return {
    id: row.id,
    jobId: row.job_id,
    jobTitle: row.job_title,
    company: row.company || undefined,
    questions: JSON.parse(row.questions_json || '[]') as CareerInterviewQuestion[],
    status: row.status === 'finished' ? 'finished' : 'ongoing',
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export interface StartInterviewInput {
  jobId?: string;
  jobTitle?: string;
  company?: string;
  /** 注入的 AI 生成器（返回题库）；不传或抛错回退确定性题库 */
  generateWithAi?: (input: { jobTitle: string; company?: string; requirements: string[]; resumeHighlights: string[] }) => Promise<CareerInterviewQuestion[]>;
}

export async function startCareerInterview(userId: string, input: StartInterviewInput): Promise<CareerInterviewSession> {
  let jobTitle = String(input.jobTitle || '').trim();
  let company = String(input.company || '').trim();
  let jobId: string | null = null;
  const requirements: string[] = [];
  const resumeHighlights: string[] = [];

  if (input.jobId) {
    const job = getCareerJob(userId, String(input.jobId));
    if (!job) throw new Error('岗位不存在');
    jobId = job.id;
    jobTitle = job.title;
    company = job.company;
    for (const r of Array.isArray(job.requirements) ? job.requirements : []) {
      if (r?.requirement) requirements.push(String(r.requirement));
    }
    if (!requirements.length && job.jdText) {
      // JD 原文兜底：按行取前 5 条非空要求行
      for (const line of String(job.jdText).split('\n')) {
        const t = line.trim();
        if (t) requirements.push(t);
        if (requirements.length >= 5) break;
      }
    }
  }
  if (!jobTitle) throw new Error('岗位名称不能为空');

  // 可量化经历：只取 allowedIn 含 interview 的 claim（真实口径，不编造）
  try {
    for (const claim of listCareerClaims(userId)) {
      const allowed = Array.isArray(claim.allowedIn) ? claim.allowedIn : [];
      if (!allowed.includes('interview')) continue;
      resumeHighlights.push(claim.detail ? `${claim.title}：${claim.detail}` : claim.title);
    }
  } catch { /* claims 读失败不阻断开题（题库退化为仅 JD 口径） */ }

  let questions: CareerInterviewQuestion[] = [];
  if (input.generateWithAi) {
    try {
      const aiQuestions = await input.generateWithAi({ jobTitle, company: company || undefined, requirements, resumeHighlights });
      if (Array.isArray(aiQuestions) && aiQuestions.length) questions = aiQuestions;
    } catch { /* AI 失败回退确定性题库（信息不丢、流程不断） */ }
  }
  if (!questions.length) {
    questions = buildInterviewQuestionBank({ jobTitle, company: company || undefined, requirements, resumeHighlights });
  }
  const questionsJson = JSON.stringify(questions);
  assertSize(questionsJson, MAX_QUESTIONS_JSON, '题库');

  const id = `iv_${randomUUID().slice(0, 12)}`;
  const now = Date.now();
  db.prepare(
    'INSERT INTO career_interview (id, user_id, job_id, job_title, company, questions_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, jobId, jobTitle, company || null, questionsJson, 'ongoing', now);
  return { id, jobId, jobTitle, company: company || undefined, questions, status: 'ongoing', createdAt: now };
}

function getInterviewRow(userId: string, id: string): InterviewRow {
  const row = db.prepare('SELECT * FROM career_interview WHERE id = ? AND user_id = ?').get(id, userId) as InterviewRow | undefined;
  if (!row) throw new Error('面试会话不存在');
  return row;
}

export function getCareerInterview(userId: string, id: string): CareerInterviewSession & { answers: CareerInterviewAnswer[] } {
  const row = getInterviewRow(userId, id);
  const answerRows = db.prepare('SELECT * FROM career_interview_answer WHERE interview_id = ? AND user_id = ? ORDER BY created_at, question_index').all(id, userId) as AnswerRow[];
  return {
    ...rowToSession(row),
    answers: answerRows.map((a) => ({
      id: a.id,
      interviewId: a.interview_id,
      questionIndex: a.question_index,
      answer: a.answer,
      stuck: a.stuck === 1,
      note: a.note,
      createdAt: a.created_at,
    })),
  };
}

export function recordCareerInterviewAnswer(
  userId: string,
  interviewId: string,
  input: { questionIndex: number; answer: string; stuck?: boolean; note?: string },
): CareerInterviewAnswer {
  const row = getInterviewRow(userId, interviewId);
  if (row.status === 'finished') throw new Error('面试会话已结束，不能再记录回答（必须重新开题模拟）');
  const index = Number(input.questionIndex);
  if (!Number.isInteger(index) || index < 0) throw new Error('questionIndex 必须是非负整数');
  const questions = JSON.parse(row.questions_json || '[]') as CareerInterviewQuestion[];
  if (index >= questions.length) throw new Error('questionIndex 非法：超出题库范围');
  const answer = String(input.answer || '');
  if (!answer.trim()) throw new Error('回答内容不能为空');
  assertSize(answer, MAX_ANSWER_CHARS, '回答');
  const note = input.note == null ? null : String(input.note);
  if (note) assertSize(note, MAX_NOTE_CHARS, '卡壳点备注');

  const id = `ia_${randomUUID().slice(0, 12)}`;
  const now = Date.now();
  // 同题重复记录 = 追问后的补答：覆盖旧记录（保留最新口径，避免复盘重复计数）
  const existing = db.prepare('SELECT id FROM career_interview_answer WHERE interview_id = ? AND user_id = ? AND question_index = ?')
    .get(interviewId, userId, index) as { id: string } | undefined;
  if (existing) {
    db.prepare('UPDATE career_interview_answer SET answer = ?, stuck = ?, note = ?, created_at = ? WHERE id = ?')
      .run(answer, input.stuck ? 1 : 0, note, now, existing.id);
    return { id: existing.id, interviewId, questionIndex: index, answer, stuck: !!input.stuck, note, createdAt: now };
  }
  db.prepare(
    'INSERT INTO career_interview_answer (id, interview_id, user_id, question_index, answer, stuck, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, interviewId, userId, index, answer, input.stuck ? 1 : 0, note, now);
  return { id, interviewId, questionIndex: index, answer, stuck: !!input.stuck, note, createdAt: now };
}

export function finishCareerInterview(userId: string, interviewId: string): CareerInterviewSession {
  const row = getInterviewRow(userId, interviewId);
  if (row.status !== 'finished') {
    db.prepare('UPDATE career_interview SET status = ?, finished_at = ? WHERE id = ?').run('finished', Date.now(), interviewId);
  }
  return rowToSession({ ...row, status: 'finished', finished_at: row.finished_at || Date.now() });
}

export function listCareerInterviews(userId: string, opts?: { jobId?: string }): CareerInterviewSession[] {
  const rows = (opts?.jobId
    ? db.prepare('SELECT * FROM career_interview WHERE user_id = ? AND job_id = ? ORDER BY created_at DESC').all(userId, opts.jobId)
    : db.prepare('SELECT * FROM career_interview WHERE user_id = ? ORDER BY created_at DESC').all(userId)) as InterviewRow[];
  return rows.map(rowToSession);
}

/** 定期复盘汇总：取已结束会话（可按岗位过滤），按 interview-practice 口径聚合 */
export function careerInterviewRetroSummary(userId: string, opts?: { jobId?: string }): CareerRetroSummary {
  const sessions = listCareerInterviews(userId, opts).filter((s) => s.status === 'finished');
  const inputs: InterviewRetroSessionInput[] = sessions.map((s) => {
    const answers = db.prepare('SELECT * FROM career_interview_answer WHERE interview_id = ? AND user_id = ?').all(s.id, userId) as AnswerRow[];
    const answerByIndex = new Map<number, AnswerRow>();
    for (const a of answers) answerByIndex.set(a.question_index, a);
    return {
      jobId: s.jobId || undefined,
      jobTitle: s.jobTitle,
      company: s.company,
      stage: '模拟',
      finishedAt: s.finishedAt || s.createdAt,
      questions: s.questions.map((q) => {
        const a = answerByIndex.get(q.index);
        return {
          category: q.category,
          question: q.question,
          answered: !!a,
          stuck: !!a?.stuck,
          note: a?.note || undefined,
        };
      }),
    };
  });
  return aggregateInterviewRetros(inputs);
}
