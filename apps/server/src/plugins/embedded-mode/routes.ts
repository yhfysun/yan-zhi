/**
 * 嵌入式 P1/P2 后端协调器（挂载于 /api/plugin/embedded-mode）。
 *
 * 安全边界（方案 §九，逐条对应）：
 *   · 只执行板卡 profile 模板经 `planToolchainCommand` 白名单校验后的 argv（execFile，无 shell）；
 *   · project/buildDir 必须落在 <dataDir>/embedded/projects 内（防穿越）；
 *   · 烧录/擦除必须显式 confirm=true；keil-c51 类图形工具返回 manual-required；
 *   · 串口经 serial-bridge 协调：同端口单会话单写者，断线释放并留摘要；
 *   · 结果全部进 embedded_op_log；证据走 embedded-store（只有摘要入库）。
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  EMBEDDED_BOARD_PROFILES,
  embeddedBoardProfileOf,
  runToolchain,
  planErase,
  planCoreInstall,
  buildTroubleshootingContext,
  buildLearningReport,
  reportSummary,
  matchFaultCases,
  boardKnowledgeOf,
  BOARD_KNOWLEDGE,
  ADVANCED_MODULE_CONTENT,
  REAL_HARDWARE_EXPERIMENTS,
  scheduleLab,
  labUtilization,
  isValidLabDevice,
  type EmbeddedBoardProfile,
  type LabDevice,
  type ProcessResult,
  type ProcessRunner,
} from '@yan-zhi/shared';
import { dataDir } from '../../db.js';
import {
  EmbeddedStoreError,
  insertEmbeddedEvidence,
  insertEmbeddedOpLog,
  insertEmbeddedFlashAudit,
  listEmbeddedEvidence,
  listEmbeddedFlashAudit,
  latestEmbeddedEvidence,
  listEmbeddedOpLogs,
  upsertLabDevice,
  listLabDevices,
  getLabDevice,
  holdLabDevice,
  releaseLabDevice,
} from '../../services/embedded-store.js';
import {
  closeAllBridges,
  closeBridge,
  listBridges,
  listSerialPorts,
  openBridge,
  readBridgeFrames,
  writeBridge,
} from '../../services/serial-bridge.js';

const COMMAND_TIMEOUT_MS = 120_000;

/** 白名单 argv 的执行器：execFile 不经 shell；ENOENT 归一为 command not found。 */
const processRunner: ProcessRunner = (argv, opts) => new Promise<ProcessResult>((resolve) => {
  const timeoutMs = opts?.timeoutMs ?? COMMAND_TIMEOUT_MS;
  execFile(argv[0], argv.slice(1), { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      resolve({ code: 127, stdout: String(stdout ?? ''), stderr: `${argv[0]}: command not found` });
      return;
    }
    const killed = Boolean(error && 'killed' in error && (error as { killed?: boolean }).killed);
    const exitCode = typeof (error as { code?: unknown })?.code === 'number' ? (error as { code: number }).code : error ? 1 : 0;
    resolve({
      code: killed ? 124 : exitCode,
      stdout: String(stdout ?? '') + (killed ? `\n执行超时（>${timeoutMs}ms），已终止` : ''),
      stderr: String(stderr ?? ''),
    });
  });
});

function embeddedProjectsRoot(): string {
  return path.join(dataDir, 'embedded', 'projects');
}

/** 路径必须落在工程根内（先建根目录再比较，Windows 大小写不敏感）。 */
function containedProjectPath(value: string, kind: string): { ok: true; resolved: string } | { ok: false; message: string } {
  const input = String(value ?? '').trim();
  if (!input || input.length > 512 || /[\0\n\r]/.test(input)) {
    return { ok: false, message: `${kind} 非法（空或过长）` };
  }
  const root = path.resolve(embeddedProjectsRoot());
  const resolved = path.resolve(root, input);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, message: `${kind} 必须位于嵌入式工程目录内（embedded/projects 之下，禁止越界路径）` };
  }
  return { ok: true, resolved };
}

function userIdOf(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || 'guest');
}

function fail(res: Response, status: number, code: string, message: string, hint?: string): void {
  res.status(status).json({ error: { code, message, ...(hint ? { hint } : {}), retryable: false } });
}

