// 任务看板（议题层）智能体工具 —— 跨会话的项目层：建单 → 认领 → 写验证记录 → 等确认 → 验收。
//
// ★ 只声明 schema，真正的执行在 apps/server/src/mcp/api-tool-executor.ts（与其它 api_* 一致）。
// ★ 闸门不在 schema 里：能不能认领、能不能流转由服务端 services/task-board.ts 硬拦，
//   这里的描述只是让模型知道规则，避免白跑一轮。
import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

const STATUS_ENUM = ['todo', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'];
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
          limit: { type: 'number', description: '最多返回多少条（默认 100，上限 200）' },
        },
      },
    },
    {
      name: 'api_board_issue_get',
      description:
        '读取一条议题的完整上下文：描述、评论（含验证记录）、关系（父议题 / 前置阻塞）、附件与当前 version。' +
        '**动手前必须先读它**；评论里的新要求视为当前需求。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号（如 YAN-3）或 id' },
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
          status: { type: 'string', enum: ['todo', 'in_progress'] },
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
        '前置议题未完成时不可认领；已被别的会话绑定的不可抢占。' +
        '认领后这条议题就归你负责，收尾时要写验证记录再移到 in_review。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          expectedVersion: { type: 'number', description: '可选：议题当前 version（防止覆盖别人的改动）' },
          workspacePath: { type: 'string', description: '可选：本次执行的工作目录；缺省用会话工作目录' },
        },
        required: ['issue'],
      },
    },
    {
      name: 'api_board_issue_move',
      description:
        '流转议题状态。写完验证记录后移到 in_review（等你确认）；做不下去移到 blocked；不再继续移到 canceled。' +
        '**不要自己把议题置成 done** —— 验收是用户在主界面点的。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          status: { type: 'string', enum: STATUS_ENUM },
          expectedVersion: { type: 'number', description: '可选：议题当前 version' },
        },
        required: ['issue', 'status'],
      },
    },
    {
      name: 'api_board_issue_comment',
      description:
        '给议题写评论。kind=verification 时必须带四段验证记录（改动 / 已验 / 未验 / 风险），' +
        '这是把议题推进到「等你确认」的前置条件；kind=requirement 用于补充需求；kind=note 是普通备注。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          kind: { type: 'string', enum: ['note', 'requirement', 'verification'] },
          body: { type: 'string', description: '正文（Markdown）' },
          verification: {
            type: 'object',
            description: 'kind=verification 时必填',
            properties: {
              changes: { type: 'string', description: '改动' },
              verified: { type: 'string', description: '已验项（带具体结果）' },
              unverified: { type: 'string', description: '未验项' },
              risks: { type: 'string', description: '剩余风险' },
            },
          },
        },
        required: ['issue', 'kind', 'body'],
      },
    },
    {
      name: 'api_board_project_readme_get',
      description: '读取看板项目的约定（readme）。规划议题前先读它，避免与项目约定冲突。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: '看板项目 id；不传则返回第一个项目' },
        },
      },
    },
    {
      name: 'api_board_issue_assign',
      description:
        '把议题分派给一个人或一批人（也可分给智能体）。受派人清单是整体替换，传空数组等于清空分派。' +
        '认领、转测试、打回都不需要先分派，但分派能让当事人收到站内信。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          assignees: {
            type: 'array',
            description: '受派人清单（整体替换）',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: '用户 id 或智能体 id' },
                kind: { type: 'string', enum: ['user', 'agent'] },
                name: { type: 'string' },
              },
              required: ['id', 'kind'],
            },
          },
          expectedVersion: { type: 'number', description: '可选：议题当前 version' },
        },
        required: ['issue', 'assignees'],
      },
    },
    {
      name: 'api_board_issue_review',
      description:
        '把做完的议题交给测试（处理中 → 等你确认），可同时指定测试人。' +
        '转测试会自动挂上项目审批模板里的审批环节；有未处理审批时用户无法验收。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          reviewer: {
            type: 'object',
            description: '测试人（可选）',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string', enum: ['user', 'agent'] },
              name: { type: 'string' },
            },
            required: ['id', 'kind'],
          },
          expectedVersion: { type: 'number' },
        },
        required: ['issue'],
      },
    },
    {
      name: 'api_board_issue_reject',
      description:
        '测试打回：把「等你确认」的议题退回处理中（in_progress），必须写清原因；' +
        '默认还会自动开一张 [Bug] 缺陷单派回给开发，便于追踪「哪个 bug 是哪条需求引出的」。',
      inputSchema: {
        type: 'object',
        properties: {
          issue: { type: 'string', description: '议题编号或 id' },
          reason: { type: 'string', description: '打回原因：看到什么、期望什么' },
          dev: {
            type: 'object',
            description: '打回给谁（可选，默认沿用当前受派人）',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string', enum: ['user', 'agent'] },
              name: { type: 'string' },
            },
            required: ['id', 'kind'],
          },
          createBug: { type: 'boolean', description: '是否同时生成缺陷单（默认 true）' },
          expectedVersion: { type: 'number' },
        },
        required: ['issue', 'reason'],
      },
    },
  ]);
}
