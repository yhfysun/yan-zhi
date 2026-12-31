import { Router, type Request, type Response } from 'express';
import {
  getApiToolRegistry,
  getToolRegistry,
  registerManagementToolsSync,
} from '@yan-zhi/core';
import { authMiddleware, isLoopbackRequest, resolveJwtUser } from '../auth.js';
import { executeApiTool, isApiExecutableTool, SUPPORTED_API_TOOLS } from './api-tool-executor.js';
import { getToolsFromDb, mcpShortIdOf } from './client-manager.js';
import { db } from '../db.js';
import {
  ensureHostedWorkspaceRoot,
  executionProfileForRequest,
  isHostedNetworkProfile,
  type ExecutionProfile,
} from '../execution-profile.js';
import { checkToolPermission } from '../tool-permission.js';
import { checkPathAccess } from '../services/path-guard.js';
import { allowedRootsForUser } from '../services/allowed-roots.js';
import {
  desktopDeviceCapabilities,
  desktopDeviceConnectionId,
  desktopWorkspaceRoot,
} from '../plugins/desktop-capability.js';
import { deviceBridgeRequirements, runWithDeviceExecution } from '../services/device-execution.js';
// 学习模式只读查询工具（§3.6 第 2 层）
import { registerLearningTools } from '../learning/tools.js';
// 笔记四件套（docs/笔记功能方案-2026-11-14.md §3）：按需读写，仅用户明确要求时使用
import { registerNotesTools } from '../notes/tools.js';
import { registerNewsTools } from '../news/tools.js';
import { registerResearchTools } from '../research/tools.js';
// 对比中心（diff hub）：diff_paths 只读对比工具（计算在 diff-compare/hunk-apply，工具层只做摘要与体积闸）
import { registerDiffTools } from '../services/diff-tools.js';
import { registerOfficeTools } from '../office/tools.js';
import { registerVaultTools } from '../services/vault-tools.js';

const router = Router();
router.use(authMiddleware);

/**
 * 工具发现的额外来源：自定义工具 + MCP 工具（2026-10-25 全量覆盖）。
 * 用户要求：查询工具列表的工具必须能查到系统里**所有**工具 —— api/内置由 registry 反射，
 * 自定义与 MCP 在 server 侧拼好**可调用暴露名**（custom_<id8>_<name> / mcp_<shortId>__<name>，
 * 与 buildToolsForBackend 的暴露口径逐字一致）注入给 tool_list。
 */
function collectExtraDiscoverySources(userId?: string): Array<{ name: string; description?: string; source: 'custom' | 'mcp' }> {
  const rows: Array<{ name: string; description?: string; source: 'custom' | 'mcp' }> = [];
  try {
    const customs = (userId
      ? db.prepare('SELECT id, name, description FROM custom_tool WHERE (user_id = ? OR is_public = 1) AND enabled = 1').all(userId)
      : db.prepare('SELECT id, name, description FROM custom_tool WHERE enabled = 1').all()) as any[];
    for (const ct of customs) {
      rows.push({
        name: 'custom_' + String(ct.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) + '_' + ct.name,
        description: ct.description || ct.name,
        source: 'custom',
      });
    }
  } catch { /* 表不存在/坏数据不影响发现主路径 */ }
  try {
    const servers = db.prepare('SELECT id FROM mcp_server').all() as any[];
    for (const s of servers) {
      for (const t of getToolsFromDb(s.id)) {
        if (t.enabled === false) continue;
        rows.push({ name: `mcp_${mcpShortIdOf(s.id)}__${t.name}`, description: t.alias || t.description || t.name, source: 'mcp' });
      }
    }
  } catch { /* 同上 */ }
  return rows;
}

/** 确保管理类工具（tool_list/list_platforms 等）在首次获取 registry 时已就位 */
let _toolsInitialized = false;
export function ensureToolsInitialized(): void {
  if (_toolsInitialized) return;
  _toolsInitialized = true;
  const registry = getToolRegistry();
  registerManagementToolsSync(registry, () => db, collectExtraDiscoverySources);
  // 学习模式只读查询工具（§3.6 第 2 层）：只挂教学智能体（builtin_tool_ids 白名单），全 SELECT
  registerLearningTools(registry);
  // 笔记四件套（2026-11-14）：registerNotesTools 只负责进 registry；挂到智能体工具面
  // 由 buildToolsForBackend / buildSystemPromptForBackend 的「笔记四件套无条件广播」段统一放行
  registerNotesTools(registry);
  // 资讯中心只读工具：注册后再由聊天工具面按只读公共能力广播。
  registerNewsTools(registry);
  // 联网调研：言智内置只读连接器，模型只能调用 research_* 工具。
  registerResearchTools(registry);
  // 对比中心：diff_paths（只读；目录/文本/三路摘要，绝不写盘）
  registerDiffTools(registry);
  // 办公·邮件/通讯录 agent 工具（2026-12-15）：让聊天/办公模式智能体可查邮件、起草、（确认后）发送/退订、读写联系人
  registerOfficeTools(registry);
  // 凭证保管箱 agent 工具（2026-12-27）：模型只拿凭证句柄，密钥由后端解密注入（用而不见）
  registerVaultTools(registry);
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function jsonError(id: string | number | null | undefined, code: number, message: string) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  };
}

function jsonResult(id: string | number | null | undefined, result: unknown) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    result,
  };
}

