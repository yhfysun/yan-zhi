import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import crypto from 'node:crypto';
import { authMiddleware, getAuthMode } from '../auth.js';
import { aclExistsSql } from '../services/resource-acl.js';
import { db } from '../db.js';
import { getToolRegistry, getApiToolRegistry } from '@yan-zhi/core';
import { toolExecutionSide } from '@yan-zhi/shared';
import { createLogger } from '../services/logger.js';
import { normalizePermissionMode, checkToolPermission, filterToolsByPermission } from '../tool-permission.js';
import { ensureHostedWorkspaceRoot, isHostedNetworkProfile } from '../execution-profile.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { OcrBusyError, OcrInputTooLargeError, runOcr } from '../services/ocr.js';
import { loadModelRow } from '../services/model-row.js';
import { chatViaRow } from '../services/llm-call.js';
import { userIsSuperAdmin } from '../rbac.js';
import {
  desktopDeviceCapabilities,
  desktopDeviceConnectionId,
  desktopWorkspaceRoot,
} from '../plugins/desktop-capability.js';
import { deviceBridgeRequirements, runWithDeviceExecution } from '../services/device-execution.js';
import { fetchOutbound, readResponseBytesLimited } from '../services/outbound-url.js';

const logger = createLogger('tools');

const router = Router();
router.use(authMiddleware);

function canPublishOfficial(userId: string): boolean {
  return getAuthMode() === 'guest' || userIsSuperAdmin(userId);
}

// GET /api/tools
router.get('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  // 可见 = 自己的 ∪ ACL 授权；商城共享条目需拉取为本地副本
  const rows = db.prepare(`SELECT * FROM custom_tool WHERE user_id = ? OR ${aclExistsSql('tool', 'custom_tool.id')}
    ORDER BY created_at DESC`).all(userId, userId, userId, userId);
  res.json({ data: rows.map((r: any) => ({ ...r, shared: !!(r.is_public && r.user_id !== userId) })) });
});

