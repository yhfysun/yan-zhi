// @yan-zhi/core - 业务核心逻辑（平台无关）
export * from './platform/types';
export { convertDocumentBytesToMarkdown } from './tool/builtin/file-to-markdown';
export * from './llm/client';
export * from './llm/stream';
export * from './llm/responses';
export * from './llm/gemini';
export * from './llm/tool-call-deltas';
// 上游 URL 拼接的唯一实现（2026-10-17）：server 的 llm-proxy 与 core 的 LlmClient **必须共用**，
// 否则两端各拼一次迟早漂移成两套规则（国产厂商的路径问题是最大受害者）。
export * from './llm/api-path';
export { reorderToolGroups } from './llm/message-order';
export * from './llm/tool-args-advice';
export * from './mcp/client';
// MCP OAuth 2.1 协议层：元数据发现、动态客户端注册、PKCE 与令牌交换（不持有凭证存储）。
export * from './mcp/oauth';
export * from './workflow/engine';
export * from './workflow/nodes';
export * from './automation/runner';
export * from './compress/window';
export * from './compress/tool-juice';
export * from './db/schema';
// 会话来源标记（2026-10-16）：写入口与列表过滤的白名单唯一出口
export * from './db/conversation-source';
// 页面指令的导入校验（P3-2）：导出/导入共用，导入的脚本强制"每次确认"
export * from './db/page-command-import';
// ★ Workcell 领域核心（apps/server/src/services/workcell-core.ts）依赖 node:os / node:fs / node:path，
//   只能由 Node 端导入；它放在 server 侧还有一个硬理由：插件后端 bundle 只按
//   原始 specifier 外部化工作区包，相对路径穿透会把 core 整包复制进插件包。
//   绝不要在这里 export * —— 前端从 @yan-zhi/core 导入时会把 node:os 拉进浏览器模块图，
//   Vite 外部化后一访问 homedir 就抛 Uncaught Error（2026-12-05 实报）。
export * from './skill/loader';
export * from './tool';
export * from './plugin';
export * from './preview';
export * from './office/office-template-catalog';
export * from './office/office-template-render';
export * from './office/workspace-office-templates';
export {
  localListBases,
  localCreateBase,
  localUpdateBase,
  localDeleteBase,
  localListDocs,
  localAddDoc,
  localDeleteDoc,
  localSearch,
  localSearchAll,
  localEmbed,
} from './kb/local-knowledge';
