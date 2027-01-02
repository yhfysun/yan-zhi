// 子智能体右侧栏数据口径（2027-01-02，用户：「子智能体干了啥点击右侧栏也能看见」）
// 零依赖纯函数：从已组装的 MessageRound[] 收集 call_agent 子智能体条目，供右侧栏展示。
// ★ 性能契约：默认只给概览，步骤树按需加载；展开时渲染上限由 SUB_AGENT_PANEL_STEP_LIMIT 控制，
//   避免一次长任务 193 步 / 124KB 全量进 DOM 拖死渲染进程（见 SubAgentRoundView.vue 注释）。

import type { MessageRound, SubAgentRound } from '../composables/chat/message-rounds';

export const SUB_AGENT_PANEL_STEP_LIMIT = 12;

export interface SubAgentPanelTool {
  name: string;
  args: string;
  result?: string;
  isError?: boolean;
}

export interface SubAgentPanelStep {
  index: number;
  reasoning?: string;
  content?: string;
  tools: SubAgentPanelTool[];
}

export interface SubAgentPanelItem {
  toolCallId: string;
  subAgentId: string;
  name: string;
  depth: number;
  roundIndex: number;
  status: 'running' | 'done';
  stepCount: number;
  toolCallCount: number;
  reasoningCount: number;
  /** 下发任务详情：call_agent 工具调用的参数文本 */
  taskPrompt: string;
  steps: SubAgentPanelStep[];
  conclusion?: string;
  /** 一句话摘要，用于右侧栏列表 */
  summary: string;
  /** 失败/异常提示（工具结果里的错误） */
  errors: string[];
}

function toolNameOf(tc: any): string {
  if (!tc) return 'unknown';
  if (typeof tc.toolName === 'string') return tc.toolName;
  if (typeof tc.name === 'string') return tc.name;
  if (typeof tc.function?.name === 'string') return tc.function.name;
  return 'call_agent';
}

function toolArgsOf(tc: any): string {
  if (!tc) return '';
  const raw = tc.function?.arguments ?? tc.arguments ?? tc.args;
  if (raw == null) return '';
  if (typeof raw === 'string') return raw;
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return String(raw);
  }
}

function peek(s: string | undefined, max = 80): string {
  if (!s) return '';
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '…' : flat;
}

/**
 * 收集当前会话所有子智能体条目（按轮次顺序）。
 * @param rounds useChat().messageRounds
 * @param runningToolCallIds 正在执行的 call_agent id 集合（store.runningToolCallIds）
 */
export function collectSubAgentPanelItems(
  rounds: MessageRound[],
  runningToolCallIds?: ReadonlySet<string>,
): SubAgentPanelItem[] {
  const out: SubAgentPanelItem[] = [];
  const seen = new Set<string>();
  for (let ri = 0; ri < rounds.length; ri++) {
    const round = rounds[ri];
    for (const step of round.steps || []) {
      // 下发任务详情：找到触发这个子智能体的 call_agent 工具调用参数
      for (const tc of step.toolCalls || []) {
        const id = tc?.id;
        if (!id || seen.has(id)) continue;
        const sub: SubAgentRound | undefined = step.subAgentRounds?.find((r) => r.toolCallId === id);
        if (!sub) continue;
        seen.add(id);
        const subSteps: SubAgentPanelStep[] = (sub.steps || []).map((s, si) => ({
          index: si + 1,
          reasoning: s.reasoningContent,
          content: s.partialContent,
          tools: (s.toolCalls || []).map((t) => {
            const res = (s.toolResults || []).find((r) => r.callId === t?.id);
            return {
              name: toolNameOf(t),
              args: toolArgsOf(t),
              result: res?.content,
              isError: res?.isError,
            };
          }),
        }));
        const toolCallCount = subSteps.reduce((n, s) => n + s.tools.length, 0);
        const reasoningCount = subSteps.filter((s) => !!s.reasoning).length;
        const errors = subSteps.flatMap((s) => s.tools.filter((t) => t.isError).map((t) => `${t.name}: ${peek(t.result, 120)}`));
        const conclusion = sub.finalContent
          || [...subSteps].reverse().find((s) => s.content)?.content
          || '';
        const item: SubAgentPanelItem = {
          toolCallId: id,
          subAgentId: sub.subAgentId,
          name: sub.subAgentName || sub.subAgentId || '子智能体',
          depth: sub.depth || 1,
          roundIndex: ri + 1,
          status: runningToolCallIds?.has(id) ? 'running' : 'done',
          stepCount: subSteps.length,
          toolCallCount,
          reasoningCount,
          taskPrompt: toolArgsOf(tc),
          steps: subSteps,
          conclusion,
          summary: peek(conclusion) || peek(subSteps.find((s) => s.reasoning)?.reasoning) || `${toolCallCount} 次工具调用`,
          errors,
        };
        out.push(item);
      }
    }
  }
  return out;
}

/** 右侧栏列表摘要文案 */
export function formatSubAgentSummary(item: SubAgentPanelItem): string {
  const parts = [`${item.stepCount} 步`, `${item.toolCallCount} 次工具`];
  if (item.status === 'running') parts.unshift('执行中');
  return parts.join(' · ');
}
