import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { setPlatformAdapter, getPluginManager, getApiToolRegistry, getToolRegistry, setCustomToolDepPreparer } from '@yan-zhi/core';
import type { PluginWsRoute } from '@yan-zhi/core';
import { ensureToolsInitialized } from './mcp/index.js';
import { isApiExecutableTool } from './mcp/api-tool-executor.js';
import { APP_GUIDE_DOCS, APP_GUIDE_VERSION, buildArtifactRelDir, buildArtifactRelDirCandidates } from '@yan-zhi/shared';
import {
  buildBuiltinGuideDocs,
  builtinGuideVersion,
  collectBuiltinGuideTools,
} from './services/builtin-guide.js';
import { ensureBuiltinAppGuide, extractEntityGraph } from './services/kb.js';
import { LEGACY_AGENT_MAX_TOKENS, LEGACY_AGENT_MAX_TOKENS_64K } from './constants.js';
import authRoutes, { seedRbac, wsUpgradeAuthorized, ensureDefaultAdmin, getAuthMode, verifyBearer, isLoopbackRequest, authMiddleware } from './auth.js';
import { getProductMode, isPersonalProduct } from './product-mode.js';
import { executionProfileForRequest, isHostedNetworkProfile } from './execution-profile.js';
import { isAllowedPathForUser } from './services/allowed-roots.js';
import oidcRoutes from './routes/oidc.js';
import feedbackRoutes from './routes/feedback.js';
import promoRoutes from './routes/promo.js';
import desktopUpdateRoutes from './routes/desktop-updates.js';
import dramaMediaRoutes from './routes/drama-media.js';
import visualStudioRoutes from './routes/visual-studio.js';
import mediaProjectsRoutes from './routes/media-projects.js';
import { platformWorkspacesRouter, publicWorkspaceRouter, workspaceAdminRouter } from './routes/workspaces.js';
import { ensureDefaultWorkspace } from './services/enterprise-workspace.js';
import { ensureDemoAccounts } from './demo-accounts.js';
import licenseRoutes from './license.js';
// 管理后台（组织/角色/用户/权限）：仅 multi 模式有意义，但路由挂载不区分模式，
// 内部 requirePerm 权限点校验保证 guest 身份（无权限）打不进来。
import adminRoutes from './routes/admin.js';
import resourceAclRoutes from './routes/resource-acl.js';
import { scanBuiltinPackages } from './plugins/builtin-packages.js';
import { installedRebinds, scanInstalledPackages } from './plugins/installed-packages.js';
import { resolveInstalledEntryPath } from './plugins/install-entry.js';
import { excludedPluginIds, routeEnabled } from './plugins/build-selection.js';
// ★ slim packaging：模式专属路由的 loader 全部来自生成表（scripts/select-backend-routes.cjs）。
//   未选模式的 `import('./routes/x.js')` 表达式在源码层不存在 ⇒ 编译产物无这条边
//   ⇒ scripts/lib/backend-prune.cjs 的静态闭包算不到它 ⇒ 可物理删除。
import { BACKEND_ROUTE_LOADERS } from './generated/build-routes.js';
import { refreshRuntimeModes } from './plugins/runtime-modes.js';
import { requireLicense, isLicenseGuardEnabled, isGuardExemptPath, extractLicenseCode, verifyLicenseCached } from './license-guard.js';
import { matchPluginWsRoute } from './plugin-ws-dispatch.js';
import { handleChatUpgrade } from './chat-ws.js';
import { attachRequestProvenance } from './services/request-provenance.js';
import {
  desktopDeviceCapabilities,
  desktopDeviceConnectionId,
  desktopWorkspaceRoot,
} from './plugins/desktop-capability.js';
import { currentDeviceExecution, runWithDeviceExecution, type DeviceCapability } from './services/device-execution.js';
import { startGoalScheduler } from './services/goal-runner.js';
import { startGoalScheduleScheduler } from './services/goal-schedule.js';
import conversationRoutes from './routes/conversations.js';
import messageRoutes from './routes/messages.js';
import spaceRoutes from './routes/spaces.js';
import fileRoutes from './routes/files.js';
import workspaceFileRoutes from './routes/workspace-files.js';
// 对比中心（文件/目录/三路/图片/表格比对 + hunk 级合并写回）
import diffRoutes from './routes/diff.js';
import { resolveArtifactDirFor, backfillRelativeArtifactPaths, backfillWindowsPathSeparators } from './services/artifact-dir.js';
import {
  findArtifactFileAcrossRootsOnSurface,
  resolveRegisteredArtifactFileOnSurface,
  streamAdapterFile,
} from './services/platform-files.js';
import { migrateModelPricingUnit } from './services/pricing-unit-migration.js';
import { downloadMediaBinary } from './services/media-fetch.js';
import platformRoutes, { migrateLegacyLocalPlatformRows } from './routes/platforms.js';
import { seedBuiltinWorkflowAgents, ensureBuiltinWorkflowModel, cleanupLegacyDiagAgents } from './builtin-workflow-agents.js';
import { ensureLocalModelPlatforms } from './services/local-model-platforms.js';
import { markOrphanWorkflowRunsInterrupted } from './workflow-runner.js';
import { markOrphanPlanItemsInterrupted } from './services/plan-runner.js';
import { syncWorkflowTools } from './services/workflow-tool-registry.js';
import { registerAutomationTools } from './services/automation-tools.js';
import { registerSystemMonitorTools } from './services/system-monitor-tools.js';
import { registerSecurityDiffTool } from './services/security-diff-tool.js';
import { registerCodeVideoPreviewTool } from './services/code-video-preview-tool.js';
import {
  emitConversationEvent, markOrphanTasksInterrupted, resumeWorkflowDeliveries,
  flushRunningTaskSnapshots, autoResumeResumableTasks, startTaskLeaseHeartbeat,
  pauseTasksForResourcePressure, resumeTasksAfterResourcePressure,
  getTasksPausedByResourcePressure,
} from './llm-task-manager.js';
import {
  readSystemPressure, classifyPressure, initialPressureState, pressureThresholdsFromEnv,
  pressurePausePolicyFromEnv, updatePressureRuntime, resetPressureRuntime, getPressureRuntime,
  type PressureState, type PressureThresholds, type PressurePausePolicy,
} from './services/system-pressure.js';
import { recordPressureSample } from './services/system-pressure-history.js';
import { maybeRecordProcessAttribution } from './services/system-process-attribution.js';
import { checkpointWal } from './services/task-snapshot.js';
import agentRoutes from './routes/agents.js';
import marketplaceHubRoutes from './routes/marketplace-hub.js';
import agentTeamRoutes from './routes/agent-teams.js';
import selfEvolutionRoutes from './routes/self-evolution.js';
import runtimeContextRoutes from './routes/runtime-context.js';
import agentJobRoutes from './routes/agent-jobs.js';
import workcellRoutes from './routes/workcells.js';
import contextPreviewRoutes from './routes/context-preview.js';
import crossSessionSearchRoutes from './routes/cross-session-search.js';
import sceneConfigRoutes from './routes/scene-configs.js';
// 任务类型配置（2026-10-14）：动态创建任务类型 = 流程 + 智能体 + skill 挂载 + 父任务
import taskTypeRoutes from './routes/task-types.js';
// ★ workflow / automation / live / learning-{culture,music,zhouyi} 已改为「选择集 gate + 动态 import」
//   （build/backend-routes.catalog.json），不在本段静态 import。详见 mountOptionalRoute。
import mcpRoutes, { mcpOAuthCallbackRouter } from './routes/mcp.js';
import mcpCredentialRoutes from './routes/mcp-credentials.js';
import vaultRoutes from './routes/vault.js';
import auditRoutes from './routes/audit.js';
import webWatchRoutes from './routes/web-watch.js';
import mcpAccessKeyRoutes from './routes/mcp-access-keys.js';
import gatewayKeyRoutes from './routes/gateway-keys.js';
import gatewayAdminRoutes from './routes/gateway-admin.js';
import gatewayMediaRouter from './routes/gateway-media.js';
import gatewayGeminiRouter from './routes/gateway-gemini.js';
import localGatewayRouter from './routes/local-gateway.js';
import { createInboundMcpRouter } from './mcp/inbound-server.js';
import skillRoutes from './routes/skills.js';
import skillDraftRoutes from './routes/skill-drafts.js';
import skillDistributionRoutes from './routes/skill-distribution.js';
import toolsRoutes from './routes/tools.js';
import toolMarketplaceRoutes from './routes/tool-marketplace-sources.js';
import skillMarketplaceRoutes from './routes/skill-marketplace-sources.js';
import agentMarketplaceRoutes from './routes/agent-marketplace-sources.js';
import marketplaceRoutes from './routes/marketplace.js';
import pageGameRoutes from './routes/page-game.js';
import backgroundJobRoutes from './routes/background-jobs.js';
import peersRoutes from './routes/peers.js';
import lanRoutes from './routes/lan.js';
import verificationCodeRoutes from './routes/verification-codes.js';
import clipboardSyncRoutes from './routes/clipboard-sync.js';
import notificationRoutes from './routes/notifications.js';
import transferRoutes from './routes/transfer.js';
import kvmRoutes from './routes/kvm.js';
import { handleDeviceWsUpgrade } from './services/device-channel.js';
import deviceRoutes from './routes/devices.js';
import imRoutes from './routes/im.js';
import kbRoutes from './routes/kb.js';
import mcpBridgeRoutes from './mcp/index.js';
import previewRoutes from './routes/preview.js';
import officeRoutes from './routes/office.js';
import onlyofficeRoutes from './routes/onlyoffice.js';
import workspaceRoutes from './routes/workspace.js';
import memoryRoutes from './routes/memory.js';
// 学习模式（docs/英语学习模式方案-2026-11-08.md）：档案/词书关卡/闯关/错误本/上下文注入
// ★ 刻意**不**进 gate：ChatInputArea.vue 的语音输入调 /api/learning/voice（基座组件，
//   chat 与 design-studio 的 AI 助手都用它），裁掉会打断未选模式之外的功能。
import learningRoutes from './routes/learning.js';
import learningVideoRoutes from './routes/learning-video.js';
import voiceRoutes from './routes/voice.js';
// 传统文化 / 音乐 / 周易：仅学习模式内消费，已改为选择集 gate + 动态 import。
// 笔记（docs/笔记功能方案-2026-11-14.md）：笔记/计划/收藏/到期提醒
import noteRoutes from './routes/notes.js';
import ledgerRoutes from './routes/ledger.js';
import calendarRoutes from './routes/calendar.js';
import wellbeingRoutes from './routes/wellbeing.js';
import contactsRoutes from './routes/contacts.js';
import deviceLocationRoutes from './routes/device-location.js';
import mailRoutes from './routes/mail.js';
import reminderRoutes from './routes/reminders.js';
import newsRoutes from './routes/news.js';
import sentimentRoutes from './routes/sentiment.js';
import researchRoutes from './routes/research.js';
import scheduledTaskRoutes from './routes/scheduled-tasks.js';
import taskBoardRoutes from './routes/task-board.js';
import goalScheduleRoutes from './routes/goal-schedules.js';
import goalGovernanceRoutes from './routes/goal-governance.js';
// 浏览器「页面指令」库（2026-10-16 · 页面内对话与页面指令方案 §5 P1）——
// 挂在与 /api/browser 同级的独立路径：移动端 /api/browser 被 501 拦住，指令库不该被连坐。
import pageCommandRoutes from './routes/page-commands.js';
import pageAssetRoutes from './routes/page-assets.js';
import pageDatasetRoutes from './routes/page-datasets.js';
import userHookRoutes from './routes/user-hooks.js';
import ollamaMarketRoutes from './routes/ollama-market.js';
import ttsPackRoutes from './routes/tts-packs.js';
// 直播模式已改为选择集 gate + 动态 import（live / game-studio 共用 /api/live/danmaku）。
// 本地资源安装（2026-10-22）：通道 A（用户点击）的统一入口，
// 与 install_resource 工具共用同一套 install()
import installRoutes from './routes/install.js';
import pluginRoutes, { pluginAssetsRouter, PLUGINS_DIR } from './routes/plugins.js';
import pluginDraftsRouter from './routes/plugin-drafts.js';
import { createDraft } from './services/plugin-drafts.js';
import datasourceRoutes from './routes/datasources.js';
import sqlConsoleRoutes from './routes/sql-console.js';
import localConsoleRoutes from './routes/local-console.js';
import deviceDebugRoutes from './routes/device-debug.js';
// 系统信息（当前数据目录等）——「关于」页展示「跑在哪套数据上」
// ★ 不受 MOBILE_MODE 限制：移动端同样需要知道数据落在哪
import systemRoutes, { adminSystemRouter } from './routes/system.js';
import queryContractRoutes from './routes/query-contract.js';
import dashboardRoutes from './routes/dashboards.js';
import documentTypeRoutes from './routes/document-types.js';
import ontologyRoutes from './routes/ontologies.js';
import llmProxyRoutes from './routes/llm-proxy.js';
import subscriptionRoutes from './routes/subscriptions.js';
import llmTaskRoutes from './routes/llm-tasks.js';
// 无头执行（对标 codex exec）：一次性跑完任务返回 JSON，供 CI / 脚本调用（2026-10-19）
import execRoutes from './routes/exec.js';
import publishQueueRoutes from './routes/publish-queue.js';
import publishingRoutes from './routes/publishing.js';
import llmLogsRoutes from './routes/llm-logs.js';
// 模型候选池三层配置（model-candidate-pools）：global/platform/agent 读写集中一处
import modelPoolRoutes from './routes/model-pools.js';
import costBudgetRoutes from './routes/cost-budget.js';
import modelOnboardingRoutes from './routes/model-onboarding.js';
import hooksRoutes from './routes/hooks.js';
import reviewerSettingsRoutes from './routes/reviewer-settings.js';
import kbWorkbenchRoutes from './routes/kb-workbench.js';
// 知识工作台三角色 LLM 执行器（编纂员/问答员/审计员 —— 直调 LlmClient，不走 agent 运行时）
import { registerKbAgentExecutors } from './services/kb-agents.js';
import { enterpriseAdminRouter, enterpriseOAuthRouter, enterpriseRuntimeRouter, enterpriseUserRouter } from './routes/enterprise.js';
import {
  currentRepositoryBackend, getEnterpriseRepository, startRuntimeRepositoryJanitor,
} from './enterprise/repository.js';
import { handleRuntimeWsUpgrade } from './enterprise/runtime-ws.js';
import { ensureEnterpriseSchema } from './enterprise/schema.js';
// 远程控制 / 皮肤 / 运维 / 店铺 / 安全 / 学习 / 视觉学习 / 求职 / 智造设计的插件 manifest
// ★ 全部改为 registerPkgOrSource 回调内**动态 import**（见下方插件注册区）：
//   静态 import 会让它们的整棵依赖树（ops-shell 256KB、shop-ops 181KB、sec-lab 152KB …）
//   在任何选择集下都被算成基座可达，后端物理裁剪根本压不动。
// 平台同步服务（基座）
import { syncAgensPlatformForAllUsers, bumpModelContextWindowToDefault } from './agens-platform/service.js';
import { ensureProjectDataSource, resolveBuiltinOwnerId } from './services/datasource.js';
import { ensureBuiltinOntologies } from './services/ontology.js';
import stdAttributeRoutes from './routes/std-attributes.js';
import ontologyGroupRoutes from './routes/ontology-groups.js';
import { startScheduledTaskScheduler } from './services/scheduled-tasks.js';
import { startApprovalTimeoutScheduler, startTaskBoardAutoClaimScheduler } from './services/task-board-automation.js';
import { reconcileAgentJobsOnStartup } from './services/agent-jobs.js';
import { resumeWorkcellFeedbackLoops } from './services/run-feedback-loop.js';
import { startMemoryDreamingScheduler } from './services/memory-dreaming.js';
import { startMemorySyncScheduler } from './services/memory-sync-scheduler.js';
import { startSentimentScheduler } from './services/sentiment-service.js';
import { startMemoryObservabilityMaintenance } from './services/memory-observability.js';
import { startRequestLogRetention } from './services/request-log-retention.js';
import { syncDingtalkStreamClients } from './services/dingtalk-stream.js';
import { syncFeishuStreamClients } from './services/feishu-stream.js';
import { nodeAdapter } from './node-adapter.js';
import { db, dataDir, dbFilePath } from './db.js';
import { transportDecryptMiddleware, transportKeyHandler } from './services/transport-crypto.js';
import { serverState } from './state.js';
import { dedupeDuplicateModelRows, ensureModelDedupeIndex } from './services/model-dedupe.js';
// 智造设计后端：地理编码代理、户型资源库、AI 房间关系图（2026-12-08）
import designGeocodeRoutes from './routes/design-geocode.js';
import designFloorplanRoutes from './routes/design-floorplans.js';
import designLocalFloorplanRoutes from './routes/design-local-floorplans.js';
import designModelConfigRoutes from './routes/design-model-config.js';
import designAssetsRoutes from './routes/design-assets.js';
import designRoomGraphRoutes from './routes/design-room-graph.js';
import designFengShuiRoutes from './routes/design-feng-shui.js';
import designPartRoutes from './routes/design-part.js';
import modelingProjectRoutes from './routes/modeling-projects.js';
import designAiRenderRoutes from './routes/design-ai-render.js';
import designPromptImageRoutes from './routes/design-prompt-image.js';
import designGalleryRoutes from './routes/design-gallery.js';
import { registerPythonSelfHeal } from './services/python-self-heal.js';
import { checkAndQuarantine } from './services/db-integrity.js';
import { logCredentialAudit } from './services/credential-audit.js';
import { createLogger, configureLogger } from './services/logger.js';
import { registerServerNode } from './services/server-node-presence.js';
import {
  deliverPendingBackgroundJobEvents,
  setBackgroundJobPublisher,
  setBackgroundJobTerminalHandler,
} from './services/background-jobs.js';
import { wakeConversationForBackgroundJob } from './services/background-job-wake.js';
import { startBackgroundJobRuntime } from './services/background-job-runtime.js';
import { recoverInterruptedPublishTargets } from './services/publishing/store.js';
import { migrateImConnectorSecrets } from './services/im-credentials.js';
import { startImOutboxWorker } from './services/im-outbox.js';
import { startImApprovalMaintenance } from './services/im-approval-maintenance.js';
// ★★★ 日志落盘（2026-10-10）：必须在**其它模块打日志之前**配置好，
//   否则启动早期的日志（db/插件/迁移）拿不到文件流，只进控制台 → 重启后现场丢失。
//   ★ 为什么落 DATA_DIR/logs：与 data.db 同根，卸载/清理数据时一并带走，不散落。
//   ★ 失败不影响业务（configureLogger 内部已 try/catch 并降级为仅控制台）。
configureLogger(path.join(dataDir, 'logs'));
const logger = createLogger('index');

