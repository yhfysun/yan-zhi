import { describe, expect, it } from 'vitest';
import { rankAgentCandidates, type RoutableAgent } from '../src/services/agent-router';

const agents: RoutableAgent[] = [
  {
    id: 'a_default_assistant', name: '日常办公助手',
    description: '文档、表格、邮件、会议纪要、通用办公',
    type: 'harness', agentKind: 'main', mode: 'office', isBuiltin: true,
  },
  {
    id: 'a_builtin_code_agent', name: '代码编写助手',
    description: '修改项目代码、修复 bug、运行测试、构建前端后端',
    type: 'harness', agentKind: 'main', mode: 'dev', isBuiltin: true,
  },
  {
    id: 'a_builtin_page_agent', name: '浏览器操作助手',
    description: '打开网页、搜索资料、操作浏览器页面',
    type: 'harness', agentKind: 'main', mode: 'dev', isBuiltin: true,
  },
  {
    id: 'a_builtin_learning_coach', name: '英语学习陪练',
    description: '英语口语、词汇复习、课程学习',
    type: 'harness', agentKind: 'main', mode: 'learning', isBuiltin: true,
  },
];

describe('智能体路由候选排序', () => {
  it('办公模式按用户问题跨领域选择代码专家', () => {
    const ranked = rankAgentCandidates(agents, '帮我修复前端项目的登录 bug 并跑测试', 'office');
    expect(ranked[0]?.id).toBe('a_builtin_code_agent');
  });

  it('专业模式优先本领域候选，不让办公助手抢任务', () => {
    const ranked = rankAgentCandidates(agents, '修复这个接口并跑测试', 'dev');
    expect(ranked[0]?.id).toBe('a_builtin_code_agent');
    expect(ranked.findIndex((item) => item.id === 'a_default_assistant'))
      .toBeGreaterThan(ranked.findIndex((item) => item.id === 'a_builtin_code_agent'));
  });

  it('浏览器任务能选到 pageAgent', () => {
    const ranked = rankAgentCandidates(agents, '打开网页搜索最新的官方文档', 'office');
    expect(ranked[0]?.id).toBe('a_builtin_page_agent');
  });

  it('最多返回 5 个候选且排除工作流/子智能体', () => {
    const ranked = rankAgentCandidates([
      ...agents,
      { id: 'wf', name: '流水线', description: '网页 代码', type: 'workflow', agentKind: 'main', mode: 'office', isBuiltin: true },
      { id: 'sub', name: '子体', description: '网页 代码', type: 'harness', agentKind: 'sub', mode: 'office', isBuiltin: true },
    ], '网页 代码', 'office', 5);
    expect(ranked.length).toBeLessThanOrEqual(5);
    expect(ranked.map((item) => item.id)).not.toContain('wf');
    expect(ranked.map((item) => item.id)).not.toContain('sub');
  });
});
