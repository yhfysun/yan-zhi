import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest } from '../execution-profile.js';
import { db, MESSAGE_LIST_COLS, listMessageSummaries, deleteMessageSummariesAfter } from '../db.js';
// ★ 归档 / 回收站：所有涉及到「会话在不在列表里」与「真删」的活都在这一个出口里，
//   本文件不再手写 DELETE FROM conversation（清理清单随派生表增长，散写必然漏）。
import {
  parseScope, lifecycleClause, hardDeleteRow, softDeleteRow, restoreRow, setArchivedRow, emptyTrash,
  writableGuard, archiveAllInSpace,
} from '../services/conversation-lifecycle.js';
import { normalizePermissionMode } from '../tool-permission.js';
import { writeTaskPlanFile } from '../services/task-plan-file.js';
import { suggestNextFor } from '../services/next-step-suggestion.js';
import { buildPlanStepDetail } from '../services/plan-step-detail.js';
import { WF_TOOL_PREFIX, MAX_WF_TOOLS_PER_CONVERSATION } from '../services/workflow-tool-registry.js';
import { buildSystemPromptForBackend, buildToolsForBackend, setRunningTaskPermissionMode, compressConversationNow } from '../llm-task-manager.js';
import { estimateTokens, resolveAllowedModeAgentId } from '@yan-zhi/shared';
import { WEB_CONNECTOR_AGENT_ID } from '../builtin-web-agents.js';
import { isRuntimeMode } from '../plugins/runtime-modes.js';
// 会话来源标记：白名单与规范化只有 core 一处实现（写入与过滤共用，免得上游各自写字面量）
import { normalizeConversationSource, normalizeSourceMeta, sourceFilterClause, excludeSourceClause, CONV_SOURCE_BROWSER_PAGE, CONV_SOURCE_FORK } from '@yan-zhi/core';

const router = Router();
router.use(authMiddleware);

// GET /api/conversations[?mode=wf]
//
// mode 传了 → 只回该模式的会话（会话按模式隔离，用户拍板 2026-09-18）；
// 不传 → 回全部（管理类/统计类调用仍需要全量，不能强制过滤）。
//
// ★ 为什么过滤放在后端而不是前端：前端过滤只是"看不见"，会话仍会被其它
//   按 conversations 循环的逻辑（批量删除、导出、计数）扫到，容易出现
//   "删了别的模式的会话"这类越界操作。DB 层收口才是真隔离。
//
// 存量会话在迁移时统一归 'office'（db.ts 的 ALTER + UPDATE），
// 所以这里不需要再兜 NULL —— 若真出现 NULL，用 mode IS ? 会漏，
// 因此显式把 NULL 视为 office。
//
// ★ 任务规划是单会话的（用户拍板 2026-10-05）：这里**不再**从工作目录 plan.md
//   向无计划会话播种旧规划（原 seedPlanRows 已删）。跨会话"找到之前的任务记录"
//   由模型侧完成 —— llm-task-manager 的 loadTaskPlan 文件回退仍会把 plan.md 回注
//   进提示词，模型据此自行 task_plan **重新规划**，而不是复用旧计划对象。
// ★ 'clip'（剪辑模式）必须在内：漏掉时 POST 会把 mode='clip' 静默落成 'office'，
//   于是剪辑任务在剪辑模式列表里**看不到**（按 mode 过滤为空），
//   却混进办公模式的列表（真实缺陷，靠 CDP 真跑才发现）。
// ★ 2026-10-16 douyin 模式下线（与 office 同形态的重复模式），故从白名单移除。
//   移除**必须**与 db.ts 的存量迁移成对：白名单删掉而库里仍有 mode='douyin' 的行时，
//   那些行在过滤条件 `... = ?` 下**任何模式都匹配不到** → 会话从列表里消失且不报错。
// ★ 会话生命周期（归档 / 回收站，2026-10-16）：
//   scope=active（默认，也是唯一给主列表用的）/ archived / trashed / all。
//   过滤照旧放在 DB 层（理由同上）：归档与回收站会话**绝不能**出现在主列表响应里，
//   否则批量删除、导出、计数这些「扫全量」的逻辑会连带处理用户认为已经被收起来的会话。
// ★ learning 仍留在基础白名单：历史学习会话必须可读写；页面入口与 Pro 权限
//   由 learning-mode 插件和授权档位控制，不能用删白名单的方式裁入口。
const VALID_MODES = new Set(['office', 'dev', 'ops', 'sec', 'wf', 'rpa', 'clip', 'shop', 'learning']);

/** 合法工作模式 = 内置白名单 ∪ 运行时插件贡献（后装插件的新模式，见 plugins/runtime-modes.ts）。 */
function isValidMode(mode: string): boolean {
  return VALID_MODES.has(mode) || isRuntimeMode(mode);
}

router.get('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const mode = typeof req.query.mode === 'string' ? req.query.mode : '';
  const life = lifecycleClause(parseScope(req.query.scope));
  // 条件按 AND 拼装，而不是"每个维度各写一条 SQL"：mode × source × scope 三档各写各的
  // 立刻变成 8 条 SQL，其中必然有一条漏加条件（漏 life 就会把回收站会话放回主列表）。
  const conds: string[] = ['user_id = ?', life];
  const params: unknown[] = [userId];
  // 非法 mode 视为「不过滤」而不是「查不到」：前端传错值时不该让用户看到空列表
  if (mode && isValidMode(mode)) {
    // 主归属（mode 列）命中，**或** 多模式（modes_json 里含该 token）命中。
    //   mode key 受 [a-z][a-z0-9-] 约束，用带引号 token 做 instr 匹配安全（不会误配子串）。
    conds.push(`(COALESCE(NULLIF(mode, ''), 'office') = ? OR instr(COALESCE(modes_json, ''), '"' || ? || '"') > 0)`);
    params.push(mode, mode);
  }
  // 来源过滤（2026-10-16，页面内对话的历史入口）：按 source 拉，与 mode **正交** ——
  //   历史弹窗要看的是"所有页面对话"，不能因为用户此刻待在 dev 模式就查不到那些页面对话。
  //   非法来源同样按不过滤处理（口径与 mode 一致，实现在 core 的 sourceFilterClause）。
  const sourceCond = sourceFilterClause(req.query.source);
  if (sourceCond) conds.push(sourceCond);
  // 反向：主列表默认把页面对话排除掉（它们由浏览器面板的「历史」管理，不该灌满任务列表）。
  //   前端开关打开时不传这个参数即回到全量。★ NULL 语义的坑见 core 的 excludeSourceClause。
  const excludeCond = excludeSourceClause(req.query.excludeSource);
  if (excludeCond) conds.push(excludeCond);
  const rows = db.prepare(
    `SELECT * FROM conversation WHERE ${conds.join(' AND ')} ORDER BY pinned DESC, updated_at DESC`,
  ).all(...params);
  res.json({ data: rows });
});