// 单库多节点：不抢独占锁，只做无阻塞节点心跳登记。多个后端可以同时启动。
// 需要全局改写的启动清理必须先确认名册里没有其他活节点，避免误伤在线任务。
const serverNodePresence = registerServerNode(dataDir);
const startupPeerNodes = serverNodePresence
  .listLiveNodes()
  .filter((node) => node.nodeId !== serverNodePresence.nodeId);
logger.info(
  `[cluster] 节点已登记: id=${serverNodePresence.nodeId} pid=${process.pid} `
  + `peers=${startupPeerNodes.length}`,
);

// 企业工作台表结构：必须显式初始化，模块导入不得有建表副作用（否则 mock DB 的既有测试会在 import 阶段崩）。
ensureEnterpriseSchema();

try {
  const migrated = migrateImConnectorSecrets();
  if (migrated > 0) logger.info(`[im] 已加密迁移 ${migrated} 个连接器配置`);
} catch (e) {
  logger.warn('[im] 连接器凭据加密迁移失败:', e);
}
startImOutboxWorker();
startImApprovalMaintenance();

setPlatformAdapter(nodeAdapter);

// 注入 python 工具链自愈：缺依赖/edge-tts 403/代理问题 → 自动修（pip 带代理回退）后由 core 重跑脚本。
// ★ 2026-10-14：让应用「出问题换法子修」，而不是把原始报错丢回用户。
registerPythonSelfHeal();

// 注入「自定义工具依赖准备器」—— core 里的自定义工具执行入口（ToolRegistry.loadCustomTools、
// workflow/nodes.ts 的 custom 分支）拿不到 server 的装包能力（core 是纯逻辑包，不能 import
// child_process），通过这个钩子注入。
// ★ 不注入的后果：那几处入口执行声明了 dependencies 的工具会**装不上依赖而失败**，
//   而且 core 侧看不出原因（它以为自己只是"没依赖"）。2026-09-29 自检发现并补上。
setCustomToolDepPreparer({
  prepare: async (tool) => {
    let deps: unknown = [];
    try { deps = JSON.parse(tool.dependencies_json || '[]'); } catch { deps = []; }
    if (!Array.isArray(deps) || deps.length === 0) return undefined;
    const { depsReady, installToolDependencies, toolRuntimeDir } = await import('./services/tool-deps.js');
    const runtime = tool.runtime || 'node';
    if (!depsReady(runtime, deps)) {
      await installToolDependencies(runtime, deps);
    }
    if (runtime === 'python') return { pythonPath: `${toolRuntimeDir()}/pysite` };
    const { loadNodeModulesForSandbox } = await import('./services/tool-deps.js');
    return { modules: await loadNodeModulesForSandbox(deps as string[]) };
  },
});

// 启动时立即初始化工具注册中心（管理类工具就位），避免首次获取 registry 时重复初始化。
ensureToolsInitialized();

async function syncBuiltinApplicationGuide(reason: string): Promise<void> {
  try {
    const guideTools = collectBuiltinGuideTools({
      builtin: getToolRegistry().list(),
      api: [...getApiToolRegistry().values()],
      isExecutable: isApiExecutableTool,
    });
    const guideDocs = buildBuiltinGuideDocs({ baseDocs: APP_GUIDE_DOCS, tools: guideTools });
    const guideVersion = builtinGuideVersion(APP_GUIDE_VERSION, guideDocs);
    const guide = await ensureBuiltinAppGuide('guest', guideDocs, guideVersion);
    if (guide.seeded) extractEntityGraph('guest', 'builtin-app-guide').catch(() => undefined);
    logger.info(`[kb] 内置应用说明已同步（${reason}）：${guide.docCount} 个文档，guide=v${guideVersion}`);
  } catch (e) {
    logger.warn(`[kb] 内置应用说明同步失败（${reason}）:`, e);
  }
}

// 旧服务端 start.sh 可能仍带 YZ_DESKTOP_LOCAL_EXECUTION=1；网络部署在进程入口强制清掉，
// 防止 computer-use/插件把 Web 后端误判为完整桌面宿主。
if (isHostedNetworkProfile()) delete process.env.YZ_DESKTOP_LOCAL_EXECUTION;

const app = express();
const HOSTED_BLOCKED_PLUGIN_IDS = new Set([
  'clip-mode',
  'game-studio',
  'game-pilot',
  'embedded-mode',
  'sec-lab',
  // remote-control 不再整插件封禁：云端中继（账号级被控端发现 + 协助码）必须可经
  // authMiddleware 访问；插件内部在 hosted 下禁用宿主机代理/剪贴板/文件能力，
  // 被控端 WS 只接受账号 JWT（不接受 guest hostKey）。
  'android-mirror',
  'cicd-pipeline',
  'java-suite',
  'qa-mode',
]);
// 这些插件的业务状态/执行能力已经改为绑定本机壳；网络版只在同一登录用户
// 已连接并授权所需能力时挂载，壳离线仍然 fail-closed。
const HOSTED_DEVICE_PLUGIN_REQUIREMENTS: Record<string, DeviceCapability[]> = {
  'clip-mode': ['filesystem', 'shell'],
  'game-studio': ['filesystem'],
};

/**
 * 宿主文件/进程/系统软件接口只允许完整桌面宿主本机使用。
 * 网络部署恒拒绝；桌面主机兼作局域网服务时，也只有回环请求可进入。
 */
function requireLocalHostSurface(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!isHostedNetworkProfile() && isLoopbackRequest(req)) {
    next();
    return;
  }
  res.status(403).json({
    error: '该能力会访问服务器宿主机文件或进程，只允许在完整桌面本机使用；网络版请使用绑定的本机执行端或显式运维连接。',
    code: 'HOSTED_LOCAL_SURFACE_DISABLED',
  });
}

/**
 * 开发类本机接口：完整桌面回环仍走进程内能力；Web / 远程轻量壳只有在同一登录用户
 * 已连接并授权对应设备能力时才放行，并把请求包进任务级设备上下文。
 * 没有在线壳直接 403，绝不回落到 Web 后端宿主机。
 */
function requireLocalOrDeviceSurface(required: DeviceCapability[]) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    if (!isHostedNetworkProfile() && isLoopbackRequest(req)) {
      next();
      return;
    }
    if (!req.user?.userId) {
      res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHENTICATED' });
      return;
    }
    const userId = String(req.user.userId);
    const capabilities = desktopDeviceCapabilities(userId);
    const missing = required.filter((cap) => !capabilities[cap]);
    const workspaceDir = desktopWorkspaceRoot(userId);
    if (missing.length || !workspaceDir) {
      res.status(403).json({
        error: `远程执行端不可用：需要同用户已连接且授权的本机壳能力（${required.join(' + ')}）。网络版不会回落到服务器宿主机。`,
        code: 'HOSTED_DEVICE_CAPABILITY_REQUIRED',
        data: { required, missing, connected: Object.values(capabilities).some(Boolean) },
      });
      return;
    }
    runWithDeviceExecution({
      userId,
      deviceId: desktopDeviceConnectionId(userId) || undefined,
      workspaceDir,
      capabilities,
    }, () => next());
  };
}

type AssistWsUpgradeHandler = (req: any, socket: any, head: Buffer) => boolean;
let assistWsUpgradeHandler: AssistWsUpgradeHandler | null = null;

// 后台任务的 UI 更新走会话级 WebSocket 总线：只推低频状态与终态，不把高频日志灌进模型上下文。
setBackgroundJobPublisher((job, reason) => {
  emitConversationEvent(job.conversationId, {
    type: 'background_job:updated',
    reason,
    job: {
      jobId: job.id,
      kind: job.kind,
      status: job.status,
      wakePolicy: job.wakePolicy,
      title: job.title,
      progress: job.progress,
      bytesDone: job.bytesDone,
      bytesTotal: job.bytesTotal,
      speedBps: job.speedBps,
      etaMs: job.etaMs,
      etaAt: job.etaAt,
      artifactPaths: job.artifactPaths,
      error: job.error,
      controlCapabilities: job.controlCapabilities,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      terminalAt: job.terminalAt,
    },
  });
});
setBackgroundJobTerminalHandler(wakeConversationForBackgroundJob);

/**
 * 监听端口的取值口径（2026-10-31 收口）：
 *   环境变量 PORT / YANZHI_API_PORT  >  商城设置里用户填的 port  >  3001
 *
 * ★ 为什么以前"设置里改端口没用"：`const PORT = Number(process.env.PORT) || 3001`
 *   只认环境变量，DB 里 `marketplace_config.port` 从头到尾只用于**拼展示地址**，
 *   而 Electron 启动时又固定下发 `PORT=3001`（main.cjs:1168/1181/1201）⇒ 改了必然不生效，
 *   复制出去的连接地址还可能连不上。
 *
 * ★ 为什么环境变量仍然优先：桌面端是编排者，它下发 PORT 就是它认定的端口，后端不该抢。
 *   因此 Electron 下行为不变；独立启动（dev / 脚本）时才让 DB 配置真正生效。
 */
function resolveListenPort(): number {
  const fromEnv = Number(process.env.PORT || process.env.YANZHI_API_PORT);
  if (Number.isFinite(fromEnv) && fromEnv > 0 && fromEnv < 65536) return fromEnv;
  try {
    const row = db.prepare('SELECT port FROM marketplace_config WHERE id = 1').get() as { port?: number } | undefined;
    const p = Number(row?.port);
    if (Number.isFinite(p) && p >= 1024 && p <= 65535) return p;
  } catch {
    // 表未就绪（首次启动早于建表）→ 退回默认，不让它把启动搞挂
  }
  return 3001;
}

const PORT = resolveListenPort();

/**
 * 挂载一条「模式专属路由」（slim packaging）。
 *
 * 双重 gate，缺一不可：
 *   ① 生成表里有没有 loader —— 物理裁剪的**权威**。scripts/select-backend-routes.cjs
 *      按选择集生成 apps/server/src/generated/build-routes.ts，未选模式的
 *      `import('./routes/x.js')` 表达式在源码层不存在 ⇒ 编译产物无这条边 ⇒
 *      scripts/lib/backend-prune.cjs 的静态闭包算不到它 ⇒ 整组路由源码可被删除。
 *   ② routeEnabled(key) —— 运行时兜底（读 YZ_BUILD_MODES）。精简包内嵌后端由打包脚本
 *      写入该 env；即使有人拿未裁剪的 dist 配了模式 env，也不会把未选路由挂起来。
 *
 * 未选时**不挂载**（表现为 404），而不是挂一个空 Router —— 空 Router 会把 404 变成 200。
 */
async function mountOptionalRoute(key: string, mountPath: string): Promise<void> {
  const loader = BACKEND_ROUTE_LOADERS[key];
  if (!loader) return;
  if (!routeEnabled(key)) return;
  const mod = (await loader()) as { default: unknown };
  app.use(mountPath, mod.default as never);
  logger.info(`[routes] 已挂载模式专属路由 ${mountPath}（${key}）`);
}