// POST /api/tools
router.post('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, description, category, inputSchema, outputSchema, runtime, entry, code, dependencies, timeout, env } = req.body || {};
  if (req.body?.isPublic && !canPublishOfficial(userId)) {
    res.status(403).json({ error: '官方默认工具商城只有超级管理员可以维护', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  if (!name || !inputSchema || !code || !entry) {
    res.status(400).json({ error: 'name, inputSchema, code, entry 为必填项' }); return;
  }
  // 工具名合法性校验（A6）：仅允许字母/数字/下划线/连字符，长度 1-64；禁止保留前缀
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) {
    res.status(400).json({ error: '工具名只能包含字母、数字、下划线、连字符，长度 1-64' }); return;
  }
  if (name.startsWith('mcp_') || name.startsWith('custom_')) {
    res.status(400).json({ error: '工具名不能以 mcp_ 或 custom_ 开头（保留前缀）' }); return;
  }
  const existing = db.prepare('SELECT id FROM custom_tool WHERE name = ? AND user_id = ?').get(name, userId);
  if (existing) { res.status(409).json({ error: `工具 "${name}" 已存在` }); return; }

  const id = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO custom_tool (id, user_id, name, description, category, input_schema_json, output_schema_json,
     runtime, entry, code, dependencies_json, timeout, env_json, enabled, source, is_public, updated_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,'local',?,?,?)`,
  ).run(id, userId, name, description || null, category || '其他', JSON.stringify(inputSchema),
    outputSchema ? JSON.stringify(outputSchema) : null, runtime || 'node', entry, code,
    dependencies ? JSON.stringify(dependencies) : null, timeout || 30000,
    env ? JSON.stringify(env) : null, req.body.isPublic ? 1 : 0, now, now);
  const row = db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(id);
  res.json({ data: row });
});

// PATCH /api/tools/:id
router.patch('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const tid = req.params.id;
  const existing = db.prepare('SELECT * FROM custom_tool WHERE id = ? AND user_id = ?').get(tid, userId) as any;
  if (!existing) { res.status(404).json({ error: '工具不存在' }); return; }
  const sets: string[] = []; const vals: any[] = [];
  if (req.body.name !== undefined) { sets.push('name = ?'); vals.push(req.body.name); }
  if (req.body.description !== undefined) { sets.push('description = ?'); vals.push(req.body.description); }
  if (req.body.code !== undefined) { sets.push('code = ?'); vals.push(req.body.code); }
  if (req.body.entry !== undefined) { sets.push('entry = ?'); vals.push(req.body.entry); }
  if (req.body.inputSchema !== undefined) { sets.push('input_schema_json = ?'); vals.push(JSON.stringify(req.body.inputSchema)); }
  if (req.body.enabled !== undefined) { sets.push('enabled = ?'); vals.push(req.body.enabled ? 1 : 0); }
  if (req.body.timeout !== undefined) { sets.push('timeout = ?'); vals.push(req.body.timeout); }
  if (req.body.dependencies !== undefined) { sets.push('dependencies_json = ?'); vals.push(JSON.stringify(req.body.dependencies)); }
  // 官方默认商城只有超级管理员可以写入。
  if (req.body.isPublic !== undefined) {
    if (req.body.isPublic && !canPublishOfficial(userId)) {
      res.status(403).json({ error: '官方默认工具商城只有超级管理员可以维护', code: 'SUPER_ADMIN_REQUIRED' });
      return;
    }
    sets.push('is_public = ?'); vals.push(req.body.isPublic ? 1 : 0);
  }
  if (req.body.category !== undefined) { sets.push('category = ?'); vals.push(req.body.category || '其他'); }
  sets.push('updated_at = ?'); vals.push(Date.now());
  if (sets.length === 0) { res.json({ data: existing }); return; }
  vals.push(tid);
  db.prepare(`UPDATE custom_tool SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  res.json({ data: db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(tid) });
});

// DELETE /api/tools/:id
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const tid = req.params.id;
  if (!db.prepare('SELECT id FROM custom_tool WHERE id = ? AND user_id = ?').get(tid, userId)) {
    res.status(404).json({ error: '工具不存在' }); return;
  }
  db.prepare('DELETE FROM custom_tool WHERE id = ?').run(tid);
  res.json({ ok: true });
});

// POST /api/tools/builtin/execute — 试运行内置工具（按 name 执行 registry 中的实现）
// 注意：必须定义在 POST /:id/execute 之前，否则 "builtin" 会被当作 :id 匹配
// body: { name: string, args?: object }
// api_ 前缀工具走 api-tool-executor；其余走 ToolRegistry.execute；统一 60s 超时上限防挂死
const BUILTIN_EXEC_TIMEOUT_MS = 60000;
const DEVICE_APPROVAL_TTL_MS = 2 * 60_000;
const DEVICE_APPROVAL_MAX = 500;
interface DeviceApproval {
  userId: string;
  fingerprint: string;
  expiresAt: number;
}
const deviceApprovals = new Map<string, DeviceApproval>();

function deviceApprovalFingerprint(userId: string, name: string, args: Record<string, unknown>): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ userId, name, args }))
    .digest('hex');
}

function pruneDeviceApprovals(now = Date.now()): void {
  for (const [token, approval] of deviceApprovals) {
    if (approval.expiresAt <= now) deviceApprovals.delete(token);
  }
  while (deviceApprovals.size > DEVICE_APPROVAL_MAX) {
    const oldest = deviceApprovals.keys().next().value;
    if (!oldest) break;
    deviceApprovals.delete(oldest);
  }
}

function consumeDeviceApproval(
  token: unknown,
  userId: string,
  fingerprint: string,
): boolean {
  const key = String(token || '').trim();
  if (!key) return false;
  pruneDeviceApprovals();
  const approval = deviceApprovals.get(key);
  if (!approval) return false;
  if (approval.userId !== userId || approval.fingerprint !== fingerprint) return false;
  if (approval.expiresAt <= Date.now()) {
    deviceApprovals.delete(key);
    return false;
  }
  deviceApprovals.delete(key);
  return true;
}

