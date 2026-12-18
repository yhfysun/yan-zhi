// 学习模式 · 只读查询工具（§3.6 第 2 层）：挂在教学智能体上，模型可主动查学习记录。
//
// ★ 用户态注入收口：工具的 execute 拿不到任务上下文 —— 与 browser 工具同款解法，
//   在 registry.execute 唯一出口旁 setLearningToolUser(task.userId)（llm-task-manager），
//   每次调用前都设置，避免残留上一个会话的值。
// ★ 只读边界：三个工具全部 SELECT，不提供任何写入口 —— 学习数据不外泄也不可篡改。
import type { BuiltInTool, ToolRegistry } from '@yan-zhi/core';
import {
  getProfileWithStreak, listWordBooks, countDueWords, listErrors, getLearningContext,
  listLessonProgress,
} from './service.js';
import { db } from '../db.js';
import {
  getLearningV2CoursePlan,
  getLearningV2Subject,
  getLearningV2Subjects,
} from '@yan-zhi/shared/learning/v2';

// toolOk/toolError 在 core 的 tool/result.ts，但未随包导出 —— 本地同构实现（形状一致）
function toolOk(text: string): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return { content: [{ type: 'text', text }], isError: false };
}
function toolError(msg: string): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return { content: [{ type: 'text', text: msg }], isError: true };
}

let currentUserId = '';
export function setLearningToolUser(userId: string): void {
  currentUserId = userId || '';
}

// 会话归属科目（§4.6 P1 陪练）：与 currentUserId 同一注入手法 —— registry.execute 唯一出口旁
// 由 llm-task-manager 按 task.agentId 设置；空 = 英语/缺省语义（词本工具照常）。
let currentSubject = '';
export function setLearningToolSubject(subject?: string): void {
  currentSubject = subject || '';
}

/** 当前会话是否非英语科目（传统文化/音乐/周易不使用词本，词本查询直接给口径答复防英语串味） */
function isNonEnglishSubject(): boolean {
  return currentSubject === '传统文化' || currentSubject === '音乐' || currentSubject === '周易';
}

/** 词本行（脱掉内部字段，只给模型可读摘要） */
type WordRowLite = { book: string; word: string; phonetic: string | null; gloss: string; box: number; dueAt: number | null };

function queryWords(userId: string, opts: { bookId?: string; dueOnly?: boolean; box?: number; limit?: number }): WordRowLite[] {
  const args: unknown[] = [userId];
  let where = 'lw.user_id = ?';
  if (opts.bookId) { where += ' AND lw.book_id = ?'; args.push(opts.bookId); }
  if (opts.dueOnly) { where += ' AND (lw.due_at IS NULL OR lw.due_at <= ?)'; args.push(Date.now()); }
  if (opts.box) { where += ' AND lw.box = ?'; args.push(opts.box); }
  args.push(Math.min(50, Math.max(1, opts.limit || 15)));
  const rows = db.prepare(
    `SELECT lw.word, lw.phonetic, lw.gloss, lw.box, lw.due_at, wb.name AS book
     FROM learning_word lw LEFT JOIN word_book wb ON wb.id = lw.book_id
     WHERE ${where} ORDER BY lw.due_at ASC LIMIT ?`,
  ).all(...args) as Array<{ book: string; word: string; phonetic: string | null; gloss: string; box: number; due_at: number | null }>;
  return rows.map((r) => ({ book: r.book || '', word: r.word, phonetic: r.phonetic, gloss: r.gloss, box: r.box, dueAt: r.due_at }));
}

