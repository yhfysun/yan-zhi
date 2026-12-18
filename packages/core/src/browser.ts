/**
 * 浏览器端安全的 @yan-zhi/core 入口。
 *
 * 前端 Vite 构建只允许从这里导入根包。完整 index.ts 还会导出 tool / workflow /
 * automation / plugin runtime，连带 Node 文件系统、子进程、网络扫描等上万模块，
 * 会让 Web/移动端/桌面渲染层打包 OOM，并把服务端能力塞进浏览器包。
 *
 * 新增前端根包导出时先确认不依赖 Node 内置模块，并补到这里。
 */
export * from './platform/types';
export * from './llm/client';
export * from './mcp/client';
export * from './db/conversation-source';
export * from './preview';
export { convertDocumentBytesToMarkdown } from './tool/builtin/file-to-markdown';
export * from './plugin/types';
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
