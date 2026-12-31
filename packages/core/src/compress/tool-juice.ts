/**
 * TokenJuice：工具输出**前置分类压缩**（2026-12-19）。
 *
 * 灵感：OpenHuman 的 TokenJuice 管道——工具结果进模型上下文之前，先过一道
 * 「分类 → 规则匹配 → 结构化压缩」，把 git/npm/docker/kubectl 等命令的噪声
 * 在源头榨干，而不是等到 capStaleToolResults 做通用的首尾截断。
 *
 * 设计原则：
 * - **只做格式化**（去重行、表格截断、HTML→MD、长链缩短），不做语义摘要——
 *   零误删风险，压缩比可预期。
 * - **幂等**：已压缩过的文本再跑一次不变。
 * - **只处理超阈值的输出**：短输出 (< MIN_JUICE_CHARS) 原样通过，不做无谓变换。
 * - **可追溯**：返回压缩元数据，供 observability 统计节省量。
 *
 * 与现有 capStaleToolResults / capLongText 的关系：
 * - Juice 是**每步常态、工具粒度**的第一道防线（识别出 git status 然后结构化精简）；
 * - capStaleToolResults 是**时间窗口分级**的第二道防线（不管什么工具、按新旧硬截）。
 * - 两者叠加使用：Juice 先把内容"瘦下来"，capStale 再把"仍超长的"裁成首尾节选。
 */
import type { Message } from '@yan-zhi/shared';
import { estimateTokens } from '@yan-zhi/shared';

// ────────────────────── 接口 ──────────────────────

export interface JuiceResult {
  juiced: string;
  originalChars: number;
  juicedChars: number;
  originalTokens: number;
  juicedTokens: number;
  rulesApplied: string[];
}

export interface JuiceRule {
  /** 规则名（日志用） */
  name: string;
  /** 匹配条件：给定工具名和输入参数，是否适用 */
  match: (toolName: string, toolInput: string) => boolean;
  /** 压缩函数 */
  transform: (output: string) => string;
}

// ────────────────────── 内置规则 ──────────────────────

/** 最短触发字符数：短于这个值的输出不值得 Juice（避免无谓计算） */
const MIN_JUICE_CHARS = 500;

// --- git status 精简 ---
function compactGitStatus(output: string): string {
  const lines = output.split('\n');
  const kept: string[] = [];
  let droppedCount = 0;
  for (const line of lines) {
    // 保留关键信息行：分支头、ahead/behind、Changes 标题、stash 提示
    if (
      /^(On branch|HEAD detached|Your branch|Changes|Untracked files|stash|no changes|nothing to commit|both modified|Conflicts)/.test(line)
      || /^\s+(deleted|renamed|new file|modified):/.test(line)
      || line.trim() === ''
    ) {
      kept.push(line);
      droppedCount = 0;
    } else if (/^\s+(use "|both |added by|deleted by)/.test(line)) {
      // 操作提示行 ("use git add ..." 等)，保留前 2 条后折叠
      droppedCount++;
      if (droppedCount <= 2) kept.push(line);
    } else {
      droppedCount++;
      if (droppedCount <= 2) kept.push(line);
    }
  }
  if (droppedCount > 2) {
    kept.push(`  ... (${droppedCount - 2} 条提示已折叠)`);
  }
  return kept.join('\n');
}

// --- git diff/log 精简：保留 ±行 + 文件头，去掉无变更上下文 ---
function compactGitDiff(output: string): string {
  const lines = output.split('\n');
  const kept: string[] = [];
  let contextRun = 0;
  for (const line of lines) {
    if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) {
      contextRun = 0;
      kept.push(line);
    } else if (line.startsWith('+') || line.startsWith('-')) {
      contextRun = 0;
      kept.push(line);
    } else {
      contextRun++;
      // 连续无变更行最多保留 3 行
      if (contextRun <= 3) kept.push(line);
    }
  }
  return kept.join('\n');
}

