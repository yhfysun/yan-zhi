import { v4 as uuid } from 'uuid';
import { existsSync, readFileSync } from 'node:fs';
import { runCmd } from '../services/exec-cmd.js';
// 任务看板（议题层）：闸门全在 services/task-board.ts，这里只搬运上下文
import {
  addComment as boardAddComment,
  assignIssue as boardAssignIssue,
  claimIssue as boardClaimIssue,
  createIssue as boardCreateIssue,
  findIssueByRef as boardFindIssue,
  getIssueDetail as boardIssueDetail,
  getProjectReadme as boardProjectReadme,
  listIssuesForUser as boardListIssues,
  moveIssue as boardMoveIssue,
  rejectToDev as boardRejectToDev,
  submitForReview as boardSubmitForReview,
} from '../services/task-board.js';
import path from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { db, loadEffectiveTaskTypes } from '../db.js';
import { getAuthMode, userIsSuperAdmin } from '../rbac.js';
import { softDeleteRow, lifecycleClause } from '../services/conversation-lifecycle.js';
import { aclExistsSql } from '../services/resource-acl.js';
import { runtimePluginModes } from '../plugins/runtime-modes.js';
import { DEFAULT_CONTEXT_WINDOW } from '../constants.js';
import { AGENS_API_URL, inferCapabilitiesFromModelId } from '../agens-platform/service.js';
import { resolvePool } from '../services/model-pools.js';
import { resolveDesignMediaPreference } from '../services/design-model-config.js';
import { modelPriorityOrderSql } from '../services/model-ranking.js';
import { hasTokenPool } from '../services/token-pool.js';
import { serverState } from '../state.js';
import { resolveFfmpeg, installFfmpeg } from './ffmpeg-runtime.js';
import { getToolsFromDb, mcpShortIdOf } from './client-manager.js';
import {
  resolveWhisper, installWhisper, ensureWav16k, runWhisperToSrt,
  WHISPER_MODELS, DEFAULT_WHISPER_MODEL,
} from './whisper-runtime.js';
import { resolveYtdlp, installYtdlp, ytdlpFetch, isYoutubeHost, youtubeEnabled } from './ytdlp-runtime.js';
import { decideInstallPolicy, formatBytes } from '../services/runtime-installer.js';
import { buildSrt, type SrtCue } from './srt.js';
import { parseSrt, buildAss, SUBTITLE_ANIMATION_PRESETS } from './subtitle-style.js';
import { executeVideoLearningTool } from './learning-video-tools.js';
import {
  upsertPeer,
  listPeers,
  pingPeer,
  sendPeerMessage,
  pollPeerMessages,
} from '../services/peers.js';
import { gitService } from '../services/git.js';
import {
  bumpMemoryCache,
  bumpMemoryUsage,
  retrieveRelevantMemories,
  writeMemoryItems,
  markEvidenceLostForMessages,
} from '../services/memory-service.js';
import { deleteMemoryWithRecovery, recordMemoryDecision } from '../services/memory-candidates.js';
import {
  getMemoryNode, getMemoryNodeByPath, listMemoryNodes, type MemoryScope,
} from '../services/memory-map.js';
import { readSpaceMemory, appendSpaceMemory, readTaskProgressForConversation, loadTaskMemoryForConversation, formatTaskMemoryContext } from '../services/space-memory.js';
import { buildTaskTypeSopContext } from '../services/task-type-context.js';
import {
  activateConversationToolNamespace,
  getConversationToolState,
  registerConversationWorkingFact,
  resolveConversationWorkingFact,
} from '../services/conversation-tool-state.js';
import {
  isWorkingFactKind,
  namespaceOfTool,
  namespacesForCategory,
  normalizeNamespace,
  type WorkingFactKind,
} from '../services/tool-presentation.js';
import { setSpaceTaskType, resolveSpaceResourceRoot } from '../services/space-resources.js';
import { APP_GUIDE_DOCS, APP_GUIDE_VERSION, TASK_TYPE_IDS, buildDramaCanvasFromBrief, getTaskType } from '@yan-zhi/shared';
import type { DesignGeometryPayload } from '@yan-zhi/shared';
import { dramaExternalBatchQueueProgress } from '@yan-zhi/shared';
import { readBrowserMemoryOverview } from '../services/browser-memory.js';
import {
  getExecutionProfile,
  hostedWorkspaceRootForUser,
  isHostedNetworkProfile,
  type ExecutionProfile,
} from '../execution-profile.js';
import { allowedRootsForUser } from '../services/allowed-roots.js';
import { currentDeviceExecution } from '../services/device-execution.js';
import {
  joinAnyPath,
  basenameAnyPath,
  dirnameAnyPath,
  isAnyAbsolutePath,
  relativeAnyPath,
  resolveAnyPath,
} from '../services/path-any.js';
import {
  resolveExperienceBase, listExperienceSummaries, readExperienceFile,
  appendExperienceEntry, type ExperienceKind,
} from '../services/experience.js';
import { buildSopIndex, experiencesToSopEntries } from '../services/sop-index.js';
import { buildToolCatalog, filterCatalogByMounts, type ToolCatalogAction } from '../services/tool-catalog.js';
import { expandToolAccess } from '../services/agent-tool-access.js';
import { hasAgentToolAccess, loadAgentToolAccess } from '../services/agent-tool-access-store.js';
import { listVerificationCodes } from '../services/verification-codes.js';
import { ensureArtifactDirFor, resolveArtifactDirFor } from '../services/artifact-dir.js';
import { composeMusic } from '../services/music-render.js';
import { listDocumentTypes } from '../services/document-type.js';
import { generateSong } from '../services/music-generate.js';
import { SFX_LIBRARY, sfxById, searchSfxLibrary } from '../services/sfx-library.js';
import { STICKER_LIBRARY, stickerById, stickerArgs } from '../services/sticker-library.js';
import { singingStatus, installSingingRuntime, importModelZip } from '../services/music-sing-install.js';
import { applyClipOp, summarizeProject, nextAudioSlot, type ClipProject, type ClipSegment } from '../services/clip-project.js';
import { planClipRender, runRenderPlan, probeArgs, parseProbeJson } from '../services/clip-render.js';
import { materializeProjectMatte } from '../services/clip-matte-render.js';
import { detectHwEncoder } from '../services/clip-hw-encode.js';
import { readClipProjectOnSurface, writeClipProjectOnSurface } from '../services/clip-store.js';
import {
  getDramaProject,
  linkDramaEpisodeClip,
  listDramaProjects,
  patchDramaShot,
  recordDramaOutput,
  upsertDramaProject,
} from '../services/drama-store.js';
import { generateDramaVideo } from '../services/drama-video-generate.js';
import {
  adoptDramaVariantOutput,
  buildDramaExternalRenderConfirmPlan,
  completeDramaExternalRender,
  createDramaExternalRenderQueue,
  DramaExternalRenderBlockedError,
  dispatchDramaExternalRender,
  listDramaExternalRenderQueues,
  markDramaExternalRenderQueueItem,
  planDramaExternalRenderBatch,
  planDramaProjectSync,
  previewDramaModelComparison,
  previewDramaShotEdit,
  previewDramaVariantMatrix,
  recordDramaProjectSync,
  refreshDramaExternalRenderTasks,
  reportDramaExternalRenderCost,
  reportDramaModelComparison,
  retryDramaExternalRenderQueue,
  reviewDramaShotEvidence,
  submitDramaAbVariants,
  submitDramaExternalRender,
  submitDramaLanguageVariants,
  submitDramaModelComparison,
  submitDramaShotEdit,
  updateDramaExternalRenderTask,
} from '../services/drama-external-render.js';
import {
  discoverMediaEngineModels,
  probeMediaEngine,
} from '../services/media-engine-gateway.js';
import {
  listDramaImageModels,
  processDramaImage,
  processDramaRegionEdit,
} from '../services/drama-image-process.js';
import {
  DRAMA_IMAGE_OPERATION_LABEL,
  type DramaImageOperation,
  type DramaMediaReference,
  type DramaReferenceRole,
} from '@yan-zhi/shared';
import { applyRecipe } from '../services/clip-recipes.js';
import {
  deleteCustomRecipeOnSurface,
  findRecipeOnSurface,
  listAllRecipesOnSurface,
  saveCustomRecipeOnSurface,
} from '../services/clip-recipe-store.js';
import {
  detectJianying, exportClipProjectToJianyingDraft, listJianyingDrafts, openJianying,
  findRecentJianyingExports,
  type JianyingMediaInfo,
} from '../services/clip-jianying.js';
import {
  COLOR_EFFECTS,
  TRANSITIONS,
  AUDIO_EFFECTS,
  effectCatalogText,
  effectFilter,
  buildDesignRenderPrompt,
  webSessionModelsForPreset,
  webSessionPresetFromProviderPresetKey,
  type Message,
} from '@yan-zhi/shared';
import {
  adapterFileExists,
  adapterFileStat,
  adapterFs,
  cleanupTempWorkDir,
  makeTempWorkDir,
  mkdirAdapter,
  readAdapterBuffer,
  readAdapterText,
  removeAdapterPath,
  writeAdapterBase64,
  writeAdapterText,
} from '../services/platform-files.js';
import { analyzeBeats } from '../services/clip-beats.js';
import { syncAudioFiles, formatSyncResult } from '../services/clip-audio-sync.js';
import {
  generateWebSessionImage,
  getWebSessionQuotaUsage,
  streamWebSessionChat,
} from '../services/web-session-chat.js';
import { parseStoredWebSessionConfig } from '../services/web-session-config.js';
import {
  declaresReferenceImageCapability,
  isKeylessLocalMediaUrl,
  isLocalLlmMediaGateway,
  isKnownTextOnlyImageModel,
  LOCAL_MEDIA_GENERATION_TIMEOUT_MS,
  mediaImagesEndpoint,
  mediaGenerationTimeoutMs,
} from '../services/media-endpoints.js';
import { readLocalImageFileUrl } from '../services/media-local-file.js';
import {
  generateCodexSubscriptionImage,
  searchCodexSubscription,
} from '../services/subscription-codex-tools.js';
import {
  buildMulticamFromFiles, planMulticamCuts, buildMulticamSegments, insertMulticamSegments,
  makeMulticamGroup, computeBeatBoundaries,
} from '../services/clip-multicam.js';
import { syncMulticamAngleTracks } from '../services/clip-multicam-angle.js';
import { planBeatCut } from '../services/clip-beat-cut.js';
import { downloadMediaBinary } from '../services/media-fetch.js';
import { fetchOutbound, readResponseBytesLimited } from '../services/outbound-url.js';
import { systemSpeak, listSystemVoices, pickVoiceForRole, describeVoiceCapacity, inferRoleGender } from './tts-sapi.js';
import { listEdgeVoices, edgeSpeak, pickEdgeVoiceForRole, defaultEdgeVoice, type EdgeVoice } from './edge-tts.js';
import { localSpeak, pcmToWav, parseLocalVoice, pickSpeakerForRole, resolveSherpaLib } from './sherpa-tts.js';
import { listTtsPacks } from '../services/tts-packs.js';
import { listTeamResourceCatalog } from '../enterprise/resources.js';
import { callMcpToolDirect, listMcpConnectors, listMcpTools } from '../enterprise/mcp-hub.js';
import { getEnterpriseRepository } from '../enterprise/repository.js';
import { listDesignResources } from '../enterprise/design-resources.js';
import { canonicalToolName } from '@yan-zhi/core';
import {
  buildBuiltinGuideDocs,
  builtinGuideVersion,
  collectBuiltinGuideTools,
} from '../services/builtin-guide.js';

/**
 * 找第一个已安装的本地语音包（用于本地合成）。
 * 返回 null = 没装（这是正常状态，不是错误 —— 本地语音只是三层兜底之一）。
 */
async function findInstalledLocalPack(): Promise<{ id: string; dir: string } | null> {
  if (!resolveSherpaLib().available) return null;
  try {
    const packs = await listTtsPacks();
    // modelDir 已由 listTtsPacks 解析为「真实可用目录」（下载位或手动放置位）
    const hit = packs.find((p) => p.installed);
    return hit ? { id: hit.id, dir: hit.modelDir } : null;
  } catch {
    return null;
  }
}

/** 本地层的说话人分配：显式编号优先 → 角色预置表 → 散列兜底（保证同角色恒定同声音）。 */
const localSpeakerAssignments = new Map<string, Map<string, number>>();
function resolveLocalSpeaker(explicitVoice: string, character: string, conversationId: string | undefined): number {
  const parsed = parseLocalVoice(explicitVoice, character);
  if (parsed !== null) return parsed;
  if (!character) return 0;
  const key = conversationId || '__global__';
  let m = localSpeakerAssignments.get(key);
  if (!m) { m = new Map(); localSpeakerAssignments.set(key, m); }
  const existing = m.get(character);
  if (existing !== undefined) return existing;
  const used = new Set(m.values());
  const sid = pickSpeakerForRole(character, used);
  m.set(character, sid);
  return sid;
}

/** Edge 音色列表缓存（网络请求较慢，进程内缓存 30 分钟足够）。 */
let edgeVoiceCache: { at: number; voices: EdgeVoice[] } | null = null;
async function getEdgeVoices(force = false): Promise<EdgeVoice[]> {
  if (!force && edgeVoiceCache && Date.now() - edgeVoiceCache.at < 30 * 60 * 1000) return edgeVoiceCache.voices;
  const voices = await listEdgeVoices();
  edgeVoiceCache = { at: Date.now(), voices };
  return voices;
}

/** Edge 层的角色→音色分配缓存（与系统层分开，音色名体系不同）。 */
const edgeRoleAssignments = new Map<string, Map<string, string>>();
function edgeAssignmentFor(conversationId: string | undefined): Map<string, string> {
  const key = conversationId || '__global__';
  let m = edgeRoleAssignments.get(key);
  if (!m) { m = new Map(); edgeRoleAssignments.set(key, m); }
  return m;
}
import {
  computeNextRun,
  nextCronTime,
  runScheduledTask,
  refreshScheduledTaskScheduler,
} from '../services/scheduled-tasks.js';
import { latestScheduledRunbookRun, prepareScheduledRunbookBinding } from '../plugins/ops-shell.js';
import { getAutomationScript } from '../services/automation.js';
import {
  listOllamaMarket,
  pullOllamaModel,
  getPullStatus,
  deleteOllamaModel,
  testOllamaModel,
} from '../services/ollama.js';
import {
  listKnowledgeBases,
  listMountedKnowledgeBases,
  createKnowledgeBase,
  updateKnowledgeBase,
  deleteKnowledgeBase,
  listKnowledgeDocs,
  addKnowledgeDoc,
  deleteKnowledgeDoc,
  multiHopSearchKnowledge,
  entityGraphSearch,
  entityGraphSearchGrouped,
  resetBuiltinAppGuide,
  extractEntityGraph,
  searchAllKnowledgeBases,
  vectorSearchAll,
  hybridSearchAll,
  listKnowledgeChunks,
  getKnowledgeGraph,
  getEntityGraph,
  getRevectorizeStatus,
} from '../services/kb.js';
import { listEmbeddingModels, getEmbeddingConfig, embedText } from '../services/ollama-embed.js';
import {
  listImConnectors,
  createImConnector,
  updateImConnector,
  deleteImConnector,
  sendImMessage,
  testImConnector,
  getImStatus,
  sendImMessageUnified,
  searchImContacts,
  listImChats,
} from '../services/im.js';
import { ImMessagingError } from '../services/im/validate.js';
import {
  listSourcesForAgent,
  listOntologiesForAgent,
  searchOntologiesForAgent,
  queryDataForAgent,
  previewDataForAgent,
  paginateDataForAgent,
  overviewOntologiesForAgent,
  briefOntologyForAgent,
  detailOntologyForAgent,
  ontologyValuesForAgent,
} from '../services/data-query.js';
import {
  activatePageAsset,
  archivePageAsset,
  createPageAssetDraft,
  getPageAsset,
  listPageAssets,
  listPageAssetVersions,
  probePageAsset,
  resolvePageAssets,
  rollbackPageAssetDraft,
  updatePageAssetDraft,
  validateStoredPageAsset,
} from '../services/page-assets.js';
import { appendRows, createDataset, deleteDataset, getDatasetPage, listDatasets } from '../services/page-datasets.js';
import type { QueryIntent } from '../services/ontology-compiler.js';
import { setJsExecDataBridge, getToolRegistry, getApiToolRegistry, getPlatformAdapter } from '@yan-zhi/core';
// 工具分类单一真相源（2026-10-22）：内置工具清单与 get_api_tools 共用同一套分类
import { categoryOf, paginate, TOOL_CATEGORIES, MAX_TOOLS_PER_CATEGORY, groupByCategory } from '@yan-zhi/shared';
// 统一安装器注册表（2026-10-22）：UI 通道与模型通道共用同一个 install()
import { getInstaller, listInstallers, INSTALLERS, type ProgressFn } from '../services/installer-registry.js';
import { humanBytes } from '@yan-zhi/shared';
// 本地 AI 写歌（2026-10-22）：给词就唱，纯本地推理
import { acestepStatus, singWithAcestep } from '../services/music-acestep.js';
// 本地 ComfyUI 生图/生视频（2026-12-20）：engine='comfyui' 分支；硬件体检前置
import { inspectMachine, recommendTier, formatHardwareHint } from '../services/hardware-probe.js';
import {
  ensureComfyuiRunning,
  noteComfyuiActivity,
  comfyuiServiceStatus,
  stopComfyui,
} from '../services/comfyui-process.js';
import {
  probeComfyui,
  submitWorkflow,
  pollWorkflow,
  fetchOutput,
  uploadFirstFrame,
} from '../services/comfyui-client.js';
import { buildT2IGraph, buildI2VGraph, buildI2VGraphLtx, pickModels } from '../services/comfyui-workflows.js';
// ★ classifyToolAction：判定工具副作用的**唯一口径**（read/exec/write）。
//   api_tool_detail 用它告诉模型「这个工具会弹确认卡」，避免模型以为卡住而重试。
//   不复用未导出的 WRITE_TOOLS 集合 —— 那个是内部实现，classifyToolAction 才是公开语义。
import { classifyToolAction } from '../tool-permission.js';
import { createLogger } from '../services/logger.js';
import { runOcr } from '../services/ocr.js';

const logger = createLogger('api-tool');

/**
 * 文件操作的异步执行面兼容层：媒体链路继续按 fs/promises 的调用形态使用，
 * 但实际全部走 PlatformAdapter。本地桌面写本机，Web+壳写绑定壳，
 * 不允许遗留调用在服务器宿主落盘。
 */
async function readdir(dir: string): Promise<string[]> {
  return await adapterFs().readDir(dir);
}

async function stat(filePath: string): Promise<{
  size: number;
  mtimeMs: number;
  isDir: boolean;
  isFile(): boolean;
  isDirectory(): boolean;
}> {
  const value = await adapterFileStat(filePath);
  if (!value) {
    const error = new Error(`ENOENT: ${filePath}`) as NodeJS.ErrnoException;
    error.code = 'ENOENT';
    throw error;
  }
  return {
    ...value,
    isFile: () => !value.isDir,
    isDirectory: () => value.isDir,
  };
}

async function mkdir(dir: string, _opts?: unknown): Promise<void> {
  await mkdirAdapter(dir);
}

async function writeFile(filePath: string, data: string | Uint8Array, _encoding?: unknown): Promise<void> {
  if (typeof data === 'string') {
    await writeAdapterText(filePath, data);
    return;
  }
  await writeAdapterBase64(filePath, Buffer.from(data).toString('base64'));
}

async function readFile(filePath: string): Promise<Buffer>;
async function readFile(filePath: string, encoding: string): Promise<string>;
async function readFile(filePath: string, encoding?: unknown): Promise<string | Buffer> {
  if (encoding) return await readAdapterText(filePath);
  return await readAdapterBuffer(filePath);
}

async function rm(filePath: string, _opts?: unknown): Promise<void> {
  await removeAdapterPath(filePath);
}

async function copyFile(from: string, to: string): Promise<void> {
  const fsp = adapterFs();
  if (fsp.copy) {
    await fsp.copy(from, to);
    return;
  }
  await writeAdapterBase64(to, (await readAdapterBuffer(from)).toString('base64'));
}

export interface MpcToolExecutionResult {
  content: Array<{ type: string; text: string }>;
  isError: boolean;
}

function ok(value: unknown): MpcToolExecutionResult {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    isError: false,
  };
}

function fail(message: string): MpcToolExecutionResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

const IM_ERROR_LABELS: Record<string, string> = {
  platform_unavailable: '平台不可用',
  ambiguous_connector: '需要指定连接器',
  not_linked: '连接器未就绪',
  unsupported_content: '内容形态不支持',
  validation_failed: '参数校验失败',
  send_failed: '发送失败',
};

/** IM 工具统一错误文案：带错误码，便于模型据此换方案而不是重试同一调用。 */
function imErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof ImMessagingError)) return message;
  const label = IM_ERROR_LABELS[error.code] || error.code;
  return `[${error.code}] ${label}：${message}`;
}

/**
 * api_* 工具的路径守卫统一出口（横切收敛 P0，2026-10-04）。
 * 判定只有一份（services/path-guard），本函数只把"组参 + 拒绝文案"收成一处 ——
 * 此前 workspace_list_dir / code_semantic_search / code_definition 三个 case
 * 各手写一遍同构守卫块，且 workspaceDir 基准已漂移（前者只看全局，后两者带会话）。
 * 返回 null = 放行；返回字符串 = 拒绝文案（调用方 fail(msg)）。
 */
async function guardApiToolPaths(
  toolName: string,
  args: Record<string, unknown>,
  workspaceDir: string | null | undefined,
  conversationId?: string | null,
  userId?: string | null,
  executionProfile: ExecutionProfile = getExecutionProfile(),
): Promise<string | null> {
  if (currentDeviceExecution()?.capabilities.filesystem) {
    // 壳端文件运行时会对授权工作区做 realpath 边界校验；这里让路径继续穿过桥，
    // 不能拿后端 hosted 根拒绝用户在壳端选择的项目目录。
    return null;
  }
  const { checkPathAccess, allowedRootsFor, getAuthorizedDirs } = await import('../services/path-guard.js');
  const hosted = isHostedNetworkProfile(executionProfile);
  const effectiveWorkspaceDir = hosted
    ? (workspaceDir || hostedWorkspaceRootForUser(userId || 'guest'))
    : (workspaceDir || serverState.workspaceDir || null);
  const verdict = checkPathAccess({
    toolName,
    args,
    workspaceDir: effectiveWorkspaceDir,
    allowedRoots: hosted
      ? allowedRootsForUser(userId || 'guest', executionProfile)
      : allowedRootsFor(effectiveWorkspaceDir, conversationId || null, executionProfile),
    authorizedDirs: !hosted && conversationId ? getAuthorizedDirs(conversationId) : [],
    executionProfile,
  });
  if (verdict.kind === 'deny') {
    return `${verdict.reason}（${verdict.items.map((i) => i.rawPath).join(', ')}），已拒绝。该动作属于硬拦截，任何权限档位都不放行。`;
  }
  if (verdict.kind !== 'need-auth') return null;
  return `路径在工作目录外（${verdict.items.map((i) => i.rawPath).join(', ')}），已拒绝。请改用工作目录内的路径。`;
}

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return value == null ? '' : String(value);
}

function num(args: Record<string, unknown>, key: string, fallback: number): number {
  const value = Number(args[key]);
  return Number.isFinite(value) ? value : fallback;
}

function arr(args: Record<string, unknown>, key: string): unknown[] {
  return Array.isArray(args[key]) ? (args[key] as unknown[]) : [];
}

function obj(args: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = args[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 解析系统中文字体文件路径（标题叠加 drawtext 需要，否则中文标题会变成方框）。
 *  找不到返回 null，此时调用方退化为按字体名 'Microsoft YaHei' 让 ffmpeg/fontconfig 自己解析。 */
function resolveCjkFont(): string | null {
  // 远程壳可能运行在另一操作系统：服务器上探到的字体路径不能直接发给壳。
  // 交给壳端 ffmpeg/libass 按字体名解析，或由用户安装常见中文字体。
  if (currentDeviceExecution()?.capabilities.shell) return null;
  const platform = process.platform;
  const candidates: string[] =
    platform === 'win32'
      ? [
          'C:\\Windows\\Fonts\\msyh.ttc',
          'C:\\Windows\\Fonts\\msyhbd.ttc',
          'C:\\Windows\\Fonts\\simhei.ttf',
          'C:\\Windows\\Fonts\\simsun.ttc',
        ]
      : platform === 'darwin'
        ? [
            '/System/Library/Fonts/PingFang.ttc',
            '/System/Library/Fonts/STHeiti Light.ttc',
            '/Library/Fonts/Arial Unicode.ttf',
          ]
        : [
            '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
            '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
          ];
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

function requireUser(userId?: string): string {
  if (!userId) {
    throw new Error('该接口需要登录用户上下文，请在 MCP 请求中携带 Authorization Bearer token');
  }
  return userId;
}

/** 会话 → 所属空间 ID（空间记忆类工具省略 spaceId 时的默认解析） */
function resolveTaskSpaceId(conversationId?: string): string {
  if (!conversationId) return '';
  const conv = db.prepare('SELECT space_id FROM conversation WHERE id = ?').get(conversationId) as
    | { space_id: string | null }
    | undefined;
  return conv?.space_id || '';
}

/** A2：取当前会话最近用户消息作为 L1 SOP 索引召回查询（只读内容列，不碰快照） */
function recentUserQueryForConversation(conversationId?: string | null): string {
  if (!conversationId) return '';
  try {
    const rows = db.prepare(
      "SELECT content FROM message WHERE conversation_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 3",
    ).all(conversationId) as Array<{ content: string | null }>;
    return rows.map((r) => String(r.content || '').slice(0, 400)).reverse().join(' ');
  } catch { return ''; }
}

/** A2：按当前任务文本召回 ≤500 字符 SOP 索引，不注入系统提示词常驻 */
function buildConversationSopIndex(conversationId?: string | null, workspaceDir?: string | null): string {
  try {
    const { base } = resolveExperienceBase(conversationId, workspaceDir);
    return buildSopIndex(
      experiencesToSopEntries(listExperienceSummaries(base)),
      recentUserQueryForConversation(conversationId),
    ).text;
  } catch { return ''; }
}

/** conversation_file 行 → camelCase 输出（与 /api/conversations/:id/files 保持一致） */
function rowToFile(r: any) {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    spaceId: r.space_id,
    name: r.name,
    path: r.path,
    category: r.category,
    mimeType: r.mime_type,
    generatorModel: r.generator_model ?? r.generatorModel ?? undefined,
    size: r.size,
    source: r.source,
    messageId: r.message_id,
    createdAt: r.created_at,
  };
}

/**
 * 该工具是否由 executeApiTool 执行。
 *
 * ★★★ 为什么不能只判 `startsWith('api_')`（2026-09-27 挖出的真实缺陷）：
 *   `media_compose` / `media_install_ffmpeg` 由本文件的 executeApiTool 实现、也列在
 *   SUPPORTED_API_TOOLS 里，**但名字不带 `api_` 前缀**。而全链路四处分发都写成
 *   `name.startsWith('api_')`（llm-task-manager 的执行与暴露、routes/tools、
 *   mcp/index），且它们又不在 core registry 里 —— 于是：
 *     · 模型侧**看不到**它们（buildToolsForBackend 的 `filter(startsWith('api_'))` 把它们滤掉）
 *     → 表现为「让模型拼长视频，它压根没这个工具可调」；
 *     · 即使硬调，也落到 core registry 分支 → 返回「内置工具不存在」。
 *   这正是用户诉求「视频拼成长视频」跑不通的**底层原因之一**，而不是模型不会用。
 *   统一走这个判定函数，四处调用点不再各写各的前缀判断（避免再次漏改）。
 */
export function isApiExecutableTool(name: string): boolean {
  const canonical = canonicalToolName(name);
  return canonical.startsWith('api_') || SUPPORTED_API_TOOLS.has(canonical);
}

/** 服务端实际实现了执行逻辑的 api_* 工具清单，未列出的名称应被配置层过滤。 */
export const SUPPORTED_API_TOOLS = new Set([
  'api_agent_list', 'api_agent_get', 'api_agent_create', 'api_agent_update', 'api_agent_delete', 'api_agent_mount',
  'api_conversation_list', 'api_conversation_get', 'api_conversation_create', 'api_conversation_update', 'api_conversation_delete',
  'api_conversation_setup',
  'api_conversation_file_list', 'api_conversation_file_add', 'api_conversation_file_update', 'api_conversation_file_delete',
  'api_message_list', 'api_message_send', 'api_message_delete',
  'api_platform_list', 'api_platform_create', 'api_platform_update', 'api_platform_delete',
  'api_model_list', 'api_model_create', 'api_model_update', 'api_model_delete',
  'api_mcp_server_list', 'api_mcp_server_create', 'api_mcp_server_update', 'api_mcp_server_delete', 'api_mcp_tool_list', 'api_mcp_tool_toggle',
  'api_skill_list', 'api_skill_get', 'api_skill_toggle', 'api_skill_install', 'api_skill_delete',
  'api_skill_create', 'api_skill_update',
  'api_page_asset_list', 'api_page_asset_get', 'api_page_asset_resolve',
  'api_page_asset_create_draft', 'api_page_asset_update_draft',
  'api_page_asset_validate', 'api_page_asset_activate',
  'api_page_asset_archive', 'api_page_asset_versions',
  'api_page_asset_probe', 'api_page_asset_rollback',
  'api_dataset_list', 'api_dataset_get', 'api_dataset_create', 'api_dataset_append', 'api_dataset_delete',
  'api_custom_tool_list', 'api_custom_tool_get', 'api_custom_tool_create', 'api_custom_tool_update', 'api_custom_tool_delete', 'api_custom_tool_toggle',
  'api_builtin_tool_list',
  // ★ 工具发现三件套：分类浏览在 tool_list（内置），
  //   这里补「查详情」与「关键词搜索」。同样受本白名单管辖 ——
  //   写 case 不写白名单 = 模型列不到（这条坑本文件顶上已记过，别再犯）。
  'tool_detail', 'tool_search', 'tool_activate', 'tool_catalog', 'fact_register', 'fact_resolve',
  // 统一安装入口（2026-10-22）：ffmpeg/yt-dlp/whisper/DiffSinger/语音包 都走它。
  //   确认不靠白名单，靠 llm-task-manager.confirmResourceInstall（任何权限模式都弹）。
  'install_resource',
  'api_custom_tool_execute', 'api_tool_ocr', 'api_tool_install',
  'api_marketplace_sources', 'api_marketplace_add_source', 'api_marketplace_delete_source', 'api_marketplace_browse', 'api_marketplace_install',
  'api_workspace_list_dir', 'api_workspace_search_files',
  'api_code_semantic_search', 'api_code_definition',
  'api_memory_search', 'api_memory_list', 'api_memory_create', 'api_memory_delete',
  'api_memory_outline', 'api_memory_read',
  'api_space_memory_read', 'api_space_memory_append',
  'api_experience_read', 'api_experience_write',
  'api_browser_memory_read',
  // 短信验证码中继（移动端同网回传）：读取侧，只读
  'api_verification_code_latest', 'api_verification_code_list',
  'api_file_list', 'api_file_set_category', 'api_artifact_save',
  'api_peer_register', 'api_peer_list', 'api_peer_ping', 'api_chat_send', 'api_chat_poll',
  'api_rule_read',
  'api_enterprise_resources', 'api_enterprise_mcp_connectors', 'api_enterprise_mcp_tools',
  'api_enterprise_design_resources',
  'api_enterprise_mcp_call', 'api_enterprise_runtime_nodes', 'api_enterprise_runtime_task_create',
  'api_enterprise_runtime_task_status', 'api_enterprise_workspace_create',
  'api_im_connector_list', 'api_im_connector_create', 'api_im_connector_update', 'api_im_connector_delete', 'api_im_send',
  'api_im_connector_test', 'api_im_status', 'api_im_send_message',
  'api_im_contact_search', 'api_im_chat_list',
  'api_kb_list', 'api_kb_create', 'api_kb_update', 'api_kb_delete',
  'api_kb_document_add', 'api_kb_document_list', 'api_kb_document_delete', 'api_kb_search',
  'api_kb_builtin_guide_reset',
  'api_kb_search_all', 'api_kb_multi_hop', 'api_kb_entity_search', 'api_kb_chunks',
  'api_kb_graph', 'api_kb_entity_graph', 'api_kb_embedding_model', 'api_kb_revectorize_status',
  // 定时任务
  'api_scheduled_task_list', 'api_scheduled_task_create', 'api_scheduled_task_update', 'api_scheduled_task_delete', 'api_scheduled_task_run',
  // 任务看板（议题层）：跨会话的项目层。写类在 tool-permission 的只读拦截清单里
  'api_board_issue_list', 'api_board_issue_get', 'api_board_issue_create',
  'api_board_issue_claim', 'api_board_issue_move', 'api_board_issue_comment',
  'api_board_issue_assign', 'api_board_issue_review', 'api_board_issue_reject',
  'api_board_project_readme_get',
  // 本地模型（Ollama）
  'api_ollama_list', 'api_ollama_pull', 'api_ollama_pull_status', 'api_ollama_delete', 'api_ollama_test',
  // Git
  'api_git_status', 'api_git_diff', 'api_git_log', 'api_git_branches', 'api_git_add', 'api_git_commit',
  // 按 hunk 暂存（2026-10-29）：多会话共用一个工作区时，只把自己那几段推进去
  'api_git_hunks', 'api_git_stage_hunks',
  'api_git_push', 'api_git_pull', 'api_git_checkout', 'api_git_restore', 'api_git_read_file', 'api_git_show',
  // 插件
  'api_plugin_list', 'api_plugin_get', 'api_plugin_enable', 'api_plugin_disable', 'api_plugin_set_config', 'api_plugin_uninstall',
  // 空间
  'api_space_list', 'api_space_create', 'api_space_update', 'api_space_delete', 'api_space_set_task_type',
  // 任务类型配置（2026-10-14）：让模型能自己建"任务流程"= 类型 + 智能体 + skill 挂载，不必改代码发版
  'api_task_type_list', 'api_task_type_create', 'api_task_type_update', 'api_task_type_delete',
  // 数据查询（P4.1/P4.2：数据源 / 本体上下文链 / 只读取数 / 翻页）
  'api_datasource_list', 'api_ontology_search', 'api_ontology_list', 'api_data_query', 'api_data_preview', 'api_data_paginate',
  'api_ontology_overview', 'api_ontology_brief', 'api_ontology_detail', 'api_ontology_values',
  // 自定义文档类型（D1/D2）：让模型能发现用户建的模板，并用其 code 输出 document 围栏
  'api_document_type_list',
  // AI 媒体生成（文生图/文生视频，agnes 平台）
  'api_image_generate', 'api_video_generate', 'api_video_status',
  // 本地 ComfyUI 服务启停（2026-12-20 V3-2）：生图/生视频会自动拉起，此工具管手动启停与状态
  'comfyui_manage',
  // ChatGPT/Codex 订阅专属通道（OAuth 账号池，与平台 API Key 媒体工具分开）
  'api_codex_web_search', 'api_codex_image_generate',
  'api_web_connector_list', 'api_web_connector_chat',
  // 文字转语音（模型层 + 系统语音兜底）+ 音色枚举
  'api_tts_speak', 'api_tts_voices',
  // 合成层：字幕生成 + ffmpeg 音视频合成（含按需下载 ffmpeg）
  'api_srt_generate', 'media_compose', 'media_install_ffmpeg', 'media_install_ytdlp',
  // 短剧制片台：与 clip_project 共用项目状态，但由独立的 drama_* 状态机推进
  'drama_project',
  // 外部音乐大模型：整首歌（人声+伴奏），走本机 new-api 的 Suno 路由
  'music_generate',
  // ★ 2026-10-22：本地音乐三件套此前**只在注册表、不在本白名单** ——
  //   schema 写了、executeApiTool 的 case 也写了，但模型侧根本列不到（isApiExecutableTool 为 false），
  //   表现为「让它配个 BGM，它说没这个工具」。补齐后与 music_generate 同一族可用。
  'music_compose', 'media_install_singing',
  // 本地 AI 写歌（2026-10-22）：给词就唱，纯本地推理，不花钱不上传
  'music_sing',
  // Git 写/进阶：2026-10-22 用户明确要求全开（拉代码/并代码/改代码要闭环）。
  //   ★ 安全性不靠白名单收窄，靠 tool-permission.ts 的 WRITE_TOOLS →
  //     checkToolPermission 返回 needsAuthorization → 运行时弹 _tool_authorize 授权卡。
  //     这些名字都已在 WRITE_TOOLS 登记，只读会话会被要求授权，不会静默执行。
  'api_git_fetch', 'api_git_stash_save', 'api_git_stash_list', 'api_git_stash_pop',
  'api_git_tag_create', 'api_git_tag_list', 'api_git_tag_delete',
  'api_git_revert', 'api_git_reset', 'api_git_cherry_pick', 'api_git_rebase',
  'api_git_merge', 'api_git_remote_branches', 'api_git_blame',
  // 音效库：ffmpeg 现场合成（免版权），模型可列/搜/取
  'api_sfx',
  // 本地语音识别（whisper.cpp）：音频/视频 → 带时间轴的 SRT（不上传云端）+ 按需安装
  'media_asr_transcribe', 'whisper_install',
  // 剪辑与特效层：裁剪/变速/抽帧/变换/淡入淡出/调色/转场/画中画/图片运镜/BGM/音量/响度（统一走 media_edit 的 op）
  'media_edit',
  // 多机位前置：两段素材的离线音频对齐（纯 DSP，返回时间偏移；不做多机位编排）
  'api_media_audio_sync',
  // 剪辑工程：多段 + 字幕(含动画) + BGM 的工程化剪辑与渲染（剪辑模式的唯一出口）
  'clip_project',
  // 剪映剪辑（第二种剪辑模式）：工程 → 剪映草稿 / 检测安装 / 启动剪映
  'clip_jianying',
  // 网络素材获取：公开视频/图片直链下载（标准化见 media_compose 的 normalize 操作）
  'api_media_fetch', 'api_media_normalize',
  // 视频学习台能力（问题账本 #8）：帧识别 / 字幕转写 / 生成思维导图
  'video_frame_analyze', 'video_transcribe', 'video_mindmap',
]);

/** 本体挂载范围：任务显式下发优先；否则读 server agent 表；均无 = undefined 不限 */
function agentOntologyIds(userId: string | undefined, agentId: string | undefined, explicit?: string[]): string[] | undefined {
  if (explicit && explicit.length) return explicit;
  if (!agentId || !userId) return undefined;
  try {
    const row = db.prepare('SELECT ontology_ids FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)').get(agentId, userId) as
      | { ontology_ids?: string | null }
      | undefined;
    const ids = JSON.parse(row?.ontology_ids || '[]');
    return Array.isArray(ids) && ids.length ? ids.map(String) : undefined;
  } catch {
    return undefined;
  }
}

/** 知识库挂载范围：任务显式下发优先；否则读 server agent 表；均无 = undefined 不限（跨全部可见库检索） */
function agentKnowledgeBaseIds(userId: string | undefined, agentId: string | undefined, explicit?: string[]): string[] | undefined {
  if (explicit && explicit.length) return explicit;
  if (!agentId || !userId) return undefined;
  try {
    const row = db.prepare('SELECT knowledge_base_ids FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)').get(agentId, userId) as
      | { knowledge_base_ids?: string | null }
      | undefined;
    const ids = JSON.parse(row?.knowledge_base_ids || '[]');
    return Array.isArray(ids) && ids.length ? ids.map(String) : undefined;
  } catch {
    return undefined;
  }
}

// js_exec 沙箱桥接：脚本内 dataQuery({sql, datasourceId?, limit?}) → 只读数据查询服务。
// 本机单租户场景按 guest 身份取数（与工具面板数据一致）；只读护栏 + 行数上限在服务内强制。
setJsExecDataBridge(async (args: { datasourceId?: string; sql: string; limit?: number }) => {
  const r = await queryDataForAgent('guest', {
    ...(args.datasourceId ? { datasourceId: args.datasourceId } : {}),
    sql: String(args.sql || ''),
    limit: Math.min(Math.max(Number(args.limit) || 200, 1), 1000),
  });
  return { columns: r.columns, rows: r.rows, rowCount: r.rowCount, truncated: r.truncated, sql: r.sql };
});

// ===== AI 媒体生成（api_image_generate / api_video_generate / api_video_status）=====
// agnes 平台的生图/生视频模型走专用端点（不在 chat/completions 通道）：
// - 生图：POST /v1/images/generations（OpenAI 标准，同步）
// - 生视频：POST /v1/videos {mode:'text'} → GET /v1/videos/{taskId} 轮询（异步）
// Key 来源：platform_api_key 的 Token 池（与 llm-proxy 同源），429/401/403 自动换下一把。
function loadAgensMediaCtx(): { baseUrl: string; keys: string[] } {
  // ★ 候选面过滤（2026-10-18）：平台级禁用（llm_enabled=0）的 agnes 平台直接不选 ——
  //   工具内部换到候选池下一个模型，而不是调用一次 → 报错 → 大模型再调一次工具。
  const plat = db
    .prepare("SELECT id, api_url, api_key_enc FROM platform WHERE api_url LIKE '%agnes-ai.com%' AND llm_enabled = 1 ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string; api_url: string; api_key_enc: string | null } | undefined;
  const baseUrl = String(plat?.api_url || process.env.AGNES_API_URL || AGENS_API_URL).replace(/\/+$/, '');
  const keys: string[] = [];
  if (process.env.AGENS_API_KEY) keys.push(process.env.AGENS_API_KEY);
  if (plat) {
    const rows = db
      .prepare('SELECT api_key FROM platform_api_key WHERE platform_id = ? AND enabled = 1 ORDER BY fail_count ASC, id ASC')
      .all(plat.id) as { api_key: string }[];
    for (const r of rows) if (r.api_key) keys.push(r.api_key);
    // ★ Token 级停用闸（2026-10-18）：建过 Token 池的平台不再退 api_key_enc 兜底
    //   （否则全停用后过期的旧 Key 从这里复活继续 401）；从未建池的老平台保留兜底。
    if (!hasTokenPool(plat.id) && plat.api_key_enc) keys.push(plat.api_key_enc);
  }
  return { baseUrl, keys: [...new Set(keys)] };
}

function bumpAgensKeyFail(apiKey: string): void {
  try { db.prepare('UPDATE platform_api_key SET fail_count = fail_count + 1 WHERE api_key = ?').run(apiKey); } catch { /* 忽略 */ }
}

/**
 * 媒体工具的平台解析：默认 agnes；传了 platformId 或 model（模型 id/别名，配合 list_models 发现）
 * 则路由到任意已配置平台（OpenAI 兼容生图/生视频端点），key 池按 platform_api_key 通用加载。
 */
/** 媒体平台上下文（扁平结构，ok=false 时看 error） */
interface MediaPlatformCtx {
  ok: boolean;
  error: string;
  baseUrl: string;
  keys: string[];
  isAgnes: boolean;
  platformId?: string;
}

/**
 * 候选池里的媒体模型（image/video 槽位）→ 上游模型名 + 平台 id（有序）。
 * 无池配置（三层全空）时返回空数组：调用方回落到历史默认行为，零配置不回归。
 */
interface MediaModelCandidate {
  model: string;
  platformId?: string;
}

function resolveMediaPoolModels(userId: string | null | undefined, slot: 'image' | 'video'): MediaModelCandidate[] {
  if (!userId) return [];
  try {
    const pool = resolvePool(db, { userId }, slot);
    return pool.map((e) => ({ model: e.model.modelId, platformId: e.platformId }));
  } catch {
    return []; // 池解析不该阻断生图：任何异常都退回默认模型
  }
}

/**
 * 生图/生视频结果是否为「可换模型重试」的失败：限流（429）、鉴权/配额（401/403）、服务端错误（5xx）、网络超时。
 * 其余（参数错误、响应格式不对）换个模型也一样错 —— 直接返回，避免无意义遍历。
 */
function isRetryableMediaFailure(r: MpcToolExecutionResult): boolean {
  const text = `${(r as any)?.error || ''} ${(r as any)?.content || ''}`;
  return /429|限频|401|403|5\d\d|timeout|ETIMEDOUT|network/i.test(text);
}

function resolveMediaPlatform(args: Record<string, unknown>, userId?: string | null): MediaPlatformCtx {
  const modelRef = str(args, 'model').trim();
  const platformId = str(args, 'platformId').trim();
  if (!modelRef && !platformId) {
    const agens = loadAgensMediaCtx();
    return { ok: true, error: '', baseUrl: agens.baseUrl, keys: agens.keys, isAgnes: true };
  }
  const platRow = (() => {
    // 平台 PATCH 里用户可以把平台/模型设为「对大模型不可见」——
    // 不可见的模型智能体就不该再动态选中它，故取平台与模型时都带可见性闸门。
    if (platformId) {
      return db.prepare('SELECT id, api_url, api_key_enc FROM platform WHERE id = ? AND llm_enabled = 1').get(platformId);
    }
    const cond = userId ? 'AND m.user_id = ?' : '';
    const params: unknown[] = userId ? [modelRef, modelRef, modelRef, userId] : [modelRef, modelRef, modelRef];
    return db.prepare(
      `SELECT p.id, p.api_url, p.api_key_enc FROM model m JOIN platform p ON p.id = m.platform_id
        WHERE (m.id = ? OR m.model_id = ? OR m.alias = ?) AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1 ${cond}
        ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC LIMIT 1`,
    ).get(...params);
  })() as { id: string; api_url: string; api_key_enc: string | null } | undefined;
  if (!platRow) {
    return { ok: false, error: '未找到对应的平台/模型。可先调用 list_models（type=image 或 video）查询可用的媒体模型，再传 model（模型 id 或别名）与 platformId；都不传则默认用 agnes 平台。', baseUrl: '', keys: [], isAgnes: false };
  }
  const keys: string[] = [];
  const rows = db.prepare('SELECT api_key FROM platform_api_key WHERE platform_id = ? AND enabled = 1 ORDER BY fail_count ASC, id ASC')
    .all(platRow.id) as { api_key: string }[];
  for (const r of rows) if (r.api_key) keys.push(r.api_key);
  // ★ 同 loadAgensMediaCtx：建过 Token 池的平台不再退 api_key_enc 兜底（防停用 Key 复活）
  if (!hasTokenPool(platRow.id) && platRow.api_key_enc) keys.push(platRow.api_key_enc);
  const baseUrl = String(platRow.api_url || '').replace(/\/+$/, '');
  if (!baseUrl) return { ok: false, error: '该平台未配置 API 地址，请先在模型平台里补全', baseUrl: '', keys: [], isAgnes: false };
  if (!keys.length && !isKeylessLocalMediaUrl(baseUrl)) {
    return { ok: false, error: '该平台没有可用的 API Key（Token 均已停用或未配置）', baseUrl, keys: [], isAgnes: false };
  }
  return {
    ok: true,
    error: '',
    baseUrl,
    keys: [...new Set(keys)],
    isAgnes: /agnes-ai\.com/i.test(baseUrl),
    platformId: platRow.id,
  };
}

function mediaModelCapabilitiesJson(platformId: string | undefined, model: string): string | null {
  if (!platformId) return null;
  try {
    const row = db.prepare(
      `SELECT capabilities_json FROM model
       WHERE platform_id = ? AND (id = ? OR model_id = ? OR alias = ?) AND enabled = 1
       ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at ASC LIMIT 1`,
    ).get(platformId, model, model, model) as { capabilities_json?: string | null } | undefined;
    return row?.capabilities_json || null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, init: any, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetchOutbound(url, { ...init, signal: ctl.signal }, { label: '外部模型服务地址' });
  } finally {
    clearTimeout(t);
  }
}

/**
 * 媒体产物的落盘目录 + 对应的访问地址前缀。
 *
 * 两者必须成对解析，否则会出现「文件落在规范目录、URL 却指向旧全局目录」的 404：
 * - 有会话：落 .yan-zhi 规范的交付目录，URL 走三段式（静态服务按会话定位）
 * - 无会话（定时任务 / IM 等入口没有 conversationId）：退回旧的全局目录，URL 走两段式
 */
/** 产物落盘位置（导出供语音包试听等服务复用，保证与工具产物同一目录与访问通道）。 */
export function mediaTarget(opts: {
  conversationId?: string;
  kind: 'images' | 'videos' | 'audios' | 'files';
}): { dir: string; urlBase: string } {
  const convId = (opts.conversationId || '').trim();
  if (convId) {
    return {
      dir: ensureArtifactDirFor({ conversationId: convId, category: 'deliverable' }).dir,
      urlBase: `/api/generated/${opts.kind}/${convId}`,
    };
  }
  const sub = opts.kind === 'images' ? 'generated-images'
    : opts.kind === 'audios' ? 'generated-audios'
    : opts.kind === 'files' ? 'generated-files'
    : 'generated-videos';
  return {
    dir: process.env.DATA_DIR ? path.join(process.env.DATA_DIR, sub) : path.resolve(sub),
    urlBase: `/api/generated/${opts.kind}`,
  };
}

async function codexWebSearchTool(args: Record<string, unknown>, userId?: string): Promise<MpcToolExecutionResult> {
  const result = await searchCodexSubscription({
    userId: requireUser(userId),
    query: str(args, 'query'),
    maxResults: Number(args.maxResults) || undefined,
  });
  return ok(JSON.stringify(result));
}

function codexImageExtension(mediaType: string): string {
  if (mediaType === 'image/jpeg') return 'jpg';
  if (mediaType === 'image/webp') return 'webp';
  return 'png';
}

async function codexImageGenerateTool(
  args: Record<string, unknown>,
  userId?: string,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  // ★ 参考图（线稿/体块图）→ dataURL，交给 service 切 /images/edits 走图生图。
  //   toFrameRef 已是 URL/dataURL/base64/本机路径的统一转换器，这里直接复用（不另造一份）。
  const rawImages = args.images;
  const imageRefs = (Array.isArray(rawImages)
    ? rawImages
    : (typeof rawImages === 'string' && rawImages.trim() ? [rawImages] : []))
    .map((v) => String(v).trim())
    .filter(Boolean);
  const refs: string[] = [];
  for (const ref of imageRefs) {
    const dataUrl = await toFrameRef(ref);
    if (!dataUrl) return fail(`参考图不可读（支持 URL / dataURL / base64 / 本机路径）：${ref.slice(0, 80)}`);
    refs.push(dataUrl);
  }
  if (refs.length > 5) return fail('参考图最多 5 张（Codex images/edits 上限）');
  // ★ stylePreset 复用同一套固化提示词（与 api_image_generate 同源，不另抄一份）
  const resolvedPrompt = resolveImagePrompt(args);
  if (!resolvedPrompt) return fail('prompt 为必填项（传 stylePreset 时可留空）');
  const result = await generateCodexSubscriptionImage({
    userId: requireUser(userId),
    prompt: resolvedPrompt,
    size: str(args, 'size') as any || undefined,
    quality: str(args, 'quality') as any || undefined,
    images: refs.length ? refs : undefined,
  });
  const target = mediaTarget({ conversationId, kind: 'images' });
  await mkdir(target.dir, { recursive: true });
  const artifacts: Array<{ url: string; file: string; mediaType: string }> = [];
  for (const [index, image] of result.images.entries()) {
    const fileName = `codex-image-${Date.now()}-${uuid().slice(0, 8)}-${index}.${codexImageExtension(image.mediaType)}`;
    const file = joinAnyPath(target.dir, fileName);
    await writeFile(file, image.data);
    artifacts.push({
      url: `${target.urlBase}/${fileName}`,
      file,
      mediaType: image.mediaType,
    });
  }
  const primary = artifacts[0];
  const revisedPrompt = result.images.find((image) => image.revisedPrompt)?.revisedPrompt;
  return ok(JSON.stringify({
    type: 'image',
    model: result.model,
    description: resolvedPrompt,
    url: primary.url,
    file: primary.file,
    ...(revisedPrompt ? { revisedPrompt } : {}),
    ...(artifacts.length > 1 ? { images: artifacts } : {}),
  }));
}

/**
 * 下载媒体字节。走 services/media-fetch 的统一入口：直连优先，直连不通的本机自动改走
 * 本机代理隧道（agnes 产物 CDN 在部分网络直连超时，不兜底就永远落不了盘）。
 */
async function downloadBinary(url: string, timeoutMs = 180000): Promise<Buffer> {
  return downloadMediaBinary(url, timeoutMs);
}

/**
 * 生图结果是带短时效的临时地址，必须由程序立即转存到会话交付目录。
 * 对象存储刚生成完成时偶尔会短暂 404/5xx，不能用一次性的普通下载口径；
 * 这里重试的是直连本身，最终仍保留 media-fetch 的代理兜底。
 */
async function downloadGeneratedImageBinary(url: string): Promise<Buffer> {
  return downloadMediaBinary(url, 180000, {
    retryAttempts: 6,
    // 移动网络下 2K 图从对象存储回源可能超过 20s；过短会误判落盘失败。
    directTimeoutMs: 60000,
    retryDelayMs: (attempt) => Math.min(8000, 500 * 2 ** Math.max(0, attempt - 1)),
  });
}

function extFromUrl(url: string, fallback: string): string {
  const m = /\.(png|jpe?g|webp|gif|mp4|webm|mov)(?=$|[?#])/i.exec(url);
  return m ? `.${m[1].toLowerCase().replace('jpeg', 'jpg')}` : fallback;
}

/** 解析参考图输入（URL / dataURL / 裸 base64 / 本机路径）→ multipart 用的 Blob */
async function toImageBlob(v: string): Promise<{ blob: Blob; name: string } | null> {
  try {
    const s = v.trim();
    if (/^https?:\/\//i.test(s)) {
      const buf = await downloadBinary(s);
      return { blob: new Blob([new Uint8Array(buf)]), name: path.basename(new URL(s).pathname) || 'ref.png' };
    }
    const dataUrl = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(s);
    if (dataUrl) return { blob: new Blob([new Uint8Array(Buffer.from(dataUrl[2], 'base64'))]), name: 'ref.png' };
    if (s.length > 512 && /^[A-Za-z0-9+/=\r\n]+$/.test(s.slice(0, 512))) {
      return { blob: new Blob([new Uint8Array(Buffer.from(s.replace(/\s+/g, ''), 'base64'))]), name: 'ref.png' };
    }
    // 本机路径（如 api_image_generate 之前落盘的 file）：必须走当前绑定执行面，
    // 不能在这里直接读 Web 后端宿主机磁盘。
    const buf = await readAdapterBuffer(s);
    return { blob: new Blob([new Uint8Array(buf)]), name: basenameAnyPath(s) };
  } catch {
    return null;
  }
}

/** 解析帧输入（图生视频/关键帧）：URL/dataURL 直接透传；base64/本机路径转 dataURL */
async function toFrameRef(v: string): Promise<string | null> {
  try {
    const s = v.trim();
    if (/^(https?:\/\/|data:image\/)/i.test(s)) return s;
    let buf: Buffer;
    let mime = 'image/png';
    const dataUrl = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(s);
    if (dataUrl) return s;
    if (s.length > 512 && /^[A-Za-z0-9+/=\r\n]+$/.test(s.slice(0, 512))) {
      buf = Buffer.from(s.replace(/\s+/g, ''), 'base64');
    } else {
      buf = await readAdapterBuffer(s);
      if (s.toLowerCase().endsWith('.jpg') || s.toLowerCase().endsWith('.jpeg')) mime = 'image/jpeg';
      else if (s.toLowerCase().endsWith('.webp')) mime = 'image/webp';
    }
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/** 从视频任务响应的多层结构里尽力提取视频地址 */
function extractVideoUrl(j: any): string {
  const cands = [
    j?.url, j?.video_url, j?.videoUrl, j?.output?.url, j?.output?.video_url,
    j?.data?.[0]?.url, j?.data?.[0]?.video_url, j?.content?.url, j?.result?.url,
    j?.metadata?.url, j?.metadata?.video_url,
  ];
  for (const c of cands) if (typeof c === 'string' && c.startsWith('http')) return c;
  return '';
}

function taskStatus(j: any): string {
  return String(j?.status || j?.data?.status || j?.task_status || '').toLowerCase();
}

/**
 * 生图产物的落盘 + 最小交付契约（标准通道 / 百炼通道共用）。
 *
 * 返回契约刻意保持最小：{type, url, description} —— 界面按 url 直接渲染预览，
 * 不需要模型在正文里贴路径，也不会出现「本机备份 A:/B:」这类复述。
 * 本机绝对路径放在 file 字段（供右键「另存为 / 打开所在目录」使用）。
 */
async function finalizeImageResult(
  remoteUrl: string,
  b64: string,
  model: string,
  description: string,
  conversationId?: string,
  opts: { allowLocalFileUrl?: boolean } = {},
): Promise<MpcToolExecutionResult> {
  let localFile = '';
  let localUrl = '';
  const fileUrl = /^file:/i.test(remoteUrl);
  let buf: Buffer | null = null;
  if (b64) {
    buf = Buffer.from(b64, 'base64');
  } else if (fileUrl) {
    if (!opts.allowLocalFileUrl) {
      return fail('本机生图服务返回了仅该电脑可访问的 file:// 路径，当前服务器无法读取。请让本机网关返回 base64 或可访问的 HTTP 地址。');
    }
    buf = readLocalImageFileUrl(remoteUrl);
    if (!buf) {
      return fail(`本机生图服务返回的本地图片无法读取：${remoteUrl.slice(0, 180)}。请确认当前后端与生图服务在同一台电脑，或让网关返回 base64 / HTTP 地址。`);
    }
  } else if (remoteUrl) {
    try {
      buf = await downloadGeneratedImageBinary(remoteUrl);
    } catch (e: unknown) {
      // HTTP(S) 远端地址即使未落盘仍可由浏览器直接预览；file:// 已在上方严格拦截。
      logger.warn(`[media] 生图产物落盘失败（来源：远端地址）：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (buf && buf.length > 0) {
    try {
      const target = mediaTarget({ conversationId, kind: 'images' });
      await mkdir(target.dir, { recursive: true });
      const file = joinAnyPath(target.dir, `image-${Date.now()}${extFromUrl(remoteUrl, '.png')}`);
      await writeFile(file, buf);
      localFile = file;
      localUrl = `${target.urlBase}/${basenameAnyPath(file)}`;
    } catch (e: unknown) {
      logger.warn(`[media] 生图产物落盘失败（来源：${fileUrl ? '本机文件' : remoteUrl ? '远端地址' : 'b64'}）：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (fileUrl && !localUrl) {
    return fail('本机生图结果无法转存为可访问图片，请检查本机模型网关的返回格式（需要 base64 或 HTTP 地址）。');
  }
  if (!remoteUrl && !localUrl) return fail(`生图响应里没有图片地址：${model}`);
  return ok(JSON.stringify({
    ok: true,
    type: 'image',
    model,
    url: localUrl || remoteUrl,
    description,
    file: localFile || undefined,
  }));
}

/** 标准通道（OpenAI 兼容 /v1/images/generations）：取 data[0].url（或 b64）。 */
async function handleImageResult(
  j: any,
  model: string,
  prompt: string,
  conversationId?: string,
  opts: { allowLocalFileUrl?: boolean } = {},
): Promise<MpcToolExecutionResult> {
  const item = j?.data?.[0] || {};
  const remoteUrl: string = typeof item.url === 'string' ? item.url : '';
  const description = String(item.revised_prompt || prompt || '').trim();
  if (!remoteUrl && !item.b64_json) return fail(`生图响应里没有图片地址：${JSON.stringify(j).slice(0, 300)}`);
  return finalizeImageResult(
    remoteUrl,
    item.b64_json ? String(item.b64_json) : '',
    model,
    description,
    conversationId,
    opts,
  );
}

// ===== 百炼（DashScope）原生图像生成 driver =====
//
// 为什么单独一条通道：百炼的 **OpenAI 兼容模式不支持生图** —— 实测
// `POST {compatible-mode}/v1/images/generations` 返回 **404**。它的图像生成走自己
// 的原生端点，且**按模型分两条子通道**（实测确认）：
//   · qwen-image-* / z-image-turbo → 同步多模态：/api/v1/services/aigc/multimodal-generation/generation
//   · wan*（万相）→ 异步任务：/api/v1/services/aigc/image-generation/generation
//                   （带 X-DashScope-Async: enable）→ 轮询 /api/v1/tasks/{task_id}
// 与标准通道（agnes / 任意 OpenAI 兼容平台，/v1/images/generations）**并存**：
// 按平台 baseUrl 自动分派 —— 标准通道零改动，agnes 免费能力不受影响。

/** 平台是否为百炼（DashScope）：按 baseUrl 判定（dashscope.aliyuncs.com / bailian）。
 *  ★ 2026-10-14 导出：供 routes/llm-proxy.ts 的生图代理分支复用（同一判据只有一处实现）。 */
export function isDashscopePlatform(baseUrl: string): boolean {
  return /dashscope\.aliyuncs\.com|bailian/i.test(baseUrl);
}

/** 百炼原生 API 根（平台常配成 .../compatible-mode，原生端点在其上一级）。 */
export function dashscopeNativeRoot(baseUrl: string): string {
  return baseUrl.replace(/\/compatible-mode\/?$/i, '').replace(/\/+$/, '');
}

/** OpenAI 风格尺寸 "1024x1024" → 百炼 "1024*1024"；已是 * 或非 WxH 的原样返回。 */
export function toDashscopeSize(size: string): string {
  const s = size.trim();
  if (!s) return '';
  const m = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(s);
  if (m) return `${m[1]}*${m[2]}`;
  return s;
}

/** 从百炼响应（同步多模态 / 异步任务结果，结构一致）里取图片地址。 */
export function extractDashscopeImageUrl(j: any): string {
  const c = j?.output?.choices?.[0]?.message?.content;
  if (Array.isArray(c)) {
    for (const item of c) {
      const u = item?.image || item?.image_url;
      if (typeof u === 'string' && u.startsWith('http')) return u;
    }
  }
  return '';
}

/**
 * 百炼原生生图（文生图 / 图生图）。
 * 模型名以 `wan` 开头走异步任务端点，其余（qwen-image-* / z-image-turbo）走同步多模态端点。
 */
async function mediaGenerateImageDashscope(
  ctx: MediaPlatformCtx,
  prompt: string,
  model: string,
  size: string,
  imageList: string[],
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const root = dashscopeNativeRoot(ctx.baseUrl);
  const keys = ctx.keys;
  const dsSize = toDashscopeSize(size);

  // 参考图（图生图 / 多图合成）→ URL / dataURL（百炼多模态 content 支持 image 项）
  const content: any[] = [];
  for (const ref of imageList) {
    const r = await toFrameRef(ref);
    if (!r) return fail(`参考图不可读（支持 URL / base64 / 本机路径）：${String(ref).slice(0, 80)}`);
    content.push({ image: r });
  }
  content.push({ text: prompt });

  const body: Record<string, unknown> = {
    model,
    input: { messages: [{ role: 'user', content }] },
    parameters: { ...(dsSize ? { size: dsSize } : {}), n: 1 },
  };

  const useAsync = /^wan/i.test(model);
  const endpoint = useAsync
    ? `${root}/api/v1/services/aigc/image-generation/generation`
    : `${root}/api/v1/services/aigc/multimodal-generation/generation`;

  const DONE = ['succeeded', 'success', 'finished', 'completed', 'done'];
  const FAILED = ['failed', 'error', 'cancelled', 'canceled'];

  let lastErr = '';
  for (const key of keys) {
    let res: Response;
    try {
      res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          ...(useAsync ? { 'X-DashScope-Async': 'enable' } : {}),
        },
        body: JSON.stringify(body),
      }, 180000);
    } catch (e: unknown) {
      lastErr = e instanceof Error ? e.message : String(e);
      continue;
    }
    const text = await res.text();
    if (res.status === 429 || res.status === 401 || res.status === 403) {
      bumpAgensKeyFail(key);
      lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`;
      continue;
    }
    if (!res.ok) {
      // 百炼的裸错误码很难定位，翻成可行动的提示（实测踩过：编辑模型返回 404 Model not exist）
      const hint = /Model not exist|model_not_exist|InvalidApiKey|not authorized/i.test(text)
        ? '百炼侧没有这个模型（未开通 / 已下线 / 当前地域不支持）。请到百炼控制台确认模型可用，或换用 qwen-image-3.0-pro / wan2.7-image-pro / wan2.7-image / z-image-turbo。'
        : /url error/i.test(text)
          ? '模型名与端点不匹配（该模型不走这条原生端点）。'
          : '';
      return fail(`百炼生图请求失败 HTTP ${res.status}${hint ? '：' + hint + ' ' : '：'}${text.slice(0, 300)}`);
    }
    let j: any;
    try { j = JSON.parse(text); } catch { return fail('百炼生图响应不是合法 JSON'); }

    // 异步通道（万相）：先拿 task_id，再轮询
    if (useAsync) {
      const taskId = String(j?.output?.task_id || '');
      if (!taskId) return fail(`百炼生图任务未返回 task_id：${text.slice(0, 300)}`);
      let status = String(j?.output?.task_status || 'PENDING');
      let finalJson: any = null;
      const deadline = Date.now() + 8 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 8000));
        try {
          const pr = await fetchWithTimeout(`${root}/api/v1/tasks/${taskId}`, { headers: { Authorization: `Bearer ${key}` } }, 30000);
          const pt = await pr.text();
          if (pr.ok) {
            finalJson = JSON.parse(pt);
            status = String(finalJson?.output?.task_status || taskStatus(finalJson) || status);
          }
        } catch { /* 网络抖动下轮再试 */ }
        const st = status.toLowerCase();
        if (DONE.includes(st)) break;
        if (FAILED.includes(st)) return fail(`百炼生图任务失败（taskId=${taskId}）：${JSON.stringify(finalJson || j).slice(0, 400)}`);
      }
      const st = status.toLowerCase();
      if (!DONE.includes(st)) {
        return ok(JSON.stringify({
          ok: false,
          pending: true,
          type: 'image',
          model,
          taskId,
          status: status || 'processing',
          note: `百炼生图任务仍在处理（taskId=${taskId}）。万相系列为异步任务，可稍后重试；要立即出图可改用同步模型 qwen-image-3.0-pro / z-image-turbo。`,
        }));
      }
      const url = extractDashscopeImageUrl(finalJson || j);
      if (!url) return fail(`百炼生图任务完成但没拿到图片地址：${JSON.stringify(finalJson || j).slice(0, 300)}`);
      return finalizeImageResult(url, '', model, prompt, conversationId);
    }

    // 同步通道（qwen-image-* / z-image-turbo）：直接返回图片
    const url = extractDashscopeImageUrl(j);
    if (!url) return fail(`百炼生图响应里没有图片地址：${text.slice(0, 300)}`);
    return finalizeImageResult(url, '', model, prompt, conversationId);
  }
  return fail(`所有百炼 Key 均不可用（限频或无效）：${lastErr}`);
}

/**
 * 生图模型来源（model-candidate-pools P3）：
 *   显式传 model > 候选池 image 槽位（按序，失败换下一个）> 历史默认值（零配置兼容）。
 * 为什么池化：生图/生视频同样会被上游限流（429），此前默认写死 agnes-image-2.5-flash，
 *   一个模型打挂整段流水线就断；池中候选按序回退与会话对话链路同口径。
 */
/**
 * 建筑效果图出图：stylePreset 存在时拼固化模板，prompt 退化为「补充要求」。
 * 入口与 Once 两处共用（幂等：都从原始 prompt + preset 重算，不写回 args）。
 */
export function resolveImagePrompt(args: Record<string, unknown>): string {
  // prompt 必须是字符串：str() 会把数字/对象 String() 化，脏数据进 prompt 会污染出图。
  // 非字符串一律忽略（有 preset 时退化成纯预设，无 preset 时视为空）。
  const promptValue = args.prompt;
  const raw = typeof promptValue === 'string' ? promptValue.trim() : '';
  const presetId = str(args, 'stylePreset').trim();
  return presetId ? buildDesignRenderPrompt(presetId, raw) : raw;
}

// ===== 本地 ComfyUI 生图 / 生视频（2026-12-20）=====
//
// ★ 边界：言智只是对接层。ComfyUI 与模型不进安装包，按需装到用户目录（installer-registry）。
//   本链路：硬件体检（不达标直接提示、不提交）→ 探测本机 ComfyUI → 构建工作流 → 提交 →
//   轮询 → 取产物 → 走既有 finalizeImageResult / 视频落盘交付。
//   ★ 所有 ComfyUI HTTP 调用只在 services/comfyui-client.ts，两个工具分支只做参数转发。

/**
 * 生图/生视频共用的本地前置体检。
 * 返回 { error } = 不达标/未就绪（调用方直接返回的提示）；{ probe } = 达标（复用同一次探测，不重复打 8188）。
 */
async function comfyuiGuard(
  workload: 'image-t2i' | 'image-i2v-wan13b' | 'image-i2v-ltx2b',
): Promise<{ error: MpcToolExecutionResult; probe?: never } | { error?: never; probe: Awaited<ReturnType<typeof probeComfyui>> }> {
  const machine = await inspectMachine();
  const tier = recommendTier(machine, workload);
  if (!tier.meets) return { error: fail(formatHardwareHint(tier, machine)) };
  const probe = await probeComfyui();
  if (probe.status !== 'ready') {
    // ★ 自动拉起（V3-2）：便携包已装就由言智自己启动，用户无需手动跑；用完空闲自动回收。
    const started = await ensureComfyuiRunning();
    if (!started.ok) {
      return { error: fail(`本机 ComfyUI 未就绪：${probe.detail}\n${started.error || probe.guidance.join('\n')}`) };
    }
    const reProbe = await probeComfyui();
    if (reProbe.status !== 'ready') {
      return { error: fail(`ComfyUI 已自动启动但仍未就绪：${reProbe.detail}。首次启动加载模型较慢，稍候重试。`) };
    }
    const reCheck = reProbe;
    if (!reCheck.models?.checkpoints.length) {
      return { error: fail('ComfyUI 已自动启动，但未发现任何 checkpoint。请先把生图/生视频模型放入 models/checkpoints/，再重试。') };
    }
    return { probe: reCheck };
  }
  if (!probe.models?.checkpoints.length) {
    return { error: fail('本机 ComfyUI 已启动，但未发现任何 checkpoint。请先把生图/生视频模型放入 models/checkpoints/，再重试。') };
  }
  return { probe };
}

/** 落盘 ComfyUI 产物（图片/视频），复用既有 mediaTarget 交付通道。 */
async function finalizeComfyuiOutput(
  bytes: Buffer,
  kind: 'image' | 'video',
  prompt: string,
  conversationId?: string,
  promptId?: string,
): Promise<MpcToolExecutionResult> {
  const target = mediaTarget({ conversationId, kind: kind === 'image' ? 'images' : 'videos' });
  await mkdir(target.dir, { recursive: true });
  const ext = kind === 'image' ? '.png' : '.webm';
  const file = joinAnyPath(target.dir, `comfyui-${kind}-${Date.now()}${ext}`);
  await writeFile(file, bytes);
  const localUrl = `${target.urlBase}/${basenameAnyPath(file)}`;
  return ok(JSON.stringify({
    ok: true,
    type: kind,
    model: 'comfyui-local',
    url: localUrl,
    description: prompt,
    file,
    ...(kind === 'video' && promptId ? { taskId: `comfyui-${promptId}` } : {}),
  }));
}

/** 本地生图（engine='comfyui'）。 */
async function mediaGenerateImageComfyui(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const prompt = resolveImagePrompt(args);
  if (!prompt) return fail('prompt 为必填项');
  const guard = await comfyuiGuard('image-t2i');
  if (guard.error) return guard.error;
  const probe = guard.probe;

  // 空闲回收跟踪：生成期间 busy，结束（含失败）后 idle → 起 10 分钟回收倒计时
  noteComfyuiActivity('busy');
  try {
    const picked = pickModels(probe.models!);
    // 图生图：把参考图上传到 ComfyUI 作为 init image
    const refs = Array.isArray(args.images) ? args.images.map((v) => String(v)) : [];
    let initImage: string | undefined;
    if (refs.length) {
      const blob = await toImageBlob(refs[0]);
      if (!blob) return fail('参考图解析失败（URL/base64/本机路径均不可用）');
      const bytes = Buffer.from(await blob.blob.arrayBuffer());
      const up = await uploadFirstFrame(bytes, blob.name);
      initImage = up.name;
    }
    const size = str(args, 'size').trim();
    const m = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/.exec(size);
    const graph = buildT2IGraph({
      checkpoint: picked.checkpoint!,
      prompt,
      ...(m ? { width: Number(m[1]), height: Number(m[2]) } : {}),
      ...(initImage ? { initImage } : {}),
    });
    const { promptId } = await submitWorkflow(graph);
    const polled = await pollWorkflow(promptId);
    if (!polled.ok || !polled.outputs?.length) return fail(`本地生图失败：${polled.error || '无产物'}`);
    const bytes = await fetchOutput(polled.outputs[0]);
    return await finalizeComfyuiOutput(bytes, 'image', prompt, conversationId);
  } catch (e) {
    return fail(`本地生图出错：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    noteComfyuiActivity('idle');
  }
}

/**
 * 本地生视频（engine='comfyui'）。支持两种图生视频模型：
 *  - videoModel='wan1.3b'：Wan2.1-I2V-1.3B，效果更好，需 8GB+ 显存 + CLIP Vision；
 *  - videoModel='ltx2b'：LTX-Video 2B，速度快一个数量级、6GB 起可跑（GGUF/量化）；
 *  - 不传（auto）：按显存 + 本机已装模型自动选 —— 有 LTX 且显存 <8GB 走 LTX，否则优先 Wan。
 */
async function mediaGenerateVideoComfyui(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const prompt = str(args, 'prompt').trim();
  if (!prompt) return fail('prompt 为必填项');

  const firstFrame = str(args, 'firstFrame').trim();
  if (!firstFrame) {
    return fail('本地图生视频需要 firstFrame（首帧参考图）。请先用 api_image_generate(engine="comfyui") 生成一张图，或用已有图片路径/URL。');
  }

  // 先看本机模型清单，决定走哪条路（probe 自带探测，不需要先过硬件闸）
  let preProbe = await probeComfyui();
  if (preProbe.status !== 'ready') {
    // ★ 自动拉起（V3-2）：便携包已装就由言智自己启动，用完空闲自动回收
    const started = await ensureComfyuiRunning();
    if (!started.ok) {
      return fail(`本机 ComfyUI 未就绪：${preProbe.detail}\n${started.error || preProbe.guidance.join('\n')}`);
    }
    preProbe = await probeComfyui();
    if (preProbe.status !== 'ready') {
      return fail(`ComfyUI 已自动启动但仍未就绪：${preProbe.detail}。首次启动加载模型较慢，稍候重试。`);
    }
  }
  const picked = pickModels(preProbe.models!);
  const requested = str(args, 'videoModel').trim().toLowerCase();
  const machine = await inspectMachine();
  const vram = machine.gpu.vramGb;

  let useLtx: boolean;
  if (requested === 'ltx2b' || requested === 'ltx') useLtx = true;
  else if (requested === 'wan1.3b' || requested === 'wan') useLtx = false;
  else {
    // auto：显存 <8GB 或没有 Wan 所需的 CLIP Vision → 走 LTX；否则 Wan 优先（效果更好）
    const wanTier = recommendTier(machine, 'image-i2v-wan13b');
    useLtx = (!picked.clipVision || !wanTier.meets) && !!picked.ltxCheckpoint;
  }

  // 按最终选择跑对应硬件门禁 + 模型完整性检查
  const workload = useLtx ? 'image-i2v-ltx2b' : 'image-i2v-wan13b';
  const machineTier = recommendTier(machine, workload);
  if (!machineTier.meets) {
    const hint = formatHardwareHint(machineTier, machine);
    // 若 auto 选了 LTX 但也不达标，且 Wan 也不达标 → 如实告知两者都不行
    return fail(hint + (requested ? '' : '\n（本机 LTX / Wan 均不满足，建议改用云端生视频）'));
  }
  if (useLtx && !picked.ltxCheckpoint) {
    return fail('本机未发现 LTX-Video 2B checkpoint（文件名含 ltx/ltxv）。请放入 models/checkpoints/，或改用 videoModel="wan1.3b"。');
  }
  if (!useLtx && !picked.clipVision) {
    return fail('本机未发现 CLIP Vision 模型（clip_vision_h.safetensors）。Wan 图生视频需要它；也可改用 videoModel="ltx2b"（不需要 CLIP Vision）。');
  }

  // 空闲回收跟踪：视频生成耗时更长，期间 busy，结束后 idle → 起回收倒计时
  noteComfyuiActivity('busy');
  try {
    const blob = await toImageBlob(firstFrame);
    if (!blob) return fail('首帧图解析失败（URL/base64/本机路径均不可用）');
    const bytes = Buffer.from(await blob.blob.arrayBuffer());
    const up = await uploadFirstFrame(bytes, blob.name);

    const seconds = Number(str(args, 'seconds') || 5);
    const frames = Number.isFinite(seconds) ? Math.min(Math.max(Math.round(seconds * 16), 17), 241) : 81;
    // 运动调参（可选透传）：strength=首帧锚定强度（LTX I2V 社区起点 0.8，越低画面越自由但可能漂移）、
    // cfg 越高运动响应越强（3.5~4.0，过高出伪影）、steps 影响细节不影响运动幅度
    const strength = num(args, 'videoStrength', 0);
    const cfg = num(args, 'videoCfg', 0);
    const steps = num(args, 'videoSteps', 0);
    const tuning = {
      ...(strength > 0 ? { strength: Math.min(strength, 1) } : {}),
      ...(cfg > 0 ? { cfg } : {}),
      ...(steps > 0 ? { steps: Math.round(steps) } : {}),
    };
    const graph = useLtx
      ? buildI2VGraphLtx({
          checkpoint: picked.ltxCheckpoint!,
          prompt,
          firstFrame: up.name,
          frames,
          ...tuning,
        })
      : buildI2VGraph({
          checkpoint: picked.checkpoint!,
          clipVision: picked.clipVision!,
          ...(picked.vae ? { vae: picked.vae } : {}),
          prompt,
          firstFrame: up.name,
          frames,
          ...(tuning.cfg ? { cfg: tuning.cfg } : {}),
          ...(tuning.steps ? { steps: tuning.steps } : {}),
        });
    const { promptId } = await submitWorkflow(graph);
    const polled = await pollWorkflow(promptId, { timeoutMs: 10 * 60 * 1000 });
    // 超时返回 taskId，让模型可用 api_video_status 补查（不重复提交、不丢已生成的视频）
    if (polled.status === 'timeout') {
      return ok(JSON.stringify({ ok: false, status: 'timeout', taskId: `comfyui-${promptId}`, hint: '本地任务仍在跑，请用 api_video_status({taskId}) 补查' }));
    }
    if (!polled.ok || !polled.outputs?.length) return fail(`本地生视频失败：${polled.error || '无产物'}`);
    const outBytes = await fetchOutput(polled.outputs[0]);
    return await finalizeComfyuiOutput(outBytes, 'video', prompt, conversationId, promptId);
  } catch (e) {
    return fail(`本地生视频出错：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    noteComfyuiActivity('idle');
  }
}

/** 是否走本地 ComfyUI 分支（唯一判据，两处工具共用）。 */
function wantsComfyui(args: Record<string, unknown>): boolean {
  return str(args, 'engine').trim().toLowerCase() === 'comfyui';
}

async function mediaGenerateImage(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  if (wantsComfyui(args)) return await mediaGenerateImageComfyui(args, conversationId);
  const prompt = resolveImagePrompt(args);
  if (!prompt) return fail('prompt 为必填项（传 stylePreset 时可留空）');
  const explicitModel = str(args, 'model').trim();
  const hasReference = Array.isArray(args.images)
    ? args.images.length > 0
    : typeof args.images === 'string' && args.images.trim().length > 0;
  const preference = userId
    ? resolveDesignMediaPreference(userId, hasReference ? 'image-to-image' : 'text-to-image')
    : null;
  const poolCandidates = !explicitModel && !preference
    ? resolveMediaPoolModels(userId, 'image')
    : [];
  const chain: Array<{ model: string; platformId?: string }> = explicitModel
    ? [{ model: explicitModel, platformId: str(args, 'platformId').trim() || undefined }]
    : preference
      ? [{ model: preference.modelId, platformId: preference.platformId }]
      : (poolCandidates.length
        ? poolCandidates
        : [{ model: 'agnes-image-2.5-flash' }]);
  let lastErrResult: MpcToolExecutionResult | null = null;
  for (const item of chain) {
    const callArgs = {
      ...args,
      model: item.model,
      ...(item.platformId ? { platformId: item.platformId } : {}),
    };
    const r = await mediaGenerateImageOnce(callArgs, userId, conversationId, item.model);
    if (!isRetryableMediaFailure(r)) return r;
    lastErrResult = r;
    logger.warn(`[media] 生图模型 ${item.model} 调用失败，尝试候选池下一个模型`);
  }
  return lastErrResult || fail('生图失败：候选池内无可用模型');
}

/**
 * 给设计工作台“提示词一键生图”复用的结构化出口。
 * 仍走 mediaGenerateImage 的同一套平台/Token/网页会话通道，不复制第二套生图协议。
 */
export async function generateImageForUser(input: {
  userId: string;
  prompt: string;
  platformId?: string;
  model?: string;
  size?: string;
  strength?: number;
  images?: string[];
  geometry?: DesignGeometryPayload;
}): Promise<
  | { ok: true; url: string; file?: string; model: string; description: string }
  | { ok: false; error: string }
> {
  const result = await mediaGenerateImage({
    prompt: input.prompt,
    ...(input.platformId ? { platformId: input.platformId } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.size ? { size: input.size } : {}),
    ...(Number.isFinite(Number(input.strength)) && Number(input.strength) > 0 ? { strength: Number(input.strength) } : {}),
    ...(input.images?.length ? { images: input.images } : {}),
    ...(input.geometry ? { geometry: input.geometry } : {}),
  }, input.userId);
  if (result.isError) {
    return { ok: false, error: String(result.content?.[0]?.text || '生图失败') };
  }
  try {
    const data = JSON.parse(String(result.content?.[0]?.text || '{}')) as Record<string, unknown>;
    if (data.ok && typeof data.url === 'string' && data.url) {
      return {
        ok: true,
        url: data.url,
        ...(typeof data.file === 'string' && data.file ? { file: data.file } : {}),
        model: String(data.model || input.model || 'image'),
        description: String(data.description || input.prompt),
      };
    }
  } catch { /* 落到统一错误 */ }
  return { ok: false, error: String(result.content?.[0]?.text || '生图返回格式异常') };
}

function listWebConnectors(userId?: string | null): MpcToolExecutionResult {
  const rows = db.prepare(`
    SELECT id, name, user_id, preset_key, headers_json
    FROM platform
    WHERE protocol = 'web-session' AND llm_enabled = 1
      AND (user_id = ? OR is_public = 1 OR (preset_key = 'tiancai-web' AND is_builtin = 1))
    ORDER BY is_builtin DESC, created_at ASC
  `).all(userId || 'guest') as any[];
  const connectors = rows.map((row) => {
    const config = parseStoredWebSessionConfig(row.headers_json);
    const quotaUsage = config ? getWebSessionQuotaUsage(row.id, config) : null;
    const preset = config?.preset
      || webSessionPresetFromProviderPresetKey(row.preset_key)
      || 'generic';
    const storedModels = (db.prepare(
      `SELECT model_id AS id, alias AS name, type, capabilities_json AS capabilities FROM model WHERE platform_id = ? ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at ASC`,
    ).all(row.id) as any[]).map((model) => ({
      ...model,
      capabilities: (() => { try { return JSON.parse(model.capabilities || '[]'); } catch { return []; } })(),
    }));
    const models = storedModels.length
      ? storedModels
      : webSessionModelsForPreset(preset).map((model) => ({
          id: model.id,
          name: model.label,
          type: model.type,
          capabilities: model.capabilities,
        }));
    return {
      connectorId: row.id,
      name: row.name,
      template: row.preset_key || config?.preset || 'generic',
      models,
      quotaUsage,
    };
  });
  return ok(JSON.stringify({ connectors }));
}

async function webConnectorChat(args: Record<string, unknown>, userId?: string | null): Promise<MpcToolExecutionResult> {
  const prompt = str(args, 'prompt').trim();
  if (!prompt) return fail('prompt 为必填项');
  const connectorId = str(args, 'connectorId').trim();
  const model = str(args, 'model').trim();
  const row = connectorId
    ? db.prepare(`
        SELECT id, name, preset_key, headers_json
        FROM platform
        WHERE id = ? AND protocol = 'web-session' AND llm_enabled = 1
          AND (user_id = ? OR is_public = 1 OR (preset_key = 'tiancai-web' AND is_builtin = 1))
      `).get(connectorId, userId || 'guest') as any
    : db.prepare(`
        SELECT id, name, preset_key, headers_json
        FROM platform
        WHERE protocol = 'web-session' AND llm_enabled = 1
          AND (user_id = ? OR is_public = 1 OR (preset_key = 'tiancai-web' AND is_builtin = 1))
        ORDER BY is_builtin DESC, created_at ASC LIMIT 1
      `).get(userId || 'guest') as any;
  if (!row) return fail('没有可用的网页连接器，请先在模型平台添加并配置账号');
  const config = parseStoredWebSessionConfig(row.headers_json);
  const preset = config?.preset
    || webSessionPresetFromProviderPresetKey(row.preset_key)
    || 'generic';
  const configuredModel = model || (db.prepare(
    `SELECT model_id FROM model
      WHERE platform_id = ? AND enabled = 1 AND visible = 1 AND type = 'llm'
      ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at ASC LIMIT 1`,
  ).get(row.id) as { model_id?: string } | undefined)?.model_id || '';
  const fallbackModel = webSessionModelsForPreset(preset)
    .find((item) => item.default && item.type === 'llm')?.id
    || webSessionModelsForPreset(preset).find((item) => item.type === 'llm')?.id
    || 'web-session';
  const selectedModel = configuredModel || fallbackModel;
  try {
    let content = '';
    const messages: Message[] = [{
      id: `web-connector-${Date.now()}`,
      conversationId: '',
      role: 'user',
      content: prompt,
      createdAt: Date.now(),
    }];
    for await (const chunk of streamWebSessionChat(row.id, messages, { modelId: selectedModel })) {
      content += chunk.delta?.content || '';
    }
    return ok(JSON.stringify({
      connectorId: row.id,
      connectorName: row.name,
      model: selectedModel,
      content: content.trim(),
      oneShot: true,
    }));
  } catch (error: any) {
    return fail(`网页连接器调用失败：${error?.message || error}`);
  }
}

async function mediaGenerateImageOnce(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
  forcedModel?: string,
): Promise<MpcToolExecutionResult> {
  const prompt = resolveImagePrompt(args);
  if (!prompt) return fail('prompt 为必填项（传 stylePreset 时可留空）');
  const model = forcedModel || str(args, 'model') || 'agnes-image-2.5-flash';
  const size = str(args, 'size');
  const rawStrength = Number(args.strength);
  const strength = Number.isFinite(rawStrength) && rawStrength > 0 && rawStrength <= 1
    ? Math.round(rawStrength * 100) / 100
    : 0;
  const imagesRaw = args.images;
  const imageList: string[] = Array.isArray(imagesRaw)
    ? imagesRaw.map((v) => String(v)).filter((v) => v.trim())
    : (typeof imagesRaw === 'string' && imagesRaw.trim() ? [imagesRaw.trim()] : []);
  const geometryPayload = args.geometry && typeof args.geometry === 'object'
    ? args.geometry as DesignGeometryPayload
    : null;

  const webSessionTarget = (() => {
    const platformId = str(args, 'platformId').trim();
    const condUser = userId
      ? "AND (m.user_id = ? OR (p.preset_key = 'tiancai-web' AND p.is_builtin = 1))"
      : '';
    const params: unknown[] = [];
    let sql = '';
    if (platformId) {
      sql = `SELECT p.id AS platform_id, m.model_id
        FROM platform p JOIN model m ON m.platform_id = p.id
        WHERE p.id = ? AND p.protocol = 'web-session'
          AND m.enabled = 1 AND m.visible = 1 AND m.type = 'image' ${condUser}
        ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC LIMIT 1`;
      params.push(platformId);
      if (userId) params.push(userId);
    } else {
      sql = `SELECT p.id AS platform_id, m.model_id
        FROM platform p JOIN model m ON m.platform_id = p.id
        WHERE p.protocol = 'web-session' AND p.llm_enabled = 1
          AND m.enabled = 1 AND m.visible = 1 AND m.type = 'image'
          AND (m.model_id = ? OR m.alias = ?) ${condUser}
        ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC LIMIT 1`;
      params.push(model, model);
      if (userId) params.push(userId);
    }
    return db.prepare(sql).get(...params) as { platform_id: string; model_id: string } | undefined;
  })();
  if (webSessionTarget) {
    if (imageList.length > 1) return fail('网页会话图生图一次只支持上传一张参考图');
    try {
      const result = await generateWebSessionImage(
        webSessionTarget.platform_id,
        webSessionTarget.model_id,
        prompt,
        imageList[0],
      );
      return await handleImageResult(
        { data: [{ url: result.url, b64_json: result.b64_json }] },
        result.model,
        prompt,
        conversationId,
      );
    } catch (e: any) {
      return fail(`网页会话生图失败：${e?.message || e}`);
    }
  }

  const ctx = resolveMediaPlatform(args, userId);
  if (!ctx.ok) return fail(ctx.error);
  const baseUrl = ctx.baseUrl;
  const keys = ctx.keys;
  const keylessLocal = isKeylessLocalMediaUrl(baseUrl);
  if (!keys.length && !keylessLocal) {
    return fail('该平台没有可用的 API Key（Token 均已停用或未配置），无法生成');
  }
  const authKeys = keys.length ? keys : [''];
  const generationTimeoutMs = mediaGenerationTimeoutMs(keylessLocal);
  const localTimeoutReason = `本机生图模型响应超时（超过 ${Math.round(LOCAL_MEDIA_GENERATION_TIMEOUT_MS / 60_000)} 分钟）`;

  // 纯文生图模型不会读取参考图，按文字重画会与线稿/原图完全对不上。
  // 这里再做一次兜底校验：即使调用方绕过模型选项过滤，也不允许带参考图发起生成。
  if (
    imageList.length
    && !isLocalLlmMediaGateway(baseUrl)
    && isKnownTextOnlyImageModel(model)
    && !declaresReferenceImageCapability(mediaModelCapabilitiesJson(ctx.platformId, model))
  ) {
    return fail(
      `模型 ${model} 只支持文生图，会忽略参考图。为避免生成与输入图不符的结果，已停止本次生成；请改用支持参考图的图生图模型（如 nano-banana / nano-banana-pro / gpt-image-2）。`,
    );
  }

  // 家庭电脑 /local-llm 网关的 /images/edits 接受 JSON + base64 image，并支持 strength；
  // 使用 JSON 直发，避免 multipart 下 strength 字段在网关侧被忽略。
  if (imageList.length && isLocalLlmMediaGateway(baseUrl)) {
    const base64Images: string[] = [];
    for (const ref of imageList) {
      const dataUrl = await toFrameRef(ref);
      if (!dataUrl) return fail(`参考图不可读（支持 URL / base64 / 本机路径）：${String(ref).slice(0, 80)}`);
      const match = /^data:image\/[^;]+;base64,([\s\S]+)$/i.exec(dataUrl);
      if (!match) return fail('参考图必须是 PNG / JPEG / WebP 的 data URL');
      base64Images.push(match[1].replace(/\s+/g, ''));
    }
    if (!base64Images.length) return fail('本机图生图至少需要一张参考图');
    let lastErr = '';
    for (const key of authKeys) {
      let res: Response;
      try {
        res = await fetchWithTimeout(mediaImagesEndpoint(baseUrl, 'edits'), {
          method: 'POST',
          headers: {
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            prompt,
            n: 1,
            ...(size ? { size } : {}),
            ...(strength ? { strength } : {}),
            image: base64Images[0],
            ...(geometryPayload ? { geometry: geometryPayload } : {}),
          }),
        }, generationTimeoutMs);
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        lastErr = keylessLocal && /abort/i.test(message) ? localTimeoutReason : message;
        continue;
      }
      const text = await res.text();
      if (res.status === 429 || res.status === 401 || res.status === 403) {
        if (key) bumpAgensKeyFail(key);
        lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`;
        continue;
      }
      if (!res.ok) {
        return fail(`本机图生图请求失败 HTTP ${res.status}：${text.slice(0, 300)}`);
      }
      let j: any;
      try { j = JSON.parse(text); } catch { return fail('本机图生图响应不是合法 JSON'); }
      return await handleImageResult(j, model, prompt, conversationId, { allowLocalFileUrl: keylessLocal });
    }
    return fail(keys.length ? `所有本机网关 Key 均不可用（限频或无效）：${lastErr}` : (lastErr || '本机生图服务请求失败'));
  }

  // ★ 平台分派：百炼（DashScope）走原生端点；其余平台（agnes / 任意 OpenAI 兼容）走标准端点。
  //   实测：百炼 compatible-mode 下 /v1/images/generations 返回 404，必须走原生通道。
  //   标准通道零改动，agnes 免费生图不受影响。
  if (isDashscopePlatform(baseUrl)) {
    return await mediaGenerateImageDashscope(ctx, prompt, model, size, imageList, conversationId);
  }

  // 图生图/多图合成：带参考图时走 /v1/images/edits（multipart，端点透传；上游未开放时返回原始报错）
  if (imageList.length) {
    const blobs: { blob: Blob; name: string }[] = [];
    for (const ref of imageList) {
      const r = await toImageBlob(ref);
      if (!r) return fail(`参考图不可读（支持 URL / base64 / 本机路径）：${String(ref).slice(0, 80)}`);
      blobs.push(r);
    }
    let lastErr = '';
    for (const key of authKeys) {
      const fd = new FormData();
      fd.append('model', model);
      fd.append('prompt', size ? `${prompt}（目标尺寸 ${size}）` : prompt);
      if (size) fd.append('size', size);
      for (const b of blobs) fd.append('image', b.blob, b.name);
      let res: Response;
      try {
        res = await fetchWithTimeout(mediaImagesEndpoint(baseUrl, 'edits'), {
          method: 'POST',
          headers: key ? { Authorization: `Bearer ${key}` } : {},
          body: fd,
        }, generationTimeoutMs);
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        lastErr = keylessLocal && /abort/i.test(message) ? localTimeoutReason : message;
        continue;
      }
      const text = await res.text();
      if (res.status === 429 || res.status === 401 || res.status === 403) {
        if (key) bumpAgensKeyFail(key);
        lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`;
        continue;
      }
      if (!res.ok) return fail(`图生图请求失败 HTTP ${res.status}（平台编辑通道上游可能暂未开放）：${text.slice(0, 300)}`);
      let j: any;
      try { j = JSON.parse(text); } catch { return fail('图生图响应不是合法 JSON'); }
      return await handleImageResult(j, model, prompt, conversationId, { allowLocalFileUrl: keylessLocal });
    }
    return fail(keys.length ? `所有 agnes Key 均不可用（限频或无效）：${lastErr}` : (lastErr || '本地生图服务请求失败'));
  }

  let lastErr = '';
  for (const key of authKeys) {
    // 移动端优先请求内联 base64：产物 CDN 在部分移动网络直连超时，
    // b64 响应可让服务端直接写入交付目录，不依赖第二次网络下载。
    // 平台若不支持 response_format，400 时自动去掉该参数重试同一 Key。
    const responseFormats = process.env.MOBILE_MODE ? ['b64_json', ''] : [''];
    for (const responseFormat of responseFormats) {
      let res: Response;
      try {
        res = await fetchWithTimeout(mediaImagesEndpoint(baseUrl, 'generations'), {
          method: 'POST',
          headers: {
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model, prompt, n: 1,
            ...(size ? { size } : {}),
            ...(responseFormat ? { response_format: responseFormat } : {}),
          }),
        }, generationTimeoutMs);
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        lastErr = keylessLocal && /abort/i.test(message) ? localTimeoutReason : message;
        break;
      }
      const text = await res.text();
      if (res.status === 429 || res.status === 401 || res.status === 403) {
        if (key) bumpAgensKeyFail(key);
        lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`;
        break;
      }
      if (!res.ok) {
        if (responseFormat && res.status === 400) {
          lastErr = `HTTP 400（不支持 ${responseFormat}，已回退 URL 模式）: ${text.slice(0, 180)}`;
          continue;
        }
        return fail(`生图请求失败 HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      let j: any;
      try { j = JSON.parse(text); } catch { return fail('生图响应不是合法 JSON'); }
      return await handleImageResult(j, model, prompt, conversationId, { allowLocalFileUrl: keylessLocal });
    }
  }
  return fail(keys.length ? `所有 agnes Key 均不可用（限频或无效）：${lastErr}` : (lastErr || '本地生图服务请求失败'));
}

// ===== TTS（api_tts_speak）：模型层优先，系统语音兜底 =====
// 模型层走 OpenAI 兼容 POST /v1/audio/speech（二进制音频响应）；
// 系统层走 Windows SAPI / macOS say（离线可用）。双层失败才报错，错误信息带上各层原因。

function findPreferredTtsModel(userId?: string | null): { platformId: string; modelId: string } | null {
  try {
    const cond = userId ? 'AND (m.user_id = ? OR m.is_public = 1)' : '';
    const params: unknown[] = userId ? [userId] : [];
    const row = db.prepare(
      `SELECT m.model_id, p.id AS platform_id FROM model m JOIN platform p ON p.id = m.platform_id
        WHERE m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
          AND (m.type = 'audio' OR m.capabilities_json LIKE '%audio%' OR m.capabilities_json LIKE '%tts%' OR m.capabilities_json LIKE '%speech%') ${cond}
        ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at ASC
        LIMIT 1`,
    ).get(...params) as { model_id?: string; platform_id?: string } | undefined;
    return row?.model_id && row?.platform_id
      ? { platformId: row.platform_id, modelId: row.model_id }
      : null;
  } catch { return null; }
}

function hasConfiguredTtsModel(userId?: string | null): boolean {
  return !!findPreferredTtsModel(userId);
}

async function ttsViaModel(
  args: Record<string, unknown>,
  text: string,
  voice: string,
  userId?: string | null,
  conversationId?: string,
): Promise<{ ok: true; result: MpcToolExecutionResult } | { ok: false; error: string }> {
  const explicitModel = str(args, 'model').trim();
  const explicitPlatform = str(args, 'platformId').trim();
  const preferred = !explicitModel && !explicitPlatform ? findPreferredTtsModel(userId) : null;
  const model = explicitModel || preferred?.modelId || 'tts-1';
  const ctx = resolveMediaPlatform(
    preferred ? { ...args, platformId: preferred.platformId, model: preferred.modelId } : args,
    userId,
  );
  if (!ctx.ok) return { ok: false, error: ctx.error };
  if (!ctx.keys.length) return { ok: false, error: '未找到该平台的 API Key（Token 池为空），请先在模型平台里配置' };
  let lastErr = '';
  for (const key of ctx.keys) {
    let res: Response;
    try {
    res = await fetchWithTimeout(`${ctx.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      // speed：OpenAI 兼容语速参数（0.25~4.0）。直播的语速滑杆（-10~10）映射为 0.5~1.5 倍
      body: JSON.stringify({
        model, input: text, voice: voice || 'alloy', response_format: 'mp3',
        ...(Number(args.speed) > 0 ? { speed: Math.min(4, Math.max(0.25, Number(args.speed))) } : {}),
      }),
    }, 180000);
    } catch (e: unknown) {
      lastErr = e instanceof Error ? e.message : String(e);
      continue;
    }
    if (res.status === 429 || res.status === 401 || res.status === 403) {
      bumpAgensKeyFail(key);
      lastErr = `HTTP ${res.status}`;
      continue;
    }
    if (!res.ok) {
      lastErr = `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`;
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) { lastErr = '响应体为空'; continue; }
    const target = mediaTarget({ conversationId, kind: 'audios' });
    await mkdirAdapter(target.dir);
    const file = joinAnyPath(target.dir, `audio-${Date.now()}.mp3`);
    await writeAdapterBase64(file, buf.toString('base64'));
    return { ok: true, result: ok(JSON.stringify({
      ok: true, type: 'audio', engine: 'model', model, voice: voice || 'alloy',
      url: `${target.urlBase}/${basenameAnyPath(file)}`, file, bytes: buf.length,
    })) };
  }
  return { ok: false, error: lastErr || '未知错误' };
}

/**
 * 模型层 TTS 合成 —— 给非 LLM 工具链路（直播播报等）复用的干净出口（2026-11-01）。
 *
 * 为什么需要：视频配音（api_tts_speak）第一优先走模型层 /v1/audio/speech，音色自然；
 * 直播此前完全跳过这一层，直接从本地 8kHz 包 / 系统 SAPI 开始 —— 表现为「视频配音不僵硬、
 * 直播僵硬」。本包装把 ttsViaModel 的 MpcToolExecutionResult 拆成结构化返回，调用方
 * 不必解析 content[0].text。判定口径与视频链路同源（resolveMediaPlatform + token 池），
 * **同一语义只有一处实现**：仍由 ttsViaModel 承担全部合成逻辑。
 */
export async function modelTtsSpeak(input: {
  text: string
  voice?: string
  model?: string
  /** 语速倍率（1 = 原速，0.5~1.5 常用）；不传 = 平台默认 */
  speed?: number
  userId?: string | null
  conversationId?: string
}): Promise<
  | { ok: true; url: string; file: string; voice: string; model: string; bytes?: number }
  | { ok: false; error: string }
> {
  const r = await ttsViaModel(
    { ...(input.model ? { model: input.model } : {}), ...(input.speed ? { speed: input.speed } : {}) },
    input.text,
    input.voice || '',
    input.userId ?? null,
    input.conversationId,
  );
  if (!r.ok) return { ok: false, error: r.error };
  try {
    const d = JSON.parse(String(r.result?.content?.[0]?.text || '{}'));
    if (d?.ok && d?.url) {
      return {
        ok: true, url: String(d.url), file: String(d.file || ''),
        voice: String(d.voice || input.voice || ''), model: String(d.model || input.model || 'tts-1'),
        bytes: Number(d.bytes) || undefined,
      };
    }
    return { ok: false, error: String(d?.error || '模型层 TTS 返回异常') };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 列出可用音色：本地语音包（离线）+ Edge 在线 + 系统本地 + 模型层。 */
async function mediaTtsVoices(): Promise<MpcToolExecutionResult> {
  const out: Record<string, unknown> = { ok: true };
  const hostedSurface = isHostedNetworkProfile() || !!currentDeviceExecution();
  // 0) 本地语音包（离线多音色，装了才可用）
  if (hostedSurface) {
    out.local = {
      available: false,
      note: '网络版不读取 Web 后端宿主机的本地语音包；请在完整桌面本机使用本地语音包。',
    };
  } else try {
    const engine = resolveSherpaLib();
    const packs = await listTtsPacks();
    const installed = packs.filter((p) => p.installed);
    out.local = {
      available: installed.length > 0,
      engineAvailable: engine.available,
      ...(installed.length
        ? {
          models: installed.map((p) => ({ id: p.id, name: p.name, speakers: p.speakers, sampleRate: p.sampleRate })),
          note: '本地语音完全离线可用。传 voice: "local:<说话人编号>" 指定音色；传 character 会自动分配。',
        }
        : { note: '未安装语音包，可在 设置 → 语音包 中下载（约 31MB，174 个中文说话人）' }),
      ...(engine.available ? {} : { engineError: engine.error }),
    };
  } catch (e: unknown) {
    out.local = { available: false, error: e instanceof Error ? e.message : String(e) };
  }
  // 1) Edge 在线音色（中文普通话 8 个，男女齐全，质量高）
  try {
    const voices = await getEdgeVoices(true);
    const zh = voices.filter((v) => String(v.culture).startsWith('zh'));
    out.edge = {
      available: true,
      note: 'Edge 在线合成（免费、无需 Key、质量高于系统语音）。离线时会自动回落。',
      total: voices.length,
      zhVoices: zh.map((v) => ({ name: v.name, gender: v.gender, culture: v.culture })),
      zhCount: zh.length,
      zhMale: zh.filter((v) => v.gender === 'Male').length,
      zhFemale: zh.filter((v) => v.gender === 'Female').length,
    };
  } catch (e: unknown) {
    out.edge = { available: false, error: e instanceof Error ? e.message : String(e), note: 'Edge 不可用（可能是离线）时会自动使用系统语音' };
  }
  // 2) 系统本地音色（离线兜底）
  if (hostedSurface) {
    out.system = {
      available: false,
      note: '网络版不在 Web 后端枚举系统语音；系统语音仅在完整桌面本机可用。',
    };
  } else try {
    const sys = await listSystemVoices();
    if (sys === null) {
      out.system = { available: false, note: '当前平台无离线语音引擎（仅 Windows / macOS）' };
    } else {
      const cap = describeVoiceCapacity(sys, 3);
      out.system = { available: true, voices: sys, distinctVoices: cap.distinctVoices, capacityNote: cap.note };
    }
  } catch (e: unknown) {
    out.system = { available: false, error: e instanceof Error ? e.message : String(e) };
  }
  // 3) 模型层音色名
  out.model = {
    note: '模型层音色取决于所用平台；以下是 OpenAI 兼容 /v1/audio/speech 的常见音色名',
    voices: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
    hint: hasConfiguredTtsModel(null)
      ? '库中已配置 audio 型模型，传 model+platformId 即可走模型层'
      : '库中未配置 audio 型模型',
  };
  out.priority = 'api_tts_speak 选音色顺序：显式传 model/platformId 走模型层 → 已装语音包走本地（离线）→ Edge 在线 → 系统语音';
  out.tip = '多角色短剧：传 character（如"男主"/"女主"）即可自动按性别/编号分配不同音色，无需手查音色表。';
  return ok(JSON.stringify(out));
}

/**
 * 角色 → 音色映射缓存（进程内）。
 *
 * 为什么需要缓存：多角色短剧会为每个角色的每句台词分别调 api_tts_speak，
 * 每次调用都是独立进程级请求，若不缓存，同一角色会被分配到不同音色 ——
 * 表现为「同一角色声音忽男忽女」，而每次调用单看都成功、无从察觉。
 * 键用「会话 + 角色名」：不同会话的角色表互不干扰。
 */
const roleVoiceAssignments = new Map<string, Map<string, string>>();

function assignmentFor(conversationId: string | undefined, role: string): Map<string, string> {
  const key = conversationId || '__global__';
  let m = roleVoiceAssignments.get(key);
  if (!m) { m = new Map(); roleVoiceAssignments.set(key, m); }
  return m;
}

/** 解析本次要用的音色：显式 voice 优先；否则按角色自动分配并锁定。
 *  仅用于系统语音层 —— 系统音色名（如 Microsoft Huihui）对模型层无效。 */
async function resolveSpeakVoice(
  explicitVoice: string,
  character: string,
  conversationId: string | undefined,
): Promise<string> {
  if (explicitVoice) return explicitVoice;
  if (!character) return '';
  const assigned = assignmentFor(conversationId, character);
  // 已分配过直接复用（保证同角色同音色）
  const existing = assigned.get(character);
  if (existing) return existing;
  let voices: Array<{ name: string; culture: string }> = [];
  try {
    voices = (await listSystemVoices()) || [];
  } catch {
    // 枚举失败则退化为「不指定音色」，让引擎按默认语言自选（好过整体失败）
    return '';
  }
  const chosen = pickVoiceForRole(voices, character, assigned);
  return chosen || '';
}

/** 模型层音色：只在显式传 voice 时使用；否则让平台用自身默认音色。
 *  防止把系统音色名（Microsoft Huihui 等）误传给模型端点导致 400。 */
const MODEL_VOICE_WHITELIST = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];
function resolveModelVoice(args: Record<string, unknown>): string {
  const v = str(args, 'voice').trim();
  if (v && MODEL_VOICE_WHITELIST.includes(v.toLowerCase())) return v.toLowerCase();
  return '';
}

async function mediaSpeak(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const text = str(args, 'text').trim();
  if (!text) return fail('text 为必填项');
  if (text.length > 5000) return fail(`文本过长（${text.length} 字），请分段调用（单次 ≤ 5000 字）`);
  const character = str(args, 'character').trim();
  const rate = num(args, 'rate', 0);
  const errors: string[] = [];
  // 系统语音层的音色（只用于最后的兜底分支；Edge 层有自己的音色体系，不能混用）
  const explicitVoice = str(args, 'voice').trim();

  // 模型层：显式点名（model/platformId）或库里有 audio 型模型才尝试；失败自动回落系统层。
  // 注意用 resolveModelVoice（白名单）而非系统音色 —— 两者命名体系不同，混用会 400。
  const wantModel = !!str(args, 'model').trim() || !!str(args, 'platformId').trim() || hasConfiguredTtsModel(userId);
  if (wantModel) {
    const m = await ttsViaModel(args, text, resolveModelVoice(args), userId, conversationId);
    if (m.ok) return m.result;
    errors.push(`模型层：${m.error}`);
  } else {
    errors.push('模型层：未配置 audio 型模型（可传 model+platformId 点名启用）');
  }

  // 本地语音层（第三层，但排在 Edge 之前）：装了语音包就完全离线可用，音色上百。
  // 用户诉求是「离线也要多音色」，故本地模型优先于在线 Edge；
  // 未装语音包时这一步自然跳过（不报错），继续走 Edge。
  const target = mediaTarget({ conversationId, kind: 'audios' });
  await mkdirAdapter(target.dir);
  const hostedSurface = isHostedNetworkProfile() || !!currentDeviceExecution();
  if (!hostedSurface) {
    try {
      const localPack = await findInstalledLocalPack();
      if (localPack) {
        const speakerId = resolveLocalSpeaker(explicitVoice, character, conversationId);
        const { samples, sampleRate } = await localSpeak(text, {
          modelDir: localPack.dir,
          speakerId,
          speed: 1 + Math.max(-10, Math.min(10, rate)) / 10,
        });
        const file = joinAnyPath(target.dir, `audio-${Date.now()}.wav`);
        const wav = pcmToWav(samples, sampleRate);
        await writeAdapterBase64(file, Buffer.from(wav).toString('base64'));
        return ok(JSON.stringify({
          ok: true, type: 'audio', engine: 'local', voice: `local:${speakerId}`,
          model: localPack.id,
          ...(character ? { character } : {}),
          url: `${target.urlBase}/${basenameAnyPath(file)}`, file, bytes: wav.length,
        }));
      }
      errors.push('本地语音层：未安装语音包（可在 设置 → 语音包 下载）');
    } catch (e: unknown) {
      errors.push(`本地语音层：${e instanceof Error ? e.message : String(e)}`);
    }
  } else {
    errors.push('本地语音层：网络版未在 Web 后端加载本地语音包');
  }

  // Edge 层：免费在线合成，中文音色远多于系统语音（本机系统仅 3 个、Edge 有 8 个）。
  // 离线会失败 → 不中断，记下原因后回落系统语音，保证「至少有产出」。
  try {
    const voices = await getEdgeVoices();
    if (voices.length) {
      // 显式 voice 是 Edge 音色名时直用；否则按角色推断性别分配 Edge 音色
      const explicit = str(args, 'voice').trim();
      const wantGender = character ? inferRoleGender(character) : '';
      let edgeVoice = '';
      if (explicit && voices.some((v) => v.name === explicit)) {
        edgeVoice = explicit;
      } else if (character) {
        edgeVoice = pickEdgeVoiceForRole(voices, character, edgeAssignmentFor(conversationId), wantGender);
      } else {
        edgeVoice = defaultEdgeVoice(voices, wantGender);
      }
      if (edgeVoice) {
        const r = await edgeSpeak(text, { voice: edgeVoice, rate });
        const file = joinAnyPath(target.dir, `audio-${Date.now()}.mp3`);
        await writeAdapterBase64(file, r.buffer.toString('base64'));
        return ok(JSON.stringify({
          ok: true, type: 'audio', engine: 'edge', voice: edgeVoice,
          ...(character ? { character } : {}),
          url: `${target.urlBase}/${basenameAnyPath(file)}`, file, bytes: r.buffer.length,
        }));
      }
    }
    errors.push('Edge 层：未取得可用音色');
  } catch (e: unknown) {
    errors.push(`Edge 层：${e instanceof Error ? e.message : String(e)}`);
  }

  if (hostedSurface) {
    return fail(`网络版未在 Web 后端启动系统 TTS。${errors.slice(-2).join('；')}`);
  }

  // 系统层兜底（离线可用；不做声音克隆）
  try {
    const outFile = joinAnyPath(target.dir, `audio-${Date.now()}.wav`);
    // 系统层只认自家音色名：显式传的 Edge 音色名（zh-CN-*）在这里无效，交给角色分配/引擎默认
    const sysVoice = explicitVoice && !/^[a-z]{2}-[A-Z]{2}-/.test(explicitVoice)
      ? explicitVoice
      : await resolveSpeakVoice('', character, conversationId);
    const r = await systemSpeak(text, { voice: sysVoice || undefined, rate, outFile });
    if (r) {
      // 传了角色但本机音色不够时，把「声音会重复」讲明白 —— 否则用户以为多角色已生效
      let capacityNote: string | undefined;
      if (character) {
        try {
          const sys = (await listSystemVoices()) || [];
          const cap = describeVoiceCapacity(sys, assignmentFor(conversationId, character).size);
          if (!cap.adequate) capacityNote = cap.note;
        } catch { /* 容量评估失败不影响配音结果 */ }
      }
      return ok(JSON.stringify({
        ok: true, type: 'audio', engine: r.engine, voice: sysVoice || 'auto',
        ...(character ? { character } : {}),
        ...(capacityNote ? { capacityNote } : {}),
        url: `${target.urlBase}/${basenameAnyPath(r.file)}`, file: r.file, bytes: r.bytes,
      }));
    }
    errors.push('系统语音：当前系统无离线引擎（仅支持 Windows SAPI / macOS say）');
  } catch (e: unknown) {
    errors.push(`系统语音：${e instanceof Error ? e.message : String(e)}`);
  }
  return fail(errors.join('；'));
}

// ===== 网络素材获取（media_fetch）：把公开直链素材下载到本机 =====
//
// ★ 为什么必须单独做一条通路（用户明确诉求：「让大模型去下载公开的解压类视频」）：
//   在此之前模型**根本没有可用的下载路径**，所以表现为"不去下载"：
//   · `browser_download` 只挂在 pageAgent 上，且需要浏览器先导航到页面触发下载；
//   · `http_request` 的实现是 `await res.text()` —— 二进制会被按文本解码毁掉，存不下来。
//   本工具复用生图/生视频同一套 media-fetch（直连优先 → 本机代理隧道兜底），
//   把链接取成**本机文件**，返回 {type,file,url} 与其它媒体工具一致。
//
// ★ 落点必须让任务模式"认得出"，否则下载完素材还是"缺素材"：
//   category=deliverable（默认）→ 会话交付目录（带预览 URL，可点开看）；
//   category=source → 空间资源目录的 **00-source**（任务模式的素材约定位置，无 URL，
//   但方案里的「目录资源现状」能扫到，后续步骤就地取材）。

/** 下载体积上限（2GB）：防误填超大链接把磁盘打满；命中即明确报错，不静默截断 */
const MEDIA_FETCH_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * 清洗下载文件名 —— 落盘名必须过静态路由的 `isSafeMediaName`：
 * 禁路径分隔符 / `..` / 控制字符 / 前后空白。带 `..` 的名字会被 404 拒掉，
 * 表现为「下载成功但预览裂开」，所以这里一次性洗干净（而不是让下游容错）。
 */
function safeDownloadName(raw: string, fallbackExt: string): string {
  const base = path.basename(String(raw || '').trim()).replace(/[\\/]/g, '_');
  let cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  if (!cleaned || /^\.+$/.test(cleaned)) cleaned = '';
  if (!cleaned) return `fetched-${Date.now()}${fallbackExt}`;
  if (!/\.[a-z0-9]{2,5}$/i.test(cleaned)) cleaned += fallbackExt;
  return cleaned.slice(0, 150);
}

/** URL → 扩展名（路径带扩展就用它，否则按类型兜底） */
function extForFetch(url: string, fallbackExt: string): string {
  try {
    const p = new URL(url).pathname;
    const m = /\.(mp4|webm|mov|m4v|mkv|avi|flv|png|jpe?g|webp|gif|bmp)$/i.exec(p);
    if (m) return `.${m[1].toLowerCase().replace('jpeg', 'jpg')}`;
  } catch { /* 非法 URL 交给下载层报错 */ }
  return fallbackExt;
}

const ARTIFACT_SAVE_MAX_BYTES = 512 * 1024 * 1024;

function isUnsafeArtifactIp(raw: string): boolean {
  const ip = String(raw || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19));
  }
  if (isIP(ip) === 6) {
    if (ip === '::' || ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip)) return true;
    if (ip.startsWith('2001:db8:')) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mapped) return isUnsafeArtifactIp(mapped[1]);
  }
  return false;
}

async function assertSafeArtifactUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('url 不是合法地址'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('url 只支持 http/https');
  if (u.username || u.password) throw new Error('url 不能包含用户名或密码');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) {
    throw new Error('url 指向本机/内网地址，已拒绝');
  }
  const literal = isIP(host);
  const resolved = literal ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!resolved.length) throw new Error('url 域名无法解析');
  if (resolved.some((item) => isUnsafeArtifactIp(item.address))) {
    throw new Error('url 解析到私网/保留地址，已拒绝（防止 SSRF）');
  }
  return u;
}

function decodeArtifactData(raw: string): { buffer: Buffer; mimeType: string } {
  const s = String(raw || '').trim();
  if (!s) throw new Error('data 为空');
  const dataUrl = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(s);
  const payload = (dataUrl ? dataUrl[2] : s).replace(/\s+/g, '');
  if (!payload) throw new Error('base64 数据为空');
  if (!/^[A-Za-z0-9+/=_-]+$/.test(payload)) throw new Error('data 不是合法 base64');
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const buffer = Buffer.from(normalized, 'base64');
  if (!buffer.length) throw new Error('base64 解码结果为空');
  return { buffer, mimeType: dataUrl?.[1] || '' };
}

function artifactKind(fileName: string, mimeType: string): {
  targetKind: 'images' | 'videos' | 'audios' | 'files';
  type: 'image' | 'video' | 'audio' | 'file';
  fallbackExt: string;
} {
  const mime = mimeType.toLowerCase();
  const ext = path.extname(fileName).toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(ext)) {
    return { targetKind: 'images', type: 'image', fallbackExt: '.png' };
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi|flv)$/i.test(ext)) {
    return { targetKind: 'videos', type: 'video', fallbackExt: '.mp4' };
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|opus|wma)$/i.test(ext)) {
    return { targetKind: 'audios', type: 'audio', fallbackExt: '.mp3' };
  }
  return { targetKind: 'files', type: 'file', fallbackExt: '.bin' };
}

function artifactFallbackExt(fileName: string, url: string, mimeType: string, fallbackExt: string): string {
  const named = path.extname(fileName);
  if (named) return named;
  if (url) {
    try {
      const fromUrl = path.extname(new URL(url).pathname);
      if (/^\.[A-Za-z0-9]{2,5}$/.test(fromUrl)) return fromUrl;
    } catch { /* URL 已由前面的校验处理 */ }
  }
  const mime = mimeType.toLowerCase();
  if (mime === 'image/jpeg') return '.jpg';
  if (mime.startsWith('image/')) return `.${mime.slice(6).replace('svg+xml', 'svg')}`;
  if (mime === 'video/quicktime') return '.mov';
  if (mime.startsWith('video/')) return `.${mime.slice(6)}`;
  if (mime === 'audio/mpeg') return '.mp3';
  if (mime === 'audio/mp4') return '.m4a';
  if (mime.startsWith('audio/')) return `.${mime.slice(6)}`;
  if (mime === 'application/pdf') return '.pdf';
  return fallbackExt;
}

/**
 * 模型明确提供 URL 或 base64 数据流时，由程序保存到会话交付目录。
 * URL 输入只允许公网 http/https，防止模型被不可信网页内容诱导访问内网。
 */
async function artifactSave(
  args: Record<string, unknown>,
  conversationId?: string,
  userId?: string | null,
): Promise<MpcToolExecutionResult> {
  if (!conversationId) return fail('api_artifact_save 需要当前会话上下文，无法定位交付目录');
  const uid = String(userId || '').trim();
  if (!uid) return fail('api_artifact_save 需要当前用户上下文');
  const ownedConversation = db.prepare(
    'SELECT id FROM conversation WHERE id = ? AND user_id = ?',
  ).get(conversationId, uid);
  if (!ownedConversation) return fail('会话不存在或不属于当前用户');
  const rawName = str(args, 'file_name').trim();
  const url = str(args, 'url').trim();
  const data = str(args, 'data').trim();
  if (!rawName) return fail('file_name 为必填项');
  if (!!url === !!data) return fail('url 与 data 必须二选一，不能同时为空或同时填写');
  const maxBytes = Math.max(1, num(args, 'max_bytes', ARTIFACT_SAVE_MAX_BYTES));

  try {
    let buffer: Buffer;
    let mimeType = str(args, 'mime_type').trim();
    let sourceUrl = '';
    if (url) {
      const safe = await assertSafeArtifactUrl(url);
      sourceUrl = safe.toString();
      buffer = await downloadMediaBinary(sourceUrl, 180000, { retryAttempts: 3 });
    } else {
      const decoded = decodeArtifactData(data);
      buffer = decoded.buffer;
      if (!mimeType) mimeType = decoded.mimeType;
    }
    if (!buffer.length) return fail('数据流为空，未写入文件');
    if (buffer.length > maxBytes) {
      return fail(`文件过大（${formatBytes(buffer.length)}），超过上限 ${formatBytes(maxBytes)}`);
    }

    const kind = artifactKind(rawName, mimeType);
    const fallbackExt = artifactFallbackExt(rawName, sourceUrl, mimeType, kind.fallbackExt);
    const fileName = safeDownloadName(rawName, fallbackExt);
    const target = mediaTarget({ conversationId, kind: kind.targetKind });
    await mkdir(target.dir, { recursive: true });
    const file = joinAnyPath(target.dir, fileName);
    await writeFile(file, buffer);

    return ok(JSON.stringify({
      ok: true,
      type: kind.type,
      category: 'deliverable',
      name: fileName,
      file,
      bytes: buffer.length,
      mimeType: mimeType || undefined,
      url: `${target.urlBase}/${basenameAnyPath(file)}`,
      sourceUrl: sourceUrl || undefined,
    }));
  } catch (e: unknown) {
    return fail(`保存交付文件失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 跑一次 ffprobe，成功返回 stdout（用于探测流信息）。 */
function runFfprobe(bin: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; out: string }> {
  return runCmd(bin, args, { timeoutMs, maxBuffer: 4 * 1024 * 1024 }).then((r) => ({ ok: r.ok, out: r.stdout }));
}

/**
 * 探测视频**是否带音轨**，以及**视频时长**。
 *
 * ★ 为什么必须探测（而不是用 `-map 0:a:0?` 的可选映射糊过去）：
 *   可选映射在缺音轨时只是"不映射"，**输出就没有音轨** —— 而后续 concat 要求各段
 *   流布局一致，一段无音轨照样拼不上。所以需要明确知道"有没有"，再决定补不补静音。
 *   反过来同时 `-map 0:a:0?` 和 `-map <静音源>` 会产出**两条音轨**，同样是错的。
 * ★★★ 为什么还要探测**时长**（实测踩到，最隐蔽的一坑）：
 *   `anullsrc` 是**无限长**的音频源。若只靠 `-shortest` 收尾，在 ffmpeg 9.0 上对
 *   `-f lavfi` 输入**不生效** —— 命令不报错、不退出，产物一路膨胀（实测 13MB 仍在写）。
 *   正解是给静音源显式 `-t <视频时长>`，再让 `-shortest` 只做兜底。
 *   所以这里一次探测把「有无音轨 + 时长」都拿回来，避免多跑一次 ffprobe。
 */
export async function probeMedia(ffprobe: string, file: string): Promise<{ hasAudio: boolean; durationSec: number; width: number; height: number }> {
  // ffprobe 参数与解析都走 clip-render 的单一出口（此前本函数自持一份 JSON 解析 —— 与
  // 路由层的探测会漂移成两个口径：一个报时长、一个不报，UI 与模型算出的时间轴就对不上）
  const r = await runFfprobe(ffprobe, probeArgs(file), 30000);
  if (!r.ok) return { hasAudio: false, durationSec: 0, width: 0, height: 0 };
  return parseProbeJson(r.out);
}

// ===== 合成层（api_srt_generate / media_compose）：字幕与音视频混流 =====
// 设计取舍：不做剪辑台。分镜表每镜自带时长 → 时间轴是已知量，字幕纯计算生成（零 ASR），
// 合成只需 concat / 混音 / 烧字幕三种确定性操作。ffmpeg 经 ffmpeg-runtime 定位（随包 > PATH）。

/** 跑一次 ffmpeg，失败时把 stderr 尾部带出来（定位编码/参数问题只能靠它）。 */
function runFfmpeg(bin: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; stderr: string }> {
  return runCmd(bin, args, { timeoutMs, maxBuffer: 16 * 1024 * 1024 }).then((r) => ({
    ok: r.ok,
    stderr: r.ok ? '' : (r.stderr || r.error).slice(-1200),
  }));
}

/** 输入文件校验：一律要求本机已存在的绝对路径（相对路径在不同 cwd 下会静默错文件）。 */
function requireLocalFile(v: unknown, label: string): { ok: true; file: string } | { ok: false; error: string } {
  const s = String(v ?? '').trim();
  if (!s) return { ok: false, error: `${label} 必填` };
  if (!isAnyAbsolutePath(s)) return { ok: false, error: `${label} 需要本机绝对路径：${s}` };
  // 设备上下文的真实文件在壳上，服务器不能再用 existsSync 探测本机同名路径。
  // 交给壳端进程/文件桥在实际读写时校验；本地桌面保持原有早失败体验。
  if (currentDeviceExecution()?.capabilities.filesystem) return { ok: true, file: s };
  if (!existsSync(s)) return { ok: false, error: `${label} 文件不存在：${s}` };
  return { ok: true, file: s };
}

async function requireLocalFileOnSurface(
  v: unknown,
  label: string,
): Promise<{ ok: true; file: string } | { ok: false; error: string }> {
  const s = String(v ?? '').trim();
  if (!s) return { ok: false, error: `${label} 必填` };
  if (!isAnyAbsolutePath(s)) return { ok: false, error: `${label} 需要本机绝对路径：${s}` };
  if (!(await adapterFileExists(s))) return { ok: false, error: `${label} 文件不存在：${s}` };
  return { ok: true, file: s };
}

/** 合成层依赖 ffmpeg：缺失时给出「一键下载」引导（工具名+目录+下载源），而不是让用户自己猜。 */
function ffmpegMissingHint(st: { error: string; installDir: string; downloadUrl: string }): string {
  // 体积策略（P3b，用户拍板）：ffmpeg 约 100MB > 50MB 静默阈值 → 必须先问用户。
  // 提示里把**实测体积与阈值**一起给出，让「为什么这次要问我」是可解释的（而不是无来由的弹窗）。
  const policy = decideInstallPolicy(FFMPEG_ESTIMATED_BYTES);
  return [
    st.error,
    '',
    `处理方式：调用 media_install_ffmpeg 由我自动下载安装（${policy.reason}）` + (st.downloadUrl ? `（源：${st.downloadUrl}）` : '（当前平台无自动源）'),
    `或手动放入目录：${st.installDir}`,
    policy.decision === 'confirm' ? '请先向用户确认再下载。' : '',
  ].filter(Boolean).join('\n');
}

/** ffmpeg 静态构建包的实测体积（win32 essentials ≈ 100MB），用于体积策略判定 */
const FFMPEG_ESTIMATED_BYTES = 100 * 1024 * 1024;

async function mediaInstallFfmpeg(): Promise<MpcToolExecutionResult> {
  const before = await resolveFfmpeg();
  if (before.ok) {
    return ok(JSON.stringify({ ok: true, alreadyInstalled: true, source: before.source, dir: dirnameAnyPath(before.ffmpeg) }));
  }
  // 体积策略回执：让模型/用户看得到「这次为何要确认、阈值是多少、可怎么改」
  const policy = decideInstallPolicy(FFMPEG_ESTIMATED_BYTES);
  const r = await installFfmpeg((msg) => logger.info(`[ffmpeg] ${msg}`));
  if (!r.ok) return fail(`${r.message}${r.dir ? `\n可手动放入目录：${r.dir}` : ''}`);
  const after = await resolveFfmpeg();
  return ok(JSON.stringify({
    ok: true, installed: true, source: after.source,
    dir: r.dir, ffmpeg: after.ffmpeg, ffprobe: after.ffprobe,
    policy: { decision: policy.decision, estimatedBytes: policy.bytes, estimatedSize: policy.bytes ? formatBytes(policy.bytes) : null },
    note: '安装完成，媒体合成（media_compose）现在可用。',
  }));
}

// ===== 本地语音识别（whisper.cpp）：音频/视频 → 带时间轴的 SRT =====
// 与 api_srt_generate 的分工：那个是「按已有文本排版」（时间轴靠时长推算，零 ASR）；
// 本组补的正是它做不到的——从**语音**里识别出文字与时间轴。
// 用户拍板（2026-10-08）：本地 whisper.cpp，不上传云端（隐私/离线/无按量计费）。

/** whisper 二进制实测体积（win32 CPU 版 8MB），用于体积策略判定 */
const WHISPER_BIN_ESTIMATED_BYTES = 8 * 1024 * 1024;

/** 指定模型的体积（字节），用于体积策略（模型普遍 > 50MB 阈值 → 需先确认） */
function whisperModelBytes(model: string): number {
  const mb = WHISPER_MODELS[model]?.sizeMB ?? 466;
  return mb * 1024 * 1024;
}

/** whisper 缺失时给出「一键安装 + 手动放置 + 需代理」三条指引，不让用户自己猜。 */
function whisperMissingHint(st: { error: string; installDir: string; modelsDir: string }, model: string): string {
  const policy = decideInstallPolicy(whisperModelBytes(model));
  return [
    st.error,
    '',
    `处理方式：调用 whisper_install { what: "all", model: "${model}" } 由我自动下载。`,
    `或手动放入目录：二进制 → ${st.installDir}，模型 → ${st.modelsDir}`,
    policy.decision === 'confirm' ? `★ 模型约 ${WHISPER_MODELS[model]?.sizeMB ?? '?'}MB，请先向用户确认再下载。` : '',
  ].filter(Boolean).join('\n');
}

/** whisper_install：装二进制 / 模型（幂等；失败带补救指引）。 */
async function whisperInstall(args: Record<string, unknown>): Promise<MpcToolExecutionResult> {
  const whatRaw = str(args, 'what').trim() || 'cli';
  const what = (['cli', 'model', 'all'].includes(whatRaw) ? whatRaw : 'cli') as 'cli' | 'model' | 'all';
  const model = str(args, 'model').trim() || DEFAULT_WHISPER_MODEL;
  if (!WHISPER_MODELS[model]) {
    return fail(`未知模型 ${model}，可选：${Object.keys(WHISPER_MODELS).join(' / ')}`);
  }

  const before = await resolveWhisper(model);
  if (before.ok) {
    return ok(JSON.stringify({
      ok: true, alreadyInstalled: true, source: before.source,
      dir: before.installDir, bin: before.bin, model: before.model,
    }));
  }

  const policy = decideInstallPolicy(what === 'cli' ? WHISPER_BIN_ESTIMATED_BYTES : whisperModelBytes(model));
  const r = await installWhisper(what, model, (m) => logger.info(`[whisper] ${m}`));
  if (!r.ok) return fail(r.message);

  const after = await resolveWhisper(model);
  return ok(JSON.stringify({
    ok: true, installed: true, source: after.source,
    dir: after.installDir, bin: after.bin, model: after.model,
    policy: {
      decision: policy.decision,
      estimatedBytes: policy.bytes,
      estimatedSize: policy.bytes ? formatBytes(policy.bytes) : null,
    },
    note: '安装完成，media_asr_transcribe（本地语音转字幕）现在可用。',
  }));
}

/** media_asr_transcribe：音频/视频 → SRT（本地 whisper.cpp）。 */
async function mediaAsrTranscribe(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const inputRaw = str(args, 'input').trim();
  if (!inputRaw) return fail('input 必填（音频或视频文件路径）');
  const input = isAnyAbsolutePath(inputRaw)
    ? resolveAnyPath(inputRaw)
    : resolveAnyPath(inputRaw, currentDeviceExecution()?.workspaceDir || '');
  if (!(await adapterFileExists(input))) return fail(`input 文件不存在：${input}`);

  const model = str(args, 'model').trim() || DEFAULT_WHISPER_MODEL;
  if (!WHISPER_MODELS[model]) return fail(`未知模型 ${model}，可选：${Object.keys(WHISPER_MODELS).join(' / ')}`);
  const language = str(args, 'language').trim() || 'zh';
  const maxSeconds = typeof args.maxSeconds === 'number' && args.maxSeconds > 0 ? args.maxSeconds : 0;

  // 依赖分诊：先要 whisper + 模型，再要 ffmpeg（抽音轨）
  const wh = await resolveWhisper(model);
  if (!wh.ok) return fail(whisperMissingHint(wh, model));
  const ff = await resolveFfmpeg();
  if (!ff.ok) return fail(ffmpegMissingHint(ff));

  // 1) 抽音轨为 16kHz 单声道 WAV（whisper.cpp 要求；视频输入自动只取音轨）
  const wav = await ensureWav16k(input, ff.ffmpeg);
  if (!wav.ok) return fail(`音频准备失败：${wav.error || '未知错误'}`);

  // 2) 跑 whisper 产出 SRT（输出到临时前缀，成功后复制进交付目录）
  const workPrefix = joinAnyPath(dirnameAnyPath(wav.wav), 'out');
  const run = await runWhisperToSrt({
    bin: wh.bin, model: wh.model, wav: wav.wav, outPrefix: workPrefix,
    language, maxSeconds,
  });
  try {
    if (!run.ok) {
      return fail(
        `${run.error || 'whisper 执行失败'}`
        + `\n★ 若提示模型文件问题，用 whisper_install { what: "model", model: "${model}" } 重建；`
        + `若提示可执行文件问题，用 whisper_install { what: "cli" }。`,
      );
    }

    // 3) 落进交付目录并登记（返回结构对齐 api_srt_generate → media_compose 零改动）
    const target = mediaTarget({ conversationId, kind: 'files' });
    await mkdirAdapter(target.dir);
    const file = joinAnyPath(target.dir, `asr-${Date.now()}.srt`);
    const content = await readFile(run.srt, 'utf8');

    // ★ 空结果要明确报错而不是"成功返回空 SRT"（静默成功最坑：用户以为转写好了）
    const cues = content.split('\n\n').filter((b) => b.trim() && /\d{2}:\d{2}:\d{2}/.test(b)).length;
    if (cues === 0) {
      return fail(
        `未检测到可用语音内容（识别结果为空）。`
        + `\n可能原因：① 音频没有说话声（纯音乐/静音）；② 语言参数与实际不符（当前 language=${language}）；`
        + `③ 音频过短或采样异常。可换 model=medium 或确认音轨后重试。`,
      );
    }

    await writeAdapterText(file, content);
    return ok(JSON.stringify({
      ok: true, type: 'file', kind: 'srt',
      url: `${target.urlBase}/${basenameAnyPath(file)}`,
      file, segmentCount: cues, model: wh.modelName || model, language,
      // 如实告知：请求的档位与实际用的档位不一致时说明清楚（不假装用了请求的那档）
      ...(wh.modelName && wh.modelName !== model
        ? { modelFallback: `请求 ${model} 但本机未装，已自动改用 ${wh.modelName}（如需 ${model} 请用 whisper_install 下载）` }
        : {}),
      note: '可直接交给 media_compose 的 subtitle 操作烧进视频（与 api_srt_generate 产出同构）。',
    }));
  } finally {
    // 临时文件清理失败不该让整个调用失败（项目既有约定）
    await cleanupTempWorkDir(dirnameAnyPath(wav.wav));
  }
}

/** yt-dlp 安装引导（视频网站解析下载）。yt-dlp.exe 自包含、约 15MB，低于静默阈值。 */
async function mediaInstallYtdlp(): Promise<MpcToolExecutionResult> {
  const before = await resolveYtdlp();
  if (before.ok) {
    return ok(JSON.stringify({ ok: true, alreadyInstalled: true, source: before.source, dir: dirnameAnyPath(before.bin) }));
  }
  const r = await installYtdlp((msg) => logger.info(`[ytdlp] ${msg}`));
  if (!r.ok) return fail(`${r.message}${r.dir ? `\n可手动放入目录：${r.dir}` : ''}`);
  const after = await resolveYtdlp();
  return ok(JSON.stringify({
    ok: true, installed: true, source: after.source,
    dir: r.dir, bin: after.bin,
    note: '安装完成，视频网站解析下载（media_fetch 直接给页面链接）现在可用。',
  }));
}

/** 会话 → 所属空间的资源根目录（下载素材要落进空间的 00-source，而不是会话交付目录） */
function resolveConversationSpaceRoot(conversationId?: string): string | null {
  if (!conversationId) return null;
  try {
    const row = db
      .prepare('SELECT s.id, s.dir_path FROM conversation c JOIN space s ON s.id = c.space_id WHERE c.id = ?')
      .get(conversationId) as { id: string; dir_path: string | null } | undefined;
    if (!row) return null;
    return resolveSpaceResourceRoot({ id: row.id, dir_path: row.dir_path });
  } catch {
    return null;
  }
}

/**
 * 下载公开素材直链到本机（网络素材获取）。
 *
 * 走 services/media-fetch 的统一入口：直连优先，直连不通自动改走本机代理隧道 ——
 * 与生图/生视频产物落盘同一条通路，网络环境的差异在这一层被吸收。
 */

/** 粗略判断字节流是否像 HTML 页面（用于区分"直链文件"与"视频网站页面"） */
function looksLikeHtml(buf: Buffer): boolean {
  const head = buf.subarray(0, 512).toString('latin1').toLowerCase();
  const t = head.trimStart();
  return t.startsWith('<!doctype') || t.startsWith('<html') || head.includes('<head') || head.includes('<meta') || head.includes('<script');
}

async function mediaFetch(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const url = str(args, 'url').trim();
  if (!url) return fail('url 为必填项');
  if (!/^https?:\/\//i.test(url)) return fail(`url 必须是 http/https 直链或视频网站页面链接：${url.slice(0, 120)}`);

  const kind = str(args, 'kind').trim().toLowerCase() || 'video';
  if (!['video', 'image', 'audio', 'file'].includes(kind)) return fail('kind 必须是 video / image / audio / file 之一');
  const category = str(args, 'category').trim() === 'source' ? 'source' : 'deliverable';
  const fallbackExt = kind === 'image' ? '.png' : kind === 'audio' ? '.mp3' : kind === 'file' ? '.bin' : '.mp4';
  const rawMax = num(args, 'maxBytes', 0);
  const maxBytes = rawMax > 0 ? rawMax : MEDIA_FETCH_MAX_BYTES;

  const nameHint = str(args, 'name').trim();
  const prefixBase = safeDownloadName(nameHint || `${kind}-${Date.now()}`, fallbackExt); // 不含扩展名

  // 两种 category 都先定好落盘目录
  let dir: string;
  let urlBase = '';
  if (category === 'source') {
    const root = resolveConversationSpaceRoot(conversationId);
    if (!root) return fail('当前会话没有绑定空间，无法定位 00-source（可改用 category=deliverable）');
    dir = joinAnyPath(root, '00-source');
  } else {
    const target = mediaTarget({
      conversationId,
      kind: kind === 'image' ? 'images' : kind === 'audio' ? 'audios' : kind === 'file' ? 'files' : 'videos',
    });
    dir = target.dir;
    urlBase = target.urlBase;
  }
  await mkdir(dir, { recursive: true });
  const prefix = joinAnyPath(dir, prefixBase);

  // ① 先尝试直链下载（公开素材站 .mp4/.jpg 直链最稳）
  let buf: Buffer | null = null;
  try {
    buf = await downloadBinary(url);
  } catch {
    /* 直连失败 → 落到 yt-dlp 解析分支 */
  }

  if (buf && buf.length > 0 && !looksLikeHtml(buf)) {
    if (buf.length > maxBytes) {
      return fail(`文件过大（${formatBytes(buf.length)}），超过上限 ${formatBytes(maxBytes)}（可传更大的 maxBytes）`);
    }
    const fileName = `${prefixBase}${extForFetch(url, fallbackExt)}`;
    const file = joinAnyPath(dir, fileName);
    await writeFile(file, buf);
    return ok(JSON.stringify({
      ok: true, type: kind, category,
      file, name: fileName, bytes: buf.length, sourceUrl: url,
      ...(category === 'source'
        ? { note: '已存入本目录的 00-source（任务模式素材位置）。后续步骤直接用这个绝对路径读它。' }
        : { url: `${urlBase}/${basenameAnyPath(file)}` }),
    }));
  }

  // ② 直链失败或拿到的是网页 → 走 yt-dlp 解析下载（视频网站页面链接）
  let host = '';
  try { host = new URL(url).hostname; } catch { /* 非法 url 交给 yt-dlp 去报 */ }
  if (isYoutubeHost(host) && !youtubeEnabled()) {
    return fail(
      '当前仅支持国内视频站（B站 / 抖音 / 西瓜等）的页面链接解析下载。\n' +
      'YouTube 受反爬限制默认关闭：设置环境变量 YZ_YTDLP_YOUTUBE=1 并配置可用代理（YZ_YTDLP_PROXY 或 HTTPS_PROXY）后启用。',
    );
  }
  const yt = await ytdlpFetch(url, prefix, { timeoutMs: 600000 });
  if (!yt.ok || !yt.file) return fail(`视频解析下载失败：${yt.error || '未知错误'}`);

  // 下载后体积检查（yt-dlp 不进 Node 内存，但太大仍要拦）
  const st = await stat(yt.file);
  if (st.size > maxBytes) {
    await rm(yt.file, { force: true });
    return fail(`文件过大（${formatBytes(st.size)}），超过上限 ${formatBytes(maxBytes)}（可传更大的 maxBytes）`);
  }
  return ok(JSON.stringify({
    ok: true, type: kind, category,
    file: yt.file, name: basenameAnyPath(yt.file), bytes: st.size, sourceUrl: url,
    ...(category === 'source'
      ? { note: '已存入本目录的 00-source（由视频网站解析得到）。后续步骤直接用这个绝对路径读它。' }
      : { url: `${urlBase}/${basenameAnyPath(yt.file)}` }),
  }));
}

/**
 * 竖屏标准化：把任意来源的视频统一成同一规格，让后续拼接一定成功。
 *
 * ★ 为什么必须做（用户诉求「视频最后都是竖屏、分辨率一样、拼成长视频」）：
 *   media_compose 的 concat 走 `-c copy` 直拼，**要求各段编码参数完全一致**，
 *   不一致直接报错。网上下载的素材分辨率/帧率/编码各不相同 → 不做标准化就永远拼不上。
 * ★ 两个动作一次做完（分开做必然有一批片段漏做其中一步）：
 *   ① 画面 scale 到覆盖目标后**居中裁切**（`force_original_aspect_ratio=increase` + `crop`），
 *      横屏素材也不留黑边；② 音轨统一成 48k 立体声 AAC，**原本没有音轨的补静音** ——
 *      有片段缺音轨时 concat 同样会失败，这是最容易被漏掉的一环。
 */
async function mediaNormalize(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const ff = await resolveFfmpeg();
  if (!ff.ok) return fail(ffmpegMissingHint(ff));

  const raw = Array.isArray(args.videos) ? args.videos.map((v) => String(v)) : [];
  if (!raw.length) return fail('videos 必填且为非空数组（要标准化的视频绝对路径）');
  const files: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = requireLocalFile(raw[i], `videos[${i}]`);
    if (!c.ok) return fail(c.error);
    files.push(c.file);
  }

  const size = str(args, 'size').trim() || '1080x1920';
  if (!/^\d{2,5}x\d{2,5}$/.test(size)) return fail(`size 形如 1080x1920（宽x高）：${size}`);
  const fps = Math.min(Math.max(Number(args.fps) || 30, 1), 120);
  const [w, h] = size.split('x').map((n) => Number(n));

  const target = mediaTarget({ conversationId, kind: 'videos' });
  await mkdir(target.dir, { recursive: true });

  // 画面：按其**较短边**放大到覆盖目标框，再居中裁切 → 横竖屏都能填满且不变形
  const vf = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=${fps}`;
  const outBase = safeDownloadName(str(args, 'prefix').trim() || `norm-${Date.now()}`, '').replace(/\.[a-z0-9]+$/i, '');

  const outs: Array<{ file: string; url: string; bytes: number; source: string; hadAudio: boolean }> = [];
  const failures: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const src = files[i];
    const out = joinAnyPath(target.dir, `${outBase}-${String(i + 1).padStart(3, '0')}.mp4`);
    // 有音轨 → 只用原音轨；无音轨 → 只用静音源。二选一（同时映射会产出两条音轨）。
    const hadAudio = await probeMedia(ff.ffprobe, src);
    // ★★ 一旦出现任何 `-map`，ffmpeg 的**默认流选择就被禁用** —— 所以视频流必须显式映射，
    //    否则「有音轨」分支会产出**只有音频、没有画面**的文件（命令成功、不报错，实测踩到）。
    // 无音轨 → 用 anullsrc 补静音，**必须显式 -t <时长>**：anullsrc 是无限源，
    // 只靠 -shortest 在 ffmpeg 9.0 上不生效（不报错、不退出、产物一直膨胀）。
    const audioArgs = hadAudio.hasAudio
      ? ['-map', '0:v:0', '-map', '0:a:0']
      : [
          '-f', 'lavfi',
          ...(hadAudio.durationSec > 0 ? ['-t', String(hadAudio.durationSec)] : []),
          '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
          '-map', '0:v:0', '-map', '1:a:0',
        ];
    const r = await runFfmpeg(ff.ffmpeg, [
      '-y', '-i', src,
      // 画面标准化，音频统一 48k 立体声 AAC；缺音轨补等长静音（-shortest 兜底对齐）
      ...audioArgs,
      '-vf', vf,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2',
      '-shortest', '-movflags', '+faststart',
      out,
    ], 900000);
    if (!r.ok) { failures.push(`${basenameAnyPath(src)}：${r.stderr.slice(-300)}`); continue; }
    try {
      const st = await stat(out);
      outs.push({ file: out, url: `${target.urlBase}/${basenameAnyPath(out)}`, bytes: st.size, source: src, hadAudio: hadAudio.hasAudio });
    } catch (e: unknown) {
      failures.push(`${basenameAnyPath(src)}：产物读取失败 ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (!outs.length) return fail(`标准化全部失败：\n${failures.join('\n')}`);
  return ok(JSON.stringify({
    ok: failures.length === 0,
    type: 'video',
    normalized: outs.length,
    failed: failures.length,
    size, fps,
    files: outs.map((o) => ({ file: o.file, url: o.url, bytes: o.bytes, source: o.source, hadAudio: o.hadAudio })),
    ...(failures.length ? { failures } : {}),
    note: '各段已是同一规格，可直接用 media_compose op=concat 拼接（-c copy 直拼不会报参数不一致）。',
  }));
}

// ===== 剪辑工程（clip_project）：剪辑模式的工程文件 + 渲染出口 =====
// 设计：UI（ClipWorkbench 时间轴）与智能体共用同一份 .clipproj.json，
//       op 层是 services/clip-project.ts 的纯函数，渲染是 services/clip-render.ts 的唯一定义处。
//       本文件只负责：定位工程文件（磁盘）→ 读写 → 组装渲染输入（探时长/音轨）→ 执行 → 登记交付。

// 工程读写走 services/clip-store.ts 的**唯一出口**（与 routes/clip.ts 共用），
// 两条入口各自拼路径必然漂移 → 表现为「AI 改的工程 UI 看不到」且两边都不报错。
async function loadClipProject(conversationId?: string): Promise<ClipProject | null> {
  return readClipProjectOnSurface(conversationId);
}

async function saveClipProject(conversationId: string | undefined, project: ClipProject): Promise<string> {
  return writeClipProjectOnSurface(conversationId, project);
}

/** 环境变量只作为强制开关；>1 视频轨或 compound 已由 planClipRender 自动识别。 */
function planClipRenderForTool(input: Parameters<typeof planClipRender>[0]) {
  return planClipRender(input, process.env.CLIP_MULTITRACK === '1');
}

function projectHasRenderableVideo(project: ClipProject): boolean {
  if (project.clips.length) return true;
  const tracks = (project as { tracks?: Array<{ kind?: string; items?: Array<{ type?: string }> }> }).tracks;
  return !!tracks?.some((track) => track.kind === 'video'
    && track.items?.some((item) => item.type === 'clip' || item.type === 'compound'));
}

function collectClipSegments(project: ClipProject): ClipSegment[] {
  const out: ClipSegment[] = [];
  const seen = new Set<string>();
  const push = (segment: ClipSegment | undefined) => {
    if (!segment) return;
    const key = `${segment.id}|${segment.file}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(segment);
  };
  for (const segment of project.clips) push(segment);
  const visit = (p: { tracks?: Array<{ items?: Array<{ type?: string; segment?: ClipSegment; project?: unknown }> }> }) => {
    for (const track of p.tracks || []) {
      for (const item of track.items || []) {
        if (item.type === 'clip') push(item.segment);
        else if (item.type === 'compound' && item.project) visit(item.project as typeof p);
      }
    }
  };
  visit(project as Parameters<typeof visit>[0]);
  return out;
}

/** 探每段的真实时长与音轨：键同时挂 clip.id 与 file（调用方两种取值都要能用）。 */
async function probeClipSegments(
  ffprobe: string,
  project: ClipProject,
): Promise<{ durations: Record<string, number>; hasAudio: Record<string, boolean>; images: string[] }> {
  const durations: Record<string, number> = {};
  const hasAudio: Record<string, boolean> = {};
  const images: string[] = [];
  const probedFiles = new Map<string, { durationSec: number; hasAudio: boolean }>();
  const IMG = /\.(png|jpe?g|webp|gif|bmp)$/i;
  for (const seg of collectClipSegments(project)) {
    if (IMG.test(seg.file)) {
      if (!images.includes(seg.file)) images.push(seg.file);
      durations[seg.id] = 0;
      durations[seg.file] = 0;
      hasAudio[seg.id] = false;
      hasAudio[seg.file] = false;
      continue;
    }
    let info = probedFiles.get(seg.file);
    if (!info) {
      info = await probeMedia(ffprobe, seg.file);
      probedFiles.set(seg.file, info);
    }
    durations[seg.id] = info.durationSec;
    durations[seg.file] = info.durationSec;
    hasAudio[seg.id] = info.hasAudio;
    hasAudio[seg.file] = info.hasAudio;
  }
  return { durations, hasAudio, images };
}

export async function dramaProjectTool(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const op = str(args, 'op').trim().toLowerCase();
  const projectId = str(args, 'projectId').trim();
  try {
    if (op === 'get') {
      if (!projectId) return ok(JSON.stringify({ ok: true, projects: listDramaProjects(userId) }));
      const project = getDramaProject(userId, projectId);
      if (!project) return fail(`剧集项目不存在: ${projectId}`);
      return ok(JSON.stringify({ ok: true, project }));
    }
    if (op === 'save') {
      const project = args.project;
      if (!project || typeof project !== 'object' || Array.isArray(project)) return fail('save 需要 project 对象');
      return ok(JSON.stringify({ ok: true, project: upsertDramaProject(userId, project) }));
    }
    if (op === 'patch_shot') {
      const shotId = str(args, 'shotId').trim();
      const patch = args.patch;
      if (!projectId || !shotId) return fail('patch_shot 需要 projectId 与 shotId');
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail('patch_shot 需要 patch 对象');
      const project = patchDramaShot(userId, projectId, shotId, patch as Parameters<typeof patchDramaShot>[3]);
      return ok(JSON.stringify({ ok: true, project }));
    }
    if (op === 'record_output') {
      const output = args.output;
      if (!projectId) return fail('record_output 需要 projectId');
      if (!output || typeof output !== 'object' || Array.isArray(output)) return fail('record_output 需要 output 对象');
      const o = output as Record<string, unknown>;
      const kind = String(o.kind || '').trim().toLowerCase();
      if (!['image', 'video', 'audio', 'subtitle', 'final'].includes(kind)) {
        return fail('output.kind 必须是 image/video/audio/subtitle/final');
      }
      const project = recordDramaOutput(userId, {
        projectId,
        shotId: str(args, 'shotId').trim() || undefined,
        episodeId: str(args, 'episodeId').trim() || undefined,
        clipProjectId: conversationId,
        output: {
          id: String(o.id || `out-${Date.now()}`),
          kind: kind as 'image' | 'video' | 'audio' | 'subtitle' | 'final',
          file: String(o.file || ''),
          ...(o.url ? { url: String(o.url) } : {}),
          ...(o.model ? { model: String(o.model) } : {}),
          ...(o.note ? { note: String(o.note) } : {}),
          createdAt: Number(o.createdAt) || Date.now(),
        },
      });
      return ok(JSON.stringify({ ok: true, project }));
    }
    if (op === 'link_clip') {
      const episodeId = str(args, 'episodeId').trim();
      const clipProjectId = str(args, 'clipProjectId').trim() || String(conversationId || '').trim();
      if (!projectId || !episodeId) return fail('link_clip 需要 projectId 与 episodeId');
      const project = linkDramaEpisodeClip(userId, projectId, episodeId, clipProjectId);
      return ok(JSON.stringify({ ok: true, project }));
    }
    if (op === 'engine_status') {
      const requested = str(args, 'engine').trim().toLowerCase();
      const engines = requested
        ? [requested]
        : ['libtv', 'happywan', 'comfyui'];
      const out: Record<string, unknown> = {};
      for (const engine of engines) {
        if (engine === 'comfyui') {
          // 本地引擎：硬件体检 + ComfyUI 连接探测（不经 media-engine-gateway 的短剧引擎白名单）
          const machine = await inspectMachine();
          const tier = recommendTier(machine, 'image-i2v-wan13b');
          out[engine] = {
            engine: 'comfyui',
            ...(await probeComfyui()),
            hardware: { machine, tier, hint: formatHardwareHint(tier, machine) },
          };
          continue;
        }
        if (engine !== 'libtv' && engine !== 'happywan') {
          return fail('engine_status 的 engine 必须是 libtv / happywan / comfyui');
        }
        out[engine] = await probeMediaEngine(engine, userId);
      }
      return ok(JSON.stringify({ ok: true, engines: out }));
    }
    if (op === 'engine_models') {
      const engine = str(args, 'engine').trim().toLowerCase();
      if (engine === 'comfyui') {
        const probe = await probeComfyui();
        return ok(JSON.stringify({ ok: true, engine, models: probe.models || null, detail: probe.detail }));
      }
      if (engine !== 'libtv' && engine !== 'happywan') {
        return fail('engine_models 需要 engine=libtv / happywan / comfyui');
      }
      const models = await discoverMediaEngineModels(engine, userId, {
        available: args.available === true,
      });
      return ok(JSON.stringify({ ok: true, engine, models }));
    }
    if (op === 'image_process_models') {
      return ok(JSON.stringify({ ok: true, models: listDramaImageModels() }));
    }
    if (op === 'image_process') {
      if (!projectId) return fail('image_process 需要 projectId');
      const sourceFile = str(args, 'sourceFile').trim();
      const operation = str(args, 'operation').trim().toLowerCase();
      if (!sourceFile) return fail('image_process 需要 sourceFile');
      if (operation !== 'remove-background'
        && operation !== 'erase-region'
        && operation !== 'layer-separation'
        && operation !== 'ai-region-edit') {
        return fail('image_process 的 operation 必须是 remove-background / erase-region / layer-separation / ai-region-edit');
      }
      const regionRaw = args.region && typeof args.region === 'object'
        ? args.region as Record<string, unknown>
        : {};
      const region = Object.keys(regionRaw).length
        ? {
            x: Number(regionRaw.x),
            y: Number(regionRaw.y),
            width: Number(regionRaw.width),
            height: Number(regionRaw.height),
          }
        : undefined;
      const shotId = str(args, 'shotId').trim();
      const sourceReferenceId = str(args, 'sourceReferenceId').trim();
      const derivation = operation === 'ai-region-edit'
        ? await processDramaRegionEdit({
            userId,
            ...(shotId ? { shotId } : {}),
            sourceFile,
            ...(sourceReferenceId ? { sourceReferenceId } : {}),
            prompt: str(args, 'prompt').trim(),
            ...(region ? { region } : {}),
            ...(str(args, 'model').trim() ? { model: str(args, 'model').trim() } : {}),
            ...(str(args, 'platformId').trim() ? { platformId: str(args, 'platformId').trim() } : {}),
            ...(args.feather !== undefined && args.feather !== null && String(args.feather).trim() !== ''
              ? { feather: Number(args.feather) }
              : {}),
            rightsConfirmed: args.rightsConfirmed === true,
          }, (generationArgs) => mediaGenerateImage(generationArgs, userId, conversationId))
        : await processDramaImage({
            userId,
            ...(shotId ? { shotId } : {}),
            sourceFile,
            ...(sourceReferenceId ? { sourceReferenceId } : {}),
            operation: operation as DramaImageOperation,
            ...(str(args, 'modelId').trim() ? { modelId: str(args, 'modelId').trim() } : {}),
            ...(region ? { region } : {}),
            rightsConfirmed: args.rightsConfirmed === true,
          });
      const current = getDramaProject(userId, projectId);
      if (!current) return fail(`剧集项目不存在: ${projectId}`);
      current.imageDerivations = [...(current.imageDerivations || []), derivation];
      let reference: DramaMediaReference | undefined;
      const role = str(args, 'referenceRole').trim() as DramaReferenceRole;
      const allowedRoles: DramaReferenceRole[] = [
        'character-identity', 'character-outfit', 'character-action', 'scene',
        'prop', 'style', 'first-frame', 'last-frame', 'audio', 'video-motion',
      ];
      if (shotId && allowedRoles.includes(role)) {
        const shot = current.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
        const file = derivation.derivedFiles.find((item) => item.role === 'foreground')
          || derivation.derivedFiles.find((item) => item.role === 'edited')
          || derivation.derivedFiles.find((item) => item.role === 'cleaned')
          || derivation.derivedFiles.find((item) => item.role === 'background')
          || derivation.derivedFiles[0];
        if (shot && file) {
          reference = {
            id: `ref-${derivation.id}`,
            role,
            file: file.file,
            label: `${DRAMA_IMAGE_OPERATION_LABEL[derivation.operation]} · ${path.basename(sourceFile)}`,
            required: false,
            source: 'generated',
          };
          shot.references = [...(shot.references || []).filter((item) => item.id !== reference!.id), reference];
        }
      }
      const project = upsertDramaProject(userId, current);
      return ok(JSON.stringify({
        ok: true,
        derivation,
        ...(reference ? { reference } : {}),
        project,
      }));
    }
    if (op === 'video_generate') {
      if (!projectId) return fail('video_generate 需要 projectId');
      const shotId = str(args, 'shotId').trim();
      if (!shotId) return fail('video_generate 需要 shotId');
      const videoEngine = str(args, 'videoEngine').trim().toLowerCase();
      if (videoEngine && videoEngine !== 'cloud' && videoEngine !== 'comfyui') {
        return fail('video_generate 的 videoEngine 必须是 cloud / comfyui');
      }
      const optionalNumber = (key: string): number | undefined => {
        const raw = args[key];
        if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
        const value = Number(raw);
        return Number.isFinite(value) ? value : undefined;
      };
      const videoStrength = optionalNumber('videoStrength');
      const videoCfg = optionalNumber('videoCfg');
      const videoSteps = optionalNumber('videoSteps');
      const waitMinutes = optionalNumber('waitMinutes');
      const result = await generateDramaVideo({
        userId,
        ...(conversationId ? { conversationId } : {}),
        projectId,
        shotId,
        prompt: str(args, 'prompt').trim(),
        ...(videoEngine === 'cloud' || videoEngine === 'comfyui' ? { engine: videoEngine } : {}),
        ...(str(args, 'model').trim() ? { model: str(args, 'model').trim() } : {}),
        ...(str(args, 'platformId').trim() ? { platformId: str(args, 'platformId').trim() } : {}),
        ...(str(args, 'seconds').trim() ? { seconds: str(args, 'seconds').trim() } : {}),
        ...(str(args, 'size').trim() ? { size: str(args, 'size').trim() } : {}),
        ...(str(args, 'firstFrame').trim() ? { firstFrame: str(args, 'firstFrame').trim() } : {}),
        ...(str(args, 'lastFrame').trim() ? { lastFrame: str(args, 'lastFrame').trim() } : {}),
        ...(str(args, 'upgradeFromOutputId').trim()
          ? { upgradeFromOutputId: str(args, 'upgradeFromOutputId').trim() }
          : {}),
        ...(str(args, 'videoModel').trim() ? { videoModel: str(args, 'videoModel').trim() } : {}),
        ...(videoStrength !== undefined ? { videoStrength } : {}),
        ...(videoCfg !== undefined ? { videoCfg } : {}),
        ...(videoSteps !== undefined ? { videoSteps } : {}),
        ...(waitMinutes !== undefined ? { waitMinutes } : {}),
      }, (generationArgs) => mediaGenerateVideo(generationArgs, userId, conversationId));
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'canvas_build') {
      if (!projectId) return fail('canvas_build 需要 projectId');
      const brief = str(args, 'brief').trim();
      if (!brief) return fail('canvas_build 需要 brief（一句创意或镜头描述）');
      const current = getDramaProject(userId, projectId);
      if (!current) return fail(`剧集项目不存在: ${projectId}`);
      const providerRaw = str(args, 'provider').trim().toLowerCase();
      if (providerRaw && providerRaw !== 'api' && providerRaw !== 'external') {
        return fail('canvas_build 的 provider 必须是 api / external');
      }
      const shotId = str(args, 'shotId').trim() || current.selectedShotId;
      const creativeCanvas = buildDramaCanvasFromBrief({
        project: current,
        shotId,
        brief,
        ...(Array.isArray(args.skillIds)
          ? { skillIds: args.skillIds.map(String).filter(Boolean) }
          : {}),
        ...(providerRaw === 'api' || providerRaw === 'external' ? { provider: providerRaw } : {}),
        ...(str(args, 'draftSize').trim() ? { draftSize: str(args, 'draftSize').trim() } : {}),
        ...(str(args, 'finalSize').trim() ? { finalSize: str(args, 'finalSize').trim() } : {}),
      });
      current.creativeCanvas = creativeCanvas;
      current.updatedAt = Date.now();
      const project = upsertDramaProject(userId, current);
      return ok(JSON.stringify({ ok: true, canvas: creativeCanvas, project }));
    }
    // ===== 外部引擎渲染（LibTV 等）：幂等提交 / 状态推进 / 产物回写 / 验收 =====
    if (op === 'external_render_submit') {
      const shotId = str(args, 'shotId').trim();
      if (!projectId || !shotId) return fail('external_render_submit 需要 projectId 与 shotId');
      type SubmitInput = Parameters<typeof submitDramaExternalRender>[0];
      try {
        const result = submitDramaExternalRender({
          userId,
          projectId,
          shotId,
          ...(args.prompt ? { prompt: String(args.prompt) } : {}),
          ...(args.desiredMode ? { desiredMode: String(args.desiredMode) as SubmitInput['desiredMode'] } : {}),
          ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
          ...(args.contract && typeof args.contract === 'object'
            ? { contract: args.contract as SubmitInput['contract'] }
            : {}),
          ...(Array.isArray(args.references) ? { references: args.references as SubmitInput['references'] } : {}),
          ...(args.stillFile ? { stillFile: String(args.stillFile) } : {}),
          ...(args.size ? { size: String(args.size) } : {}),
          ...(args.language ? { language: String(args.language) } : {}),
          ...(args.externalProjectId ? { externalProjectId: String(args.externalProjectId) } : {}),
          ...(args.retryFailed === true ? { retryFailed: true } : {}),
          ...(Array.isArray(args.skillIds) ? { skillIds: args.skillIds.map(String).filter(Boolean) } : {}),
          ...(args.skillScope === 'once' || args.skillScope === 'project' || args.skillScope === 'session'
            ? { skillScope: args.skillScope }
            : {}),
        });
        return ok(JSON.stringify({ ok: true, ...result }));
      } catch (e) {
        // 生成前校验不通过：在本地阻止，并说明可删除项，绝不静默发起付费生成。
        if (e instanceof DramaExternalRenderBlockedError) {
          return fail(JSON.stringify({
            ok: false,
            blocked: true,
            message: e.message,
            issues: e.issues,
            removableReferenceIds: e.removableReferenceIds,
          }));
        }
        throw e;
      }
    }
    if (op === 'external_render_dispatch') {
      const shotId = str(args, 'shotId').trim();
      if (!projectId || !shotId) return fail('external_render_dispatch 需要 projectId 与 shotId');
      type DispatchInput = Parameters<typeof dispatchDramaExternalRender>[0];
      try {
        const engineRaw = str(args, 'engine').trim().toLowerCase();
        if (engineRaw && engineRaw !== 'libtv' && engineRaw !== 'happywan') {
          return fail('external_render_dispatch 的 engine 必须是 libtv / happywan');
        }
        const engine = engineRaw === 'libtv' || engineRaw === 'happywan' ? engineRaw : undefined;
        const result = await dispatchDramaExternalRender({
          userId,
          projectId,
          shotId,
          ...(engine ? { engine } : {}),
          ...(args.prompt ? { prompt: String(args.prompt) } : {}),
          ...(args.desiredMode ? { desiredMode: String(args.desiredMode) as DispatchInput['desiredMode'] } : {}),
          ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
          ...(args.contract && typeof args.contract === 'object'
            ? { contract: args.contract as DispatchInput['contract'] }
            : {}),
          ...(Array.isArray(args.references) ? { references: args.references as DispatchInput['references'] } : {}),
          ...(args.stillFile ? { stillFile: String(args.stillFile) } : {}),
          ...(args.size ? { size: String(args.size) } : {}),
          ...(args.language ? { language: String(args.language) } : {}),
          ...(args.externalProjectId ? { externalProjectId: String(args.externalProjectId) } : {}),
          ...(args.retryFailed === true ? { retryFailed: true } : {}),
          ...(Array.isArray(args.skillIds) ? { skillIds: args.skillIds.map(String).filter(Boolean) } : {}),
          ...(args.skillScope === 'once' || args.skillScope === 'project' || args.skillScope === 'session'
            ? { skillScope: args.skillScope }
            : {}),
        });
        return ok(JSON.stringify({ ok: true, ...result }));
      } catch (e) {
        if (e instanceof DramaExternalRenderBlockedError) {
          return fail(JSON.stringify({
            ok: false,
            blocked: true,
            message: e.message,
            issues: e.issues,
            removableReferenceIds: e.removableReferenceIds,
          }));
        }
        const rich = e as Error & {
          code?: string;
          outcomeUnknown?: boolean;
          traceId?: string;
          paywallUrl?: string;
          recovery?: unknown;
        };
        return fail(JSON.stringify({
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          ...(rich.code ? { code: rich.code } : {}),
          ...(rich.outcomeUnknown ? { outcomeUnknown: true } : {}),
          ...(rich.traceId ? { traceId: rich.traceId } : {}),
          ...(rich.paywallUrl ? { paywallUrl: rich.paywallUrl } : {}),
          ...(rich.recovery ? { recovery: rich.recovery } : {}),
        }));
      }
    }
    if (op === 'external_render_refresh') {
      if (!projectId) return fail('external_render_refresh 需要 projectId');
      const result = await refreshDramaExternalRenderTasks({
        userId,
        projectId,
        ...(args.shotId ? { shotId: String(args.shotId) } : {}),
        ...(args.taskId ? { taskId: String(args.taskId) } : {}),
      });
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'external_render_update') {
      const shotId = str(args, 'shotId').trim();
      const taskId = str(args, 'taskId').trim();
      const status = str(args, 'taskStatus').trim();
      if (!projectId || !shotId || !taskId || !status) {
        return fail('external_render_update 需要 projectId / shotId / taskId / taskStatus');
      }
      type UpdateInput = Parameters<typeof updateDramaExternalRenderTask>[0];
      const result = updateDramaExternalRenderTask({
        userId,
        projectId,
        shotId,
        taskId,
        status: status as UpdateInput['status'],
        ...(args.taskPatch && typeof args.taskPatch === 'object'
          ? { patch: args.taskPatch as UpdateInput['patch'] }
          : {}),
      });
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'external_render_complete') {
      const shotId = str(args, 'shotId').trim();
      const taskId = str(args, 'taskId').trim();
      const file = str(args, 'file').trim();
      if (!projectId || !shotId || !taskId || !file) {
        return fail('external_render_complete 需要 projectId / shotId / taskId / file');
      }
      const result = completeDramaExternalRender({
        userId,
        projectId,
        shotId,
        taskId,
        file,
        ...(args.url ? { url: String(args.url) } : {}),
        ...(args.note ? { note: String(args.note) } : {}),
      });
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'production_confirm') {
      if (!projectId) return fail('production_confirm 需要 projectId');
      type ConfirmInput = Parameters<typeof buildDramaExternalRenderConfirmPlan>[0];
      const plan = buildDramaExternalRenderConfirmPlan({
        userId,
        projectId,
        ...(args.scope ? { scope: String(args.scope) as ConfirmInput['scope'] } : {}),
        ...(args.shotId ? { shotId: String(args.shotId) } : {}),
        ...(args.episodeId ? { episodeId: String(args.episodeId) } : {}),
        ...(args.sceneId ? { sceneId: String(args.sceneId) } : {}),
        ...(args.contract && typeof args.contract === 'object'
          ? { contract: args.contract as ConfirmInput['contract'] }
          : {}),
        ...(Number.isFinite(Number(args.budgetRemainingCny))
          ? { budgetRemainingCny: Number(args.budgetRemainingCny) }
          : {}),
        ...(args.skill ? { skill: String(args.skill) } : {}),
        ...(Array.isArray(args.skillIds) ? { skillIds: args.skillIds.map(String).filter(Boolean) } : {}),
        ...(args.authorizationScope
          ? { authorizationScope: String(args.authorizationScope) as ConfirmInput['authorizationScope'] }
          : {}),
      });
      return ok(JSON.stringify({ ok: true, plan }));
    }
    if (op === 'review_evidence') {
      const shotId = str(args, 'shotId').trim();
      if (!projectId || !shotId) return fail('review_evidence 需要 projectId 与 shotId');
      type ReviewInput = Parameters<typeof reviewDramaShotEvidence>[0];
      const result = reviewDramaShotEvidence({
        userId,
        projectId,
        shotId,
        ...(Array.isArray(args.checklist) ? { checklist: args.checklist as ReviewInput['checklist'] } : {}),
        ...(args.reviewer ? { reviewer: String(args.reviewer) as ReviewInput['reviewer'] } : {}),
        ...(args.redoHint ? { redoHint: String(args.redoHint) } : {}),
      });
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'batch_plan') {
      if (!projectId) return fail('batch_plan 需要 projectId');
      const result = planDramaExternalRenderBatch({
        userId,
        projectId,
        ...(args.episodeId ? { episodeId: String(args.episodeId) } : {}),
        ...(Array.isArray(args.shotIds) ? { shotIds: args.shotIds.map(String) } : {}),
        ...(Array.isArray(args.approvedShotIds) ? { approvedShotIds: args.approvedShotIds.map(String) } : {}),
        ...(Number.isFinite(Number(args.budgetRemainingCny))
          ? { budgetRemainingCny: Number(args.budgetRemainingCny) }
          : {}),
      });
      return ok(JSON.stringify({ ok: true, ...result }));
    }
    if (op === 'cost_report') {
      if (!projectId) return fail('cost_report 需要 projectId');
      return ok(JSON.stringify({ ok: true, report: reportDramaExternalRenderCost({ userId, projectId }) }));
    }
    // ===== P2：项目受控同步 / 多模型对比 / 时间窗编辑 / 语言与 A/B 变体 / 批量队列 =====
    if (op === 'project_sync') {
      if (!projectId) return fail('project_sync 需要 projectId');
      const action = (str(args, 'action') || 'plan').trim().toLowerCase();
      if (action === 'record') {
        if (!Array.isArray(args.syncResults) || !args.syncResults.length) {
          return fail('project_sync action=record 需要 syncResults：[{ entityKey, externalRef?, revision }]');
        }
        type SyncResult = Parameters<typeof recordDramaProjectSync>[0]['results'][number];
        const result = recordDramaProjectSync({
          userId,
          projectId,
          ...(args.externalProjectId ? { externalProjectId: String(args.externalProjectId) } : {}),
          results: args.syncResults as SyncResult[],
        });
        return ok(JSON.stringify({ ok: true, state: result.state }));
      }
      const plan = planDramaProjectSync({
        userId,
        projectId,
        includeUnchanged: args.includeUnchanged === true,
      });
      return ok(JSON.stringify({ ok: true, ...plan, project: undefined }));
    }
    if (op === 'model_compare') {
      const action = (str(args, 'action') || 'plan').trim().toLowerCase();
      const shotId = str(args, 'shotId').trim();
      if (!projectId || !shotId) return fail('model_compare 需要 projectId 与 shotId');
      type Candidate = Parameters<typeof submitDramaModelComparison>[0]['candidates'][number];
      if (action === 'submit') {
        if (!Array.isArray(args.candidates) || args.candidates.length < 2) {
          return fail('model_compare action=submit 需要至少 2 个 candidates（运行时发现的模型契约）');
        }
        const result = submitDramaModelComparison({
          userId,
          projectId,
          shotId,
          candidates: args.candidates as Candidate[],
          ...(args.prompt ? { prompt: String(args.prompt) } : {}),
          ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
          ...(args.size ? { size: String(args.size) } : {}),
        });
        return ok(JSON.stringify({
          ok: true,
          groupId: result.groupId,
          submitted: result.submitted.map((item) => ({
            modelKey: item.modelKey,
            taskId: item.task.id,
            status: item.task.status,
            idempotencyKey: item.task.idempotencyKey,
            resumed: item.resumed,
          })),
          blocked: result.blocked,
        }));
      }
      if (action === 'report') {
        const groupId = str(args, 'groupId').trim();
        if (!groupId) return fail('model_compare action=report 需要 groupId');
        return ok(JSON.stringify({
          ok: true,
          ...reportDramaModelComparison({
            userId,
            projectId,
            shotId,
            groupId,
            ...(Array.isArray(args.modelKeys) ? { modelKeys: args.modelKeys.map(String) } : {}),
          }),
        }));
      }
      if (!Array.isArray(args.candidates) || !args.candidates.length) {
        return fail('model_compare action=plan 需要 candidates');
      }
      return ok(JSON.stringify({
        ok: true,
        plan: previewDramaModelComparison({
          userId,
          projectId,
          shotId,
          candidates: args.candidates as Candidate[],
          ...(args.prompt ? { prompt: String(args.prompt) } : {}),
          ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
        }),
      }));
    }
    if (op === 'shot_edit') {
      const action = (str(args, 'action') || 'plan').trim().toLowerCase();
      const shotId = str(args, 'shotId').trim();
      const kind = str(args, 'editKind').trim().toLowerCase();
      if (!projectId || !shotId || !kind) return fail('shot_edit 需要 projectId / shotId / editKind');
      if (!['timestamp-cut', 'partial-regenerate', 'dubbing', 'subtitle'].includes(kind)) {
        return fail('editKind 必须是 timestamp-cut / partial-regenerate / dubbing / subtitle');
      }
      const common = {
        userId,
        projectId,
        shotId,
        kind: kind as Parameters<typeof submitDramaShotEdit>[0]['kind'],
        startSec: Number(args.startSec) || 0,
        endSec: Number(args.endSec) || 0,
        ...(args.instruction ? { instruction: String(args.instruction) } : {}),
        ...(args.sourceTaskId ? { sourceTaskId: String(args.sourceTaskId) } : {}),
        ...(args.contract && typeof args.contract === 'object'
          ? { contract: args.contract as Parameters<typeof submitDramaShotEdit>[0]['contract'] }
          : {}),
      };
      if (action === 'plan') {
        return ok(JSON.stringify({ ok: true, plan: previewDramaShotEdit(common) }));
      }
      try {
        const result = submitDramaShotEdit(common);
        return ok(JSON.stringify({
          ok: true,
          plan: result.plan,
          taskId: result.task?.id,
          resumed: result.resumed,
          localOnly: !result.task,
          hint: result.task
            ? '任务已按窗口排队，用 external_render_update / external_render_complete 回写。'
            : '本地后期动作：用 clip_project 或 tts 生成对应音轨/字幕，再 record_output 回写，不要发起付费生成。',
        }));
      } catch (e) {
        if (e instanceof DramaExternalRenderBlockedError) {
          return fail(JSON.stringify({ ok: false, blocked: true, message: e.message, issues: e.issues }));
        }
        throw e;
      }
    }
    if (op === 'variant_matrix') {
      const action = (str(args, 'action') || 'plan').trim().toLowerCase();
      const shotId = str(args, 'shotId').trim();
      const mode = (str(args, 'variantMode') || 'language').trim().toLowerCase();
      if (!projectId || !shotId) return fail('variant_matrix 需要 projectId 与 shotId');
      if (mode !== 'language' && mode !== 'ab') return fail('variantMode 必须是 language 或 ab');
      const contractArg = args.contract && typeof args.contract === 'object'
        ? { contract: args.contract as Parameters<typeof submitDramaLanguageVariants>[0]['contract'] }
        : {};
      if (action === 'adopt') {
        const taskId = str(args, 'taskId').trim();
        if (!taskId) return fail('variant_matrix action=adopt 需要 taskId');
        const result = adoptDramaVariantOutput({ userId, projectId, shotId, taskId });
        return ok(JSON.stringify({ ok: true, output: result.output }));
      }
      if (action === 'plan') {
        return ok(JSON.stringify({
          ok: true,
          plan: previewDramaVariantMatrix({
            userId,
            projectId,
            shotId,
            mode: mode as 'language' | 'ab',
            ...(Array.isArray(args.languages) ? { languages: args.languages.map(String) } : {}),
            ...(args.baseLanguage ? { baseLanguage: String(args.baseLanguage) } : {}),
            ...(Array.isArray(args.axes) ? { axes: args.axes as Parameters<typeof submitDramaAbVariants>[0]['axes'] } : {}),
            ...contractArg,
            ...(args.prompt ? { prompt: String(args.prompt) } : {}),
            ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
          }),
        }));
      }
      const base = {
        userId,
        projectId,
        shotId,
        ...contractArg,
        ...(args.prompt ? { prompt: String(args.prompt) } : {}),
        ...(Number(args.durationSec) > 0 ? { durationSec: Number(args.durationSec) } : {}),
        ...(args.size ? { size: String(args.size) } : {}),
      };
      const result = mode === 'ab'
        ? submitDramaAbVariants({
          ...base,
          axes: (Array.isArray(args.axes) ? args.axes : []) as Parameters<typeof submitDramaAbVariants>[0]['axes'],
        })
        : submitDramaLanguageVariants({
          ...base,
          languages: (Array.isArray(args.languages) ? args.languages : []).map(String),
          ...(args.baseLanguage ? { baseLanguage: String(args.baseLanguage) } : {}),
        });
      return ok(JSON.stringify({
        ok: true,
        groupId: result.groupId,
        submitted: result.submitted.map((item) => ({
          label: item.label,
          language: item.language,
          taskId: item.task.id,
          status: item.task.status,
          idempotencyKey: item.task.idempotencyKey,
          resumed: item.resumed,
        })),
        skipped: result.skipped,
      }));
    }
    if (op === 'batch_queue') {
      const action = (str(args, 'action') || 'create').trim().toLowerCase();
      if (!projectId) return fail('batch_queue 需要 projectId');
      if (action === 'list') {
        return ok(JSON.stringify({ ok: true, queues: listDramaExternalRenderQueues({ userId, projectId }) }));
      }
      const queueId = str(args, 'queueId').trim();
      if (action === 'create') {
        const result = createDramaExternalRenderQueue({
          userId,
          projectId,
          ...(args.episodeId ? { episodeId: String(args.episodeId) } : {}),
          ...(Array.isArray(args.shotIds) ? { shotIds: args.shotIds.map(String) } : {}),
          ...(Array.isArray(args.approvedShotIds) ? { approvedShotIds: args.approvedShotIds.map(String) } : {}),
          ...(Number.isFinite(Number(args.budgetRemainingCny))
            ? { budgetRemainingCny: Number(args.budgetRemainingCny) }
            : {}),
          ...(args.authorizationScope
            ? { authorizationScope: String(args.authorizationScope) as 'trial-shot' | 'batch' }
            : {}),
        });
        return ok(JSON.stringify({
          ok: true,
          queue: result.queue,
          progress: dramaExternalBatchQueueProgress(result.queue),
        }));
      }
      if (!queueId) return fail('batch_queue 需要 queueId');
      if (action === 'retry') {
        const result = retryDramaExternalRenderQueue({ userId, projectId, queueId });
        return ok(JSON.stringify({
          ok: true,
          queue: result.queue,
          progress: result.progress,
          retriedShotIds: result.retriedShotIds,
          note: '重试项保留原幂等键：按 external_render_submit 逐个恢复，不新起付费任务。',
        }));
      }
      if (action === 'mark') {
        const shotId = str(args, 'shotId').trim();
        if (!shotId) return fail('batch_queue action=mark 需要 shotId');
        const result = markDramaExternalRenderQueueItem({
          userId,
          projectId,
          queueId,
          shotId,
          patch: {
            ...(args.itemStatus ? { status: String(args.itemStatus) as 'queued' } : {}),
            ...(args.taskId ? { taskId: String(args.taskId) } : {}),
            ...(args.itemError ? { error: String(args.itemError) } : {}),
            ...(args.itemReason ? { reason: String(args.itemReason) } : {}),
          },
        });
        return ok(JSON.stringify({ ok: true, queue: result.queue, progress: result.progress }));
      }
      return fail('batch_queue action 必须是 create / list / mark / retry');
    }
    return fail(
      'op 必须是 get / save / patch_shot / record_output / link_clip / external_render_submit / '
      + 'external_render_dispatch / external_render_refresh / engine_status / engine_models / '
      + 'image_process_models / image_process / video_generate / canvas_build / '
      + 'external_render_update / external_render_complete / production_confirm / review_evidence / '
      + 'batch_plan / cost_report / project_sync / model_compare / shot_edit / variant_matrix / batch_queue 之一',
    );
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export async function clipProjectTool(
  args: Record<string, unknown>,
  conversationId?: string,
  userId?: string | null,
): Promise<MpcToolExecutionResult> {
  const op = str(args, 'op').trim().toLowerCase();
  const snapshotOnly = args.summaryOnly === true;

  // 读：随时可读（不依赖 ffmpeg）
  if (op === 'get') {
    const cur = await loadClipProject(conversationId);
    if (!cur) {
      return ok(JSON.stringify({
        ok: true, exists: false,
        note: '当前会话还没有剪辑工程。用 op=create 建工程，再 add_clip 加素材。',
      }));
    }
    if (snapshotOnly) return ok(JSON.stringify({ ok: true, exists: true, project: summarizeProject(cur) }));
    return ok(JSON.stringify({ ok: true, exists: true, project: cur }));
  }

  const cur = await loadClipProject(conversationId);

  // 渲染：唯一需要 ffmpeg 的分支（先落盘工程，再渲染，保证失败也不丢编辑）
  if (op === 'render') {
    if (!cur) return fail('当前会话还没有剪辑工程（先 op=create + add_clip）');
    if (!projectHasRenderableVideo(cur)) return fail('工程里没有片段，无法渲染（先 add_clip）');
    const ff = await resolveFfmpeg();
    if (!ff.ok) return fail(ffmpegMissingHint(ff));

    const { durations, hasAudio, images } = await probeClipSegments(ff.ffprobe, cur);
    const target = mediaTarget({ conversationId, kind: 'videos' });
    await mkdirAdapter(target.dir);
    const nameArg = str(args, 'output').trim();
    const safeName = nameArg && /^[A-Za-z0-9._-]+$/.test(nameArg) ? nameArg : `clip-${Date.now()}.mp4`;
    const outFile = joinAnyPath(target.dir, safeName);
    const workDir = await makeTempWorkDir('clip-render');

    // BGM 文件校验：不存在就当没配（ne 明确告知，不静默）
    let bgmFile: string | undefined;
    let bgmNote = '';
    if (cur.bgm) {
      const c = await requireLocalFileOnSurface(cur.bgm.file, 'bgm.file');
      if (c.ok) bgmFile = c.file;
      else bgmNote = `（BGM 文件不可用已跳过：${c.error}）`;
    }

    // 导出质量档：只在本次导出生效（工程里也可设默认档）
    const qArg = String(args.quality ?? '').trim().toLowerCase();
    if (qArg && !['low', 'std', 'high'].includes(qArg)) {
      return fail(`quality 只能是 low / std / high：${qArg}`);
    }
    // P1-9 硬件编码：工程开了 auto 才探测（结果按 ffmpeg 路径缓存）；默认 CPU 不变
    const hw = cur.output.encoder === 'auto' ? await detectHwEncoder(ff.ffmpeg) : null;

    // ★ 智能抠像（P2-1）物质化：在进入 buildRenderPlan **之前**把带 matte 的段换成
    //   "背景已合成的临时成片"。无 matte 时返回同一个工程对象（渲染计划零变化）。
    //   失败即整次导出失败（绝不产出"看似成功但背景没换"的成片）。
    let renderProject = cur;
    let matteCleanup: (() => Promise<void>) | undefined;
    let matteUsed = 0;
    if (cur.clips.some((c) => c.matte)) {
      const mat = await materializeProjectMatte(cur, {
        ffmpeg: ff.ffmpeg, ffprobe: ff.ffprobe, durations,
      });
      if (!mat.ok) return fail(mat.error);
      renderProject = mat.project;
      matteCleanup = mat.cleanup;
      matteUsed = mat.materialized;
      // 派生段的文件变了：时长/音轨按派生段重挂（同 id，渲染计划按 id 取值）
      for (const seg of renderProject.clips) {
        const orig = cur.clips.find((c) => c.id === seg.id);
        if (orig && orig.file !== seg.file && seg.trimEnd != null) {
          durations[seg.id] = seg.trimEnd;
          hasAudio[seg.id] = hasAudio[orig.id] ?? hasAudio[orig.file] ?? false;
        }
      }
    }

    const planInput = {
      project: renderProject, durations, hasAudio, workDir, outFile,
      ...(bgmFile ? { bgmFile } : {}),
      imageFiles: images,
      fast: args.preview === true,
      compoundCacheDir: joinAnyPath(workDir, 'compounds'),
      hostFilesystemDisabled: !!currentDeviceExecution()?.capabilities.filesystem,
      ...(qArg ? { quality: qArg as 'low' | 'std' | 'high' } : {}),
      hwEncoder: hw,
    };
    let planned = planClipRenderForTool(planInput);
    if (!planned.ok) return fail(planned.error);
    let { steps, assets, totalDuration, cover } = planned.plan;
    let hwUsed = hw;

    try {
      // 落中间文本（concat 清单 / SRT / ASS）—— 纯函数层不写磁盘
      for (const a of assets) {
        await mkdirAdapter(dirnameAnyPath(a.file));
        await writeAdapterText(a.file, a.content);
      }
      let ran = await runRenderPlan(ff.ffmpeg, steps);
      // ★ 硬件编码失败（驱动/显存/不支持该像素格式）→ 自动回退 CPU 重跑一次。
      //   不这样做的话，用户开了"硬件加速"反而可能整条导出失败，体验比不开更差。
      if (!ran.ok && hw) {
        const retry = planClipRenderForTool({ ...planInput, hwEncoder: null });
        if (retry.ok) {
          planned = retry;
          ({ steps, assets, totalDuration, cover } = retry.plan);
          for (const a of assets) {
            await mkdirAdapter(dirnameAnyPath(a.file));
            await writeAdapterText(a.file, a.content);
          }
          ran = await runRenderPlan(ff.ffmpeg, steps);
          hwUsed = null;
        }
      }
      if (!ran.ok) {
        return fail(`渲染失败（${ran.failedLabel}）：\n${ran.stderr}\n提示：素材时长/规格异常时先用 api_media_normalize 统一规格。`);
      }
      // 封面：独立一条命令。★ 失败不算导出失败（成片已经好了），但要如实写进 note
      let coverFile: string | undefined;
      let coverNote = '';
      if (cover) {
        const cr = await runCmd(ff.ffmpeg, cover.args, { timeoutMs: 60000, maxBuffer: 4 * 1024 * 1024 });
        if (cr.ok) coverFile = cover.out;
        else coverNote = `（封面导出失败：${(cr.stderr || cr.error || '').slice(-200)}）`;
      }
      const st = await adapterFileStat(outFile);
      // 落工程（渲染成功与否，编辑都已保存）
      await saveClipProject(conversationId, cur);
      return ok(JSON.stringify({
        ok: true, type: 'video', engine: 'ffmpeg', source: ff.source,
        url: `${target.urlBase}/${basenameAnyPath(outFile)}`, file: outFile, bytes: st?.size || 0,
        duration: totalDuration,
        clips: cur.clips.length, texts: cur.texts.length,
        steps: steps.length,
        ...(coverFile ? { cover: coverFile } : {}),
        note: `成片已生成（${cur.clips.length} 段 / ${cur.texts.length} 条字幕 / ${totalDuration}s）${hwUsed ? `，硬件编码 ${hwUsed}` : ''}${matteUsed ? `，智能抠像 ${matteUsed} 段` : ''}${coverFile ? '，封面已导出' : ''}${coverNote}${bgmNote}`,
      }));
    } catch (e: unknown) {
      return fail(`渲染异常：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      // 临时目录清空失败不该让整个渲染报失败（老规矩：清理必须 try/catch）
      await cleanupTempWorkDir(workDir);
      try { await matteCleanup?.(); } catch { /* 抠像缓存清理失败不影响结果 */ }
    }
  }

  // 一键卡点：分析 BGM 节拍 → 按拍切开时间轴。需要 ffprobe 拿各段时长，所以不走 applyClipOp。
  if (op === 'beat_cut') {
    if (!cur) return fail('当前会话还没有剪辑工程（先 op=create + add_clip）');
    if (!cur.clips.length) return fail('工程里没有片段');
    const bgmFile = String(args.bgmFile ?? cur.bgm?.file ?? '').trim();
    if (!bgmFile) return fail('还没有 BGM —— 卡点要基于一首音乐，先 op=set_bgm');
    const c0 = await requireLocalFileOnSurface(bgmFile, 'bgmFile');
    if (!c0.ok) return fail(c0.error);

    const txType = String(args.beatTransition ?? '').trim();
    if (txType && !TRANSITIONS.some((t) => t.id === txType)) {
      return fail(`未知转场：${txType}（可选：${TRANSITIONS.map((t) => t.id).join(' / ')}）`);
    }

    const ff = await resolveFfmpeg();
    if (!ff.ok) return fail(ffmpegMissingHint(ff));
    const beat = await analyzeBeats(ff.ffmpeg, c0.file);
    if (!beat.ok) return fail(beat.error || '节拍分析失败');
    if (!beat.beats.length) {
      return fail('这段音乐节拍不明显（检出不到 6 个拍点）。硬凑出来的点比没有更糟 —— 换一首鼓点清晰的。');
    }

    const { durations } = await probeClipSegments(ff.ffprobe, cur);
    const plan = planBeatCut(cur, durations, {
      beatTimes: beat.beats,
      ...(args.everyNth == null ? {} : { everyNth: Number(args.everyNth) }),
      ...(args.minPiece == null ? {} : { minPieceSec: Number(args.minPiece) }),
      ...(txType
        ? { transition: { type: txType, duration: args.beatTransitionDuration == null ? 0.15 : Number(args.beatTransitionDuration) } }
        : {}),
    });
    if (!plan.cuts) return fail('没有可切的拍点（拍点都落在段边界附近，或每段都太短）。可以调小 everyNth 或换一首节奏更密的。');

    const next = { ...cur, clips: plan.clips, updatedAt: Date.now() };
    await saveClipProject(conversationId, next);
    return ok(JSON.stringify({
      ok: true,
      cuts: plan.cuts, skipped: plan.skipped, dropped: plan.dropped,
      bpm: beat.bpm, beats: beat.beats.length,
      note: `${plan.note}（BPM ${beat.bpm}，检出 ${beat.beats.length} 个拍点）`,
      project: summarizeProject(next),
    }));
  }

  // —— 配方（P1-11）：把一组 op 存成模板，一键套用 ——
  //
  // ★ 为什么在执行器层而不是 applyClipOp：配方存储是文件 IO。
  //   套用本身是纯函数（services/clip-recipes.ts 的 applyRecipe），这里只负责读文件、落工程。
  if (op === 'list_recipes') {
    const { recipes, errors } = await listAllRecipesOnSurface();
    return ok(JSON.stringify({
      ok: true,
      recipes: recipes.map((r) => ({
        id: r.id,
        name: r.name,
        desc: r.desc,
        builtin: !!r.builtin,
        steps: r.steps.length,
        params: (r.params || []).map((p) => ({
          key: p.key, label: p.label, type: p.type,
          ...(p.required ? { required: true } : {}),
          ...(p.default !== undefined ? { default: p.default } : {}),
          ...(p.desc ? { desc: p.desc } : {}),
        })),
      })),
      ...(errors.length ? { warnings: errors } : {}),
      note: `共 ${recipes.length} 个配方（内置 ${recipes.filter((r) => r.builtin).length} / 自建 ${recipes.filter((r) => !r.builtin).length}）`,
    }));
  }

  if (op === 'apply_recipe') {
    const id = String(args.recipe ?? '').trim();
    if (!id) return fail('apply_recipe 需要 recipe（配方 id，先用 op=list_recipes 看清单）');
    if (!cur) return fail('当前会话还没有剪辑工程（先 op=create + add_clip）');
    const recipe = await findRecipeOnSurface(id);
    if (!recipe) return fail(`找不到配方：${id}（用 op=list_recipes 查看可用 id）`);
    const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, unknown>;
    const applied = applyRecipe(cur, recipe, params);
    if (!applied.ok) return fail(applied.error);
    await saveClipProject(conversationId, applied.project);
    return ok(JSON.stringify({
      ok: true,
      recipe: recipe.id,
      note: `已套用「${recipe.name}」：${applied.notes.join('；')}`,
      project: summarizeProject(applied.project),
    }));
  }

  if (op === 'save_recipe') {
    const r = await saveCustomRecipeOnSurface({
      id: args.recipe ?? args.id,
      name: args.name,
      desc: args.description ?? args.desc,
      params: args.paramDefs,
      steps: args.steps,
    });
    if (!r.ok) return fail(r.error);
    return ok(JSON.stringify({
      ok: true,
      recipe: r.recipe,
      note: `配方「${r.recipe.name}」已保存（之后 op=apply_recipe recipe=${r.recipe.id} 一键套用）`,
    }));
  }

  if (op === 'delete_recipe') {
    const id = String(args.recipe ?? args.id ?? '').trim();
    if (!id) return fail('delete_recipe 需要 recipe（配方 id）');
    const r = await deleteCustomRecipeOnSurface(id);
    if (!r.ok) return fail(r.error);
    return ok(JSON.stringify({ ok: true, note: `配方 ${id} 已删除` }));
  }

  // —— 多机位编排（P2）：声音对齐 → 规划轮换 → 拍平成普通片段插进主轨 ——
  //
  // ★ 为什么是「扁平化」而不是多轨：主轨是顺序 clips 数组，多机位的产物本来就是
  //   多次切换后的普通剪辑。对齐与规划是纯函数（clip-multicam），这里只做 IO 串联。
  // ★ 对齐置信度低不中断（warnings 逐条返回），无音轨/过短才报错 —— 见服务层。
  if (op === 'add_multicam') {
    const files = (Array.isArray(args.files) ? args.files : [])
      .map((f) => String(f ?? '').trim())
      .filter(Boolean);
    if (files.length < 2) return fail('add_multicam 需要 files（≥2 个机位视频的本机绝对路径）');
    if (!cur) return fail('当前会话还没有剪辑工程（先 op=create）');

    const switchEverySec = args.switchEvery == null ? undefined : Number(args.switchEvery);
    if (switchEverySec != null && !Number.isFinite(switchEverySec)) return fail('switchEvery 必须是秒数');
    const durationSec = args.duration == null ? undefined : Number(args.duration);
    if (durationSec != null && !(durationSec > 0)) return fail('duration 必须是大于 0 的秒数');
    const startSec = args.start == null ? undefined : Number(args.start);
    if (startSec != null && !Number.isFinite(startSec)) return fail('start 必须是秒数（成片时间轴位置）');

    const ff = await resolveFfmpeg();
    if (!ff.ok) return fail(ffmpegMissingHint(ff));

    const align = await buildMulticamFromFiles(files, {
      ...(args.maxLagSec == null ? {} : { maxLagSec: Number(args.maxLagSec) }),
    });
    if (!align.ok) return fail(align.error);

    // 跟节拍（P2）：先用第 1 个机位的音频分析节拍 → 组内切点边界；
    // ★ 分析失败 / 有效切点不足 → **如实回退等间隔**，warnings 写明原因（附原文），不假装成功。
    const switchOnBeat = args.switchOnBeat === true;
    const warnings: string[] = [...align.warnings];
    let slotBoundariesSec: number[] | undefined;
    let beatDriven = false;
    let beatNote = '';
    if (switchOnBeat) {
      // 边界要相对组时长校验，所以先算一次几何（heads/组时长），再按边界重规划。
      const probe = planMulticamCuts({
        angles: align.angles,
        ...(switchEverySec != null ? { switchEverySec } : {}),
        ...(durationSec != null ? { durationSec } : {}),
      });
      if (!probe.ok) return fail(probe.error);
      const beat = await computeBeatBoundaries(ff.ffmpeg, align.angles[0].file, probe.headSec[0], probe.groupDurationSec);
      if (beat.ok) {
        slotBoundariesSec = beat.boundaries;
        beatDriven = true;
        warnings.push(...beat.warnings);
        beatNote = `切点跟节拍：${beat.boundaries.length + 1} 段（BPM ${beat.bpm || '未测出'}）`;
      } else {
        warnings.push(`切点跟节拍未生效，已回退等间隔：${beat.error}`);
        beatNote = '节拍不足/分析失败，已回退等间隔';
      }
    }

    const plan = planMulticamCuts({
      angles: align.angles,
      ...(switchEverySec != null ? { switchEverySec } : {}),
      ...(durationSec != null ? { durationSec } : {}),
      ...(slotBoundariesSec ? { slotBoundariesSec } : {}),
    });
    if (!plan.ok) return fail(plan.error);

    const built = buildMulticamSegments(cur, plan.cuts, (i) => `mc${Date.now().toString(36)}-${i + 1}`);
    if (!built.ok) return fail(built.error);

    // 插入位置需要现有各段的真实时长；追加到末尾则不必探测。
    let durations: Record<string, number> = {};
    if (startSec != null) {
      const probed = await probeClipSegments(ff.ffprobe, cur);
      durations = probed.durations;
    }
    const inserted = insertMulticamSegments(cur, built.segments, {
      ...(startSec != null ? { startSec } : {}),
      durations,
    });
    if (!inserted.ok) return fail(inserted.error);

    // ★ 写入组元数据：之后 UI 可按槽位点选机位并原地重建（不引入多轨）。
    //   filmStart = 实际插入位置；headsSec 用规划结果（d_i - min(d)）；
    //   clipIds 记录本次生成的片段，重建时要求它们仍连续存在。
    const group = makeMulticamGroup(inserted.project, {
      files: align.angles.map((a) => a.file),
      offsetsSec: align.offsetSec,
      headsSec: plan.headSec,
      filmStart: inserted.effectiveStartSec,
      groupDurationSec: plan.groupDurationSec,
      slotSec: plan.slotSec,
      cuts: plan.cuts,
      segments: built.segments,
      ...(slotBoundariesSec ? { slotBoundariesSec } : {}),
    });
    const nextProject: ClipProject = {
      ...inserted.project,
      multicamGroups: [...(cur.multicamGroups || []), group],
      updatedAt: Date.now(),
    };
    const withAngleTracks = syncMulticamAngleTracks(nextProject, group.id);
    await saveClipProject(conversationId, withAngleTracks);

    return ok(JSON.stringify({
      ok: true,
      groupId: group.id,
      angles: align.angles.length,
      offsetSec: align.offsetSec,
      segments: built.segments.length,
      groupDurationSec: plan.groupDurationSec,
      beatDriven,
      warnings: [...warnings, ...plan.warnings],
      note:
        `多机位已生成 ${built.segments.length} 段（${align.angles.length} 个机位，组时长 ${plan.groupDurationSec}s）：` +
        `${inserted.note}。${beatNote ? `${beatNote}。` : ''}已保留 ${align.angles.length} 条角度参考轨，可在「多机位」弹窗按槽位或全组切换机位。`,
    }));
  }

  // —— 文字转配音（P1-8）：合成 → 量时长 → 作为**定时音频层**落进工程 ——
  //
  // ★ 为什么不走 applyClipOp：合成要起 TTS 进程、量时长要 ffprobe，都是 IO；
  //   op 层保持纯函数。这里合成完再把结果当 add_audio 喂给纯函数层，落盘形态与手工加音频完全一致。
  // ★ "自动对齐时长"的两层意思：音频层 end = start + **实测时长**（不是字数估算）；
  //   start 缺省接在最后一条音频层之后，多句旁白连续调用自然首尾相接。
  if (op === 'add_tts') {
    const text = String(args.text ?? '').trim();
    if (!text) return fail('add_tts 需要 text（要读出来的台词/旁白）');
    if (!cur) return fail('当前会话还没有剪辑工程（先 op=create + add_clip）');
    const spoken = await mediaSpeak({ ...args, text }, userId, conversationId);
    if (spoken.isError) return spoken;
    let file = '';
    try {
      const payload = JSON.parse(spoken.content?.[0]?.text || '{}') as { file?: string };
      file = String(payload.file || '').trim();
    } catch { /* 下面统一报错 */ }
    if (!file) return fail('配音合成没有返回音频文件（可先用 api_tts_speak 单独试一次看具体报错）');

    const ff = await resolveFfmpeg();
    if (!ff.ok) return fail(ffmpegMissingHint(ff));
    const info = await probeMedia(ff.ffprobe, file);
    if (!(info.durationSec > 0.05)) return fail(`配音时长为 0（${file}），无法放进时间轴`);

    const start = args.start == null ? nextAudioSlot(cur) : Math.max(0, Number(args.start) || 0);
    const end = start + info.durationSec;
    const added = applyClipOp(cur, 'add_audio', {
      audios: [{
        file,
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        ...(args.volume == null ? {} : { volume: Number(args.volume) }),
        ...(args.fadeIn == null ? {} : { fadeIn: Number(args.fadeIn) }),
        ...(args.fadeOut == null ? {} : { fadeOut: Number(args.fadeOut) }),
      }],
    });
    if (!added.ok) return fail(added.error);

    // 可选：同时打一条**与配音等长**的字幕（省掉"先配音再猜时间轴"的来回）
    let next = added.project;
    if (args.subtitle === true) {
      const t = applyClipOp(next, 'add_text', {
        texts: [{
          text,
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          ...(typeof args.position === 'string' ? { position: args.position } : {}),
        }],
      });
      if (t.ok) next = t.project;
    }
    await saveClipProject(conversationId, next);
    return ok(JSON.stringify({
      ok: true,
      file,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      duration: Number(info.durationSec.toFixed(2)),
      note: `配音已放进时间轴 ${start.toFixed(2)}s~${end.toFixed(2)}s（时长 ${info.durationSec.toFixed(2)}s）`
        + (args.subtitle === true ? '，并加了一条同长字幕' : ''),
      project: summarizeProject(next),
    }));
  }

  // —— 3D LUT（P1-5）：文件必须在、且是 .cube ——
  // ★ 放到 op 之前校验：渲染时才炸的话，报错点离用户操作很远（"导出失败"里翻栈才能看到）。
  if (op === 'add_clip' || op === 'update_clip') {
    const lutFiles: string[] = [];
    if (Array.isArray(args.clips)) {
      for (const c of args.clips as Array<Record<string, unknown>>) {
        const lf = (c?.lut as Record<string, unknown> | undefined)?.file;
        if (lf) lutFiles.push(String(lf));
      }
    }
    const patchLut = (args.patch as Record<string, unknown> | undefined)?.lut as Record<string, unknown> | undefined;
    if (patchLut?.file) lutFiles.push(String(patchLut.file));
    for (const f of lutFiles) {
      if (!/\.cube$/i.test(f)) return fail(`LUT 必须是 .cube 文件：${f}`);
      if (!(await adapterFileExists(f))) return fail(`LUT 文件不存在：${f}（先确认路径，或让用户重新选择）`);
    }
  }

  // —— 贴纸库（P1-1）：条目里带 sticker 库 id 的先合成 PNG，再作为普通贴纸层落进工程 ——
  // ★ 只做"库 id → 本地 PNG"的解析；落层逻辑仍是纯函数 add_sticker（含用户导入的 file）。
  if (op === 'add_sticker') {
    const raw = (Array.isArray(args.stickers) ? args.stickers : [args]) as Array<Record<string, unknown>>;
    if (raw.some((x) => x && typeof x === 'object' && x.sticker)) {
      if (!cur) return fail('当前会话还没有剪辑工程（先 op=create 建工程）');
      const ff = await resolveFfmpeg();
      if (!ff.ok) return fail(ffmpegMissingHint(ff));
      const target = mediaTarget({ conversationId, kind: 'images' });
      await mkdirAdapter(target.dir);
      const resolved: Array<Record<string, unknown>> = [];
      for (let i = 0; i < raw.length; i++) {
        const item = raw[i] || {};
        const sid = String(item.sticker ?? '').trim();
        if (!sid) { resolved.push(item); continue; }
        const def = stickerById(sid);
        if (!def) return fail(`未知贴纸：${sid}（可选：${STICKER_LIBRARY.map((s) => s.id).join(' / ')}）`);
        const out = joinAnyPath(target.dir, `sticker-${def.id}-${Date.now()}-${i}.png`);
        const r = await runCmd(ff.ffmpeg, stickerArgs(def, out), { timeoutMs: 60000, maxBuffer: 4 * 1024 * 1024 });
        if (!r.ok) return fail(`贴纸生成失败（${sid}）：${(r.stderr || r.error || '').slice(-500)}`);
        resolved.push({ ...item, file: out });
      }
      args = { ...args, stickers: resolved };
    }
  }

  // 编辑层：一律走纯函数 applyClipOp
  const applied = applyClipOp(cur, op, args);
  if (!applied.ok) return fail(applied.error);
  const savedFile = await saveClipProject(conversationId, applied.project);
  return ok(JSON.stringify({
    ok: true,
    note: applied.note,
    projectFile: savedFile,
    project: summarizeProject(applied.project),
    all: applied.project,
  }));
}

// ===== 剪映剪辑（clip_jianying）：工程 → 剪映草稿 / 检测 / 打开 =====
// 与应用内剪辑并列的第二种模式：不在本应用渲染，而是把工程交给剪映继续剪。
// 只做「新建草稿」方向 —— 新版剪映保存的草稿可能是加密/非明文，读取/改写用户已有草稿不可靠。

/** 一次探齐 clips / overlays / 配音 / BGM 的时长与尺寸（草稿时间轴要微秒级）。失败按未知降级。 */
async function probeJianyingMedia(ffprobe: string, project: ClipProject): Promise<Record<string, JianyingMediaInfo>> {
  const files = new Set<string>();
  for (const c of project.clips) {
    files.add(c.file);
    if (c.audioFile) files.add(c.audioFile);
  }
  for (const o of project.overlays || []) files.add(o.file);
  if (project.bgm?.file) files.add(project.bgm.file);

  const out: Record<string, JianyingMediaInfo> = {};
  const filesArr = [...files];
  // 4 路并发：大工程几十段素材时，串行 ffprobe 会把导出拖到几十秒
  const CONC = 4;
  for (let i = 0; i < filesArr.length; i += CONC) {
    const batch = filesArr.slice(i, i + CONC);
    await Promise.all(batch.map(async (file) => {
      const check = await requireLocalFileOnSurface(file, '素材');
      if (!check.ok) { out[file] = {}; return; }
      try {
        const info = await probeMedia(ffprobe, check.file);
        out[file] = {
          ...(info.durationSec > 0 ? { durationSec: info.durationSec } : {}),
          ...(info.width > 0 ? { width: info.width } : {}),
          ...(info.height > 0 ? { height: info.height } : {}),
          hasAudio: info.hasAudio,
        };
      } catch {
        out[file] = {};
      }
    }));
  }
  return out;
}

async function clipJianyingTool(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const op = (str(args, 'op').trim().toLowerCase() || 'detect');

  if (op === 'detect') {
    const info = await detectJianying();
    const drafts = info.draftRoot ? listJianyingDrafts(info.draftRoot, 10) : [];
    return ok(JSON.stringify({ ok: true, ...info, draftCount: drafts.length, drafts }));
  }

  if (op === 'list') {
    const info = await detectJianying();
    const root = str(args, 'draftRoot').trim() || info.draftRoot || '';
    if (!root) return fail(`没有草稿目录：${info.note} 也可以用 draftRoot 显式指定。`);
    const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
    const drafts = listJianyingDrafts(root, limit);
    return ok(JSON.stringify({
      ok: true, draftRoot: root, count: drafts.length, drafts,
      note: drafts.length ? '' : '该目录下还没有剪映草稿',
    }));
  }

  if (op === 'open') {
    // ★ 安全边界：只允许启动自己检测到的剪映，不接受模型传入的可执行文件路径
    //   （否则 `open` 会变成一条绕过 exec 审批的任意进程启动通道）。
    if (str(args, 'exe').trim()) {
      return fail('open 不接受自定义 exe：只启动本机检测到的剪映。没检测到就请用户手动打开剪映。');
    }
    const info = await detectJianying();
    if (!info.installed || !info.exe) return fail(`没有找到剪映可执行文件。${info.note}`);
    const r = await openJianying(info.exe);
    return r.ok
      ? ok(JSON.stringify({
        ok: true, exe: info.exe,
        note: '剪映已启动。它不会自动打开某一份草稿 —— 请在草稿列表点刚生成的那一条（按修改时间排在最前）。',
      }))
      : fail(`启动剪映失败：${r.error}`);
  }

  if (op === 'find_export') {
    const sinceMinutes = Math.max(1, Math.min(24 * 60, Number(args.sinceMinutes) || 120));
    const hint = str(args, 'nameHint').trim();
    const all = findRecentJianyingExports({
      sinceMinutes,
      limit: Math.max(1, Math.min(100, Number(args.limit) || 20)),
    });
    const matched = hint ? all.filter((f) => f.name.includes(hint) || dirnameAnyPath(f.file).includes(hint)) : all;
    const files = matched.length ? matched : all;
    return ok(JSON.stringify({
      ok: true,
      count: files.length,
      files,
      ...(hint ? { matchedByHint: matched.length > 0 } : {}),
      note: files.length
        ? (hint && !matched.length
          ? `没有文件名匹配「${hint}」的新文件，下面是最近的导出候选（剪映可能改了文件名）。`
          : '找到最近的导出文件，可直接交给发布链路。')
        : '没有找到最近的导出文件：确认剪映里已完成导出，或调大 sinceMinutes。',
    }));
  }

  if (op !== 'export') return fail(`未知 op：${op}（detect / export / find_export / list / open）`);

  const project = await loadClipProject(conversationId);
  if (!project) return fail('当前会话还没有剪辑工程（先 clip_project op=create + add_clip；只看剪映用 op=detect）');
  if (!project.clips.length) return fail('工程里没有片段，无法导出剪映草稿（先 clip_project op=add_clip）');

  const info = await detectJianying();
  const draftRoot = str(args, 'draftRoot').trim() || info.draftRoot || '';
  if (!draftRoot) return fail(`找不到剪映草稿目录：${info.note} 也可以用 draftRoot 显式指定。`);

  // 草稿需要每段素材的真实时长；探测口径与应用内渲染一致（resolveFfmpeg + probeMedia）
  const ff = await resolveFfmpeg();
  if (!ff.ok) return fail(ffmpegMissingHint(ff));
  const media = await probeJianyingMedia(ff.ffprobe, project);

  try {
    const name = str(args, 'name').trim();
    const exported = await exportClipProjectToJianyingDraft({
      project,
      draftRoot,
      ...(name ? { name } : {}),
      media,
    });
    let opened = false;
    let openNote = '';
    if (args.open === true) {
      if (!info.installed || !info.exe) {
        openNote = '（本机没检测到剪映，草稿已生成但未启动）';
      } else {
        const r = await openJianying(info.exe);
        opened = r.ok;
        openNote = r.ok ? '，剪映已启动' : `（启动剪映失败：${r.error}）`;
      }
    }
    return ok(JSON.stringify({
      ok: true,
      mode: 'jianying',
      draftDir: exported.draftDir,
      draftName: exported.draftName,
      draftRoot,
      files: { content: exported.contentFile, meta: exported.metaFile },
      stats: exported.stats,
      warnings: exported.warnings,
      opened,
      note: `剪映草稿已生成：${exported.draftName}（${exported.stats.durationSec.toFixed(1)}s / `
        + `${exported.stats.clips} 段视频 + ${exported.stats.images} 张图片 / ${exported.stats.texts} 条字幕 / `
        + `${exported.stats.audios} 条音频）${openNote}。`
        + `打开剪映 → 草稿箱点「${exported.draftName}」继续剪；导出的成片不影响应用内工程。`
        + (exported.warnings.length ? ` 未迁移项：${exported.warnings.join('；')}` : ''),
    }));
  } catch (e) {
    return fail(`导出剪映草稿失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

async function mediaSrtGenerate(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const raw = args.cues;
  if (!Array.isArray(raw) || raw.length === 0) return fail('cues 必填且为非空数组');
  const cues: SrtCue[] = raw.map((c) => {
    const o = (c || {}) as Record<string, unknown>;
    return {
      text: String(o.text ?? ''),
      duration: typeof o.duration === 'number' ? o.duration : undefined,
      start: typeof o.start === 'number' ? o.start : undefined,
      end: typeof o.end === 'number' ? o.end : undefined,
    };
  });
  const built = buildSrt(cues);
  if (!built.ok) return fail(built.error);
  try {
    const target = mediaTarget({ conversationId, kind: 'files' });
    await mkdirAdapter(target.dir);
    const file = joinAnyPath(target.dir, `subtitle-${Date.now()}.srt`);
    // SRT 播放器普遍按 UTF-8 解析；显式写 UTF-8（Windows 默认编码会导致中文乱码）
    await writeAdapterText(file, built.srt);
    return ok(JSON.stringify({
      ok: true, type: 'file', kind: 'srt', cues: built.count,
      url: `${target.urlBase}/${basenameAnyPath(file)}`, file,
    }));
  } catch (e: unknown) {
    return fail(`字幕落盘失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * 歌声合成运行时安装器（DiffSinger ONNX）。
 * action=install（默认）/ status / import（手动导入 model.zip）。
 */
async function mediaInstallSinging(
  args: Record<string, unknown>,
): Promise<MpcToolExecutionResult> {
  const action = String(args.action || 'install').trim();
  if (action === 'status') {
    return ok(JSON.stringify({ ok: true, ...(await singingStatus()) }));
  }
  if (action === 'import') {
    const zip = String(args.zipPath || '').trim();
    if (!zip) return fail('action=import 时必须提供 zipPath（本地 model.zip 路径）');
    const r = await importModelZip(zip);
    return ok(JSON.stringify(r));
  }
  if (action !== 'install') return fail('action 只能是 install / status / import');
  const r = await installSingingRuntime();
  return ok(JSON.stringify(r));
}

async function mediaComposeMusic(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const melodyRaw = Array.isArray(args.melody) ? args.melody : [];
  const melody = melodyRaw.map((m) => {
    const o = (m || {}) as Record<string, unknown>;
    return {
      start: Number(o.start),
      len: Number(o.len),
      pitch: o.pitch as string | number,
    };
  }).filter((m) => Number.isFinite(m.start) && Number.isFinite(m.len));

  const lyricsRaw = Array.isArray(args.lyrics) ? args.lyrics : [];
  const lyrics = lyricsRaw.map((l) => {
    const o = (l || {}) as Record<string, unknown>;
    return {
      text: String(o.text ?? ''),
      py: String(o.py ?? ''),
      start: Number(o.start),
      len: Number(o.len),
      pitch: o.pitch as string | number,
    };
  }).filter((l) => Number.isFinite(l.start) && Number.isFinite(l.len));

  const spec = {
    title: typeof args.title === 'string' ? args.title : undefined,
    bpm: Number.isFinite(Number(args.bpm)) ? Number(args.bpm) : undefined,
    beatsPerBar: Number.isFinite(Number(args.beatsPerBar)) ? Number(args.beatsPerBar) : undefined,
    bars: Number.isFinite(Number(args.bars)) ? Number(args.bars) : undefined,
    style: typeof args.style === 'string' ? (args.style as never) : undefined,
    chords: Array.isArray(args.chords) ? args.chords.map((c) => String(c)) : undefined,
    drums: typeof args.drums === 'string' ? (args.drums as never) : undefined,
    melody: melody.length ? melody : undefined,
    lyrics: lyrics.length ? lyrics : undefined,
    instruments: args.instruments && typeof args.instruments === 'object' ? args.instruments : undefined,
    seed: Number.isFinite(Number(args.seed)) ? Number(args.seed) : undefined,
  };

  // ffmpeg 只用于 wav→m4a；不可用时 composeMusic 会降级交付 wav
  let ffmpeg = '';
  try {
    const ff = await resolveFfmpeg();
    if (ff.ok) ffmpeg = ff.ffmpeg;
  } catch { /* 解析失败按不可用处理（降级 wav） */ }

  const target = mediaTarget({ conversationId, kind: 'audios' });
  const out = await composeMusic({ spec, dir: target.dir, ffmpeg, baseName: spec.title, vocalVoice: typeof args.vocalVoice === 'string' ? args.vocalVoice : undefined });
  if (!out.ok || !out.file) return fail(out.error || '配乐生成失败');

  return ok(JSON.stringify({
    ok: true,
    type: 'audio',
    engine: 'local-synth',
    file: out.file,
    url: `${target.urlBase}/${encodeURIComponent(basenameAnyPath(out.file))}`,
    bytes: out.bytes,
    duration: out.duration,
    audioSeconds: out.audioSeconds,
    bpm: out.bpm,
    bars: out.bars,
    style: out.style,
    chords: out.chordNames,
    vocalEngine: out.vocalEngine,
    warnings: out.warnings,
    note: '本地合成器音色（非真实乐器采样，不含人声）；可直接作为 BGM 或按节拍对齐使用',
  }));
}

/** 音效库：list / search / render。素材由 ffmpeg 现场合成（免版权，不打包二进制）。 */
async function mediaSfx(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const action = String(args.action || 'list').trim();
  const brief = (s: (typeof SFX_LIBRARY)[number]) => ({
    id: s.id, label: s.label, desc: s.desc, group: s.group, maxSec: s.maxSec,
  });

  if (action === 'list') {
    const groups = new Map<string, ReturnType<typeof brief>[]>();
    for (const s of SFX_LIBRARY) {
      if (!groups.has(s.group)) groups.set(s.group, []);
      groups.get(s.group)!.push(brief(s));
    }
    return ok(JSON.stringify({
      ok: true,
      total: SFX_LIBRARY.length,
      groups: [...groups.entries()].map(([group, items]) => ({ group, items })),
    }));
  }

  if (action === 'search') {
    const q = String(args.query || '').trim();
    // ★ 按描述匹配（意图词典 + 文本重叠）：模型说"来个紧张的转场音"也能找到；
    //   空查询返回空结果（旧实现会返回全库，等于把"没搜到"伪装成"搜到了"）。
    const limit = Math.max(1, Math.min(20, Math.round(Number(args.limit) || 5)));
    const r = searchSfxLibrary(q, limit);
    return ok(JSON.stringify({
      ok: true,
      query: q,
      matched: r.matched,
      count: r.hits.length,
      items: r.hits.map((h) => ({ ...brief(h.item), score: h.score, reason: h.reason })),
      ...(r.matched ? {} : { hint: '没找到足够接近的音效；可换更口语的描述（如：紧张、转场、卡点鼓、提示、氛围）' }),
    }));
  }

  if (action !== 'render') return fail('action 只能是 list / search / render');

  const item = sfxById(String(args.id || '').trim());
  if (!item) return fail(`音效不存在：${String(args.id || '')}`);
  let ffmpeg = '';
  try {
    const ff = await resolveFfmpeg();
    if (ff.ok) ffmpeg = ff.ffmpeg;
  } catch { /* 下面统一报错 */ }
  if (!ffmpeg) return fail('ffmpeg 不可用（音效是现场合成的，需要 ffmpeg）');

  const target = mediaTarget({ conversationId, kind: 'audios' });
  await mkdir(target.dir, { recursive: true });
  const file = joinAnyPath(target.dir, `sfx-${item.id}-${Date.now()}.m4a`);
  const r = await runCmd(ffmpeg, [
    '-y', '-v', 'error', ...item.input,
    '-af', item.af, '-t', String(item.maxSec),
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', file,
  ], { timeoutMs: 60000, maxBuffer: 2 * 1024 * 1024 });
  if (!r.ok) return fail(`生成失败：${(r.stderr || r.error).slice(-200)}`);
  const name = basenameAnyPath(file);
  return ok(JSON.stringify({
    ok: true, type: 'audio', id: item.id, label: item.label, group: item.group,
    file, url: `${target.urlBase}/${encodeURIComponent(name)}`, maxSec: item.maxSec,
  }));
}

async function mediaGenerateMusic(
  args: Record<string, unknown>,
  userId: string | undefined,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  let uid: string;
  try { uid = requireUser(userId); } catch (e: unknown) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  const lyrics = typeof args.lyrics === 'string' ? args.lyrics : '';
  if (!lyrics.trim()) return fail('music_generate 必须提供 lyrics（整首歌词，可用换行分段）');

  let ffmpeg = '';
  try {
    const ff = await resolveFfmpeg();
    if (ff.ok) ffmpeg = ff.ffmpeg;
  } catch { /* ffmpeg 只用于转 m4a，不可用也能交付原始音频 */ }

  const target = mediaTarget({ conversationId, kind: 'audios' });
  const out = await generateSong({
    lyrics,
    style: typeof args.style === 'string' ? args.style : undefined,
    title: typeof args.title === 'string' ? args.title : undefined,
    instrumental: args.instrumental === true,
    gender: args.gender === 'male' || args.gender === 'female' ? args.gender : undefined,
    mv: typeof args.mv === 'string' ? args.mv : undefined,
    baseUrl: typeof args.baseUrl === 'string' ? args.baseUrl : undefined,
    apiKey: typeof args.apiKey === 'string' ? args.apiKey : undefined,
    model: typeof args.model === 'string' ? args.model : undefined,
  }, {
    dir: target.dir,
    userId: uid,
    ffmpeg,
    baseName: typeof args.title === 'string' ? args.title : undefined,
  });
  if (!out.ok || !out.file) return fail(out.error || '音乐生成失败');
  const name = basenameAnyPath(out.file);
  return ok(JSON.stringify({
    ok: true,
    type: 'audio',
    engine: out.engine || 'suno',
    file: out.file,
    url: `${target.urlBase}/${encodeURIComponent(name)}`,
    title: out.title,
    warnings: out.warnings,
    note: '外部音乐模型生成的整首歌（人声+伴奏）；旋律由模型决定，需要逐音符/卡点控制请用 music_compose',
  }));
}

async function mediaCompose(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const op = str(args, 'op').trim();
  if (!['dub', 'concat', 'subtitle', 'normalize'].includes(op)) return fail('op 必须是 dub / concat / subtitle / normalize 之一');

  // normalize 与其余三个操作共用 ffmpeg，但语义是「统一规格」而非「组装」，直接转交
  if (op === 'normalize') return mediaNormalize(args, conversationId);

  const ff = await resolveFfmpeg();
  if (!ff.ok) return fail(ffmpegMissingHint(ff));

  const target = mediaTarget({ conversationId, kind: 'videos' });
  const tmpDir = await makeTempWorkDir('compose');
  await mkdir(target.dir);

  const nameArg = str(args, 'output').trim();
  const safeName = nameArg && /^[A-Za-z0-9._-]+$/.test(nameArg) ? nameArg : `composed-${Date.now()}.mp4`;
  const outFile = joinAnyPath(target.dir, safeName);

  try {
    let r: { ok: boolean; stderr: string };

    if (op === 'concat') {
      const list = Array.isArray(args.videos) ? args.videos.map((v) => String(v)) : [];
      if (list.length < 2) return fail('concat 需要 videos 数组且至少 2 段');
      const files: string[] = [];
      for (let i = 0; i < list.length; i++) {
        const c = requireLocalFile(list[i], `videos[${i}]`);
        if (!c.ok) return fail(c.error);
        files.push(c.file);
      }
      // concat demuxer 的路径转义：单引号内嵌需写成 '\''，Windows 反斜杠需转正斜杠
      const listFile = joinAnyPath(tmpDir, 'concat.txt');
      const body = files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
      await writeFile(listFile, body, 'utf8');
      // -c copy 直拼（要求各段参数一致；不一致会明确报错，不静默转码降质）
      // ★ -movflags +faststart 必加（2026-10-02）：没有它 moov 在文件末尾，
      //   应用内 web 播放器要下完整文件才能开播 → 表现为"读取中→黑屏"（405MB 实测踩坑）。
      r = await runFfmpeg(ff.ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outFile], 600000);
      if (!r.ok) {
        return fail(
          `拼接失败（各段编码参数不一致）。**正解不是反复重试，而是先统一规格**：\n` +
          `先调 api_media_normalize { videos: [...各段绝对路径], size: "1080x1920", fps: 30 } 把每段标准化，\n` +
          `再用 media_compose op=concat 拼它返回的 files[].file（此时 -c copy 直拼一定能过）。\n` +
          `原始报错：${r.stderr}`,
        );
      }
    } else if (op === 'dub') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const a = requireLocalFile(args.audio, 'audio');
      if (!a.ok) return fail(a.error);
      const keep = args.keepAudio === true;
      // 替换音轨 vs 与原声混合（amix 降权避免削波）
      const filter = keep ? ['-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first:dropout_transition=2[a]', '-map', '0:v', '-map', '[a]'] : ['-map', '0:v', '-map', '1:a'];
      r = await runFfmpeg(ff.ffmpeg, [
        '-y', '-i', v.file, '-i', a.file,
        ...filter,
        '-c:v', 'copy', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', outFile,
      ], 600000);
      if (!r.ok) return fail(`配音合成失败：${r.stderr}`);
    } else {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const s = requireLocalFile(args.srt, 'srt');
      if (!s.ok) return fail(s.error);
      // subtitles 滤镜的路径要转义（Windows 盘符冒号与反斜杠在 filtergraph 里是特殊字符）
      // 字幕样式全可配：字号 / 颜色 / 描边色与宽度 / 位置 / 边距。
      //
      // ★★★ libass 的字号/边距换算（实测反推，务必按这个来，凭直觉设像素会大出几倍）：
      //   ffmpeg 的 subtitles 滤镜生成的 ASS 头**恒定**为 `PlayResX: 384 / PlayResY: 288`
      //   （与输出分辨率无关，实测 854×480 与 1080×1920 都是这组值，original_size 也改不了它）。
      //   因此实际渲染：
      //       渲染字号 px = FontSize × frameH / 384
      //       渲染边距 px = MarginV  × frameH / 288
      //   反过来看：**FontSize 与 MarginV 是「以画面高度为分母的比例值」** ——
      //   同一数值在任何画幅上视觉占比一致（实测 FontSize=34 在 720p/1080×1920/1280×720
      //   上都恰好占画面高 8.75%），所以**不需要按分辨率缩放**。
      //   曾经的坑：把 34 当"34 像素"以为很小 → 实际渲染 170px（占竖屏 8.85% 高，
      //   约 6 字/行），用户反馈"字幕有点大"就是这个原因；而上一版又画蛇添足按宽度再缩一次。
      //   对外仍按**像素（以 1920 高的成片为基准）**暴露，换算系数如下 —— 这样
      //   「我要 110px 的字」在任何画幅上都得到相同的视觉占比。
      //   ★ 例外：subtitleAnimation 走自产 ASS（PlayRes=视频真实分辨率），字号/边距是
      //     真实像素，只做「1920 高基准 → 实际画幅」的等比缩放，不走 384/288 换算。
      // ★ safeArea=true 时底部边距抬到 420px：竖屏短视频（抖音/快手/视频号）的进度条、
      //   账号信息、操作按钮都在底部约 20% 画面高内，字幕压在那儿会被完全遮住。
      //   420px ≈ 画面高 22%，正好避开。默认 200px ≈ 10.4%（与旧版 MarginV=30 视觉一致）。
      const safe = args.safeArea === true;
      const POS: Record<string, { align: number; mvPx: number }> = {
        bottom: { align: 2, mvPx: safe ? 420 : 200 },
        center: { align: 5, mvPx: 0 },
        top: { align: 8, mvPx: safe ? 420 : 267 },
      };
      const posKey = str(args, 'subtitlePosition').trim().toLowerCase() || 'bottom';
      const pk = POS[posKey];
      if (!pk) return fail(`subtitlePosition 只能是 ${Object.keys(POS).join(' / ')}：${posKey}`);
      const mvPx = args.subtitleMarginV != null ? num(args, 'subtitleMarginV', pk.mvPx) : pk.mvPx;
      const prim = toAssColor(str(args, 'subtitleColor'), '&HFFFFFF&');
      const olc = toAssColor(str(args, 'subtitleOutlineColor'), '&H000000&');

      // ★ 字幕动画：给了 subtitleAnimation 就把 SRT 转成带动画标签的 ASS 再烧录
      //   （libass 的 \fad/\t/\move/\k 内联标签；SRT+force_style 路线没有动画能力）。
      const anim = str(args, 'subtitleAnimation').trim().toLowerCase();
      let vf: string;
      if (anim && anim !== 'none') {
        if (!SUBTITLE_ANIMATION_PRESETS.some((p) => p.id === anim)) {
          return fail(
            `subtitleAnimation 只能是 ${SUBTITLE_ANIMATION_PRESETS.map((p) => p.id).join(' / ')} 或不填（无动画）：${anim}`,
          );
        }
        const srtText = await readFile(s.file, 'utf8');
        const vInfo = await probeMedia(ff.ffprobe, v.file);
        const refH = vInfo.height > 0 ? vInfo.height : 1920;
        const refW = vInfo.width > 0 ? vInfo.width : 1080;
        const fsPx = Math.max(6, Math.round(num(args, 'subtitleFontSize', 88) * refH / 1920));
        const olPx = Math.max(0, Math.round(num(args, 'subtitleOutline', 12) * refH / 1920));
        const built = buildAss(parseSrt(srtText), {
          preset: anim, playResX: refW, playResY: refH,
          fontSizePx: fsPx, primaryColor: prim, outlineColor: olc, outlinePx: olPx,
          alignment: pk.align, marginVPx: mvPx,
          direction: str(args, 'subtitleSlideDirection').trim().toLowerCase() as 'left' | 'right' | 'up' | 'down' || undefined,
        });
        if (!built.ok) return fail(built.error);
        // ASS 落在 tmpDir（用完随目录清理），路径要走 filtergraph 转义
        const assFile = joinAnyPath(tmpDir, `subs-${Date.now()}.ass`);
        await writeFile(assFile, built.ass, 'utf8');
        vf = `subtitles='${escFilterPath(assFile)}'`;
      } else {
        // subtitles 滤镜的路径要转义（Windows 盘符冒号与反斜杠在 filtergraph 里是特殊字符）
        const esc = escFilterPath(s.file);
        const FS_PER_PX = 384 / 1920; // 0.2
        const MV_PER_PX = 288 / 1920; // 0.15
        // 默认 88px ≈ libass FontSize 17.6 ≈ 画面高 4.6% ≈ 1080 宽下约 12 字/行。
        // ★ 2026-10-02 用户反馈 120 仍偏大（"字幕很大，一句话完整顶出来"）→ 降到 88；
        //   长句由 libass 智能换行（WrapStyle=0），不再一行顶满全句。
        const fs = Math.max(6, Math.round(num(args, 'subtitleFontSize', 88) * FS_PER_PX));
        const ol = Math.max(0, Math.round(num(args, 'subtitleOutline', 12) * FS_PER_PX));
        const mv = Math.max(0, Math.round(mvPx * MV_PER_PX));
        const style = `FontSize=${fs},PrimaryColour=${prim},OutlineColour=${olc},Outline=${ol},Shadow=1,Alignment=${pk.align},MarginV=${mv}`;
        vf = `subtitles='${esc}':force_style='${style}'`;
      }
      // 标题（项目名）叠加在顶部、整片常驻；未给 title 时不叠加。
      // ★ 与字幕相反：drawtext 的 fontsize 与 y **是绝对像素**（真实视频坐标系），
      //   不换算的话同一标题在 480 高的小片上会比 1920 高的大片小 4 倍 → 这里必须按高度缩放。
      const title = str(args, 'title').trim();
      if (title) {
        const cjk = resolveCjkFont();
        const fontOpt = cjk
          ? `fontfile='${escFilterPath(cjk)}'`
          : `font='Microsoft YaHei'`;
        const tEsc = escDrawtext(title);
        const vInfo = await probeMedia(ff.ffprobe, v.file);
        const refH = vInfo.height > 0 ? vInfo.height : 1920;
        const refW = vInfo.width > 0 ? vInfo.width : 1080;
        const pxH = (px: number) => Math.max(1, Math.round((refH * px) / 1920));
        let tSize = pxH(num(args, 'titleFontSize', 140));
        // ★★★ 标题超宽处置（2026-10-02 用户反馈"标题超出画面看不全"）：
        //   drawtext 无法自动缩字，长标题（如书名+章节名）在 140px 下必然横向溢出。
        //   titleFit 三档：
        //     · auto（默认）：先**估宽**（CJK 字宽≈字号、ASCII≈0.55×字号），超过画面宽 92%
        //       就按比例缩字号（下限 60px 基准），保证完整显示；
        //     · scroll：跑马灯从右向左匀速滚动（宽标题完整可读，任何长度都不裁）；
        //     · fixed：历史行为，居中不缩放（溢出会裁边，仅短标题用）。
        const fitMode = (str(args, 'titleFit').trim().toLowerCase() || 'auto');
        const estTitleW = (px: number) => {
          let units = 0;
          for (const ch of title) units += ch.codePointAt(0)! > 0x2e80 ? 1 : 0.55;
          return Math.ceil(units * px);
        };
        const spd = pxH(Math.max(20, num(args, 'titleScrollSpeed', 120)));
        let tX = `x=(w-text_w)/2`;
        if (fitMode === 'scroll') {
          // 从右往左循环滚动：x = w - mod(t*speed, w+text_w)（引号内逗号无需再转义，同 tAlpha）
          tX = `x='w-mod(t*${spd},w+text_w)'`;
        } else if (fitMode === 'auto') {
          const maxW = Math.floor(refW * 0.92);
          const est = estTitleW(tSize);
          if (est > maxW) {
            tSize = Math.max(pxH(60), Math.floor(tSize * maxW / est));
          }
        }
        // drawtext 的 fontcolor 用 0xRRGGBB（与 libass 的 &HAABBGGRR& 不同，别混用）
        const rawTc = str(args, 'titleColor').trim().replace(/^#/, '');
        const tColor = /^[0-9a-fA-F]{6}$/.test(rawTc) ? `0x${rawTc.toUpperCase()}` : 'white';
        const tFade = Math.max(0, num(args, 'titleFade', 0));
        const tAlpha = tFade > 0 ? `:alpha='if(lt(t,${tFade}),t/${tFade},1)'` : '';
        vf += `,drawtext=${fontOpt}:text='${tEsc}':fontcolor=${tColor}:fontsize=${tSize}:box=1:boxcolor=black@0.45:boxborderw=${pxH(30)}:${tX}:y=${pxH(120)}${tAlpha}`;
      }
      // ★ faststart 同 dub/concat（moov 前置，应用内预览才能秒开）
      r = await runFfmpeg(ff.ffmpeg, ['-y', '-i', v.file, '-vf', vf, '-c:a', 'copy', '-movflags', '+faststart', outFile], 600000);
      if (!r.ok) return fail(`字幕烧录失败：${r.stderr}`);
    }

    const size = (await stat(outFile)).size;
    return ok(JSON.stringify({
      ok: true, type: 'video', engine: 'ffmpeg', source: ff.source,
      url: `${target.urlBase}/${basenameAnyPath(outFile)}`, file: outFile, bytes: size,
    }));
  } catch (e: unknown) {
    return fail(`合成失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    await cleanupTempWorkDir(tmpDir);
  }
}

// ===== 剪辑与特效层（media_edit）：在 media_compose 的「组装」之上补「加工」=====
// 设计取舍：**不做时间线编辑器**。每个 op 都是「一次确定性的 ffmpeg 加工」，
// 与分镜/时间轴解耦 —— 模型知道要什么效果，就直接点名 op + 参数，不需要盯预览拖动。
// op 一览：trim 裁剪 / speed 变速 / snapshot 抽帧 / transform 翻转旋转裁切 / fade 淡入淡出
//          color 调色 / transition 转场 / overlay 画中画水印 / kenburns 图片运镜
//          bgsound 背景音乐 / volume 音量 / loudnorm 响度归一

/** 时间参数解析：支持秒数、"MM:SS"、"HH:MM:SS"（分镜表里这些写法都常见）。 */
function parseTime(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '').trim();
  if (!s) return fallback;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map((x) => Number(x));
  if (parts.some((n) => !Number.isFinite(n))) return fallback;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec;
}

/** #RRGGBB / #AARRGGBB → libass 的 &HAABBGGRR&（**字节序是反的**，照抄 RGB 顺序就是颜色对不上）。 */
function toAssColor(v: string, fallback: string): string {
  const s = String(v || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    const r = s.slice(0, 2), g = s.slice(2, 4), b = s.slice(4, 6);
    return `&H00${b}${g}${r}&`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{8}$/.test(s)) {
    // 输入按 #AARRGGBB 理解（与前端 CSS 习惯一致）
    const a = s.slice(0, 2), r = s.slice(2, 4), g = s.slice(4, 6), b = s.slice(6, 8);
    return `&H${a}${b}${g}${r}&`.toUpperCase();
  }
  return fallback;
}

/** filtergraph 里的路径转义：Windows 盘符冒号与反斜杠都是特殊字符。 */
function escFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/** drawtext 的 text 转义：反斜杠、单引号、冒号、百分号漏一个整条 filter 就解析失败。 */
function escDrawtext(t: string): string {
  return t.replace(/\\/g, '\\\\').replace(/'/g, "'\\''").replace(/:/g, '\\:').replace(/%/g, '\\%');
}

/**
 * 变速用的 atempo 链：**单个 atempo 只接受 0.5~2.0**，超出必须串联。
 * 漏掉串联会在 factor>2 时报 "atempo tempo must be between 0.5 and 100"（或直接静默错速）。
 */
function atempoChain(factor: number): string {
  let f = Math.max(0.25, Math.min(4, factor));
  const parts: string[] = [];
  while (f > 2.0) { parts.push('atempo=2.0'); f /= 2.0; }
  while (f < 0.5) { parts.push('atempo=0.5'); f /= 0.5; }
  parts.push(`atempo=${f.toFixed(4)}`);
  return parts.join(',');
}

const MEDIA_EDIT_OPS = [
  'trim', 'speed', 'snapshot', 'transform', 'fade',
  'color', 'transition', 'overlay', 'kenburns',
  'bgsound', 'volume', 'loudnorm',
  // 清晰度后处理：降噪 + Lanczos + 锐化 + 补帧 + 极轻颗粒
  'enhance',
  // 音频效果（降噪/变声/混响/电话音等，走效果库 AUDIO_EFFECTS）
  'audio_fx',
  // 格式转换（图片/音频/视频互转，含视频抽音频）—— 2026-10-21 用户要求「格式转换也要有」
  'convert',
] as const;

/**
 * 格式转换目标表（2026-10-21）。
 * ★ 全表只有这一份：核心 schema 的 enum、参数校验、ffmpeg 参数都从这里取，
 *   避免"三处各写一份编码参数"（本仓吃过多次清单漂移的亏）。
 */
const CONVERT_TARGETS: Record<string, { kind: 'images' | 'audios' | 'videos'; ext: string; args: string[] }> = {
  // 图片
  png: { kind: 'images', ext: '.png', args: ['-c:v', 'png'] },
  jpg: { kind: 'images', ext: '.jpg', args: ['-c:v', 'mjpeg', '-q:v', '2'] },
  jpeg: { kind: 'images', ext: '.jpg', args: ['-c:v', 'mjpeg', '-q:v', '2'] },
  webp: { kind: 'images', ext: '.webp', args: ['-c:v', 'libwebp', '-q:v', '80'] },
  bmp: { kind: 'images', ext: '.bmp', args: ['-c:v', 'bmp'] },
  tiff: { kind: 'images', ext: '.tiff', args: ['-c:v', 'tiff'] },
  gif: { kind: 'images', ext: '.gif', args: ['-c:v', 'gif'] },
  // 音频
  mp3: { kind: 'audios', ext: '.mp3', args: ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'] },
  wav: { kind: 'audios', ext: '.wav', args: ['-vn', '-c:a', 'pcm_s16le'] },
  m4a: { kind: 'audios', ext: '.m4a', args: ['-vn', '-c:a', 'aac', '-b:a', '192k'] },
  aac: { kind: 'audios', ext: '.aac', args: ['-vn', '-c:a', 'aac', '-b:a', '192k'] },
  flac: { kind: 'audios', ext: '.flac', args: ['-vn', '-c:a', 'flac'] },
  ogg: { kind: 'audios', ext: '.ogg', args: ['-vn', '-c:a', 'libvorbis', '-q:a', '5'] },
  // 视频
  mp4: { kind: 'videos', ext: '.mp4', args: ['-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart'] },
  mkv: { kind: 'videos', ext: '.mkv', args: ['-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac'] },
  mov: { kind: 'videos', ext: '.mov', args: ['-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart'] },
  webm: { kind: 'videos', ext: '.webm', args: ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-c:a', 'libopus'] },
  avi: { kind: 'videos', ext: '.avi', args: ['-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame'] },
};

// 效果库（滤镜/转场/文字动画/音效）来自 services/clip-effects.ts 的**单一真相源**；
// 此处不再维护第二份清单（此前 COLOR_PRESETS / XFADE_TYPES 与 schema enum 三处各一份，必然漂移）。
const COLOR_PRESETS: Record<string, string> = Object.fromEntries(
  COLOR_EFFECTS.map((e) => [e.id, e.filter]),
);
const XFADE_TYPES = TRANSITIONS.map((t) => t.filter);

/** 多机位音频对齐（两两）：返回 A/B 的时间偏移，不做多机位编排。 */
async function mediaAudioSync(args: Record<string, unknown>): Promise<MpcToolExecutionResult> {
  const a = str(args, 'a').trim();
  const b = str(args, 'b').trim();
  if (!a || !b) return fail('需要 a 与 b 两个本机绝对路径');
  const r = await syncAudioFiles(a, b, {
    capSec: args.capSec == null ? undefined : num(args, 'capSec', 180),
    maxLagSec: args.maxLagSec == null ? undefined : num(args, 'maxLagSec', 15),
    hopSec: args.hopSec == null ? undefined : num(args, 'hopSec', 0.1),
  });
  if (!r.ok) return fail(formatSyncResult(r));
  return ok({
    ok: true,
    offsetSec: r.offsetSec,
    score: r.score,
    confident: r.confident,
    aUsedSec: r.aUsedSec,
    bUsedSec: r.bUsedSec,
    signConvention:
      'offsetSec>0：B 开始录音更早（多出 offsetSec 秒头部）→ 裁 B 开头；' +
      'offsetSec<0：B 开始更晚（缺少 |offsetSec| 秒头部）→ 裁 A 开头。',
    message: formatSyncResult(r),
  });
}

async function mediaEdit(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const op = str(args, 'op').trim().toLowerCase();
  if (!(MEDIA_EDIT_OPS as readonly string[]).includes(op)) {
    return fail(`op 必须是 ${MEDIA_EDIT_OPS.join(' / ')} 之一`);
  }
  const ff = await resolveFfmpeg();
  if (!ff.ok) return fail(ffmpegMissingHint(ff));

  const nameArg = str(args, 'output').trim();
  const nameOk = nameArg && /^[A-Za-z0-9._-]+$/.test(nameArg);
  /** 产物落盘（按 op 决定 kind 与扩展名 —— 抽帧是图片、音量处理可能只出音频）。 */
  const mkOut = async (kind: 'videos' | 'audios' | 'images', ext: string) => {
    const tg = mediaTarget({ conversationId, kind });
    await mkdir(tg.dir, { recursive: true });
    const base = nameOk ? nameArg.replace(/\.[a-z0-9]+$/i, '') : `${op}-${Date.now()}`;
    return { tg, file: joinAnyPath(tg.dir, `${base}${ext}`) };
  };
  const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|avi|flv)$/i;

  let out!: { tg: { dir: string; urlBase: string }; file: string };
  let note = '';
  let r: { ok: boolean; stderr: string };

  try {
    if (op === 'trim') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const total = (await probeMedia(ff.ffprobe, v.file)).durationSec;
      const start = Math.max(0, parseTime(args.start, 0));
      const end = args.end == null ? 0 : parseTime(args.end, 0);
      const dur = args.duration == null ? 0 : num(args, 'duration', 0);
      let segEnd = end > 0 ? end : (dur > 0 ? start + dur : total);
      if (total > 0) segEnd = Math.min(segEnd, total);
      if (!(segEnd > start)) {
        return fail(`裁剪区间无效：start=${start}s → end=${segEnd}s（需要 end > start；不传 end 时用 duration 或片尾）`);
      }
      out = await mkOut('videos', '.mp4');
      r = await runFfmpeg(ff.ffmpeg, [
        '-y', '-ss', String(start), '-i', v.file, '-t', (segEnd - start).toFixed(3),
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-avoid_negative_ts', 'make_zero',
        '-movflags', '+faststart', out.file,
      ], 600000);
      if (!r.ok) return fail(`裁剪失败：${r.stderr}`);
      note = `已裁 ${start}s → ${segEnd}s（片段时长 ${(segEnd - start).toFixed(2)}s）`;
    } else if (op === 'speed') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const factor = Math.min(Math.max(num(args, 'factor', 1), 0.25), 4);
      if (Math.abs(factor - 1) < 0.001) return fail('factor 不能为 1（等于没变速）；加快 >1，放慢 <1');
      const info = await probeMedia(ff.ffprobe, v.file);
      out = await mkOut('videos', '.mp4');
      const vf = `setpts=PTS/${factor.toFixed(6)},scale=trunc(iw/2)*2:trunc(ih/2)*2`;
      if (info.hasAudio) {
        r = await runFfmpeg(ff.ffmpeg, [
          '-y', '-i', v.file,
          '-filter_complex', `[0:v]${vf}[v];[0:a]${atempoChain(factor)}[a]`,
          '-map', '[v]', '-map', '[a]',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out.file,
        ], 600000);
      } else {
        const outDur = info.durationSec > 0 ? (info.durationSec / factor).toFixed(3) : '';
        r = await runFfmpeg(ff.ffmpeg, [
          '-y', '-i', v.file,
          '-f', 'lavfi', ...(outDur ? ['-t', outDur] : []), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
          '-vf', vf, '-map', '0:v:0', '-map', '1:a:0',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out.file,
        ], 600000);
      }
      if (!r.ok) return fail(`变速失败：${r.stderr}`);
      note = `速度 ×${factor}（${factor > 1 ? '加快' : '放慢'}）`;
    } else if (op === 'snapshot') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const t = Math.max(0, parseTime(args.time, 0));
      out = await mkOut('images', '.jpg');
      r = await runFfmpeg(ff.ffmpeg, [
        '-y', '-ss', String(t), '-i', v.file, '-frames:v', '1', '-q:v', '2', out.file,
      ], 120000);
      if (!r.ok) return fail(`抽帧失败（时间点 ${t}s 可能超出片长）：${r.stderr}`);
      note = `已抽取 ${t}s 处画面为图片`;
    } else if (op === 'transform') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const info = await probeMedia(ff.ffprobe, v.file);
      const MAP: Record<string, string> = {
        hflip: 'hflip', vflip: 'vflip', mirror: 'hflip',
        rotate90: 'transpose=1', rotate270: 'transpose=2', rotate180: 'transpose=1,transpose=1',
      };
      const parts: string[] = [];
      const rawOps = Array.isArray(args.ops) ? args.ops.map((x) => String(x).trim().toLowerCase()) : [];
      if (rawOps.length) {
        for (const o of rawOps) {
          const f = MAP[o];
          if (!f) return fail(`未知 transform 操作 ${o}；可选：${Object.keys(MAP).join(' / ')}`);
          parts.push(f);
        }
      }
      if (args.cropW != null && args.cropH != null) {
        const cw = Math.round(num(args, 'cropW', 0));
        const ch = Math.round(num(args, 'cropH', 0));
        if (cw > 0 && ch > 0) {
          const cx = Math.round(num(args, 'cropX', 0));
          const cy = Math.round(num(args, 'cropY', 0));
          parts.push(`crop=${cw}:${ch}:${cx}:${cy}`);
        }
      }
      if (!parts.length) return fail('ops 必填且非空（如 ["hflip"] / ["rotate90"]），或传 cropW+cropH 做画面裁切');
      out = await mkOut('videos', '.mp4');
      const vf = `${parts.join(',')},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`;
      const cmd = ['-y', '-i', v.file, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
      if (info.hasAudio) cmd.push('-c:a', 'copy'); else cmd.push('-an');
      cmd.push('-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 600000);
      if (!r.ok) return fail(`画面变换失败：${r.stderr}`);
    } else if (op === 'fade') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const info = await probeMedia(ff.ffprobe, v.file);
      const total = info.durationSec;
      const din = Math.max(0, num(args, 'fadeIn', 1));
      const dout = Math.max(0, num(args, 'fadeOut', 1));
      const vparts: string[] = [];
      if (din > 0) vparts.push(`fade=t=in:st=0:d=${din}`);
      if (dout > 0 && total > 0) vparts.push(`fade=t=out:st=${Math.max(0, total - dout).toFixed(3)}:d=${dout}`);
      if (!vparts.length) return fail('fadeIn / fadeOut 至少给一个 > 0 的值（片尾淡出需能探到时长）');
      out = await mkOut('videos', '.mp4');
      const vf = `${vparts.join(',')},scale=trunc(iw/2)*2:trunc(ih/2)*2`;
      const cmd = ['-y', '-i', v.file, '-vf', vf];
      if (info.hasAudio) {
        const aparts: string[] = [];
        if (din > 0) aparts.push(`afade=t=in:st=0:d=${din}`);
        if (dout > 0 && total > 0) aparts.push(`afade=t=out:st=${Math.max(0, total - dout).toFixed(3)}:d=${dout}`);
        cmd.push('-af', aparts.join(','), '-c:a', 'aac', '-b:a', '192k');
      } else cmd.push('-an');
      cmd.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 600000);
      if (!r.ok) return fail(`淡入淡出失败：${r.stderr}`);
      note = `画面淡入 ${din}s / 淡出 ${dout}s${info.hasAudio ? '（声音同步淡入淡出）' : ''}`;
    } else if (op === 'color') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const info = await probeMedia(ff.ffprobe, v.file);
      const preset = str(args, 'preset').trim().toLowerCase();
      let core: string;
      if (preset) {
        if (!(preset in COLOR_PRESETS)) {
          // 报错里按分类列出全部可选（28 个预设平铺会读不下去）
          return fail(`未知调色预设 ${preset}。可用：${effectCatalogText(COLOR_EFFECTS, ['none'])}`);
        }
        core = COLOR_PRESETS[preset];
      } else {
        const parts: string[] = [];
        const eqArgs: string[] = [];
        if (args.brightness != null) eqArgs.push(`brightness=${num(args, 'brightness', 0)}`);
        if (args.contrast != null) eqArgs.push(`contrast=${num(args, 'contrast', 1)}`);
        if (args.saturation != null) eqArgs.push(`saturation=${num(args, 'saturation', 1)}`);
        if (args.gamma != null) eqArgs.push(`gamma=${num(args, 'gamma', 1)}`);
        if (eqArgs.length) parts.push(`eq=${eqArgs.join(':')}`);
        if (args.hue != null) parts.push(`hue=h=${num(args, 'hue', 0)}`);
        if (!parts.length) return fail('至少给一个：preset 或 brightness / contrast / saturation / gamma / hue');
        core = parts.join(',');
      }
      out = await mkOut('videos', '.mp4');
      const vf = `${core},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`;
      const cmd = ['-y', '-i', v.file, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
      if (info.hasAudio) cmd.push('-c:a', 'copy'); else cmd.push('-an');
      cmd.push('-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`调色失败：${r.stderr}`);
      note = preset ? `调色预设：${preset}` : '自定义调色';
    } else if (op === 'transition') {
      const a = requireLocalFile(args.video, 'video');
      if (!a.ok) return fail(a.error);
      const b = requireLocalFile(args.video2, 'video2');
      if (!b.ok) return fail(b.error);
      const d = Math.min(Math.max(num(args, 'duration', 0.8), 0.1), 5);
      const kind = str(args, 'type').trim().toLowerCase() || 'fade';
      if (!XFADE_TYPES.includes(kind)) return fail(`未知转场类型 ${kind}；可选：${XFADE_TYPES.join(' / ')}`);
      const ia = await probeMedia(ff.ffprobe, a.file);
      const ib = await probeMedia(ff.ffprobe, b.file);
      if (ia.durationSec <= d) {
        return fail(`首段时长 ${ia.durationSec}s 不足以做 ${d}s 转场（xfade 的 offset 必须小于首段时长）`);
      }
      const offset = (ia.durationSec - d).toFixed(3);
      const bothAudio = ia.hasAudio && ib.hasAudio;
      const fc = bothAudio
        ? `[0:v][1:v]xfade=transition=${kind}:duration=${d}:offset=${offset}[v];[0:a][1:a]acrossfade=d=${d}[a]`
        : `[0:v][1:v]xfade=transition=${kind}:duration=${d}:offset=${offset}[v]`;
      out = await mkOut('videos', '.mp4');
      const cmd = ['-y', '-i', a.file, '-i', b.file, '-filter_complex', fc, '-map', '[v]'];
      if (bothAudio) cmd.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k');
      cmd.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) {
        return fail(
          `转场失败（xfade 要求两段**规格完全一致**：分辨率 / 帧率 / 像素格式）：\n${r.stderr}\n` +
          `正解：先调 api_media_normalize { videos: [两段路径], size: "1080x1920" } 统一规格再转场。`,
        );
      }
      note = bothAudio ? `转场：${kind}（含音频交叉淡入）` : `转场：${kind}（两段未都有音轨 → 仅画面转场）`;
    } else if (op === 'overlay') {
      const base = requireLocalFile(args.video, 'video');
      if (!base.ok) return fail(base.error);
      const ov = requireLocalFile(args.overlay, 'overlay');
      if (!ov.ok) return fail(ov.error);
      const isImg = /\.(png|jpe?g|webp|gif|bmp)$/i.test(ov.file);
      const bi = await probeMedia(ff.ffprobe, base.file);
      const ow = num(args, 'overlayWidth', 0);
      const chain: string[] = [];
      if (ow > 0) chain.push(`scale=${Math.round(ow)}:-2`);
      else if (isImg) chain.push(`scale=iw*${Math.min(Math.max(num(args, 'overlayScale', 0.18), 0.02), 1).toFixed(4)}:-2`);
      const opa = Math.min(Math.max(num(args, 'opacity', 1), 0.05), 1);
      if (opa < 1) chain.push(`format=rgba,colorchannelmixer=aa=${opa.toFixed(3)}`);
      if (!chain.length) chain.push('null');
      const pos = str(args, 'position').trim().toLowerCase() || 'br';
      const m = Math.max(0, Math.round(num(args, 'margin', 24)));
      const XY: Record<string, [string, string]> = {
        tl: [String(m), String(m)],
        tr: [`W-w-${m}`, String(m)],
        bl: [String(m), `H-h-${m}`],
        br: [`W-w-${m}`, `H-h-${m}`],
        center: ['(W-w)/2', '(H-h)/2'],
        top: ['(W-w)/2', String(m)],
        bottom: ['(W-w)/2', `H-h-${m}`],
      };
      const [x, y] = XY[pos] || XY.br;
      out = await mkOut('videos', '.mp4');
      const fc = `[1:v]${chain.join(',')}[ov];[0:v][ov]overlay=${x}:${y}[v]`;
      const cmd = ['-y', '-i', base.file, ...(isImg ? ['-loop', '1'] : []), '-i', ov.file, '-filter_complex', fc, '-map', '[v]'];
      if (bi.hasAudio) cmd.push('-map', '0:a:0', '-c:a', 'copy'); else cmd.push('-an');
      cmd.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
      // 落位时长：能探到基准时长就用 -t 锁死（图片叠加不锁会无限写盘；视频叠加不锁会被 overlay 拉长）
      if (bi.durationSec > 0) cmd.push('-t', bi.durationSec.toFixed(3));
      else cmd.push('-shortest');
      cmd.push('-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`画中画/贴图失败：${r.stderr}`);
      note = `叠加位置 ${pos}${opa < 1 ? `，不透明度 ${opa}` : ''}`;
    } else if (op === 'kenburns') {
      const img = requireLocalFile(args.image, 'image');
      if (!img.ok) return fail(img.error);
      if (!/\.(png|jpe?g|webp|bmp)$/i.test(img.file)) {
        return fail('kenburns 只处理静态图片（png/jpg/webp/bmp）——视频运镜请用 transform，或先 op=snapshot 抽帧');
      }
      const dur = Math.min(Math.max(num(args, 'duration', 6), 1), 120);
      const size = str(args, 'size').trim() || '1080x1920';
      if (!/^\d{2,5}x\d{2,5}$/.test(size)) return fail(`size 形如 1080x1920（宽x高）：${size}`);
      const fps = Math.round(Math.min(Math.max(num(args, 'fps', 30), 1), 60));
      const [ow, oh] = size.split('x').map((n) => Number(n));
      const dir = str(args, 'direction').trim().toLowerCase() || 'in';
      const frames = Math.max(2, Math.round(dur * fps));
      const step = (0.25 / frames).toFixed(6);
      const zExpr = dir === 'out'
        ? `if(eq(on,1),1.25,max(zoom-${step},1.0))`
        : `min(zoom+${step},1.25)`;
      // 先放大 4 倍再 zoompan：直接对原图做 zoom 会因亚像素抖动（jitter）明显
      const vf = `scale=${ow * 4}:-2,zoompan=z='${zExpr}':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${ow}x${oh}:fps=${fps},format=yuv420p`;
      out = await mkOut('videos', '.mp4');
      r = await runFfmpeg(ff.ffmpeg, [
        '-y', '-loop', '1', '-i', img.file, '-t', String(dur),
        '-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-vf', vf, '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
        '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out.file,
      ], 900000);
      if (!r.ok) return fail(`图片运镜失败：${r.stderr}`);
      note = `图片 → ${dur}s ${size} 视频（${dir === 'out' ? '向外拉远' : '向内推近'}），已补静音轨`;
    } else if (op === 'bgsound') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const bgm = requireLocalFile(args.audio, 'audio');
      if (!bgm.ok) return fail(bgm.error);
      const vi = await probeMedia(ff.ffprobe, v.file);
      if (!vi.hasAudio) {
        return fail('视频没有原音轨，无法做「BGM + 原声」混音；请先 op=normalize 补静音轨，或直接用 media_compose op=dub 铺一条音乐');
      }
      const vol = Math.min(Math.max(num(args, 'volume', 0.25), 0), 1);
      const duck = args.duck === true;
      const din = Math.max(0, num(args, 'fadeIn', 0.5));
      const dout = Math.max(0, num(args, 'fadeOut', 1.5));
      const total = vi.durationSec;
      const bgChain = [`volume=${vol.toFixed(3)}`];
      if (din > 0) bgChain.push(`afade=t=in:st=0:d=${din}`);
      if (dout > 0 && total > 0) bgChain.push(`afade=t=out:st=${Math.max(0, total - dout).toFixed(3)}:d=${dout}`);
      // ★ 两条分支的图结构**不一样**，不能共用 asplit：
      //   - duck：原声要同时喂给 amix 与 sidechaincompress → 才需要 asplit 分流；
      //   - 非 duck：原声只喂 amix 一次 → **不要 asplit**。加了而不用，ffmpeg 会报
      //     「Filter 'asplit' has output 0 (v2) unconnected」直接失败（实测踩到）。
      const fc = duck
        ? `[0:a]asplit=2[v1][v2];[1:a]${bgChain.join(',')}[bg];[bg][v2]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[bgd];[v1][bgd]amix=inputs=2:duration=first:dropout_transition=2[a]`
        : `[1:a]${bgChain.join(',')}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2[a]`;
      out = await mkOut('videos', '.mp4');
      r = await runFfmpeg(ff.ffmpeg, [
        '-y', '-i', v.file, '-i', bgm.file,
        '-filter_complex', fc, '-map', '0:v:0', '-map', '[a]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out.file,
      ], 900000);
      if (!r.ok) return fail(`背景音乐混音失败：${r.stderr}`);
      note = `BGM 音量 ${vol}${duck ? '，已开启「说话时自动压低」' : ''}${dout > 0 ? `，片尾 ${dout}s 淡出` : ''}`;
    } else if (op === 'volume') {
      const m = requireLocalFile(args.media, 'media');
      if (!m.ok) return fail(m.error);
      const hasDb = args.db != null;
      const hasFactor = args.factor != null;
      if (!hasDb && !hasFactor) return fail('给 db（分贝增益，如 -6 或 3）或 factor（倍数，如 1.5）之一');
      const spec = hasDb ? `${num(args, 'db', 0)}dB` : String(num(args, 'factor', 1));
      const isVideo = VIDEO_EXT.test(m.file);
      out = isVideo ? await mkOut('videos', '.mp4') : await mkOut('audios', '.m4a');
      const cmd = ['-y', '-i', m.file, '-af', `volume=${spec}`];
      if (isVideo) cmd.push('-c:v', 'copy');
      cmd.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`音量调整失败：${r.stderr}`);
      note = `音量 ${spec}`;
    } else if (op === 'loudnorm') {
      // loudnorm：EBU R128 响度归一（多段素材拼长片后音量忽大忽小，靠它拉平）
      const m = requireLocalFile(args.media, 'media');
      if (!m.ok) return fail(m.error);
      const i = num(args, 'target', -16);
      const tp = num(args, 'truePeak', -1.5);
      const lra = num(args, 'lra', 11);
      const isVideo = VIDEO_EXT.test(m.file);
      out = isVideo ? await mkOut('videos', '.mp4') : await mkOut('audios', '.m4a');
      const cmd = ['-y', '-i', m.file, '-af', `loudnorm=I=${i}:TP=${tp}:LRA=${lra}`];
      if (isVideo) cmd.push('-c:v', 'copy');
      cmd.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`响度归一失败：${r.stderr}`);
      note = `响度已归一到 I=${i} LUFS / TP=${tp} dBTP`;
    } else if (op === 'enhance') {
      const v = requireLocalFile(args.video, 'video');
      if (!v.ok) return fail(v.error);
      const info = await probeMedia(ff.ffprobe, v.file);
      if (!info.durationSec || !info.width || !info.height) {
        return fail('enhance 只能处理可探测的视频文件');
      }
      const size = str(args, 'size').trim() || '1080x1920';
      if (!/^\d{2,5}x\d{2,5}$/.test(size)) return fail(`size 形如 1080x1920（宽x高）：${size}`);
      const [ow, oh] = size.split('x').map((n) => Math.round(Number(n)));
      const outFps = Math.round(Math.min(Math.max(num(args, 'fps', 30), 12), 60));
      const interpolate = str(args, 'interpolate').trim().toLowerCase() || 'off';
      if (!['off', 'blend', 'mci'].includes(interpolate)) {
        return fail('interpolate 只能是 off / blend / mci');
      }
      const denoise = args.denoise !== false;
      const sharpen = Math.min(Math.max(num(args, 'sharpen', 0.55), 0), 1);
      const grain = Math.min(Math.max(num(args, 'grain', 0.08), 0), 1);
      const filters: string[] = [];
      if (denoise) filters.push('hqdn3d=1.5:1.5:6:6');
      filters.push(
        `scale=${ow}:${oh}:force_original_aspect_ratio=increase:flags=lanczos`,
        `crop=${ow}:${oh}`,
      );
      if (interpolate === 'off') {
        filters.push(`fps=${outFps}`);
      } else {
        filters.push(
          `minterpolate=fps=${outFps}:mi_mode=${interpolate}`
          + (interpolate === 'mci' ? ':mc_mode=aobmc:vsbmc=1' : ''),
        );
      }
      if (sharpen > 0.001) filters.push(`unsharp=5:5:${(sharpen * 1.2).toFixed(3)}:5:5:0`);
      if (grain > 0.001) filters.push(`noise=alls=${Math.max(1, Math.round(grain * 8))}:allf=t+u`);
      filters.push('setsar=1', 'format=yuv420p');
      out = await mkOut('videos', '.mp4');
      const cmd = [
        '-y', '-i', v.file,
        '-vf', filters.join(','),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', args.quality === 'high' ? '17' : '19',
      ];
      if (info.hasAudio) cmd.push('-c:a', 'copy'); else cmd.push('-an');
      cmd.push('-movflags', '+faststart', out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 1200000);
      if (!r.ok) return fail(`清晰度增强失败：${r.stderr}`);
      note = `清晰度增强：${info.width}x${info.height} → ${size}，${outFps}fps`
        + `${denoise ? '，轻量降噪' : ''}${sharpen > 0 ? `，锐化 ${sharpen}` : ''}`
        + `${interpolate !== 'off' ? `，${interpolate} 补帧` : ''}`;
    } else if (op === 'convert') {
      // 格式转换：图片/音频/视频互转；视频 → 音频即"抽音轨"
      const srcArg = args.media ?? args.video ?? args.image ?? args.audio;
      const src = requireLocalFile(srcArg, 'media（媒体文件）');
      if (!src.ok) return fail(src.error);
      const toRaw = str(args, 'to').trim().toLowerCase().replace(/^\./, '');
      const target = CONVERT_TARGETS[toRaw];
      if (!target) {
        return fail(`不支持的目标格式 "${toRaw || '(空)'}"。可用：${Object.keys(CONVERT_TARGETS).join(' / ')}`);
      }
      const srcIsVideo = VIDEO_EXT.test(src.file);
      const srcIsImage = /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i.test(src.file);
      if (target.kind === 'videos' && !srcIsVideo && !srcIsImage) {
        return fail('目标为视频时，源必须是视频或图片（音频无法转成视频）');
      }
      if (target.kind === 'images' && !srcIsImage && !srcIsVideo) {
        return fail('目标为图片时，源必须是图片或视频（视频会取第一帧）');
      }
      // 视频 → 音频（抽音轨）：源没有音轨时 ffmpeg 只会报"Output file does not contain any stream"，
      // 对着这句报错用户根本猜不到原因，这里先探一次给出人话
      if (target.kind === 'audios' && srcIsVideo) {
        const info = await probeMedia(ff.ffprobe, src.file);
        if (!info.hasAudio) return fail('该视频没有音轨，无法提取音频（转 mp3/wav 需要源文件本身带声音）');
      }
      out = await mkOut(target.kind, target.ext);
      const cmd = ['-y'];
      // 视频 → 单帧图片：只取第一帧，否则 ffmpeg 会把整段视频写成多张图（覆盖同一个文件名）
      if (target.kind === 'images' && srcIsVideo && !srcIsImage) cmd.push('-i', src.file, '-frames:v', '1');
      else cmd.push('-i', src.file);
      cmd.push(...target.args);
      // 图片转图片不需要音轨相关参数（-vn 已在音频目标里）
      if (target.kind === 'images') cmd.push('-an');
      cmd.push(out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`格式转换失败（${path.extname(src.file)} → .${toRaw}）：${r.stderr}`);
      note = `${basenameAnyPath(src.file)} → ${basenameAnyPath(out.file)}`;
    } else if (op === 'audio_fx') {
      // 音频效果：降噪 / 变声 / 混响 / 电话音 / 收音机 —— 走效果库 AUDIO_EFFECTS
      const m = requireLocalFile(args.media, 'media');
      if (!m.ok) return fail(m.error);
      const fx = str(args, 'preset').trim().toLowerCase();
      const filter = effectFilter(fx, AUDIO_EFFECTS);
      if (filter == null) {
        return fail(`未知音效 preset ${fx || '(空)'}。可用：${effectCatalogText(AUDIO_EFFECTS, ['none'])}`);
      }
      if (!filter) return fail('preset=none 等于不处理；请换一个效果或不要调用本工具');
      const isVideo = VIDEO_EXT.test(m.file);
      out = isVideo ? await mkOut('videos', '.mp4') : await mkOut('audios', '.m4a');
      // 混响（aecho）等偶尔会改变末端长度，用 -shortest + 视频 copy 保住视频轨时长
      const cmd = ['-y', '-i', m.file, '-af', filter];
      if (isVideo) cmd.push('-c:v', 'copy', '-shortest');
      cmd.push('-c:a', 'aac', '-b:a', '192k');
      if (isVideo) cmd.push('-movflags', '+faststart');
      cmd.push(out.file);
      r = await runFfmpeg(ff.ffmpeg, cmd, 900000);
      if (!r.ok) return fail(`音效处理失败（preset=${fx}）：${r.stderr}`);
      note = `已应用音效：${AUDIO_EFFECTS.find((e) => e.id === fx)?.label || fx}`;
    } else {
      // 兜底：正常不可达（op 已在函数入口按 MEDIA_EDIT_OPS 校验过）——留着是为了
      // 将来加 op 时漏写分支能立刻暴露，而不是静默走到某个 op 的逻辑里。
      return fail(`未实现的 media_edit op：${op}`);
    }

    const st = await stat(out.file);
    const isImage = /\.(jpe?g|png|webp|bmp|tiff?|gif)$/i.test(out.file);
    const isAudio = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(out.file);
    return ok(JSON.stringify({
      ok: true,
      type: isImage ? 'image' : isAudio ? 'audio' : 'video',
      engine: 'ffmpeg', op, source: ff.source,
      url: `${out.tg.urlBase}/${basenameAnyPath(out.file)}`,
      file: out.file, bytes: st.size,
      ...(note ? { note } : {}),
    }));
  } catch (e: unknown) {
    return fail(`剪辑失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 生视频：与生图同口径（显式 model > video 槽位候选池按序 > 历史默认值） */
async function mediaGenerateVideo(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  if (wantsComfyui(args)) return await mediaGenerateVideoComfyui(args, conversationId);
  const prompt = str(args, 'prompt').trim();
  if (!prompt) return fail('prompt 为必填项');
  const explicitVideoModel = str(args, 'model').trim();
  const hasFrame = !!(str(args, 'firstFrame').trim() || str(args, 'lastFrame').trim());
  const videoPreference = userId
    ? resolveDesignMediaPreference(userId, hasFrame ? 'image-to-video' : 'text-to-video')
    : null;
  const poolCandidates = !explicitVideoModel && !videoPreference
    ? resolveMediaPoolModels(userId, 'video')
    : [];
  const videoChain: Array<{ model: string; platformId?: string }> = explicitVideoModel
    ? [{ model: explicitVideoModel, platformId: str(args, 'platformId').trim() || undefined }]
    : videoPreference
      ? [{ model: videoPreference.modelId, platformId: videoPreference.platformId }]
      : (poolCandidates.length
        ? poolCandidates
        : [{ model: 'agnes-video-2.5-flash' }]);
  let lastVideoErr: MpcToolExecutionResult | null = null;
  for (const item of videoChain) {
    const callArgs = {
      ...args,
      model: item.model,
      ...(item.platformId ? { platformId: item.platformId } : {}),
    };
    const r = await mediaGenerateVideoOnce(callArgs, userId, conversationId, item.model);
    if (!isRetryableMediaFailure(r)) return r;
    lastVideoErr = r;
    logger.warn(`[media] 生视频模型 ${item.model} 调用失败，尝试候选池下一个模型`);
  }
  return lastVideoErr || fail('生视频失败：候选池内无可用模型');
}

async function mediaGenerateVideoOnce(
  args: Record<string, unknown>,
  userId?: string | null,
  conversationId?: string,
  forcedModel?: string,
): Promise<MpcToolExecutionResult> {
  const prompt = str(args, 'prompt').trim();
  if (!prompt) return fail('prompt 为必填项');
  const model = forcedModel || str(args, 'model') || 'agnes-video-2.5-flash';
  const seconds = str(args, 'seconds') || '5';
  const size = str(args, 'size') || '720P';
  const waitMinutes = Math.min(Math.max(num(args, 'waitMinutes', 8), 1), 10);
  const ctx = resolveMediaPlatform(args, userId);
  if (!ctx.ok) return fail(ctx.error);
  const baseUrl = ctx.baseUrl;
  const keys = ctx.keys;
  const isAgnes = ctx.isAgnes;
  if (!keys.length) return fail('该平台没有可用的 API Key（Token 均已停用或未配置），无法生成');

  // 1) 提交任务（429/401/403 换下一把 key）
  // 图生视频/关键帧：firstFrame/lastFrame 透传为 first_frame/last_frame（字段名已被接口识别，
  // 但 mode 路由当前未开放——提交会得到明确报错，平台开放后零改动生效）
  const firstFrameRaw = str(args, 'firstFrame').trim();
  const lastFrameRaw = str(args, 'lastFrame').trim();
  let firstFrameRef = '';
  let lastFrameRef = '';
  if (firstFrameRaw) {
    firstFrameRef = await toFrameRef(firstFrameRaw) || '';
    if (!firstFrameRef) return fail(`首帧图不可读（支持 URL / base64 / 本机路径）：${firstFrameRaw.slice(0, 80)}`);
  }
  if (lastFrameRaw) {
    lastFrameRef = await toFrameRef(lastFrameRaw) || '';
    if (!lastFrameRef) return fail(`尾帧图不可读（支持 URL / base64 / 本机路径）：${lastFrameRaw.slice(0, 80)}`);
  }
  const MEDIA_NOT_OPEN_HINT = '图生视频/关键帧功能在 agnes API 侧尚未开放（接口的 mode 参数当前只接受 "text"）。请改用纯文字提示词生成视频，或等平台开放后重试。';
  let taskId = '';
  let submitKey = '';
  let lastErr = '';
  for (const key of keys) {
    let res: Response;
    try {
      res = await fetchWithTimeout(`${baseUrl}/v1/videos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, prompt, seconds, size,
          // mode:'text' 是 agnes 专有约定（其他 OpenAI 兼容平台不接受多余参数）
          ...(isAgnes ? { mode: 'text' } : {}),
          // agnes：first_frame/last_frame（字段名已识别，路由开放前报「暂未开放」）；
          // 其他平台：OpenAI Sora 风格 input_reference
          ...(isAgnes
            ? {
              ...(firstFrameRef ? { first_frame: firstFrameRef } : {}),
              ...(lastFrameRef ? { last_frame: lastFrameRef } : {}),
            }
            : { ...(firstFrameRef ? { input_reference: firstFrameRef } : {}) }),
        }),
      }, 60000);
    } catch (e: unknown) {
      lastErr = e instanceof Error ? e.message : String(e);
      continue;
    }
    const text = await res.text();
    if (res.status === 429 || res.status === 401 || res.status === 403) {
      bumpAgensKeyFail(key);
      lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`;
      continue;
    }
    if (!res.ok) {
      if (isAgnes && /media fields|invalid mode/i.test(text)) return fail(MEDIA_NOT_OPEN_HINT);
      return fail(`视频任务提交失败 HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    try {
      const j = JSON.parse(text);
      taskId = String(j?.task_id || j?.taskId || j?.id || j?.video_id || '');
    } catch { /* ignore */ }
    if (!taskId) return fail(`视频任务响应里没有 task_id：${text.slice(0, 300)}`);
    // 任务归属提交它的那把 key（换 key 查会报 task_not_exist，2026-09-15 实测），轮询/下载必须沿用
    submitKey = key;
    break;
  }
  if (!taskId) return fail(`所有 agnes Key 均不可用（限频或无效）：${lastErr}`);

  // 2) 轮询直到完成/失败/超时（用提交时的同一把 key）
  const pollKey = submitKey;
  const deadline = Date.now() + waitMinutes * 60 * 1000;
  let status = '';
  let finalJson: any = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10000));
    try {
      const res = await fetchWithTimeout(`${baseUrl}/v1/videos/${taskId}`, {
        headers: { Authorization: `Bearer ${pollKey}` },
      }, 30000);
      const text = await res.text();
      if (res.ok) {
        try {
          finalJson = JSON.parse(text);
          status = taskStatus(finalJson);
        } catch { /* 下轮再试 */ }
      }
    } catch { /* 网络抖动下轮再试 */ }
    if (['completed', 'succeeded', 'success', 'finished', 'done'].includes(status)) break;
    if (['failed', 'error', 'cancelled', 'canceled'].includes(status)) {
      return fail(`视频任务失败（taskId=${taskId}）：${JSON.stringify(finalJson).slice(0, 400)}`);
    }
  }
  if (!['completed', 'succeeded', 'success', 'finished', 'done'].includes(status)) {
    return ok(JSON.stringify({
      ok: false,
      pending: true,
      model,
      taskId,
      status: status || 'processing',
      note: `视频任务已提交且仍在处理中（等待 ${waitMinutes} 分钟未完成）。可用 api_video_status 工具传 taskId=${taskId} 继续查询，不要重复提交同样的任务。`,
    }));
  }

  // 3) 拿视频地址（响应带 url 优先；否则试 /content 直下）
  const remoteUrl = extractVideoUrl(finalJson);
  let localFile = '';
  let localUrl = '';
  try {
    let buf: Buffer | null = null;
    if (remoteUrl) {
      try {
        buf = await downloadBinary(remoteUrl, 300000);
      } catch {
        // 产物 CDN 域名（platform-outputs.*）可能本机直连不通（2026-09-15 实测：
        // agnes-ai.com 主域 200，platform-outputs.agnes-ai.space 连接超时），
        // 此时回退主域 /content 端点直下——它挂在 API 主域上，与提交/轮询同源可达
        buf = null;
      }
    }
    if (!buf || buf.length === 0) {
      const res = await fetchWithTimeout(`${baseUrl}/v1/videos/${taskId}/content`, {
        headers: { Authorization: `Bearer ${pollKey}` },
      }, 300000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
    }
    if (buf.length > 0) {
      const target = mediaTarget({ conversationId, kind: 'videos' });
      await mkdir(target.dir, { recursive: true });
      const file = joinAnyPath(target.dir, `video-${Date.now()}${extFromUrl(remoteUrl, '.mp4')}`);
      await writeFile(file, buf);
      localFile = file;
      localUrl = `${target.urlBase}/${basenameAnyPath(file)}`;
    }
  } catch (e: unknown) {
    logger.warn(`[media] 生视频产物落盘失败（来源：${remoteUrl ? '远端地址' : '上游直出'}）：${e instanceof Error ? e.message : String(e)}`);
  }

  return ok(JSON.stringify({
    ok: true,
    type: 'video',
    model,
    taskId,
    status,
    url: localUrl || remoteUrl,
    description: `${prompt}（${seconds} 秒 · ${size}）`,
    file: localFile || undefined,
  }));
}

async function mediaVideoStatus(args: Record<string, unknown>, userId?: string | null, conversationId?: string): Promise<MpcToolExecutionResult> {
  const taskId = str(args, 'taskId').trim();
  if (!taskId) return fail('taskId 为必填项');

  // 本地 ComfyUI 任务补查：comfyui 的 prompt_id 不是云端 taskId，走本地 history 通道。
  // 用 engine 参数或 taskId 前缀（comfyui-）识别，避免误判云端任务。
  const isComfy = str(args, 'engine').trim().toLowerCase() === 'comfyui' || taskId.startsWith('comfyui-');
  if (isComfy) {
    const rawId = taskId.startsWith('comfyui-') ? taskId.slice('comfyui-'.length) : taskId;
    try {
      const polled = await pollWorkflow(rawId, { timeoutMs: 5000, intervalMs: 1000 });
      if (polled.status === 'running') return ok(JSON.stringify({ ok: true, status: 'running', taskId }));
      if (!polled.ok || !polled.outputs?.length) return fail(`本地视频任务未完成：${polled.error || '无产物'}`);
      const bytes = await fetchOutput(polled.outputs[0]);
      const res = await finalizeComfyuiOutput(bytes, 'video', '', conversationId);
      // 补上 taskId 让模型知道补查的是哪条（ok() 把 JSON 放在 content[0].text）
      try {
        const parsed = JSON.parse(res.content?.[0]?.text || '{}');
        parsed.taskId = taskId;
        return ok(JSON.stringify(parsed));
      } catch { return res; }
    } catch (e) {
      return fail(`本地视频任务补查失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const ctx = resolveMediaPlatform(args, userId);
  if (!ctx.ok) return fail(ctx.error);
  const { baseUrl, keys } = ctx;
  if (!keys.length) return fail('未找到该平台的 API Key');
  // 任务归属提交它的 key；这里不知道是哪把，逐把试到命中（task_not_exist 换下一把）
  let lastErr = '';
  for (const key of keys) {
    const res = await fetchWithTimeout(`${baseUrl}/v1/videos/${taskId}`, {
      headers: { Authorization: `Bearer ${key}` },
    }, 30000).catch(() => null);
    if (!res) { lastErr = '网络错误'; continue; }
    const text = await res.text();
    if (!res.ok) { lastErr = `HTTP ${res.status}: ${text.slice(0, 200)}`; continue; }
    try {
      const j = JSON.parse(text);
      const st = taskStatus(j);
      const remoteUrl = extractVideoUrl(j);
      // 补查到已完成却没落过盘的视频，就地补落盘 —— 任务超时后模型都会走这里补查，
      // 不补的话产物永远停在远程 url（CDN 直连不通时连画面都没有）
      let localFile = '';
      let localUrl = '';
      if (['completed', 'succeeded', 'success', 'finished', 'done'].includes(st)) {
        try {
          let buf: Buffer | null = null;
          if (remoteUrl) {
            try { buf = await downloadBinary(remoteUrl, 300000); } catch { buf = null; }
          }
          if (!buf || buf.length === 0) {
            const r2 = await fetchWithTimeout(`${baseUrl}/v1/videos/${taskId}/content`, {
              headers: { Authorization: `Bearer ${key}` },
            }, 300000);
            if (r2.ok) buf = Buffer.from(await r2.arrayBuffer());
          }
          if (buf && buf.length > 0) {
            const target = mediaTarget({ conversationId, kind: 'videos' });
            await mkdir(target.dir, { recursive: true });
            const file = joinAnyPath(target.dir, `video-${Date.now()}${extFromUrl(remoteUrl, '.mp4')}`);
            await writeFile(file, buf);
            localFile = file;
            localUrl = `${target.urlBase}/${basenameAnyPath(file)}`;
          }
        } catch { /* 补落盘失败不影响状态查询结果 */ }
      }
      return ok(JSON.stringify({
        taskId, status: st,
        // 补落盘成功时给完整媒体契约，前端卡片与文件登记按新生成同样处理
        ...(localUrl ? { ok: true, type: 'video', url: localUrl, file: localFile } : {}),
        ...(localUrl ? {} : { remoteUrl: remoteUrl || undefined }),
        ...(localFile ? {} : { raw: j }),
      }));
    } catch {
      lastErr = `响应不是合法 JSON：${text.slice(0, 200)}`;
    }
  }
  return fail(`查询失败：${lastErr}`);
}


export async function executeApiTool(
  name: string,
  args: Record<string, unknown>,
  userId?: string,
  agentId?: string,
  /** 任务级显式挂载（前端随 /llm/tasks 下发）；给出时优先于 server agent 表读取 */
  explicitOntologyIds?: string[],
  /** 当前会话 ID：空间记忆类工具用它解析默认空间（会话归属哪个空间就读写哪个空间） */
  conversationId?: string,
  /** 当前会话工作目录：代码语义检索等工具用它解析相对路径（调用方算好直接传，core 同一取向） */
  workspaceDir?: string | null,
  /** 服务端派生的执行域；托管网络版强制固定到用户受管工作区。 */
  executionProfile?: ExecutionProfile,
): Promise<MpcToolExecutionResult> {
  try {
    name = canonicalToolName(name);
    const effectiveProfile = executionProfile || getExecutionProfile();
    const hosted = isHostedNetworkProfile(effectiveProfile);
    const effectiveWorkspaceDir = hosted
      ? (workspaceDir || hostedWorkspaceRootForUser(userId || 'guest'))
      : (workspaceDir || serverState.workspaceDir || null);
    switch (name) {
      // ── 任务看板（议题层）──────────────────────────────────────────────
      // 闸门全在 services/task-board.ts：这里只把「谁在哪个会话/哪个目录」交下去。
      case 'api_board_issue_list': {
        const uid = requireUser(userId);
        return ok(boardListIssues(uid, {
          projectId: str(args, 'projectId') || undefined,
          status: str(args, 'status') || undefined,
          priority: str(args, 'priority') || undefined,
          label: str(args, 'label') || undefined,
          query: str(args, 'query') || undefined,
          limit: Number(args.limit) > 0 ? Number(args.limit) : undefined,
        }));
      }
      case 'api_board_issue_get': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}（先用 api_board_issue_list 查编号）`);
        return ok(boardIssueDetail(uid, issue.id));
      }
      case 'api_board_issue_create': {
        const uid = requireUser(userId);
        return ok(boardCreateIssue(uid, {
          projectId: str(args, 'projectId'),
          title: str(args, 'title'),
          description: str(args, 'description'),
          status: str(args, 'status') || 'todo',
          priority: str(args, 'priority') || 'medium',
          labels: args.labels,
        }));
      }
      case 'api_board_issue_claim': {
        const uid = requireUser(userId);
        return ok(boardClaimIssue(uid, str(args, 'issue'), {
          agentId,
          conversationId,
          workspacePath: hosted
            ? (effectiveWorkspaceDir || undefined)
            : (str(args, 'workspacePath') || effectiveWorkspaceDir || undefined),
          expectedVersion: args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
        }));
      }
      case 'api_board_issue_move': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}`);
        // 验收权归用户：智能体不能自己把议题置成 done（否则「等你确认」形同虚设）
        if (str(args, 'status') === 'done' && issue.status !== 'in_review') {
          return fail('「完成」只能由用户在看板上点「验收通过」；写完验证记录后请把状态移到 in_review');
        }
        return ok(boardMoveIssue(
          uid,
          issue.id,
          str(args, 'status'),
          args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
        ));
      }
      case 'api_board_issue_comment': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}`);
        return ok(boardAddComment(uid, issue.id, {
          kind: str(args, 'kind') || 'note',
          body: str(args, 'body'),
          verification: (args.verification as Record<string, unknown> | undefined) || undefined,
          authorKind: 'agent',
        }));
      }
      case 'api_board_project_readme_get': {
        return ok(boardProjectReadme(requireUser(userId), str(args, 'projectId') || undefined));
      }
      case 'api_board_issue_assign': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}`);
        return ok(boardAssignIssue(
          uid,
          issue.id,
          args.assignees,
          args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
        ));
      }
      case 'api_board_issue_review': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}`);
        return ok(boardSubmitForReview(uid, issue.id, {
          reviewer: args.reviewer,
          expectedVersion: args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
        }));
      }
      case 'api_board_issue_reject': {
        const uid = requireUser(userId);
        const issue = boardFindIssue(uid, str(args, 'issue'));
        if (!issue) return fail(`议题不存在：${str(args, 'issue')}`);
        return ok(boardRejectToDev(uid, issue.id, {
          reason: args.reason,
          dev: args.dev,
          createBug: args.createBug,
          expectedVersion: args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
        }));
      }
      // Agent
      // ★ 归属与可见性必须与 `routes/agents.ts` / `services/mode-team-service.ts` 同口径
      //   （owner ∪ is_public ∪ ACL）。2026-12-16 修两处真实缺陷：
      //   ① create 的 INSERT **漏写 user_id** → 模型造出来的智能体对自己都查不到
      //      （loadVisibleAgents 过滤 user_id），team_connect 直接报"智能体不存在、无权访问"
      //      = 「一句话建群」在真机必然跑不通；
      //   ② list/get/update/delete **无归属过滤** → multi 模式下能列出、改删他人智能体（越权）。
      //   单机 guest 模式 uid 恒为 'guest'，行为不变（内置智能体就归 guest）。
      case 'api_agent_list': {
        const uid = requireUser(userId);
        const visibleWhere = `(user_id = ? OR is_public = 1 OR ${aclExistsSql('agent', 'agent.id')})`;
        try {
          return ok(db.prepare(
            `SELECT id, name, description, type, version, category, is_public, is_builtin
               FROM agent WHERE ${visibleWhere}
              ORDER BY is_default DESC, is_builtin DESC, created_at DESC`,
          ).all(uid, uid, uid, uid, uid));
        } catch {
          // RBAC/ACL 表未就绪（单测/极简环境）：退化为 owner ∪ public，与团队视图同款兜底
          return ok(db.prepare(
            `SELECT id, name, description, type, version, category, is_public, is_builtin
               FROM agent WHERE user_id = ? OR is_public = 1
              ORDER BY is_default DESC, is_builtin DESC, created_at DESC`,
          ).all(uid, uid));
        }
      }
      case 'api_agent_get': {
        const uid = requireUser(userId);
        const row = db.prepare('SELECT * FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)')
          .get(str(args, 'id'), uid, uid);
        return row ? ok(row) : fail(`智能体不存在或不可见：${str(args, 'id')}`);
      }
      case 'api_agent_create': {
        const uid = requireUser(userId);
        const name = str(args, 'name').trim();
        if (!name) return fail('api_agent_create 的 name 为必填项');
        const id = uuid();
        const ts = Date.now();
        // 一次建好就可用：挂载入参直接写进对应列（省一轮 api_agent_mount），
        // mode 写进 config_json（团队搜索按 mode 加权，`parseMode` 读的就是这里）。
        const cfg = obj(args, 'config');
        const mode = str(args, 'mode');
        if (mode && !cfg.mode) cfg.mode = mode;
        db.prepare(
          `INSERT INTO agent (id, user_id, name, description, system_prompt, type, workflow_json, inputs_schema_json, config_json,
                              agent_kind, category, builtin_tool_ids, custom_tool_ids, mcp_tool_mounts, skill_ids, sub_agent_ids,
                              is_public, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '{"nodes":[],"edges":[]}', ?, ?, ?, ?, ?, ?, '[]', ?, ?, 0, 1, ?, ?)`,
        ).run(
          id,
          uid,
          name,
          str(args, 'description') || null,
          str(args, 'systemPrompt') || null,
          str(args, 'type') || 'harness',
          JSON.stringify(obj(args, 'inputsSchema') || {}),
          JSON.stringify(cfg),
          str(args, 'agentKind') === 'sub' ? 'sub' : 'main',
          str(args, 'category') || null,
          JSON.stringify(arr(args, 'builtinToolIds')),
          JSON.stringify(arr(args, 'customToolIds')),
          JSON.stringify(arr(args, 'skillIds')),
          JSON.stringify(arr(args, 'subAgentIds')),
          ts,
          ts,
        );
        const created = db.prepare('SELECT * FROM agent WHERE id = ?').get(id) as any;
        return ok({
          ...created,
          note: `已创建智能体「${created?.name || name}」(id: \`${id}\`)，归属当前用户、立即可见。`
            + `下一步：team_connect({targetAgentId:"${id}", accessMode:"interactive"}) 拉进当前会话团队，即可 call_agent 委派。`,
        });
      }
      case 'api_agent_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        // 只许改本人的（内置/他人智能体走管理页），避免模型误改系统默认助理
        const owned = db.prepare('SELECT id, name, is_builtin FROM agent WHERE id = ? AND user_id = ?').get(id, uid) as any;
        if (!owned) return fail('智能体不存在或不属于当前用户（内置与他人创建的智能体请在管理页调整）');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(args.name); }
        if (args.description !== undefined) { sets.push('description = ?'); vals.push(args.description); }
        if (args.systemPrompt !== undefined) { sets.push('system_prompt = ?'); vals.push(args.systemPrompt); }
        if (!sets.length) return fail('没有要修改的字段（可传 name / description / systemPrompt）');
        sets.push('updated_at = ?');
        vals.push(Date.now(), id);
        db.prepare(`UPDATE agent SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals, uid);
        return ok(db.prepare('SELECT * FROM agent WHERE id = ?').get(id));
      }
      case 'api_agent_delete': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const r = db.prepare('DELETE FROM agent WHERE id = ? AND user_id = ?').run(id, uid) as { changes?: number };
        if (!Number(r?.changes || 0)) return fail('未删除：智能体不存在或不属于当前用户（内置/他人创建的不可由模型删除）');
        return ok({ deleted: true, id });
      }
      case 'api_agent_mount': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        // 同 update 口径：挂载改的是智能体本体（影响其全部会话），只许改自己的
        const owned = db.prepare('SELECT id FROM agent WHERE id = ? AND user_id = ?').get(id, uid);
        if (!owned) return fail('智能体不存在或不属于当前用户，不能改它的挂载配置');
        db.prepare(
          `UPDATE agent SET builtin_tool_ids = ?, custom_tool_ids = ?, mcp_tool_mounts = ?, skill_ids = ?, sub_agent_ids = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
        ).run(
          JSON.stringify(arr(args, 'builtinToolIds')),
          JSON.stringify(arr(args, 'customToolIds')),
          JSON.stringify(arr(args, 'mcpToolMounts')),
          JSON.stringify(arr(args, 'skillIds')),
          JSON.stringify(arr(args, 'subAgentIds')),
          Date.now(),
          id,
          uid,
        );
        return ok(db.prepare('SELECT * FROM agent WHERE id = ?').get(id));
      }

      // Conversation
      case 'api_conversation_list': {
        const uid = requireUser(userId);
        // ★ 只列正常会话：归档/回收站里的会话不该被模型看见（看见了就可能被调用、被引用、
        //   被当成"用户当前的会话"注入上下文）。用户把它们收起来就是因为不想再被打扰。
        return ok(db.prepare(
          `SELECT * FROM conversation WHERE user_id = ? AND ${lifecycleClause('active')} ORDER BY updated_at DESC`,
        ).all(uid));
      }
      case 'api_conversation_get':
        // 已删除（回收站）的会话对模型不可见；已归档仍可读（只读语义：查得到，但前端禁止发新消息）
        return ok(db.prepare('SELECT * FROM conversation WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(str(args, 'id'), requireUser(userId)) || null);
      case 'api_conversation_create': {
        const uid = requireUser(userId);
        const id = uuid();
        const ts = Date.now();
        db.prepare(
          `INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?)`,
        ).run(id, uid, str(args, 'title'), str(args, 'agentId') || null, str(args, 'platformId') || null, str(args, 'modelId') || null, str(args, 'spaceId') || null, ts, ts);
        return ok(db.prepare('SELECT * FROM conversation WHERE id = ?').get(id));
      }
      case 'api_conversation_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.title !== undefined) { sets.push('title = ?'); vals.push(args.title); }
        if (args.pinned !== undefined) { sets.push('pinned = ?'); vals.push(args.pinned ? 1 : 0); }
        sets.push('updated_at = ?');
        vals.push(Date.now(), id, uid);
        db.prepare(`UPDATE conversation SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM conversation WHERE id = ?').get(id));
      }
      case 'api_conversation_delete': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        // ★ 2026-10-16：模型的删除改为**软删进回收站**（此前是真删 message + conversation）。
        //   模型是在用户没点头的情况下替用户做决定的一方，它造成的后果必须是可恢复的 ——
        //   真删一旦发生，用户连"为什么会没了"都没地方找。清理清单走统一出口，不在工具层重写。
        const moved = softDeleteRow(id, uid);
        return ok({ deleted: moved, trashed: moved });
      }

      /**
       * api_conversation_setup —— 让模型设置**当前会话**的智能体 / 技能 / 工作模式。
       *
       * ★★ 为什么需要（2026-09-27 用户要求「智能体可以自己设置当前会话的智能体和 skill 和工作流程」）：
       *   用户在对话里说"你现在按翻译助手来""这个会话挂上口播技能""切到工作流模式"时，
       *   此前只能让用户自己去 UI 里点。让模型能直接落这个决定，它才能当场按新身份继续干活。
       *
       * ★ 「工作流程」= 把会话切到**工作流型智能体**（`type='workflow'`，如短剧流水线 / 小说改写流水线）
       *   或切到工作流模式（mode='wf'）。两种都在这里做：agentId 传工作流型智能体即可。
       * ★ 缺省操作**当前会话**（模型基本不需要知道会话 id，且知道也不该乱设别人的）。
       *
       * ★★ 三条必须校验的（否则是静默失效）：
       *   ① 智能体必须存在且属于本用户（或公开）—— 否则设了个悬空 id，
       *      后端查不到 agent 行 → **工具挂载/子智能体/技能全线静默降级为空**（项目里踩过）；
       *   ② 技能 id 必须真实存在 —— 悬空 skill 不会报错，只是不注入；
       *   ③ mode 必须是合法值 —— 非法值会让会话在哪个模式列表里都看不到。
       *   三条都**明确报错并给可选值**，不静默吞。
       */
      case 'api_conversation_setup': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId') || conversationId || '';
        if (!cid) return fail('当前没有会话可设置（请在对话中调用，或显式传 conversationId）');
        const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, uid);
        if (!conv) return fail('会话不存在或不属于当前用户');

        const applied: Record<string, unknown> = {};
        const denied: string[] = [];

        // ── 智能体（含"切工作流"：工作流型智能体就是 type='workflow'）──
        if (args.agentId !== undefined) {
          const aid = str(args, 'agentId');
          const row = db
            .prepare("SELECT id, name, type, agent_kind FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)")
            .get(aid, uid) as { id: string; name: string; type: string; agent_kind: string } | undefined;
          if (!row) {
            return fail(`智能体「${aid}」不存在或不可用。可用 list_sub_agents / api_agent_list 查看可选智能体`);
          }
          // ★ 工作流型智能体不能作为会话智能体：它在 ReAct 循环里没有 system_prompt 与工具，
          //   会被当成"你是一个智能助手 + 零工具"跑出一段无关空谈（且不报错）。
          //   这是既有约束（llm-task-manager 里有专门拦截），这里提前拦掉并给出正确用法。
          if (row.type === 'workflow') {
            denied.push(
              `「${row.name}」是工作流型智能体，不能直接作为会话智能体（它没有对话人格与工具）。` +
              `正确用法：用 wf_${row.id} 工具运行它，或让当前会话通过 call_agent 委派。`,
            );
          } else {
            db.prepare('UPDATE conversation SET agent_id = ? WHERE id = ?').run(aid, cid);
            applied.agentId = aid;
            applied.agentName = row.name;
          }
        }

        // ── 技能（会话级挂载；与 agent 挂载取并集）──
        if (args.skillIds !== undefined) {
          const raw = Array.isArray(args.skillIds) ? args.skillIds.map(String) : [];
          const valid: string[] = [];
          const unknown: string[] = [];
          for (const sk of raw) {
            const hit = db.prepare('SELECT id FROM skill WHERE id = ? AND enabled = 1').get(sk);
            if (hit) valid.push(sk); else unknown.push(sk);
          }
          if (unknown.length) {
            return fail(
              `技能不存在或已禁用：${unknown.join('、')}。可用 api_skill_list 查看可选技能。` +
              (valid.length ? `（可用的部分未写入，请修正后重试）` : ''),
            );
          }
          db.prepare('UPDATE conversation SET skill_ids_json = ? WHERE id = ?').run(JSON.stringify(valid), cid);
          applied.skillIds = valid;
        }

        // ── 自定义工具（会话级挂载；与 agent 挂载取并集）──
        // ★ 为什么需要（2026-09-28）：模型用 api_custom_tool_create 造了个工具后，
        //   此前只能靠 api_agent_mount 改**智能体本体**（影响该智能体所有会话），粒度不对。
        //   这里提供会话级挂载，让"临时造的工具只作用于当前会话"。
        if (args.customToolIds !== undefined) {
          const raw = Array.isArray(args.customToolIds) ? args.customToolIds.map(String) : [];
          const valid: string[] = [];
          const unknown: string[] = [];
          for (const ct of raw) {
            const hit = db.prepare('SELECT id FROM custom_tool WHERE id = ? AND (user_id = ? OR is_public = 1) AND enabled = 1').get(ct, uid);
            if (hit) valid.push(ct); else unknown.push(ct);
          }
          if (unknown.length) {
            return fail(
              `自定义工具不存在、已禁用或不属于当前用户：${unknown.join('、')}。可用 api_custom_tool_list 查看。` +
              (valid.length ? `（可用的部分未写入，请修正后重试）` : ''),
            );
          }
          db.prepare('UPDATE conversation SET custom_tool_ids_json = ? WHERE id = ?').run(JSON.stringify(valid), cid);
          applied.customToolIds = valid;
        }

        // ── 工作模式（office / dev / ops / sec / wf / clip / shop）──
        if (args.mode !== undefined) {
          // ★ 与 routes/conversations.ts 的白名单必须同集：漏一个（如 clip/shop）
          //   会让模型"切模式"被拒，而用户侧表现为「说了切到剪辑模式但没生效」。
          //   运行时插件贡献的模式（后装 .yzp）动态并入，停用即消失。
          const MODES = ['office', 'dev', 'ops', 'sec', 'wf', 'clip', 'shop', ...runtimePluginModes()];
          const m = str(args, 'mode');
          if (!MODES.includes(m)) {
            return fail(`未知的工作模式「${m}」。可选值：${MODES.join('、')}（wf = 工作流模式、clip = 剪辑模式、shop = 店铺运营模式）`);
          }
          db.prepare('UPDATE conversation SET mode = ? WHERE id = ?').run(m, cid);
          applied.mode = m;
        }

        if (!Object.keys(applied).length && !denied.length) {
          return fail('没有要设置的项：请至少传 agentId / skillIds / mode 之一');
        }
        db.prepare('UPDATE conversation SET updated_at = ? WHERE id = ?').run(Date.now(), cid);

        // ★★ 一项都没落地 → 必须返回**失败**，不能只把原因塞在 rejected 里配 isError:false。
        //   实测（2026-09-27）：只传一个工作流型智能体时返回 `applied:{} + rejected:[…] + isError:false`，
        //   模型很可能当成"设置成功"继续往下跑 —— 换身份失败却以为换成功了，
        //   比直接报错更难发现（与项目里"静默失效"同一类问题）。
        if (!Object.keys(applied).length && denied.length) {
          return fail(denied.join('\n'));
        }

        return ok({
          conversationId: cid,
          applied,
          ...(denied.length ? { rejected: denied } : {}),
          note: denied.length
            ? '部分设置被拒绝（见 rejected），其余已生效。'
            : '已生效；下一轮对话起按新的智能体/技能/模式执行（技能与智能体挂载取并集）。',
        });
      }
      case 'api_conversation_file_list': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId');
        const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, uid);
        if (!conv) return fail('会话不存在');
        return ok(db.prepare('SELECT * FROM conversation_file WHERE conversation_id = ? ORDER BY category ASC, created_at ASC').all(cid).map(rowToFile));
      }
      case 'api_conversation_file_add': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId');
        const conv = db.prepare('SELECT id, space_id FROM conversation WHERE id = ? AND user_id = ?').get(cid, uid) as any;
        if (!conv) return fail('会话不存在');
        const name = str(args, 'name');
        const fpath = str(args, 'path');
        if (!name || !fpath) return fail('name 和 path 为必填项');
        const id = uuid();
        db.prepare(
          `INSERT INTO conversation_file (id, conversation_id, user_id, space_id, name, path, category, mime_type, generator_model, size, source, message_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          cid,
          uid,
          conv.space_id || null,
          name,
          fpath,
          str(args, 'category') || 'intermediate',
          str(args, 'mimeType') || null,
          str(args, 'generatorModel') || null,
          num(args, 'size', 0),
          str(args, 'source') || 'agent',
          str(args, 'messageId') || null,
          Date.now(),
        );
        return ok(rowToFile(db.prepare('SELECT * FROM conversation_file WHERE id = ?').get(id)));
      }
      case 'api_conversation_file_update': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId');
        const fileId = str(args, 'fileId');
        const existing = db.prepare('SELECT * FROM conversation_file WHERE id = ? AND conversation_id = ? AND user_id = ?').get(fileId, cid, uid);
        if (!existing) return fail('文件不存在');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.category !== undefined) { sets.push('category = ?'); vals.push(args.category); }
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(args.name); }
        if (args.path !== undefined) { sets.push('path = ?'); vals.push(args.path); }
        if (sets.length > 0) {
          vals.push(fileId);
          db.prepare(`UPDATE conversation_file SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
        }
        return ok(rowToFile(db.prepare('SELECT * FROM conversation_file WHERE id = ?').get(fileId)));
      }
      case 'api_conversation_file_delete': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId');
        const fileId = str(args, 'fileId');
        const existing = db.prepare('SELECT * FROM conversation_file WHERE id = ? AND conversation_id = ? AND user_id = ?').get(fileId, cid, uid);
        if (!existing) return fail('文件不存在');
        db.prepare('DELETE FROM conversation_file WHERE id = ?').run(fileId);
        return ok({ deleted: true });
      }

      // Message
      case 'api_message_list': {
        const uid = requireUser(userId);
        return ok(db.prepare(
          'SELECT m.* FROM message m JOIN conversation c ON c.id = m.conversation_id WHERE m.conversation_id = ? AND m.user_id = ? ORDER BY m.created_at ASC',
        ).all(str(args, 'conversationId'), uid));
      }
      case 'api_message_send': {
        const uid = requireUser(userId);
        const cid = str(args, 'conversationId');
        const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(cid, uid);
        if (!conv) return fail('会话不存在');
        const id = uuid();
        const ts = Date.now();
        db.prepare(
          `INSERT INTO message (id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id, reasoning_content, tokens, created_at)
           VALUES (?, ?, ?, 'user', ?, NULL, NULL, NULL, 0, ?)`,
        ).run(id, cid, uid, str(args, 'content'), ts);
        db.prepare('UPDATE conversation SET updated_at = ? WHERE id = ?').run(ts, cid);
        return ok(db.prepare('SELECT * FROM message WHERE id = ?').get(id));
      }
      case 'api_message_delete': {
        const uid = requireUser(userId);
        db.prepare('DELETE FROM message WHERE id = ? AND user_id = ?').run(str(args, 'id'), uid);
        // ★ Octop 对照优化 ⑥：被删消息若是活跃记忆的证据来源，标记证据失效。
        markEvidenceLostForMessages(uid, [str(args, 'id')]);
        return ok({ deleted: true });
      }

      // Platform / model
      case 'api_platform_list':
        // 共享平台（is_public=1）一并可见
        return ok(db.prepare('SELECT * FROM platform WHERE user_id = ? OR is_public = 1 ORDER BY created_at DESC').all(requireUser(userId)));
      case 'api_platform_create': {
        const uid = requireUser(userId);
        const id = uuid();
        db.prepare(
          'INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
        ).run(id, uid, str(args, 'name'), str(args, 'protocol') || 'openai', str(args, 'apiUrl') || null, str(args, 'apiKeyEnc') || null, '{}', Date.now());
        return ok(db.prepare('SELECT * FROM platform WHERE id = ?').get(id));
      }
      case 'api_platform_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(args.name); }
        if (args.apiUrl !== undefined) { sets.push('api_url = ?'); vals.push(args.apiUrl); }
        sets.push('updated_at = ?');
        vals.push(Date.now(), id, uid);
        db.prepare(`UPDATE platform SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM platform WHERE id = ?').get(id));
      }
      case 'api_platform_delete': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        db.prepare('DELETE FROM model WHERE platform_id = ? AND user_id = ?').run(id, uid);
        db.prepare('DELETE FROM platform WHERE id = ? AND user_id = ?').run(id, uid);
        return ok({ deleted: true });
      }
      case 'api_model_list': {
        const uid = requireUser(userId);
        if (str(args, 'platformId')) return ok(db.prepare(`SELECT * FROM model WHERE platform_id = ? AND (user_id = ? OR platform_id IN (SELECT id FROM platform WHERE is_public = 1) OR is_public = 1) ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at DESC`).all(str(args, 'platformId'), uid));
        return ok(db.prepare(`SELECT * FROM model WHERE user_id = ? OR platform_id IN (SELECT id FROM platform WHERE is_public = 1) OR is_public = 1 ORDER BY ${modelPriorityOrderSql()}, is_default DESC, created_at DESC`).all(uid));
      }
      case 'api_model_create': {
        const uid = requireUser(userId);
        const id = uuid();
        const newModelId = str(args, 'modelId');
        const caps = Array.isArray(args.capabilities) ? (args.capabilities as string[]) : [];
        db.prepare(
          'INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)',
        ).run(id, str(args, 'platformId'), uid, newModelId, str(args, 'alias') || null, str(args, 'type') || 'llm', num(args, 'contextWindow', DEFAULT_CONTEXT_WINDOW),
          JSON.stringify(caps.length ? caps : inferCapabilitiesFromModelId(newModelId)), '{}', str(args, 'description') || null, Date.now());
        return ok(db.prepare('SELECT * FROM model WHERE id = ?').get(id));
      }
      case 'api_model_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.alias !== undefined) { sets.push('alias = ?'); vals.push(args.alias); }
        if (args.enabled !== undefined) { sets.push('enabled = ?'); vals.push(args.enabled ? 1 : 0); }
        if (args.type !== undefined) { sets.push('type = ?'); vals.push(args.type); }
        if (args.contextWindow !== undefined) { sets.push('context_window = ?'); vals.push(args.contextWindow); }
        if (args.description !== undefined) { sets.push('description = ?'); vals.push(args.description); }
        if (sets.length === 0) return ok(db.prepare('SELECT * FROM model WHERE id = ?').get(id));
        vals.push(id, uid);
        db.prepare(`UPDATE model SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM model WHERE id = ?').get(id));
      }
      case 'api_model_delete': {
        db.prepare('DELETE FROM model WHERE id = ? AND user_id = ?').run(str(args, 'id'), requireUser(userId));
        return ok({ deleted: true });
      }

      // MCP servers
      case 'api_mcp_server_list':
        return ok(db.prepare('SELECT * FROM mcp_server WHERE user_id = ? ORDER BY created_at DESC').all(requireUser(userId)));
      case 'api_mcp_server_create': {
        const uid = requireUser(userId);
        const id = uuid();
        db.prepare(
          `INSERT INTO mcp_server (id, user_id, name, transport, command, args_json, env_json, url, headers_json, auto_reconnect, reconnect_interval, auto_connect, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, 5000, 0, ?)`,
        ).run(id, uid, str(args, 'name'), str(args, 'transport'), str(args, 'command') || null, JSON.stringify(arr(args, 'args')), JSON.stringify(obj(args, 'env')), str(args, 'url') || null, Date.now());
        return ok(db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(id));
      }
      case 'api_mcp_server_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(args.name); }
        if (args.url !== undefined) { sets.push('url = ?'); vals.push(args.url); }
        if (sets.length === 0) return ok(db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(id));
        vals.push(id, uid);
        db.prepare(`UPDATE mcp_server SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(id));
      }
      case 'api_mcp_server_delete':
        db.prepare('DELETE FROM mcp_server WHERE id = ? AND user_id = ?').run(str(args, 'id'), requireUser(userId));
        return ok({ deleted: true });
      case 'api_mcp_tool_list': {
        const uid = requireUser(userId);
        const serverId = str(args, 'serverId');
        const owned = db.prepare('SELECT id FROM mcp_server WHERE id = ? AND user_id = ?').get(serverId, uid);
        if (!owned) return fail('MCP 服务不存在或无权访问');
        return ok(db.prepare('SELECT * FROM mcp_tool WHERE mcp_server_id = ?').all(serverId));
      }
      case 'api_mcp_tool_toggle': {
        const uid = requireUser(userId);
        const serverId = str(args, 'serverId');
        const owned = db.prepare('SELECT id FROM mcp_server WHERE id = ? AND user_id = ?').get(serverId, uid);
        if (!owned) return fail('MCP 服务不存在或无权修改');
        db.prepare('UPDATE mcp_tool SET enabled = ? WHERE mcp_server_id = ? AND name = ?').run(args.enabled ? 1 : 0, serverId, str(args, 'toolName'));
        return ok({ updated: true });
      }

      // Page Assets
      case 'api_page_asset_list': {
        const uid = requireUser(userId);
        return ok(listPageAssets(uid, {
          query: str(args, 'query') || undefined,
          platform: str(args, 'platform') || undefined,
          capability: str(args, 'capability') || undefined,
          status: (str(args, 'status') || undefined) as any,
          includeDrafts: args.includeDrafts === true,
          page: Number(args.page) || 1,
          pageSize: Number(args.pageSize) || 50,
        }));
      }
      case 'api_page_asset_get': {
        const uid = requireUser(userId);
        return ok(getPageAsset(uid, str(args, 'assetId')));
      }
      case 'api_page_asset_resolve': {
        const uid = requireUser(userId);
        return ok(resolvePageAssets(uid, {
          capability: str(args, 'capability') || undefined,
          platform: str(args, 'platform') || undefined,
          url: str(args, 'url') || undefined,
        }));
      }
      case 'api_page_asset_create_draft': {
        const uid = requireUser(userId);
        return ok(createPageAssetDraft(uid, {
          spec: args.spec,
          expectedVersion: args.expectedVersion === undefined ? undefined : Number(args.expectedVersion),
          changeSummary: str(args, 'changeSummary') || undefined,
        }));
      }
      case 'api_page_asset_update_draft': {
        const uid = requireUser(userId);
        return ok(updatePageAssetDraft(uid, str(args, 'assetId'), {
          spec: args.spec,
          expectedVersion: Number(args.expectedVersion),
          changeSummary: str(args, 'changeSummary') || undefined,
        }));
      }
      case 'api_page_asset_validate': {
        const uid = requireUser(userId);
        return ok(validateStoredPageAsset(uid, str(args, 'assetId')));
      }
      case 'api_page_asset_activate': {
        const uid = requireUser(userId);
        return ok(activatePageAsset(
          uid,
          str(args, 'assetId'),
          Number(args.expectedVersion),
          str(args, 'changeSummary') || undefined,
        ));
      }
      case 'api_page_asset_archive': {
        const uid = requireUser(userId);
        return ok(archivePageAsset(uid, str(args, 'assetId')));
      }
      case 'api_page_asset_versions': {
        const uid = requireUser(userId);
        return ok(listPageAssetVersions(uid, str(args, 'assetId')));
      }
      case 'api_page_asset_probe': {
        const uid = requireUser(userId);
        return ok(probePageAsset(
          uid,
          str(args, 'assetId'),
          str(args, 'operationId') || undefined,
          obj(args, 'params'),
          str(args, 'url') || undefined,
        ));
      }
      case 'api_page_asset_rollback': {
        const uid = requireUser(userId);
        return ok(rollbackPageAssetDraft(uid, str(args, 'assetId'), Number(args.targetVersion)));
      }

      // Page Datasets（2026-12-19）
      case 'api_dataset_list': {
        const uid = requireUser(userId);
        return ok(listDatasets(uid, {
          query: str(args, 'query') || undefined,
          sourceKind: str(args, 'sourceKind') || undefined,
          page: Number(args.page) || 1,
          pageSize: Number(args.pageSize) || 50,
        }));
      }
      case 'api_dataset_get': {
        const uid = requireUser(userId);
        return ok(getDatasetPage(uid, str(args, 'id'), {
          page: Number(args.page) || 1,
          pageSize: Number(args.pageSize) || 10,
          filter: str(args, 'filter') || undefined,
          sortKey: str(args, 'sortKey') || undefined,
          sortDir: str(args, 'sortDir') === 'desc' ? 'desc' : 'asc',
        }));
      }
      case 'api_dataset_create': {
        const uid = requireUser(userId);
        return ok(createDataset(uid, {
          title: str(args, 'title'),
          columns: Array.isArray(args.columns) ? args.columns as any : [],
          rows: Array.isArray(args.rows) ? args.rows as any : [],
          sourceKind: (str(args, 'sourceKind') || 'browser') as any,
          url: str(args, 'url') || null,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        }));
      }
      case 'api_dataset_append': {
        const uid = requireUser(userId);
        return ok(appendRows(uid, str(args, 'id'), Array.isArray(args.rows) ? args.rows as any : []));
      }
      case 'api_dataset_delete': {
        const uid = requireUser(userId);
        deleteDataset(uid, str(args, 'id'));
        return ok({ deleted: true });
      }

      // Skill
      case 'api_skill_list':
        return ok(db.prepare('SELECT * FROM skill WHERE user_id = ? OR is_public = 1 ORDER BY created_at DESC').all(requireUser(userId)));
      case 'api_skill_get':
        return ok(db.prepare('SELECT * FROM skill WHERE id = ? AND (user_id = ? OR is_public = 1)').get(str(args, 'id'), requireUser(userId)) || null);
      case 'api_skill_toggle': {
        db.prepare('UPDATE skill SET enabled = ? WHERE id = ? AND user_id = ?').run(args.enabled ? 1 : 0, str(args, 'id'), requireUser(userId));
        return ok({ updated: true });
      }
      case 'api_skill_install': {
        const uid = requireUser(userId);
        const itemId = str(args, 'marketplaceId');
        const url = `/api/marketplace/skills/${encodeURIComponent(itemId)}`;
        const base = process.env.PUBLIC_BASE_URL || 'http://localhost:3001';
        const resp = await fetch(`${base}${url}`);
        const data = await resp.json();
        if (!data.success || !data.data) return fail('远程 Skill 不存在');
        const s = data.data;
        const id = uuid();
        db.prepare(
          'INSERT INTO skill (id, user_id, name, description, triggers_json, body, category, enabled, source, installs, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?)',
        ).run(id, uid, s.name, s.description || null, JSON.stringify(s.triggers || []), s.body, s.category || null, 'market', Date.now());
        return ok(db.prepare('SELECT * FROM skill WHERE id = ?').get(id));
      }
      case 'api_skill_delete':
        db.prepare('DELETE FROM skill WHERE id = ? AND user_id = ?').run(str(args, 'id'), requireUser(userId));
        return ok({ deleted: true });

      // Custom tool
      case 'api_custom_tool_list':
        return ok(db.prepare('SELECT * FROM custom_tool WHERE user_id = ? OR is_public = 1 ORDER BY created_at DESC').all(requireUser(userId)));
      case 'api_custom_tool_get':
        return ok(db.prepare('SELECT * FROM custom_tool WHERE id = ? AND user_id = ?').get(str(args, 'id'), requireUser(userId)) || null);
      case 'api_custom_tool_create': {
        const uid = requireUser(userId);
        const id = uuid();
        const ts = Date.now();
        // ★★ runtime 必须可由模型指定（2026-09-29 修）。
        //
        // 此前这里**硬编码 'node'** → 模型只能造 Node 工具，**造不出 Python 工具**，
        // 而 `runUserCode` 与 `custom_tool.runtime` 列**本来就支持 python**（python 走真子进程，
        // 有完整标准库与第三方包）。用户诉求「发现没工具就用 Python 搞一个挂上去」因此落不了地。
        // 现在：runtime 缺省 'node'，显式传 'python' 则按 python 建（执行侧 runUserCode 已分流）。
        const runtime = (() => {
          const r = str(args, 'runtime').trim().toLowerCase();
          return r === 'python' ? 'python' : 'node';
        })();
        // 依赖声明：node → npm 包名数组；python → pip 包名数组。
        // 只存声明，不在此处安装（安装走 api_custom_tool_run 的按需安装，见 installToolDependencies）。
        const deps = Array.isArray(args.dependencies) ? args.dependencies.map(String).filter(Boolean) : [];
        db.prepare(
          `INSERT INTO custom_tool (id, user_id, name, description, input_schema_json, output_schema_json, runtime, entry, code, dependencies_json, timeout, env_json, enabled, source, is_public, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, 'local', 0, ?, ?)`,
        ).run(
          id, uid, str(args, 'name'), str(args, 'description') || null,
          JSON.stringify(obj(args, 'inputSchema') || {}), null,
          runtime, str(args, 'entry'), str(args, 'code'),
          JSON.stringify(deps), num(args, 'timeout', 30000), ts, ts,
        );
        const created = db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(id) as any;
        // 回显时把「怎么调用它」一并给出：模型造完常常忘了要先挂载（会话级/智能体级）才能调用。
        return ok({
          ...created,
          _howToCall: [
            `已创建（runtime=${runtime}${deps.length ? `，声明依赖 ${deps.join(', ')}` : ''}）。要能调用还需两步：`,
            `1) 挂载：api_conversation_setup({ customToolIds: ["${id}"] }) 挂到当前会话（推荐，不污染智能体）；或 api_agent_mount 挂到智能体。`,
            `2) 下一轮对话即可用；也可用 api_custom_tool_execute({ id: "${id}", args: {...} }) 立即试跑。`,
            deps.length ? `依赖会在首次执行时按需安装（见执行结果回显）。` : '',
          ].filter(Boolean).join('\n'),
        });
      }
      case 'api_custom_tool_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.code !== undefined) { sets.push('code = ?'); vals.push(args.code); }
        if (args.description !== undefined) { sets.push('description = ?'); vals.push(args.description); }
        // 允许改 runtime / dependencies：造完发现"该用 python""漏声明了依赖"是常态，
        // 不许改就只能删了重建（工具 id 会变，已挂载的引用全失效）。
        if (args.runtime !== undefined) {
          const r = str(args, 'runtime').trim().toLowerCase();
          sets.push('runtime = ?'); vals.push(r === 'python' ? 'python' : 'node');
        }
        if (args.dependencies !== undefined) {
          const deps = Array.isArray(args.dependencies) ? args.dependencies.map(String).filter(Boolean) : [];
          sets.push('dependencies_json = ?'); vals.push(JSON.stringify(deps));
          // 依赖清单变了 → 清模块缓存，避免继续用旧版本加载的模块
          const { clearNodeModuleCache } = await import('../services/tool-deps.js');
          clearNodeModuleCache();
        }
        sets.push('updated_at = ?');
        vals.push(Date.now(), id, uid);
        db.prepare(`UPDATE custom_tool SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(id));
      }
      case 'api_custom_tool_delete':
        db.prepare('DELETE FROM custom_tool WHERE id = ? AND user_id = ?').run(str(args, 'id'), requireUser(userId));
        return ok({ deleted: true });
      case 'api_custom_tool_toggle':
        db.prepare('UPDATE custom_tool SET enabled = ? WHERE id = ? AND user_id = ?').run(args.enabled ? 1 : 0, str(args, 'id'), requireUser(userId));
        return ok({ updated: true });
      case 'api_builtin_tool_list':
        return ok(
          getBuiltinToolDefinitions(
            typeof args.category === 'string' && args.category.trim() ? args.category.trim() : undefined,
            num(args, 'page', 1),
            num(args, 'pageSize', MAX_TOOLS_PER_CATEGORY),
          ),
        );
      case 'tool_detail':
        return await toolDetail(str(args, 'name'), userId);
      case 'tool_search':
        return await toolSearch(args, userId, conversationId);
      // B1-3：单一功能分类目录；挂载即边界，支持按分类一次查询/激活一批工具族
      case 'tool_activate':
      case 'tool_catalog': {
        const action: ToolCatalogAction = name === 'tool_activate'
          ? 'activate'
          : ((str(args, 'action') || 'categories') as ToolCatalogAction);
        const mounted = mountedToolNamesForCatalog(userId, agentId, conversationId);
        const searchable = collectSearchableTools(userId);
        const access = loadAgentToolAccess(userId || '', agentId, conversationId);
        const authorized = hasAgentToolAccess(access)
          ? expandToolAccess(access, searchable.map((r) => r.name))
          : new Set<string>();
        const rows = filterCatalogByMounts(
          searchable,
          new Set<string>([...mounted, ...authorized]),
        );
        if (action === 'detail') {
          return await toolDetail(str(args, 'toolName') || str(args, 'name'), userId);
        }
        const catalog = new Map<string, { namespace: string; toolCount: number; examples: string[] }>();
        for (const row of rows) {
          const namespace = namespaceOfTool(row.name);
          if (!namespace) continue;
          const item = catalog.get(namespace) || { namespace, toolCount: 0, examples: [] };
          item.toolCount++;
          if (item.examples.length < 3) item.examples.push(row.name);
          catalog.set(namespace, item);
        }
        if (action === 'activate') {
          const state = getConversationToolState(conversationId);
          if (!state.conversationId) return fail('当前任务缺少 conversationId，无法激活工具命名空间');
          const requested = normalizeNamespace(str(args, 'namespace'));
          const category = str(args, 'category');
          const targets = category
            ? namespacesForCategory(category, rows)
            : requested ? [requested] : [];
          if (!targets.length) {
            if (requested && !catalog.has(requested)) {
              return fail(`命名空间不在当前智能体挂载内：${requested}。可用：${[...catalog.keys()].sort().join('、') || '无'}`);
            }
            return ok({
              action,
              activeNamespaces: state.activeNamespaces.map((item) => item.namespace),
              namespaces: [...catalog.values()].sort((a, b) => a.namespace.localeCompare(b.namespace)),
            hint: '传 category=<分类> 一次激活该分类工具族，或传 namespace=<命名空间>；激活后下一轮模型请求生效，最多同时保留 3 个。',
          });
        }
        const activated: string[] = [];
        const evicted: string[] = [];
        let lastState = state;
        for (const ns of targets) {
          const result = activateConversationToolNamespace(conversationId, ns);
          activated.push(ns);
          if (result.evicted) evicted.push(result.evicted);
          lastState = result.state;
        }
        const activatedSet = new Set(activated);
        const availableTools = rows
          .filter((row) => activatedSet.has(namespaceOfTool(row.name) || ''))
          .map((row) => row.name);
        return ok({
          action, activated, category: category || undefined, evicted,
          activeNamespaces: lastState.activeNamespaces.map((item) => item.namespace),
          availableTools,
          availableNextRequest: true,
          hint: `已激活 ${activated.join('、')}（${availableTools.length} 个工具：${availableTools.slice(0, 12).join('、')}${availableTools.length > 12 ? '…' : ''}）。执行面本轮即可直接调用；完整 schema 从下一轮模型请求起可见。`,
        });
        }
        const r = buildToolCatalog(rows, {
          action,
          category: str(args, 'category') || undefined,
          query: str(args, 'query') || undefined,
          page: num(args, 'page', 1),
        });
        return ok({ action: r.action, count: r.count, text: r.text });
      }
      case 'fact_register': {
        const kindRaw = str(args, 'kind');
        if (!isWorkingFactKind(kindRaw)) {
          return fail('kind 必须是 constraint / decision / failed');
        }
        const result = registerConversationWorkingFact(conversationId, {
          key: str(args, 'key'),
          value: str(args, 'value'),
          kind: kindRaw as WorkingFactKind,
        });
        return ok({
          registered: result.fact.key,
          kind: result.fact.kind,
          evictedKey: result.evictedKey,
          totalFacts: result.state.facts.length,
          hint: '已登记到当前会话；后续步骤会自动带上这条工作事实。',
        });
      }
      case 'fact_resolve': {
        const result = resolveConversationWorkingFact(conversationId, str(args, 'key'));
        return ok({
          key: str(args, 'key'),
          removed: result.removed,
          totalFacts: result.state.facts.length,
        });
      }

      // Marketplace
      case 'api_marketplace_sources':
        return ok(db.prepare('SELECT * FROM remote_marketplace WHERE user_id = ? ORDER BY created_at DESC').all(requireUser(userId)));
      case 'api_marketplace_add_source': {
        const uid = requireUser(userId);
        const id = uuid();
        db.prepare(
          'INSERT INTO remote_marketplace (id, user_id, name, type, base_url, auth_type, auth_config_enc, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
        ).run(id, uid, str(args, 'name'), str(args, 'type'), str(args, 'baseUrl'), str(args, 'authType') || 'none', null, Date.now());
        return ok(db.prepare('SELECT * FROM remote_marketplace WHERE id = ?').get(id));
      }
      case 'api_marketplace_delete_source':
        db.prepare('DELETE FROM remote_marketplace WHERE id = ? AND user_id = ?').run(str(args, 'id'), requireUser(userId));
        return ok({ deleted: true });
      case 'api_marketplace_browse': {
        const uid = requireUser(userId);
        const source = db.prepare('SELECT * FROM remote_marketplace WHERE id = ? AND user_id = ?')
          .get(str(args, 'sourceId'), uid) as any;
        if (!source) return fail('远程源不存在');
        const url = `${source.base_url.replace(/\/$/, '')}/api/marketplace/${source.type}s?page=${num(args, 'page', 1)}`;
        const resp = await fetchOutbound(url, {}, {
          profile: effectiveProfile,
          label: '远程商城地址',
        });
        return ok(await resp.json());
      }
      case 'api_marketplace_install': {
        const uid = requireUser(userId);
        const source = db.prepare('SELECT * FROM remote_marketplace WHERE id = ? AND user_id = ?')
          .get(str(args, 'sourceId'), uid) as any;
        if (!source) return fail('远程源不存在');
        const itemId = str(args, 'itemId');
        const url = `${source.base_url.replace(/\/$/, '')}/api/marketplace/${source.type}s/${encodeURIComponent(itemId)}`;
        const resp = await fetchOutbound(url, {}, {
          profile: effectiveProfile,
          label: '远程商城地址',
        });
        const data = await resp.json();
        if (!data.success || !data.data) return fail('远程项目不存在');
        return ok(data.data);
      }

      // Workspace
      //
      // ★★ 工作目录边界守卫（2026-10-01）：这两个工具此前接受**任意绝对路径** ——
      //   `listWorkspaceDir` 内部 `path.resolve(dirPath || workspaceDir || cwd)`，
      //   给了绝对路径就原样用（api-tool-executor.ts:3529）→ 只读会话也能枚举整个磁盘。
      //
      // ★ 为什么守卫放在这里（而主链路的 executeTool 里也有一次）：
      //   本函数是 `api_*` 工具的**唯一执行点**，有 4 个调用方
      //   （ReAct 主链路 / 工作流 / mcp registry / UI 试跑）。放在这里才不会漏。
      //   与主链路那次**共用同一份判据与同一份白名单**（services/path-guard 的模块级状态）
      //   → 主链路弹窗授权后，这里能读到白名单放行；工作流直调（无白名单）则 fail-safe 拒绝。
      //   —— 不是"两处各自判定"，而是"同一判据在不同入口的不同处置"（方案 §2.1 的设计）。
      case 'api_workspace_list_dir': {
        // ★ workspaceDir 基准统一为「会话工作目录 || 全局」（与另两个守卫 case 同一口径）：
        //   会话绑定了自己的工作目录时，允许根就该按它算 —— 此前这里只看全局，是漂移点。
        const deny = await guardApiToolPaths(
          'api_workspace_list_dir', args, effectiveWorkspaceDir, conversationId, userId, effectiveProfile,
        );
        if (deny) return fail(deny);
        return ok(await listWorkspaceDir(str(args, 'path'), effectiveWorkspaceDir));
      }
      case 'api_workspace_search_files':
        // 只接受 pattern、不接受路径 → 固定在当前用户/会话工作目录内。
        return ok(await searchWorkspaceFiles(str(args, 'pattern'), effectiveWorkspaceDir));

      case 'api_code_semantic_search': {
        // 语义代码检索（P1，2026-10-03）：embedding 管道接到代码库上
        const { searchWorkspaceCode } = await import('../services/code-index.js');
        const requestedRoot = str(args, 'path');
        const root = requestedRoot
          ? resolveAnyPath(
              requestedRoot,
              currentDeviceExecution()?.workspaceDir || effectiveWorkspaceDir || serverState.workspaceDir || process.cwd(),
            )
          : (effectiveWorkspaceDir || '');
        if (!root) return fail('未指定工作区（path），且当前会话没有工作目录。请先在会话里绑定工作目录。');
        const deny = await guardApiToolPaths(
          'api_code_semantic_search', args, effectiveWorkspaceDir, conversationId, userId, effectiveProfile,
        );
        if (deny) return fail(deny);
        const sr = await searchWorkspaceCode(
          root,
          str(args, 'query'),
          num(args, 'top_k', 8),
          Boolean(args.reindex),
        );
        if (!sr.ok) return fail(sr.reason || '语义检索不可用');
        const lines = sr.hits.map((h, i) =>
          `${i + 1}. [score ${h.score}] ${h.path}:${h.startLine}-${h.endLine}\n${h.snippet.split('\n').map((l) => '   ' + l).join('\n')}`,
        );
        const notes = sr.reason ? `\n说明: ${sr.reason}` : '';
        return ok(`语义检索「${str(args, 'query')}」：${sr.hits.length} 条命中（索引 ${sr.totalChunks} chunks）。${notes}\n\n${lines.join('\n\n') || '（无命中 —— 换个描述或用 file_grep 精确检索）'}`);
      }

      case 'api_code_definition': {
        // 精确跳转定义（P2-5，tsserver）：AST 版 code_refs 在 re-export 场景停在转发行，
        // 本工具走语言服务直接命中实现行。只读。
        const { tsserverDefinitionOnSurface, resolveTsserverPosition } = await import('../services/lsp-manager.js');
        const root = currentDeviceExecution()?.workspaceDir || effectiveWorkspaceDir || '';
        const rawFile = str(args, 'file');
        if (!rawFile) return fail('缺少 file 参数（要定位符号所在的文件）');
        const deny = await guardApiToolPaths(
          'api_code_definition', args, effectiveWorkspaceDir, conversationId, userId, effectiveProfile,
        );
        if (deny) return fail(deny);
        const absFile = isAnyAbsolutePath(rawFile) ? resolveAnyPath(rawFile) : resolveAnyPath(rawFile, root);
        if (!(await adapterFileExists(absFile))) return fail(`文件不存在：${absFile}`);
        // 项目根：优先最近含 tsconfig.json / package.json 的祖先目录（tsserver 靠它加载项目）
        let projRoot = root || dirnameAnyPath(absFile);
        try {
          let dir = dirnameAnyPath(absFile);
          while (dir && dir !== dirnameAnyPath(dir)) {
            if (await adapterFileExists(joinAnyPath(dir, 'tsconfig.json'))) { projRoot = dir; break; }
            if (await adapterFileExists(joinAnyPath(dir, 'package.json'))) projRoot = dir;
            dir = dirnameAnyPath(dir);
          }
        } catch { /* 探测失败用会话工作目录兜底 */ }
        const content = await readAdapterText(absFile);
        const line = num(args, 'line', 0);
        const pos = resolveTsserverPosition(content, line, args.column != null ? num(args, 'column', 0) : null, str(args, 'symbol') || null);
        if ('error' in pos) return fail(pos.error);
        const r = await tsserverDefinitionOnSurface(projRoot, absFile, line, pos.offset);
        if (!r.ok) return fail(r.error);
        if (!r.defs.length) {
          return ok(`未找到定义（${absFile}:${line} offset ${pos.offset}）。可能该位置是关键字/字面量，或符号来自未加载的类型声明；也可用 code_refs 做启发式兜底。`);
        }
        const rel = (f: string) => {
          try {
            if (!root) return f;
            const out = relativeAnyPath(root, f);
            return out.startsWith('..') ? f : out;
          } catch { return f; }
        };
        const list = r.defs.map((d, i) => `${i + 1}. ${rel(d.file)}:${d.line}:${d.column}  ${d.preview}`).join('\n');
        return ok(`定义位置（tsserver 精确跳转，来自 ${rel(absFile)}:${line}）：\n${list}`);
      }

      // Memory
      case 'api_memory_search': {
        const uid = requireUser(userId);
        const agentId = str(args, 'agentId');
        const topK = num(args, 'topK', 5);
        const scopeObj = obj(args, 'scope');
        const scope: MemoryScope | undefined = Object.keys(scopeObj).length
          ? {
              spaceId: str(scopeObj, 'spaceId') || undefined,
              agentId: str(scopeObj, 'agentId') || undefined,
              nodePath: str(scopeObj, 'nodePath') || undefined,
            }
          : undefined;
        const level = str(args, 'level') || 'L2';
        const includeTrace = args.includeTrace === true;
        // L0/L1：只看主题目录层，不读正文；L2（默认）：走条目召回
        if (level === 'L0' || level === 'L1') {
          const nodes = listMemoryNodes(uid, scope)
            .filter((n) => level === 'L0' ? !!n.abstract : !!n.overview)
            .slice(0, Math.max(1, Math.min(topK, 30)));
          return ok(nodes.map((n) => ({
            id: n.id, path: n.path, title: n.title,
            abstract: n.abstract || '', overview: level === 'L1' ? (n.overview || '') : undefined,
          })));
        }
        const items = await retrieveRelevantMemories(uid, agentId || null, str(args, 'query'), {
          topK, conversationId, scope, includeTrace,
        });
        if (items.length) bumpMemoryUsage(items.map((m) => m.id));
        const rows = items
          .map((m) => db.prepare('SELECT * FROM memory WHERE id = ? AND user_id = ?').get(m.id, uid))
          .filter(Boolean);
        return ok(includeTrace ? { items: rows, trace: items[0]?.trace || [] } : rows);
      }
      case 'api_memory_outline': {
        const uid = requireUser(userId);
        const scope: MemoryScope = {
          spaceId: str(args, 'spaceId') || undefined,
          agentId: str(args, 'agentId') || undefined,
          nodePath: str(args, 'nodePath') || undefined,
        };
        const nodes = listMemoryNodes(uid, scope).slice(0, 50);
        return ok(nodes.map((n) => ({
          id: n.id, path: n.path, title: n.title, kind: n.kind,
          abstract: n.abstract || '', version: n.version,
        })));
      }
      case 'api_memory_read': {
        const uid = requireUser(userId);
        const nodeId = str(args, 'nodeId');
        const nodePath = str(args, 'path');
        const node = nodeId
          ? getMemoryNode(nodeId, uid)
          : (nodePath ? getMemoryNodeByPath(nodePath, uid) : undefined);
        if (!node) return fail('未找到记忆节点，或节点不属于当前用户');
        const rows = db.prepare(
          `SELECT id, content, kind, created_at, last_used_at FROM memory
           WHERE user_id = ? AND node_id = ? AND COALESCE(status, 'active') = 'active'
           ORDER BY last_used_at DESC LIMIT ?`,
        ).all(uid, node.id, Math.max(1, Math.min(num(args, 'limit', 30), 100)));
        return ok({
          node: { id: node.id, path: node.path, title: node.title, kind: node.kind, abstract: node.abstract, overview: node.overview },
          memories: rows,
        });
      }
      case 'api_memory_list': {
        const uid = requireUser(userId);
        if (str(args, 'agentId')) return ok(db.prepare(
          `SELECT * FROM memory WHERE user_id = ? AND agent_id = ?
           AND COALESCE(status, 'active') = 'active' ORDER BY last_used_at DESC LIMIT ?`,
        ).all(uid, str(args, 'agentId'), num(args, 'limit', 50)));
        return ok(db.prepare(
          `SELECT * FROM memory WHERE user_id = ?
           AND COALESCE(status, 'active') = 'active' ORDER BY last_used_at DESC LIMIT ?`,
        ).all(uid, num(args, 'limit', 50)));
      }
      case 'api_memory_create': {
        const uid = requireUser(userId);
        const content = str(args, 'content');
        if (!content.trim()) return fail('content 为必填项');
        const written = await writeMemoryItems(uid, str(args, 'agentId') || null, [{
          type: str(args, 'agentId') ? 'agent' : 'profile',
          content,
          tags: arr(args, 'tags').map(String),
          kind: str(args, 'kind') || 'fact',
          confidence: 1,
          sourceJson: {
            sourceType: 'tool',
            tool: 'api_memory_create',
            trustedDirect: true,
          },
        }], 'tool');
        bumpMemoryCache(uid);
        if (written.ids.length) {
          recordMemoryDecision(
            uid,
            'tool:create',
            'tool',
            `api_memory_create:${uid}`,
            written.ids,
            {},
            { source: 'api_memory_create', trustedDirect: true },
          );
        }
        return ok(db.prepare('SELECT * FROM memory WHERE id = ?').get(written.ids[written.ids.length - 1] || ''));
      }
      case 'api_memory_delete': {
        const uid = requireUser(userId);
        deleteMemoryWithRecovery(uid, str(args, 'id'), `tool:${uid}`, 'tool');
        bumpMemoryCache(uid);
        return ok({ deleted: true });
      }

      // 空间记忆文件（MEMORY.md，跨会话、所有智能体共享；spaceId 省略时取当前会话所属空间）
      case 'api_space_memory_read': {
        const uid = requireUser(userId);
        const spaceId = str(args, 'spaceId') || resolveTaskSpaceId(conversationId);
        if (!spaceId) return fail('未指定 spaceId，且当前会话未归属任何空间');
        const mem = await readSpaceMemory(uid, spaceId);
        // 顺带带上「任务进展明细」（.yan-zhi/task-memory/progress.md）：
        // MEMORY.md 里只有被压成一行的进展条目，逐批的完整流水在明细文件里。
        // 不自动注入（防爆窗），只在模型主动读空间记忆时一并给出 —— 否则那些明细
        // 写下来就再也没人看得到（写了没人读 = 白写）。
        const progress = conversationId ? readTaskProgressForConversation(conversationId) : null;
        // ★ 2026-12-29：任务决策记录不再常驻系统提示词，改为与进展一样随本工具按需带回
        //   （否则 appendTaskDecision 写下的 decisions.md 无人读取，变成只写不读）。
        const decisions = loadTaskMemoryForConversation(conversationId);
        const taskTypeSop = buildTaskTypeSopContext(uid, conversationId);
        const sopIndex = buildConversationSopIndex(conversationId, effectiveWorkspaceDir);
        return ok({
          ...mem,
          ...(progress && progress.content.trim() && progress.path !== mem.path
            ? { progressPath: progress.path, progressContent: progress.content }
            : {}),
          ...(decisions ? { decisionsContext: formatTaskMemoryContext(decisions) } : {}),
          ...(taskTypeSop ? { taskTypeSop } : {}),
          ...(sopIndex ? { sopIndex } : {}),
        });
      }
      case 'api_space_memory_append': {
        const uid = requireUser(userId);
        const spaceId = str(args, 'spaceId') || resolveTaskSpaceId(conversationId);
        if (!spaceId) return fail('未指定 spaceId，且当前会话未归属任何空间');
        return ok(await appendSpaceMemory(uid, spaceId, str(args, 'content'), {
          type: 'tool',
          id: 'api_space_memory_append',
          source: 'trusted-direct:tool',
        }));
      }
      case 'api_browser_memory_read': {
        const uid = requireUser(userId);
        const days = Math.min(Math.max(num(args, 'days', 3), 1), 30);
        const overview = await readBrowserMemoryOverview(days, uid);
        return ok(overview.content || overview.analysis
          ? overview
          : { days, content: '', analysis: null, note: `近 ${days} 天没有浏览器使用记录` });
      }

      // 领域经验档案（自进化经验层，.yan-zhi/experience/）：读=索引或单档案全文；写=追加/去重计数
      case 'api_experience_read': {
        requireUser(userId);
        const { base } = resolveExperienceBase(conversationId, effectiveWorkspaceDir);
        const topic = str(args, 'topic');
        if (topic) {
          const file = readExperienceFile(base, topic);
          if (!file) {
            const summaries = listExperienceSummaries(base);
            return fail(`经验档案 ${topic} 不存在。已有档案：${summaries.map((s) => s.topic).join('、') || '（暂无）'}`);
          }
          return ok(file);
        }
        const summaries = listExperienceSummaries(base);
        // A2：轻量返回附 ≤500 字符 L1 SOP 索引（按当前任务文本 Top-5 召回），正文仍按 topic 按需取
        const sopIndex = buildSopIndex(
          experiencesToSopEntries(summaries),
          recentUserQueryForConversation(conversationId),
        ).text;
        return ok(summaries.length
          ? { base, count: summaries.length, ...(sopIndex ? { sopIndex } : {}), files: summaries }
          : { base, count: 0, note: '暂无经验档案（第一条经验写入后会自动建档）' });
      }
      case 'api_experience_write': {
        requireUser(userId);
        const { base } = resolveExperienceBase(conversationId, effectiveWorkspaceDir);
        const kind = (str(args, 'kind') || 'step') as ExperienceKind;
        const r = await appendExperienceEntry(base, {
          kind,
          topic: str(args, 'topic'),
          title: str(args, 'title'),
          detail: str(args, 'detail'),
          source: str(args, 'source') || (conversationId ? `会话 ${conversationId.slice(0, 8)}` : undefined),
        });
        return ok(r);
      }

      // 短信验证码中继（移动端同网回传）。只读；无记录时返回 null + 提示，
      // 便于模型向用户明确"没收到/已过期/未开启转发"而不是编一个验证码。
      case 'api_verification_code_latest': {
        const uid = requireUser(userId);
        const list = listVerificationCodes(uid, Math.min(Math.max(num(args, 'limit', 1), 1), 10));
        if (!list.length) {
          return ok({
            code: null,
            note: '当前没有可用的短信验证码（可能未收到、已过期，或移动端未开启验证码转发）。请确认手机上的言智移动端已开启转发且与本机同网络。',
          });
        }
        const first = list[0];
        return ok({
          code: first.code,
          receivedAt: first.createdAt,
          expiresAt: first.expiresAt,
          remainingSeconds: Math.round(first.remainingMs / 1000),
          sender: first.sender || undefined,
        });
      }
      case 'api_verification_code_list': {
        const uid = requireUser(userId);
        const rows = listVerificationCodes(uid, Math.min(Math.max(num(args, 'limit', 10), 1), 50));
        return ok({
          count: rows.length,
          items: rows.map((r) => ({
            code: r.code,
            receivedAt: r.createdAt,
            remainingSeconds: Math.round(r.remainingMs / 1000),
            sender: r.sender || undefined,
          })),
        });
      }

      // Conversation files
      case 'api_file_list': {
        const uid = requireUser(userId);
        if (str(args, 'category')) return ok(db.prepare('SELECT * FROM conversation_file WHERE user_id = ? AND category = ? ORDER BY created_at DESC').all(uid, str(args, 'category')));
        return ok(db.prepare('SELECT * FROM conversation_file WHERE user_id = ? ORDER BY created_at DESC').all(uid));
      }
      case 'api_file_set_category': {
        db.prepare('UPDATE conversation_file SET category = ? WHERE id = ? AND user_id = ?').run(str(args, 'category'), str(args, 'fileId'), requireUser(userId));
        return ok({ updated: true });
      }

      // Peer / chat
      case 'api_peer_register':
        return ok(upsertPeer({
          nodeId: str(args, 'nodeId'),
          name: str(args, 'name'),
          baseUrl: str(args, 'baseUrl'),
          capabilities: arr(args, 'capabilities') as string[],
        }, requireUser(userId)));
      case 'api_peer_list':
        return ok(listPeers(requireUser(userId)));
      case 'api_peer_ping':
        return ok(pingPeer(str(args, 'nodeId'), requireUser(userId)));
      case 'api_chat_send':
        return ok(sendPeerMessage({
          fromPeerId: str(args, 'fromPeerId'),
          toPeerId: str(args, 'toPeerId'),
          content: str(args, 'content') || undefined,
          file: args.file,
          senderName: str(args, 'senderName') || undefined,
        }, requireUser(userId)));
      case 'api_chat_poll':
        return ok(pollPeerMessages(
          str(args, 'peerId'),
          num(args, 'since', 0),
          num(args, 'limit', 100),
          requireUser(userId),
        ));

      // 团队规则正文按需读取（系统提示词只给规则目录）
      case 'api_rule_read': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const name = str(args, 'name');
        if (!id && !name) return fail('请提供 id 或 name');
        const row = db.prepare(
          `SELECT id, name, content FROM team_rule
            WHERE enabled = 1 AND (scope = 'system' OR owner_user_id = ?)
              AND (? <> '' AND id = ? OR ? <> '' AND name = ?)
            LIMIT 1`,
        ).get(uid, id, id, name, name) as any;
        return row ? ok(row) : fail('未找到对应团队规则（可用 api_enterprise_resources 查看规则目录）');
      }

      // 企业工作台：团队资源、集中式 MCP、工作节点与云工作区
      case 'api_enterprise_resources':
        return ok(listTeamResourceCatalog(requireUser(userId)));
      case 'api_enterprise_mcp_connectors':
        return ok(listMcpConnectors(requireUser(userId)));
      case 'api_enterprise_design_resources':
        return ok(listDesignResources({
          userId: requireUser(userId),
          kind: str(args, 'kind') || undefined,
        }));
      case 'api_enterprise_mcp_tools': {
        const uid = requireUser(userId);
        const connectorId = str(args, 'connectorId');
        if (!listMcpConnectors(uid).some((c) => c.id === connectorId)) {
          return fail('MCP 连接不存在或无权使用');
        }
        return ok(listMcpTools(connectorId).filter((t) => t.enabled));
      }
      case 'api_enterprise_mcp_call': {
        const uid = requireUser(userId);
        try {
          return ok(await callMcpToolDirect({
            connectorId: str(args, 'connectorId'),
            toolName: str(args, 'toolName'),
            args: obj(args, 'arguments') as Record<string, unknown>,
            userId: uid,
            taskId: str(args, 'taskId') || undefined,
          }));
        } catch (e: any) {
          return fail(e?.message || String(e));
        }
      }
      case 'api_enterprise_runtime_nodes': {
        const repo = await getEnterpriseRepository();
        return ok(await repo.listRuntimeNodes(requireUser(userId)));
      }
      case 'api_enterprise_runtime_task_create': {
        const uid = requireUser(userId);
        try {
          const repo = await getEnterpriseRepository();
          return ok(await repo.createRuntimeTask(uid, {
            nodeId: str(args, 'nodeId'),
            kind: 'command',
            payload: {
              command: str(args, 'command'),
              cwd: str(args, 'cwd') || undefined,
              timeoutMs: num(args, 'timeoutMs', 30 * 60_000),
            },
          }));
        } catch (e: any) {
          return fail(e?.message || String(e));
        }
      }
      case 'api_enterprise_runtime_task_status': {
        const uid = requireUser(userId);
        const repo = await getEnterpriseRepository();
        const task = await repo.getRuntimeTask(str(args, 'taskId'), uid);
        if (!task) return fail('远程任务不存在或无权访问');
        return ok({
          ...task,
          events: args.includeEvents === false ? undefined : await repo.listRuntimeEvents(task.id, 0, 200),
        });
      }
      case 'api_enterprise_workspace_create': {
        const uid = requireUser(userId);
        try {
          const repo = await getEnterpriseRepository();
          return ok(await repo.createWorkspace(uid, {
            nodeId: str(args, 'nodeId'),
            name: str(args, 'name'),
            ttlMinutes: num(args, 'ttlMinutes', 120),
          }));
        } catch (e: any) {
          return fail(e?.message || String(e));
        }
      }

      // IM
      case 'api_im_connector_list':
        return ok(listImConnectors(requireUser(userId)));
      case 'api_im_connector_create':
        return ok(createImConnector(requireUser(userId), {
          provider: str(args, 'provider'),
          name: str(args, 'name'),
          config: obj(args, 'config'),
          enabled: args.enabled === undefined ? true : !!args.enabled,
        }));
      case 'api_im_connector_update':
        return ok(updateImConnector(requireUser(userId), str(args, 'id'), {
          name: args.name === undefined ? undefined : str(args, 'name'),
          config: obj(args, 'config'),
          enabled: args.enabled === undefined ? undefined : !!args.enabled,
        }));
      case 'api_im_connector_delete':
        deleteImConnector(requireUser(userId), str(args, 'id'));
        return ok({ deleted: true });
      case 'api_im_send':
        return ok(await sendImMessage(requireUser(userId), str(args, 'connectorId'), {
          to: str(args, 'to'),
          content: str(args, 'content') || undefined,
          file: args.file as any,
          receiveIdType: str(args, 'receiveIdType') || undefined,
        }));
      case 'api_im_status':
        return ok(await getImStatus(requireUser(userId), str(args, 'platform') || undefined));
      case 'api_im_send_message': {
        const rawFilePath = args.filePath;
        if (rawFilePath !== undefined && rawFilePath !== null) {
          // 路径守卫只认字符串；这里先做类型闸门，避免数组/对象被 String() 强转后绕过守卫
          if (typeof rawFilePath !== 'string') return fail('filePath 必须是字符串路径');
          const filePath = rawFilePath.trim();
          if (filePath) {
            const baseDir = (effectiveWorkspaceDir || '').trim() || null;
            if (!path.isAbsolute(filePath) && !baseDir) {
              return fail('未设置工作目录时 filePath 必须是绝对路径');
            }
            const deny = await guardApiToolPaths(
              'api_im_send_message',
              args,
              baseDir,
              conversationId,
              userId,
              effectiveProfile,
            );
            if (deny) return fail(deny);
          }
        }
        try {
          return ok(
            await sendImMessageUnified(requireUser(userId), {
              platform: str(args, 'platform') || undefined,
              connectorId: str(args, 'connectorId') || undefined,
              recipientKind: str(args, 'recipientKind') || undefined,
              recipientId: str(args, 'recipientId'),
              text: str(args, 'text') || undefined,
              filePath: str(args, 'filePath') || undefined,
            }),
          );
        } catch (error) {
          return fail(imErrorText(error));
        }
      }
      case 'api_im_contact_search':
        try {
          return ok(
            await searchImContacts(requireUser(userId), {
              platform: str(args, 'platform') || undefined,
              connectorId: str(args, 'connectorId') || undefined,
              query: str(args, 'query'),
              strategy: str(args, 'strategy') || undefined,
              maxResults: num(args, 'maxResults', 0) || undefined,
            }),
          );
        } catch (error) {
          return fail(imErrorText(error));
        }
      case 'api_im_chat_list':
        try {
          return ok(
            await listImChats(requireUser(userId), {
              platform: str(args, 'platform') || undefined,
              connectorId: str(args, 'connectorId') || undefined,
              types: str(args, 'types') || undefined,
            }),
          );
        } catch (error) {
          return fail(imErrorText(error));
        }

      // Knowledge base
      case 'api_kb_list':
        return ok(listMountedKnowledgeBases(requireUser(userId)));
      case 'api_kb_create':
        return ok(createKnowledgeBase(requireUser(userId), {
          name: str(args, 'name'),
          description: str(args, 'description') || undefined,
        }));
      case 'api_kb_update':
        return ok(updateKnowledgeBase(requireUser(userId), str(args, 'id'), {
          name: args.name === undefined ? undefined : str(args, 'name'),
          description: args.description === undefined ? undefined : str(args, 'description'),
        }));
      case 'api_kb_delete':
        deleteKnowledgeBase(requireUser(userId), str(args, 'id'));
        return ok({ deleted: true });
      case 'api_kb_document_add':
        {
          const extraMeta = args.metadata && typeof args.metadata === 'object' && !Array.isArray(args.metadata)
            ? args.metadata as Record<string, unknown>
            : {};
          const sourceUrl = str(args, 'sourceUrl').trim();
          return ok(await addKnowledgeDoc(requireUser(userId), str(args, 'baseId'), {
            name: str(args, 'name'),
            content: str(args, 'content') || undefined,
            sourcePath: str(args, 'sourcePath') || undefined,
            metadata: { ...extraMeta, ...(sourceUrl ? { url: sourceUrl } : {}) },
          }));
        }
      case 'api_kb_document_list':
        return ok(listKnowledgeDocs(requireUser(userId), str(args, 'baseId')));
      case 'api_kb_document_delete':
        deleteKnowledgeDoc(requireUser(userId), str(args, 'docId'));
        return ok({ deleted: true });
      case 'api_kb_search': {
        const q = str(args, 'query');
        const explicitBaseIds = (arr(args, 'baseIds') as string[]).map((b) => String(b)).filter(Boolean);
        // 知识库检索范围：agent 显式绑定优先 + 任务下发；均无 = 不限（跨全部可见库）。
        // 语义：不绑则全可用，绑则限定到绑定库（agent 挂载的知识库）。
        const scope: string[] = agentKnowledgeBaseIds(userId, agentId, explicitBaseIds.length ? explicitBaseIds : undefined) || explicitBaseIds;
        const hops = num(args, 'hops', 3);
        // 实体导向多跳查询，按知识库分组返回（{ 库id: [切片...] }）；单库/多库指定都走同一逻辑，天然分组
        const grouped = entityGraphSearchGrouped(requireUser(userId), q, scope, hops, num(args, 'topK', 3));
        const total = Object.values(grouped).reduce((s: number, a: any[]) => s + a.length, 0);
        if (total > 0) return ok({ grouped, total, scoped: !!scope.length });
        // 实体图谱为空（未抽取/无实体）→ 退化关键词多跳，按库分组
        const kw = multiHopSearchKnowledge(requireUser(userId), q, num(args, 'topK', 3), hops);
        const kwGrouped: Record<string, any[]> = {};
        for (const c of kw) {
          if (scope.length && !scope.includes(c.baseId)) continue;
          (kwGrouped[c.baseId] ||= []).push(c);
        }
        const kwTotal = Object.values(kwGrouped).reduce((s: number, a: any[]) => s + a.length, 0);
        return ok({ grouped: kwGrouped, total: kwTotal, scoped: !!scope.length });
      }
      case 'api_kb_builtin_guide_reset': {
        const uid = requireUser(userId);
        const tools = collectBuiltinGuideTools({
          builtin: getToolRegistry().list(),
          api: [...getApiToolRegistry().values()],
          isExecutable: isApiExecutableTool,
        });
        const docs = buildBuiltinGuideDocs({ baseDocs: APP_GUIDE_DOCS, tools });
        const version = builtinGuideVersion(APP_GUIDE_VERSION, docs);
        const data = resetBuiltinAppGuide(uid, docs, version);
        // 重置后异步重新抽取实体图谱（本地模型，不阻塞）
        extractEntityGraph('guest', 'builtin-app-guide').catch(() => undefined);
        return ok(data);
      }
      case 'api_kb_search_all': {
        const uid = requireUser(userId);
        const query = str(args, 'query');
        const topK = num(args, 'topK', 5);
        // 与路由一致：RRF 混合检索（关键词+向量融合），向量不可用自动降级关键词
        const { data, mode } = await hybridSearchAll(uid, query, topK);
        // 按 agent 绑定的知识库范围收敛（不绑则全可用）
        const scope = agentKnowledgeBaseIds(userId, agentId);
        const filtered = scope ? data.filter((c: any) => scope.includes(c.baseId)) : data;
        return ok({ data: filtered, mode, scoped: !!scope });
      }
      case 'api_kb_multi_hop': {
        // 按 agent 绑定的知识库范围收敛（不绑则全可用）
        const scope = agentKnowledgeBaseIds(userId, agentId);
        const rows = multiHopSearchKnowledge(
          requireUser(userId),
          str(args, 'query'),
          num(args, 'topK', 3),
          num(args, 'hops', 2),
        );
        return ok(scope ? rows.filter((c: any) => scope.includes(c.baseId)) : rows);
      }
      case 'api_kb_entity_search':
        return ok(entityGraphSearch(
          requireUser(userId),
          str(args, 'query'),
          num(args, 'hops', 3),
          num(args, 'topK', 3),
          agentKnowledgeBaseIds(userId, agentId),
        ));
      case 'api_kb_chunks':
        return ok(listKnowledgeChunks(requireUser(userId), str(args, 'baseId'), str(args, 'docId') || undefined));
      case 'api_kb_graph':
        return ok(getKnowledgeGraph(requireUser(userId), str(args, 'baseId')));
      case 'api_kb_entity_graph':
        return ok(getEntityGraph(requireUser(userId), str(args, 'baseId')));
      case 'api_kb_embedding_model': {
        const { platforms, models } = await listEmbeddingModels();
        return ok({ platforms, models, current: getEmbeddingConfig() });
      }
      case 'api_kb_revectorize_status':
        return ok(getRevectorizeStatus());

      // Scheduled task
      case 'api_scheduled_task_list':
        return ok((db.prepare('SELECT * FROM scheduled_task WHERE user_id = ? ORDER BY created_at DESC').all(requireUser(userId)) as any[])
          .map((row) => ({
            ...row,
            lastRunbookRun: row.task_type === 'runbook' ? latestScheduledRunbookRun(row.id) : null,
          })));
      case 'api_scheduled_task_create': {
        const uid = requireUser(userId);
        const name = str(args, 'name');
        if (!name.trim()) return fail('任务名称为必填项');
        const taskType = str(args, 'taskType') === 'runbook'
          ? 'runbook'
          : str(args, 'taskType') === 'rpa_script'
            ? 'rpa_script'
            : 'chat';
        const prompt = str(args, 'prompt');
        if (taskType === 'chat' && !prompt.trim()) return fail('对话任务需要填写 prompt');
        const intervalMinutes = args.intervalMinutes == null ? null : num(args, 'intervalMinutes', 0);
        const cronExpr = args.cronExpr == null ? null : str(args, 'cronExpr');
        const scheduleError = validateTaskSchedule(intervalMinutes, cronExpr);
        if (scheduleError) return fail(scheduleError);
        let runbookBinding: Awaited<ReturnType<typeof prepareScheduledRunbookBinding>> | null = null;
        if (taskType === 'runbook') {
          const runbookId = str(args, 'runbookId');
          if (!runbookId) return fail('Runbook 任务需要指定 runbookId');
          if (args.runbookInputs !== undefined && (!args.runbookInputs || typeof args.runbookInputs !== 'object' || Array.isArray(args.runbookInputs))) {
            return fail('Runbook 参数必须是对象');
          }
          const rawInputs = args.runbookInputs && typeof args.runbookInputs === 'object' && !Array.isArray(args.runbookInputs)
            ? args.runbookInputs as Record<string, unknown>
            : {};
          try {
            runbookBinding = await prepareScheduledRunbookBinding(
              uid,
              runbookId,
              rawInputs,
              args.runbookVersion == null ? undefined : num(args, 'runbookVersion', 1),
            );
            if (runbookBinding.requiresStandingApproval) {
              return fail(`${runbookBinding.policyReason || '生产写 Runbook 需要长期授权'}。请在定时任务控制台人工确认，模型工具不能自行授权`);
            }
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Runbook 调度配置无效');
          }
        }
        let rpaBinding: { id: string; name: string; version: number; inputs: Record<string, unknown> } | null = null;
        if (taskType === 'rpa_script') {
          const scriptId = str(args, 'rpaScriptId');
          if (!scriptId) return fail('RPA 定时任务需要指定 rpaScriptId');
          if (args.rpaInputs !== undefined && (!args.rpaInputs || typeof args.rpaInputs !== 'object' || Array.isArray(args.rpaInputs))) {
            return fail('RPA 参数必须是对象');
          }
          const script = getAutomationScript(uid, scriptId);
          if (!script) return fail('自动化脚本不存在');
          const version = args.rpaScriptVersion == null ? script.publishedVersion : num(args, 'rpaScriptVersion', 1);
          if (!version || version !== script.publishedVersion) {
            return fail('RPA 定时任务必须绑定当前已发布版本');
          }
          rpaBinding = {
            id: script.id,
            name: script.name,
            version,
            inputs: args.rpaInputs && typeof args.rpaInputs === 'object' && !Array.isArray(args.rpaInputs)
              ? args.rpaInputs as Record<string, unknown>
              : {},
          };
        }
        const id = uuid();
        const now = Date.now();
        const isEnabled = args.enabled === undefined ? true : !!args.enabled;
        const storedProfile = isHostedNetworkProfile(effectiveProfile) ? 'hosted_network' : 'local_desktop';
        db.prepare(
          'INSERT INTO scheduled_task (id, user_id, execution_profile, name, prompt, cron_expr, interval_minutes, conversation_id, agent_id, platform_id, model_id, space_id, enabled, task_type, runbook_id, runbook_name, runbook_version, runbook_inputs_json, runbook_approval_required, runbook_approval_json, rpa_script_id, rpa_script_name, rpa_script_version, rpa_inputs_json, last_run_at, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, NULL, ?, ?, ?)',
        ).run(
          id, uid, storedProfile, name.trim(), prompt || null, cronExpr, intervalMinutes,
          ownConversationId(uid, str(args, 'conversationId')), str(args, 'agentId') || null,
          str(args, 'platformId') || null, str(args, 'modelId') || null, str(args, 'spaceId') || null,
          isEnabled ? 1 : 0, taskType,
          runbookBinding?.runbookId || null,
          runbookBinding?.runbookName || null,
          runbookBinding?.runbookVersion || null,
          runbookBinding ? JSON.stringify(runbookBinding.inputParams) : null,
          rpaBinding?.id || null,
          rpaBinding?.name || null,
          rpaBinding?.version || null,
          rpaBinding ? JSON.stringify(rpaBinding.inputs) : null,
          isEnabled ? computeNextRun({ interval_minutes: intervalMinutes, cron_expr: cronExpr }, now) : null,
          now, now,
        );
        refreshScheduledTaskScheduler();
        return ok(db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id));
      }
      case 'api_scheduled_task_update': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        const existing = db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(id, uid) as any;
        if (!existing) return fail('任务不存在');
        const nextTaskType = args.taskType !== undefined
          ? (str(args, 'taskType') === 'runbook'
            ? 'runbook'
            : str(args, 'taskType') === 'rpa_script'
              ? 'rpa_script'
              : 'chat')
          : (existing.task_type === 'runbook'
            ? 'runbook'
            : existing.task_type === 'rpa_script'
              ? 'rpa_script'
              : 'chat');
        const nextPrompt = args.prompt !== undefined ? str(args, 'prompt') : existing.prompt;
        if (nextTaskType === 'chat' && !String(nextPrompt || '').trim()) {
          return fail('对话任务需要填写 prompt');
        }

        const intervalMinutes = args.intervalMinutes !== undefined ? (args.intervalMinutes == null ? null : num(args, 'intervalMinutes', 0)) : existing.interval_minutes;
        const cronExpr = args.cronExpr !== undefined ? (args.cronExpr == null ? null : str(args, 'cronExpr')) : existing.cron_expr;
        const scheduleError = validateTaskSchedule(intervalMinutes, cronExpr);
        if (scheduleError) return fail(scheduleError);

        const sets: string[] = [];
        const vals: any[] = [];
        sets.push('execution_profile = ?');
        vals.push(isHostedNetworkProfile(effectiveProfile) || existing.execution_profile === 'hosted_network'
          ? 'hosted_network'
          : 'local_desktop');
        if (args.name !== undefined) {
          if (!String(args.name).trim()) return fail('任务名称不能为空');
          sets.push('name = ?'); vals.push(String(args.name).trim());
        }
        if (args.taskType !== undefined) { sets.push('task_type = ?'); vals.push(nextTaskType); }
        if (args.prompt !== undefined) { sets.push('prompt = ?'); vals.push(str(args, 'prompt') || null); }
        if (args.cronExpr !== undefined) { sets.push('cron_expr = ?'); vals.push(cronExpr); }
        if (args.intervalMinutes !== undefined) { sets.push('interval_minutes = ?'); vals.push(intervalMinutes); }
        if (args.conversationId !== undefined) { sets.push('conversation_id = ?'); vals.push(ownConversationId(uid, str(args, 'conversationId'))); }
        if (args.agentId !== undefined) { sets.push('agent_id = ?'); vals.push(str(args, 'agentId') || null); }
        if (args.platformId !== undefined) { sets.push('platform_id = ?'); vals.push(str(args, 'platformId') || null); }
        if (args.modelId !== undefined) { sets.push('model_id = ?'); vals.push(str(args, 'modelId') || null); }
        if (args.spaceId !== undefined) { sets.push('space_id = ?'); vals.push(str(args, 'spaceId') || null); }
        if (args.enabled !== undefined) { sets.push('enabled = ?'); vals.push(args.enabled ? 1 : 0); }
        if (nextTaskType === 'runbook') {
          const bindingChanged =
            existing.task_type !== 'runbook' ||
            args.runbookId !== undefined ||
            args.runbookVersion !== undefined ||
            args.runbookInputs !== undefined;
          if (bindingChanged) {
            const runbookId = args.runbookId !== undefined ? str(args, 'runbookId') : String(existing.runbook_id || '');
            if (!runbookId) return fail('Runbook 任务需要指定 runbookId');
            if (args.runbookInputs !== undefined && (!args.runbookInputs || typeof args.runbookInputs !== 'object' || Array.isArray(args.runbookInputs))) {
              return fail('Runbook 参数必须是对象');
            }
            const rawInputs = args.runbookInputs !== undefined
              ? (args.runbookInputs && typeof args.runbookInputs === 'object' && !Array.isArray(args.runbookInputs)
                ? args.runbookInputs as Record<string, unknown>
                : {})
              : (() => {
                  try { return JSON.parse(existing.runbook_inputs_json || '{}'); } catch { return {}; }
                })();
            try {
              const binding = await prepareScheduledRunbookBinding(
                uid,
                runbookId,
                rawInputs,
                args.runbookVersion !== undefined
                  ? num(args, 'runbookVersion', 1)
                  : (existing.runbook_version == null ? undefined : Number(existing.runbook_version)),
              );
              let approval: any = null;
              if (binding.requiresStandingApproval) {
                const existingApproval = (() => {
                  try { return JSON.parse(existing.runbook_approval_json || 'null'); } catch { return null; }
                })();
                if (
                  existingApproval?.approvedBy !== uid ||
                  existingApproval?.fingerprint !== binding.approvalFingerprint
                ) {
                  return fail(`${binding.policyReason || '生产写 Runbook 需要长期授权'}。请在定时任务控制台人工确认，模型工具不能自行授权`);
                }
                approval = existingApproval;
              }
              sets.push('runbook_id = ?', 'runbook_name = ?', 'runbook_version = ?', 'runbook_inputs_json = ?');
              vals.push(binding.runbookId, binding.runbookName, binding.runbookVersion, JSON.stringify(binding.inputParams));
              sets.push('runbook_approval_required = ?', 'runbook_approval_json = ?');
              vals.push(binding.requiresStandingApproval ? 1 : 0, approval ? JSON.stringify(approval) : null);
            } catch (error) {
              return fail(error instanceof Error ? error.message : 'Runbook 调度配置无效');
            }
          }
        } else if (existing.task_type === 'runbook') {
          sets.push(
            'runbook_id = NULL', 'runbook_name = NULL', 'runbook_version = NULL',
            'runbook_inputs_json = NULL', 'runbook_approval_required = 0', 'runbook_approval_json = NULL',
          );
        }
        if (nextTaskType === 'rpa_script') {
          const bindingChanged =
            existing.task_type !== 'rpa_script' ||
            args.rpaScriptId !== undefined ||
            args.rpaScriptVersion !== undefined ||
            args.rpaInputs !== undefined;
          if (bindingChanged) {
            const scriptId = args.rpaScriptId !== undefined ? str(args, 'rpaScriptId') : String(existing.rpa_script_id || '');
            if (!scriptId) return fail('RPA 定时任务需要指定 rpaScriptId');
            if (args.rpaInputs !== undefined && (!args.rpaInputs || typeof args.rpaInputs !== 'object' || Array.isArray(args.rpaInputs))) {
              return fail('RPA 参数必须是对象');
            }
            const script = getAutomationScript(uid, scriptId);
            if (!script) return fail('自动化脚本不存在');
            const version = args.rpaScriptVersion !== undefined
              ? num(args, 'rpaScriptVersion', 1)
              : Number(existing.rpa_script_version || script.publishedVersion || 0);
            if (!version || version !== script.publishedVersion) {
              return fail('RPA 定时任务必须绑定当前已发布版本');
            }
            const inputs = args.rpaInputs !== undefined
              ? args.rpaInputs as Record<string, unknown>
              : (() => {
                  try { return JSON.parse(existing.rpa_inputs_json || '{}'); } catch { return {}; }
                })();
            sets.push('rpa_script_id = ?', 'rpa_script_name = ?', 'rpa_script_version = ?', 'rpa_inputs_json = ?');
            vals.push(script.id, script.name, version, JSON.stringify(inputs));
          }
        } else if (existing.task_type === 'rpa_script') {
          sets.push('rpa_script_id = NULL', 'rpa_script_name = NULL', 'rpa_script_version = NULL', 'rpa_inputs_json = NULL');
        }
        if (sets.length === 0) return ok(existing);

        // 停用清空 next_run_at；调度变化或重新启用时从现在起重算
        const willEnable = args.enabled !== undefined ? !!args.enabled : !!existing.enabled;
        const scheduleChanged =
          (args.cronExpr !== undefined && cronExpr !== existing.cron_expr) ||
          (args.intervalMinutes !== undefined && intervalMinutes !== existing.interval_minutes);
        if (!willEnable) {
          sets.push('next_run_at = NULL');
        } else if (scheduleChanged || (args.enabled !== undefined && willEnable && !existing.enabled)) {
          sets.push('next_run_at = ?'); vals.push(computeNextRun({ interval_minutes: intervalMinutes, cron_expr: cronExpr }, Date.now()));
        }
        sets.push('updated_at = ?'); vals.push(Date.now());
        vals.push(id);
        db.prepare(`UPDATE scheduled_task SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
        refreshScheduledTaskScheduler();
        return ok(db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id));
      }
      case 'api_scheduled_task_delete': {
        const uid = requireUser(userId);
        const id = str(args, 'id');
        if (!db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(id, uid)) return fail('任务不存在');
        db.prepare('DELETE FROM scheduled_task WHERE id = ?').run(id);
        refreshScheduledTaskScheduler();
        return ok({ deleted: true });
      }
      case 'api_scheduled_task_run': {
        const uid = requireUser(userId);
        const task = db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(str(args, 'id'), uid) as any;
        if (!task) return fail('任务不存在');
        const result = await runScheduledTask(task, effectiveProfile);
        if (!result.ok) return fail(result.error || '任务执行失败');
        return ok({ ...result, task: db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(task.id) });
      }

      // Ollama 本地模型
      case 'api_ollama_list':
        requireUser(userId);
        return ok(await listOllamaMarket());
      case 'api_ollama_pull': {
        requireUser(userId);
        const model = str(args, 'model');
        if (!model) return fail('model 为必填项');
        return ok(pullOllamaModel(model));
      }
      case 'api_ollama_pull_status': {
        requireUser(userId);
        const model = str(args, 'model');
        if (!model) return fail('model 为必填项');
        return ok(getPullStatus(model));
      }
      case 'api_ollama_delete': {
        requireUser(userId);
        const model = str(args, 'model');
        if (!model) return fail('model 为必填项');
        await deleteOllamaModel(model);
        return ok({ deleted: true });
      }
      case 'api_ollama_test': {
        requireUser(userId);
        const model = str(args, 'model');
        if (!model) return fail('model 为必填项');
        return ok({ reply: await testOllamaModel(model) });
      }

      // Git
      case 'api_git_status':
        await requireGitSupport();
        return ok(await gitService.status(str(args, 'repo')));
      case 'api_git_diff':
        await requireGitSupport();
        return ok(await gitService.diff(str(args, 'repo'), {
          file: args.file === undefined ? undefined : str(args, 'file'),
          staged: args.staged === true,
        }));
      case 'api_git_log':
        await requireGitSupport();
        return ok(await gitService.log(str(args, 'repo'), {
          branch: args.branch === undefined ? undefined : str(args, 'branch'),
          n: num(args, 'n', 50),
        }));
      case 'api_git_branches':
        await requireGitSupport();
        return ok(await gitService.branches(str(args, 'repo')));
      case 'api_git_add':
        await requireGitSupport();
        await gitService.add(str(args, 'repo'), arr(args, 'files') as string[]);
        return ok({ ok: true });
      case 'api_git_commit': {
        await requireGitSupport();
        const message = str(args, 'message');
        if (!message) return fail('提交信息不能为空');
        await gitService.commit(str(args, 'repo'), message, args.files === undefined ? undefined : (arr(args, 'files') as string[]));
        return ok({ ok: true });
      }
      case 'api_git_hunks':
        await requireGitSupport();
        return ok(await gitService.listHunks(str(args, 'repo'), str(args, 'file')));
      case 'api_git_stage_hunks': {
        await requireGitSupport();
        const file = str(args, 'file');
        if (!file) return fail('file 为必填项');
        const ids = (arr(args, 'ids') as unknown[]).map(Number);
        if (!ids.length || ids.some((n) => !Number.isInteger(n) || n <= 0)) {
          return fail('ids 必须是非空的正整数编号列表（来自 api_git_hunks）');
        }
        return ok(await gitService.stageHunks(str(args, 'repo'), file, ids));
      }
      case 'api_git_push':
        await requireGitSupport();
        await gitService.push(str(args, 'repo'), args.branch === undefined ? undefined : str(args, 'branch'));
        return ok({ ok: true });
      case 'api_git_pull':
        await requireGitSupport();
        await gitService.pull(str(args, 'repo'), args.branch === undefined ? undefined : str(args, 'branch'));
        return ok({ ok: true });
      case 'api_git_checkout':
        await requireGitSupport();
        await gitService.checkout(str(args, 'repo'), str(args, 'branch'));
        return ok({ ok: true });
      case 'api_git_restore':
        await requireGitSupport();
        await gitService.restore(str(args, 'repo'), arr(args, 'files') as string[]);
        return ok({ ok: true });
      case 'api_git_read_file':
        await requireGitSupport();
        return ok(await gitService.readFile(str(args, 'repo'), str(args, 'path')));
      case 'api_git_show':
        await requireGitSupport();
        return ok(await gitService.show(str(args, 'repo'), str(args, 'path'), str(args, 'ref') || 'HEAD'));

      // Plugin
      case 'api_plugin_list': {
        requireUser(userId);
        const { getPluginManager } = await import('@yan-zhi/core');
        return ok(getPluginManager().list().map(pluginInfo));
      }
      case 'api_plugin_get': {
        requireUser(userId);
        const { getPluginManager } = await import('@yan-zhi/core');
        const p = getPluginManager().get(str(args, 'id'));
        return p ? ok(pluginInfo(p)) : fail('插件不存在');
      }
      case 'api_plugin_enable': {
        const uid = requireUser(userId);
        // 应用/插件的启停与卸载属于服务器级管理，多用户部署只允许超级管理员，任务页普通用户不得启停应用。
        if (getAuthMode() === 'multi' && !userIsSuperAdmin(uid)) return fail('只有管理员可以启停、配置或卸载应用插件');
        const { getPluginManager } = await import('@yan-zhi/core');
        const target = getPluginManager().get(str(args, 'id'));
        // 高危权限插件（如 desktop-input）不允许智能体自行启用，必须用户在插件管理页手动操作
        if (target && (target.manifest.permissions || []).includes('desktop-input')) {
          return fail('该插件含控制鼠标键盘的高危权限，禁止由智能体自行启用，请在「插件管理」页手动开启');
        }
        await getPluginManager().enable(str(args, 'id'));
        return ok({ ok: true });
      }
      case 'api_plugin_disable': {
        const uid = requireUser(userId);
        if (getAuthMode() === 'multi' && !userIsSuperAdmin(uid)) return fail('只有管理员可以启停、配置或卸载应用插件');
        const { getPluginManager } = await import('@yan-zhi/core');
        await getPluginManager().disable(str(args, 'id'));
        return ok({ ok: true });
      }
      case 'api_plugin_set_config': {
        const uid = requireUser(userId);
        if (getAuthMode() === 'multi' && !userIsSuperAdmin(uid)) return fail('只有管理员可以启停、配置或卸载应用插件');
        const { getPluginManager } = await import('@yan-zhi/core');
        await getPluginManager().setConfig(str(args, 'id'), obj(args, 'config'));
        return ok({ ok: true });
      }
      case 'api_plugin_uninstall': {
        const uid = requireUser(userId);
        if (getAuthMode() === 'multi' && !userIsSuperAdmin(uid)) return fail('只有管理员可以启停、配置或卸载应用插件');
        const { getPluginManager } = await import('@yan-zhi/core');
        await getPluginManager().uninstall(str(args, 'id'));
        return ok({ ok: true });
      }

      // Space
      case 'api_space_list':
        return ok(db.prepare('SELECT * FROM space WHERE user_id = ? ORDER BY sort_order ASC, updated_at DESC').all(requireUser(userId)));
      case 'api_space_create': {
        const uid = requireUser(userId);
        const name = str(args, 'name');
        if (!name) return fail('空间名称为必填项');
        const id = uuid();
        const now = Date.now();
        db.prepare(
          'INSERT INTO space (id, user_id, name, dir_path, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(id, uid, name, args.dirPath ? str(args, 'dirPath') : null, args.description ? str(args, 'description') : null, num(args, 'sortOrder', 0), now, now);
        return ok(db.prepare('SELECT * FROM space WHERE id = ?').get(id));
      }
      case 'api_space_update': {
        const uid = requireUser(userId);
        const sid = str(args, 'id');
        if (!db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(sid, uid)) return fail('空间不存在');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(str(args, 'name')); }
        if (args.dirPath !== undefined) { sets.push('dir_path = ?'); vals.push(str(args, 'dirPath') || null); }
        if (args.description !== undefined) { sets.push('description = ?'); vals.push(str(args, 'description') || null); }
        if (args.sortOrder !== undefined) { sets.push('sort_order = ?'); vals.push(num(args, 'sortOrder', 0)); }
        if (sets.length === 0) return ok(db.prepare('SELECT * FROM space WHERE id = ?').get(sid));
        sets.push('updated_at = ?'); vals.push(Date.now());
        vals.push(sid);
        db.prepare(`UPDATE space SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM space WHERE id = ?').get(sid));
      }
      case 'api_space_delete': {
        const uid = requireUser(userId);
        const sid = str(args, 'id');
        if (!db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(sid, uid)) return fail('空间不存在');
        // 其下会话 space_id 置空归"未归类"，工作目录里的文件不动
        db.prepare('UPDATE conversation SET space_id = NULL WHERE space_id = ? AND user_id = ?').run(sid, uid);
        db.prepare('DELETE FROM space WHERE id = ?').run(sid);
        return ok({ deleted: true });
      }

      /**
       * api_space_set_task_type —— 给空间设置/更改**任务模式**（模型可直接调用）。
       *
       * ★★ 为什么需要（2026-09-27 用户要求「大模型自己都能改目录的任务模式」）：
       *   任务模式此前只能在 UI 的「空间编辑」里手动选，模型无法参与。
       *   但"这个目录该按什么流程做"往往是用户在对话里说出来的
       *   （"这个目录以后都按配音来"）—— 让模型能直接落这个决定，
       *   它才能同时建出 00-source 等资源目录并立刻按新流程引导。
       *
       * ★ 走 setSpaceTaskType（**不裸改列**）：它会同步建资源目录骨架 + 写 task.json。
       *   裸改 task_type 列会导致"类型设了但目录不存在"，正是这次要避免的坑。
       * ★ spaceId 缺省时取当前会话归属的空间（模型通常不需要知道空间 id）。
       * ★ 未知类型**明确报错并回可选值**，不静默回落成"通用"——静默回落会让用户
       *   以为设成功了，实际什么也没变。
       */
      case 'api_space_set_task_type': {
        const uid = requireUser(userId);
        const sid = str(args, 'spaceId') || resolveTaskSpaceId(conversationId);
        if (!sid) return fail('未指定 spaceId，且当前会话未归属任何空间（请先在侧栏选一个空间）');
        const raw = args.taskType === null || args.taskType === '' ? null : str(args, 'taskType');
        // ★ 可选值读**库 ∪ 内置**（loadEffectiveTaskTypes），不是内置的 TASK_TYPE_IDS：
        //   2026-10-14 配置表化后，用户/大模型自建的类型必须也能被这里接受 ——
        //   只认内置 ids 的话，模型建完类型再拿它设目录会被拒（"建了用不上"）。
        const knownTypes = loadEffectiveTaskTypes(uid);
        if (raw && raw !== 'general' && !knownTypes.some((t) => t.id === raw)) {
          return fail(`未知的任务类型「${raw}」。可选值：${knownTypes.filter((t) => t.id !== 'general').map((t) => t.id).join('、')}（传 null 或空串表示改回通用；也可以先用 api_task_type_create 创建一个新类型）`);
        }
        try {
          const r = await setSpaceTaskType(uid, sid, raw);
          const label = knownTypes.find((t) => t.id === r.taskType)?.label || getTaskType(r.taskType).label;
          return ok({
            spaceId: r.spaceId,
            taskType: r.taskType,
            label,
            root: r.root,
            createdDirs: r.createdDirs,
            changed: r.changed,
            note: r.taskType === 'general'
              ? '已改回「通用」：不再注入任务流程（资源目录保留，不删任何文件）'
              : `已设为「${getTaskType(r.taskType).label}」：资源目录已就绪，后续本目录的任务按该模式的规则推进`,
          });
        } catch (e: unknown) {
          return fail(e instanceof Error ? e.message : String(e));
        }
      }

      // ===== 任务类型配置（2026-10-14 配置表化）=====
      //
      // ★ 为什么模型要能自己建任务类型：类型 = 一种可复用的任务流程。
      //   写死在代码里时，加一种流程 = 改代码 + 发版 + 用户重新打包安装；
      //   进库之后模型听到用户说"这个目录以后按周报流程走"就能当场建出类型、
      //   绑上智能体与技能、再 api_space_set_task_type 绑到目录 —— 应用内即时生效。
      // ★ 内置行保护放在路由层（统一口径），这里只做参数整理与结果收束。
      case 'api_task_type_list': {
        const uid = requireUser(userId);
        const rows = db.prepare(
          `SELECT * FROM task_type
            WHERE enabled = 1 AND (is_builtin = 1 OR user_id = ? OR (user_id IS NULL AND ? = 'guest'))
            ORDER BY sort_order ASC, id ASC`,
        ).all(uid, uid) as any[];
        const countSteps = (s?: string | null) => {
          if (!s) return 0;
          try { const v = JSON.parse(s); return Array.isArray(v) ? v.length : 0; } catch { return 0; }
        };
        return ok({
          data: rows.map((r) => ({
            id: r.id, key: r.key, label: r.label, summary: r.summary,
            agentId: r.agent_id, isBuiltin: !!r.is_builtin, parentKey: r.parent_key || null,
            steps: countSteps(r.steps_json),
          })),
        });
      }
      case 'api_task_type_create': {
        const uid = requireUser(userId);
        const key = String(args.key || '').trim();
        const label = String(args.label || '').trim();
        if (!key || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(key)) {
          return fail('key 必填，且只能包含字母/数字/-/_（1~64 字符）');
        }
        if (!label) return fail('label（中文名）为必填项');
        // 内置 key 是保留键：用户/模型抢内置键会把内置行顶掉（种子按 key 收敛失效）
        if (TASK_TYPE_IDS.includes(key)) {
          return fail(`「${key}」是内置保留键，请换一个 key（内置类型不可覆盖）`);
        }
        if (db.prepare('SELECT id FROM task_type WHERE key = ?').get(key)) {
          return fail(`类型 key「${key}」已存在`);
        }
        const parentKey = args.parentKey ? String(args.parentKey) : null;
        if (parentKey && !db.prepare(
          `SELECT id FROM task_type WHERE key = ? AND enabled = 1
             AND (is_builtin = 1 OR user_id = ? OR (user_id IS NULL AND ? = 'guest'))`,
        ).get(parentKey, uid, uid)) {
          return fail(`父类型「${parentKey}」不存在`);
        }
        const steps = Array.isArray(args.steps) ? args.steps : [];
        const skills = Array.isArray(args.skillIds) ? args.skillIds : [];
        const now = Date.now();
        const id = `tt_${key}`;
        db.prepare(
          `INSERT INTO task_type (id, key, label, summary, guide, agent_id, skill_ids_json, steps_json, parent_key,
             sort_order, enabled, is_builtin, force_sync, source, user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 'user', ?, ?, ?)`,
        ).run(id, key, label, String(args.summary || ''), String(args.guide || ''),
          args.agentId ? String(args.agentId) : null,
          JSON.stringify(skills), JSON.stringify(steps), parentKey,
          Number.isFinite(Number(args.sortOrder)) ? Number(args.sortOrder) : 999, uid, now, now);
        return ok({
          id, key, label,
          note: `已创建任务类型「${label}」${steps.length ? `（${steps.length} 步）` : '（无步骤 = 父类型/无流程约束）'}。用 api_space_set_task_type 绑到目录上才生效；需要专属人格时先 api_agent_create 建智能体再回填 agentId。`,
        });
      }
      case 'api_task_type_update': {
        const uid = requireUser(userId);
        const id = String(args.id || '').trim();
        if (!id) return fail('id 为必填项');
        const row = db.prepare('SELECT * FROM task_type WHERE id = ?').get(id) as any;
        if (!row) return fail('任务类型不存在');
        if (row.is_builtin) return fail('内置任务类型不可修改（可复制成自建类型）');
        if (row.user_id !== uid && !(row.user_id == null && uid === 'guest')) {
          return fail('无权修改其他用户的任务类型');
        }
        const sets: string[] = [];
        const vals: any[] = [];
        const put = (col: string, v: any) => { sets.push(`${col} = ?`); vals.push(v); };
        if (args.label !== undefined) put('label', String(args.label));
        if (args.summary !== undefined) put('summary', String(args.summary));
        if (args.guide !== undefined) put('guide', String(args.guide));
        if (args.agentId !== undefined) put('agent_id', args.agentId ? String(args.agentId) : null);
        if (args.skillIds !== undefined) put('skill_ids_json', JSON.stringify(Array.isArray(args.skillIds) ? args.skillIds : []));
        if (args.steps !== undefined) put('steps_json', JSON.stringify(Array.isArray(args.steps) ? args.steps : []));
        if (args.parentKey !== undefined) {
          const parentKey = args.parentKey ? String(args.parentKey) : null;
          if (parentKey && !db.prepare(
            `SELECT id FROM task_type WHERE key = ? AND enabled = 1
               AND (is_builtin = 1 OR user_id = ? OR (user_id IS NULL AND ? = 'guest'))`,
          ).get(parentKey, uid, uid)) {
            return fail(`父类型「${parentKey}」不存在`);
          }
          put('parent_key', parentKey);
        }
        if (args.sortOrder !== undefined) put('sort_order', Number(args.sortOrder));
        if (!sets.length) return ok({ id, changed: false });
        put('updated_at', Date.now());
        vals.push(id, uid, uid);
        db.prepare(
          `UPDATE task_type SET ${sets.join(', ')}
            WHERE id = ? AND (user_id = ? OR (user_id IS NULL AND ? = 'guest'))`,
        ).run(...vals);
        return ok({ id, changed: true });
      }
      case 'api_task_type_delete': {
        const uid = requireUser(userId);
        const id = String(args.id || '').trim();
        if (!id) return fail('id 为必填项');
        const row = db.prepare('SELECT * FROM task_type WHERE id = ?').get(id) as any;
        if (!row) return fail('任务类型不存在');
        if (row.is_builtin) return fail('内置任务类型不可删除');
        if (row.user_id !== uid && !(row.user_id == null && uid === 'guest')) {
          return fail('无权删除其他用户的任务类型');
        }
        // 删父不删子：子类型上提为顶层
        db.prepare('UPDATE task_type SET parent_key = NULL, updated_at = ? WHERE parent_key = ?').run(Date.now(), row.key);
        db.prepare(
          `DELETE FROM task_type
            WHERE id = ? AND (user_id = ? OR (user_id IS NULL AND ? = 'guest'))`,
        ).run(id, uid, uid);
        return ok({ id, note: '已删除；其下的子类型已上提为顶层（不会被一起删掉）' });
      }

      // ===== 数据查询（P4.1/P4.2/P4.3）：数据源 / 本体上下文链 / 只读取数 / 翻页 =====
      // agentId 给定时，本体上下文与取数范围收敛到该智能体挂载的本体集合（未挂载 = 不限）。
      case 'api_datasource_list':
        return ok(listSourcesForAgent(requireUser(userId)));
      case 'api_ontology_search':
        return ok(
          await searchOntologiesForAgent(requireUser(userId), str(args, 'question'), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            limit: num(args, 'limit', 5),
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      case 'api_ontology_list':
        return ok(
          await listOntologiesForAgent(requireUser(userId), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            ...(str(args, 'keyword') ? { keyword: str(args, 'keyword') } : {}),
            limit: num(args, 'limit', 20),
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      // 自定义文档类型（D1/D2）：只返回用户自建模板；内置模板由 skill_document_type 提供
      case 'api_document_type_list': {
        const keyword = str(args, 'keyword').toLowerCase();
        const list = listDocumentTypes(requireUser(userId))
          .filter((t) => !keyword || [t.code, t.name, t.category, t.description].some((s) => (s || '').toLowerCase().includes(keyword)));
        return ok(list);
      }
      // 本体上下文链（P4.2）：集合总览 → 单体简略 → 懒加载详情 → 属性值/枚举采样
      case 'api_ontology_overview':
        return ok(
          await overviewOntologiesForAgent(requireUser(userId), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      case 'api_ontology_brief':
        return ok(await briefOntologyForAgent(requireUser(userId), str(args, 'ontology'), agentOntologyIds(userId, agentId, explicitOntologyIds)));
      case 'api_ontology_detail': {
        const include = obj(args, 'include');
        return ok(
          await detailOntologyForAgent(
            requireUser(userId), str(args, 'ontology'),
            Object.keys(include).length ? include : undefined,
            agentOntologyIds(userId, agentId, explicitOntologyIds),
          ),
        );
      }
      case 'api_ontology_values':
        return ok(await ontologyValuesForAgent(requireUser(userId), str(args, 'ontology'), str(args, 'attr'), num(args, 'limit', 20), agentOntologyIds(userId, agentId, explicitOntologyIds)));
      case 'api_data_query': {
        const intent = obj(args, 'intent');
        return ok(
          await queryDataForAgent(requireUser(userId), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            ...(str(args, 'ontology') ? { ontology: str(args, 'ontology') } : {}),
            ...(Object.keys(intent).length ? { intent: intent as QueryIntent } : {}),
            ...(str(args, 'sql') ? { sql: str(args, 'sql') } : {}),
            // ★ 2026-10-26：此前 contract 从未透传，工具描述/提示词都写着 contract=true，
            //   但执行侧一直走非契约分支（自由 SQL 过滤器未被拦）。自检闭环要求两侧同口径。
            contract: args.contract === true,
            limit: num(args, 'limit', 100),
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      }
      case 'api_data_preview': {
        const intent = obj(args, 'intent');
        return ok(
          await previewDataForAgent(requireUser(userId), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            ...(str(args, 'ontology') ? { ontology: str(args, 'ontology') } : {}),
            ...(Object.keys(intent).length ? { intent: intent as QueryIntent } : {}),
            ...(str(args, 'sql') ? { sql: str(args, 'sql') } : {}),
            contract: args.contract === true,
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      }
      case 'api_data_paginate': {
        const intent = obj(args, 'intent');
        return ok(
          await paginateDataForAgent(requireUser(userId), {
            ...(str(args, 'datasourceId') ? { datasourceId: str(args, 'datasourceId') } : {}),
            ...(str(args, 'ontology') ? { ontology: str(args, 'ontology') } : {}),
            ...(Object.keys(intent).length ? { intent: intent as QueryIntent } : {}),
            ...(str(args, 'sql') ? { sql: str(args, 'sql') } : {}),
            offset: num(args, 'offset', 0),
            limit: num(args, 'limit', 50),
            ...(arr(args, 'keys').length ? { keys: arr(args, 'keys').map(String) } : {}),
            ...(arr(args, 'cursor').length ? { cursor: arr(args, 'cursor') } : {}),
            ...(args.desc === true ? { desc: true } : {}),
            allowed: agentOntologyIds(userId, agentId, explicitOntologyIds),
          }),
        );
      }

      // Skill 增补：新建 / 更新
      case 'api_skill_create': {
        const uid = requireUser(userId);
        const name = str(args, 'name');
        const body = str(args, 'body');
        if (!name || !body) return fail('名称和 body 为必填项');
        const id = uuid();
        db.prepare(
          'INSERT INTO skill (id, user_id, name, description, triggers_json, body, category, page_asset_refs_json, asset_capabilities_json, enabled, installs, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)',
        ).run(
          id, uid, name,
          args.description ? str(args, 'description') : null,
          JSON.stringify(arr(args, 'triggers')),
          body,
          args.category ? str(args, 'category') : null,
          JSON.stringify(arr(args, 'pageAssets')),
          JSON.stringify(arr(args, 'capabilities')),
          Date.now(),
        );
        return ok(db.prepare('SELECT * FROM skill WHERE id = ?').get(id));
      }
      case 'api_skill_update': {
        const uid = requireUser(userId);
        const sid = str(args, 'id');
        const existing = db.prepare('SELECT * FROM skill WHERE id = ? AND user_id = ?').get(sid, uid);
        if (!existing) return fail('Skill 不存在');
        const sets: string[] = [];
        const vals: any[] = [];
        if (args.name !== undefined) { sets.push('name = ?'); vals.push(str(args, 'name')); }
        if (args.description !== undefined) { sets.push('description = ?'); vals.push(str(args, 'description')); }
        if (args.body !== undefined) { sets.push('body = ?'); vals.push(str(args, 'body')); }
        if (args.category !== undefined) { sets.push('category = ?'); vals.push(str(args, 'category')); }
        if (args.triggers !== undefined) { sets.push('triggers_json = ?'); vals.push(JSON.stringify(arr(args, 'triggers'))); }
        if (args.enabled !== undefined) { sets.push('enabled = ?'); vals.push(args.enabled ? 1 : 0); }
        if (args.isPublic !== undefined) { sets.push('is_public = ?'); vals.push(args.isPublic ? 1 : 0); }
        if (args.pageAssets !== undefined) { sets.push('page_asset_refs_json = ?'); vals.push(JSON.stringify(arr(args, 'pageAssets'))); }
        if (args.capabilities !== undefined) { sets.push('asset_capabilities_json = ?'); vals.push(JSON.stringify(arr(args, 'capabilities'))); }
        if (sets.length === 0) return ok(existing);
        vals.push(sid);
        db.prepare(`UPDATE skill SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
        return ok(db.prepare('SELECT * FROM skill WHERE id = ?').get(sid));
      }

      // 自定义工具增补：执行 / OCR / 从远程安装
      case 'api_custom_tool_execute': {
        const uid = requireUser(userId);
        const t = db.prepare('SELECT * FROM custom_tool WHERE id = ? AND (user_id = ? OR is_public = 1)').get(str(args, 'id'), uid) as any;
        if (!t) return fail('工具不存在');
        if (!t.enabled) return fail('工具未启用');
        // ★ 走 services/tool-deps 的统一入口：与 ReAct 主循环的 custom_ 分支共享
        //   「装依赖 → 注模块/站点包 → 执行」语义（此前两处各写一遍、都漏了依赖安装）。
        const { runCustomTool } = await import('../services/tool-deps.js');
        return ok(await runCustomTool(t, obj(args, 'args')));
      }
      case 'api_tool_ocr': {
        requireUser(userId);
        const image = str(args, 'image');
        const imgPath = str(args, 'path');
        let buffer: Buffer | null = null;
        if (image) buffer = Buffer.from(image, 'base64');
        else if (imgPath) buffer = await readAdapterBuffer(imgPath);
        if (!buffer) return fail('需提供 image(base64) 或 path 参数');
        // provider：本地 RapidOCR 优先，失败静默降级 tesseract（见 services/ocr.ts）
        const ocr = await runOcr(buffer, { lang: str(args, 'lang') || undefined });
        return ok({ text: ocr.text, confidence: ocr.confidence, provider: ocr.provider });
      }
      case 'api_tool_install': {
        const uid = requireUser(userId);
        const source = db.prepare('SELECT * FROM remote_marketplace WHERE id = ? AND user_id = ?').get(str(args, 'remoteSourceId'), uid) as any;
        if (!source) return fail('远程源不存在');
        const baseUrl = String(source.base_url).replace(/\/$/, '');
        const resp = await fetchOutbound(
          `${baseUrl}/api/marketplace/tools/${encodeURIComponent(str(args, 'toolId'))}`,
          {},
          { profile: effectiveProfile, label: '远程商城地址' },
        );
        if (!resp.ok) return fail(`远程商城返回 HTTP ${resp.status}`);
        const raw = await readResponseBytesLimited(resp, 4 * 1024 * 1024);
        const data = JSON.parse(raw.toString('utf8')) as any;
        if (!data.success || !data.data) return fail('远程工具不存在');
        const t = data.data;
        const id = uuid();
        const now = Date.now();
        db.prepare(
          `INSERT INTO custom_tool (id, user_id, name, description, input_schema_json, output_schema_json,
           runtime, entry, code, dependencies_json, timeout, env_json, enabled, source, remote_source_id, is_public, updated_at, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,'remote',?,0,?,?)`,
        ).run(id, uid, t.name, t.description || null, JSON.stringify(t.inputSchema || {}),
          t.outputSchema ? JSON.stringify(t.outputSchema) : null, t.runtime || 'node', t.entry, t.code,
          t.dependencies ? JSON.stringify(t.dependencies) : null, t.timeout || 30000, null,
          str(args, 'remoteSourceId'), now, now);
        return ok(db.prepare('SELECT * FROM custom_tool WHERE id = ?').get(id));
      }

      // IM 增补：测试连接器
      case 'api_im_connector_test':
        return ok(await testImConnector(requireUser(userId), str(args, 'id')));

      // AI 媒体生成（文生图/图生图/文生视频/图生视频，默认 agnes，支持任意已配置平台）
      case 'api_web_connector_list':
        return listWebConnectors(userId);
      case 'api_web_connector_chat':
        return await webConnectorChat(args, userId);
      case 'api_image_generate':
        return await mediaGenerateImage(args, userId, conversationId);
      case 'api_codex_web_search':
        return await codexWebSearchTool(args, userId);
      case 'api_codex_image_generate':
        return await codexImageGenerateTool(args, userId, conversationId);
      case 'api_video_generate':
        return await mediaGenerateVideo(args, userId, conversationId);
      case 'api_video_status':
        return await mediaVideoStatus(args, userId, conversationId);
      case 'comfyui_manage': {
        const action = str(args, 'action').trim().toLowerCase();
        if (action === 'status') {
          return ok(JSON.stringify({ ok: true, ...(await comfyuiServiceStatus()) }));
        }
        if (action === 'start') {
          const r = await ensureComfyuiRunning();
          return ok(JSON.stringify({ ok: r.ok, ...(r.error ? { error: r.error } : {}), ...(r.started ? { started: true } : {}), ...(r.waitedMs !== undefined ? { waitedMs: r.waitedMs } : {}), service: await comfyuiServiceStatus() }));
        }
        if (action === 'stop') {
          const r = await stopComfyui('manual');
          return ok(JSON.stringify({ ok: r.ok, ...(r.error ? { error: r.error } : {}), ...(r.stopped !== undefined ? { stopped: r.stopped } : {}), ...(r.reason ? { reason: r.reason } : {}), ...(r.pid ? { pid: r.pid } : {}) }));
        }
        return fail('action 只能是 status / start / stop');
      }
      case 'api_tts_speak':
        return await mediaSpeak(args, userId, conversationId);
      case 'api_tts_voices':
        return await mediaTtsVoices();
      case 'api_srt_generate':
        return await mediaSrtGenerate(args, conversationId);
      case 'music_compose':
        return await mediaComposeMusic(args, conversationId);
      case 'music_generate':
        return await mediaGenerateMusic(args, userId, conversationId);
      case 'music_sing':
        return await mediaSingWithAcestep(args, conversationId);
      case 'api_sfx':
        return await mediaSfx(args, conversationId);
      case 'media_install_singing':
        return await mediaInstallSinging(args);
      case 'install_resource':
        return await installResource(args);
      case 'media_compose':
        return await mediaCompose(args, conversationId);
      case 'media_edit':
        return await mediaEdit(args, conversationId);
      case 'api_media_audio_sync':
        return await mediaAudioSync(args);
      case 'clip_project':
        return await clipProjectTool(args, conversationId, userId);
      case 'drama_project':
        return await dramaProjectTool(args, userId, conversationId);
      case 'clip_jianying':
        return await clipJianyingTool(args, conversationId);
      case 'media_install_ffmpeg':
        return await mediaInstallFfmpeg();
      case 'media_asr_transcribe':
        return await mediaAsrTranscribe(args, conversationId);
      case 'whisper_install':
        return await whisperInstall(args);
      case 'media_install_ytdlp':
        return await mediaInstallYtdlp();
      // 网络素材获取：公开直链下载 + 竖屏标准化（先下载 → 标准化 → 再拼接）
      case 'api_media_fetch':
        return await mediaFetch(args, conversationId);
      case 'api_media_normalize':
        return await mediaNormalize(args, conversationId);
      // 视频学习台能力（问题账本 #8）：与 /api/learning/video 共用实现
      case 'video_frame_analyze':
      case 'video_transcribe':
      case 'video_mindmap':
        return ok(await executeVideoLearningTool(name, args, requireUser(userId), effectiveWorkspaceDir));
      case 'api_artifact_save':
        return await artifactSave(args, conversationId, userId);

      default:
        return fail(`未实现的 API 工具: ${name}`);
    }
  } catch (e: unknown) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/**
 * 本地 AI 写歌（2026-10-22）—— 给歌词就唱，纯本地推理。
 *
 * ★ 与 mediaComposeMusic / mediaGenerateMusic 的三方分工：
 *   music_compose  本地合成器：和弦/BPM 精确，**不能唱**
 *   music_generate 外部大模型：人声自然，但**要 key、要联网、要钱**
 *   music_sing     ← 本函数：本地模型，不上传歌词、不花钱
 *
 * ★ 产物落到会话交付目录（deliverable），让文件管理面板能看到、能直接播放。
 */
async function mediaSingWithAcestep(
  args: Record<string, unknown>,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const lyrics = String(args.lyrics ?? '').trim();
  if (!lyrics) return fail('music_sing 必须提供 lyrics（整首歌词，可用 [verse]/[chorus] 分段）');

  // 先探状态：没装就给出明确的下一步（而不是让它跑到一半失败）
  const st = await acestepStatus();
  if (st.state === 'not-installed') {
    return fail(
      `AI 写歌运行时尚未安装。缺少：${(st.missing || []).join('、')}。\n` +
      '请调用 install_resource({ resource: "acestep", action: "install" }) 安装（约 8.9GB，会先弹确认卡让用户批准）。',
    );
  }
  if (st.state === 'error') {
    return fail(`AI 写歌运行时不健康：${st.message}`);
  }

  try {
    const r = await singWithAcestep({
      lyrics,
      style: typeof args.style === 'string' ? args.style : undefined,
      duration: typeof args.duration === 'number' ? args.duration : 60,
      seed: typeof args.seed === 'number' ? args.seed : undefined,
      vocalForward: args.vocal_forward !== false,
      vocalLanguage: typeof args.vocal_language === 'string' ? args.vocal_language : 'zh',
      onProgress: (stage, p, msg) => {
        // 只记关键阶段，避免长任务把日志刷满
        if (stage === 'diffuse' || stage === 'decode') logger.info(`[music_sing] ${stage} ${Math.round(p * 100)}% ${msg}`);
      },
    });

    // 落到会话交付目录（与其它媒体产物同口径）
    let outPath = r.file;
    try {
      const art = resolveArtifactDirFor({ conversationId, category: 'deliverable' });
      if (art?.dir) {
        const fileName = `song_${Date.now()}.flac`;
        const dest = joinAnyPath(art.dir, fileName);
        await copyFile(r.file, dest);
        outPath = dest;
      }
    } catch (e: unknown) {
      logger.warn(`[music_sing] 复制到交付目录失败，保留原路径：${e instanceof Error ? e.message : String(e)}`);
    }

    return ok({
      type: 'audio',
      file: outPath,
      duration: r.duration,
      sampleRate: r.sampleRate,
      seed: r.seed,
      elapsedSec: r.elapsedSec,
      note:
        '本地模型生成（歌词未上传）。要换一版就换 seed；' +
        '人声不够清楚可用 vocal_forward=true（默认已开）或缩短时长再试。',
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail(`music_sing 生成失败：${msg}`);
  }
}

/**
 * 统一安装入口（2026-10-22）。
 *
 * ★ 此前每个资源各有一个工具、各写一份确认建议（而且语音包压根没有工具）。
 *   现在收敛到这里，真正的确认在 `llm-task-manager.confirmResourceInstall` 里做
 *   （**任何权限模式都弹**，已装则跳过）。本函数只负责：查清单 / 查状态 / 执行安装。
 *
 * ★ 执行一律转发给 INSTALLERS[id].install —— 与 UI 通道**同一个函数**。
 *   这是本设计的核心：两套实现必然漂移（UI 下好了工具说没装，或反之）。
 */
async function installResource(args: Record<string, unknown>): Promise<MpcToolExecutionResult> {
  const action = String(args.action ?? 'list');
  const resourceId = String(args.resource ?? '').trim();
  const variant = typeof args.variant === 'string' && args.variant.trim() ? args.variant.trim() : undefined;

  if (action === 'list' || !resourceId) {
    const rows = await listInstallers();
    return ok({
      resources: rows,
      hint: '用 install_resource({ resource: "<id>", action: "install" }) 安装。安装前会自动弹确认卡。',
    });
  }

  const inst = getInstaller(resourceId);
  if (!inst) {
    return fail(
      `未知资源 "${resourceId}"。可用：${Object.keys(INSTALLERS).join(' / ')}`,
    );
  }

  if (action === 'status') {
    const installed = await inst.isInstalled(variant);
    return ok({
      resource: resourceId,
      title: inst.title,
      installed,
      size: humanBytes(inst.bytes(variant)),
      target: inst.targetDir(),
      sources: inst.sources().map((s) => s.label),
    });
  }

  if (action !== 'install') return fail(`action 只能是 list / status / install（收到 "${action}"）`);

  // 已装：幂等返回，不重复下载（确认阶段也已跳过，这里是双保险）
  if (await inst.isInstalled(variant)) {
    return ok({ resource: resourceId, installed: true, message: `${inst.title} 已就绪，无需重复安装`, target: inst.targetDir() });
  }

  const logs: string[] = [];
  const onProgress: ProgressFn = (msg, p) => {
    // 只留最近若干条，避免长下载把工具输出撑爆
    logs.push(p !== undefined ? `[${p}%] ${msg}` : msg);
    if (logs.length > 40) logs.shift();
  };

  logger.info(`[install_resource] 开始安装 resource=${resourceId} variant=${variant ?? '-'}`);
  const r = await inst.install(variant, onProgress);

  if (!r.ok) {
    return fail(
      `安装 ${inst.title} 失败：${r.error || '未知错误'}\n` +
      `下载源已按国内优先自动降级过。手动兜底：${inst.manualHint().text}\n` +
      `目标目录：${inst.manualHint().dir}\n\n最近日志：\n${logs.slice(-8).join('\n')}`,
    );
  }

  return ok({
    resource: resourceId,
    installed: true,
    title: inst.title,
    path: r.path,
    target: inst.targetDir(),
    ...(r.notes?.length ? { steps: r.notes } : {}),
    log: logs.slice(-10),
  });
}

/**
 * 查单个工具的完整定义（2026-10-22 新增）。
 *
 * ★ 为什么必须补（用户明确点名）：
 *   模型从清单里看到工具名，但没有「查详情」的入口就只能瞎猜参数，
 *   或者干脆不用它 —— 这是"能力有、通道没接线"的又一例。
 *
 * ★ `executable` 字段是关键：它区分「有这个工具定义」与「这个工具真的能跑」。
 *   历史缺陷：`get_api_tools` 返回了 music_compose 的 schema，模型调用却报
 *   「内置工具不存在」（不在 SUPPORTED_API_TOOLS）→ 反复重试 → 烧 token 后失败。
 *   现在 false 会明说「未开放，别调，换同类」。
 */
async function toolDetail(name: string, userId?: string): Promise<MpcToolExecutionResult> {
  const toolName = canonicalToolName(String(name || '').trim());
  if (!toolName) return fail('name 必填（工具名，如 music_compose）');

  // 1) api 工具：从注册表取（schema 最完整）
  let def: any = null;
  let source: 'api' | 'builtin' | 'custom' | 'mcp' = 'api';
  for (const tools of getApiToolRegistry().values()) {
    const hit = tools.find((t) => t.name === toolName);
    if (hit) { def = hit; break; }
  }
  // 2) 内置工具
  if (!def) {
    const hit = getToolRegistry().list().find((t) => t.name === toolName);
    if (hit) { def = hit; source = 'builtin'; }
  }
  // 3) 自定义工具（★ 2026-10-25：同时识别暴露名 custom_<id8>_<name> —— 搜索结果给的是暴露名，
  //    旧实现只按裸名查会 miss，模型拿着搜索结果查详情会得到"没有这个工具"）
  if (!def && userId) {
    let row: any = db.prepare('SELECT name, description, parameters FROM custom_tool WHERE name = ? AND (user_id = ? OR is_public = 1)').get(toolName, userId);
    if (!row) {
      const m = /^custom_([a-zA-Z0-9]{1,8})_(.+)$/.exec(toolName);
      if (m) {
        const rows = db.prepare('SELECT id, name, description, parameters FROM custom_tool WHERE (user_id = ? OR is_public = 1) AND enabled = 1').all(userId) as any[];
        row = rows.find((r) => String(r.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) === m[1] && r.name === m[2]) || null;
      }
    }
    if (row) {
      let schema: any = { type: 'object', properties: {}, required: [] };
      try { if (row.parameters) schema = JSON.parse(row.parameters); } catch { /* 坏数据当空 schema */ }
      def = { name: toolName, description: row.description, inputSchema: schema };
      source = 'custom';
    }
  }
  // 4) MCP 工具（暴露名 mcp_<shortId>__<name>；shortId 必须唯一命中一个 server，防前缀碰撞）
  if (!def) {
    const m = /^mcp_([a-zA-Z0-9]{1,8})__(.+)$/.exec(toolName);
    if (m) {
      const servers = db.prepare('SELECT id FROM mcp_server').all() as any[];
      const hits = servers.filter((s) => mcpShortIdOf(s.id) === m[1]);
      if (hits.length === 1) {
        const hit = getToolsFromDb(hits[0].id).find((t) => t.name === m[2] && t.enabled !== false);
        if (hit) {
          def = { name: toolName, description: hit.alias || hit.description || hit.name, inputSchema: hit.inputSchema };
          source = 'mcp';
        }
      }
    }
  }

  if (!def) {
    return ok({
      name: toolName,
      found: false,
      hint: '没有这个工具。用 tool_list({module:"all", keyword:"<关键词>"}) 或 tool_search 找找同类。',
      categories: TOOL_CATEGORIES,
    });
  }

  const category = categoryOf(toolName);
  // ★ 可执行判定复用唯一口径：isApiExecutableTool（api_ 前缀 或 白名单内）
  const executable = source === 'builtin' || source === 'custom' ? true : isApiExecutableTool(toolName);

  return ok({
    name: def.name,
    found: true,
    source,
    category,
    // ★ false 时给出一句可操作的话，而不是让模型自己猜"为什么"
    executable,
    ...(executable
      ? {}
      : { warning: '该工具未开放执行（不在能力白名单），调用会失败。不要重试，改用同类可执行工具。' }),
    description: def.description || '',
    inputSchema: def.inputSchema || { type: 'object', properties: {}, required: [] },
    // ★ 自动生成 example：只给 schema 时模型常把必填项写错；
    //   给一个填好的样例，调用成功率明显更高（无需为每个工具手写 examples）。
    example: buildExampleFromSchema(def.inputSchema),
    requiresUserConfirm: classifyToolAction(toolName) !== 'read',
  });
}

/** 由 JSON Schema 生成最小可用示例：必填字段填类型占位，枚举取首值，有 default 用 default。 */
function buildExampleFromSchema(schema: any): Record<string, unknown> {
  const props = schema?.properties;
  if (!props || typeof props !== 'object') return {};
  const required: string[] = Array.isArray(schema.required) ? schema.required : [];
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(props)) {
    // 只填必填项：非必填全填会让示例臃肿且误导
    if (required.length && !required.includes(key)) continue;
    if (!required.length) continue;
    out[key] = sampleValue(props[key]);
  }
  return out;
}

function sampleValue(p: any): unknown {
  if (!p || typeof p !== 'object') return '<value>';
  if (p.default !== undefined) return p.default;
  if (Array.isArray(p.enum) && p.enum.length) return p.enum[0];
  switch (p.type) {
    case 'string': return '<string>';
    case 'integer':
    case 'number': return 0;
    case 'boolean': return false;
    case 'array': return [sampleValue(p.items)];
    case 'object': return buildExampleFromSchema(p);
    default: return '<value>';
  }
}

type SearchableToolRow = {
  name: string;
  summary: string;
  source: 'api' | 'builtin' | 'custom' | 'mcp';
  executable: boolean;
  score: number;
};

/** 工具搜索与命名空间目录共用这一份全量采集，防止“搜得到但激活目录里没有”。 */
function collectSearchableTools(userId?: string): SearchableToolRow[] {
  const rows: SearchableToolRow[] = [];
  for (const tools of getApiToolRegistry().values()) {
    for (const t of tools) {
      rows.push({
        name: t.name,
        summary: String(t.description || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        source: 'api',
        executable: isApiExecutableTool(t.name),
        score: 0,
      });
    }
  }
  for (const t of getToolRegistry().list()) {
    rows.push({
      name: t.name,
      summary: String(t.description || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      source: 'builtin',
      executable: true,
      score: 0,
    });
  }
  // ★ 2026-10-25 全量覆盖（用户要求：工具发现必须能查到系统里**所有**工具）：
  //   描述承诺"跨 api/内置/自定义/MCP 四种来源"，此前实现只覆盖前两种 —— 补齐。
  //   自定义/MCP 用**可调用暴露名**（custom_<id8>_<name> / mcp_<shortId>__<name>，与 buildToolsForBackend 一致），
  //   模型查到即可直接按该名调用。
  try {
    const customs = (userId
      ? db.prepare('SELECT id, name, description FROM custom_tool WHERE (user_id = ? OR is_public = 1) AND enabled = 1').all(userId)
      : db.prepare('SELECT id, name, description FROM custom_tool WHERE enabled = 1').all()) as any[];
    for (const ct of customs) {
      rows.push({
        name: 'custom_' + String(ct.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) + '_' + ct.name,
        summary: String(ct.description || ct.name || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        source: 'custom',
        executable: true,
        score: 0,
      });
    }
  } catch { /* 表不存在/坏数据不影响搜索主路径 */ }
  try {
    const servers = db.prepare('SELECT id FROM mcp_server').all() as any[];
    for (const s of servers) {
      for (const t of getToolsFromDb(s.id)) {
        if (t.enabled === false) continue;
        rows.push({
          name: `mcp_${mcpShortIdOf(s.id)}__${t.name}`,
          summary: String(t.alias || t.description || t.name || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          source: 'mcp',
          executable: true,
          score: 0,
        });
      }
    }
  } catch { /* 同上 */ }
  return rows;
}

/**
 * 当前智能体/会话挂载的工具名集合 —— 分类目录与按需激活的唯一边界。
 * 与 llm-task-manager.buildToolsForBackend 的挂载口径同源；未挂载工具不进目录、不可激活。
 */
function mountedToolNamesForCatalog(
  userId?: string,
  agentId?: string,
  conversationId?: string | null,
): Set<string> {
  const names = new Set<string>(['tool_catalog', 'tool_activate', 'fact_register', 'fact_resolve']);
  const builtin: string[] = [];
  const mcpMounts: Array<{ serverId: string; toolName: string }> = [];
  const customIds: string[] = [];
  if (agentId) {
    try {
      const row = db.prepare('SELECT builtin_tool_ids, mcp_tool_mounts FROM agent WHERE id = ? AND (user_id = ? OR is_public = 1)')
        .get(agentId, userId || '') as any;
      builtin.push(...JSON.parse(row?.builtin_tool_ids || '[]'));
      for (const m of JSON.parse(row?.mcp_tool_mounts || '[]')) {
        if (m?.serverId) mcpMounts.push({ serverId: m.serverId, toolName: m.toolName || '*' });
      }
    } catch { /* 坏数据按无挂载处理 */ }
  }
  if (conversationId) {
    try {
      const conv = db.prepare('SELECT builtin_tool_ids_json, custom_tool_ids_json, mcp_servers_json FROM conversation WHERE id = ?')
        .get(conversationId) as any;
      builtin.push(...JSON.parse(conv?.builtin_tool_ids_json || '[]'));
      customIds.push(...JSON.parse(conv?.custom_tool_ids_json || '[]'));
      const parsed = JSON.parse(conv?.mcp_servers_json || '[]');
      if (Array.isArray(parsed)) {
        for (const x of parsed) {
          const sid = typeof x === 'string' ? x : (x?.serverId || x?.id || '');
          if (!sid) continue;
          const disabled: string[] = typeof x === 'object' && x ? (x.disabledTools || []) : [];
          for (const t of getToolsFromDb(sid)) {
            if (t.enabled === false || disabled.includes(t.name)) continue;
            mcpMounts.push({ serverId: sid, toolName: t.name });
          }
        }
      }
    } catch { /* 同上 */ }
  }
  // 无 agent 且无会话挂载的兜底场景与 buildToolsForBackend 一致：目录覆盖全量可执行工具
  if (!agentId && builtin.length === 0 && mcpMounts.length === 0) {
    for (const r of collectSearchableTools(userId)) {
      if (r.executable) names.add(r.name);
    }
    return names;
  }
  for (const name of builtin) names.add(canonicalToolName(String(name)));
  for (const id of customIds) {
    try {
      const row = db.prepare('SELECT id, name FROM custom_tool WHERE id = ? AND enabled = 1').get(id) as any;
      if (row) names.add('custom_' + String(row.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) + '_' + row.name);
    } catch { /* 忽略单条损坏 */ }
  }
  for (const m of mcpMounts) {
    const shortId = mcpShortIdOf(m.serverId);
    if (!shortId) continue;
    for (const t of getToolsFromDb(m.serverId)) {
      if (t.enabled === false) continue;
      if (m.toolName !== '*' && m.toolName !== t.name) continue;
      names.add(`mcp_${shortId}__${t.name}`);
    }
  }
  return names;
}

/**
 * 按关键词搜索全部工具（2026-10-22 新增）。
 *
 * ★ 场景：模型不知道有哪个工具能干活时（"我想弄点声音出来"），
 *   直接搜「音频」「音乐」比逐个分类翻快得多。
 * ★ 排序：工具名精确 = 100 > 工具名包含 = 60 > 分类包含 = 40 > 描述包含 = 20。
 *   同分按名字字母序，保证结果稳定（模型可复现地选到同一个工具）。
 */
async function toolSearch(
  args: Record<string, unknown>,
  userId?: string,
  conversationId?: string,
): Promise<MpcToolExecutionResult> {
  const q = String(args.query ?? '').trim().toLowerCase();
  if (!q) return fail('query 必填（关键词，如「音乐」「下载」）');
  const sourceFilter = String(args.source ?? '').trim() as '' | 'api' | 'builtin' | 'custom' | 'mcp';
  const page = num(args, 'page', 1);
  const pageSize = num(args, 'pageSize', MAX_TOOLS_PER_CATEGORY);
  const rows = collectSearchableTools(userId);

  const scored = rows
    .filter((r) => (sourceFilter ? r.source === sourceFilter : true))
    .map((r) => {
      const n = r.name.toLowerCase();
      const cat = (categoryOf(r.name) ?? '').toLowerCase();
      let score = 0;
      if (n === q) score = 100;
      else if (n.includes(q)) score = 60;
      else if (cat.includes(q)) score = 40;
      else if (r.summary.toLowerCase().includes(q)) score = 20;
      return { ...r, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const pg = paginate(scored, page, pageSize);
  const active = new Set(getConversationToolState(conversationId).activeNamespaces.map((item) => item.namespace));
  return ok({
    query: q,
    ...(sourceFilter ? { source: sourceFilter } : {}),
    page: pg.page,
    total: pg.total,
    totalPages: pg.totalPages,
    // 搜索只回精简信息，详情让模型再调 tool_detail —— 避免一次塞满上下文
    tools: pg.items.map((r) => {
      const namespace = namespaceOfTool(r.name);
      const activationRequired = !!namespace && !active.has(namespace);
      return {
        name: r.name,
        summary: r.summary,
        source: r.source,
        executable: r.executable,
        ...(namespace ? { namespace } : {}),
        ...(activationRequired
          ? { activationRequired: true, activationHint: `先调用 tool_activate({ namespace: "${namespace}" })，下一轮即可调用` }
          : {}),
      };
    }),
    ...(pg.total === 0 ? { hint: '没搜到。换个关键词（如「音频」「图片」「下载」「git」），或用 tool_list({module:"list"}) 看全部分类。' } : {}),
    ...(pg.totalPages > pg.page ? { hint: `还有第 ${pg.page + 1} 页，传 page=${pg.page + 1}` } : {}),
  });
}

/**
 * 列出全部内置工具（2026-10-22 重写）。
 *
 * ★★★ 原实现硬编码 8 条，而实际内置工具有 58 个 —— 模型问「有哪些文件工具」时
 *   只能看到 file_read / file_write，看不到 file_edit / file_grep / file_list /
 *   file_to_markdown / file_transcode，于是误以为"没有这个能力"，转而让用户手动操作。
 *   这与本文件顶上 isApiExecutableTool 注释里记录过的那次缺陷是同一类问题：
 *   **工具存在但清单没同步**，不报错，只是能力静默消失。
 *
 * ★ 现在改为反射 core registry（真实注册表），并附分类与分页。
 *   category 取自 packages/shared 的 TOOL_TAXONOMY（单一真相源）。
 */
function getBuiltinToolDefinitions(category?: string, page = 1, pageSize = MAX_TOOLS_PER_CATEGORY) {
  const all = getToolRegistry()
    .list()
    .map((t) => ({
      name: t.name,
      summary: String(t.description || '').replace(/\s+/g, ' ').trim().slice(0, 60),
      category: categoryOf(t.name),
    }))
    .filter((t) => !!t.category);
  const filtered = category ? all.filter((t) => t.category === category) : all;
  const pg = paginate(filtered, page, pageSize);
  return {
    category: category ?? null,
    page: pg.page,
    pageSize: pg.pageSize,
    total: pg.total,
    totalPages: pg.totalPages,
    tools: pg.items,
    ...(pg.totalPages > pg.page ? { hint: `还有第 ${pg.page + 1} 页，传 page=${pg.page + 1}` } : {}),
  };
}

/** 校验定时任务调度配置：interval 优先，其次 cron（5 字段分钟粒度）；返回错误信息或 null */
function validateTaskSchedule(intervalMinutes?: number | null, cronExpr?: string | null): string | null {
  if (intervalMinutes && intervalMinutes > 0) return null;
  if (cronExpr && cronExpr.trim()) {
    return nextCronTime(cronExpr, Date.now()) === null
      ? 'cron 表达式无效（应为 5 字段分钟粒度，如 "30 9 * * *"）'
      : null;
  }
  return '请设置定时间隔（intervalMinutes）或 cron 表达式（cronExpr）';
}

/** 校验会话归属（不属于当前用户时返回 null，避免越权绑定他人会话） */
function ownConversationId(userId: string, conversationId?: string | null): string | null {
  if (!conversationId) return null;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(conversationId, userId);
  return conv ? conversationId : null;
}

/** Git 能力依赖本地 shell，Web/Mobile 平台不支持 */
async function requireGitSupport(): Promise<void> {
  const { getPlatformAdapter } = await import('@yan-zhi/core');
  if (!getPlatformAdapter().shell) {
    throw new Error('当前平台不支持 Git 操作（仅桌面端/服务端可用）');
  }
}

function pluginInfo(p: any) {
  return { manifest: p.manifest, state: p.state, error: p.error, config: p.config, source: p.source };
}

async function listWorkspaceDir(dirPath: string, workspaceDir?: string | null) {
  const base = resolveAnyPath(workspaceDir || serverState.workspaceDir || process.cwd());
  const root = resolveAnyPath(dirPath || '.', base);
  const fsAdapter = getPlatformAdapter().fs;
  if (fsAdapter.listDirEntries) return await fsAdapter.listDirEntries(root);
  const entries = await fsAdapter.readDir(root);
  return await Promise.all(entries.map(async (name) => {
    const full = joinAnyPath(root, name);
    const info = await fsAdapter.stat?.(full).catch(() => null);
    return { name, path: full, isDir: info?.isDir ?? false };
  }));
}

async function searchWorkspaceFiles(pattern: string, workspaceDir?: string | null) {
  if (!pattern) return [];
  const root = resolveAnyPath(workspaceDir || serverState.workspaceDir || process.cwd());
  const needle = pattern.replace(/\\/g, '/').toLowerCase();
  const results: string[] = [];
  const fsAdapter = getPlatformAdapter().fs;
  async function walk(dir: string, depth: number) {
    if (depth > 5 || results.length >= 200) return;
    const entries = fsAdapter.listDirEntries
      ? await fsAdapter.listDirEntries(dir).catch(() => [])
      : await fsAdapter.readDir(dir).catch(() => []).then((names) => names.map((name) => ({
          name, path: joinAnyPath(dir, name), isDir: false,
        })));
    for (const entry of entries) {
      const full = entry.path || joinAnyPath(dir, entry.name);
      const rel = relativeAnyPath(root, full).replace(/\\/g, '/');
      if (rel.toLowerCase().includes(needle)) results.push(rel);
      if (entry.isDir) await walk(full, depth + 1);
    }
  }
  await walk(root, 0);
  return results.slice(0, 200);
}