app.use(cors({ origin: true, credentials: true }));
// 插件包安装/预览的请求体可能很大：skins 整包 .yzp 20.7MB → base64 约 28MB，10MB 全局上限
// 会直接 413（用户看到的是"安装失败"却查不出原因）。只对这两条路径放宽到 64MB。
// ★ 必须挂在全局 JSON 中间件**之前**：body-parser 发现 req._body 已解析就跳过，
//   顺序反了会被 10MB 上限先拒。
app.use('/api/plugins/install', authMiddleware, (req, res, next) => {
  if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
    res.status(403).json({
      error: '网络版禁止通过 Web 上传或加载插件代码；插件只能随服务器发布包预装。',
      code: 'HOSTED_PLUGIN_INSTALL_DISABLED',
    });
    return;
  }
  express.json({ limit: '64mb' })(req, res, next);
});
// ★ 图片 OCR 也放宽到 64MB（2026-10-27）：手机端/远程时可走 base64 传图，相机原图 base64
//   轻松超 10MB。桌面端更推荐传 `path`（服务端与文件同机，原图直读、完全不吃请求体上限）。
app.use('/api/tools/ocr', authMiddleware, express.json({ limit: '64mb' }));
// ★ 预览渲染也放宽（2026-10-27 用户要求）：这两条收的是**文件字节 base64**，相机/扫描件
//   动辄几十 MB，10MB 上限会把"预览"变成"打不开"。160MB ≈ 原始 100MB 文件 base64 后的体积。
app.use('/api/preview/pdf', authMiddleware, express.json({ limit: '160mb' }));
app.use('/api/preview/xls-styled', authMiddleware, express.json({ limit: '160mb' }));
// 办公工作台「拖入文件上传」收的是 base64 文件字节，10MB 全局上限会把常见的 PDF/图片拦掉
// （上限在路由里再按 50MB 原始字节细分）。与上面几条同理，必须挂在全局 JSON 之前。
app.use('/api/workspace/upload', authMiddleware, express.json({ limit: '64mb' }));
// 3D 场景预演导出的是画布 PNG 或 4 秒 WebM，base64 后可能超过全局 10MB。
// 只放宽演播产物上传，读取接口仍经过鉴权与用户目录隔离。
app.use('/api/plugin/clip-mode/3d/renders', authMiddleware, express.json({ limit: '96mb' }));
// IM 附件允许浏览器以 base64 发送；20MB 原文件编码后约 27MB，仍由 IM 服务层复核真实字节数。
app.use(/^\/api\/im\/connectors\/[^/]+\/send$/, authMiddleware, express.json({ limit: '32mb' }));
// 抖音直播回调签名覆盖“原始 body”；必须先于全局 JSON 解析保留字节，
// 否则 JSON.parse/JSON.stringify 会改变空白与键序，合法回调会被判成验签失败。
app.use('/api/live/webhooks/douyin', express.raw({ type: 'application/json', limit: '1mb' }));
// 问题反馈允许携带最多 4 张图片，原始图片上限由路由逐张校验（4MB/张）。
// 这里只提前解析 body，路由仍挂在登录与首次改密闸之后。
app.use('/api/feedback', authMiddleware, express.json({ limit: '28mb' }));
// 会话附件由 Web 端以 base64 JSON 上传；请求体放宽到 160MB（原始文件约 120MB），
// 不能落进全局 10MB 上限。路由层仍校验分类、会话归属、文件名与真实字节数。
app.use(/^\/api\/conversations\/[^/]+\/files\/upload$/, authMiddleware, express.json({ limit: '160mb' }));
app.use('/api/modeling/projects', express.json({ limit: '20mb' }));
app.use(express.json({ limit: '10mb' }));
// 接口参数传输加密（2027-01-02）：前端统一发送 __yzEnc 信封，这里在业务路由前还原 req.body；
// 明文请求保持兼容（脚本/第三方回调/旧客户端），仅对信封做严格解密。
app.use('/api', transportDecryptMiddleware);
app.use(attachRequestProvenance);
// 跨设备剪贴板同步的图片推送收 base64（原图上限 8MB，编码后约 11MB），全局 10MB 会拦掉大图。
// 必须挂在全局 JSON 之前（body-parser 发现 req._body 已解析就跳过，顺序反了会被 10MB 先拒）。
app.use('/api/clipboard-sync/push', express.json({ limit: '32mb' }));
app.use('/api/notifications/ingest', express.json({ limit: '2mb' }));

// 传输加密公钥：登录前即可获取、不依赖授权码，必须挂在鉴权/授权门禁之前。
app.get('/api/security/transport-key', transportKeyHandler);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    time: Date.now(),
    app: 'yan-zhi-server',
    pid: process.pid,
    productMode: getProductMode(),
    version: process.env.YZ_APP_VERSION || null,
    buildId: process.env.YZ_APP_BUILD_ID || null,
  });
});

// 桌面端公开升级接口：安装前尚未登录、也可能没有业务授权码，必须在鉴权/授权门禁之前。
app.use('/api/desktop-updates', desktopUpdateRoutes);