// GET /api/conversations/counts —— 侧栏角标：已归档 / 回收站 / 页面对话。
// ★ 单独给计数而不是让前端囤全量再算：主列表默认只拉 active（且默认已排除页面对话），
//   前端拿不到另外这些类。
// ★ 必须在 /:id 之前注册，否则会被当成会话 id。
router.get('/counts', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const mode = typeof req.query.mode === 'string' ? req.query.mode : '';
  const modeSql = mode && isValidMode(mode)
    ? ` AND (COALESCE(NULLIF(mode, ''), 'office') = ? OR instr(COALESCE(modes_json, ''), '"' || ? || '"') > 0)`
    : '';
  const params: unknown[] = [userId];
  if (modeSql) params.push(mode, mode);
  const row = db.prepare(
    `SELECT
       SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS trashed,
       SUM(CASE WHEN deleted_at IS NULL AND archived_at IS NOT NULL THEN 1 ELSE 0 END) AS archived,
       -- 页面对话：只说"收起来了多少条"，供侧栏开关打角标用（回收/归档的不算，它们有自己的去处）
       SUM(CASE WHEN deleted_at IS NULL AND archived_at IS NULL AND source = '${CONV_SOURCE_BROWSER_PAGE}' THEN 1 ELSE 0 END) AS page_sessions
     FROM conversation WHERE user_id = ?${modeSql}`,
  ).get(...params) as any;
  res.json({
    data: {
      archived: Number(row?.archived || 0),
      trashed: Number(row?.trashed || 0),
      pageSessions: Number(row?.page_sessions || 0),
    },
  });
});

// GET /api/conversations/:id —— 单条会话行（2026-10-18）。
// 独立执行窗口（TaskRunWindow）轮询用它拿标题 + task_plan_json；此前只有列表接口，
// 子窗口第一步就 404（「加载任务失败」）。registered 在 /:id/... 参数子路由之前，无遮蔽问题。
router.get('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const row = db.prepare('SELECT * FROM conversation WHERE id = ? AND user_id = ?').get(req.params.id, userId) as any;
  if (!row) { res.status(404).json({ error: '会话不存在' }); return; }
  res.json({ data: row });
});

// GET /api/conversations/:id/plan/steps/:index/detail —— 计划步骤运行详情（2026-10-23）。
// 按该步的 startedAt..finishedAt 时间窗聚合工具调用（服务端唯一实现，见 plan-step-detail.ts）。
// ★ 前端弹窗只传 convId + index，不自己拼时间窗 —— 计划可能横跨数小时、跨重连，
//   前端消息窗口不完整，聚合放在服务端才不会被分页截断误导。
router.get('/:id/plan/steps/:index/detail', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const result = buildPlanStepDetail(cid, Number(req.params.index));
  if (!result.ok) { res.status(result.code).json({ error: result.error }); return; }
  res.json({ data: result.detail });
});

// DELETE /api/conversations/:id/plan —— 用户显式「清除计划」。
// ★ 2026-10-23：前端不再 PATCH taskPlan（计划写者收敛到服务端）；清除是唯一的
//   用户显式落盘动作，走本接口同时清库字段与工作目录 plan.md（跨会话接力一并失效）。
router.delete('/:id/plan', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  db.prepare('UPDATE conversation SET task_plan_json = NULL WHERE id = ?').run(cid);
  void writeTaskPlanFile(cid, null).catch(() => { /* 已在 writeTaskPlanFile 内 fail-safe */ });
  res.json({ ok: true });
});

// POST /api/conversations/archive-all —— 一键归档某空间下的全部 active 会话（侧栏空间右键菜单）。
// ★ 必须注册在 /:id 参数路由之前，否则 'archive-all' 会被当成会话 id。
// ★ 单条 SQL 批量，不让前端 N 次循环调 POST /:id/archive（慢且中途失败会出现半归档状态）。
//   只动 active：已归档的保持原归档时间，回收站的不碰（等用户在回收站里决定去留）。
router.post('/archive-all', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const spaceId = String(req.body?.spaceId || '');
  if (!spaceId) { res.status(400).json({ error: 'spaceId 为必填项' }); return; }
  const n = archiveAllInSpace(userId, spaceId);
  res.json({ data: { archived: n } });
});

// POST /api/conversations
router.post('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { title, platformId, modelId, agentId, spaceId, permissionMode, mode, modes, taskType, source, sourceMeta, opsConnectionId } = req.body || {};
  if (!title) { res.status(400).json({ error: '标题为必填项' }); return; }
  const id = uuid();
  const now = Date.now();
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  // 额外可见模式（2026-12-13）：去重去空、只留合法 key；与主 mode 重复项无妨（读取侧并集）。
  const modesJson = Array.isArray(modes)
    ? JSON.stringify(Array.from(new Set(modes.filter((x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(x)))))
    : null;
  // 归属模式：前端建会话时带上当前模式；缺省 office（与存量迁移口径一致）
  const resolvedMode = isValidMode(String(mode)) ? String(mode) : 'office';
  // ★ 2026-12-30 全链路收口：主智能体由模式唯一决定，前端传入的串台 agentId 一律归位；
  //   网页连接器专用智能体是唯一显式例外（与 routes/llm-tasks.ts 的 webConnector 分支同源）。
  const resolvedAgentId = agentId === WEB_CONNECTOR_AGENT_ID
    ? WEB_CONNECTOR_AGENT_ID
    : resolveAllowedModeAgentId(resolvedMode, agentId);
  db.prepare(
    'INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, permission_mode, execution_profile, mode, modes_json, task_type, title_source, source, source_meta_json, ops_connection_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, title, resolvedAgentId, platformId || null, modelId || null, spaceId || null, '[]', '[]', 0, normalizePermissionMode(permissionMode, executionProfile), executionProfile,
    resolvedMode,
    modesJson,
    // 任务级任务类型（2026-10-14「父任务」层）：多任务目录里本条任务选中的子线；
    // 空 = 跟随目录（space.task_type）。父类型也允许落在会话上（选线前的占位由注入侧兜）。
    taskType ? String(taskType) : null,
    // 标题来源：新建一律 'auto'（首个任务 completed 时允许 LLM 生成标题覆盖一次；见 services/conversation-title.ts）
    'auto',
    // 来源标记（2026-10-16）：浏览器页面对话 = 'browser-page'；白名单外一律 NULL（普通会话）。
    // 置空也不报错：来源只是"能认出来"的线索，不该让一次笔误把整条建会话链路打挂。
    normalizeConversationSource(source),
    normalizeSourceMeta(sourceMeta),
    // 运维会话绑定的服务器连接（点回来要自动重连它）；非字符串一律 NULL
    typeof opsConnectionId === 'string' && opsConnectionId.trim() ? opsConnectionId.trim().slice(0, 128) : null,
    now, now);
  const row = db.prepare('SELECT * FROM conversation WHERE id = ?').get(id);
  res.json({ data: row });
});

