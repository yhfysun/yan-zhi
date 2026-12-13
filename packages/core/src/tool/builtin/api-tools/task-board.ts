// 任务看板（议题层）智能体工具 —— 对应上游 Codex Taskboard 的 taskctl + manage-taskboard Skill。
//
// ★ 只声明 schema，真正的执行在 apps/server/src/mcp/api-tool-executor.ts（与其它 api_* 工具一致）。
// ★ 闸门不在这里：能不能认领、能不能置完成，由服务端 services/task-board.ts 硬拦，
//   schema 描述只是让模型知道规则，避免白跑一轮。
import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

const STATUS_ENUM = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'];
const PRIORITY_ENUM = ['low', 'medium', 'high', 'urgent'];

export function registerTaskBoardTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  m.set('task-board', [
    {
      name: 'api_board_issue_list',
      description:
        '列出任务看板上的议题（跨会话的项目层）。可按项目、状态、优先级、标签、关键词过滤。' +
        '先列表再决定读哪一条；不要凭编号猜内容。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: '看板项目 id；不传则列当前用户全部项目的议题' },
          status: { type: 'string', enum: STATUS_ENUM },
          priority: { type: 'string', enum: PRIORITY_ENUM },
          label: { type: 'string' },
          query: { type: 'string', description: '标题 / 描述 / 编号关键词' },
        },
      },
    },
    {
      name: 'api_board_issue_get',
      description:
        '读取一条议题的完整上下文：描述、评论（含验证记录）、关系（父议题 / 前置阻塞）与当前 version。' +
        '**动手前必须先读它**；评论里的新要求视为当前需求。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号（如 YZ-1）或 id' },
        },
        required: ['issue'],
      },
    },
    {
      name: 'api_board_issue_create',
      description:
        '在看板项目里新建一条议题（默认状态 todo 等待认领）。' +
        '只用于新的、值得跨会话追踪的持久需求；一次对话就能做完的琐事不要建单。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: '看板项目 id（用 api_board_issue_list 看不到项目时先问用户）' },
          title: { type: 'string' },
          description: { type: 'string', description: '需求与验收条件；写清"怎么算做完"' },
          status: { type: 'string', enum: ['backlog', 'todo', 'in_progress'] },
          priority: { type: 'string', enum: PRIORITY_ENUM },
          labels: { type: 'array', items: { type: 'string' } },
        },
        required: ['projectId', 'title'],
      },
    },
    {
      name: 'api_board_issue_claim',
      description:
        '认领一条「等待认领」的议题（todo → in_progress），并把当前会话绑定上去。' +
        '必须带 expectedVersion（api_board_issue_get 返回的 version）。' +
        '「待立项」不可认领、已被别的会话认领的不可抢占、前置议题未完成时不可认领。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          expectedVersion: { type: 'number', description: '必填：议题当前 version' },
          workspacePath: { type: 'string', description: '可选：本次执行的工作目录；缺省用会话工作目录' },
        },
        required: ['issue', 'expectedVersion'],
      },
    },
    {
      name: 'api_board_issue_move',
      description:
        '流转议题状态。写完验证记录后移到 in_review（等你确认）；做不下去移到 blocked；不再继续移到 canceled。' +
        '**不能置为 done** —— 完成只能由用户在看板页点「验收通过」。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string' },
          status: { type: 'string', enum: ['in_progress', 'in_review', 'blocked', 'canceled'] },
          expectedVersion: { type: 'number' },
        },
        required: ['issue', 'status', 'expectedVersion'],
      },
    },
    {
      name: 'api_board_issue_comment',
      description:
        '给议题加评论。kind=verification 用于写验证记录：改动、已验项、未验项、剩余风险（缺一不可，' +
        '只写一句"已验证"看不出到底验了什么）。kind=requirement 用于补充需求。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string' },
          kind: { type: 'string', enum: ['note', 'requirement', 'verification'] },
          body: { type: 'string' },
          changes: { type: 'string', description: 'verification：改了什么' },
          verified: { type: 'string', description: 'verification：实际验证了什么（带具体结果）' },
          unverified: { type: 'string', description: 'verification：还有哪些没验' },
          risks: { type: 'string', description: 'verification：剩余风险' },
        },
        required: ['issue', 'body'],
      },
    },
    {
      name: 'api_board_project_readme_get',
      description:
        '读取看板项目的 README（项目架构、约束与约定）。规划或执行复杂任务前必须先读。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
        },
        required: ['projectId'],
      },
    },
    {
      name: 'api_board_issue_bind_worktree',
      description:
        '为议题创建独立 Git worktree，并把分支与目录写回议题（之后在该 worktree 里干活，避免多任务互相覆盖）。' +
        '默认仓库取议题工作目录，分支名默认 board/<议题编号小写>。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          repo: { type: 'string', description: '仓库目录；缺省用议题工作目录' },
          branch: { type: 'string', description: '新分支名；缺省 board/<编号小写>' },
          base: { type: 'string', description: '基线分支；缺省当前 HEAD' },
          path: { type: 'string', description: 'worktree 目录；缺省仓库同级目录' },
          expectedVersion: { type: 'number' },
        },
        required: ['issue'],
      },
    },
    {
      name: 'api_board_issue_attach_file',
      description:
        '把当前会话的产物文件（conversation_file）挂到议题上，作为需求附件或交付物。' +
        'fileId 用会话文件列表里的 id。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string' },
          fileId: { type: 'string', description: '会话文件 id（conversation_file.id）' },
        },
        required: ['issue', 'fileId'],
      },
    },
  ]);
}