// OIDC 回调由 IdP 重定向触发、带不了 license 头；路由必须先于 /api/auth 注册。
app.use('/api/auth/oidc', oidcRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/public/workspaces', publicWorkspaceRouter);
app.use('/api/license', licenseRoutes);
// ★ 首次登录强制改密闸（2026-11-01）：默认管理员 yanZhiPower 密码为空，首次登录
//   must_change_password=1 —— 在设置新密码前，除改密/查自身/登录态接口外全部 403
//   （PASSWORD_CHANGE_REQUIRED），防止空密码管理员一直裸奔。前端登录响应里的
//   mustChangePassword 会直接弹改密表单。
app.use('/api', (req, res, next) => {
  // ★ 闸挂在业务路由的 authMiddleware **之前**，req.user 此刻尚未赋值 —— 必须自己解析 token
  const u = verifyBearer(req as any);
  if (!u || u.userId === 'guest') { next(); return; }
  if (req.path.startsWith('/auth/change-password') || req.path === '/auth/me' || req.path === '/auth/login'
      || req.path === '/auth/guest' || req.path === '/auth/status' || req.path === '/auth/set-initial-password') { next(); return; }
  try {
    const row = db
      .prepare('SELECT must_change_password FROM user WHERE id = ?').get(u.userId) as any;
    if (row?.must_change_password) {
      res.status(403).json({ error: '首次登录请先修改密码', code: 'PASSWORD_CHANGE_REQUIRED' });
      return;
    }
  } catch { /* 查询失败不拦截 */ }
  next();
});
app.use('/api/feedback', feedbackRoutes);
// 推广页公开定制需求表单 + 平台超管后台列表。
// 公开提交接口不依赖登录与授权门禁；后台读写在路由内部单独执行 authMiddleware + 超管校验。
app.use('/api/promo', promoRoutes);
// 企业空间管理（企业管理员）与平台企业空间管理（内置超级管理员）。
app.use('/api/admin/workspace', workspaceAdminRouter);
app.use('/api/admin/workspaces', platformWorkspacesRouter);
// 管理后台：用户/组织/角色/权限（路由内部自带 admin.* 权限校验）
app.use('/api/admin/enterprise', enterpriseAdminRouter);
app.use('/api/admin', adminRoutes);
app.use('/api/resource-acl', resourceAclRoutes);
// 授权门禁：必须在**所有业务路由之前**挂载，否则后注册的路由不受保护。
// 默认关闭（本地模式打开即用），YZ_LICENSE_GUARD=1 时开启 —— 用于局域网/多用户部署，
// 挡住绕过前端路由守卫直接请求 API 的路径。豁免清单见 license-guard.ts 的 EXEMPT_PREFIXES。
app.use('/api', requireLicense);
if (isLicenseGuardEnabled()) {
  logger.info('[license] 授权门禁已启用（YZ_LICENSE_GUARD=1）：业务 API 需携带 x-license 头');
}
app.use('/api/conversations', conversationRoutes);
app.use('/api/background-jobs', backgroundJobRoutes);
app.use('/api/drama', authMiddleware, dramaMediaRoutes);
// 视觉创作项目（商品详情页 / 主图 / 海报）：含共享 BrandKit 路由，不依赖 shop-ops 插件。
app.use('/api/visual', visualStudioRoutes);
app.use('/api/media-projects', mediaProjectsRoutes);
// 剪辑接口已随 clip-mode 插件挂载：/api/plugin/clip-mode/*（mode-pluginization P4）
app.use('/api/conversations', fileRoutes);
// 语音操控录音可到 120 秒，base64 后需要高于全局 10MB；路由内仍按原始字节严格限 15MB。
app.use('/api/voice', authMiddleware, express.json({ limit: '20mb' }));
app.use('/api/workspace', authMiddleware, requireLocalOrDeviceSurface(['filesystem']));
app.use('/api/workspace', workspaceFileRoutes);
app.use('/api/diff', diffRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/spaces', spaceRoutes);
// 发布队列：模型入队的内容在这里人工确认（2026-10-17 合规设计）
app.use('/api/publish-queue', publishQueueRoutes);
app.use('/api/publishing', publishingRoutes);
app.use('/api/platforms', platformRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/model-pools', modelPoolRoutes);
// 费用预算配置 + 会话账单（2026-10-17 任务费用核算与阈值）
app.use('/api/cost-budget', costBudgetRoutes);
// 模型接入向导只读预检（2027-01-01 方案 §3）
app.use('/api/model-onboarding', modelOnboardingRoutes);
// 入站 webhook + 事件总线（2026-12-15 §4.4）：外部事件唤醒 Agent，复用 goal_trigger 幂等
app.use('/api/hooks', hooksRoutes);
// 独立审查设置（2026-12-05）：审查门禁开关（默认关=不强制）+ 审查员模型表单配置
app.use('/api/reviewer-settings', reviewerSettingsRoutes);
// 知识工作台（2026-12-05 · 三栏改造）：收录/收件箱/编译提案/带出处问答/健康审计
app.use('/api/kb-workbench', kbWorkbenchRoutes);
// 企业团队资源、周期额度、集中式 MCP、工作节点与云工作区
// ★ MCP OAuth 回调由第三方授权服务器重定向触发，无 JWT；必须挂在 enterpriseUserRouter 之前，
//   否则会被它的 authMiddleware 拦掉。认证靠一次性 state + PKCE + 来源校验。
app.use('/api/enterprise/mcp/oauth', enterpriseOAuthRouter);
app.use('/api/enterprise', enterpriseUserRouter);
app.use('/api/runtime/v1', enterpriseRuntimeRouter);
app.use('/api/agents', agentRoutes);
app.use('/api/marketplace-hub', marketplaceHubRoutes);
app.use('/api/agent-teams', agentTeamRoutes);
// 自进化会读取源码、启动隔离工作区并执行验证命令，只属于同机完整桌面能力。
app.use('/api/self-evolution', requireLocalHostSurface);
app.use('/api/self-evolution', selfEvolutionRoutes);
app.use('/api/runtime-context', runtimeContextRoutes);
app.use('/api/agent-jobs', agentJobRoutes);
app.use('/api/workcells', workcellRoutes);
app.use('/api/context-preview', contextPreviewRoutes);
app.use('/api/cross-session-search', crossSessionSearchRoutes);
// 场景（模式）配置：动态创建「模式」= 智能体 + skill 关键词 + 场景提示词（2026-10-12）
app.use('/api/scene-configs', sceneConfigRoutes);
app.use('/api/task-types', taskTypeRoutes);
await mountOptionalRoute('workflow', '/api/workflow');
await mountOptionalRoute('automation', '/api/automation');
app.use('/api/mcp-servers/oauth', mcpOAuthCallbackRouter);
app.use('/api/mcp-servers', mcpRoutes);
app.use('/api/mcp-credentials', mcpCredentialRoutes);
app.use('/api/vault', vaultRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/web-watch', webWatchRoutes);
app.use('/api/mcp-access-keys', mcpAccessKeyRoutes);
app.use('/api/gateway-keys', gatewayKeyRoutes);
app.use('/api/admin/gateway', gatewayAdminRoutes);
// 入站 MCP 服务端：作为 MCP server 被外部客户端连接（SSE + Streamable HTTP）
app.use('/mcp', createInboundMcpRouter());
// 本地统一模型网关：自有 Bearer 密钥 + 本机回环限制，不使用 JWT 登录态
app.use('/gateway', gatewayGeminiRouter);
app.use('/gateway', gatewayMediaRouter);
app.use('/gateway', localGatewayRouter);
app.use('/api/skills', skillRoutes);
// Skill 出向分发（2026-12-28，机制参考 PromptHub）：要往 ~/.claude/skills 等**本机外部目录**写文件，
// 所以必须过与 /api/workspace（:615）同一道闸门 —— 本机回环放行，Web/轻量壳只在同用户已授权
// filesystem 的设备壳下放行，网络版绝不回落到服务器宿主机。
app.use('/api/skill-distribution', authMiddleware, requireLocalOrDeviceSurface(['filesystem']));
app.use('/api/skill-distribution', skillDistributionRoutes);
// Skill 蒸馏草稿（2026-10-15）：三屏工作台的蒸馏任务持久化
app.use('/api/skill-drafts', skillDraftRoutes);
app.use('/api/tools', toolsRoutes);
app.use('/api/tool-marketplace', toolMarketplaceRoutes);
app.use('/api/skill-marketplace', skillMarketplaceRoutes);
app.use('/api/agent-marketplace', agentMarketplaceRoutes);
app.use('/api/marketplace', marketplaceRoutes);
  if (process.env.MOBILE_MODE) {
    // 移动端：playwright 浏览器自动化不可用，返回 501 避免运行时崩溃
    app.use('/api/browser', (_req, res) => res.status(501).json({ error: '浏览器自动化在移动端不可用' }));
  } else {
    // 浏览器自动化路由按需加载：移动端构建不依赖 Playwright，物理裁剪时可以整组删除。
    const { default: browserRoutes } = await import('./routes/browser.js');
    app.use('/api/browser', browserRoutes);
    const { router: assistRoutes, handleAssistUpgrade } = await import('./routes/browser-assist.js');
    app.use('/api/browser/assist', assistRoutes);
    assistWsUpgradeHandler = handleAssistUpgrade;
    const forgeRoutes = (await import('./routes/skill-forge.js')).default;
    app.use('/api/skill-forge', forgeRoutes);
  }
// 浏览器「页面指令」（页面内对话方案 §5 P1）：站点匹配 + 任务描述的指令库。
// 放 501 分支之外 —— 指令只是"一条预设消息"，网页端/桌面端都要能读写。
app.use('/api/page-commands', pageCommandRoutes);
app.use('/api/page-assets', pageAssetRoutes);
app.use('/api/page-datasets', pageDatasetRoutes);
// 网页游戏分析（2026-12-13）：分析游戏 / 阵容建议，纯分析不改页面，桌面/网页端都能用
app.use('/api/page-game', pageGameRoutes);
app.use('/api/peers', peersRoutes);
// 局域网节点发现：扫本机私网 /24 上的其他言智节点（移动端「设为后端」/ 商城源地址来源）
app.use('/api/lan', requireLocalHostSurface);
app.use('/api/lan', lanRoutes);
// 短信验证码中继：移动端同网收到短信后上报本节点，桌面端 UI/Agent 取用
app.use('/api/verification-codes', verificationCodeRoutes);
// 跨设备剪贴板同步：桌面采集 push / 移动端 push+pull / SSE 实时订阅（与验证码中继共用配对令牌）
app.use('/api/clipboard-sync', clipboardSyncRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/transfer', transferRoutes);
app.use('/api/kvm', kvmRoutes);
// 跨设备协同 · 设备身份：hello 登记 + 设备列表
app.use('/api/devices', deviceRoutes);
// OpenClaw 会在宿主机下载/启动外部进程，不属于托管网络版能力。
app.use('/api/im/openclaw', requireLocalHostSurface);
app.use('/api/im', imRoutes);
app.use('/api/datasources', datasourceRoutes);
app.use('/api/sql-console', sqlConsoleRoutes);
// 本机控制台（任务侧栏）：移动端无本地 shell 场景，跳过注册
if (!process.env.MOBILE_MODE) {
  app.use('/api/local-console', requireLocalHostSurface);
  app.use('/api/local-console', localConsoleRoutes);
}
// 真机调试桥（device_* 工具家族，2026-11-21）：CDP 直连真机 WebView。
// 移动端无 adb 但路由照常注册 —— 服务端返回"仅桌面端支持"的明确错误，比 404 可解释。
app.use('/api/device-debug', requireLocalHostSurface);
app.use('/api/device-debug', deviceDebugRoutes);
app.use('/api/query-contract', queryContractRoutes);
app.use('/api/dashboards', dashboardRoutes);
app.use('/api/document-types', documentTypeRoutes);
app.use('/api/ontologies', ontologyRoutes);
app.use('/api/std-attributes', stdAttributeRoutes);
app.use('/api/ontology-groups', ontologyGroupRoutes);
app.use('/api/kb', kbRoutes);
app.use('/api/mcp', mcpBridgeRoutes);
app.use('/api/workspace', workspaceRoutes);
app.use('/api/memory', memoryRoutes);
app.use('/api/learning/video', learningVideoRoutes);
app.use('/api/learning', learningRoutes);
app.use('/api/voice', voiceRoutes);
await mountOptionalRoute('learning-culture', '/api/learning/culture');
await mountOptionalRoute('learning-music', '/api/learning/music');
await mountOptionalRoute('learning-zhouyi', '/api/learning/zhouyi');
app.use('/api/notes', noteRoutes);
app.use('/api/ledger', ledgerRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/wellbeing', wellbeingRoutes);
app.use('/api/contacts', contactsRoutes);
app.use('/api/device-location', deviceLocationRoutes);
app.use('/api/mail', mailRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/sentiment', sentimentRoutes);
// 智造设计后端（地理编码 / 户型库 / 房间关系图），前端不直接访问第三方服务
app.use('/api/design/geocode', designGeocodeRoutes);
app.use('/api/design/floorplans', designFloorplanRoutes);
app.use('/api/design/local-floorplans', designLocalFloorplanRoutes);
app.use('/api/design/model-config', designModelConfigRoutes);
app.use('/api/design/assets', designAssetsRoutes);
app.use('/api/design/room-graph', designRoomGraphRoutes);
// 智造设计 · 简单模式风水参考：基于当前楼层真实布局 + 大门朝向的模型动态分析
app.use('/api/design/feng-shui', designFengShuiRoutes);
// 智造设计 · 零件：propose 只读提案，accept 才写 revision（用户明确确认）
app.use('/api/design/part', designPartRoutes);
// 建模工作室 · 工程文档 revision 与 AI 提案（propose 只读，accept 必须 confirmed=true）
app.use('/api/modeling/projects', modelingProjectRoutes);
// 独立免登录设计入口也走图生图/效果图；这里只需要登录或访客身份，不访问宿主机文件系统。
app.use('/api/design/ai-render', authMiddleware);
app.use('/api/design/ai-render', designAiRenderRoutes);
app.use('/api/design/prompt-image', designPromptImageRoutes);
app.use('/api/design/gallery', designGalleryRoutes);
app.use('/api/research', researchRoutes);
app.use('/api/scheduled-tasks', scheduledTaskRoutes);
// 任务看板（议题层）：跨会话的项目层，鉴权在路由内（authMiddleware）。
app.use('/api/task-board', taskBoardRoutes);
app.use('/api/llm/goal-schedules', goalScheduleRoutes);
app.use('/api/llm/goal-governance', goalGovernanceRoutes);
// 系统信息：当前数据目录 / 实例类型（dev 还是安装版）
// ★ 双库 issue 的真痛点就是「不可见」——本路由把这个答案交给前端
// 数据目录/库文件属于宿主机诊断信息，只允许完整桌面本机查看。
app.use('/api/system-admin', authMiddleware, adminSystemRouter);
app.use('/api/system', requireLocalHostSurface);
app.use('/api/system', systemRoutes);
// 用户工具钩子（P2-7 P2a）：设置页声明 deny/confirm 规则，executeTool 前置执行
app.use('/api/user-hooks', userHookRoutes);
// 本地 Ollama 模型拉取/删除会占用 Web 后端磁盘与进程，托管网络版禁止。
app.use('/api/ollama-market', requireLocalHostSurface);
app.use('/api/ollama-market', ollamaMarketRoutes);
// 本地语音包/推理引擎会下载原生库并占 Web 后端磁盘，托管网络版禁止安装。
app.use('/api/tts-packs', requireLocalHostSurface);
app.use('/api/tts-packs', ttsPackRoutes);
await mountOptionalRoute('live', '/api/live');
// 本地资源安装（ffmpeg / yt-dlp / whisper / DiffSinger / 语音包 / ACE-Step）
app.use('/api/install', requireLocalHostSurface);
app.use('/api/install', installRoutes);
app.use('/api/plugins', pluginRoutes);
app.use('/api/plugin-drafts', express.json({ limit: '2mb' }), pluginDraftsRouter);
// 插件静态资源（皮肤壁纸/预览图）：/api/plugin-assets/:pluginId 下的子路径
app.use('/api/plugin-assets', pluginAssetsRouter);

// AI 媒体产物访问（api_image_generate / api_video_generate 落盘的持久文件，区别于截图 30 分钟临时区）
// 三段式：/api/generated/:kind/:conversationId/:name —— 按产物目录规范定位到该会话的交付目录
// 两段式：/api/generated/:kind/:name —— 兼容规范落地前落在 DATA_DIR/generated-* 的历史文件
const GENERATED_MEDIA_DIRS: Record<string, string> = { images: 'generated-images', videos: 'generated-videos', audios: 'generated-audios', files: 'generated-files' };
/**
 * 媒体文件名是否安全：只禁「路径分隔符 / 空字节 / .. / 控制字符」，其余放行。
 *
 * 为什么不用允许列表：早先写死 `^[A-Za-z0-9][A-Za-z0-9._-]*$`，只认 ASCII ——
 * 但 file_write 产出的交付物常是「手机推荐报告.png」这类中文名，一律被 404 拒掉，
 * 表现为「交付卡片缩略图裂开」。中文、空格、括号都该放行。
 * 真正的目录穿越由「禁分隔符 + 禁 .. + 后续按目录拼接」共同保证。
 */
function isSafeMediaName(name: string): boolean {
  if (!name || name.length > 180) return false;
  if (name === '.' || name === '..') return false;             // 目录自身 / 上级
  if (name.includes('..')) return false;                       // 上级目录穿越
  if (/[/\\]/.test(name)) return false;                        // 路径分隔符（含 Windows 反斜杠）
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return false;         // 空字节与控制字符
  if (name.trim() !== name) return false;                      // 前后空白（易造成定位歧义）
  return true;
}
/** 媒体代理回传时的 Content-Type（按扩展名，缺省 octet-stream） */
const MEDIA_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
};

app.get('/api/generated/:kind/:conversationId/:name', async (req, res) => {
  const kind = String(req.params.kind || '');
  const conversationId = String(req.params.conversationId || '');
  const name = String(req.params.name || '');
  if (!GENERATED_MEDIA_DIRS[kind] || !conversationId || !isSafeMediaName(name)) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const owner = db
    .prepare('SELECT user_id FROM conversation WHERE id = ?')
    .get(conversationId) as { user_id?: string } | undefined;
  const ownerId = owner?.user_id || 'guest';
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  const capabilities = desktopDeviceCapabilities(ownerId);
  const workspaceDir = desktopWorkspaceRoot(ownerId);
  const useDevice = isHostedNetworkProfile(executionProfile)
    && capabilities.filesystem
    && workspaceDir.length > 0;

  const handle = async (): Promise<void> => {
    // 媒体默认落交付目录；中间目录一并探测，兼容分类调整前落盘的文件。
    for (const category of ['deliverable', 'intermediate'] as const) {
      const info = resolveArtifactDirFor({ conversationId, category });
      const primaryRel = buildArtifactRelDir({ conversationId, title: info.title, category });
      const candidates = buildArtifactRelDirCandidates({
        conversationId,
        title: info.title,
        category,
        hasLegacyDir: info.relDir !== primaryRel,
      });
      const file = await findArtifactFileAcrossRootsOnSurface(candidates, name, { userId: ownerId, conversationId });
      if (file) {
        await streamAdapterFile(req, res, file, { cacheControl: 'public, max-age=86400' });
        return;
      }
    }
    const registered = await resolveRegisteredArtifactFileOnSurface(conversationId, name, ownerId);
    if (registered) {
      if (isHostedNetworkProfile(executionProfile)
        && !currentDeviceExecution()?.capabilities.filesystem
        && !isAllowedPathForUser(ownerId, registered, executionProfile)) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      await streamAdapterFile(req, res, registered, { cacheControl: 'public, max-age=86400' });
      return;
    }
    res.status(404).json({ error: 'not found' });
  };

  if (useDevice) {
    await runWithDeviceExecution({
      userId: ownerId,
      conversationId,
      deviceId: desktopDeviceConnectionId(ownerId) || undefined,
      workspaceDir,
      capabilities,
    }, handle);
  } else {
    await handle();
  }
});

app.get('/api/generated/:kind/:name', (req, res) => {
  const dirName = GENERATED_MEDIA_DIRS[String(req.params.kind || '')];
  const name = String(req.params.name || '');
  if (!dirName || !isSafeMediaName(name)) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const dir = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, dirName) : path.resolve(dirName);
  const file = path.join(dir, name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

// 媒体代理：老产物记录可能只有远程 url（agnes 产物 CDN 域 platform-outputs.* 本机直连超时 +
// 无 Access-Control-Allow-Origin，渲染层 fetch 会被 CORS 拦死 —— <img> 预览不受限所以能显示，
// 但「另存为/复制」要 fetch 字节就挂）。统一从服务端代理取流：服务端无 CORS 限制，
// 失败时还能走平台主域回退（与生成工具的落盘回退同一套判断）。
app.get('/api/media/proxy', async (req, res) => {
  const raw = String(req.query.url || '');
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.status(400).json({ error: 'bad url' });
    return;
  }
  // 只代理 http(s)，且只放行已知媒体产物域 + 通用 https（内网 SSRF 风险低：本服务面向局域网无鉴权，
  // 仍拦掉内网环回地址防止被当跳板）
  if (!/^https?:$/.test(target.protocol)) {
    res.status(400).json({ error: 'bad protocol' });
    return;
  }
  const host = target.hostname;
  if (
    /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host) ||
    host === '::1'
  ) {
    res.status(400).json({ error: 'blocked host' });
    return;
  }
  try {
    let buf: Buffer;
    try {
      // 直连拿不到的本机自动改走本机代理隧道（产物 CDN 在部分网络直连超时）
      buf = await downloadMediaBinary(target.href, 120000);
    } catch (e: unknown) {
      // 视频产物仍拿不到时回退 agnes 主域的 content 端点（与生成工具的落盘回退同一套判断）；
      // 图片没有主域对应端点，原样抛出。
      if (/platform-outputs\.agnes-ai\.space/i.test(host) && /\/videos\//.test(target.pathname)) {
        const taskId = /videos\/([^/]+)\//.exec(target.pathname)?.[1] || '';
        if (!taskId) throw e;
        buf = await downloadMediaBinary(`https://www.agnes-ai.com/v1/videos/${taskId}/content`, 120000);
      } else {
        throw e;
      }
    }
    res.setHeader('Content-Type', MEDIA_MIME_BY_EXT[path.extname(target.pathname).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (e: unknown) {
    res.status(502).json({ error: e instanceof Error ? e.message : 'proxy failed' });
  }
});
if (!process.env.MOBILE_MODE) {
  const { default: gitRoutes } = await import('./routes/git.js');
  app.use('/api/git', authMiddleware, requireLocalOrDeviceSurface(['git', 'filesystem']));
  app.use('/api/git', gitRoutes);
  const { default: codegraphRoutes } = await import('./routes/codegraph.js');
  app.use('/api/codegraph', authMiddleware, requireLocalOrDeviceSurface(['shell', 'filesystem']));
  app.use('/api/codegraph', codegraphRoutes);
}
app.use('/api/llm', llmProxyRoutes);
app.use('/api/llm', llmTaskRoutes);
// 无头执行入口（POST /api/exec）：一次性任务 → JSON（进程内等待终态，非 SSE）
app.use('/api/exec', execRoutes);
// LLM 交互日志（按 用户/会话/模型 统计，口径：一条 assistant 消息 = 一次 LLM 调用）
app.use('/api/llm', llmLogsRoutes);
// PDF 高保真预览通道（PyMuPDF 栅格化，作为 unpdf 文本提取的升级渲染）
app.use('/api/preview', authMiddleware, requireLocalOrDeviceSurface(['filesystem', 'shell']));
app.use('/api/preview', previewRoutes);
// OnlyOffice 引擎对接（真·高保内嵌可编辑，默认关，用户自装 DS）：
// ★ 必须挂在 officeRoutes **之前** —— 其 /file /callback 由 DS 服务器发起、带不了会话 Bearer，
//   靠签名 token 鉴权；若先命中 officeRoutes 的 authMiddleware 就会被 401 挡掉。
app.use('/api/office/onlyoffice', onlyofficeRoutes);
// 办公三件套：docx / xlsx / pptx 的生成、结构化解析与导出（P2）
app.use('/api/office', authMiddleware, requireLocalOrDeviceSurface(['filesystem', 'shell']));
app.use('/api/office', officeRoutes);
// 代码模式：开发环境（Java/Maven/Python/Node/Git）配置与探测
if (!process.env.MOBILE_MODE) {
  const [{ default: envRoutes }, { default: debugRoutes }] = await Promise.all([
    import('./routes/env.js'),
    import('./routes/debug.js'),
  ]);
  app.use('/api/env', requireLocalHostSurface);
  app.use('/api/debug', requireLocalHostSurface);
  app.use('/api/env', envRoutes);
  app.use('/api/debug', debugRoutes);
}

// 局域网访问：无登录体系，允许多人通过浏览器访问同一节点。
// HOST 默认 0.0.0.0（绑定所有网卡，局域网可达）；用 YZ_HOST 可显式指定（如 127.0.0.1 仅本机）。
const HOST = process.env.YZ_HOST || process.env.HOST || '0.0.0.0';
const PORT_NUM = PORT;
// 回填给 OnlyOffice 自动配置（reachableHost 需本服务真实端口，不让用户手填）
serverState.apiPort = PORT_NUM;

// 本机局域网 IP 列表（供前端「局域网访问」按钮展示）
// ★ `webServed`（2026-10-17）：后端**是否托管了前端静态资源**。
//   为什么要暴露这个布尔值：dev 模式按设计不托管（见下方 resolveWebDist 的 ③ 分支，
//   2026-10-11 为根治「陈旧快照冒充 dev 前端」而故意如此），此时
//   根路径会返回 Express 的 `Cannot GET /`（404）—— 而 API 类路径全部正常。
//   前端若不知情，会在「局域网访问」里给出一个点开来必然是 404 的
//   「打开浏览器」按钮，用户完全无法判断原因。
//   ⇒ 让前端能区分"IP 可达"与"Web 界面可达"，前者恒真、后者取决于运行模式。
//   ⚠️ 这里引用了下方 463 行的 `webDist` 常量：路由**注册**时不读它（TDZ 安全），
//     只有请求到达时才读，那时模块已加载完毕。
//   ⚠️ 注释文案里别写块注释起止序列（形如「斜杠星」）—— 前端 lanIp.test.ts 的
//     剥注释正则会把它当注释起始、一路吞掉后面的真实代码（2026-10-17 实测踩过）。
app.get('/api/network/ip', (_req, res) => {
  const out: Array<{ name: string; address: string; family: string }> = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const it of ifs[name] || []) {
      if (it.family === 'IPv4' && !it.internal) out.push({ name, address: it.address, family: it.family });
    }
  }
  res.json({ data: out, port: PORT_NUM, webServed: !!webDist });
});

// 前端静态资源托管（local web ui）：让局域网内浏览器访问 http://<IP>:<PORT> 直接用完整界面。
//
// ★★★ 2026-10-11 根治「dev 前端被旧快照冒充」：
//   本函数此前有**两级优先级** —— ① `WEB_DIST` 环境变量；② 从源码目录向上爬 6 层找
//   `apps/web/dist` / `apps/desktop/dist`（"dev 兜底"）。
//
//   第 ② 条是**灾难性设计**，已彻底删除。因果链（实测铁证）：
//     · dev 启动时 `main.cjs:568` 注入的 `WEB_DIST=apps/web/dist` **该目录根本不存在**
//       （monorepo 源码相对路径，仓库里从没构建过 apps/web/dist）⇒ 第 ① 条落空；
//     · 第 ② 条于是爬目录，**恰好爬中 `apps/desktop/dist`（Oct 8 的陈旧快照，存在）**
//       ⇒ 后端把这份旧前端托管到 3001 ⇒ **盖掉 Vite (1420)**；
//     · 结果：`main.cjs:803` 的 `loadURL('http://localhost:1420')` 白写，
//       窗口加载的是 Oct 8 的 `assets/index-*.js`（其中 `componentAlive` 出现 0 次）
//       ⇒ 当天所有 BrowserPanel 修复（componentAlive 重置 / 监听器前移 / scope 放宽 /
//       tab 上限收口）**一个都没被加载**，浏览器工具全挂、页面越跑越卡。
//
//   ⇒ 新口径（唯一真相源）：**只认显式来源，绝不猜目录**。
//     前端由谁提供必须由「运行模式」决定，而不是靠"向上爬目录碰运气"。
//     · 生产：`main.cjs` 注入 `resources/server/web-dist`（electron-builder 的
//       `from: dist → to: server/web-dist` 映射，四个 yml 均已配置）；
//     · dev：**不托管** —— Electron 窗口走 Vite (1420) 热更新；
//       若确需局域网访问 dev 前端（`http://<本机IP>:3001`），
//       必须**显式**设置 `YZ_SERVE_WEB_DIST=<前端产物目录>` 才托管。
function resolveWebDist(): string | null {
  // ① 生产：打包版主进程注入（resources/server/web-dist）
  const fromMain = process.env.WEB_DIST;
  if (fromMain && fs.existsSync(path.join(fromMain, 'index.html'))) return fromMain;

  // ② dev 局域网调试：必须**显式**指定产物目录才托管（不再爬目录猜）
  //    未设置 = 明确不托管，交给 Vite —— 这是 dev 的默认正确行为。
  const explicit = process.env.YZ_SERVE_WEB_DIST;
  if (explicit) {
    if (fs.existsSync(path.join(explicit, 'index.html'))) return explicit;
    logger.warn(`[web] YZ_SERVE_WEB_DIST 指向的目录无效（无 index.html）: ${explicit} —— 已忽略，前端仍走 Vite`);
    return null;
  }

  // ③ 两条都没给：不托管。
  //    ⚠️ 这里**必须**保持返回 null，绝不可再退回"向上爬目录"——
  //    那就等于允许陈旧快照冒充 dev 前端（本次事故的根源）。
  return null;
}
const webDist = resolveWebDist();
if (webDist) {
  app.use(express.static(webDist, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      // 入口 HTML 必须每次校验：它引用带 hash 的 chunk，长缓存会在发布后指向已删除的旧文件。
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
    },
  }));
  // SPA fallback：非 /api 的路径回退到 index.html（配合前端路由）
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    // 带扩展名的资源缺失必须返回 404，不能回落成 HTML（否则浏览器会报 MIME 类型错误）。
    if (path.extname(req.path)) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(webDist, 'index.html'), (err) => { if (err) next(); });
  });
  logger.info(`[web] 前端静态资源已托管: ${webDist}（局域网访问 http://<本机IP>:${PORT_NUM}）`);
} else {
  // ★ 可观测性（排障命门，非用户可见）：明确记录"不托管"这一**正常状态**。
  //   此前该分支静默 —— 出事故时无法从日志判断"3001 到底有没有在提供前端"，
  //   只能靠 curl 反推。dev 默认不托管 = 窗口走 Vite (1420)，这是正确行为。
  logger.info(
    process.env.YANZHI_DEV_INSTANCE === '1'
      ? '[web] 未托管前端静态资源（dev 模式：窗口走 Vite，见 WEB_DIST / YZ_SERVE_WEB_DIST 均未显式提供）'
      : '[web] 未托管前端静态资源（未提供 WEB_DIST）—— 局域网 http 访问将不可用，窗口自身不受影响'
  );
}

// 知识工作台三角色 LLM 执行器注册（编纂员/问答员/审计员；种子在 db.ts 顶层 upsert 之后）
registerKbAgentExecutors();

const httpServer = app.listen(PORT_NUM, HOST, () => {
  logger.info(`后端已启动: http://${HOST === '0.0.0.0' ? '<局域网可达>' : HOST}:${PORT_NUM}`);
  startPressureGuardian();
});

function cpuTicks(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

/**
 * 资源压力哨兵：默认开启，每 3 秒采样系统 CPU/可用内存。
 *
 * - warn：所有运行中的任务进入“每步检查点”模式，先在安全边界刷一次快照；
 * - critical：默认自动暂停任务（等当前原子动作结束）+ WAL checkpoint + 紧急快照；
 * - normal：立即解除每步模式，并只自动继续“因资源压力暂停”的任务。
 *
 * 设 YZ_PRESSURE_GUARD=0 可关闭；YZ_PRESSURE_AUTO_PAUSE=off|warn|critical
 * 控制自动暂停档位（默认 critical）。阈值见 pressureThresholdsFromEnv()，
 * 全程旁路，采样/写盘异常不会拖垮任务主链路。
 */
function startPressureGuardian(): void {
  const switchValue = String(process.env.YZ_PRESSURE_GUARD ?? '1').trim().toLowerCase();
  if (switchValue === '0' || switchValue === 'false' || switchValue === 'off') {
    resetPressureRuntime();
    logger.info('[pressure-guardian] 已关闭（YZ_PRESSURE_GUARD=0）');
    return;
  }
  const snapDir = path.join(dataDir, 'task-snapshots');
  const thresholds: PressureThresholds = pressureThresholdsFromEnv(process.env);
  const pausePolicy: PressurePausePolicy = pressurePausePolicyFromEnv(process.env);
  const sampleMs = (() => {
    const raw = Number(process.env.YZ_PRESSURE_SAMPLE_MS);
    return Number.isFinite(raw) ? Math.min(60_000, Math.max(1_000, Math.floor(raw))) : 3_000;
  })();
  let state: PressureState = initialPressureState();
  let prevCpu = cpuTicks();
  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const sample = readSystemPressure(prevCpu);
      prevCpu = cpuTicks();
      const previousLevel = state.level;
      const { level, state: next } = classifyPressure(sample, state, thresholds);
      const escalated = level !== previousLevel;
      const previousAutoPause = getPressureRuntime().autoPauseActive;
      state = next;
      const now = Date.now();
      const runtime = updatePressureRuntime(level, sample, now, pausePolicy);
      const autoPauseNow = runtime.autoPauseActive;
      if (autoPauseNow && !previousAutoPause) {
        const pausedTasks = pauseTasksForResourcePressure();
        logger.warn(`[pressure-guardian] 资源达到自动暂停档位 → 已暂停 ${pausedTasks} 个任务，等待资源恢复`);
      } else if (!autoPauseNow && previousAutoPause) {
        const resumedTasks = resumeTasksAfterResourcePressure();
        logger.info(`[pressure-guardian] 资源恢复 → 已自动继续 ${resumedTasks} 个因压力暂停的任务`);
      }
      recordPressureSample({
        ...sample,
        sampledAt: now,
        level: runtime.level,
        checkpointEveryStep: runtime.checkpointEveryStep,
        autoPauseActive: runtime.autoPauseActive,
        pausedTaskCount: getTasksPausedByResourcePressure(),
      });
      // 旁路记录 Top 进程；正常每分钟一次，压力时段最多每 10 秒一次。
      void maybeRecordProcessAttribution({
        sampledAt: now,
        level: runtime.level,
        cpuPct: sample.cpuPct,
        memFreeRatio: sample.memFreeRatio,
      });
      if (level === 'critical' && escalated) {
        await fspMkdir(snapDir);
        checkpointWal(db as any);
        const n = await flushRunningTaskSnapshots(snapDir);
        logger.warn(`[pressure-guardian] 临界(可用内存${(sample.memFreeRatio * 100).toFixed(1)}%,CPU${sample.cpuPct.toFixed(0)}%) → 每步落盘已开启，已刷 ${n} 个任务快照 + WAL checkpoint`);
      } else if (level === 'warn' && escalated) {
        await fspMkdir(snapDir);
        const n = await flushRunningTaskSnapshots(snapDir);
        logger.warn(`[pressure-guardian] 资源偏紧(可用内存${(sample.memFreeRatio * 100).toFixed(1)}%,CPU${sample.cpuPct.toFixed(0)}%) → 每步落盘已开启，已刷 ${n} 个任务快照`);
      } else if (level === 'normal' && previousLevel !== 'normal') {
        logger.info('[pressure-guardian] 资源压力恢复，已解除每步落盘模式并恢复安全阈值内的任务');
      }
    } catch (e: any) {
      // 旁路：采样/落盘失败绝不影响主链路
      logger.warn('[pressure-guardian] 采样异常(忽略):', e?.message || e);
    } finally {
      ticking = false;
    }
  }, sampleMs);
  timer.unref?.();
}
async function fspMkdir(dir: string): Promise<void> {
  try { const fsp = await import('node:fs/promises'); await fsp.mkdir(dir, { recursive: true }); } catch { /* ignore */ }
}

