// sandbox_worker —— 独立隔离执行 worker 的结构化作业工具（2026-12-27）。
// 只接受 { runtime, script, timeoutMs }；镜像/挂载/资源配额由服务端固定，模型不可控。
// 实际执行由 server 的 executeTool 拦截处理（独立容器、默认无网络、非 root、fail-closed）。
import type { BuiltInTool } from '../types';
import type { McpCallResult } from '../../mcp/client';

export class SandboxWorkerTool implements BuiltInTool {
  name = 'sandbox_worker';
  description =
    '把一段 Node.js 或 Python 脚本提交到独立隔离执行 worker（容器：默认无网络、非 root、只读根文件系统、CPU/内存/PID/超时配额）。'
    + '只有服务端启用隔离 worker 且宿主 Docker 可用时才会执行；未启用时明确失败，绝不退回宿主进程。';
  inputSchema = {
    type: 'object',
    properties: {
      runtime: { type: 'string', enum: ['node', 'python'], description: '脚本运行时：node 或 python。' },
      script: { type: 'string', description: '要执行的脚本正文（≤64KB）。' },
      timeoutMs: { type: 'number', description: '超时毫秒，默认 60000，最大 300000。' },
    },
    required: ['runtime', 'script'],
  };

  async execute(_args: Record<string, unknown>): Promise<McpCallResult> {
    return {
      content: [{ type: 'text', text: 'sandbox_worker intercepted by server.' }],
    };
  }
}