class LearningGetProfileTool implements BuiltInTool {
  name = 'learning_get_profile';
  description = '查询用户英语学习档案：CEFR 等级、连续学习天数、各词书进度、错误本条数、到期词数';
  inputSchema = { type: 'object', properties: {}, required: [] };
  async execute() {
    if (!currentUserId) return toolError('当前会话没有用户态（非登录环境）');
    try {
      const profile = getProfileWithStreak(currentUserId);
      const books = listWordBooks(currentUserId).map((b) => ({ name: b.name, words: b.wordCount, levels: b.levelCount, cleared: b.maxLevelCleared }));
      const data = { profile, books, dueWords: countDueWords(currentUserId), errors: listErrors(currentUserId, 100).length };
      return toolOk(JSON.stringify(data));
    } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

class LearningQueryWordsTool implements BuiltInTool {
  name = 'learning_query_words';
  description = '查用户的词本：按词书/只看到期/按 SRS 盒数过滤，返回词+释义+复习盒（教学参考，只读）';
  inputSchema = {
    type: 'object',
    properties: {
      bookId: { type: 'string', description: '词书 id（可选，不填查全部）' },
      dueOnly: { type: 'boolean', description: '只看到期词（默认 false）' },
      box: { type: 'number', description: 'SRS 盒号 1-5（可选）' },
      limit: { type: 'number', description: '最多返回几条（默认 15，上限 50）' },
    },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    if (!currentUserId) return toolError('当前会话没有用户态（非登录环境）');
    // 科目分支（§4.6 P1）：传统文化/音乐会话不查英语词书，返回口径答复防串味
    if (isNonEnglishSubject()) return toolOk('该科目暂无词本数据');
    try {
      const rows = queryWords(currentUserId, {
        bookId: typeof args.bookId === 'string' && args.bookId ? args.bookId : undefined,
        dueOnly: args.dueOnly === true,
        box: typeof args.box === 'number' ? args.box : undefined,
        limit: typeof args.limit === 'number' ? args.limit : undefined,
      });
      return toolOk(JSON.stringify(rows));
    } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

class LearningGetHistoryTool implements BuiltInTool {
  name = 'learning_get_history';
  description = '查用户最近的学习练习记录（闯关/复习/场景，含分数与时间），用于个性化教学引用';
  inputSchema = {
    type: 'object',
    properties: { limit: { type: 'number', description: '最多几条（默认 10，上限 30）' } },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    if (!currentUserId) return toolError('当前会话没有用户态（非登录环境）');
    try {
      const limit = Math.min(30, Math.max(1, typeof args.limit === 'number' ? args.limit : 10));
      const rows = db.prepare(
        'SELECT mode, scene_id, score, started_at FROM learning_session WHERE user_id = ? ORDER BY started_at DESC LIMIT ?',
      ).all(currentUserId, limit) as Array<{ mode: string; scene_id: string | null; score: number | null; started_at: number }>;
      return toolOk(JSON.stringify({ recent: rows, context: getLearningContext(currentUserId, currentSubject || undefined) }));
    } catch (e) { return toolError(e instanceof Error ? e.message : String(e)); }
  }
}

class LearningGetCatalogTool implements BuiltInTool {
  name = 'learning_get_catalog';
  description = '查询学习模式课程目录。适用：用户询问有哪些学科、课程、当前学习进度或某科目的课程清单。只读，不返回整课正文。';
  inputSchema = {
    type: 'object',
    properties: {
      subject: { type: 'string', description: '科目 key（如 english / programming / math）；不传则返回学科概览' },
    },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    try {
      const subjectKey = String(args.subject || '').trim();
      if (!subjectKey) {
        const subjects = getLearningV2Subjects().map((subject) => ({
          key: subject.key,
          name: subject.name,
          short: subject.short,
          current: subject.current,
          courseCount: subject.courses.length,
        }));
        return toolOk(JSON.stringify({ subjects }));
      }
      const subject = getLearningV2Subject(subjectKey);
      if (!subject) return toolError(`学习科目不存在：${subjectKey}`);
      return toolOk(JSON.stringify({
        key: subject.key,
        name: subject.name,
        short: subject.short,
        current: subject.current,
        tracks: subject.tracks,
        courses: subject.courses,
      }));
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

class LearningGetCourseStepTool implements BuiltInTool {
  name = 'learning_get_course_step';
  description = '读取学习模式某课程的当前一个教学步骤。严格遵守沉浸学习：只返回指定步骤，不返回整课全文。';
  inputSchema = {
    type: 'object',
    properties: {
      subject: { type: 'string', description: '科目 key' },
      course: { type: 'string', description: '课程名称（learning_get_catalog 返回的 course.name）' },
      stepIndex: { type: 'number', description: '0-based 教学步骤下标，默认 0' },
    },
    required: ['subject', 'course'],
  };
  async execute(args: Record<string, unknown>) {
    try {
      const subject = String(args.subject || '').trim();
      const course = String(args.course || '').trim();
      if (!subject || !course) return toolError('subject 与 course 必填');
      const subjectView = getLearningV2Subject(subject);
      if (!subjectView) return toolError(`学习科目不存在：${subject}`);
      if (!subjectView.courses.some((item) => item.name === course)) {
        return toolError(`课程不存在：${course}`);
      }
      const plan = getLearningV2CoursePlan(subject, course);
      const stepIndex = Math.max(0, Math.min(
        plan.steps.length - 1,
        Number.isFinite(Number(args.stepIndex)) ? Math.floor(Number(args.stepIndex)) : 0,
      ));
      const step = plan.steps[stepIndex];
      if (!step) return toolError('该课程没有教学步骤');
      return toolOk(JSON.stringify({
        subjectKey: subject,
        subjectName: subjectView.name,
        course,
        title: plan.title,
        prerequisite: plan.prerequisite,
        goal: plan.plainLanguageGoal,
        qualityStatus: plan.qualityStatus,
        reviewStatus: plan.reviewStatus,
        stepIndex,
        stepCount: plan.steps.length,
        hasPrevious: stepIndex > 0,
        hasNext: stepIndex + 1 < plan.steps.length,
        step,
        studyPoints: (plan.studyPoints || []).filter((point) => point.stepIndex === stepIndex),
        sourceRefs: plan.sourceRefs,
      }));
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

class LearningGetProgressTool implements BuiltInTool {
  name = 'learning_get_progress';
  description = '查询当前用户的学习进度：已完成课时、最近练习与错误本。只读，仅返回当前用户数据。';
  inputSchema = {
    type: 'object',
    properties: {
      subject: { type: 'string', description: '可选科目；不传则返回最近学习概览' },
      limit: { type: 'number', description: '最近练习条数，默认 10，上限 30' },
    },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    if (!currentUserId) return toolError('当前会话没有用户态（非登录环境）');
    try {
      const subject = String(args.subject || '').trim();
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
      const recent = db.prepare(
        'SELECT mode, scene_id, score, started_at FROM learning_session WHERE user_id = ? ORDER BY started_at DESC LIMIT ?',
      ).all(currentUserId, limit);
      return toolOk(JSON.stringify({
        ...(subject ? { subject, completedLessonIds: listLessonProgress(currentUserId, subject) } : {}),
        recent,
        errors: listErrors(currentUserId, 20),
        dueWords: countDueWords(currentUserId),
        context: getLearningContext(currentUserId, subject || currentSubject || undefined),
      }));
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

export function registerLearningTools(registry: ToolRegistry): void {
  registry.register(new LearningGetProfileTool());
  registry.register(new LearningQueryWordsTool());
  registry.register(new LearningGetHistoryTool());
  registry.register(new LearningGetCatalogTool());
  registry.register(new LearningGetCourseStepTool());
  registry.register(new LearningGetProgressTool());
}

export const LEARNING_TOOL_NAMES = [
  'learning_get_profile',
  'learning_query_words',
  'learning_get_history',
  'learning_get_catalog',
  'learning_get_course_step',
  'learning_get_progress',
] as const;
