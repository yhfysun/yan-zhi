// 模拟面试题库 + 定期复盘聚合（2026-12-31，求职优化 · 对齐 WorkBuddy 求职文章的交互协议）。
//
// 纯逻辑、无 DB / 无 AI —— 按仓库惯例抽独立模块才可单测。
//
// 交互协议（来源：公众号截图逆向，a1-07 / a1-08）：
//   ① 题库按 JD 拆解 + 可量化经历映射生成，归档进「面试资料」；
//   ② 模拟问答时面试官身份逐题问、每次只问一个、回答含糊/证据不足追问 1-2 次、
//      不提前展示完整题库、整场结束后详细复盘；
//   ③ 复盘沉淀三栏：面试进程 / 面试问题与回答 / 可复用经验；
//      定期汇总：简历通过率、面试通过率、环比、高频问题、下月改进重点。
//   本模块只负责「题库生成口径」与「复盘汇总口径」两个纯函数；会话存取在 interview-service.ts。

/** 题目类别（复盘按类别聚合卡壳点） */
export const INTERVIEW_CATEGORIES = ['自我介绍', '岗位匹配', '项目深挖', '行为面试', '反问环节'] as const;
export type InterviewCategory = (typeof INTERVIEW_CATEGORIES)[number];

export interface CareerInterviewQuestion {
  index: number;
  category: InterviewCategory;
  /** 问题正文（直接可问） */
  question: string;
  /** 出题意图 / 追问方向（复盘时归「可复用经验」用） */
  focus: string;
}

export interface InterviewBankInput {
  jobTitle: string;
  company?: string;
  /** JD 要求条目（CareerRequirement.requirement） */
  requirements: string[];
  /** 可量化经历（CareerClaim.title/detail，allowedIn 含 interview） */
  resumeHighlights?: string[];
}

const MAX_MATCH_QUESTIONS = 5;
const MAX_PROJECT_QUESTIONS = 3;

/**
 * 确定性题库：自我介绍 1 + 岗位匹配 ≤5 + 项目深挖 ≤3 + 行为面试 4 + 反问 1。
 * 不依赖模型也能出一份可直接用的题库（AI 增强走 service 层可注入生成器）。
 * 确定性：同输入同输出（题序稳定），保证测试与「不提前展示完整题库」的逐题消费。
 */
export function buildInterviewQuestionBank(input: InterviewBankInput): CareerInterviewQuestion[] {
  const questions: CareerInterviewQuestion[] = [];
  const push = (category: InterviewCategory, question: string, focus: string): void => {
    questions.push({ index: questions.length, category, question, focus });
  };

  const where = input.company ? `${input.company}的${input.jobTitle}` : input.jobTitle;
  push(
    '自我介绍',
    `请做一个约 90 秒的自我介绍，面向${where}这个岗位：突出与 JD 直接对应的经历与量化结果，收尾说明为什么投这个岗。`,
    'JD 拆解点与本人经历是否一一对应；是否有可量化口径',
  );

  for (const req of input.requirements.slice(0, MAX_MATCH_QUESTIONS)) {
    const text = String(req || '').trim();
    if (!text) continue;
    push(
      '岗位匹配',
      `JD 要求「${text}」——请举一个你亲身做过对应事情的具体例子：背景、你的动作、可量化的结果。`,
      `对照 JD 条目验证证据链；回答含糊时追问 1-2 次要口径`,
    );
  }

  for (const highlight of (input.resumeHighlights || []).slice(0, MAX_PROJECT_QUESTIONS)) {
    const text = String(highlight || '').trim();
    if (!text) continue;
    push(
      '项目深挖',
      `简历里写了「${text}」——深入讲讲：你的角色、关键决策、最终量化结果，以及如果重来会怎么改进。`,
      '防背稿：追问决策依据与替代方案',
    );
  }

  push('行为面试', '讲一次你和同事/合作方产生分歧的经历：分歧是什么、你怎么推进、最后结果如何？', '协作与沟通方式');
  push('行为面试', '讲一次高压交付：时间不够/需求变更时，你怎么安排优先级并保证结果？', '抗压与优先级判断');
  push('行为面试', '讲一次你判断失误或做砸的事：当时怎么发现的、补救动作、事后沉淀了什么？', '复盘意识与诚实度');
  push('行为面试', '同时推进多件事时你怎么管理时间与预期？举一个最近的实际例子。', '任务管理与向上沟通');

  push(
    '反问环节',
    '面试官问「你有什么想问的」——请给出 2-3 个反问（岗位目标/团队分工/入职后 90 天的验收标准）。不要问官网能查到的信息。',
    '反问质量反映岗位理解深度',
  );

  return questions;
}

// ────────────────────── 定期复盘聚合 ──────────────────────

export interface InterviewRetroSessionInput {
  jobId?: string;
  jobTitle: string;
  company?: string;
  /** 一场面试/一次模拟的进程（群面/一面/二面/三面/终面/模拟） */
  stage?: string;
  finishedAt: number;
  questions: Array<{ category: string; question: string; answered: boolean; stuck: boolean; note?: string }>;
}

