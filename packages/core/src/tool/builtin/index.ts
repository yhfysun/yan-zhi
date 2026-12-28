export { FileReadTool } from './file-read';
// ★ 工具路径的统一解析出口（2026-09-30）：前端 image_analyze 通道也要用它，
//   所以必须从包根透出（此前 fs-walk 并未导出，前端引不到）。
export { resolveToolPath, isAbsolutePath, joinPath, DEFAULT_SKIP_DIRS } from './fs-walk';
export { FileToMarkdownTool } from './file-to-markdown';
export { OfficeCreateTool, OfficeReadTool, OfficeWriteTool, OfficeSearchTool } from './office-docs';
export { OfficeTemplateListTool, OfficeTemplateRenderTool, OfficeTemplateSaveTool } from './office-templates';
export { FileWriteTool } from './file-write';
export { FileEditTool } from './file-edit';
export { FileTranscodeTool } from './file-transcode';
// apply_patch 解析/应用（2026-10-19）：server 的 path-guard 要从补丁文本里抽目标路径做越界判定，
// 所以必须从包根透出 —— 路径抽取不能另写一份解析器（两套解析必然漂移）。
export { parseApplyPatch, applyHunksToContent, type PatchOp, type PatchHunk } from './apply-patch';
export { FileGrepTool } from './file-grep';
export { FileListTool } from './file-list';
export { CodeSearchTool } from './code-search';
export { CodeOutlineTool } from './code-outline';
export { CodeRefsTool } from './code-refs';
export { CodeGraphTool } from './code-graph';
export { CodeDiagnosticsTool, runCodeDiagnostics, invalidateDiagnosticsCache, type DiagnosticsRun } from './code-diagnostics';
export { CodeVerifyTool, buildCodeVerifyPlan, detectPackageManager, type CodeVerifyMode, type PackageManager } from './code-verify';
export { CodeDebtScanTool, type CodeDebtItem } from './code-debt-scan';
export { SandboxExecTool, buildDockerSandboxArgs } from './sandbox-exec';
export { SandboxWorkerTool } from './sandbox-worker';
export { GitWorktreeTool, buildGitWorktreeArgs } from './git-worktree';
export { loadTsCompiler, tryParseAst, parseWithTs, type AstFileSummary } from './code-ast';
export { JsExecTool } from './js-exec';
export { setJsExecDataBridge, type JsDataBridge } from './js-exec';
export { PortScanTool } from './port-scan';
export { LanScanTool, probeHost, expandTargets, type ProbeResult } from './net-scan';
export { HttpRequestTool } from './http-request';
export { TcpSendTool } from './tcp-send';
export { UdpSendTool } from './udp-send';
export { DnsLookupTool } from './dns-lookup';
export { CmdExecTool } from './cmd-exec';
export { PythonExecTool } from './python-exec';
export { PySaveExecTool } from './py-save-exec';
export { DataSaveTool } from './data-save';
export { BuildChartDslTool } from './build-chart-dsl';
export { BuildDashboardDslTool, autoLayout } from './build-dashboard-dsl';
export {
  readDataEnvelope, writeDataEnvelope, summarizeEnvelope, normalizeRows, artifactPath,
  type DataEnvelope,
} from './data-artifact';
export { JobStatusTool } from './job-status';
export { JobControlTool } from './job-control';
export {
  registerBackgroundJob,
  fetchBackgroundJob,
  controlBackgroundJob,
  isUnifiedBackgroundJobId,
  type BackgroundJobView,
  type RegisterBackgroundJobInput,
} from './background-job-client';
export { DoyzTool } from './doyz';
export { NovelTuiwenTool } from './novel-tuiwen';
export { CodeVideoRenderTool } from './code-video-render';
export { BrowserToolClasses, BROWSER_TOOL_NAMES, BrowserRunRecipeTool, BrowserRunPageOperationTool, computePageStateSignature } from './browser';
// ★ A4 根治（2026-10-10）：会话标识透传的入口 —— 执行器在调用 browser_* 前设置，
//   `callBrowserApi` 把它作为 `x-yz-conversation-id` 带给服务端（读路由据此按会话隔离）。
//   ★ 本文件是**逐个具名导出**（无 `export *`）→ 漏了这一行则跨包引不到（TS2305）。
export {
  setBrowserToolConversationId,
  getBrowserToolConversationId,
  setBrowserToolWorkspaceDir,
  getBrowserToolWorkspaceDir,
  setBrowserToolJobContext,
} from './browser';
export { CallAgentTool } from './call-agent';
export { RouteAgentTool } from './route-agent';
export { AgentSearchTool } from './agent-search';
export { BuildTeamTool } from './build-team';
export { TeamListTool } from './team-list';
export {
  TeamBlackboardReadTool,
  TeamBlackboardWriteTool,
  TeamConnectTool,
} from './team-collaboration';
export { ListSubAgentsTool } from './list-sub-agents';
export { GetSubTaskDetailTool } from './get-sub-task-detail';
export { SpawnSubAgentTool } from './spawn-sub-agent';
export { PlanTasksTool, GetPlanStatusTool, ReassignTaskTool } from './plan-tasks';
export { ListModelsTool } from './list-models';
export { AskUserTool } from './ask-user';
export { DataQueryViewTool } from './data-query-view';
export { ConfirmUserTool } from './confirm-user';
export { TaskPlanTool, TaskStepTool } from './task-plan';
export { AppCreateTaskTool } from './app-create-task';
export { AppGetTaskStatusTool } from './app-get-task-status';
export { AppOpenWindowTool } from './app-open-window';
export { ScreenRecordTool } from './screen-record';
export { DemoComposeTool } from './demo-compose';
export { AnimComposeTool } from './anim-compose';
export { PublishEnqueueTool, PublishDispatchTool } from './publish-enqueue';
export { PublishMarkPublishedTool } from './publish-mark-published';
export { PublishRecordStatsTool } from './publish-record-stats';
export { DesignAssetSitesTool } from './design-asset-sites';
export { ConfigureModelPlatformTool } from './configure-model-platform';
export { ImageAnalyzeTool } from './image-analyze';
export { CompareProductsTool } from './compare-products';
export { PHONE_USE_TOOL_CLASSES } from './phone-use';
// 搜索后端原语（server MCP web_search 后端使用；web_search 不再注册为内置工具）
export {
  FetchSearchBackend,
  DuckDuckGoSearchBackend,
  BingApiSearchBackend,
  ServerSearchBackend,
  type SearchBackend,
  type SearchResult,
  type SearchSummarizer,
  type FetchSearchConfig,
  type TimeRange,
} from './web-search';