function sendStoreError(res: Response, error: unknown): void {
  if (error instanceof EmbeddedStoreError) {
    fail(res, error.code === 'NOT_FOUND' ? 404 : 400, error.code, error.message);
    return;
  }
  fail(res, 500, 'INTERNAL', (error as Error)?.message || '内部错误');
}

function profileOf(req: Request, res: Response): EmbeddedBoardProfile | null {
  const profile = embeddedBoardProfileOf(String(req.body?.boardId ?? ''));
  if (!profile) {
    fail(res, 400, 'INVALID_INPUT', `未知板卡：${String(req.body?.boardId)}`, '可用板卡见 GET /boards');
    return null;
  }
  return profile;
}

/** 统一执行工具链动作并记操作日志（方案：编译/烧录输出必须进入项目证据）。 */
async function runAction(req: Request, res: Response, action: 'detect' | 'build' | 'flash') {
  const profile = profileOf(req, res);
  if (!profile) return;
  const userId = userIdOf(req);
  const vars: Record<string, string | number> = {
    port: String(req.body?.port ?? ''),
    baud: Number(req.body?.baud ?? profile.defaultBaud),
    buildDir: '',
    project: '',
    buildLog: '',
  };
  if (action !== 'detect') {
    const project = containedProjectPath(String(req.body?.project ?? ''), 'project');
    if (!project.ok) { fail(res, 400, 'INVALID_INPUT', project.message); return; }
    vars.project = project.resolved;
    const buildDirRaw = req.body?.buildDir ? String(req.body.buildDir) : path.join(path.basename(project.resolved), '.yzbuild');
    const buildDir = containedProjectPath(buildDirRaw, 'buildDir');
    if (!buildDir.ok) { fail(res, 400, 'INVALID_INPUT', buildDir.message); return; }
    vars.buildDir = buildDir.resolved;
    vars.buildLog = path.join(buildDir.resolved, 'build.log');
  }
  if (action === 'flash') {
    if (req.body?.confirm !== true) {
      fail(res, 400, 'CONFIRM_REQUIRED', '烧录/擦除必须显式确认（confirm=true）', '该操作会改写板卡闪存');
      return;
    }
    if (!vars.port) { fail(res, 400, 'INVALID_INPUT', '烧录缺少 port'); return; }
  }
  const outcome = await runToolchain(profile, action, vars, processRunner, { timeoutMs: COMMAND_TIMEOUT_MS });
  insertEmbeddedOpLog(userId, {
    boardId: profile.id,
    action,
    ok: outcome.ok,
    kind: outcome.kind,
    message: [outcome.message, outcome.hint].filter(Boolean).join('；'),
  });
  // §6.2 烧录是改写闪存的危险动作 → 独立审计（按用户隔离）。
  if (action === 'flash') {
    insertEmbeddedFlashAudit(userId, {
      boardId: profile.id, chip: profile.chip, action: 'flash', ok: outcome.ok,
      kind: outcome.kind, port: String(vars.port ?? ''), message: [outcome.message, outcome.hint].filter(Boolean).join('；'),
    });
  }
  res.status(outcome.ok ? 200 : 400).json({
    action,
    ok: outcome.ok,
    kind: outcome.kind,
    message: outcome.message,
    hint: outcome.hint,
    detail: outcome.detail,
    manualFlash: action === 'flash' ? outcome.kind === 'manual-required' : undefined,
  });
}

