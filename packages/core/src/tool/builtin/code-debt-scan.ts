// code_debt_scan — 只读扫描明确标记的简化债务：shortcut: <限制>, <何时升级>
import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { getPlatformAdapter } from '../../platform/types';
import { DEFAULT_SKIP_DIRS, resolveToolPath, walkFiles } from './fs-walk';
import { toolError } from '../result';

const SOURCE_EXTENSIONS = [
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'py', 'go', 'rs', 'java', 'kt', 'kts',
  'cs', 'c', 'cc', 'cpp', 'h', 'hpp', 'swift', 'php', 'rb', 'dart', 'sh', 'ps1',
];

const SKIP_DIRS = new Set([
  ...DEFAULT_SKIP_DIRS,
  '.yan-zhi', '.workbuddy', '.claude', '.codex', '.tmp', '.vite',
]);

const SHORTCUT_RE = /^\s*(?:(?:\/\/+|#+|<!--|\/\*+|\*+)\s*)?shortcut:\s*(.+?)\s*(?:\*\/|-->)?\s*$/i;

export interface CodeDebtItem {
  path: string;
  line: number;
  limit: string;
  upgradeWhen: string;
  raw: string;
}

function relativePath(filePath: string, root: string): string {
  const file = filePath.replace(/\\/g, '/');
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!base || base === '.') return file.replace(/^\.\//, '');
  if (file === base) return file.split('/').pop() || file;
  if (file.startsWith(`${base}/`)) return file.slice(base.length + 1);
  return file;
}

function splitShortcut(raw: string): { limit: string; upgradeWhen: string } {
  const value = raw.replace(/\s+/g, ' ').trim();
  const match = value.match(/^(.*?)(?:[,，;；]\s*)(.+)$/);
  if (!match) return { limit: value, upgradeWhen: '' };
  return {
    limit: match[1].trim(),
    upgradeWhen: match[2].trim(),
  };
}

export class CodeDebtScanTool implements BuiltInTool {
  name = 'code_debt_scan';
  description =
    '只读扫描源码中被明确标记的简化债务：`shortcut: <当前限制>, <何时升级>`。'
    + '返回文件、行号、限制和升级条件，不修改文件，也不把普通 TODO 混进来。';
  readsExternalState = true;

  inputSchema = {
    type: 'object',
    properties: {
      cwd: { type: 'string', description: '项目目录，默认当前工作目录。' },
      maxFiles: { type: 'number', description: '最多扫描文件数，默认 5000，最大 10000。' },
      maxResults: { type: 'number', description: '最多返回债务条目，默认 200，最大 1000。' },
      maxDepth: { type: 'number', description: '最大目录深度，默认 16，最大 30。' },
    },
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    const fs = ctx?.workspaceFs || getPlatformAdapter().fs;
    const root = resolveToolPath(args.cwd, ctx?.workspaceDir);
    if (!root) return toolError('code_debt_scan 需要工作目录');
    if (!(await fs.exists(root).catch(() => false))) {
      return toolError(`目录不存在：${root}`);
    }

    const maxFiles = Math.max(1, Math.min(10_000, Number(args.maxFiles) || 5000));
    const maxResults = Math.max(1, Math.min(1000, Number(args.maxResults) || 200));
    const maxDepth = Math.max(1, Math.min(30, Number(args.maxDepth) || 16));
    const files = await walkFiles(fs, root, {
      maxDepth,
      maxFiles,
      extFilter: SOURCE_EXTENSIONS,
      skipDirs: SKIP_DIRS,
    });

    const debts: CodeDebtItem[] = [];
    let truncated = false;
    let scanned = 0;

    for (const filePath of files) {
      if (ctx?.signal?.aborted) return toolError('已取消扫描');
      let content = '';
      try {
        content = await fs.readFile(filePath);
      } catch {
        continue;
      }
      if (content.length > 1024 * 1024 || content.includes('\u0000')) continue;
      scanned += 1;
      const lines = content.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const match = lines[index].match(SHORTCUT_RE);
        if (!match) continue;
        if (debts.length >= maxResults) {
          truncated = true;
          break;
        }
        const raw = match[1].trim();
        const parts = splitShortcut(raw);
        debts.push({
          path: relativePath(filePath, root),
          line: index + 1,
          limit: parts.limit,
          upgradeWhen: parts.upgradeWhen,
          raw: lines[index].trim(),
        });
      }
      if (truncated) break;
    }

    const lines = debts.length
      ? [
          `发现 ${debts.length} 条简化债务（扫描 ${scanned} 个源码文件）`,
          ...debts.map((item) => (
            `- ${item.path}:${item.line} · 限制：${item.limit}`
            + (item.upgradeWhen ? ` · 升级条件：${item.upgradeWhen}` : ' · 未写升级条件')
          )),
          ...(truncated ? [`... 已达到 maxResults=${maxResults}`] : []),
        ]
      : [`未发现 \`shortcut:\` 债务（扫描 ${scanned} 个源码文件）`];

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      _meta: {
        codeDebt: {
          root,
          scannedFiles: scanned,
          total: debts.length,
          truncated,
          items: debts,
        },
      },
    } as McpCallResult;
  }
}