import { FileReadTool } from './file-read';
import { FileToMarkdownTool } from './file-to-markdown';
import { FileWriteTool } from './file-write';
import { OfficeCreateTool, OfficeReadTool, OfficeWriteTool, OfficeSearchTool } from './office-docs';
import { OfficeTemplateListTool, OfficeTemplateRenderTool, OfficeTemplateSaveTool } from './office-templates';
import { FileEditTool } from './file-edit';
import { FileTranscodeTool } from './file-transcode';
import { FileGrepTool } from './file-grep';
import { FileListTool } from './file-list';
import { CodeSearchTool } from './code-search';
import { CodeOutlineTool } from './code-outline';
import { CodeRefsTool } from './code-refs';
import { CodeGraphTool } from './code-graph';
import { CodeDiagnosticsTool } from './code-diagnostics';
import { CodeVerifyTool } from './code-verify';
import { CodeDebtScanTool } from './code-debt-scan';
import { GitWorktreeTool } from './git-worktree';
import { JsExecTool } from './js-exec';
import { DeviceDebugToolClasses } from './device-debug';
import { PortScanTool } from './port-scan';
import { LanScanTool } from './net-scan';
import { HttpRequestTool } from './http-request';
import { TcpSendTool } from './tcp-send';
import { UdpSendTool } from './udp-send';
import { DnsLookupTool } from './dns-lookup';
import { CmdExecTool } from './cmd-exec';
import { PythonExecTool } from './python-exec';
import { PySaveExecTool } from './py-save-exec';
import { DataSaveTool } from './data-save';
import { BuildChartDslTool } from './build-chart-dsl';
import { BuildDashboardDslTool } from './build-dashboard-dsl';
import { ModelEvalTool } from './model-eval';
import { ModelInspectTool } from './model-inspect';
import { ModelTxTool } from './model-tx';
import { ModelSpecTool } from './model-spec';
import { JobStatusTool } from './job-status';
import { JobControlTool } from './job-control';
import { DoyzTool } from './doyz';
import { NovelTuiwenTool } from './novel-tuiwen';
import { CodeVideoRenderTool } from './code-video-render';
import { BrowserToolClasses } from './browser';
import { CallAgentTool } from './call-agent';
import { RouteAgentTool } from './route-agent';
import { AgentSearchTool } from './agent-search';
import { BuildTeamTool } from './build-team';
import { TeamListTool } from './team-list';
import {
  TeamBlackboardReadTool,
  TeamBlackboardWriteTool,
  TeamConnectTool,
} from './team-collaboration';
import { ListSubAgentsTool } from './list-sub-agents';
import { GetSubTaskDetailTool } from './get-sub-task-detail';
import { SpawnSubAgentTool } from './spawn-sub-agent';
import { PlanTasksTool, GetPlanStatusTool, ReassignTaskTool } from './plan-tasks';
import { ListModelsTool } from './list-models';
import { AskUserTool } from './ask-user';
import { DataQueryViewTool } from './data-query-view';
import { ConfirmUserTool } from './confirm-user';
import { TaskPlanTool, TaskStepTool } from './task-plan';
import { AppCreateTaskTool } from './app-create-task';
import { AppGetTaskStatusTool } from './app-get-task-status';
import { AppOpenWindowTool } from './app-open-window';
import { ScreenRecordTool } from './screen-record';
import { DemoComposeTool } from './demo-compose';
import { AnimComposeTool } from './anim-compose';
import { PublishEnqueueTool, PublishDispatchTool } from './publish-enqueue';
import { SandboxWorkerTool } from './sandbox-worker';
import { PublishMarkPublishedTool } from './publish-mark-published';
import { PublishRecordStatsTool } from './publish-record-stats';
import { DesignAssetSitesTool } from './design-asset-sites';
import { ConfigureModelPlatformTool } from './configure-model-platform';
import { ImageAnalyzeTool } from './image-analyze';
import { CompareProductsTool } from './compare-products';
import { PHONE_USE_TOOL_CLASSES } from './phone-use';
import type { ToolRegistry } from '../registry';