/** §6.2 全片擦除：显式确认 + 白名单命令 + 审计。esp-idf 走 idf.py erase；其余引导专用工具。 */
async function runErase(req: Request, res: Response): Promise<void> {
  const profile = profileOf(req, res);
  if (!profile) return;
  const userId = userIdOf(req);
  if (req.body?.confirm !== true) {
    fail(res, 400, 'CONFIRM_REQUIRED', '擦除必须显式确认（confirm=true）', '该操作会清空板卡闪存，不可逆');
    return;
  }
  const port = String(req.body?.port ?? '');
  const plan = planErase(profile, port ? { port } : {});
  if (plan.error || !plan.argv.length) {
    const kind = profile.toolchain === 'keil-c51' ? 'manual-required' : 'plan-error';
    insertEmbeddedOpLog(userId, { boardId: profile.id, action: 'monitor', ok: false, kind, message: plan.error ?? '擦除计划为空' });
    insertEmbeddedFlashAudit(userId, { boardId: profile.id, chip: profile.chip, action: 'erase', ok: false, kind, port, message: plan.error ?? '' });
    res.status(400).json({ action: 'erase', ok: false, kind, message: plan.error ?? '该板卡不支持安全擦除' });
    return;
  }
  const result = await processRunner(plan.argv, { timeoutMs: COMMAND_TIMEOUT_MS });
  const ok = result.code === 0;
  const message = (ok ? '擦除完成' : (result.stderr || result.stdout || `退出码 ${result.code}`)).slice(0, 400);
  insertEmbeddedOpLog(userId, { boardId: profile.id, action: 'monitor', ok, kind: ok ? 'success' : 'flash-failed', message });
  insertEmbeddedFlashAudit(userId, { boardId: profile.id, chip: profile.chip, action: 'erase', ok, kind: ok ? 'success' : 'flash-failed', port, message });
  res.status(ok ? 200 : 400).json({ action: 'erase', ok, message });
}

/** §2.3 arduino-cli core 安装引导：update-index → core install（可离线 --additional-urls），逐条白名单执行。 */
async function runCoreInstall(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const ref = String(req.body?.ref ?? '');
  const urls = Array.isArray(req.body?.additionalUrls) ? (req.body.additionalUrls as unknown[]).map(String) : [];
  const plan = planCoreInstall(ref, { additionalUrls: urls });
  if (plan.error) { fail(res, 400, 'INVALID_INPUT', plan.error); return; }
  const steps: Array<{ argv: readonly string[]; ok: boolean; code: number; digest: string }> = [];
  for (const step of plan.steps) {
    const r = await processRunner(step.argv, { timeoutMs: COMMAND_TIMEOUT_MS });
    steps.push({ argv: step.argv, ok: r.code === 0, code: r.code, digest: (r.stdout || r.stderr || `退出码 ${r.code}`).slice(0, 200) });
    if (r.code !== 0) break; // 第一步失败即停（不静默继续）
  }
  const ok = steps.length === plan.steps.length && steps.every((s) => s.ok);
  insertEmbeddedOpLog(userId, { boardId: ref.slice(0, 64), action: 'build', ok, kind: ok ? 'success' : 'toolchain-missing', message: `core install ${ref}` });
  res.status(ok ? 200 : 400).json({ ok, ref, steps });
}