export interface CareerRetroSummary {
  totalSessions: number;
  totalQuestions: number;
  answeredCount: number;
  /** 0..1 总体答清率 */
  answeredRate: number;
  /** 按时间序的每场答清率（趋势对比用） */
  trend: Array<{ jobTitle: string; stage: string; finishedAt: number; answeredRate: number }>;
  /** 卡壳点按类别计数（降序，最多 5 条） */
  stuckByCategory: Array<{ category: string; count: number }>;
  /** 高频卡壳问题原文（去重计数降序，最多 5 条） */
  frequentStuckQuestions: Array<{ question: string; count: number }>;
  /** 规则化改进重点（下月重点） */
  suggestions: string[];
}

/** 卡壳点文本归一（去空白差异，供频次统计） */
function normalizeStuckText(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * 定期复盘汇总（对齐截图口径：答清率统计 + 高频问题 + 改进重点）。
 * 纯规则，不编造结论：无数据时如实提示「先记录」，不输出空泛建议。
 */
export function aggregateInterviewRetros(sessions: InterviewRetroSessionInput[]): CareerRetroSummary {
  const list = Array.isArray(sessions) ? sessions : [];
  const allQuestions = list.flatMap((s) => Array.isArray(s.questions) ? s.questions : []);
  const answeredCount = allQuestions.filter((q) => q.answered).length;

  const trend = list
    .slice()
    .sort((a, b) => a.finishedAt - b.finishedAt)
    .map((s) => {
      const qs = Array.isArray(s.questions) ? s.questions : [];
      const answered = qs.filter((q) => q.answered).length;
      return {
        jobTitle: s.jobTitle,
        stage: s.stage || '模拟',
        finishedAt: s.finishedAt,
        answeredRate: qs.length ? answered / qs.length : 0,
      };
    });

  const stuckByCategoryMap = new Map<string, number>();
  const stuckQuestionMap = new Map<string, number>();
  for (const q of allQuestions) {
    if (!q.stuck) continue;
    const cat = q.category || '未分类';
    stuckByCategoryMap.set(cat, (stuckByCategoryMap.get(cat) || 0) + 1);
    const text = normalizeStuckText(q.note || q.question);
    if (text) stuckQuestionMap.set(text, (stuckQuestionMap.get(text) || 0) + 1);
  }
  const stuckByCategory = [...stuckByCategoryMap.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const frequentStuckQuestions = [...stuckQuestionMap.entries()]
    .map(([question, count]) => ({ question, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // 改进重点（规则化，可解释）：
  const suggestions: string[] = [];
  if (!list.length) {
    suggestions.push('还没有面试/模拟记录——先把每场面试的问答和卡壳点记进来，才能出复盘结论。');
    return {
      totalSessions: 0, totalQuestions: 0, answeredCount, answeredRate: 0,
      trend, stuckByCategory, frequentStuckQuestions, suggestions,
    };
  }
  // ① 按类别答清率找最弱项
  const byCat = new Map<string, { total: number; answered: number }>();
  for (const q of allQuestions) {
    const cat = q.category || '未分类';
    const agg = byCat.get(cat) || { total: 0, answered: 0 };
    agg.total += 1;
    if (q.answered) agg.answered += 1;
    byCat.set(cat, agg);
  }
  const weakest = [...byCat.entries()]
    .filter(([, v]) => v.total >= 2)
    .map(([category, v]) => ({ category, rate: v.answered / v.total, total: v.total }))
    .sort((a, b) => a.rate - b.rate)[0];
  if (weakest && weakest.rate < 1) {
    suggestions.push(`「${weakest.category}」类问题答清率最低（${Math.round(weakest.rate * 100)}%）——下月重点准备这类问题的量化口径与实例。`);
  }
  // ② 高频卡壳（≥2 次）优先解决
  const recurring = frequentStuckQuestions.filter((f) => f.count >= 2);
  if (recurring.length) {
    suggestions.push(`高频卡壳出现 ${recurring.length} 类（如「${recurring[0].question.slice(0, 40)}」共 ${recurring[0].count} 次）——先针对它们准备标准答案。`);
  }
  // ③ 趋势：末场比首场退步则提醒
  if (trend.length >= 2) {
    const first = trend[0].answeredRate;
    const last = trend[trend.length - 1].answeredRate;
    if (last < first) {
      suggestions.push(`最近一场答清率（${Math.round(last * 100)}%）低于最早一场（${Math.round(first * 100)}%）——检查是不是新岗位类型没覆盖到。`);
    } else if (last > first) {
      suggestions.push(`最近一场答清率（${Math.round(last * 100)}%）高于最早一场（${Math.round(first * 100)}%）——保持当前准备节奏。`);
    }
  }
  if (!suggestions.length) {
    suggestions.push('本阶段无明显卡壳聚集——继续保持逐场记录，复盘口径不要断。');
  }

  return {
    totalSessions: list.length,
    totalQuestions: allQuestions.length,
    answeredCount,
    answeredRate: allQuestions.length ? answeredCount / allQuestions.length : 0,
    trend,
    stuckByCategory,
    frequentStuckQuestions,
    suggestions,
  };
}