// POST /api/tools/builtin/authorize — 为网络版本机壳写/执行工具签发一次性审批票据。
// 只能在登录用户明确确认后调用；票据绑定用户、工具名与参数摘要，2 分钟过期、消费即作废。
router.post('/builtin/authorize', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const name = typeof req.body?.name === 'string' ? req.body.name : '';
  if (!name) { res.status(400).json({ error: 'name 为必填项' }); return; }
  const rawArgs = req.body?.args;
  const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs))
    ? rawArgs as Record<string, unknown>
    : {};
  const executionProfile = requestExecutionProfile(req);
  if (!isHostedNetworkProfile(executionProfile)) {
    res.json({ data: { required: false } });
    return;
  }
  const deviceCapabilities = desktopDeviceCapabilities(userId);
  const requirements = deviceBridgeRequirements(name);
  const bridgeReady = requirements.length > 0
    && requirements.every((cap) => deviceCapabilities[cap]);
  const verdict = checkToolPermission('readonly', name, executionProfile, { deviceCapabilities });
  if (!verdict.needsAuthorization || !bridgeReady) {
    res.status(403).json({
      error: verdict.reason || `工具「${name}」不在当前设备授权范围内`,
      code: 'HOSTED_DEVICE_EXECUTION_FORBIDDEN',
    });
    return;
  }
  pruneDeviceApprovals();
  const token = crypto.randomUUID();
  const expiresAt = Date.now() + DEVICE_APPROVAL_TTL_MS;
  deviceApprovals.set(token, {
    userId,
    fingerprint: deviceApprovalFingerprint(userId, name, args),
    expiresAt,
  });
  res.json({ data: { required: true, approvalToken: token, expiresAt } });
});

