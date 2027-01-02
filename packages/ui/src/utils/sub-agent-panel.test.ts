import { describe, it, expect } from 'vitest';
import {
  collectSubAgentPanelItems,
  formatSubAgentSummary,
  SUB_AGENT_PANEL_STEP_LIMIT,
} from './sub-agent-panel';
import type { MessageRound } from '../composables/chat/message-rounds';

function makeRounds(): MessageRound[] {
  return [
    {
      user: null,
      steps: [
        {
          toolCalls: [{
            id: 'call-1',
            function: {
              name: 'call_agent',
              arguments: JSON.stringify({ agentName: 'general-purpose-2', task: '把页头替换为 PageHeader' }),
            },
          }],
          toolResults: [],
          subAgentRounds: [{
            toolCallId: 'call-1',
            subAgentId: 'a_general_purpose_2',
            subAgentName: 'general-purpose-2',
            depth: 1,
            steps: [
              {
                reasoningContent: '先读 OfficeWorkbench.vue',
                toolCalls: [{ id: 'c1', function: { name: 'read_file', arguments: '{"path":"OfficeWorkbench.vue"}' } }],
                toolResults: [{ callId: 'c1', content: '读取成功', isError: false }],
              },
              {
                partialContent: '任务完成。改动文件 2 个，功能与交互不变。',
                toolCalls: [{ id: 'c2', function: { name: 'edit_file', arguments: '{}' } }],
                toolResults: [{ callId: 'c2', content: '写入失败：路径不存在', isError: true }],
              },
            ],
            finalContent: '任务完成。改动文件 2 个，功能与交互不变。',
          }],
        },
      ],
      allToolCalls: [],
      finalContent: null,
    } as unknown as MessageRound,
  ];
}

describe('sub-agent-panel 纯函数', () => {
  it('收集子智能体条目并提取下发任务、步骤、结论与异常', () => {
    const items = collectSubAgentPanelItems(makeRounds());
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item.toolCallId).toBe('call-1');
    expect(item.name).toBe('general-purpose-2');
    expect(item.status).toBe('done');
    expect(item.taskPrompt).toContain('把页头替换为 PageHeader');
    expect(item.stepCount).toBe(2);
    expect(item.toolCallCount).toBe(2);
    expect(item.reasoningCount).toBe(1);
    expect(item.conclusion).toContain('改动文件 2 个');
    expect(item.summary).toContain('改动文件 2 个');
    expect(item.errors).toHaveLength(1);
    expect(item.errors[0]).toContain('路径不存在');
  });

  it('runningToolCallIds 决定执行中状态', () => {
    const items = collectSubAgentPanelItems(makeRounds(), new Set(['call-1']));
    expect(items[0].status).toBe('running');
    expect(formatSubAgentSummary(items[0])).toContain('执行中');
  });

  it('无子智能体时返回空数组', () => {
    expect(collectSubAgentPanelItems([])).toEqual([]);
  });

  it('步骤数量不得超过渲染上限常量', () => {
    expect(SUB_AGENT_PANEL_STEP_LIMIT).toBeGreaterThan(0);
    expect(SUB_AGENT_PANEL_STEP_LIMIT).toBeLessThan(50);
  });
});