// POST /api/conversations/:id/fork —— 从任意轮分叉出新会话（WorkBuddy Fork 对标，2026-12-15）
// 沿用原会话的配置（智能体/模型/空间/挂载），消息复制到 fromMessageId（含）；不传 = 全量复制。
// provider_state_json 不复制：那是上个 provider 会话的私有状态，跨对话续用必然错乱。
router.post('/:id/fork', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const src = db.prepare('SELECT * FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!src) { res.status(404).json({ error: '会话不存在' }); return; }

  const { fromMessageId } = req.body || {};
  const msgs = db.prepare('SELECT * FROM message WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC').all(cid) as any[];
  let upto = msgs.length;
  if (fromMessageId) {
    const idx = msgs.findIndex((m) => m.id === fromMessageId);
    if (idx < 0) { res.status(400).json({ error: '分叉点消息不存在或不属于该会话' }); return; }
    upto = idx + 1;
  }

  const newId = uuid();
  const now = Date.now();
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  const metaJson = normalizeSourceMeta({ forkedFrom: cid });
  // 分叉会话沿用「原会话标题（分叉）」并固定下来（title_source=NULL = 永不自动生成）：
  // 自动标题只会拿会话最前面的消息生成，分叉首轮重算必然还是原会话的旧主题，还会冲掉「（分叉）」标记。
  db.prepare(
    'INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, system_prompt, pinned, permission_mode, execution_profile, mode, modes_json, task_type, title_source, source, source_meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    newId, userId,
    `${src.title || '未命名会话'}（分叉）`,
    resolveAllowedModeAgentId(src.mode || 'office', src.agent_id), src.platform_id || null, src.model_id || null, src.space_id || null,
    src.mcp_servers_json || '[]', src.skill_ids_json || '[]', src.system_prompt || null,
    0, normalizePermissionMode(src.permission_mode, executionProfile), executionProfile, src.mode || 'office', src.modes_json || null, src.task_type || null,
    null, CONV_SOURCE_FORK, metaJson, now, now,
  );

  const copyMsg = db.prepare(
    'INSERT INTO message (id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id, reasoning_content, system_prompt_snapshot, tokens, data_view_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const tx = db.transaction(() => {
    for (let i = 0; i < upto; i++) {
      const m = msgs[i];
      copyMsg.run(uuid(), newId, m.user_id, m.role, m.content, m.tool_calls_json || null, m.tool_call_id || null,
        m.reasoning_content || null, m.system_prompt_snapshot || null, m.tokens || 0, m.data_view_json || null, m.created_at);
    }
  });
  tx();

  const row = db.prepare('SELECT * FROM conversation WHERE id = ?').get(newId);
  res.json({ data: { conversation: row, copiedMessages: upto } });
});