router.post('/builtin/execute', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const name = typeof req.body?.name === 'string' ? req.body.name : '';
  if (!name) { res.status(400).json({ error: 'name 为必填项' }); return; }
  const rawArgs = req.body?.args;
  const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) ? rawArgs as Record<string, unknown> : {};
  const headerConvId = req.headers['x-yz-conversation-id'];
  const conversationId = String(
    (Array.isArray(headerConvId) ? headerConvId[0] : headerConvId)
      || req.body?.conversationId
      || '',
  ).trim() || null;
  const executionProfile = requestExecutionProfile(req);
  const deviceCapabilities = desktopDeviceCapabilities(userId);
  const hosted = isHostedNetworkProfile(executionProfile);
  const bridgeRequirements = deviceBridgeRequirements(name);
  const bridgeReady = hosted && bridgeRequirements.length > 0
    && bridgeRequirements.every((cap) => deviceCapabilities[cap]);
  // ★ 权限模式判定（2026-10-17）：本端点此前**完全不判 permissionMode** ——
  //   只读会话也能借它跑 file_write / cmd_exec 这类写工具，等于在权限体系上开了个侧门。
  //   · 缺省 `'all'`：保持既有语义不变（这里是"UI 试跑"＝用户自己点按钮触发，
  //     见下方 path-guard 段落的既有口径），不给现有调用方造成行为回归；
  //   · **命令中枢**那条路会显式带上会话的权限模式，于是读写判定跟会话一致。
  const permVerdict = checkToolPermission(
    normalizePermissionMode(req.body?.permissionMode, executionProfile),
    name,
    executionProfile,
    { deviceCapabilities },
  );
  if (!permVerdict.allowed) {
    const needsHostedApproval = hosted && permVerdict.needsAuthorization && bridgeReady;
    if (needsHostedApproval) {
      const fingerprint = deviceApprovalFingerprint(userId, name, args);
      if (!consumeDeviceApproval(req.body?.approvalToken, userId, fingerprint)) {
        res.status(428).json({
          error: `工具 \`${name}\` 将在绑定的本机壳执行，需要先由当前用户明确确认。`,
          code: 'HOSTED_DEVICE_AUTHORIZATION_REQUIRED',
          data: { name, authorizationEndpoint: '/api/tools/builtin/authorize' },
        });
        return;
      }
    } else {
      res.status(403).json({ error: permVerdict.reason || `当前权限模式不允许执行工具「${name}」` });
      return;
    }
  }
  try {
    const { serverState } = await import('../state.js');
    const effectiveWorkspaceDir = bridgeReady
      ? (desktopWorkspaceRoot(userId) || ensureHostedWorkspaceRoot(userId))
      : hosted
        ? ensureHostedWorkspaceRoot(userId)
      : (serverState.workspaceDir || undefined);
    const bridgeContext = bridgeReady ? {
      userId,
      conversationId: conversationId || undefined,
      deviceId: desktopDeviceConnectionId(userId) || undefined,
      workspaceDir: effectiveWorkspaceDir,
      capabilities: deviceCapabilities,
    } : null;
    let result: unknown;
    // ★ 判定用 isApiExecutableTool 而不是 startsWith('api_')：media_compose / media_install_ffmpeg
    //   不带 api_ 前缀却由 executeApiTool 实现，只判前缀会让「试运行」直接报工具不存在。
    const { executeApiTool, isApiExecutableTool } = await import('../mcp/api-tool-executor.js');
    if (isApiExecutableTool(name)) {
      // 数据查询类 API 工具（api_ontology_* / api_data_* 等）走后端 api 执行通道
      const runApi = () => executeApiTool(
        name,
        args,
        userId,
        undefined,
        undefined,
        conversationId || undefined,
        effectiveWorkspaceDir,
        executionProfile,
      );
      result = bridgeContext ? await runWithDeviceExecution(bridgeContext, runApi) : await runApi();
    } else {
      const registry = getToolRegistry();
      if (!registry.has(name)) { res.status(404).json({ error: `内置工具 "${name}" 不存在` }); return; }
      let timer: any;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`执行超时（${BUILTIN_EXEC_TIMEOUT_MS / 1000}s 上限）`)), BUILTIN_EXEC_TIMEOUT_MS);
        timer?.unref?.();
      });
      // ★ 必须传 ToolContext.workspaceDir（2026-09-30）：否则工具里的**相对路径**解析到进程 cwd，
