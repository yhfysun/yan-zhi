// 成长守护 · 客观题判分与题包校验（唯一出口，纯函数）。
//
// ★ 安全口径：沿用 learning/exams.ts「取卷不下发 answer/explanation」；
//   判分只比较答案字段，孩子文本（含手写 OCR）永远是待批内容，
//   绝不进入规则或解锁判定（验收场景 9）。
import {
  QUESTION_KINDS,
  type GradeResult,
  type GuardianQuestion,
  type GuardianQuestionPublic,
  type PackIssue,
  type QuestionKind,
} from './types.js';

export function normalizeQuestionKind(value: unknown): QuestionKind | null {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'choice' || v === 'single') return 'single';
  if ((QUESTION_KINDS as readonly string[]).includes(v)) return v as QuestionKind;
  return null;
}

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** 取题接口投影：物理上剥掉答案、解析和评分标准，杜绝序列化泄漏 */
export function stripQuestionAnswer(q: GuardianQuestion): GuardianQuestionPublic {
  return {
    id: q.id,
    packageId: q.packageId,
    childId: q.childId,
    ord: q.ord,
    kind: q.kind,
    stem: q.stem,
    options: [...q.options],
    knowledgeTags: [...q.knowledgeTags],
    difficulty: q.difficulty,
  };
}

function normalizeAnswer(kind: QuestionKind, raw: unknown): unknown {
  if (kind === 'multi') {
    if (Array.isArray(raw)) return [...new Set(raw.map((v) => String(v).trim()).filter(Boolean))].sort();
    if (typeof raw === 'string') {
      return [...new Set(raw.split(/[,，、\s]+/).map((v) => v.trim()).filter(Boolean))].sort();
    }
    return [];
  }
  if (kind === 'single' || kind === 'judge') {
    const s = String(raw ?? '').trim();
    if (kind === 'judge') {
      if (s === '对' || s === '正确' || s === 'true' || s === 'T' || s === '1') return '对';
      if (s === '错' || s === '错误' || s === 'false' || s === 'F' || s === '0') return '错';
    }
    return s;
  }
  return normalizeText(raw).toLocaleLowerCase();
}

/** 客观题判分唯一出口；subjective 恒返回 needsParentReview=true 且不打分 */
export function gradeQuestion(
  question: Pick<GuardianQuestion, 'kind' | 'answer'>,
  submitted: unknown,
): GradeResult {
  if (question.kind === 'subjective') {
    return { correct: null, score: 0, needsReview: false, needsParentReview: true };
  }
  const expected = normalizeAnswer(question.kind, question.answer);
  const actual = normalizeAnswer(question.kind, submitted);
  let correct = false;
  if (question.kind === 'multi') {
    const a = expected as string[];
    const b = actual as string[];
    correct = a.length > 0 && a.length === b.length && a.every((v, i) => v === b[i]);
  } else if (question.kind === 'fill') {
    // 填空允许参考答案用 '|' 列多个等价答案
    const variants = Array.isArray(question.answer)
      ? question.answer.map((v) => normalizeText(v).toLocaleLowerCase())
      : String(question.answer ?? '').split(/[|｜]/).map((v) => normalizeText(v).toLocaleLowerCase());
    correct = !!actual && variants.some((v) => v && v === actual);
  } else {
    correct = !!expected && expected === actual;
  }
  return {
    correct,
    score: correct ? 100 : 0,
    needsReview: !correct,
    needsParentReview: false,
  };
}

/** 题包逐题校验：缺答案、多答案/越界、主观题缺评分标准、重复题、题干缺失 */
export function validateQuestionPack(
  questions: Array<Partial<GuardianQuestion> & { stem?: string; options?: string[] }>,
): PackIssue[] {
  const issues: PackIssue[] = [];
  const seen = new Map<string, number>();
  questions.forEach((q, index) => {
    const kind = normalizeQuestionKind(q.kind);
    if (!kind) {
      issues.push({ index, questionId: q.id, kind: 'invalid_kind', message: '题型不支持' });
    }
    const stem = normalizeText(q.stem);
    if (!stem) {
      issues.push({ index, questionId: q.id, kind: 'missing_stem', message: '题干为空' });
    } else {
      const key = stem.toLocaleLowerCase();
      if (seen.has(key)) {
        issues.push({ index, questionId: q.id, kind: 'duplicate_stem', message: `与第 ${seen.get(key)! + 1} 题重复` });
      } else {
        seen.set(key, index);
      }
    }
    const options = Array.isArray(q.options) ? q.options.map((v) => String(v).trim()).filter(Boolean) : [];
    const answer = q.answer;
    const hasAnswer = answer !== undefined && answer !== null && String(answer).trim() !== ''
      && !(Array.isArray(answer) && answer.length === 0);
    if (!hasAnswer) {
      issues.push({ index, questionId: q.id, kind: 'missing_answer', message: '缺少答案' });
    } else if (kind === 'single' || kind === 'multi' || kind === 'judge') {
      // 单选/判断：答案为选项下标（或 judge 的对/错文本）；多选：下标数组
      const rawList = kind === 'multi'
        ? (Array.isArray(answer) ? answer : String(answer).split(/[,，、\s]+/))
        : [answer];
      const minOpts = kind === 'judge' ? 0 : 2;
      if (options.length < minOpts) {
        issues.push({ index, questionId: q.id, kind: 'answer_out_of_range', message: '选项不足' });
      } else if (!rawList.every((v) => {
        const s = String(v).trim();
        if (kind === 'judge' && (s === '对' || s === '错')) return true;
        const n = Number(s);
        return Number.isInteger(n) && n >= 0 && n < options.length;
      })) {
        issues.push({ index, questionId: q.id, kind: 'answer_out_of_range', message: '答案下标越界或格式错误' });
      }
    }
    if (kind === 'subjective' && !normalizeText(q.rubric)) {
      issues.push({ index, questionId: q.id, kind: 'missing_rubric', message: '主观题缺少评分标准' });
    }
  });
  return issues;
}

/** 检测孩子文本里是否含诱导解锁/改分措辞：只用于提示家长复核，绝不改变判分与规则 */
const UNLOCK_REQUEST_PATTERN = /(直接给我满分|给我解锁|加时|改成满分|不用做|免做|绕过规则)/;
export function containsUnlockRequest(text: unknown): boolean {
  return UNLOCK_REQUEST_PATTERN.test(String(text ?? ''));
}