function listAllTools(executionProfile: ExecutionProfile, userId = 'guest') {
  ensureToolsInitialized();
  const hosted = isHostedNetworkProfile(executionProfile);
  const deviceCapabilities = desktopDeviceCapabilities(userId);
  const allowed = (name: string): boolean =>
    !hosted || checkToolPermission('readonly', name, executionProfile, { deviceCapabilities }).allowed;
  const apiTools: Array<Record<string, unknown>> = [];
  for (const tools of getApiToolRegistry().values()) {
    for (const tool of tools) {
      // 白名单判定：api_ 前缀工具与 media_compose 这类无前缀但由 executeApiTool 实现的
      // 工具都在 SUPPORTED_API_TOOLS 里（漏了 → MCP 客户端列不到 → 模型看不到）
      if (!isApiExecutableTool(tool.name)) continue;
      if (!allowed(tool.name)) continue;
      apiTools.push({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      });
    }
  }

  const builtInTools = getToolRegistry().list()
    .filter((tool) => allowed(tool.name))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
    }));

  return [...apiTools, ...builtInTools];
}

router.post('/', async (req: Request, res: Response) => {
  const request = (Array.isArray(req.body) ? req.body[0] : req.body) as JsonRpcRequest | undefined;
  if (!request || typeof request.method !== 'string') {
    res.status(400).json(jsonError(null, -32600, 'Invalid Request'));
    return;
  }

  if (request.method === 'initialize') {
    res.json(
      jsonResult(request.id, {
        protocolVersion: '2024-11-05',
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'yan-zhi-server',
          version: '0.1.0',
        },
      }),
    );
    return;
  }

  if (request.method === 'notifications/initialized') {
    res.status(202).end();
    return;
  }

  if (request.method === 'tools/list') {
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    const userId = req.user?.userId || resolveJwtUser(req.headers.authorization)?.userId || 'guest';
    res.json(jsonResult(request.id, { tools: listAllTools(executionProfile, userId) }));
    return;
  }

  if (request.method === 'tools/call') {
    ensureToolsInitialized();
    const userId = req.user?.userId || resolveJwtUser(req.headers.authorization)?.userId;
    const name = String(request.params?.name || '');
    const args = (request.params?.arguments || {}) as Record<string, unknown>;
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    const hosted = isHostedNetworkProfile(executionProfile);
    const deviceCapabilities = desktopDeviceCapabilities(userId || 'guest');
    const requirements = deviceBridgeRequirements(name);
    const bridgeReady = hosted && requirements.length > 0
      && requirements.every((cap) => deviceCapabilities[cap]);

    if (!name) {
      res.status(400).json(jsonError(request.id, -32602, 'Missing tool name'));
      return;
    }

    try {
      if (hosted) {
        const verdict = checkToolPermission('readonly', name, executionProfile, { deviceCapabilities });
        if (!verdict.allowed) {
          res.json(jsonResult(request.id, {
            content: [{ type: 'text', text: verdict.reason || `网络版禁止调用工具：${name}` }],
            isError: true,
          }));
          return;
        }
      }
      const workspaceDir = bridgeReady
        ? (desktopWorkspaceRoot(userId || 'guest') || ensureHostedWorkspaceRoot(userId || 'guest'))
        : hosted ? ensureHostedWorkspaceRoot(userId || 'guest') : undefined;
      const bridgeContext = bridgeReady ? {
        userId: userId || 'guest',
        deviceId: desktopDeviceConnectionId(userId || 'guest') || undefined,
        workspaceDir,
        capabilities: deviceCapabilities,
      } : null;
      const result = isApiExecutableTool(name);
      let execResult;
      if (result) {
        const runApi = () => executeApiTool(
          name,
          args,
          userId,
          undefined,
          undefined,
          undefined,
          workspaceDir,
          executionProfile,
        );
        execResult = bridgeContext ? await runWithDeviceExecution(bridgeContext, runApi) : await runApi();
      } else {
        if (hosted && !bridgeContext) {
          const pathVerdict = checkPathAccess({
            toolName: name,
            args,
            workspaceDir,
            allowedRoots: allowedRootsForUser(userId || 'guest', executionProfile),
            executionProfile,
          });
          if (pathVerdict.kind === 'deny') {
            res.json(jsonResult(request.id, {
              content: [{
                type: 'text',
                text: `${pathVerdict.reason}：${pathVerdict.items.map((i) => i.rawPath || i.toolName).join(', ')}`,
              }],
              isError: true,
            }));
            return;
          }
          if (pathVerdict.kind === 'need-auth') {
            res.json(jsonResult(request.id, {
              content: [{
                type: 'text',
                text: `网络版禁止访问后端宿主机路径：${pathVerdict.items.map((i) => i.rawPath || i.toolName).join(', ')}`,
              }],
              isError: true,
            }));
            return;
          }
        }
        const run = () => getToolRegistry().execute(name, args, {
          userId,
          workspaceDir,
          executionProfile,
        });
        execResult = bridgeContext ? await runWithDeviceExecution(bridgeContext, run) : await run();
      }
      res.json(jsonResult(request.id, execResult));
    } catch (error: unknown) {
      res.json(
        jsonResult(request.id, {
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
          isError: true,
        }),
      );
    }
    return;
  }

  if (request.method === 'resources/list') {
    res.json(jsonResult(request.id, { resources: [] }));
    return;
  }

  res.status(404).json(jsonError(request.id, -32601, `Method not found: ${request.method}`));
});

export default router;