//   而不是用户的工作目录（实测 `02-work` 一律 directory not found）。
      const browserContext = name.startsWith('browser_')
        ? await import('@yan-zhi/core')
        : null;
      if (browserContext) {
        browserContext.setBrowserToolConversationId(conversationId);
        browserContext.setBrowserToolWorkspaceDir(effectiveWorkspaceDir || null);
      }
      // ★ 工作区 / `.git` 完整性护栏（2027-01-01）：命令类工具命中即 403 硬拒绝，
      //   用户主动试跑也不放行（删 .git / 删工作区根不可逆；UI 试跑不是这类动作的授权入口）。
      {
        const { COMMAND_TOOLS } = await import('../services/path-guard.js');
        if (COMMAND_TOOLS.has(name)) {
          const { checkWorktreeDestruction, commandScanText, worktreeBlockedMessage } = await import('../services/worktree-guard.js');
          const cmdArgs = (args as Record<string, unknown>) || {};
          const hit = checkWorktreeDestruction(commandScanText(cmdArgs), {
            workspaceDir: effectiveWorkspaceDir || null,
            cwd: typeof cmdArgs.cwd === 'string' ? cmdArgs.cwd : null,
          });
          if (hit) {
            res.status(403).json({ error: worktreeBlockedMessage(name, hit), code: 'WORKTREE_PROTECTED' });
            return;
          }
        }
      }
      // ★ 工作目录边界守卫（2026-10-01）：本入口是「UI 试跑」——**用户自己点按钮触发**，
      //   已经是一次显式授权（他就是要跑这个工具），所以越界**直接放行**，只记审计不弹窗。
      //   ★ 与另两个入口（ReAct 主链路弹窗 / 工作流 fail-safe 拒绝）共用同一份判定。
      if (!bridgeContext) {
        const { checkPathAccess, allowedRootsFor } = await import('../services/path-guard.js');
        const verdict = checkPathAccess({
          toolName: name,
          args: (args as Record<string, unknown>) || {},
          workspaceDir: effectiveWorkspaceDir || null,
          allowedRoots: allowedRootsFor(effectiveWorkspaceDir || null, conversationId, executionProfile),
          executionProfile,
        });
        if (verdict.kind === 'deny') {
          res.status(403).json({
            error: `${verdict.reason}：${verdict.items.map((i) => i.rawPath || i.toolName).join(', ')}`,
            code: 'GIT_WRITE_DENIED',
          });
          return;
        }
        if (verdict.kind === 'need-auth') {
          if (verdict.hostedHardDeny) {
            res.status(403).json({
              error: `网络版禁止访问后端宿主机路径：${verdict.items.map((i) => i.rawPath || i.toolName).join(', ')}`,
              code: 'HOSTED_HOST_PATH_DENIED',
            });
            return;
          }
          logger.warn(`[path-guard] UI试跑放行(用户主动触发) tool=${name} items=${verdict.items.map((i) => i.rawPath).join(' | ')}`);
        }
      }
      try {
        const run = () => registry.execute(name, args, {
            workspaceDir: effectiveWorkspaceDir,
            executionProfile,
            ...(conversationId ? { conversationId } : {}),
          });
        result = await Promise.race([
          bridgeContext ? runWithDeviceExecution(bridgeContext, run) : run(),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
        if (browserContext) {
          browserContext.setBrowserToolConversationId(null);
          browserContext.setBrowserToolWorkspaceDir(null);
        }
      }
    }
    res.json({ data: result });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || '内置工具执行失败' });
  }
});

// GET /api/tools/builtin/commands — 可"命令化"的**只读**内置工具清单（命令中枢用，2026-10-17）
// ★ 为什么由服务端给而不是前端写死清单：读写判定只有服务端有（WRITE_TOOLS 在 tool-permission.ts），
//   前端再维护一份必然漂移，而漂移的后果是"只读的命令跑出了写工具"。这里过一遍
//   `checkToolPermission('readonly', ...)`，前端拿到的每一条都保证只读。
// ★ 必须定义在 GET /:id 之类的动态路由之前（与 /builtin/execute 同一理由）。
router.get('/builtin/commands', async (req: Request, res: Response) => {
  const { readOnlyBuiltinCommands } = await import('../builtin-command-tools.js');
  const executionProfile = requestExecutionProfile(req);
  const deviceCapabilities = desktopDeviceCapabilities(req.user!.userId);
  res.json({ data: readOnlyBuiltinCommands(executionProfile, { deviceCapabilities }) });
});

// POST /api/tools/:id/execute — 执行自定义工具（服务端 node:vm 沙箱）
router.post('/:id/execute', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const tid = req.params.id;
  const executionProfile = requestExecutionProfile(req);
  if (isHostedNetworkProfile(executionProfile)) {
    res.status(403).json({
      error: '网络版禁止在 Web 后端宿主机执行自定义工具；请在隔离执行服务或绑定本机壳执行',
      code: 'HOSTED_CUSTOM_TOOL_DISABLED',
    });
    return;
  }
  // 共享工具对全部用户可执行（"用"是共享的核心语义）
  const t = db.prepare(`SELECT * FROM custom_tool WHERE id = ? AND (user_id = ? OR is_public = 1 OR ${aclExistsSql('tool', 'custom_tool.id')})`)
    .get(tid, userId, userId, userId, userId) as any;
  if (!t) { res.status(404).json({ error: '工具不存在' }); return; }
  if (!t.enabled) { res.status(400).json({ error: '工具未启用' }); return; }
  const args = (req.body && req.body.args) || {};
  try {
    // ★ 走 services/tool-deps 的统一入口（含依赖按需安装）。
    //   此前这里直连 runUserCode → UI 上「试跑」声明了依赖的工具会失败（2026-09-29 自检发现）。
    const { runCustomTool } = await import('../services/tool-deps.js');
    const text = await runCustomTool(t, args);
    res.json({ data: { content: [{ type: 'text', text }], isError: /未执行：依赖装不上|执行失败/.test(text) } });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || '工具执行失败' });
  }
});