// --- npm/pnpm install 精简：保留摘要行，去掉逐包行 ---
function compactNpmInstall(output: string): string {
  const lines = output.split('\n');
  const summaryLines: string[] = [];
  const warnLines: string[] = [];
  let packageCount = 0;
  for (const line of lines) {
    if (/(added|removed|changed|packages|up to date|Done|Reusing|Lockfile|resolved \d)/.test(line)) {
      summaryLines.push(line);
    } else if (/(warn|error|deprecated|EBADENGINE)/i.test(line)) {
      warnLines.push(line);
    } else if (/^\s*[+~-]\s/.test(line)) {
      packageCount++;
    } else if (line.trim() !== '' && !/^\s*$/.test(line)) {
      // 其他非空行保留
      summaryLines.push(line);
    }
  }
  const parts: string[] = [];
  if (packageCount > 0) parts.push(`[${packageCount} 个包变更已省略]`);
  parts.push(...summaryLines);
  if (warnLines.length > 0) {
    parts.push('--- 警告 ---');
    parts.push(...warnLines.slice(0, 10));
    if (warnLines.length > 10) parts.push(`... (${warnLines.length - 10} 条警告省略)`);
  }
  return parts.join('\n') || output;
}

// --- 通用表格截断（docker ps / kubectl get / ls -la 等大表）---
function truncateTable(output: string, maxRows = 25): string {
  const lines = output.split('\n');
  if (lines.length <= maxRows + 3) return output; // +3 给 header + separator + footer
  const header = lines[0];
  const separator = lines[1] || '';
  const dataLines = lines.slice(2);
  const kept = [header, separator, ...dataLines.slice(0, maxRows)];
  kept.push(`... 省略 ${dataLines.length - maxRows} 行 ...`);
  return kept.join('\n');
}

// --- 去连续重复行 ---
function deduplicateConsecutiveLines(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let prev = '';
  let dupCount = 0;
  for (const line of lines) {
    if (line === prev && line.trim() !== '') {
      dupCount++;
    } else {
      if (dupCount > 1) out.push(`  [×${dupCount} 重复省略]`);
      out.push(line);
      prev = line;
      dupCount = 1;
    }
  }
  if (dupCount > 1) out.push(`  [×${dupCount} 重复省略]`);
  return out.join('\n');
}

