/**
 * 任务边界隔离 —— 判断「新一轮任务是否属于同一任务线的续跑」的唯一口径。
 *
 * ★★★ 为什么需要（2027-01-01，P0-3，对齐 Codex thread 模型）：
 *   - 会话（conversation）= 一条 thread = 一条 append-only 历史；`llm_task` 只是执行实例
 *     （断点续跑 / 自动接力 / 目标批次），**不是**独立任务边界。
 *   - 同会话内用户再发消息 = Codex 的下一 turn：共享历史（追问不失忆），但**不得**把旧任务的
 *     计划当「接力棒」强塞给新问题 —— 否则新问题会被旧计划带着继续干（"新任务还接着旧任务干"）。
 *   - 只有真正意义上的「续跑」才继承旧计划：
 *       ① 执行实例本身是续跑（resume / 自动重放，`continuation: true`）
 *       ② 目标（goal）批次续跑（`goalId` 存在）
 *       ③ 用户本轮就是明确说「继续 / 接着做」（短指令，不是长段落里的"继续"字眼）
 *   - 另起新任务 = 新建会话（新 thread），天然隔离，不依赖这里。
 *
 * 纯逻辑模块（零依赖）→ 可直接单测，不拖 db / 服务启动。
 */

/** 用户消息是否为明确的「继续刚才的任务」指令（对齐"用户说继续时才按计划接力"）。
 *  ★ 必须是**纯续作指令**（整句只有"继续/接着做/继续刚才的任务/continue…"），
 *    不允许带额外要求 —— 「继续优化首页，顺便改登录页」是新要求，不是接力。 */
export function isContinuationIntent(text?: string | null): boolean {
  if (!text) return false;
  const t = String(text).trim();
  if (!t || t.length > 24) return false;
  return /^(继续|接着|接着做|继续做|接着干|继续干|往下做|往下干|接着来|继续来|continue|go on|resume)(刚才|之前|上一个|上个|前面)?(的)?(任务|工作|活儿|进度)?(吧|啊|呀|呢)?[\s,，。.!！~～…]*$/i.test(t);
}

export interface TaskPlanInheritInput {
  /** 执行实例显式标记的续跑（resume / 自动重放等） */
  continuation?: boolean | null;
  /** 目标批次续跑（同一 goal 的后续批次） */
  goalId?: string | null;
  /** 本轮用户消息 */
  userContent?: string | null;
}

/** 本轮任务是否继承旧任务计划（接力棒）。false = 新任务，计划不注入提示词。 */
export function shouldInheritTaskPlan(input: TaskPlanInheritInput): boolean {
  if (input.continuation) return true;
  if (input.goalId) return true;
  return isContinuationIntent(input.userContent);
}
