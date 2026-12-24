// 系统信息路由 —— 把「跑在哪套数据上」暴露成可见信息。
//
// ★★★ 为什么需要（issues/双库数据隔离造成丢失误判-20260919.md 的真痛点）：
//   该 issue 原话：「真正的痛点是『不可见』，而不是『有两套』」。
//   实测现场：用户配好百炼平台、生成产物后切到打包版，看到的是**另一套库**
//   → 产生「我的数据丢了 / 平台没了」的错误判断，反复排查不存在的故障。
//   dev 与安装版各自独立库是**有意设计**（避免调试污染真实数据），所以不该改数据位置；
//   要解决的是「让用户知道当前跑在哪套数据上」——本接口就提供这个答案。
//
// ★ 与 db.ts 的关系：`dataDir` 是**唯一真相源**（db.ts 导出），这里只做只读转达，
//   不在本文件重算路径 —— 重算必然漂移（同一件事两个出口）。
import { Router, Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { dataDir, dbFilePath } from '../db.js';
import { getPressureRuntime, pressureThresholdsFromEnv } from '../services/system-pressure.js';
import {
  listPressureHistory, type PressureHistoryRange,
} from '../services/system-pressure-history.js';
import { listNearestProcessSnapshot } from '../services/system-process-attribution.js';
import { getTasksPausedByResourcePressure } from '../llm-task-manager.js';
import { getAuthMode, userIsSuperAdmin } from '../rbac.js';

const router = Router();
export const adminSystemRouter = Router();

function pressurePayload(options: { includeCheckpointDir?: boolean; userId?: string } = {}) {
  const runtime = getPressureRuntime();
  const sampleIntervalMs = (() => {
    const raw = Number(process.env.YZ_PRESSURE_SAMPLE_MS);
    return Number.isFinite(raw) ? Math.min(60_000, Math.max(1_000, Math.floor(raw))) : 3_000;
  })();
  return {
    level: runtime.level,
    memFreeRatio: runtime.memFreeRatio,
    memoryUsedRatio: Math.max(0, Math.min(1, 1 - runtime.memFreeRatio)),
    cpuPct: runtime.cpuPct,
    checkpointEveryStep: runtime.checkpointEveryStep,
    autoPauseActive: runtime.autoPauseActive,
    pauseAt: runtime.pauseAt,
    autoPausedTaskCount: getTasksPausedByResourcePressure(options.userId),
    thresholds: pressureThresholdsFromEnv(process.env),
    sampleIntervalMs,
    updatedAt: runtime.updatedAt,
    ...(options.includeCheckpointDir ? { checkpointDir: path.join(dataDir, 'task-snapshots') } : {}),
  };
}

/** 判断当前实例类型：dev（开发实例）还是 packaged（安装版）。 */
function instanceKind(): { kind: 'dev' | 'packaged' | 'unknown'; note: string } {
  // dev 编排器注入 YANZHI_DEV_INSTANCE=1（见 apps/desktop/instance.cjs）
  if (String(process.env.YANZHI_DEV_INSTANCE || '') === '1') {
    return { kind: 'dev', note: '开发实例（与安装版使用各自独立的数据目录，互不影响）' };
  }
  // 打包版由 main.cjs 注入 DATA_DIR 指向 userData/server-data
  const d = (process.env.DATA_DIR || '').replace(/\\/g, '/');
  if (d.includes('/server-data')) return { kind: 'packaged', note: '安装版' };
  if (d) return { kind: 'unknown', note: '自定义数据目录（由 DATA_DIR 指定）' };
  return { kind: 'unknown', note: '未显式指定 DATA_DIR（退回默认目录）' };
}

// GET /api/system/data-dir —— 当前数据目录（含库文件与体积，供「关于」页展示）
//
// ★ 为什么连体积一起给：用户排障时最常问的两个问题就是
//   「数据在哪」与「数据是不是这套」——路径 + 库体积能同时回答。
router.get('/data-dir', (_req: Request, res: Response) => {
  const dbFile = dbFilePath;
  let bytes = 0;
  let exists = false;
  try {
    exists = fs.existsSync(dbFile);
    if (exists) bytes = fs.statSync(dbFile).size;
  } catch { /* 读不到就报 0，不因此让接口失败 */ }

  const inst = instanceKind();
  res.json({
    data: {
      /** 数据目录绝对路径（复制给用户排障用） */
      dir: dataDir,
      /** 库文件绝对路径 */
      dbFile,
      dbExists: exists,
      dbBytes: bytes,
      /** dev / packaged / unknown —— 前端据此说明「你在跑哪套」 */
      instance: inst.kind,
      instanceNote: inst.note,
    },
  });
});

// GET /api/system/pressure —— 当前系统压力模式、阈值命中的最近一次采样、自动暂停任务数与检查点目录。
// 只读、仅本机访问；前端或运维脚本可据此展示“正在每步落盘 / 已自动暂停等待恢复”。
router.get('/pressure', (_req: Request, res: Response) => {
  res.json({ data: pressurePayload({ includeCheckpointDir: true }) });
});

// 管理员可见的电脑资源状态：允许远程/Web 超级管理员查看，但普通账号必须 403。
function canViewComputerStatus(req: Request): boolean {
  const singleUserMode = getAuthMode() !== 'multi';
  return singleUserMode || (!!req.user?.userId && userIsSuperAdmin(req.user.userId));
}

adminSystemRouter.get('/pressure', (req: Request, res: Response) => {
  if (!canViewComputerStatus(req)) {
    res.status(403).json({ error: '仅管理员可查看电脑资源状态', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  res.json({ data: pressurePayload() });
});

adminSystemRouter.get('/pressure/history', (req: Request, res: Response) => {
  if (!canViewComputerStatus(req)) {
    res.status(403).json({ error: '仅管理员可查看电脑资源状态', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  const requested = String(req.query.range || '1h');
  const valid: PressureHistoryRange[] = ['15m', '1h', '6h', '24h', '7d'];
  const range: PressureHistoryRange = valid.includes(requested as PressureHistoryRange)
    ? requested as PressureHistoryRange
    : '1h';
  res.json({
    data: {
      current: pressurePayload(),
      history: listPressureHistory(range),
    },
  });
});

// GET /api/system-admin/pressure/processes?at=<毫秒时间戳>&windowMs=<前后窗口>
// 返回所选时刻附近最近的一份 Top 进程快照；只含进程名、PID、CPU、内存。
adminSystemRouter.get('/pressure/processes', (req: Request, res: Response) => {
  if (!canViewComputerStatus(req)) {
    res.status(403).json({ error: '仅管理员可查看电脑资源状态', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  const at = Number(req.query.at);
  if (!Number.isFinite(at) || at <= 0) {
    res.status(400).json({ error: 'at 必须是有效的毫秒时间戳' });
    return;
  }
  const requestedWindow = Number(req.query.windowMs);
  const windowMs = Number.isFinite(requestedWindow) ? requestedWindow : 90_000;
  res.json({ data: listNearestProcessSnapshot(at, windowMs) });
});

export default router;
