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
  embeddedBoardProfileOf,
  planToolchainCommand,
  runToolchain,
  type EmbeddedBoardProfile,
  type ProcessResult,
  type ProcessRunner,
} from '@yan-zhi/shared';
import { dataDir } from '../../db.js';
import {
  EmbeddedStoreError,
  insertEmbeddedEvidence,
  insertEmbeddedOpLog,
  latestEmbeddedEvidence,
  listEmbeddedEvidence,
  listEmbeddedOpLogs,
} from '../../services/embedded-store.js';
import {
  closeAllBridges,
  closeBridge,
  listBridges,
  listSerialPorts,
  openBridge,
  readBridgeFrames,
  writeBridge,
} from './serial-bridge.js';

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
  });
  if (!out.ok) {
    const status = out.code === 'PORT_BUSY' ? 409 : out.code === 'SERIAL_UNAVAILABLE' ? 503 : out.code === 'OPEN_FAILED' ? 502 : 400;
    fail(res, status, out.code, out.message, 'hint' in out ? out.hint : undefined);
    return;
  }
  res.status(201).json({ ok: true, sessionId: out.session.id, kind: out.session.kind, label: out.session.label });
}

function listBoards() {
  return ['esp32-s3', 'arduino-uno', 'stc89c52'].map((id) => embeddedBoardProfileOf(id)).filter(Boolean).map((b) => ({
    id: b!.id,
    vendor: b!.vendor,
    chip: b!.chip,
    frameworks: b!.frameworks,
    defaultBaud: b!.defaultBaud,
    toolchain: b!.toolchain,
    connect: b!.connect,
    requirements: b!.requirements,
    docsUrl: b!.docsUrl,
    moduleSupport: b!.moduleSupport,
    manualFlash: planToolchainCommand(b!, 'flash', { port: 'COM1', buildDir: 'x', baud: 9600 }) && requiresManual(b!),
  }));
}

function requiresManual(profile: EmbeddedBoardProfile): boolean {
  return profile.toolchain === 'keil-c51';
}

/** 进程退出/测试收尾：释放全部串口会话。 */
export { closeAllBridges };
