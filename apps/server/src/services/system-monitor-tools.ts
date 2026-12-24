import { getToolRegistry, type BuiltInTool, type ToolContext } from '@yan-zhi/core';
import { getAuthMode, userIsSuperAdmin } from '../rbac.js';
import { getPressureRuntime, pressureThresholdsFromEnv } from './system-pressure.js';
import {
  listPressureHistory,
  type PressureHistoryRange,
} from './system-pressure-history.js';
import { listNearestProcessSnapshot } from './system-process-attribution.js';

export const SYSTEM_MONITOR_TOOL_NAMES = [
  'system_monitor_overview',
  'system_monitor_processes_at',
] as const;

const VALID_RANGES: PressureHistoryRange[] = ['15m', '1h', '6h', '24h', '7d'];

function result(data: unknown, isError = false) {
  return {
    content: [{
      type: 'text' as const,
      text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
    }],
    ...(isError ? { isError: true as const } : {}),
  };
}

function deniedReason(ctx?: ToolContext): string | null {
  if (ctx?.executionProfile === 'hosted_network') {
    return '电脑资源历史只在本机可用，网络版不提供宿主机进程数据。';
  }
  if (getAuthMode() !== 'multi') return null;
  const userId = String(ctx?.userId || '');
  return userId && userIsSuperAdmin(userId) ? null : '仅超级管理员可查询电脑资源历史。';
}

function parseTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = String(raw || '').trim();
  if (!text) return null;
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildTools(): BuiltInTool[] {
  return [
    {
      name: 'system_monitor_overview',
      description:
        '只读查询本机资源压力：当前 CPU/内存与保护状态、指定时间范围的峰值和异常事件。'
        + '用于回答“电脑昨天为什么卡”“什么时候开始变慢”；拿到异常时刻后再调用 system_monitor_processes_at。',
      inputSchema: {
        type: 'object',
        properties: {
          range: {
            type: 'string',
            enum: VALID_RANGES,
            description: '回看范围，默认 1h',
          },
        },
      },
      readsExternalState: true,
      execute: async (args, ctx) => {
        const denied = deniedReason(ctx);
        if (denied) return result(denied, true);
        try {
          const raw = String(args.range || '1h');
          const range = VALID_RANGES.includes(raw as PressureHistoryRange)
            ? raw as PressureHistoryRange
            : '1h';
          const runtime = getPressureRuntime();
          const history = listPressureHistory(range);
          return result({
            current: {
              level: runtime.level,
              cpuPct: Number(runtime.cpuPct.toFixed(2)),
              memoryUsedRatio: Number((1 - runtime.memFreeRatio).toFixed(4)),
              checkpointEveryStep: runtime.checkpointEveryStep,
              autoPauseActive: runtime.autoPauseActive,
              updatedAt: runtime.updatedAt,
            },
            thresholds: pressureThresholdsFromEnv(process.env),
            history: {
              range: history.range,
              from: history.from,
              to: history.to,
              bucketMs: history.bucketMs,
              retentionDays: history.retentionDays,
              stats: history.stats,
              events: history.events.slice(0, 30),
              pointCount: history.points.length,
            },
            hint: '要从某个时刻定位进程，把该事件的 sampledAt 传给 system_monitor_processes_at。',
          });
        } catch (e: any) {
          return result(`读取电脑资源历史失败：${e?.message || e}`, true);
        }
      },
    },
    {
      name: 'system_monitor_processes_at',
      description:
        '只读查询指定时刻附近记录的 Top 进程（CPU、内存、PID、名称）。'
        + '历史只保留少量最忙进程，不包含命令行、文件句柄、IP 或账号。',
      inputSchema: {
        type: 'object',
        properties: {
          at: {
            type: ['number', 'string'],
            description: 'Unix 毫秒时间戳或 ISO 时间，例如 2026-12-24T15:05:00+08:00',
          },
          windowSeconds: {
            type: 'number',
            description: '向前后查找进程快照的窗口，10~600 秒，默认 90 秒',
          },
        },
        required: ['at'],
      },
      readsExternalState: true,
      execute: async (args, ctx) => {
        const denied = deniedReason(ctx);
        if (denied) return result(denied, true);
        const at = parseTimestamp(args.at);
        if (at === null) return result('at 必须是有效的毫秒时间戳或 ISO 时间。', true);
        try {
          const seconds = Number(args.windowSeconds);
          const windowMs = (Number.isFinite(seconds) ? seconds : 90) * 1000;
          const found = listNearestProcessSnapshot(at, windowMs);
          if (!found) {
            return result({
              requestedAt: at,
              available: false,
              note: '该时间附近没有进程快照。后台正常时每分钟记一次基线，资源偏紧时最多每 10 秒记录一次。',
            });
          }
          return result({
            requestedAt: at,
            available: true,
            distanceMs: found.distanceMs,
            snapshot: found.snapshot,
            privacy: '仅含进程名称、PID、CPU 与内存；不含命令行、路径、句柄、网络地址或账号。',
          });
        } catch (e: any) {
          return result(`读取进程快照失败：${e?.message || e}`, true);
        }
      },
    },
  ];
}

export function registerSystemMonitorTools(): string[] {
  const registry = getToolRegistry();
  for (const name of SYSTEM_MONITOR_TOOL_NAMES) {
    if (registry.has(name)) registry.unregister(name);
  }
  const registered: string[] = [];
  for (const tool of buildTools()) {
    registry.register(tool);
    registered.push(tool.name);
  }
  return registered;
}