export function createEmbeddedRouter(): Router {
  const router = Router();

  router.get('/status', (_req: Request, res: Response) => {
    res.json({
      ready: true,
      features: {
        toolchain: true,
        realSerial: true,
        tcpBridge: true,
        evidence: true,
        protocols: true,
      },
    });
  });

  /** 板卡目录（含模块支持矩阵）——UI 的板卡选择/教程映射数据源。 */
  router.get('/boards', (_req: Request, res: Response) => {
    res.json({ boards: listBoards() });
  });

  router.get('/ports', async (_req: Request, res: Response) => {
    const listing = await listSerialPorts();
    res.json(listing);
  });

  router.post('/toolchain/detect', (req: Request, res: Response) => void runAction(req, res, 'detect'));
  router.post('/toolchain/build', (req: Request, res: Response) => void runAction(req, res, 'build'));
  router.post('/toolchain/flash', (req: Request, res: Response) => void runAction(req, res, 'flash'));
  router.post('/toolchain/erase', (req: Request, res: Response) => void runErase(req, res));
  router.post('/toolchain/core-install', (req: Request, res: Response) => void runCoreInstall(req, res));

  // §6.2 审计查询（按当前用户隔离）。
  router.get('/audit/flash', (req: Request, res: Response) => {
    res.json({
      audit: listEmbeddedFlashAudit(userIdOf(req), {
        boardId: req.query.boardId ? String(req.query.boardId) : undefined,
        action: req.query.action === 'erase' ? 'erase' : req.query.action === 'flash' ? 'flash' : undefined,
      }),
    });
  });

  /** 监视 = 打开真实串口只读会话（写者仍是协调器；断开自动释放）。 */
  router.post('/monitor', (req: Request, res: Response) => void openSession(req, res, req.body?.baud));

  router.post('/serial/open', (req: Request, res: Response) => void openSession(req, res, req.body?.baud));

  router.get('/serial', (_req: Request, res: Response) => {
    res.json({ sessions: listBridges() });
  });

  router.post('/serial/:id/write', (req: Request, res: Response) => {
    const payload = String(req.body?.payload ?? '');
    const out = writeBridge(req.params.id, payload);
    if (!out.ok) {
      const status = out.code === 'NOT_FOUND' ? 404 : out.code === 'CLOSED' ? 410 : 400;
      fail(res, status, out.code, out.message, 'hint' in out ? out.hint : undefined);
      return;
    }
    res.json({ ok: true, seq: out.frame.seq });
  });

  router.get('/serial/:id/frames', (req: Request, res: Response) => {
    const since = Number(req.query.since ?? 0) || 0;
    const out = readBridgeFrames(req.params.id, since);
    if (!out.ok) {
      fail(res, out.code === 'NOT_FOUND' ? 404 : 410, out.code, out.message);
      return;
    }
    res.json({ frames: out.frames, closed: out.closed });
  });

  router.post('/serial/:id/close', async (req: Request, res: Response) => {
    const out = await closeBridge(req.params.id);
    if (!out.ok) {
      fail(res, out.code === 'NOT_FOUND' ? 404 : 400, out.code, out.message);
      return;
    }
    res.json({ ok: true, summary: out.summary });
  });

  // ── 证据 ──
  router.post('/evidence', (req: Request, res: Response) => {
    try {
      const id = insertEmbeddedEvidence(userIdOf(req), req.body?.evidence);
      res.status(201).json({ ok: true, id });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/evidence', (req: Request, res: Response) => {
    const list = listEmbeddedEvidence(userIdOf(req), {
      coursePackageId: req.query.coursePackageId ? String(req.query.coursePackageId) : undefined,
      lessonId: req.query.lessonId ? String(req.query.lessonId) : undefined,
      experimentId: req.query.experimentId ? String(req.query.experimentId) : undefined,
    });
    res.json({ evidence: list });
  });

  router.get('/evidence/latest', (req: Request, res: Response) => {
    const { coursePackageId, lessonId, experimentId } = req.query as Record<string, string>;
    if (!coursePackageId || !lessonId || !experimentId) {
      fail(res, 400, 'INVALID_INPUT', '缺少 coursePackageId/lessonId/experimentId');
      return;
    }
    const latest = latestEmbeddedEvidence(userIdOf(req), coursePackageId, lessonId, experimentId);
    res.json({ evidence: latest });
  });

  router.get('/ops', (req: Request, res: Response) => {
    res.json({ ops: listEmbeddedOpLogs(userIdOf(req), req.query.boardId ? String(req.query.boardId) : undefined) });
  });

  // ── §4.3 证据→学习报告/掌握度 ──
  router.get('/evidence/report', (req: Request, res: Response) => {
    const coursePackageId = String(req.query.coursePackageId || '嵌入式开发');
    const list = listEmbeddedEvidence(userIdOf(req), { coursePackageId });
    const report = buildLearningReport(coursePackageId, list);
    res.json({ report, summary: reportSummary(report) });
  });

  // ── §2.4 编译烧录证据 × AI 排障联动（脱敏上下文 + 故障案例） ──
  router.post('/troubleshoot', (req: Request, res: Response) => {
    const profile = profileOf(req, res);
    if (!profile) return;
    const ctx = buildTroubleshootingContext(profile, {
      action: String(req.body?.action ?? 'build'),
      ok: req.body?.ok === true,
      kind: String(req.body?.kind ?? 'unknown'),
      message: String(req.body?.message ?? ''),
    });
    res.json({ context: ctx, faultCases: matchFaultCases(ctx) });
  });

  // ── §5.3 板卡知识库 / 原理图视图 ──
  router.get('/knowledge', (_req: Request, res: Response) => {
    res.json({ knowledge: BOARD_KNOWLEDGE });
  });
  router.get('/knowledge/:boardId', (req: Request, res: Response) => {
    const k = boardKnowledgeOf(req.params.boardId);
    if (!k) { fail(res, 404, 'NOT_FOUND', `无板卡知识：${req.params.boardId}`); return; }
    res.json({ knowledge: k });
  });

  // ── §4.1 / §5.2 第 6–9 进阶主题 + 真机实验 ──
  router.get('/advanced', (_req: Request, res: Response) => {
    res.json({ modules: ADVANCED_MODULE_CONTENT, experiments: REAL_HARDWARE_EXPERIMENTS });
  });

  // ── §5.1 / §4.2 远程实验室调度（P3：仅调度，不含计费/身份） ──
  router.get('/lab', (_req: Request, res: Response) => {
    const devices = listLabDevices();
    res.json({ devices, utilization: labUtilization(devices, Date.now()) });
  });
  router.post('/lab/devices', (req: Request, res: Response) => {
    try {
      upsertLabDevice(req.body?.device as LabDevice);
      res.status(201).json({ ok: true });
    } catch (error) {
      sendStoreError(res, error);
    }
  });
  router.post('/lab/schedule', (req: Request, res: Response) => {
    const devices = listLabDevices();
    const decision = scheduleLab(devices, {
      userId: userIdOf(req),
      boardId: req.body?.boardId ? String(req.body.boardId) : undefined,
      durationMs: Number(req.body?.durationMs ?? 0),
      now: Date.now(),
    });
    if (!decision.ok || !decision.deviceId) {
      res.status(409).json({ ok: false, reason: decision.reason });
      return;
    }
    if (decision.startAt !== undefined && decision.startAt <= Date.now() && decision.waitMs === 0) {
      holdLabDevice(decision.deviceId, userIdOf(req), decision.releaseAt ?? Date.now());
    }
    res.json({ ...decision, endpoint: getLabDevice(decision.deviceId) });
  });
  router.post('/lab/:id/release', (req: Request, res: Response) => {
    if (!getLabDevice(req.params.id)) { fail(res, 404, 'NOT_FOUND', `无实验台：${req.params.id}`); return; }
    releaseLabDevice(req.params.id);
    res.json({ ok: true });
  });
  // 校验端点（登记前用），不落库
  router.post('/lab/validate', (req: Request, res: Response) => {
    res.json({ valid: isValidLabDevice({ host: String(req.body?.host ?? ''), tcpPort: Number(req.body?.tcpPort ?? 0) }) });
  });

  return router;
}

async function openSession(req: Request, res: Response, baud?: number) {
  const kind = String(req.body?.kind ?? 'serial') as 'serial' | 'tcp';
  const out = await openBridge({
    kind,
    port: req.body?.port ? String(req.body.port) : undefined,
    host: req.body?.host ? String(req.body.host) : undefined,
    tcpPort: req.body?.tcpPort ? Number(req.body.tcpPort) : undefined,
    baud: Number(baud ?? 0) || undefined,
    // §1.3 TCP 远程桥鉴权 + 加密 + 心跳（仅 tcp 生效，serial 忽略）
    token: req.body?.token ? String(req.body.token) : undefined,
    tls: req.body?.tls === true,
    heartbeatMs: Number(req.body?.heartbeatMs ?? 0) || undefined,
    reconnect: req.body?.reconnect === true,
  });
  if (!out.ok) {
    const status = out.code === 'PORT_BUSY' ? 409 : out.code === 'SERIAL_UNAVAILABLE' ? 503 : out.code === 'OPEN_FAILED' ? 502 : out.code === 'AUTH_FAILED' ? 401 : 400;
    fail(res, status, out.code, out.message, 'hint' in out ? out.hint : undefined);
    return;
  }
  res.status(201).json({ ok: true, sessionId: out.session.id, kind: out.session.kind, label: out.session.label });
}

function listBoards() {
  return EMBEDDED_BOARD_PROFILES.map((b) => ({
    id: b.id,
    vendor: b.vendor,
    chip: b.chip,
    frameworks: b.frameworks,
    defaultBaud: b.defaultBaud,
    toolchain: b.toolchain,
    connect: b.connect,
    requirements: b.requirements,
    docsUrl: b.docsUrl,
    moduleSupport: b.moduleSupport,
    manualFlash: requiresManual(b),
  }));
}

function requiresManual(profile: EmbeddedBoardProfile): boolean {
  return profile.toolchain === 'keil-c51';
}

/** 进程退出/测试收尾：释放全部串口会话。 */
export { closeAllBridges };