// GET /api/tools/builtin — 列出内置工具（含完整 inputSchema + outputSchema）
// 从 ToolRegistry 动态生成，与 packages/core 注册的内置工具自动同步，避免硬编码脱节。
router.get('/builtin', (req: Request, res: Response) => {
  const textOut = { type: 'object', properties: { content: { type: 'array', items: { type: 'object', properties: { type: { type: 'string' }, text: { type: 'string' } } } }, isError: { type: 'boolean' } } };
  const executionProfile = requestExecutionProfile(req);
  const deviceCapabilities = desktopDeviceCapabilities(req.user!.userId);
  const visible = filterToolsByPermission('readonly', getToolRegistry().list(), executionProfile, { deviceCapabilities });
  const tools = visible.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema || textOut,
    source: 'builtin' as const,
    executionSide: toolExecutionSide(tool.name),
  }));
  // 合并「数据查询」类 API 工具（api_ontology_* / api_data_*）：走 api 通道后端执行，
  // 挂载/展示与内置工具一致（agent.builtin_tool_ids 挂载，后端按挂载范围暴露给大模型）。
  const dataTools = (getApiToolRegistry().get('data') || []).map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema || textOut,
    source: 'api' as const,
    executionSide: 'backend' as const,
  }));
  res.json({ data: [...tools, ...dataTools] });
});

