// Game Pilot · 智能体工具面
//
// 首发场景是游戏工作室「AI 试玩员」：智能体在编辑器里发起试玩、拿运行摘要与 QA 证据。
// 消费级桌面代玩不开放默认入口；这里所有工具都要求显式给出窗口与目标。
import type { PluginContext } from '@yan-zhi/core';
import { gamePilot } from './routes.js';
import type { CreateSessionInput } from './coordinator.js';
import type { ScriptedStep } from './adapters.js';
import { GamePilotError } from './session.js';

type McpResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function textResult(data: unknown, isError = false): McpResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) };
}

function errorResult(error: unknown): McpResult {
  if (error instanceof GamePilotError) {
    return textResult({
      error: { code: error.code, message: error.message, details: error.details, retryable: false },
    }, true);
  }
  return textResult({
    error: { code: 'INTERNAL', message: (error as Error)?.message ?? String(error), retryable: false },
  }, true);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function registerGamePilotTools(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'game_pilot_windows',
    description: '列出可绑定的可见窗口（Game Pilot 目标候选）',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      try {
        return textResult(await gamePilot.listWindows());
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_create',
    description: '创建 AI 试玩会话。首发用于游戏工作室自有模板/工程预览；必须给出本次目标',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: '本次试玩目标，例如「完成新手教程」' },
        mode: { type: 'string', enum: ['adaptive', 'instant'], description: '自适应思考 / 即时动作' },
        inference: { type: 'string', enum: ['mock', 'scripted', 'lumine-http'], description: '推理后端，缺省 scripted' },
        projectId: { type: 'string', description: '游戏工程 ID（写回 QA 证据用）' },
        revision: { type: 'number', description: '工程 revision，缺省取当前值' },
        lumine: {
          type: 'object',
          description: 'lumine-http 模式的推理端点',
          properties: {
            baseUrl: { type: 'string' },
            model: { type: 'string' },
            token: { type: 'string' },
          },
          required: ['baseUrl'],
        },
        script: { type: 'array', description: 'scripted 模式的确定性脚本步骤', items: { type: 'object' } },
      },
      required: ['goal'],
    },
    execute: async (args) => {
      try {
        const input: CreateSessionInput = {
          goal: String(args.goal || ''),
          mode: args.mode === 'instant' ? 'instant' : 'adaptive',
          inference: args.inference as CreateSessionInput['inference'],
          projectId: str(args.projectId),
          revision: typeof args.revision === 'number' ? args.revision : undefined,
          lumine: args.lumine as CreateSessionInput['lumine'],
          script: Array.isArray(args.script) ? (args.script as ScriptedStep[]) : undefined,
        };
        return textResult({ session: gamePilot.createSession(input) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_preflight',
    description: '运行前预检：绑定窗口、检查推理服务、实测本机采集开销并判断能否满足 200ms 预算',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        hwnd: { type: 'number', description: '目标窗口句柄（与 title 二选一，优先 hwnd）' },
        title: { type: 'string', description: '窗口标题子串，必须唯一命中' },
      },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        const report = await gamePilot.preflight(String(args.sessionId), {
          hwnd: typeof args.hwnd === 'number' ? args.hwnd : undefined,
          title: str(args.title),
        });
        return textResult({ report, session: gamePilot.getSession(String(args.sessionId)) }, !report.ok);
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_start',
    description: '启动试玩：5 秒倒计时后进入运行态。倒计时期间可用 game_pilot_stop 取消',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        return textResult({ session: await gamePilot.start(String(args.sessionId)) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_status',
    description: '读取会话状态与运行摘要（步数、延迟 P50/P95、焦点丢失、停止原因、证据 ID）',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      const session = gamePilot.getSession(String(args.sessionId));
      if (!session) return textResult({ error: { code: 'session-not-found', message: '会话不存在' } }, true);
      return textResult({ session });
    },
  });

  ctx.registerTool({
    name: 'game_pilot_pause',
    description: '暂停试玩：立即释放全部按键并冻结 AI 输入',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        return textResult({ session: await gamePilot.pause(String(args.sessionId)) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_takeover',
    description: '用户接管：释放全部按键并冻结 AI 输入，直到 game_pilot_return 归还',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        return textResult({ session: await gamePilot.takeover(String(args.sessionId)) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_return',
    description: '归还控制：接管结束后回到暂停态，由用户决定是否继续',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        return textResult({ session: await gamePilot.returnControl(String(args.sessionId)) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_stop',
    description: '停止试玩：释放按键、结束会话并写回运行记录与 QA 证据',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    execute: async (args) => {
      try {
        return textResult({ session: await gamePilot.stop(String(args.sessionId), 'user_stop') });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_pilot_panic',
    description: '全局急停：停止所有会话并释放全部按键（任何异常时的第一手段）',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      try {
        return textResult({ stopped: await gamePilot.panic() });
      } catch (error) {
        return errorResult(error);
      }
    },
  });
}
