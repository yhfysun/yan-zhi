import { execFile } from 'node:child_process';
import { getToolRegistry, type BuiltInTool, type ToolContext } from '@yan-zhi/core';
import { scanUnifiedDiff } from './security-diff-audit.js';

export const SECURITY_DIFF_TOOL_NAME = 'security_diff_audit';

function result(data: unknown, isError = false) {
  return {
    content: [{
      type: 'text' as const,
      text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
    }],
    ...(isError ? { isError: true as const } : {}),
  };
}

function readGitDiff(cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['diff', '--no-ext-diff', '--unified=0'], {
      cwd,
      timeout: 15_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout || ''));
    });
  });
}

export function registerSecurityDiffTool(): string[] {
  const registry = getToolRegistry();
  if (registry.has(SECURITY_DIFF_TOOL_NAME)) registry.unregister(SECURITY_DIFF_TOOL_NAME);
  const tool: BuiltInTool = {
    name: SECURITY_DIFF_TOOL_NAME,
    description:
      '只读审查当前工作区 Git diff 的新增行，检查命令注入、动态代码执行、TLS 校验关闭、'
      + '硬编码密钥、SQL 拼接、危险 HTML、JWT 只解码和递归删除风险。'
      + '只覆盖已跟踪文件的 diff；需要审查未跟踪文件时请先把 unified diff 文本传给 diff。',
    inputSchema: {
      type: 'object',
      properties: {
        diff: { type: 'string', description: '可选 unified diff 文本；不传则运行 git diff' },
        maxFindings: { type: 'number', description: '最多返回条数，默认 80，上限 300' },
      },
    },
    readsExternalState: true,
    execute: async (args, ctx?: ToolContext) => {
      try {
        const provided = typeof args.diff === 'string' ? args.diff : '';
        const diff = provided || await readGitDiff(String(ctx?.workspaceDir || '.'));
        if (!diff.trim()) {
          return result({
            changedFiles: 0,
            addedLines: 0,
            findings: [],
            summary: '当前没有可扫描的已跟踪文件 diff。',
          });
        }
        return result(scanUnifiedDiff(diff, Number(args.maxFindings) || 80));
      } catch (e: any) {
        return result(`安全 Diff 审查失败：${e?.message || e}`, true);
      }
    },
  };
  registry.register(tool);
  return [SECURITY_DIFF_TOOL_NAME];
}