/**
 * 端口占用（EADDRINUSE）必须给出**可行动**的提示，而不是抛 Unhandled error 崩进程。
 *
 * ★★★ 为什么（2026-10-10 实测故障）：dev 与安装版**同端口 + 同库**后，
 *   若安装版正在运行，dev 后端 listen(3001) 会命中 EADDRINUSE；
 *   旧实现无 error 监听 → `Unhandled 'error' event` → 进程崩溃（见 logs/server-error.log）→
 *   前端 SSE 全断 → 正在跑的任务全被标 interrupted，用户看到的就是「任务执行不下去」。
 *   这里明确报错并退出，让编排器/用户立刻知道根因。
 */
httpServer.on('error', (err: any) => {
  if (err?.code === 'EADDRINUSE') {
    logger.error(
      `[server] 端口 ${PORT_NUM} 已被占用（EADDRINUSE）—— 多半是**安装版言智正在运行**（dev 与它同端口同库）。` +
      `请先退出安装版再启动 dev；或临时换端口：YANZHI_API_PORT=3002（注意库仍是同一份）。`,
    );
  } else {
    logger.error('[server] 监听失败:', err?.message || err);
  }
  process.exit(1);
});

/**
 * 插件 WebSocket 分发层。
 *
 * ★★★ 为什么授权校验必须在这里补（2026-10-16）：
 *   `upgrade` 请求**不经过 Express 中间件链** —— 挂在 `app.use('/api', requireLicense)`
 *   上的门禁对它完全无效。不补就等于在 WebSocket 上开了一个绕过授权的后门
 *   （运维终端能直接拿到 SSH shell，正是最不该被绕过的那类能力）。
 *   授权码走 `?license=` query：浏览器 WebSocket 带不了自定义请求头，与媒体流同一
 *   限制、同一兜底（见 license-guard.ts 的 extractLicenseCode）。
 */
const pluginWsServer = new WebSocketServer({ noServer: true });

/** 取当前已注册的插件 WS 端点；插件系统未初始化时返回空（启动早期来的 upgrade 一律不认领） */
function currentWsRoutes(): PluginWsRoute[] {
  try {
    return getPluginManager().registry.wsRoutes;
  } catch {
    return [];
  }
}