/** 注册所有内置工具到 registry（web_search 已移除，联网查询统一委派 pageAgent） */
export function registerBuiltInTools(registry: ToolRegistry): void {
  registry.register(new FileReadTool());
  // 办公文档 → Markdown（LLM 先转 md 再用 file_read 分段读，避免直接读 office 文件）
  registry.register(new FileToMarkdownTool());
  registry.register(new FileWriteTool());
  // 办公三件套：新建 / 结构化读取（与办公工作台共用同一套 Python 生成解析）
  registry.register(new OfficeCreateTool());
  registry.register(new OfficeReadTool());
  // 办公文档写入（追加/替换内容）与工作区搜索（文件名/内容，与工作台同一口径）
  registry.register(new OfficeWriteTool());
  registry.register(new OfficeSearchTool());
  // 办公模板：先发现/语义匹配，再渲染；也可把生成结果沉淀为工作区模板。
  registry.register(new OfficeTemplateListTool());
  registry.register(new OfficeTemplateRenderTool());
  registry.register(new OfficeTemplateSaveTool());
  // 文件编辑（局部替换）与文件内容搜索（正则+上下文）——补齐「精准编辑 + 定位」能力
  registry.register(new FileEditTool());
  // 编码转换（GBK↔UTF-8 / Big5 / Shift_JIS…）：用户要求「格式转换也要有」
  registry.register(new FileTranscodeTool());
  registry.register(new FileGrepTool());
  // 目录列表 + 源码查看/搜索 + JS 沙箱执行（代码工具族）
  registry.register(new FileListTool());
  registry.register(new CodeSearchTool());
  registry.register(new CodeOutlineTool());
  // 符号定义/引用定位（对标 CodeBuddy go-to-definition / find-references 的启发式版）
  registry.register(new CodeRefsTool());
  // 仓库级符号依赖图（代码图：callers/callees/影响面评估）
  registry.register(new CodeGraphTool());
  // 静态诊断（tsc 类型检查 / eslint / node --check）—— 编码反馈闭环的"验"半边：
  // 配合 llm-task-manager 的编辑后自动诊断钩子，改完代码当场发现类型/语法错误。
  registry.register(new CodeDiagnosticsTool());
  registry.register(new CodeVerifyTool());
  registry.register(new CodeDebtScanTool());
  // 宿主 Docker 不是应用自带沙箱，也不保证所有安装环境都有 Docker。
  // 保留实现供后续显式启用的可选集成，但绝不默认注册为代码智能体能力。
  registry.register(new GitWorktreeTool());
  registry.register(new JsExecTool());
  // 独立隔离执行 worker（2026-12-27）：仅在服务端启用且宿主 Docker 可用时执行，否则 fail-closed
  registry.register(new SandboxWorkerTool());
  // 网络安全工具族（port_scan/lan_scan/tcp_send/udp_send/dns_lookup/security）已停止注册（2026-09-14 工具瘦身：
  // 渗透调试向、日常任务用不到，security 还依赖 python 运行时；源码保留，需要时恢复下一行即可）。
  // registry.register(new PortScanTool());
  // registry.register(new LanScanTool());
  registry.register(new HttpRequestTool());
  // registry.register(new TcpSendTool());
  // registry.register(new UdpSendTool());
  // registry.register(new DnsLookupTool());
  registry.register(new CmdExecTool());
  registry.register(new PythonExecTool());
  // 真机调试家族（2026-11-21）：device_webview_list / device_console_read / device_eval
  // ★ 独立家族不挂 browser_ 前缀 —— browser_* 被 pageAgent 专属过滤，真机调试要给
  //   编码/测试助手等任意智能体挂载（走 /api/device-debug：adb forward + CDP 直连真机 WebView）。
  for (const ToolClass of DeviceDebugToolClasses) {
    registry.register(new ToolClass());
  }
  // 后台作业状态轮询（与 python_exec background=true 配套；只读作业目录）
  registry.register(new JobStatusTool());
  registry.register(new JobControlTool());
  registry.register(new DoyzTool());
  // 有声小说推文视频生成（章节txt + 背景视频 → 标题/字幕/配音成片）
  registry.register(new NovelTuiwenTool());
  // 代码渲染视频（与 api_video_generate 大模型直出并列的第二种模式）
  registry.register(new CodeVideoRenderTool());
  // 浏览器自动化工具集（E3）
  // 手机没有桌面浏览器面板/Playwright，移动端不注册；否则模型会看到一组必失败的工具。
  if (!process.env.MOBILE_MODE && process.env.DISABLE_PLAYWRIGHT !== '1') {
    for (const ToolClass of BrowserToolClasses) {
      registry.register(new ToolClass());
    }
  }
  // 子智能体委派工具（E7）
  registry.register(new CallAgentTool());
  registry.register(new RouteAgentTool());
  registry.register(new AgentSearchTool());
  // 「一句话建群」：成建制交付一支可复用团队（命中复用 / 缺则持久新建 / 全部拉进当前会话）
  registry.register(new BuildTeamTool());
  registry.register(new TeamListTool());
  registry.register(new TeamBlackboardReadTool());
  registry.register(new TeamBlackboardWriteTool());
  registry.register(new TeamConnectTool());
  // 子智能体列表查询工具（E7b）—— 让 LLM 动态发现可用子智能体及其 ID
  registry.register(new ListSubAgentsTool());
  // 子任务执行详情查询（2026-10-09）：编排者分析子智能体失败原因用；实际执行由 server executeTool 拦截
  registry.register(new GetSubTaskDetailTool());
  // ★ 运行时**现场生成**子智能体（对齐 AOrchestra）：主智能体按需填四元组，库里不留角色。
  //   与 call_agent（调已存在的）互补：一个"点名调用"，一个"现场定制"。
  registry.register(new SpawnSubAgentTool());
  // 多智能体编排工具（2026-10-08）：schema 注册；实际执行由 server executeTool 拦截
  registry.register(new PlanTasksTool());
  registry.register(new GetPlanStatusTool());
  registry.register(new ReassignTaskTool());
  // 可用模型查询工具 —— 让 LLM 动态发现平台/模型/能力，为 call_agent 指定模型与多模态选型提供依据
  registry.register(new ListModelsTool());
  // 交互式工具（E12）：反问弹窗 + 任务规划进度（实际执行由 UI 层 dispatchToolCall 拦截）
  registry.register(new AskUserTool());
  // 数据看板内嵌（2026-10-26）：schema 注册；实际执行由前端 chat.ts 拦截
  registry.register(new DataQueryViewTool());
  // 取数产物 → 图表 → 看板（P1–P3，2026-10-26）：
  //   data_save / py_save_exec 落盘 {columns,rows,total}；build_chart_dsl 出图；build_dashboard_dsl 组装
  registry.register(new DataSaveTool());
  registry.register(new PySaveExecTool());
  registry.register(new BuildChartDslTool());
  registry.register(new BuildDashboardDslTool());
  // 自研无头参数化几何内核（ygeo）：写脚本 → 几何事实 + GLB/SVG/OBJ/STL 产物。
  // ★ 与 build_chart_dsl 同一范式：产物落盘 + [ypart] 标记，网格数据不进模型上下文。
  registry.register(new ModelEvalTool());
  registry.register(new ModelInspectTool());
  registry.register(new ModelTxTool());
  registry.register(new ModelSpecTool());
  registry.register(new ConfirmUserTool());
  registry.register(new TaskPlanTool());
  registry.register(new TaskStepTool());
  // 应用即工具（2026-10-17）：模型自己发起顶层任务（schema 注册；实际执行由 server executeTool 拦截）
  registry.register(new AppCreateTaskTool());
  // 派发后的状态跟进（纯读；实际执行由 server executeTool 拦截）
  registry.register(new AppGetTaskStatusTool());
  // 弹独立执行窗口（server 拦截 → app:open_window 事件 → 主窗口开子窗口）
  registry.register(new AppOpenWindowTool());
  // 桌面录屏（server 委托前端 → 主进程 capturePage + ffmpeg）
  registry.register(new ScreenRecordTool());
  // 演示视频后期合成（标题条 + 步骤字幕 + 片尾卡；python 管线，registry 直执行）
  registry.register(new DemoComposeTool());
  // 科普动画画面层（概念/流程/对比模板；PIL 出帧，registry 直执行）
  registry.register(new AnimComposeTool());
  // 发布队列入队（只入队不发布；server executeTool 拦截写库）
  registry.register(new PublishEnqueueTool());
  registry.register(new PublishDispatchTool());
  // 发布完成回写（approved → published；server executeTool 拦截）
  registry.register(new PublishMarkPublishedTool());
  // 发布后数据回传（复盘链路；server executeTool 拦截）
  registry.register(new PublishRecordStatsTool());
  // 免费设计素材站点清单（纯静态信息，registry 直执行）
  registry.register(new DesignAssetSitesTool());
  registry.register(new ConfigureModelPlatformTool());
  registry.register(new ImageAnalyzeTool());
  // 店铺运营的选品/货源链路以 compare_products 为同款匹配核心；未挂载该工具的会话不会看到它，
  // 但店铺助手必须能真实执行，否则提示词会反复推荐一个不存在的工具。
  registry.register(new CompareProductsTool());
  for (const ToolClass of PHONE_USE_TOOL_CLASSES) {
    registry.register(new ToolClass());
  }
}

/** 注册管理工具函数到 registry（getExtraSources：自定义/MCP 等额外发现来源，由 server 注入） */
export async function registerManagementTools(
  registry: ToolRegistry,
  getDb: () => any,
  getExtraSources?: (userId?: string) => Array<{ name: string; description?: string; source: 'api' | 'builtin' | 'custom' | 'mcp' }>,
): Promise<void> {
  const mod = await import('./management');
  mod.registerManagementTools(registry, getDb, getExtraSources);
}