// PATCH /api/conversations/:id
router.patch('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const existing = db.prepare('SELECT * FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!existing) { res.status(404).json({ error: '会话不存在' }); return; }

  // ★ 归档 = 完全只读（对齐 ChatGPT / Claude / WorkBuddy 的稳定语义：归档后不可改名、
  //   不可换模型、不可挪空间，要改先取消归档 —— 没有任何特例）。
  //   此前留了「仅改名放行」的口子，那是我自己发明的语义，业界没有这种组合。
  //   回收站内的会话对外不可见，一律 404。
  const guard = writableGuard(cid, userId);
  if (guard === 'not_found' || guard === 'trashed') { res.status(404).json({ error: '会话不存在' }); return; }
  if (guard === 'archived') {
    res.status(409).json({ error: 'CONVERSATION_ARCHIVED', message: '会话已归档（只读），取消归档后才能修改' });
    return;
  }

  const sets: string[] = [];
  const vals: any[] = [];
  const bodyFields: Record<string, string> = { title: 'title', platformId: 'platform_id', modelId: 'model_id', systemPrompt: 'system_prompt' };
  for (const [key, col] of Object.entries(bodyFields)) {
    if (req.body[key] !== undefined) { sets.push(`${col} = ?`); vals.push(req.body[key]); }
  }
  // ★ 2026-12-30：PATCH 改 agentId 也不得把会话绑到模式外智能体（否则 UI 又显示错人）
  if (req.body.agentId !== undefined) {
    const requested = req.body.agentId === WEB_CONNECTOR_AGENT_ID
      ? WEB_CONNECTOR_AGENT_ID
      : resolveAllowedModeAgentId(existing.mode, req.body.agentId);
    sets.push('agent_id = ?');
    vals.push(requested);
  }
  // taskType：任务级任务类型（「父任务」层：多任务目录里给本条任务换一条子线）。
  //   传 null/空串 = 清掉，回落到跟随目录（space.task_type）。
  //   ★ 实时生效靠注入侧每次读库（llm-task-manager 取 conversation.task_type ?? space.task_type），
  //     这里只落库，不复制一份到内存 —— 两处各存一份必然漂移。
  if (req.body.taskType !== undefined) {
    sets.push('task_type = ?');
    vals.push(req.body.taskType ? String(req.body.taskType) : null);
  }
  // modes（额外可见模式，2026-12-13）：传数组即整体覆盖 modes_json；空数组 → NULL（仅主 mode）。
  //   ★ 不改 mode 列：主归属仍是创建模式，智能体绑定等既有语义不受影响。
  if (req.body.modes !== undefined) {
    const cleaned = Array.isArray(req.body.modes)
      ? Array.from(new Set((req.body.modes as unknown[]).filter((x): x is string => typeof x === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(x))))
      : [];
    sets.push('modes_json = ?');
    vals.push(cleaned.length ? JSON.stringify(cleaned) : null);
  }
  // ★ 标题来源收口（2026-10-11）：只要本次 PATCH 带了 title，就一律视为用户手动改名
  //   → title_source 强制置 'user'（LLM 自动生成的标题是 title_source='auto'/'llm' 行，
  //   永不会再被服务端生成逻辑覆盖）。前端无需感知该字段，服务端收口防伪造。
  if (req.body.title !== undefined) { sets.push('title_source = ?'); vals.push('user'); }
  // spaceId：支持移动会话到空间（传 null/空字符串归"未归类"）
  if (req.body.spaceId !== undefined) {
    sets.push('space_id = ?');
    vals.push(req.body.spaceId || null);
  }
  // permissionMode：会话级工具权限（readonly/default/full），非法值 fail-safe 归一化为 readonly
  if (req.body.permissionMode !== undefined) {
    const nextMode = normalizePermissionMode(req.body.permissionMode);
    sets.push('permission_mode = ?');
    vals.push(nextMode);
    // ★ 实时生效（2026-10-06）：同会话 running 任务立即按新模式运行时拦截
    setRunningTaskPermissionMode(cid, nextMode);
  }
  // taskPlan：任务计划落盘（task_plan/task_step 卡片刷新/换设备后恢复）。null = 清除
  // ★ 镜像写工作目录 plan.md（跨会话接力，2026-09-30）：task_plan_json 挂在会话行上，
  //   新会话读不到 —— 计划必须同时落在目录维度（与 decisions.md/progress.md 同族）。
  //   异步 fire-and-forget：文件写入失败不影响 PATCH 本身（fail-safe）。
  // ★ 2026-10-23：前端已不再 PATCH taskPlan（计划写者只有服务端）；本分支仅为兼容旧客户端，
  //   用户显式「清除计划」走 DELETE /:id/plan（同时删 plan.md）。
  if (req.body.taskPlan !== undefined) {
    let planForFile: any = null;
    if (req.body.taskPlan === null) {
      sets.push('task_plan_json = ?'); vals.push(null);
      planForFile = null;
    } else if (req.body.taskPlan && typeof req.body.taskPlan === 'object' && Array.isArray(req.body.taskPlan.steps)) {
      const json = JSON.stringify(req.body.taskPlan);
      sets.push('task_plan_json = ?'); vals.push(json);
      planForFile = req.body.taskPlan;
    }
    if (planForFile !== undefined) {
      const planSnapshot = planForFile;
      const cidForFile = cid;
      void writeTaskPlanFile(cidForFile, planSnapshot).catch(() => { /* 已在 writeTaskPlanFile 内 fail-safe */ });
    }
  }
  if (req.body.mcpServerIds !== undefined || req.body.mcpDisabledTools !== undefined) {
    const serverIds = req.body.mcpServerIds ?? (() => {
      try { const parsed = JSON.parse(existing.mcp_servers_json || '[]'); return Array.isArray(parsed) ? (typeof parsed[0] === 'string' ? parsed : parsed.map((x: any) => x.serverId || x.id || '').filter(Boolean)) : []; }
      catch { return []; } 
    })();
    const disabled = req.body.mcpDisabledTools || {};
    const serversJson = serverIds.map((sid: string) => ({
      serverId: sid,
      disabledTools: disabled[sid] || [],
    }));
    sets.push('mcp_servers_json = ?'); vals.push(JSON.stringify(serversJson));
  }
  if (req.body.skillIds !== undefined) { sets.push('skill_ids_json = ?'); vals.push(JSON.stringify(req.body.skillIds)); }
  // 会话级自定义工具挂载。
  // ★ 为什么必须在这里支持（2026-09-29 自检发现）：`api_conversation_setup` 能写
  //   `custom_tool_ids_json`，但**前端 PATCH 会话时没有对应字段** → 前端那套
  //   `getMergedMounts().customToolIds` 合并逻辑算出来的结果**存不进去**，属于半套实现。
  //   补上后"模型造工具→挂到当前会话"与"用户在 UI 改挂载"走同一条落库路径。
  if (req.body.customToolIds !== undefined) {
    const ids: unknown = req.body.customToolIds;
    sets.push('custom_tool_ids_json = ?');
    vals.push(JSON.stringify(Array.isArray(ids) ? ids.map(String) : []));
  }
  if (req.body.builtinToolIds !== undefined) {
    // 工作流工具（wf_*）挂载上限校验。
    // 为什么要有上限：每个 wf_* 工具都带完整参数 schema，挂太多会占满上下文、
    // 且模型在十几个相似流水线里选择时准确率明显下降。超出直接拒绝并说明，不静默截断。
    const ids: unknown = req.body.builtinToolIds;
    if (Array.isArray(ids)) {
      const wfIds = ids.filter((x) => typeof x === 'string' && x.startsWith(WF_TOOL_PREFIX));
      if (wfIds.length > MAX_WF_TOOLS_PER_CONVERSATION) {
        res.status(400).json({
          error: `一次最多挂载 ${MAX_WF_TOOLS_PER_CONVERSATION} 个工作流（当前 ${wfIds.length} 个）—— 挂太多会让模型难以选择`,
        });
        return;
      }
    }
    sets.push('builtin_tool_ids_json = ?'); vals.push(JSON.stringify(ids));
  }
  // 发布项目绑定（7b）：null = 解绑；字符串 = 发布项目 id（项目本身由 ops-shell 管）
  if (req.body.releaseProjectId !== undefined) {
    const rp = req.body.releaseProjectId;
    if (rp !== null && typeof rp !== 'string') {
      res.status(400).json({ error: 'releaseProjectId 必须是字符串或 null' });
      return;
    }
    sets.push('release_project_id = ?');
    vals.push(rp ? String(rp).trim() : null);
  }
  // 运维会话绑定的服务器连接（2026-10-21）：null = 解绑；字符串 = 连接 id。
  // 窗口切连接时同步落库，下次点开这条会话才能自动连回同一台服务器。
  if (req.body.opsConnectionId !== undefined) {
    const oc = req.body.opsConnectionId;
    if (oc !== null && typeof oc !== 'string') {
      res.status(400).json({ error: 'opsConnectionId 必须是字符串或 null' });
      return;
    }
    sets.push('ops_connection_id = ?');
    vals.push(oc ? String(oc).trim().slice(0, 128) : null);
  }
  if (req.body.pinned !== undefined) { sets.push('pinned = ?'); vals.push(req.body.pinned ? 1 : 0); }
  if (sets.length === 0) { res.json({ data: existing }); return; }

  sets.push('updated_at = ?'); vals.push(Date.now());
  vals.push(cid);
  db.prepare(`UPDATE conversation SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const row = db.prepare('SELECT * FROM conversation WHERE id = ?').get(cid);
  res.json({ data: row });
});

// DELETE /api/conversations/clear —— 设置页「清空缓存」。
//
// ★ 2026-10-16 语义变更（原实现是**永久删除全部会话及其消息**，和用户心里
//   「清空列表」的预期不符：一旦点了，包括刚归档的重要会话在内全部不可恢复）。
//   现在改为「全部会话移入回收站」——列表照样清空，但随时能从回收站整体还原。
//   真要永久抹掉请走 DELETE /trash（清空回收站）。
router.delete('/clear', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const r = db.prepare(
    'UPDATE conversation SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL',
  ).run(Date.now(), userId);
  res.json({ ok: true, moved: r.changes, trashed: true });
});

// DELETE /api/conversations/trash —— 永久清空回收站（不可恢复，前端必须二次确认）
router.delete('/trash', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const n = emptyTrash(userId);
  res.json({ ok: true, removed: n });
});

// POST /api/conversations/:id/restore —— 从回收站恢复
router.post('/:id/restore', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  if (!restoreRow(cid, userId)) { res.status(404).json({ error: '会话不存在或不在回收站' }); return; }
  res.json({ ok: true });
});

// POST /api/conversations/:id/archive —— 归档（可逆，数据全留，会话变只读）
// body.archived=false 即取消归档（同一个端点两个方向，避免两个端点两处漂移）
router.post('/:id/archive', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const archived = req.body?.archived !== false;
  if (!setArchivedRow(cid, userId, archived)) {
    res.status(404).json({ error: '会话不存在、或在回收站里（回收站内的会话请先恢复）' });
    return;
  }
  res.json({ ok: true, archived });
});

router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const existing = db.prepare('SELECT * FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!existing) { res.status(404).json({ error: '会话不存在' }); return; }
  // 已在回收站 ⇒ 这条就是「永久删除」（与回收站里的永久删除同一语义，走同一出口）
  if (existing.deleted_at) { hardDeleteRow(cid); res.json({ ok: true, permanent: true }); return; }
  if (!softDeleteRow(cid, userId)) { res.status(404).json({ error: '会话不存在' }); return; }
  res.json({ ok: true, trashed: true });
});

// DELETE /api/conversations/:id/permanent —— 显式永久删除（绕过回收站，前端需二次确认）
router.delete('/:id/permanent', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const existing = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!existing) { res.status(404).json({ error: '会话不存在' }); return; }
  hardDeleteRow(cid);
  res.json({ ok: true, permanent: true });
});

// GET /api/conversations/:id/messages
// 历史会话还原接口：不携带 system_prompt_snapshot（快照可能很大，且只有查看提示词时才需要）。
// 需要快照时走独立按需接口 GET /api/messages/:mid/snapshot。
// ★ 列清单统一取自 db.ts:MESSAGE_LIST_COLS —— 与 llm-task-manager 的 ReAct 热路径**共用同一常量**，
//   避免"同一语义两处各写一份"的漂移（本项目既有教训）。
// ── ★★★ 压缩历史（D8，2026-10-09）─────────────────────────────────────────
// 压缩是**增量累积**的（新摘要吸收旧摘要），但读取只认**最新一条** →
// "压了什么、压到第几轮"对用户完全不可见（只看到一个"已压缩 N 次"计数）。
// `insertMessageSummary` 注释写着"追加不覆盖，保留历史以便回滚/审计"，
// 而 `deleteMessageSummariesAfter`（回滚）**生产零调用** —— 存了历史却没有读的出口。
// 这两条路由补上那个出口：列历史 + 回退到某个压缩点（**原文一字未动**，非破坏性）。

// ── ★★★ 手动压缩（D3-转，2026-10-10）───────────────────────────────────────
// POST /api/conversations/:id/compact —— 用户主动「现在压一下」。
// ★ 与自动压缩**同一条流水线**（`buildContextView` + `forceCompress`），
//   不另写压缩实现；摘要仍落 `message_summary`（可在压缩历史里看到、可回退）。
// ★ 返回压缩后的统计供前端回显（压了多少条 / 摘要预览）。
router.post('/:id/compact', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  // ★ 拒绝在任务运行中手动压缩：压缩会写 message_summary，与主循环每步的压缩并发会互相干扰。
  //   （用户想压时任务通常是空闲态；正在跑的任务本就由自动压缩覆盖。）
  const running = (() => {
    try {
      const rows = db.prepare('SELECT status FROM conversation WHERE id = ?').get(cid) as any;
      return rows?.status === 'running';
    } catch { return false; }
  })();
  if (running) { res.status(409).json({ error: '任务正在运行中，无需手动压缩（自动压缩已覆盖）；请等空闲后再试' }); return; }
  try {
    const r = await compressConversationNow(cid, userId);
    if (!r.ok) { res.status(400).json({ error: r.error || '压缩失败' }); return; }
    res.json({ data: { compacted: !!r.compacted, coveredCount: r.coveredCount || 0, summaryPreview: (r.summary || '').slice(0, 200) } });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || '压缩失败' });
  }
});

// GET /api/conversations/:id/summaries —— 列出压缩历史（新→旧，最多 20 条）
router.get('/:id/summaries', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const items = listMessageSummaries(cid, 20).map((s) => ({
    id: s.id,
    // 不返回摘要全文（可能很长）：给前 200 字预览 + 覆盖的消息条数
    preview: s.summary.slice(0, 200),
    coveredCount: s.messageIds.length,
    tokens: s.tokens,
    createdAt: s.createdAt,
    // 是否**当前生效**（读取路径只认最新一条）
    active: false,
  }));
  if (items.length) items[0].active = true;
  res.json({ items, total: items.length });
});

// POST /api/conversations/:id/summaries/:summaryId/rollback —— 回退到该压缩点（保留该条，删其之后）
// ★ 非破坏性：只删 message_summary 行，**message 表一字未动** → 原文始终完整。
//   回退后该条成为"最新"，下一轮上下文按它重建（等价于"回到那次压缩的状态"）。
router.post('/:id/summaries/:summaryId/rollback', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const sid = req.params.summaryId;
  // 先校验该摘要确属本会话（避免跨会话误删）—— deleteMessageSummariesAfter 内部也会校验，
  // 但这里显式查一次以便给出明确错误（否则"删了 0 条"分不清是"不存在"还是"已是最新"）。
  const exists = listMessageSummaries(cid, 100).some((s) => s.id === sid);
  if (!exists) { res.status(404).json({ error: '该压缩记录不存在或不属于本会话' }); return; }
  const removed = deleteMessageSummariesAfter(cid, sid);
  res.json({ ok: true, removed, note: '已回退压缩记录（对话原文未改动，下一轮按该压缩点重建上下文）' });
});

// GET /api/conversations/:id/context-breakdown?agentId=
// 上下文分段估算（2026-10-06，对齐 WorkBuddy 同款分类）：系统级提示 / 工具定义与描述 /
// 技能级 MCP / 对话内容。全部为 estimateTokens 估算值（与前端 tokenCount 同口径，非 API 精确值）。
// skill 子目录文件不计入（按需 file_read，不占常驻上下文）。
router.get('/:id/context-breakdown', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT agent_id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const agentId = (typeof req.query.agentId === 'string' && req.query.agentId) || conv.agent_id || null;
  try {
    // 系统级提示：agent 提示词 + skills 流程指引 + 子智能体清单 + 应用指引等（不含工具 schema）
    const systemPrompt = buildSystemPromptForBackend(agentId, userId, undefined, { conversationId: cid });
    const system = estimateTokens(systemPrompt);
    // 工具定义与描述：模型真正看到的工具面（含 schema）；MCP 工具单独拆「技能级 MCP」
    const tools = buildToolsForBackend(agentId, userId, { conversationId: cid }) as any[];
    let toolsTokens = 0;
    let mcpTokens = 0;
    for (const t of tools || []) {
      const est = estimateTokens(JSON.stringify(t));
      const name = String(t?.function?.name || t?.name || '');
      if (name.startsWith('mcp_')) mcpTokens += est;
      else toolsTokens += est;
    }
    // Skill 流程指引（挂载 skill 的截断 body）：系统提示的组成部分，单独拆「Skill」类
    let skillTokens = 0;
    try {
      const ids = new Set<string>();
      const agentRow = agentId ? (db.prepare('SELECT skill_ids FROM agent WHERE id = ?').get(agentId) as any) : null;
      const convRow = db.prepare('SELECT skill_ids_json FROM conversation WHERE id = ?').get(cid) as any;
      try { for (const x of JSON.parse(convRow?.skill_ids_json || '[]')) ids.add(String(x)); } catch { /* 无挂载 */ }
      try { for (const x of JSON.parse(agentRow?.skill_ids || '[]')) ids.add(String(x)); } catch { /* 无挂载 */ }
      for (const sid of ids) {
        // ★ 口径必须与真正的技能注入查询一致（llm-task-manager 的
        //   `WHERE id = ? AND (user_id = ? OR user_id IS NULL OR is_public = 1)`）。
        //   内置技能种在 guest 名下靠 is_public=1 下发给所有登录用户；这里若漏掉
        //   is_public，分段面板会把「实际已注入」的内置技能算成 0，与生效情况对不上。
        const sk = db.prepare('SELECT body, enabled FROM skill WHERE id = ? AND (user_id = ? OR user_id IS NULL OR is_public = 1)').get(sid, userId) as any;
        if (!sk?.enabled) continue;
        // 与注入口径一致：truncateSkillBody 截断 2000 字 + 参考资料指针
        skillTokens += estimateTokens((sk.body || '').slice(0, 2400));
      }
    } catch { /* 估算失败不计入 */ }
    // 对话内容：历史消息正文 + 推理
    const rows = db.prepare('SELECT content, reasoning_content FROM message WHERE conversation_id = ?').all(cid) as any[];
    let messages = 0;
    for (const r of rows) messages += estimateTokens(r?.content || '') + estimateTokens(r?.reasoning_content || '');
    res.json({ data: { system, tools: toolsTokens, mcp: mcpTokens, skill: skillTokens, messages } });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || '上下文分段计算失败' });
  }
});

// ── 消息流的两层口径（2026-10-24）──
/** 顶层行：主链路消息（中间步骤 / 工具回执都算），子智能体明细不算 */
const TOP_LEVEL_SQL = "(parent_tool_call_id IS NULL OR parent_tool_call_id = '')";
/** 页面显示消息：user 气泡 + 无工具调用的 assistant 回答（= 用户要的「概览 + 最终回答」） */
const DISPLAY_MESSAGE_SQL = `${TOP_LEVEL_SQL} AND (role = 'user' OR (role = 'assistant'
    AND (tool_calls_json IS NULL OR tool_calls_json = '' OR tool_calls_json = '[]')))`;

// GET /api/conversations/:id/messages
// 分页协议（2026-10-11，为解决 403 条消息全量拉取导致渲染主线程饱和）：
//   - 不带参数：全量返回（旧行为，向后兼容，老调用方不受影响）
//   - 带 limit：返回**最新** limit 条（ASC 排列），附 hasMore / oldestCursor
//   - limit + before + beforeId：向前翻页，取 (created_at, id) 组合游标**之前**的一页
//     ★ 游标必须是组合键：流式批量插入同毫秒多条消息常见，单时间戳游标会漏消息
//   - 排序统一 created_at ASC, id ASC（确定性次序，同毫秒内按 id 稳定，游标才能对齐）
//
// ★★★ 2026-10-24 分页口径修订（用户实报「怎么还是拉取所有消息？工具执行详情不能算到
//   页面显示消息里面」）：
//   limit 数的必须是「**页面显示消息**」，不是原始行。
//
//   实测会话 d2f1c43a：2098 行里 **1862 行是子智能体/工具执行明细**，
//   真正显示在页面上的只有 13 条（user + 纯文本 assistant）。
//   按行数分页时，`limit=50` 会被明细全部占满 ⇒ 首屏一条 user 都没有 ⇒
//   窗口重载/重开会话后「我发的任务没了」（配合渲染看门狗的重载，用户实报本现象）。
//   为了防止首屏没轮头，前端一度"向前补页直到找到 user"，结果又把上千条明细拉回来 ——
//   错的不是补页，是口径。
//
//   新口径：
//     · 计数单位 = 顶层（parent_tool_call_id 为空）的 user + 无 toolCalls 的 assistant
//       = 页面上的"消息气泡"；
//     · 返回内容 = 窗口内的**顶层**行 —— 包含中间 assistant 步骤与工具回执（工具卡片、
//       步骤状态需要它们），但**不包含子智能体明细**（parent_tool_call_id 非空，
//       那是工具执行详情，不属于页面消息流）；
//     · hasMore = 窗口之前还有顶层行（不拿明细行充数）。
//   ★ 无 limit 的全量分支保持旧行为不变（兼容老调用方 / 导出等场景）。
router.get('/:id/messages', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }

  const limitRaw = req.query.limit;
  if (limitRaw === undefined) {
    const rows = db.prepare(
      `SELECT ${MESSAGE_LIST_COLS}, agent_id, data_view_json FROM message WHERE conversation_id = ? ORDER BY created_at ASC, id ASC`,
    ).all(cid);
    res.json({ data: rows });
    return;
  }

  const limit = Number(limitRaw);
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1 || limit > 500) {
    res.status(400).json({ error: 'limit 必须是 1-500 的整数' });
    return;
  }

  const before = req.query.before !== undefined ? Number(req.query.before) : null;
  const beforeId = typeof req.query.beforeId === 'string' ? req.query.beforeId : null;
  if (before !== null && (!Number.isFinite(before) || !Number.isInteger(before))) {
    res.status(400).json({ error: 'before 必须是毫秒时间戳整数' });
    return;
  }
  if ((before === null) !== (beforeId === null)) {
    res.status(400).json({ error: 'before 与 beforeId 必须成对提供' });
    return;
  }

  // ① 窗口下界：本页**最旧的那条显示消息**（= 更早的显示消息里的第 limit 条）
  //    OFFSET = limit - 1：页内正好含 limit 条显示消息
  const boundarySql = before !== null
    ? `SELECT created_at, id FROM message
       WHERE conversation_id = ? AND ${DISPLAY_MESSAGE_SQL}
         AND (created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC LIMIT 1 OFFSET ?`
    : `SELECT created_at, id FROM message
       WHERE conversation_id = ? AND ${DISPLAY_MESSAGE_SQL}
       ORDER BY created_at DESC, id DESC LIMIT 1 OFFSET ?`;
  const boundaryArgs: any[] = before !== null
    ? [cid, before, before, beforeId, limit - 1]
    : [cid, limit - 1];
  const boundary = db.prepare(boundarySql).get(...boundaryArgs) as { created_at: number; id: string } | undefined;

  // ② 只取「页面显示消息」（user 气泡 + 无工具的 assistant 回答）。
  //    中间步骤 / 工具回执 / 子智能体明细一律不进首屏 —— 用户要的是「概览 + 最终回答」，
  //    执行详情在展开某一轮时再按需拉（见下方 /:id/messages/round/:userMessageId）。
  const where: string[] = ['conversation_id = ?', DISPLAY_MESSAGE_SQL];
  const args: any[] = [cid];
  if (boundary) {
    where.push('(created_at > ? OR (created_at = ? AND id >= ?))');
    args.push(boundary.created_at, boundary.created_at, boundary.id);
  }
  if (before !== null) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    args.push(before, before, beforeId);
  }
  const rows = db.prepare(
    `SELECT ${MESSAGE_LIST_COLS}, agent_id, data_view_json FROM message WHERE ${where.join(' AND ')}
     ORDER BY created_at ASC, id ASC`,
  ).all(...args) as any[];

  // ③ hasMore：还有更早的显示消息
  const oldest = rows.length > 0 ? rows[0] : null;
  const hasMore = oldest
    ? !!db.prepare(
      `SELECT 1 FROM message WHERE conversation_id = ? AND ${DISPLAY_MESSAGE_SQL}
         AND (created_at < ? OR (created_at = ? AND id < ?)) LIMIT 1`,
    ).get(cid, oldest.created_at, oldest.created_at, oldest.id)
    : false;

  // ④ 每轮的过程规模（概览条要用）：首屏不拉明细，但仍要能显示"N 步 · M 次工具调用"。
  //    一次扫描（只取判型列，不带正文），按"最近一条顶层 user"归属到轮。
  const roundMeta: Record<string, { steps: number; tools: number; sub: number }> = {};
  if (rows.length > 0) {
    const scan = db.prepare(
      `SELECT id, role, parent_tool_call_id,
              (tool_calls_json IS NOT NULL AND tool_calls_json != '' AND tool_calls_json != '[]') AS has_tc
         FROM message WHERE conversation_id = ? AND created_at >= ?
         ORDER BY created_at ASC, id ASC`,
    ).all(cid, oldest.created_at) as any[];
    let cur: string | null = null;
    for (const m of scan) {
      const isSub = !!m.parent_tool_call_id;
      if (!isSub && m.role === 'user') {
        const roundId = String(m.id);
        cur = roundId;
        roundMeta[roundId] = { steps: 0, tools: 0, sub: 0 };
        continue;
      }
      if (!cur) continue;
      if (isSub) { roundMeta[cur].sub++; continue; }
      // 只数「中间步骤」（带工具调用的 assistant）；最终回答不算过程
      if (m.role === 'assistant' && !!m.has_tc) roundMeta[cur].steps++;
      else if (m.role === 'tool') roundMeta[cur].tools++;
    }
  }
  res.json({
    data: rows,
    hasMore,
    oldestCursor: oldest ? { createdAt: oldest.created_at, id: oldest.id } : null,
    roundMeta,
  });
});

/**
 * GET /api/conversations/:id/messages/round/:userMessageId
 *
 * 单轮执行详情（2026-10-24，用户：「都是概览信息和最终大模型的响应就好了」「展开时再拉」）。
 *
 * 首屏只下发显示消息；点开某一轮的「执行过程」时才拉这一轮的中间步骤与工具回执：
 *   · 范围 = 该 user 消息之后、下一条顶层 user 消息之前；
 *   · 只取顶层行（子智能体明细仍不下发 —— 那是 call_agent 卡片自己的"加载结果"范畴）。
 * 幂等、无副作用；前端按消息 id 去重合并。
 */
router.get('/:id/messages/round/:userMessageId', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }

  const anchor = db.prepare(
    `SELECT id, created_at FROM message
      WHERE conversation_id = ? AND id = ? AND role = 'user' AND ${TOP_LEVEL_SQL}`,
  ).get(cid, req.params.userMessageId) as { id: string; created_at: number } | undefined;
  if (!anchor) { res.status(404).json({ error: '轮次不存在' }); return; }

  const next = db.prepare(
    `SELECT created_at, id FROM message
      WHERE conversation_id = ? AND role = 'user' AND ${TOP_LEVEL_SQL}
        AND (created_at > ? OR (created_at = ? AND id > ?))
      ORDER BY created_at ASC, id ASC LIMIT 1`,
  ).get(cid, anchor.created_at, anchor.created_at, anchor.id) as { created_at: number; id: string } | undefined;

  const where: string[] = ['conversation_id = ?', TOP_LEVEL_SQL, '(created_at > ? OR (created_at = ? AND id > ?))'];
  const args: any[] = [cid, anchor.created_at, anchor.created_at, anchor.id];
  if (next) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    args.push(next.created_at, next.created_at, next.id);
  }
  const rows = db.prepare(
    `SELECT ${MESSAGE_LIST_COLS}, agent_id, data_view_json FROM message WHERE ${where.join(' AND ')}
     ORDER BY created_at ASC, id ASC`,
  ).all(...args) as any[];
  res.json({ data: rows });
});

/**
 * GET /api/conversations/:id/messages/sub-agent/:toolCallId
 *
 * 单个 call_agent 的子智能体内部步骤（2026-10-24，用户：「子智能体内部步骤……点击显示」）。
 * 首屏与单轮详情都不带子智能体明细；展开某个 call_agent 卡片时才拉它自己的那一段。
 */
router.get('/:id/messages/sub-agent/:toolCallId', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const callId = String(req.params.toolCallId || '');
  if (!callId) { res.status(400).json({ error: 'toolCallId 不能为空' }); return; }
  const rows = db.prepare(
    `SELECT ${MESSAGE_LIST_COLS}, agent_id FROM message
      WHERE conversation_id = ? AND parent_tool_call_id = ?
      ORDER BY created_at ASC, id ASC`,
  ).all(cid, callId) as any[];
  res.json({ data: rows });
});

// GET /api/conversations/:id/tool-result/:toolCallId
// 按需拉取单条工具回执正文（2026-10-20，工具细节懒加载）。
//
// ★ 为什么单独开接口而不是随消息列表下发：工具回执（浏览器页面正文 / file_read /
//   code_search）单条可达几十 KB，长任务累积数百条。全量随 messages 下发会把这些大文本
//   灌进渲染进程，既是内存大头，也是流式 flush 全量重扫 + 重渲的 CPU 大头（卡死主因之一，
//   见 docs/流式渲染卡顿-方案-20261020.md）。与 system_prompt_snapshot 走
//   GET /api/messages/:mid/snapshot 同一模式：列表不下发重列，展开时按需取。
router.get('/:id/tool-result/:toolCallId', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const toolCallId = req.params.toolCallId;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId);
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  const row = db.prepare(
    `SELECT content FROM message
      WHERE conversation_id = ? AND tool_call_id = ? AND role = 'tool'
      ORDER BY created_at ASC, id ASC LIMIT 1`,
  ).get(cid, toolCallId) as { content: string } | undefined;
  if (!row) { res.status(404).json({ error: '工具结果不存在' }); return; }
  res.json({ data: { toolCallId, content: row.content } });
});

// POST /api/conversations/:id/messages
router.post('/:id/messages', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  // ★ 同时读生命周期列：归档会话是**只读**的（2026-10-16 决策，对齐 ChatGPT /
  //   Anthropic Agent SDK 的 archive 语义）。前端禁用输入框只是第一道，这里必须真拦 ——
  //   否则任何绕过前端的写入（旧页面、脚本、模型自己）都能往归档会话里灌消息。
  const conv = db.prepare('SELECT id, archived_at, deleted_at FROM conversation WHERE id = ? AND user_id = ?').get(cid, userId) as any;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  if (conv.deleted_at) { res.status(409).json({ error: '会话已在回收站', code: 'CONVERSATION_TRASHED' }); return; }
  const { role, content, toolCalls, toolCallId, reasoningContent, tokens, systemPromptSnapshot,
    parentToolCallId, subAgentId, subAgentName, subAgentDepth } = req.body || {};
  if (!role) { res.status(400).json({ error: 'role 为必填项' }); return; }
  // 只拦「用户开口」这一类：assistant / tool 回执仍要允许落库 —— 任务跑到一半被归档时，
  // 后台还在补录回复，拦了会把一段对话劈成"有问无答"。
  if (conv.archived_at && role === 'user') {
    res.status(409).json({ error: '该会话已归档，恢复后才能继续对话', code: 'CONVERSATION_ARCHIVED' });
    return;
  }

  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO message (id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id, reasoning_content, system_prompt_snapshot, tokens, parent_tool_call_id, sub_agent_id, sub_agent_name, sub_agent_depth, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, cid, userId, role, content || null, toolCalls ? JSON.stringify(toolCalls) : null,
    toolCallId || null, reasoningContent || null, systemPromptSnapshot || null, tokens || 0,
    parentToolCallId || null, subAgentId || null, subAgentName || null, subAgentDepth ?? null, now);
  // ★ last_activity_at 与 updated_at 分开：前者表示"真实对话活动"（自动归档的判据），
  //   后者只是排序用。若将来给 PATCH 补刷 updated_at，用 updated_at 会让"改个名也算活跃"。
  db.prepare('UPDATE conversation SET updated_at = ?, last_activity_at = ? WHERE id = ?').run(now, now, cid);
  const row = db.prepare('SELECT * FROM message WHERE id = ?').get(id);
  res.json({ data: row });
});

// POST /api/conversations/:id/suggest-next
//
// 输入框下一步建议（2026-10-31）：前端在流式结束、输入框为空时请求一次，
// 拿到一句话显示为 ghost 文本（Tab 填入、Enter 发送）。
// ★ 失败一律返回 suggestion:null —— 建议是锦上添花，不能因为模型/网络问题让输入框报错。
// ★ 归档/回收站会话不生成（只读会话没有"下一步"）。成本与缓存策略见服务文件头。
router.post('/:id/suggest-next', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const cid = req.params.id;
  const conv = db.prepare('SELECT id, archived_at, deleted_at FROM conversation WHERE id = ? AND user_id = ?')
    .get(cid, userId) as any;
  if (!conv) { res.status(404).json({ error: '会话不存在' }); return; }
  if (conv.archived_at || conv.deleted_at) { res.json({ data: { suggestion: null, cached: false } }); return; }

  const body = (req.body || {}) as { platformId?: unknown; modelId?: unknown };
  const platformId = typeof body.platformId === 'string' ? body.platformId : undefined;
  const modelId = typeof body.modelId === 'string' ? body.modelId : undefined;
  const result = await suggestNextFor(cid, userId, { platformId, modelId });
  res.json({ data: result });
});

export default router;