// --- 长 URL 缩短（保留域名和末尾标识符）---
function shortenLongUrls(text: string): string {
  return text.replace(
    /https?:\/\/[^\s"')\]]{60,}/g,
    (url) => {
      const u = new URL(url);
      const path = u.pathname.length > 30 ? u.pathname.slice(0, 20) + '…' + u.pathname.slice(-8) : u.pathname;
      return `${u.protocol}//${u.host}${path}`;
    },
  );
}

// --- HTML 标签剥离（webfetch / browser 结果）---
function htmlToMarkdownLite(text: string): string {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '  - ')
    .replace(/<h([1-6])[^>]*>/gi, (_, n) => '#'.repeat(Number(n)) + ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// --- 测试输出精简（RTK 口径：几百条通过记录只报总数，失败用例/期望/实际/堆栈必留）---
const TEST_PASS_LINE_RE = /^\s*(?:✓|✔|√|ok\b|PASS\b|passed\b|\.\.\. ok\b)/i;
const TEST_COLLAPSE_MARKER = '[tests: ';

function compactTestOutput(output: string): string {
  if (output.includes(TEST_COLLAPSE_MARKER)) return output; // 幂等
  const lines = output.split('\n');
  const kept: string[] = [];
  let passRun = 0;
  const flush = () => {
    if (passRun > 0) {
      kept.push(`  [tests: ${passRun} 条通过记录已折叠；失败用例、期望/实际与堆栈完整保留]`);
      passRun = 0;
    }
  };
  for (const line of lines) {
    if (TEST_PASS_LINE_RE.test(line)) {
      passRun++;
    } else {
      flush();
      kept.push(line);
    }
  }
  flush();
  return kept.join('\n');
}

// --- eslint / tsc 输出精简：错误必留，同类 warning 折叠 ---
const LINT_DIAG_RE = /^(.+?)[:(](\d+)[,:](\d+)[):]?\s*(error|warning)\s+(.*)$/i;
const LINT_COLLAPSE_MARKER = '[lint: ';

function compactLintOutput(output: string): string {
  if (output.includes(LINT_COLLAPSE_MARKER)) return output; // 幂等
  const lines = output.split('\n');
  const kept: string[] = [];
  let warnRun = 0;
  const flush = () => {
    if (warnRun > 0) {
      kept.push(`  [lint: ${warnRun} 条 warning 已折叠；error 完整保留]`);
      warnRun = 0;
    }
  };
  for (const line of lines) {
    const m = LINT_DIAG_RE.exec(line);
    if (m && m[4].toLowerCase() === 'warning') {
      warnRun++;
    } else {
      flush();
      kept.push(line);
    }
  }
  flush();
  return kept.join('\n');
}

// ────────────────────── 规则注册表 ──────────────────────

/** 工具名 → 可能的命令提取（言智的 bash/python 工具把命令存在 arguments 里） */
function extractBashCommand(toolInput: string): string {
  try {
    const parsed = JSON.parse(toolInput);
    return String(parsed.command || parsed.cmd || parsed.input || parsed.script || parsed.code || '').slice(0, 200);
  } catch {
    return toolInput.slice(0, 200);
  }
}

const isBashTool = (name: string) =>
  name === 'bash' || name === 'cmd_exec' || name === 'python_exec' || name === 'script_exec'
  || name === 'shell' || (name.startsWith('mcp_') && name.includes('exec'));
const isWebTool = (name: string) => name === 'webfetch' || name === 'browser_snapshot' || name === 'browser_get_page_content';

export const BUILTIN_JUICE_RULES: JuiceRule[] = [
  {
    name: 'git-status',
    match: (toolName, input) => isBashTool(toolName) && /\bgit\s+status\b/.test(extractBashCommand(input)),
    transform: compactGitStatus,
  },
  {
    name: 'git-diff',
    match: (toolName, input) => isBashTool(toolName) && /\bgit\s+(diff|log\s+--oneline|show\s+--stat)\b/.test(extractBashCommand(input)),
    transform: compactGitDiff,
  },
  {
    name: 'npm-install',
    match: (toolName, input) => isBashTool(toolName) && /\b(npm\s+(install|i)\b|pnpm\s+(add|i)\b|yarn\s+(add|install))\b/.test(extractBashCommand(input)),
    transform: compactNpmInstall,
  },
  {
    name: 'docker-table',
    match: (toolName, input) => isBashTool(toolName) && /\b(docker\s+ps|docker\s+images|kubectl\s+get)\b/.test(extractBashCommand(input)),
    transform: (out) => truncateTable(out, 20),
  },
  {
    name: 'ls-recursive',
    match: (toolName, input) => isBashTool(toolName) && /\bls\s+.*-[a-z]*R\b/.test(extractBashCommand(input)),
    transform: (out) => truncateTable(out, 40),
  },
  {
    name: 'test-output',
    match: (toolName, input) => isBashTool(toolName)
      && /\b(vitest|jest|pytest|mocha|npm\s+test|pnpm\s+(test|vitest)|go\s+test|cargo\s+test)\b/.test(extractBashCommand(input)),
    transform: compactTestOutput,
  },
  {
    name: 'lint-output',
    match: (toolName, input) => isBashTool(toolName)
      && /\b(eslint|tsc|vue-tsc)\b/.test(extractBashCommand(input)),
    transform: compactLintOutput,
  },
  {
    name: 'html-strip',
    match: (toolName) => isWebTool(toolName),
    transform: htmlToMarkdownLite,
  },
  {
    // 通用：所有长输出都过一遍去重复行 + URL 缩短
    name: 'dedup-lines',
    match: () => true,
    transform: deduplicateConsecutiveLines,
  },
  {
    name: 'url-shorten',
    match: () => true,
    transform: shortenLongUrls,
  },
];

// ────────────────────── 核心函数 ──────────────────────

/**
 * 从消息列表中构建 toolCallId → { toolName, arguments } 的映射。
 * 遍历 assistant 消息的 toolCalls 数组，匹配每个 toolCallId。
 *
 * ★ 2026-12-31 起导出：`capStaleToolResults` 的淘汰档（`retireStaleToolResults`）
 *   需要按工具名判定可淘汰类别，复用本映射（同一条构建路径，避免两套漂移）。
 */
export function buildToolCallMap(messages: Message[]): Map<string, { name: string; input: string }> {
  const map = new Map<string, { name: string; input: string }>();
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.toolCalls) continue;
    for (const tc of m.toolCalls as any[]) {
      const id = tc.id || '';
      // 两种形态：OpenAI 格式 (function.name) 和内部格式 (toolName)
      const name = tc.function?.name || tc.toolName || '';
      const rawArgs = tc.function?.arguments ?? tc.arguments ?? '';
      const input = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs || '');
      if (id && name) map.set(id, { name, input });
    }
  }
  return map;
}

