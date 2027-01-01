// 成长守护 · 领域类型（docs/题了个题调研与言智融入方案-2026-12-30.md §5）。
// 与 db.ts 的 guardian_* 表一一对应；纯类型和常量，不依赖 Express / DB。

export type QuestionKind = 'single' | 'multi' | 'judge' | 'fill' | 'subjective';
export const QUESTION_KINDS: readonly QuestionKind[] = ['single', 'multi', 'judge', 'fill', 'subjective'];

export type RuleTemplate = 'study_first' | 'limited' | 'review_first';
export const RULE_TEMPLATES: readonly RuleTemplate[] = ['study_first', 'limited', 'review_first'];

export type SessionStatus = 'study' | 'free' | 'paused' | 'locked';

export type UnlockAction =
  | 'add'
  | 'reduce'
  | 'pause'
  | 'resume'
  | 'temporary'
  | 'until_shutdown'
  | 'cancel_temporary';
export const UNLOCK_ACTIONS: readonly UnlockAction[] = [
  'add', 'reduce', 'pause', 'resume', 'temporary', 'until_shutdown', 'cancel_temporary',
];

export type PackIssueKind =
  | 'missing_answer'
  | 'answer_out_of_range'
  | 'missing_rubric'
  | 'duplicate_stem'
  | 'missing_stem'
  | 'invalid_kind';

export interface PackIssue {
  index: number;
  questionId?: string;
  kind: PackIssueKind;
  message: string;
}

export interface GuardianQuestion {
  id: string;
  packageId: string;
  childId: string;
  ord: number;
  kind: QuestionKind;
  stem: string;
  options: string[];
  /** single/judge/fill: string|number；multi: string[]；subjective: 参考答案文本 */
  answer: unknown;
  explanation: string;
  rubric: string;
  knowledgeTags: string[];
  difficulty: string;
}

/** 取题接口专用：绝不下发 answer / explanation / rubric（沿用 learning/exams.ts 口径） */
export type GuardianQuestionPublic = Omit<GuardianQuestion, 'answer' | 'explanation' | 'rubric'>;

export interface GuardianPackage {
  id: string;
  childId: string;
  name: string;
  source: 'ai' | 'import' | 'errors';
  grade: string;
  subject: string;
  status: 'draft' | 'published';
  publishedAt: number | null;
  createdAt: number;
  questionCount?: number;
}

export interface AllowedWindow {
  start: string; // 'HH:mm'
  end: string;   // 'HH:mm'，允许跨午夜
}

export interface UnlockRequirement {
  questions: number;
  minCorrect: number;
}

export interface GuardianCalendarRules {
  weekendQuotaMin?: number;
  examDays?: string[];      // 'YYYY-MM-DD'：当天不开放娱乐
  onlineClassWindows?: AllowedWindow[]; // 网课时段：禁止娱乐
  holidays?: string[];      // 'YYYY-MM-DD'
}

export interface GuardianRule {
  childId: string;
  template: RuleTemplate;
  dailyQuotaMin: number;
  allowedWindows: AllowedWindow[];
  unlockRequirement: UnlockRequirement;
  rewardMin: number;
  calendar: GuardianCalendarRules;
  updatedAt: number;
}

export interface GuardianSessionState {
  childId: string;
  status: SessionStatus;
  earnedMin: number;
  usedMin: number;
  studyMin: number;
  freeUntil: number | null;
  pauseUntil: number | null;
  overrideMin: number;
  unlockedUntil: number | null;
  unlockScope: '' | 'minutes' | 'until_shutdown';
  cycleAnswered: number;
  cycleCorrect: number;
  lastAnswerAt: number | null;
  updatedAt: number;
}

export interface EntitlementView {
  status: SessionStatus;
  canLearn: boolean;
  canPlay: boolean;
  remainingPlayMin: number;
  earnedMin: number;
  usedMin: number;
  dailyQuotaMin: number;
  freeUntil: number | null;
  reason: string;
}

export interface GuardianChild {
  id: string;
  ownerUserId: string;
  name: string;
  grade: string;
  createdAt: number;
}

export interface GuardianDevice {
  id: string;
  childId: string;
  deviceId: string;
  name: string;
  platform: string;
  status: 'offline' | 'online' | 'studying' | 'playing';
  capabilityLevel: number;
  lastHeartbeatAt: number | null;
  createdAt: number;
}

export type GradeResult = {
  correct: boolean | null;   // null = 主观题待人工批改
  score: number;             // 0..100
  needsReview: boolean;
  needsParentReview: boolean;
};

export const DEFAULT_CALENDAR_RULES: GuardianCalendarRules = {};
