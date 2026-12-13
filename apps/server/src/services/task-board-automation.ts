// 任务看板自动认领调度器（P2）。
//
// ★ 为什么需要它：议题进了「等待认领」之后，人不该再当派单员 —— 60s 轮询把符合条件的
//   议题自动派给一个会话（建会话 → 绑定议题 → 起后端任务），智能体自己在会话里认领。
// ★ 安全边界（与上游 SSH 远程自动认领同口径）：
//   · 只认「等待认领 + 未归档 + 未绑会话 + 无 no-auto-claim 标签 + 前置全部完成」的议题；
//   · 绑定不等于认领 —— 认领仍由智能体在会话里调 api_board_issue_claim 完成，
//     闸门（backlog 不可认领 / 不可抢占 / 前置未完成）依旧由 services/task-board.ts 硬拦；
//   · 一次 tick 每个项目最多派 maxPerTick（默认 1）条，避免一口气把队列打满。
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { createLogger } from './logger.js';
import { resolveFirstModel } from './model-pools.js';
import { TOKEN_DEAD_PLATFORM_IDS_SQL } from './token-pool.js';
import { normalizePermissionMode } from '../tool-permission.js';
import {
  createTask,
  buildSystemPromptForBackend,
  buildToolsForBackend,
  loadAgentModelParams,
} from '../llm-task-manager.js';
import {
  addComment,
  bindIssueConversation,
  listAutoClaimCandidates,
  listProjects,
  type BoardIssue,
  type BoardProject,
} from './task-board.js';

const logger = createLogger('task-board-automation');
const TICK_MS = 60_000;
let ticking = false;
let started = false;

interface AutoClaimConfig {
  enabled: boolean;
  agentId?: string;
  platformId?: string;
  modelId?: string;
  permissionMode: string;
  maxPerTick: number;
  workspacePath?: string;
}

/** 项目自动化配置（board_project.automation_json.autoClaim） */
export function readAutoClaimConfig(project: BoardProject): AutoClaimConfig {
  const raw = (project.automation || {}) as Record<string, unknown>;
  const cfg = (raw.autoClaim || {}) as Record<string, unknown>;
  return {
    enabled: cfg.enabled === true,
    agentId: cfg.agentId ? String(cfg.agentId) : undefined,
    platformId: cfg.platformId ? String(cfg.platformId) : undefined,
    modelId: cfg.modelId ? String(cfg.modelId) : undefined,
    permissionMode: cfg.permissionMode ? String(cfg.permissionMode) : 'default',
    maxPerTick: Number(cfg.maxPerTick) > 0 ? Number(cfg.maxPerTick) : 1,
    workspacePath: cfg.workspacePath ? String(cfg.workspacePath) : undefined,
  };
}

function resolveModel(
  userId: string,
  agentId: string,
  cfg: AutoClaimConfig,
): { platformId: string; modelId: string } | null {
  if (cfg.platformId && cfg.modelId) return { platformId: cfg.platformId, modelId: cfg.modelId };
  const agent = db
    .prepare('SELECT platform_id, model_id FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)')
    .get(agentId, userId) as any;
  if (agent?.platform_id && agent?.model_id) {
    return { platformId: String(agent.platform_id), modelId: String(agent.model_id) };
  }
  const poolFirst = resolveFirstModel(db, { userId, agentId }, 'llm');
  if (poolFirst) return { platformId: poolFirst.platformId, modelId: poolFirst.model.id };
  const fallback = db
    .prepare(
      `SELECT m.id, m.platform_id FROM model m JOIN platform p ON p.id = m.platform_id
       WHERE m.user_id = ? AND m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
         AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL})
       ORDER BY CASE WHEN m.is_default = 1 THEN 0 ELSE 1 END, m.id LIMIT 1`,
    )
    .get(userId) as any;
  return fallback ? { platformId: String(fallback.platform_id), modelId: String(fallback.id) } : null;
}