/**
 * 对单条工具输出文本跑 Juice 规则链。
 * 规则按注册顺序匹配，一条输出可命中多条规则（依次链式压缩）。
 */
export function juiceToolOutput(
  toolName: string,
  toolInput: string,
  output: string,
  rules: JuiceRule[] = BUILTIN_JUICE_RULES,
): JuiceResult {
  const originalChars = output.length;
  const originalTokens = estimateTokens(output);

  if (originalChars < MIN_JUICE_CHARS) {
    return {
      juiced: output,
      originalChars, juicedChars: originalChars,
      originalTokens, juicedTokens: originalTokens,
      rulesApplied: [],
    };
  }

  let text = output;
  const applied: string[] = [];
  for (const rule of rules) {
    try {
      if (rule.match(toolName, toolInput)) {
        const before = text;
        text = rule.transform(text);
        if (text !== before) {
          applied.push(rule.name);
        }
      }
    } catch {
      // 单条规则异常不影响后续
    }
  }

  const juicedTokens = estimateTokens(text);
  return {
    juiced: text,
    originalChars,
    juicedChars: text.length,
    originalTokens,
    juicedTokens,
    rulesApplied: applied,
  };
}

/**
 * ★ 批量压缩：对消息列表中所有 tool 角色的消息做 Juice。
 * 返回**新数组**（不原地修改），同时收集统计信息。
 *
 * 集成点：在 `capStaleToolResults()` 之前调用——
 * 先 Juice 把内容瘦下来（结构化精简），再 capStale 做通用首尾截断（兜底）。
 */
export function juiceMessages(
  messages: Message[],
  opts?: {
    rules?: JuiceRule[];
    /** 只 juice 超过此排名的工具结果（与 capStale 的 keepRecent 对齐） */
    keepRecent?: number;
    /** 是否收集统计 */
    collectStats?: boolean;
  },
): { messages: Message[]; stats: JuiceStats[] } {
  const { rules = BUILTIN_JUICE_RULES, keepRecent = 6, collectStats = false } = opts || {};
  const callMap = buildToolCallMap(messages);

  // 按 tool 消息从末尾数排名（与 capStaleToolResults 同逻辑）
  const toolRank = new Map<number, number>();
  let rank = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'tool') { toolRank.set(i, rank++); }
  }

  const stats: JuiceStats[] = [];
  let changed = false;
  const out = messages.map((m, i) => {
    const r = toolRank.get(i);
    if (r === undefined) return m; // 非 tool
    if (r < keepRecent) return m;  // 最近 N 条保留原文

    const text = m.content || '';
    if (text.length < MIN_JUICE_CHARS) return m;

    // 查找对应的 tool name + input
    const tcId = m.toolCallId || '';
    const callInfo = callMap.get(tcId);
    const toolName = callInfo?.name || '';
    const toolInput = callInfo?.input || '';

    const result = juiceToolOutput(toolName, toolInput, text, rules);
    if (result.rulesApplied.length === 0 || result.juiced === text) return m;

    changed = true;
    if (collectStats) {
      stats.push({
        messageId: m.id,
        toolName,
        rulesApplied: result.rulesApplied,
        savedTokens: result.originalTokens - result.juicedTokens,
        savedChars: result.originalChars - result.juicedChars,
      });
    }
    return { ...m, content: result.juiced };
  });

  return { messages: changed ? out : messages, stats };
}

export interface JuiceStats {
  messageId: string;
  toolName: string;
  rulesApplied: string[];
  savedTokens: number;
  savedChars: number;
}