httpServer.on('upgrade', (req, socket, head) => {
  // 运行节点 WS 控制通道（Task 5）：自带 yzn.* 节点令牌认证 + license 校验（runtime-ws 内部）。
  // ★ 必须在通用 wsUpgradeAuthorized（multi JWT 闸）之前分发 —— 节点令牌不是 JWT，那道闸认不了它。
  if ((req.url || '').startsWith('/api/runtime/v1/ws')) {
    void handleRuntimeWsUpgrade(req, socket, head)
      .then((handled) => {
        if (handled) return;
        logger.warn('[ws] 拒绝节点 WS 升级（节点令牌无效或 license 校验失败）');
        try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
        socket.destroy();
      })
      .catch((e) => {
        logger.warn('[ws] 节点 WS 认证异常:', e?.message || e);
        try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
        socket.destroy();
      });
    return;
  }
  // 统一设备通道（2026-12-11，方案 arch-2）：clipboard / notification / transfer / kvm
  // 四类消息共用一条长连，配对令牌 / 本机回环鉴权在 device-channel 内部完成。
  // ★ 必须在通用 wsUpgradeAuthorized（multi JWT 闸）之前分发 —— 设备配对令牌不是 JWT，
  //   那道闸认不了它（与 /api/runtime/v1/ws 同一理由）。
  if ((req.url || '').startsWith('/api/device/ws')) {
    // license 门禁与插件 WS 同口径：授权码走 ?license=（WS 带不了自定义请求头）
    if (isLicenseGuardEnabled() && !isGuardExemptPath(req.url || '')) {
      let query: Record<string, string> = {};
      try {
        query = Object.fromEntries(new URL(req.url || '', 'http://localhost').searchParams);
      } catch { /* URL 异常 → 视为无授权码 */ }
      const code = extractLicenseCode({ headers: req.headers, query } as never);
      if (!code || !verifyLicenseCached(code).valid) {
        try { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
        socket.destroy();
        return;
      }
    }
    let handled = false;
    try {
      handled = handleDeviceWsUpgrade(req, socket, head);
    } catch (e) {
      logger.warn('[ws] 设备通道升级异常:', (e as any)?.message || e);
    }
    if (!handled) {
      logger.warn('[ws] 拒绝设备通道 WS 升级（配对令牌无效且非本机回环）');
      try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
      socket.destroy();
    }
    return;
  }
  // 手机接力 WS：票据 token 不是登录 JWT，由 browser-assist 模块自行校验。
  // 必须在通用 wsUpgradeAuthorized 之前分发，避免重复注册 httpServer upgrade 监听器互杀连接。
  if ((req.url || '').startsWith('/api/browser/assist/ws')) {
    if (assistWsUpgradeHandler) {
      assistWsUpgradeHandler(req, socket, head);
    } else {
      try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
      socket.destroy();
    }
    return;
  }
  // ★ multi 模式 WS 鉴权闸（2026-11-01）：upgrade 不走 Express 中间件链，authMiddleware
  //   对它无效 —— 不挡就是给远程客户端开了无鉴权 WS 后门（聊天流/运维终端）。
  //   guest 模式恒放行（本机桌面行为不变）。
  if (!wsUpgradeAuthorized(req)) {
    logger.warn('[ws] 拒绝未鉴权 WS 升级（multi 模式，无 token 或 token 无效）:', (req.url || '').split('?')[0]);
    try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
    socket.destroy();
    return;
  }
  // 聊天主链路 WS（2026-10-20，SSE→WS 迁移第一步）：/ws/chat 直接走聊天通道，
  // 不经过插件 WS 路由 / license 校验（聊天是核心能力，与聊天 HTTP 路由同源 guest 身份）。
  if ((req.url || '').startsWith('/ws/chat')) {
    handleChatUpgrade(req, socket, head);
    return;
  }
  const route = matchPluginWsRoute(currentWsRoutes(), req.url || '');
  if (!route) {
    // 无人认领：保持 Node 在没有 upgrade 监听时的默认行为（销毁 socket），避免连接悬挂
    socket.destroy();
    return;
  }
  if (isLicenseGuardEnabled() && !isGuardExemptPath(req.url || '')) {
    let query: Record<string, string> = {};
    try {
      query = Object.fromEntries(new URL(req.url || '', 'http://localhost').searchParams);
    } catch { /* URL 异常 → 视为无授权码 */ }
    const code = extractLicenseCode({ headers: req.headers, query } as never);
    if (!code || !verifyLicenseCached(code).valid) {
      // 先回一个 HTTP 403 再断开：前端据此区分「授权问题」与「网络不通」
      try {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      } catch { /* 对端已断 */ }
      socket.destroy();
      return;
    }
  }
  pluginWsServer.handleUpgrade(req, socket, head, (ws) => {
    route.onConnection(ws as never, { url: req.url || '', headers: req.headers });
  });
});

// ★★★ 启动时数据库完整性自检 + 损坏库隔离（2026-10-09，P3）：
//   生产库实测出现 `database disk image is malformed`（6 条消息 + llm_task failed 命中），
//   症状是「任务一跑就断 / 会话打不开」且无前置信号。这里在**任何读写之前**先探一次：
//   好库 → 零副作用；坏库 → 改名隔离（data.db.corrupt-<ts>）并以空库启动，
//   绝不带着坏库静默运行（那会让每个请求随机暴毙）。
//   ★ 必须在 markOrphan* 之前：那些清理本身就要读库，坏库会让它们先炸。
//   ★ DATA_DIR 下的 data.db 与 db.ts 同源（同一 dataDir），此处复用同一路径。
try {
  const dbPath = dbFilePath;
  checkAndQuarantine(dbPath);
} catch (e) { logger.warn('[db-integrity] 自检流程异常（不影响启动）:', e); }

// ★ 2026-10-16 加密凭证自检：把「库里有解不开的密文」在**启动时**就报出来。
//   起因见 services/credential-audit.ts 文件头：dev→生产库逐表合并只搬数据行、主密钥行被跳过，
//   症状是运维「测试连接」报 Unsupported state or unable to authenticate data 且用户无从下手。
//   只报不修、永不抛错。顺序必须在 db-integrity 之后 —— 坏库先被隔离，再谈里面的凭证。
try {
  logCredentialAudit(db);
} catch (e) { logger.warn('[credential-audit] 自检流程异常（不影响启动）:', e); }

// 启动时回收上次进程遗留的运行/任务：仅在没有其他活节点时执行全局回收。
// 单库多节点下，第二个节点启动时不能把第一个节点正在跑的任务标成 interrupted。
if (startupPeerNodes.length > 0) {
  logger.info(
    `[cleanup] 检测到 ${startupPeerNodes.length} 个存活对等节点，跳过启动期全局孤儿任务回收与工作流补投`,
  );
} else {
  try {
    const orphanTasks = markOrphanTasksInterrupted();
    const orphanRuns = markOrphanWorkflowRunsInterrupted();
    const orphanPlans = markOrphanPlanItemsInterrupted();
    const aiRuns = reconcileAgentJobsOnStartup();
    const feedbackLoops = resumeWorkcellFeedbackLoops();
    if (orphanTasks || orphanRuns || orphanPlans || aiRuns.relaunched || aiRuns.interrupted || aiRuns.syncedCompleted || aiRuns.syncedFailed || feedbackLoops.resumed || feedbackLoops.interrupted) {
      logger.info(
        `[cleanup] 已回收遗留任务 ${orphanTasks} 条、遗留工作流运行 ${orphanRuns} 条、遗留计划项 ${orphanPlans} 条、`
        + `AI 排队续拉 ${aiRuns.relaunched} 条、AI 中断 ${aiRuns.interrupted} 条、AI 终态补同步 ${aiRuns.syncedCompleted + aiRuns.syncedFailed} 条、`
        + `运行反馈环恢复 ${feedbackLoops.resumed} 条、中断转人工 ${feedbackLoops.interrupted} 条`,
      );
    }
    resumeWorkflowDeliveries();
  } catch (e) { logger.warn('[cleanup] 遗留运行回收/补投失败:', e); }
  // 自动续跑热重载遗留的 resumable 任务（默认开，YZ_AUTORESUME_RESUMABLE=0 可关；生产 interrupted 不自动重放）
  try {
    const resumed = autoResumeResumableTasks();
    if (resumed) logger.info(`[resume] 自动续跑热重载中断的任务 ${resumed} 条`);
  } catch (e) { logger.warn('[resume] 自动续跑异常:', e); }
}

// 活跃任务租约心跳（默认开，YZ_TASK_LEASE=0 可关）：长 LLM 调用期间持续续租，防止租约过期被其他节点接管。
try { startTaskLeaseHeartbeat(); } catch (e) { logger.warn('[task-lease] 心跳启动失败:', e); }

// 统一后台长任务恢复：重挂仍在运行的 Python/命令作业；浏览器下载因进程内句柄丢失收敛为 stalled。
// 之后补投数据库中尚未交付的终态事件，保证服务在终态回调落地后崩溃也能在下次启动续上。
try {
  const recoverGlobalRuntime = startupPeerNodes.length === 0;
  startBackgroundJobRuntime({ recover: recoverGlobalRuntime });
  if (recoverGlobalRuntime) {
    const interrupted = recoverInterruptedPublishTargets();
    if (interrupted) logger.warn(`[publishing] 启动恢复：${interrupted} 个中断的发布目标已标记失败，不会自动重发`);
  }
  if (recoverGlobalRuntime) {
    deliverPendingBackgroundJobEvents();
  } else {
    logger.info('[background-job] 多节点模式跳过启动期全局恢复与终态补投');
  }
} catch (e) { logger.warn('[background-job] 启动恢复失败:', e); }

try {
  startGoalScheduler({ recover: startupPeerNodes.length === 0 });
} catch (e) { logger.warn('[goal] 目标调度器启动失败:', e); }
try {
  startGoalScheduleScheduler();
} catch (e) { logger.warn('[goal-schedule] 定时目标调度器启动失败:', e); }

// 启动时清理已移除的内置模型平台残留记录（local-model-*）
try {
  db.prepare("DELETE FROM model WHERE id LIKE 'local-model-%'").run();
  db.prepare("DELETE FROM platform WHERE id LIKE 'local-model-%'").run();
  logger.info('[cleanup] 已清理内置模型平台残留记录');
} catch (e) { logger.warn('[cleanup] 清理内置模型平台残留失败:', e); }

// 启动时把历史随机 ID 的内置「本地模型」平台迁移为确定性 ID（ollama-local），跨机器一致
try {
  migrateLegacyLocalPlatformRows();
} catch (e) { logger.warn('[migrate] 本地模型平台迁移失败:', e); }

// 启动时种子化 RBAC（权限树 + 根组织 + 系统管理员角色），幂等
try {
  seedRbac();
  // 默认管理员占位（2026-11-01；2026-11-02 改为「缺了就补种」）：multi 模式下调用，
  // 只要 yanZhiPower 占位行不在就补一条（空密码 + 强制改密）。空库首启会走 /setup 自己设密码。
  if (getAuthMode() === 'multi') {
    try {
      if (ensureDefaultAdmin()) console.log('[rbac] 已补种管理员占位账号 yanZhiPower（空密码登录后强制改密）');
    } catch (e) { console.warn('[rbac] 默认管理员创建失败（不影响启动）:', e); }
  }
  if (!isPersonalProduct()) {
    try {
      ensureDefaultWorkspace();
    } catch (e) {
      console.warn('[workspace] 默认企业空间初始化失败（不影响启动）:', e);
    }
    try {
      const demo = ensureDemoAccounts();
      if (demo.users.length || demo.workspaces.length) {
        logger.info(`[demo] 已初始化体验账号: users=${demo.users.join(', ') || 'none'} workspaces=${demo.workspaces.join(', ') || 'none'}`);
      }
    } catch (e) {
      console.warn('[demo] 体验账号初始化失败（不影响启动）:', e);
    }
  }
} catch (err) {
  logger.warn('[rbac] 种子化失败（不影响启动）:', err instanceof Error ? err.message : err);
}

// 启动时为所有用户惰性初始化 agens 线上平台及其模型
// （首次 seed；已存在则只补齐接口新增模型 + 纠正历史 id/别名拼写 + 按名称补齐媒体能力，不覆盖用户改过的字段）
try {
  const r = syncAgensPlatformForAllUsers();
  if (r.renamed.length) logger.info(`[agens] 已纠正历史平台 id 拼写: ${r.renamed.join(', ')}`);
  if (r.repointed.length) logger.info(`[agens] 已修复旧平台孤儿引用: ${r.repointed.join(', ')}`);
  if (r.seeded.length) logger.info(`[agens] 已为用户初始化平台: ${r.seeded.join(', ')}`);
  if (r.addedModels.length) logger.info(`[agens] 已补齐新模型: ${[...new Set(r.addedModels)].join(', ')}`);
  if (r.capsFilled.length) logger.info(`[agens] 已按模型名补齐能力: ${[...new Set(r.capsFilled)].join(', ')}`);
  if (r.migrated.length) logger.info(`[agens] 默认模型已切到 agnes-3.0-flash: ${r.migrated.join(', ')}`);
} catch (e) { logger.warn('[agens] 初始化平台失败:', e); }

// 启动时幂等补齐本机 OpenAI 兼容模型网关（8099 生图/对话 + 8080 llama.cpp），
// dev 与安装包环境共用同一套 seed，不覆盖用户已修改的配置。
try {
  const local = ensureLocalModelPlatforms();
  if (local.platforms.length || local.models.length) {
    logger.info(`[local-models] 已注册本机平台 ${local.platforms.length} 个、模型 ${local.models.length} 个`);
  }
} catch (e) { logger.warn('[local-models] 注册本机模型平台失败:', e); }

// 启动时去重 model 表：同一 (platform_id, model_id) 多行 → 保留确定性 id，其余删并重指引用。
// ★ 2026-10-14：修 2026-10-11 跨库合并留下的重复行（当时只按主键 id 去重，而同一平台模型存在
//   多种 id 形态：旧拼写 `agnes-<mid>` / 新前缀 `agens-<mid>` / 迁移 uuid → 全部照插）。
//   去重后再补唯一索引防复发 —— **顺序不可反**：库里还有重复时建唯一索引会被静默吞掉。
try {
  const removed = dedupeDuplicateModelRows(db);
  if (removed) logger.info(`[model] 已去重重复模型行 ${removed} 条`);
} catch (e) { logger.warn('[model] 去重模型行失败:', e); }
ensureModelDedupeIndex(db);

// 一次性把小于 1M 的模型上下文窗口提到 1M（本机平台如 Ollama 跳过，已 ≥1M 的保留不动）
try {
  const n = bumpModelContextWindowToDefault();
  if (n) logger.info(`[model] 上下文窗口默认提到 1M，共更新 ${n} 个模型`);
} catch (e) { logger.warn('[model] 上下文窗口默认值迁移失败:', e); }

// 2026-12-29：清掉 agent 侧历史上被写死的采样默认值，归还模型/厂商决定。
// 旧逻辑把 max_tokens 从 2048 提到 65536，结果本地小模型直接 400（不支持 64K 输出上限）。
// 现在 agent 侧默认 NULL（请求不发该字段），输出上限与思考强度由 model.max_tokens /
// model.reasoning_effort 或厂商默认决定。幂等执行：只清「恰好等于历史默认值」的行。
try {
  const n = db.prepare(
    'UPDATE agent SET max_tokens = NULL, updated_at = ? WHERE max_tokens = ? OR max_tokens = ?',
  ).run(Date.now(), LEGACY_AGENT_MAX_TOKENS, LEGACY_AGENT_MAX_TOKENS_64K).changes;
  if (n) logger.info(`[agent] 清除旧 max_tokens 默认（${LEGACY_AGENT_MAX_TOKENS} / ${LEGACY_AGENT_MAX_TOKENS_64K} → NULL），共 ${n} 个`);
  const b = db.prepare(
    "UPDATE agent SET temperature = NULL, top_p = NULL, frequency_penalty = NULL, presence_penalty = NULL, updated_at = ? "
    + "WHERE (is_builtin = 1 OR id LIKE 'a_builtin_%' OR id LIKE 'a_wf_%') "
    + 'AND temperature = 0.7 AND top_p = 1.0 AND frequency_penalty = 0 AND presence_penalty = 0',
  ).run(Date.now()).changes;
  if (b) logger.info(`[agent] 清除内置 agent 旧采样默认值（→ NULL，跟随模型厂商），共 ${b} 个`);
} catch (e) { logger.warn('[agent] 旧采样默认值清理失败:', e); }

// 内置「调研报告生成助手」智能体：幂等 seed（首次创建 / 版本升级覆盖修正）+ LLM 节点模型自动回填
try {
  const s = seedBuiltinWorkflowAgents(db);
  if (s.seeded.length) logger.info(`[builtin-wf] 已内置工作流智能体: ${s.seeded.join(', ')}`);
  if (s.restored.length) logger.info(`[builtin-wf] 定义版本升级，已还原内置工作流: ${s.restored.join(', ')}`);
  const f = ensureBuiltinWorkflowModel(db);
  if (f.filled) logger.info('[builtin-wf] 内置工作流 LLM 节点已自动回填模型');
} catch (e) { logger.warn('[builtin-wf] 初始化失败:', e); }

// 把每个工作流注册成 wf_<agentId> 工具（工作流模式 AI 形态的调用通道）。
// 必须在内置工作流 seed 之后跑：先有 agent 行才有工具可注册。
// 全量注册不占模型上下文 —— 真正发给模型的只有会话 builtin_tool_ids 里挂载的那几个。
try {
  const t = syncWorkflowTools();
  if (t.registered.length) logger.info(`[workflow-tools] 已注册工作流工具 ${t.registered.length} 个: ${t.registered.join(', ')}`);
  if (t.removed.length) logger.info(`[workflow-tools] 已注销失效工作流工具 ${t.removed.length} 个`);
} catch (e) { logger.warn('[workflow-tools] 注册失败:', e); }

try {
  const names = registerAutomationTools();
  logger.info(`[automation-tools] 已注册 ${names.length} 个自动化工具`);
} catch (e) {
  logger.warn('[automation-tools] 注册失败:', e);
}

try {
  const names = registerSystemMonitorTools();
  logger.info(`[system-monitor-tools] 已注册 ${names.length} 个只读资源查询工具`);
} catch (e) {
  logger.warn('[system-monitor-tools] 注册失败:', e);
}

try {
  const names = registerSecurityDiffTool();
  logger.info(`[security-diff] 已注册 ${names.length} 个只读变更审查工具`);
} catch (e) {
  logger.warn('[security-diff] 注册失败:', e);
}

try {
  const names = registerCodeVideoPreviewTool();
  logger.info(`[code-video-preview] 已注册 ${names.length} 个单帧预览工具`);
} catch (e) {
  logger.warn('[code-video-preview] 注册失败:', e);
}

try {
  const names = registerSecurityDiffTool();
  logger.info(`[security-diff] 已注册 ${names.length} 个只读变更审查工具`);
} catch (e) {
  logger.warn('[security-diff] 注册失败:', e);
}

// 历史遗留诊断智能体清理：删掉手工创建的 diag_min_loop（含其 workflow_run），
// 并把挂在它上面的会话重绑到真正的智能体 —— 必须先重绑再删，否则会话的
// agent 级工具挂载 / 子智能体 / MCP 挂载会因悬空 id 全线静默失效。
// 幂等：删完 WHERE 不再命中，不需要标记位。
try {
  const c = cleanupLegacyDiagAgents(db);
  if (c.deletedAgents || c.reboundConversations || c.deletedRuns) {
    logger.info(
      `[cleanup] 已清理遗留诊断智能体：agent ${c.deletedAgents} 行、workflow_run ${c.deletedRuns} 条、重绑会话 ${c.reboundConversations} 个`,
    );
  }
} catch (e) { logger.warn('[cleanup] 遗留诊断智能体清理失败:', e); }

// 数据面预热（P4.1）：内置项目库数据源 + 全表自动本体。
// 异步生成不阻塞启动；生成完即 published，智能体启动后可直接取数（首次调用也会同步兜底等待）。
// ★ owner 用真实默认用户而非硬编码 'guest'：登录态下历史/运行时数据归 user-yanzhipower-default，
//   落到 guest 既会因确定性 id 撞主键每次重启报错，又让登录用户看不到内置库（见 resolveBuiltinOwnerId）。
try {
  const ownerId = resolveBuiltinOwnerId();
  ensureProjectDataSource(ownerId);
  ensureBuiltinOntologies(ownerId);
  logger.info('[data] 内置项目库数据源与自动本体预热已触发');
} catch (e) { logger.warn('[data] 数据面预热失败:', e); }

// 产物路径一次性回填（2026-09-23）：把 conversation_file 里的**相对路径**补成绝对路径。
// ★ 为什么需要：历史数据里有相对路径登记（实测 1 条），它随进程 cwd 漂移，
//   任何"按当前产物根解析"的读取都读不到 → 表现为「图片生成时能看到、后来预览打不开」。
//   回填成绝对路径后即固化（配合静态路由的方案 A/B，见 services/artifact-dir.ts）。
//   幂等：已是绝对路径的行跳过；只在启动时跑一次，开销可忽略。
try {
  const bf = backfillRelativeArtifactPaths();
  if (bf.fixed || bf.unresolved) {
    logger.info(`[artifact] 产物路径回填：扫描 ${bf.scanned} 条，修正 ${bf.fixed} 条，仍无法定位 ${bf.unresolved} 条`);
  }
} catch (e) { logger.warn('[artifact] 产物路径回填失败:', e); }

// Windows 混合分隔符回填（2026-10-22）：`C:\a/b\c` → `C:\a\b\c`。
// ★ 为什么：joinArtifactPath 旧版无条件用 `/` 拼根，历史登记行的 path 是混合路径。
//   Node fs 读得动，所以预览一直正常；但「在文件夹中显示」走 explorer /select，
//   混合路径会让它**静默失败**并打开默认目录（用户实报「跳到了文档」）。
//   源头已修，这里把存量洗净；幂等，只在 win32 上执行。
try {
  const sepBf = backfillWindowsPathSeparators();
  if (sepBf.fixed) logger.info(`[artifact] 分隔符回填：扫描 ${sepBf.scanned} 条，修正 ${sepBf.fixed} 条`);
} catch (e) { logger.warn('[artifact] 分隔符回填失败:', e); }

// 定价单位落库迁移（2026-10-18）：库里仍是「元/千 token」的旧定价 ×1000 → 「元/百万」。
// ★ 为什么必须落库迁移：UI 端（离线直连库）**也直接写 `model` 表**，只迁一端会出现
//   「同一条记录两端单位不一致」——金额时大时小 1000 倍且极难复现（坑 #20）。
//   换算与驱动的唯一实现在 `@yan-zhi/shared`，server / UI 两端各调一次同一段逻辑。
// ★ 幂等：只改 `unit !== 'per_1m'` 的行；标记位写进 `app_config`（只省一次扫描，
//   写失败也无害 —— 读时 `normalizePricing` 仍然兜底）。
// ★ 不阻塞启动：整段在微任务里跑完（同步 sqlite），失败只告警。
void migrateModelPricingUnit().then((r) => {
  if (r.ran && (r.updated || r.failed.length)) {
    logger.info(`[pricing] 定价单位迁移：扫描 ${r.scanned} 行，改写 ${r.updated} 行（元/千 → 元/百万）${r.failed.length ? `，失败 ${r.failed.length} 行` : ''}`);
  }
}).catch((e) => logger.warn('[pricing] 定价单位迁移失败（读时兜底仍生效）:', e));

// 启动对话定时任务调度器（内部有 guard，只会启动一次）
startScheduledTaskScheduler();
// 任务看板自动认领（60s 轮询）：只派「等待认领 + 无未完成阻塞 + 无 no-auto-claim 标签」的议题
startTaskBoardAutoClaimScheduler();
// 审批超时（60s 轮询）：到点按节点配置提醒 / 自动通过 / 自动拒绝
startApprovalTimeoutScheduler();

// 启动记忆整理（Dreaming）调度器：每日按配置时刻后台整理记忆
startMemoryDreamingScheduler();
// 启动记忆同步（外部数据源定时拉取→写入记忆）调度器
startMemorySyncScheduler();
startMemoryObservabilityMaintenance();
// 请求监控明细 90 天滚动保留（归档网关月度汇总后再删明细）
startRequestLogRetention(db);
// 舆情自动采集调度器：每小时拉取财经 RSS → 分类 → 关联企业 → 同步 K 线
startSentimentScheduler();

// 企业工作节点巡检：离线状态回收 + 过期工作区停止
try {
  startRuntimeRepositoryJanitor();
} catch (e) {
  logger.warn('[runtime] 节点巡检启动失败:', e);
}

// Task 7：PG 模式下启动即连接 + 迁移 + health 检查；失败明确退出，
// 绝不允许"配置成 postgres 但实际半可用/静默回落 SQLite"的状态。
if (currentRepositoryBackend() === 'postgres') {
  void getEnterpriseRepository()
    .then(async (repo) => {
      const h = await repo.health();
      logger.info('[repo] PostgreSQL repository 就绪:', h.detail);
    })
    .catch((e) => {
      console.error('[repo] PostgreSQL repository 初始化失败，进程退出:', e?.message || e);
      process.exit(1);
    });
}

// 启动钉钉 Stream 客户端：为所有启用的 dingtalk 连接器恢复长连接
try {
  syncDingtalkStreamClients();
} catch (e) {
  logger.warn('[im] 钉钉 Stream 客户端启动失败:', e);
}

// 启动飞书长连接客户端：为所有启用的 feishu 连接器恢复 WSClient（免公网回调）
try {
  syncFeishuStreamClients();
} catch (e) {
  logger.warn('[im] 飞书长连接客户端启动失败:', e);
}

// 插件系统初始化：恢复已启用插件、同步工具到 ToolRegistry、挂载插件后端路由
(async () => {
  try {
    // 先让刚启动的 HTTP 服务处理一轮 health/首批静态请求，再进入插件同步。
    // 插件初始化会连续执行大量同步 SQLite 与模块注册；若立即开跑，会把已监听端口的
    // health 响应一起堵到初始化结束，桌面端因此白等数秒才拿到窗口。
    const pluginStartDelay = Math.max(0, Number(process.env.YZ_PLUGIN_START_DELAY_MS ?? 250) || 0);
    if (pluginStartDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, pluginStartDelay));
    }
    // 插件宿主桥注入（mode-pluginization P0）：插件包形态的后端入口经 globalThis.__YZ_SERVER_HOST__
    // 取宿主能力；源码注册形态（现状全部内置插件）不走 globalThis，提前注入无害。
    const { injectServerHostBridge } = await import('./host-bridge.js');
    injectServerHostBridge();
    const mgr = getPluginManager(nodeAdapter);
    const excludedPlugins = excludedPluginIds();
    await mgr.init();
    // DB 里可能仍保存着上一版 Pro 的 enabled 状态。当前构建未包含的插件必须先移出
    // 本次运行内存，否则它们会继续出现在 /api/plugins、贡献运行时模式，甚至让前端
    // 去加载并不存在的 yz://plugin/<id>/frontend/index.mjs。
    const evicted = await mgr.evictUnavailable(excludedPlugins);
    if (evicted.length) {
      logger.info(`[plugin] 本次构建未包含的插件已从运行时隐藏（保留数据库偏好）: ${evicted.join(', ')}`);
    }
    // 注册内置插件。mode-pluginization P1：git-explorer / skins 已有「预构建插件包」形态
    // （build-plugins.mjs → plugins/builtin/<id>/），**包优先、源码兜底** ——
    // 包缺失（未跑构建的 dev/CI）走源码注册，行为与历史完全一致。
    const builtinPkgs = scanBuiltinPackages();
    // ★ P5 打包选择集：未选插件不注册 —— 包里的插件目录已被 prune 移出，但源码兜底
    //   注册仍会把它们拉起来（目录没了、插件还在）。排除名单来自 edition.json.pluginsExcluded
    //   （main.cjs → YZ_BUILD_PLUGINS_EXCLUDED）；开发态/存量包没有该 env = 空集。
    if (excludedPlugins.size) {
      logger.info(`[plugin] 本次构建排除 ${excludedPlugins.size} 个插件，跳过注册:`, [...excludedPlugins].join(', '));
    }
    // 包优先、源码兜底的统一装载器（mode-pluginization P1/P2）
    const registerPkgOrSource = async (id: string, source: () => Promise<void>): Promise<void> => {
      if (excludedPlugins.has(id)) {
        logger.info(`[plugin] ${id} 未包含在本次构建（YZ_BUILD_PLUGINS_EXCLUDED）→ 跳过`);
        return;
      }
      const pkg = builtinPkgs.byId.get(id);
      if (pkg) {
        logger.info(`[plugin] ${id} 以内置插件包装载:`, pkg.packageDir);
        await mgr.registerBuiltin(pkg.manifest, pkg.entryPath, true);
        return;
      }
      await source();
    };
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('git-explorer', async () => {
        const { gitExplorerManifest, gitExplorerModule } = await import('./plugins/git-explorer.js');
        await mgr.registerBuiltin(gitExplorerManifest, gitExplorerModule);
      });
    }
    // computer-use 高危权限（desktop-input）：产品口径为内置插件默认开启（用户仍可在插件管理页停用）
    // 移动端（MOBILE_MODE）无桌面输入环境，跳过注册避免运行时崩溃
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('computer-use', async () => {
        const { computerUseManifest, computerUseModule } = await import('./plugins/computer-use.js');
        await mgr.registerBuiltin(computerUseManifest, computerUseModule, true);
      });
      // 完整桌面包必须把“本机执行”显式写入插件配置：插件包运行时会丢失后端进程的部分
      // Electron 环境变量，仅靠 process.env 会把完整桌面误判成轻量壳。
      if (process.env.YZ_DESKTOP_LOCAL_EXECUTION === '1') {
        const plugin = mgr.get('computer-use');
        if (!plugin) {
          // 精简包可能按 --plugins 明确排除了 computer-use；此时没有配置对象可写，
          // 不能 throw 中断后续插件（ops-shell 等）的注册。
          logger.info('[plugin] computer-use 未包含在本次构建 → 跳过本机执行配置');
        } else {
          const wasEnabled = plugin?.state === 'enabled';
          if (wasEnabled) await mgr.disable('computer-use');
          await mgr.setConfig('computer-use', {
            ...(plugin?.config || {}),
            localExecution: true,
          });
          if (wasEnabled) await mgr.enable('computer-use');
        }
      }
      // 轻量壳执行桥：仅当本次构建仍包含 computer-use / remote-control 时才需要。
      // 运维专包两者都裁掉时不再多注册一个无关插件（/api/plugins 只留运维闭包）。
      const keepsDesktopCapability = !excludedPlugins.has('computer-use') || !excludedPlugins.has('remote-control');
      if (keepsDesktopCapability) {
        await registerPkgOrSource('desktop-capability', async () => {
          const { desktopCapabilityManifest, desktopCapabilityModule } = await import('./plugins/desktop-capability.js');
          await mgr.registerBuiltin(desktopCapabilityManifest, desktopCapabilityModule, true);
        });
      } else {
        logger.info('[plugin] computer-use / remote-control 均未包含 → 跳过 desktop-capability 注册');
      }
    }
    // remote-control（2026-10-25 起移动端同样注册）：手机是「控制端」的重要形态 ——
    // 看并操作桌面机只依赖 WS 信令 + REST（activate 期零桌面专属动作；C# 代理与剪贴板
    // powershell 都是被控会话内**按需**拉起，移动端走不到那条路径）。
    // 被控端（屏幕采集/输入注入/rc:* IPC）仍仅桌面可用 —— RemoteControlHost 无 electronAPI 自动跳过。
    await registerPkgOrSource('remote-control', async () => {
      const { remoteControlManifest, remoteControlModule } = await import('./plugins/remote-control.js');
      await mgr.registerBuiltin(remoteControlManifest, remoteControlModule);
    });
    // notes-intel（2026-12-28）：笔记/会议决策的只读检索工具。注册本身不产生任何进程或外发；
    // 工具只有经 routes/mcp-access-keys.ts 签发的 access key 才能被外部 MCP 客户端调到，
    // 且 execute 内一律按 ctx.userId 过滤（拿不到身份就失败关闭）。
    await registerPkgOrSource('notes-intel', async () => {
      const { notesIntelManifest, notesIntelModule } = await import('./plugins/notes-intel.js');
      await mgr.registerBuiltin(notesIntelManifest, notesIntelModule, true);
    });
    // android-mirror（安卓远控 / scrcpy）：依赖本机 adb 与 tools/scrcpy，只登记桌面端。
    // 默认开启 —— 不点「连接」时不产生任何进程。
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('android-mirror', async () => {
        const { androidMirrorManifest, androidMirrorModule } = await import('./plugins/android-mirror.js');
        await mgr.registerBuiltin(androidMirrorManifest, androidMirrorModule, true);
      });
    }
    // 内置皮肤包：纯声明式（contributes.themes + 静态壁纸），默认启用，设置→皮肤库切换。
    // 包形态 = skins 目录的 multi manifest（27 套各自注册，共享 noop 入口）；缺包回退源码注册。
    const skinsPkg = builtinPkgs.multiPackages.find((p) => p.manifests.some((m) => typeof m.id === 'string' && m.id.startsWith('skin-')));
    if (excludedPlugins.has('skins')) {
      logger.info('[plugin] skins 未包含在本次构建 → 跳过皮肤注册（壁纸资产也不随包）');
    } else if (skinsPkg) {
      for (const m of skinsPkg.manifests) {
        await mgr.registerBuiltin(m, skinsPkg.entryPath, true);
      }
    } else {
      const { registerBuiltinSkins } = await import('./plugins/skins.js');
      await registerBuiltinSkins();
    }
    // 剪辑模式（P4）：后端接口 + /clip 路由 + 模式元数据都随插件；桌面与移动端都注册
    // （剪辑不需要桌面专属能力，手机端同样可用）。
    // ★ 这里必须动态导入：移动精简包会在编译后物理删除整组剪辑源码；
    //   若保留静态 import，Node 会在加载 index.js 时先解析已删除模块而直接启动失败。
    await registerPkgOrSource('clip-mode', async () => {
      const { clipModeManifest, clipModeModule } = await import('./plugins/clip-mode.js');
      await mgr.registerBuiltin(clipModeManifest, clipModeModule);
    });
    // AI 导演模式：独立工作台 /director（2026-12-02）。此前只是 ClipWorkbench 的浮层，
    // 现与 clip/dev/wf 平级；P1a 为声明式插件（接口与种子仍在 clip-mode，P1b 再迁）。
    await registerPkgOrSource('director-mode', async () => {
      const { directorModeManifest, directorModeModule } = await import('./plugins/director-mode.js');
      await mgr.registerBuiltin(directorModeManifest, directorModeModule);
    });
    // 电商带货视频流水线（2026-12-19，融入 ClipForge）：商品→脚本闸门→免费/AI成片→文案。
    await registerPkgOrSource('video-commerce-pipeline', async () => {
      const { videoCommerceManifest, videoCommerceModule } = await import('./plugins/video-commerce-pipeline.js');
      await mgr.registerBuiltin(videoCommerceManifest, videoCommerceModule);
    });
    // 智造设计：空间 / 室内 / 结构 / 机械评审工作台，桌面与移动共用同一路由。
    await registerPkgOrSource('design-studio', async () => {
      const { designStudioManifest, designStudioModule } = await import('./plugins/design-studio.js');
      await mgr.registerBuiltin(designStudioManifest, designStudioModule);
    });
    // 建模工作室（Pro / 桌面与 Web）：独立 3D 建模，数控自由建模复用同一网格文档。
    await registerPkgOrSource('modeling-studio', async () => {
      const { modelingStudioManifest, modelingStudioModule } = await import('./plugins/modeling-studio.js');
      await mgr.registerBuiltin(modelingStudioManifest, modelingStudioModule);
    });
    // 通用 UI 设计工作台（桌面与移动共用）：灵感、令牌、组件、方案与预览。
    await registerPkgOrSource('ui-design-workbench', async () => {
      const { uiDesignWorkbenchManifest, uiDesignWorkbenchModule } = await import('./plugins/ui-design-workbench.js');
      await mgr.registerBuiltin(uiDesignWorkbenchManifest, uiDesignWorkbenchModule, true);
    });
    // 数控工作室（Pro / 桌面与 Web）：3D 打印建模、打印前检查与 STL 导出原型。
    await registerPkgOrSource('cnc-studio', async () => {
      const { cncStudioManifest, cncStudioModule } = await import('./plugins/cnc-studio.js');
      await mgr.registerBuiltin(cncStudioManifest, cncStudioModule);
    });
    // 桌面专业软件适配器：只探测/调用本机真实 Inkscape 与 Blender，不自动安装。
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('desktop-app-adapters', async () => {
        const { desktopAppAdaptersManifest, desktopAppAdaptersModule } = await import('./plugins/desktop-app-adapters.js');
        await mgr.registerBuiltin(desktopAppAdaptersManifest, desktopAppAdaptersModule, true);
      });
    }
    // 电子工坊（Pro / 桌面）：打板、机器人、懒人开关与跨工作室创客项目。
    await registerPkgOrSource('electronics-studio', async () => {
      const { electronicsStudioManifest, electronicsStudioModule } = await import('./plugins/electronics-studio.js');
      await mgr.registerBuiltin(electronicsStudioManifest, electronicsStudioModule);
    });
    // 小说工作室：独立创作模式，桌面与移动端同时注册。
    await registerPkgOrSource('novel-studio', async () => {
      const { novelStudioManifest, novelStudioModule } = await import('./plugins/novel-studio.js');
      await mgr.registerBuiltin(novelStudioManifest, novelStudioModule);
    });
    // 开发 / 工作流模式（P4）：纯视图插件，贡献模式元数据与 /code、/workflow 路由。
    // 引擎与工具留基座，停用只让入口消失（会话/工程数据不动）。
    await registerPkgOrSource('dev-mode', async () => {
      const { devModeManifest, devModeModule } = await import('./plugins/dev-mode.js');
      await mgr.registerBuiltin(devModeManifest, devModeModule);
    });
    await registerPkgOrSource('wf-mode', async () => {
      const { wfModeManifest, wfModeModule } = await import('./plugins/wf-mode.js');
      await mgr.registerBuiltin(wfModeManifest, wfModeModule);
    });
    await registerPkgOrSource('rpa-mode', async () => {
      const { rpaModeManifest, rpaModeModule } = await import('./plugins/rpa-mode.js');
      await mgr.registerBuiltin(rpaModeManifest, rpaModeModule);
    });
    // 嵌入式开发模式（Pro / 桌面端）：纯视图插件，贡献 /embedded 路由。P0 串口/模拟/判分/
    // 证据全在共享层前端执行，无后端接口；移动端不注册（只保留课程与模拟实验本身）。
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('embedded-mode', async () => {
        const { embeddedModeManifest, embeddedModeModule } = await import('./plugins/embedded-mode.js');
        await mgr.registerBuiltin(embeddedModeManifest, embeddedModeModule);
      });
    }
    // 学习模式（Pro）：纯视图插件，页面入口随插件选择集裁剪；学习数据与 API 留在基座。
    await registerPkgOrSource('learning-mode', async () => {
      const { learningModeManifest, learningModeModule } = await import('./plugins/learning-mode.js');
      await mgr.registerBuiltin(learningModeManifest, learningModeModule);
    });
    // 视觉学习模式（Pro）：独立顶层模式，按数学、物理、医学等科目组织可视化场景。
    await registerPkgOrSource('visual-learning-mode', async () => {
      const { visualLearningModeManifest, visualLearningModeModule } = await import('./plugins/visual-learning-mode.js');
      await mgr.registerBuiltin(visualLearningModeManifest, visualLearningModeModule);
    });
    // 求职工作台（Pro / 桌面与移动）：数据首版留前端本地，插件负责路由与求职场景提示词。
    await registerPkgOrSource('career-mode', async () => {
      const { careerModeManifest, careerModeModule } = await import('./plugins/career-mode.js');
      await mgr.registerBuiltin(careerModeManifest, careerModeModule);
    });
    // 游戏工作室（Pro / 桌面端）：完整 OpenGame Studio 运行时 + 游戏制作人智能体。
    // 与顶栏“AI 代玩”浏览器游戏窗完全分离；移动端不注册该模式。
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('game-studio', async () => {
        const { gameStudioManifest, gameStudioModule } = await import('./plugins/game-studio.js');
        await mgr.registerBuiltin(gameStudioManifest, gameStudioModule);
      });
    }
    // Game Pilot（桌面端 / Pro）：游戏工作室 AI 试玩员。注册为未启用（registerBuiltin 默认
    // enabled=false），需在插件管理里手动开启 —— 它能控制系统级键鼠，不做默认开启。
    if (!process.env.MOBILE_MODE) {
      await registerPkgOrSource('game-pilot', async () => {
        const { gamePilotManifest, gamePilotModule } = await import('./plugins/game-pilot.js');
        await mgr.registerBuiltin(gamePilotManifest, gamePilotModule);
      });
    }
    // 移动端一级模式包含运维 / 安全 / 店铺，因此这三个插件的后端模块必须与前端页面
    // 同时注册；只恢复数据库里的 enabled 状态而不注册模块，会让 UI 调用的
    // /plugin/{ops-shell,sec-lab,shop-ops}/* 全部落 404。
    await registerPkgOrSource('ops-shell', async () => {
      const { opsShellManifest, opsShellModule } = await import('./plugins/ops-shell.js');
      await mgr.registerBuiltin(opsShellManifest, opsShellModule, true);
    });
    // 测试模式：桌面与移动端共用执行器与工作台；远程托管网络版仍由 HOSTED_BLOCKED 隔离。
    await registerPkgOrSource('qa-mode', async () => {
      const { qaModeManifest, qaModeModule } = await import('./plugins/qa-mode.js');
      await mgr.registerBuiltin(qaModeManifest, qaModeModule, true);
    });
    // CICD / Java 仍属桌面重工作台：移动端没有本地发布与 JVM 项目环境。
    if (!process.env.MOBILE_MODE) {
      // CICD 流水线插件：本地一键发布（打包→备份→上传→重启），复用 ops-shell SSH 连接
      // ★ 包形态自带一份 ops-shell 助手拷贝（连接池独立，凭据同源 plugin_storage —— P3 记录）
      await registerPkgOrSource('cicd-pipeline', async () => {
        const { cicdManifest, cicdModule } = await import('./plugins/cicd-pipeline.js');
        await mgr.registerBuiltin(cicdManifest, cicdModule, true);
      });
      // Java 开发套件：Maven/Gradle/Spring Boot/调试/测试/格式化/MyBatis
      await registerPkgOrSource('java-suite', async () => {
        const { javaSuiteManifest, javaSuiteModule } = await import('./plugins/java-suite.js');
        await mgr.registerBuiltin(javaSuiteManifest, javaSuiteModule, true);
      });
    }
    // 安全工作台：授权范围内的侦察/扫描/审计（护栏：授权范围 + 危险动作黑名单 + 全量审计）
    await registerPkgOrSource('sec-lab', async () => {
      const { secLabManifest, secLabModule } = await import('./plugins/sec-lab.js');
      await mgr.registerBuiltin(secLabManifest, secLabModule, true);
    });
    // 店铺运营（亚马逊/淘宝/1688/跨境中转仓）：P0 只读 + 店铺连接管理
    await registerPkgOrSource('shop-ops', async () => {
      const { shopOpsManifest, shopOpsModule } = await import('./plugins/shop-ops.js');
      await mgr.registerBuiltin(shopOpsManifest, shopOpsModule, true);
    });
    // ★ 随包的可后装插件（--plugins=<optional id> 时打包脚本把它们拷进 builtin）：
    //   registerBuiltin 第三参缺省 enabled=true —— 首次注册即启用（2026-12-31 用户拍板：
    //   「默认都启动」）。旧库残留 disabled 行由下方 v4 一次性迁移自愈，
    //   之后用户在插件管理页的停用选择继续永久尊重。
    for (const [id, pkg] of builtinPkgs.byId) {
      if (excludedPlugins.has(id) || mgr.get(id)) continue;
      await mgr.registerBuiltin(pkg.manifest, pkg.entryPath);
      logger.info(`[plugin] 可后装插件已登记（未启用）: ${id}`);
    }
    // ★ 运行时插件模式登记（模式插件运行时装载）：授权放行 / 会话校验 / 模型切模式
    //   都以这份集合为准。后装 .yzp 声明的 contributes.mode 不可能出现在构建期模式表里，
    //   漏登记的表现是「插件启用、入口在，但模式一用就落回 office / 码不放行」。
    const runtimeModes = refreshRuntimeModes(mgr);
    if (runtimeModes.length) logger.info(`[plugin] 运行时插件模式: ${runtimeModes.join(', ')}`);
    // 旧库一次性迁移：本版本起内置高危插件默认开启（新装库在 registerBuiltin 首次注册即启用；
    // 旧库已存在 disabled 行不会被动到），按标记只执行一次，之后用户停用状态永久尊重。
    // v2 单独修复 ops-shell：旧版数据库里曾留下 disabled 行，同时 v1 标记已写入，
    // 导致升级 Pro 后“运维”模式入口仍显示插件未启用。这里只对 ops-shell 再迁移一次，
    // 此后用户在插件管理页的停用选择继续永久生效。
    // v3 同款修复 clip-mode：剪辑插件曾以 disabled 行残留在旧库，registerBuiltin 对已存在
    // 行保留状态、defaultEnabled 只在首次注册生效，导致“剪辑”模式入口一直灰显“插件未启用”。
    // 这里只对 clip-mode 再迁移一次，此后用户在插件管理页的停用选择继续永久尊重。
    {
      try {
        // v1/v2 是桌面高危插件，仅桌面跑；clip-mode 桌面与移动端都会注册，故其 v3 迁移
        // 不依赖 MOBILE_MODE 门禁，两端旧库残留的 disabled 行都能自愈。
        const migrations = [
          { key: 'builtin_clip_mode_default_on_v3', ids: ['clip-mode'] },
        ];
        if (!process.env.MOBILE_MODE) {
          migrations.unshift(
            { key: 'builtin_plugins_default_on_v1', ids: ['computer-use', 'ops-shell'] },
            { key: 'builtin_ops_shell_default_on_v2', ids: ['ops-shell'] },
          );
        }
        // v4：可后装插件（plugins/optional）旧库残留的 disabled 行一次性自愈。
        // 2026-12-31 用户拍板「默认都启动」：free-ai-quota 曾以 disabled 行落库后一直不出现。
        // desktop-manager 仅桌面有意义；free-ai-quota / personal-ledger 三端均可。
        migrations.push({
          key: 'builtin_optional_default_on_v4',
          ids: process.env.MOBILE_MODE
            ? ['free-ai-quota', 'personal-ledger']
            : ['desktop-manager', 'free-ai-quota', 'personal-ledger'],
        });
        for (const migration of migrations) {
          const done = db
            .prepare("SELECT value FROM plugin_storage WHERE plugin_id='__app__' AND key=?")
            .get(migration.key);
          if (done) continue;
          for (const id of migration.ids) {
            const p = mgr.get(id);
            if (p && p.state === 'disabled') await mgr.enable(id);
          }
          db
            .prepare("INSERT OR REPLACE INTO plugin_storage (plugin_id,key,value) VALUES ('__app__',?,?)")
            .run(migration.key, JSON.stringify(Date.now()));
        }
      } catch (e) {
        logger.warn('[plugin] 内置插件默认开启迁移失败:', e);
      }
    }
    // 已安装插件重启恢复：loadFromDb 只恢复了状态，入口模块未绑定（enabled 状态下工具/路由未注册），扫描目录补绑。
    // ★ 目录名 ≠ 插件 id：多清单包（skins）一个目录含多个插件，按清单逐条补绑；
    //   入口统一走 resolveInstalledEntryPath（backend/index.js 优先，修掉旧的 index.js 假设）。
    if (!process.env.MOBILE_MODE) {
      try {
        for (const { id, entryPath } of installedRebinds(scanInstalledPackages(PLUGINS_DIR), (x) => !!mgr.get(x))) {
          await mgr.rebindAndReactivate(id, pathToFileURL(entryPath).href);
        }
      } catch {
        /* plugins/installed 目录不存在等，忽略 */
      }
    }
    const toolReg = getToolRegistry();
    const syncPluginTools = () => {
      for (const name of toolReg.names()) {
        if (name.startsWith('plugin_')) toolReg.unregister(name);
      }
      for (const { pluginId, tool } of mgr.registry.getTools()) {
        try {
          toolReg.register({ ...tool, name: `plugin_${pluginId}__${tool.name}` });
        } catch {
          /* 重名跳过 */
        }
      }
    };
    // P2 草稿工具：模型只能创建隔离草稿，**没有** approve 能力（通过按钮在插件管理页）
    try {
      toolReg.register({
        name: 'create_plugin_draft',
        description:
          '生成插件草稿（写入隔离目录 plugins/drafts，不会运行、不会启用）。用于扩展本应用能力；'
          + '用户需在「插件管理」页人工审核代码与权限后点通过，草稿才会移动到已安装目录并启用。',
        inputSchema: {
          type: 'object',
          properties: {
            manifest: { type: 'object', description: '插件清单（id/name/version/main/permissions/contributes）' },
            files: { type: 'object', description: '相对路径 → 文件内容（必须包含 manifest.main 指向的入口）' },
            source: { type: 'string', description: '来源说明（可选）' },
          },
          required: ['manifest', 'files'],
        },
        execute: async (args: Record<string, unknown>) => {
          try {
            const meta = await createDraft({
              manifest: args.manifest,
              files: args.files as Record<string, string>,
              source: String(args.source || 'agent'),
            });
            return {
              content: [{
                type: 'text' as const,
                text: JSON.stringify({
                  ok: true,
                  draftId: meta.id,
                  files: meta.files,
                  note: '草稿已生成，等待用户在「插件管理」审核启用（模型无法自行启用）',
                }, null, 2),
              }],
            };
          } catch (e) {
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: (e as Error).message }) }],
            };
          }
        },
      });
    } catch {
      /* 重名跳过 */
    }
    const mountedRoutes = new Set<string>();
    const mountPluginRoutes = (pluginId: string) => {
      if (mountedRoutes.has(pluginId)) return;
      const setups = mgr.registry.backendRoutes.filter((e) => e.pluginId === pluginId);
      if (setups.length === 0) return;
      const r = express.Router();
      for (const { setup } of setups) setup(r);
      const deviceRequirements = HOSTED_DEVICE_PLUGIN_REQUIREMENTS[pluginId];
      if (deviceRequirements) {
        // 必须先解析登录身份，再按该用户查壳能力；否则设备上下文会落入 guest。
        app.use(`/api/plugin/${pluginId}`, authMiddleware, requireLocalOrDeviceSurface(deviceRequirements), r);
      } else if (HOSTED_BLOCKED_PLUGIN_IDS.has(pluginId)) {
        app.use(`/api/plugin/${pluginId}`, authMiddleware, requireLocalHostSurface, r);
      } else {
        // 第三方/未登记插件的后端路由默认也必须先登录，不能在 multi 模式下裸奔。
        app.use(`/api/plugin/${pluginId}`, authMiddleware, r);
      }
      mountedRoutes.add(pluginId);
    };
    mgr.on('enabled', (id: string) => {
      syncPluginTools();
      void syncBuiltinApplicationGuide(`plugin-enabled:${id}`);
      // 启用时即时挂载该插件的后端路由（免去重启生效）
      mountPluginRoutes(id);
    });
    mgr.on('disabled', () => {
      syncPluginTools();
      void syncBuiltinApplicationGuide('plugin-disabled');
    });

    // 开发便利（默认关闭，仅 dev 启动器注入）：把 plugins/installed 里**已拷入但未注册**的
    // 插件注册并启用。默认整条链只「重绑已存在插件」，手拷目录不会生效 —— 见 dev-install 脚本。
    // ★ 安装版不设该变量；打包产物里也没有这些可选插件，行为完全不变。
    const autoloadIds = String(process.env.YZ_DEV_AUTOLOAD_PLUGINS || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    if (autoloadIds.length) {
      try {
        const pkgs = scanInstalledPackages(PLUGINS_DIR);
        for (const id of autoloadIds) {
          if (mgr.get(id)) continue;
          const pkg = pkgs.find((p) => p.manifests.some((m) => m.id === id));
          if (!pkg) {
            logger.info(`[plugin] dev autoload 跳过（未安装）：${id}`);
            continue;
          }
          const manifest = pkg.manifests.find((m) => m.id === id);
          if (!manifest) continue;
          const entryPath = resolveInstalledEntryPath(pkg.dir, manifest);
          await mgr.registerInstalled(manifest, pathToFileURL(entryPath).href);
          await mgr.enable(id);
          logger.info(`[plugin] dev autoload 已启用：${id}`);
        }
      } catch (e) {
        logger.warn('[plugin] dev autoload 失败:', e);
      }
    }
    syncPluginTools();
    // 挂载启动时已启用插件的后端路由
    for (const { pluginId } of mgr.registry.backendRoutes) {
      mountPluginRoutes(pluginId);
    }
    // 内置“应用使用说明”在工具/插件注册完成后重建目录；
    // 包含实时模块索引、MCP 协议和按分类的全量工具描述。
    await syncBuiltinApplicationGuide('startup');
    logger.info('[plugin] 插件系统已初始化');
  } catch (e) {
    logger.error('[plugin] 插件系统初始化失败', e);
  }
})();