/** 给一条议题建会话 + 绑定 + 起任务；成功返回 conversationId，失败返回 null（原因写日志） */
export function autoClaimIssue(project: BoardProject, issue: BoardIssue): string | null {
  const userId = project.userId;
  const cfg = readAutoClaimConfig(project);
  const agentId = cfg.agentId || issue.assigneeAgentId || project.defaultAgentId || 'a_default_assistant';
  const agentRow = db
    .prepare('SELECT id, type FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)')
    .get(agentId, userId) as any;
  if (!agentRow || String(agentRow.type) === 'workflow') {
    logger.warn(`[task-board] 自动认领跳过 ${issue.identifier}：智能体不可用（${agentId}）`);
    return null;
  }

  const spaceDir = project.spaceId
    ? String((db.prepare('SELECT dir_path FROM space WHERE id = ? AND user_id = ?').get(project.spaceId, userId) as any)?.dir_path || '')
    : '';
  const workspacePath = cfg.workspacePath || issue.workspacePath || spaceDir;
  if (!workspacePath) {
    logger.warn(`[task-board] 自动认领跳过 ${issue.identifier}：没有工作目录（项目未绑空间）`);
    return null;
  }

  const model = resolveModel(userId, agentId, cfg);
  if (!model) {
    logger.warn(`[task-board] 自动认领跳过 ${issue.identifier}：没有可用模型`);
    return null;
  }

  const convId = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, permission_mode, mode, task_type, title_source, source, source_meta_json, ops_connection_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, NULL, NULL, NULL, ?, ?)',
  ).run(
    convId,
    userId,
    `${issue.identifier} ${issue.title}`.slice(0, 120),
    agentId,
    model.platformId,
    model.modelId,
    project.spaceId || null,
    '[]',
    '[]',
    normalizePermissionMode(cfg.permissionMode),
    'office',
    // 标题由议题决定，不让 LLM 自动改名覆盖
    'user',
    now,
    now,
  );

  let bound: BoardIssue;
  try {
    bound = bindIssueConversation(userId, issue.id, convId, agentId, workspacePath, issue.version);
  } catch (error) {
    // 并发下议题已被别人改过 → 放弃本次派发（会话留着无害，下一轮不会再选到它）
    logger.warn(`[task-board] 自动认领绑定失败 ${issue.identifier}：${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  const systemPrompt = buildSystemPromptForBackend(agentId, userId, undefined, {
    conversationId: convId,
    workspaceDir: workspacePath,
  });
  const tools = buildToolsForBackend(agentId, userId, { conversationId: convId });
  const modelParams = loadAgentModelParams(agentId, userId);
  const userContent = [
    `[任务看板自动认领] ${bound.identifier} ${bound.title}`,
    `请严格按议题工作流处理：先用 api_board_issue_get 读描述、评论与附件；确认可开工后用 api_board_issue_claim 认领（expectedVersion=${bound.version}）；`,
    '执行完成后写 kind=verification 的验证记录（改动 / 已验 / 未验 / 风险），再移到 in_review 等用户验收。不要自行置为完成。',
  ].join('\n');

  try {
    createTask({
      conversationId: convId,
      userId,
      platformId: model.platformId,
      modelId: model.modelId,
      userContent,
      systemPrompt,
      tools,
      options: {
        temperature: modelParams.temperature,
        maxTokens: modelParams.maxTokens,
        topP: modelParams.topP,
        reasoningEffort: modelParams.reasoningEffort,
      },
      maxSteps: modelParams.maxReActSteps || 500,
    });
  } catch (error) {
    logger.error(`[task-board] 自动认领起任务失败 ${issue.identifier}：${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  addComment(
    userId,
    issue.id,
    { kind: 'note', body: `自动认领已派发到会话 ${convId}（等待智能体认领）` },
    { kind: 'agent', conversationId: convId },
  );
  logger.info(`[task-board] 自动认领 ${bound.identifier} → 会话 ${convId}`);
  return convId;
}

/** 跑一轮：遍历所有用户的看板项目，各派 maxPerTick 条；返回本轮派发条数 */
export function runAutoClaimTick(): number {
  if (ticking) return 0;
  ticking = true;
  let dispatched = 0;
  try {
    const userRows = db.prepare('SELECT DISTINCT user_id FROM board_project').all() as Array<{ user_id: string }>;
    for (const { user_id: userId } of userRows) {
      for (const project of listProjects(String(userId))) {
        const cfg = readAutoClaimConfig(project);
        if (!cfg.enabled) continue;
        const candidates = listAutoClaimCandidates(String(userId), project.id).slice(0, cfg.maxPerTick);
        for (const issue of candidates) {
          if (autoClaimIssue(project, issue)) dispatched += 1;
        }
      }
    }
  } catch (error) {
    logger.error(`[task-board] 自动认领 tick 失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    ticking = false;
  }
  return dispatched;
}

/** 启动调度器（内部有 guard，只会启动一次；定时器 unref 不阻止进程退出） */
export function startTaskBoardAutoClaimScheduler(): void {
  if (started) return;
  started = true;
  const timer = setInterval(() => {
    runAutoClaimTick();
  }, TICK_MS);
  if (typeof timer.unref === 'function') timer.unref();
  logger.info('[task-board] 自动认领调度器已启动（60s 轮询）');
}
