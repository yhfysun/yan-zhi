// 运行时服务端状态（进程内存）。UI 选定工作目录后通过 /api/workspace/dir 推送到这里，
// 供 cmd_exec / listWorkspaceDir / searchWorkspaceFiles 作为默认 cwd 兜底使用。
export const serverState = {
  workspaceDir: '' as string,
  // 本服务实际监听端口（index.ts 启动时回填）。OnlyOffice 自动配置 reachableHost 时用，
  // 免得让用户手填 IP/端口。默认 3001 与 index 兜底一致。
  apiPort: 3001 as number,
};
