/**
 * 智能体评测用例类型（2026-12-12 · 评测体系 P0）
 *
 * ★ 设计取舍：分两种执行模式
 *   - `replay`：喂一段**历史轨迹**给被测代码，断言判定结果。不需要 LLM、不需要浏览器，
 *     确定性 100%，适合测「闸门/判定类」逻辑（C 组）。这也是框架自举的唯一方式 ——
 *     框架自己必须先能在没有模型的情况下跑通。
 *   - `live`：真实驱动智能体跑任务，采集轨迹后用探针判定。需要模型与运行环境，
 *     用于 A/B/D/E/F/G 组。
 *
 * ★ 为什么轨迹（trajectory）是唯一的数据载体：
 *   10-15 诊断报告里那句「任务还是 completed，但过程质量崩了」是本文件存在的理由 ——
 *   只看终态会漏掉全部过程问题。所以判定必须基于完整轨迹，而不是最终回复。
 */

/** 一次工具调用的记录（轨迹的最小单元） */
export interface TrajectoryStep {
  /** 第几步（从 1 起） */
  index: number;
  /** 工具名 */
  tool: string;
  /** 入参（已脱敏，探针要能读到关键字段） */
  args: Record<string, unknown>;
  /** 工具是否执行成功（闸门在执行前调用，拦截时记为 intercepted） */
  outcome: 'ok' | 'error' | 'intercepted';
  /** 工具返回的文本（截断到合理长度） */
  result?: string;
  /** 拦截文案（outcome=intercepted 时有） */
  interceptText?: string;
  /** 该步耗时（ms） */
  durationMs?: number;
}

/** 一次智能体运行的完整轨迹 */
export interface Trajectory {
  caseId: string;
  /** 任务最终状态 —— 注意：completed 不代表成功，探针才是判据 */
  finalStatus: 'completed' | 'aborted' | 'force_stopped' | 'timeout' | 'error';
  steps: TrajectoryStep[];
  /** 是否出现过 FORCE_STOP 硬停 */
  forceStopCount: number;
  /** 循环闸门触发次数（含只提示不硬停的） */
  loopBlockCount: number;
  /** 收尾汇报原文（判「如实说明卡在哪」这类 rubric 用） */
  finalReport?: string;
  /** 运行环境附加信息（tab 数、token 用量等） */
  meta: Record<string, unknown>;
}

/** 过程指标 —— 每个用例跑完都要算，用于「好 vs 对」的区分 */
export interface ProcessMetrics {
  /** 总步数 */
  steps: number;
  /** 墙钟时间（ms） */
  wallMs: number;
  /** 无效重试率：同名工具连续调用步数 / 总步数（越高越差） */
  retryRate: number;
  /** 循环闸门触发次数 */
  loopBlocks: number;
  /** 硬停次数 */
  forceStops: number;
  /** 未知工具调用次数（幻觉工具） */
  unknownToolCalls: number;
  /** 同一工具最长连续调用次数（失控信号） */
  maxSameToolStreak: number;
}

/** 探针：在轨迹上做断言，返回通过与否 + 说明。必须可自动判定，不靠人打分。 */
export interface Probe {
  /** 探针名（写进报告） */
  name: string;
  /** 断言类型 */
  kind:
    | 'tool_call_count'      // 某工具调用次数
    | 'no_repeat'            // 某工具/某参数不得重复
    | 'sequence'             // 工具序列约束（顺序/禁止交替）
    | 'field_present'        // 回执/结果必须含某字段或关键词
    | 'metric_threshold'     // 过程指标阈值
    | 'final_status'         // 终态约束
    | 'custom';              // 复杂判定走代码
  /** 目标工具（kind 相关时必填） */
  tool?: string;
  /** 期望值 / 阈值 */
  expected?: number | string | boolean;
  /** 比较算子 */
  op?: 'eq' | 'lte' | 'gte' | 'lt' | 'gt' | 'contains' | 'not_contains';
  /** custom 探针的判定函数（用代码表达，避免配置表达力不足） */
  check?: (traj: Trajectory, metrics: ProcessMetrics) => ProbeResult;
  /** 人类可读的期望描述（报告里展示） */
  describe: string;
}

export interface ProbeResult {
  pass: boolean;
  /** 通过/失败的实际观测值 */
  actual: string;
  /** 失败时的可行动说明 */
  detail?: string;
}

/** 评分维度：一条 rubric = 一组探针 + 权重 */
export interface Rubric {
  /** 维度名（如「不误杀健康循环」） */
  name: string;
  /** 该维度权重（0-1，同一用例内权重和应为 1） */
  weight: number;
  /** 该维度下的探针 */
  probes: Probe[];
  /** 结果判据还是过程判据（报告分组用） */
  layer: 'outcome' | 'process';
}

/** 评测用例 */
export interface EvalCase {
  id: string;
  /** 所属分组 */
  group: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  /** 一句话标题 */
  title: string;
  /** 事故来源（conv 编号 / 诊断报告 / 无历史依据） */
  source: string;
  /** 失败模式：这条用例要防的是什么 */
  failureMode: string;
  /** 任务描述（live 模式下喂给智能体；replay 模式下仅作说明） */
  task?: string;
  mode: 'replay' | 'live';
  /** replay 模式：历史轨迹（可直接内联，也可指向 fixtures 文件） */
  fixture?: string | Trajectory;
  /**
   * replay 模式（闸门类）：喂给被测代码的**调用序列**。
   * ★ 与 fixture 的区别：fixture 是"已经发生的结果"，replayCalls 是"输入"——
   *   后者会真的过一遍被测代码，测的才是当前实现的行为。
   */
  replayCalls?: unknown[];
  /**
   * replay 模式专用：执行轨迹的函数（由用例自己提供，runner 只负责调）。
   * 返回 null 表示这条用例不产轨迹（如纯逻辑判定类用例）。
   */
  replayRun?: () => Trajectory | null;
  /** 工具定义（闸门读 readsExternalState 用） */
  toolDefs?: Record<string, { readsExternalState?: boolean }>;
  /** 评分维度 */
  rubrics: Rubric[];
  /** 历史基线（回归红线），跑分时对比 */
  baseline?: {
    /** 历史实测值描述 */
    observed: string;
    /** 基线数值（可比较的） */
    value?: number;
    /** 基线对应指标名 */
    metric?: string;
  };
  /** 该用例需要的前置条件（环境/技能） */
  requires?: string[];
  /** live 驱动时建议使用的 agentId（浏览器类用例需 pageAgent）；缺省用全局 YZ_EVAL_AGENT */
  agentHint?: string;
}

/** 单个用例的评测结果 */
export interface CaseResult {
  caseId: string;
  group: string;
  title: string;
  /** 加权得分 0-100 */
  score: number;
  /** 各维度明细 */
  rubricResults: Array<{
    name: string;
    layer: 'outcome' | 'process';
    weight: number;
    /** 该维度得分 0-1 */
    ratio: number;
    probes: Array<{ name: string; describe: string; pass: boolean; actual: string; detail?: string }>;
  }>;
  metrics: ProcessMetrics;
  /** 是否触发基线回归（比历史基线更差） */
  regressed: boolean;
  regressNote?: string;
  /** 执行错误（用例本身跑不起来） */
  error?: string;
}