// POST /api/tools/install — 从远程商城安装工具
router.post('/install', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { remoteSourceId, toolId } = req.body || {};
    if (!remoteSourceId || !toolId) { res.status(400).json({ error: 'remoteSourceId 和 toolId 为必填项' }); return; }
    const source = db.prepare('SELECT * FROM remote_marketplace WHERE id = ? AND user_id = ?').get(remoteSourceId, userId) as any;
    if (!source) { res.status(404).json({ error: '远程源不存在' }); return; }
    const baseUrl = source.base_url.replace(/\/$/, '');
    const upstream = await fetchOutbound(
      `${baseUrl}/api/marketplace/tools/${encodeURIComponent(toolId)}`,
      {},
      { label: '远程商城地址' },
    );
    const raw = await readResponseBytesLimited(upstream, 4 * 1024 * 1024);
    if (!upstream.ok) throw new Error(`远程商城返回 HTTP ${upstream.status}`);
    const data = JSON.parse(raw.toString('utf8'));
    if (!data.success || !data.data) throw new Error('远程工具不存在');
    const t = data.data;
    const id = uuid();
    const now = Date.now();
    db.prepare(
      `INSERT INTO custom_tool (id, user_id, name, description, category, input_schema_json, output_schema_json,
       runtime, entry, code, dependencies_json, timeout, env_json, enabled, source, remote_source_id, is_public, updated_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,'remote',?,0,?,?)`,
    ).run(id, userId, t.name, t.description || null, t.category || '其他', JSON.stringify(t.inputSchema || {}),
      t.outputSchema ? JSON.stringify(t.outputSchema) : null, t.runtime || 'node', t.entry, t.code,
      t.dependencies ? JSON.stringify(t.dependencies) : null, t.timeout || 30000, null, remoteSourceId, now, now);
    res.json({ data: db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(id) });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/tools/ocr — 图片 OCR 文字识别（image_analyze 工具的降级路径）
// body: { image?: string(base64), path?: string, lang?: string }
// 优先 image base64，其次 path 读文件；lang 只对 tesseract 兜底生效（RapidOCR 用内置中英模型）
// provider：本地 RapidOCR 优先，失败静默降级 tesseract（见 services/ocr.ts）
router.post('/ocr', async (req: Request, res: Response) => {
  const hosted = isHostedNetworkProfile(requestExecutionProfile(req));
  try {
    const { image, path: imgPath, lang } = req.body || {};
    let buffer: Buffer | null = null;
    if (typeof image === 'string' && image.length > 0) {
      buffer = Buffer.from(image, 'base64');
    } else if (!hosted && typeof imgPath === 'string' && imgPath.length > 0) {
      // hosted 网络版不接受客户端指定的服务器文件路径（防任意文件读取）；只收上传图片的 base64。
      const { readFile } = await import('node:fs/promises');
      buffer = await readFile(imgPath);
    }
    if (!buffer) {
      res.status(400).json({
        error: hosted ? '网络版 OCR 需提供 image(base64) 参数（不接受服务器路径）' : '需提供 image(base64) 或 path 参数',
      });
      return;
    }
    const r = await runOcr(buffer, { lang });
    res.json({ data: { text: r.text, confidence: r.confidence, provider: r.provider, rows: r.rows, qr: r.qr, lines: r.lines, imgW: r.imgW, imgH: r.imgH } });
  } catch (e: any) {
    if (e instanceof OcrInputTooLargeError) {
      res.status(413).json({ error: e.message, code: e.code });
      return;
    }
    if (e instanceof OcrBusyError) {
      res.status(429).json({ error: e.message, code: e.code });
      return;
    }
    res.status(500).json({ error: e?.message || 'OCR 识别失败', code: e?.code || undefined });
  }
});

// POST /api/tools/translate-lines — 图片翻译：把 OCR 逐行文本一次性交给大模型翻译，按序返回译文。
// body: { texts: string[], target?: 'auto'|'zh'|'en'|..., platformId?, modelId? }
// 返回 { data: { translations: string[] } }（与入参等长；失败/缺项以原文兜底，绝不整体失败）。
router.post('/translate-lines', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const texts: string[] = Array.isArray(req.body?.texts) ? (req.body.texts as any[]).map((t: any) => String(t ?? '')) : [];
    if (!texts.length) { res.json({ data: { translations: [] } }); return; }
    const target = String(req.body?.target || 'auto');
    const model = loadModelRow(userId, req.body?.platformId, req.body?.modelId);
    if (!model) { res.status(400).json({ error: '未配置可用的翻译模型' }); return; }
    const targetDesc = target === 'auto' || !target
      ? '中文（若原文已是中文则译为英文）'
      : ({ zh: '中文', en: '英文', ja: '日文', ko: '韩文', fr: '法文', de: '德文', es: '西班牙文', ru: '俄文' } as Record<string, string>)[target] || target;
    const numbered = texts.map((t, i) => `${i}. ${t}`).join('\n');
    const prompt =
      `你是图片文字翻译器。把下面每一行独立翻译成${targetDesc}，保持数字、单位、链接、专有名词原样，` +
      `不要合并行、不要解释、不要增删条目。只输出 JSON 字符串数组，长度必须与行数一致、顺序一一对应。\n\n` +
      `${numbered}\n\n示例输出格式：["译文0","译文1"]`;
    const { content } = await chatViaRow(model, [{ role: 'user', content: prompt }], { maxTokens: 2000 });
    const translations = parseJsonStringArray(content, texts);
    res.json({ data: { translations } });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || '翻译失败' });
  }
});

/** 从模型回复里稳健抽出字符串数组；抽不出就逐行回落原文（绝不整体失败） */
function parseJsonStringArray(content: string, fallback: string[]): string[] {
  const raw = String(content || '');
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start >= 0 && end > start) {
    try {
      const arr = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(arr)) {
        return fallback.map((orig, i) => {
          const v = arr[i];
          const s = Array.isArray(v) ? v.join(' ') : (v == null ? '' : String(v));
          return s.trim() || orig;
        });
      }
    } catch { /* 落到兜底 */ }
  }
  return fallback.slice();
}

export default router;
