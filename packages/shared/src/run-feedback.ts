/**
 * 运行反馈闭环的共享纯逻辑。
 *
 * 这一层不读写文件、不启动命令，也不依赖 Node 专属 API：
 * `code_verify`、服务端反馈环和前端展示都使用同一套失败分类、指纹和预算判定，
 * 避免三处各写一套正则后对「同一个错误」得出不同结论。
 */

export type FailureCategory =
  | 'code'
  | 'dependency'
  | 'runtime'
  | 'environment'
  | 'flaky'
  | 'integrity'
  | 'unknown';

export type FailureConfidence = 'high' | 'medium' | 'low';

export type FeedbackLoopStatus =
  | 'verifying'
  | 'repairing'
  | 'reverifying'
  | 'succeeded'
  | 'exhausted'
  | 'needs_human'
  | 'cancelled';

export type FeedbackStopReason =
  | 'environment'
  | 'dependency'
  | 'flaky'
  | 'integrity'
  | 'no_progress'
  | 'max_rounds'
  | 'agent_failed'
  | 'no_verify_commands'
  | 'recipe_changed'
  | 'snapshot_failed'
  | 'cancelled'
  | 'interrupted';

export interface FailurePrimaryLocation {
  message: string;
  code?: string;
  file?: string;
  line?: number;
  column?: number;
  symbol?: string;
  testName?: string;
}

export interface FailureBrief {
  loopId?: string;
  round?: number;
  recipeId: string;
  category: FailureCategory;
  fingerprint: string;
  confidence: FailureConfidence;
  primary: FailurePrimaryLocation;
  relatedFiles: string[];
  excerpt: string;
  retryable: boolean;
  evidenceIds: string[];
  attempt: number;
  maxAttempts: number;
}

export interface FailureAnalysisInput {
  recipeId: string;
  command: string[];
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  output?: string;
  workspaceRoot?: string;
  loopId?: string;
  round?: number;
  attempt?: number;
  maxAttempts?: number;
  evidenceIds?: string[];
}

export interface FeedbackBudgetInput {
  category: FailureCategory;
  roundCount: number;
  maxRounds: number;
  previousFingerprint?: string | null;
  currentFingerprint?: string | null;
}

export interface FeedbackBudgetDecision {
  action: 'repair' | 'stop';
  loopStatus?: 'needs_human' | 'exhausted';
  stopReason?: FeedbackStopReason;
}

export interface RepairIntegrityInput {
  changedFiles: string[];
  diff?: string;
}

export interface RepairIntegrityResult {
  risky: boolean;
  reasons: string[];
}

const ANSI_PATTERN = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  [/((?:api[_-]?key|access[_-]?token|auth[_-]?token|password|secret|authorization|cookie)\s*[:=]\s*)[^\s,;'"\n]+/gi, '$1[REDACTED]'],
  [/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[REDACTED]@'],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, '[REDACTED_KEY]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_KEY]'],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripAnsi(text: string): string {
  return String(text || '').replace(ANSI_PATTERN, '');
}

function rootVariants(workspaceRoot?: string): string[] {
  const raw = String(workspaceRoot || '').trim();
  if (!raw) return [];
  const forward = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const back = raw.replace(/\//g, '\\').replace(/\\+$/, '');
  return [...new Set([raw.replace(/[\\/]+$/, ''), forward, back].filter(Boolean))]
    .sort((a, b) => b.length - a.length);
}

export function redactRunFeedbackText(text: string, workspaceRoot?: string): string {
  let out = stripAnsi(text).replace(/\r\n?/g, '\n');
  for (const root of rootVariants(workspaceRoot)) {
    out = out.replace(new RegExp(escapeRegExp(root), 'gi'), '<workspace>');
  }
  out = out.split('\n').map((line) => (
    line.includes('<workspace>') ? line.replace(/\\/g, '/') : line
  )).join('\n');
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function normalizeFeedbackPath(raw: string, workspaceRoot?: string): string {
  let value = String(raw || '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\\/g, '/');
  value = value.replace(/^file:\/\//i, '');
  const root = String(workspaceRoot || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (root && value.toLowerCase().startsWith(`${root.toLowerCase()}/`)) {
    value = value.slice(root.length + 1);
  }
  value = value.replace(/^\.\/+/, '').replace(/\/+/g, '/');
  if (/^(?:[A-Za-z]:)?\//.test(value) || value.startsWith('<workspace>/')) {
    const parts = value.replace(/^<workspace>\//, '').split('/').filter(Boolean);
    return `<external>/${parts.slice(-4).join('/')}`;
  }
  return value || '<unknown>';
}

function toPositiveInt(raw: unknown): number | undefined {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : undefined;
}

function relativeFilePath(raw: string, workspaceRoot?: string): string {
  return normalizeFeedbackPath(raw, workspaceRoot);
}

interface PrimaryMatch {
  primary: FailurePrimaryLocation;
  lineIndex: number;
  confidence: FailureConfidence;
  related: string[];
  categoryHint?: FailureCategory;
}

function findTsError(lines: string[], workspaceRoot?: string): PrimaryMatch | null {
  const patterns = [
    /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/,
    /^(.+?):(\d+):(\d+)\s+-\s+error\s+(TS\d+):\s*(.+)$/,
  ];
  for (let index = 0; index < lines.length; index += 1) {
    for (const pattern of patterns) {
      const match = pattern.exec(lines[index].trim());
      if (!match) continue;
      const rawMessage = match[5].trim();
      const moduleMatch = /Cannot find module ['"]([^'"]+)['"]/.exec(rawMessage);
      const specifier = moduleMatch?.[1] || '';
      const packageLike = specifier && !specifier.startsWith('.') && !specifier.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(specifier);
      return {
        primary: {
          message: rawMessage,
          code: match[4],
          file: relativeFilePath(match[1], workspaceRoot),
          line: toPositiveInt(match[2]),
          column: toPositiveInt(match[3]),
        },
        lineIndex: index,
        confidence: 'high',
        related: [relativeFilePath(match[1], workspaceRoot)],
        ...(packageLike ? { categoryHint: 'dependency' as const } : {}),
      };
    }
  }
  return null;
}

function extractStackFrames(lines: string[], workspaceRoot?: string): Array<{ file: string; line?: number; column?: number }> {
  const out: Array<{ file: string; line?: number; column?: number }> = [];
  const pattern = /^\s*at\s+(?:(?:async\s+)?.*?\s+\()?((?:[A-Za-z]:[\\/]|\/|\.{0,2}[\\/])?[^()\s]+):(\d+):(\d+)\)?$/;
  for (const line of lines) {
    if (/node_modules|node:internal|internal\/modules|<anonymous>/.test(line)) continue;
    const match = pattern.exec(line);
    if (!match) continue;
    const file = relativeFilePath(match[1], workspaceRoot);
    if (!out.some((item) => item.file === file)) {
      out.push({ file, line: toPositiveInt(match[2]), column: toPositiveInt(match[3]) });
    }
    if (out.length >= 8) break;
  }
  return out;
}

function findTestFailure(lines: string[], workspaceRoot?: string): PrimaryMatch | null {
  const failIndex = lines.findIndex((line) => /^\s*FAIL\s+/.test(line));
  if (failIndex < 0) return null;
  const failLine = lines[failIndex].trim().replace(/^FAIL\s+/, '');
  const parts = failLine.split(/\s+>\s+/);
  const fileCandidate = (parts[0] || '').replace(/\s+\[[^\]]+\]\s*$/, '').trim();
  const fileLike = /[\\/]|\.(?:[cm]?[jt]sx?|py|go|rs|java)$/i.test(fileCandidate);
  const file = fileLike ? relativeFilePath(fileCandidate, workspaceRoot) : undefined;
  const testName = parts.length > 1 ? parts.slice(1).join(' > ') : undefined;
  let message = failLine;
  for (let index = failIndex + 1; index < Math.min(lines.length, failIndex + 30); index += 1) {
    const line = lines[index].trim();
    if (/^(?:AssertionError|Error|TypeError|ReferenceError|SyntaxError)\b|Expected|Received|expected .* to /i.test(line)) {
      message = line;
      break;
    }
  }
  return {
    primary: {
      message: message.slice(0, 500),
      code: 'TEST_FAILURE',
      ...(file ? { file } : {}),
      ...(testName ? { testName } : {}),
    },
    lineIndex: failIndex,
    confidence: file || testName ? 'high' : 'medium',
    related: file ? [file] : [],
    categoryHint: 'code',
  };
}

function findRuntimeOrStackFailure(lines: string[], workspaceRoot?: string): PrimaryMatch | null {
  const errorIndex = lines.findIndex((line) => /^\s*(?:Uncaught\s+)?(?:[A-Za-z]*Error|UnhandledRejection|Uncaught)\s*:/.test(line));
  const frames = extractStackFrames(lines, workspaceRoot);
  if (errorIndex < 0 && !frames.length) return null;
  const message = (errorIndex >= 0 ? lines[errorIndex].trim() : '未捕获的运行异常').slice(0, 500);
  const frame = frames[0];
  const runtime = /pageerror|uncaught\s*\(in promise\)|unhandledrejection|uncaught\s+exception/i.test(lines.join('\n'));
  return {
    primary: {
      message,
      code: runtime ? 'RUNTIME_EXCEPTION' : 'EXCEPTION',
      ...(frame?.file ? { file: frame.file } : {}),
      ...(frame?.line ? { line: frame.line } : {}),
      ...(frame?.column ? { column: frame.column } : {}),
    },
    lineIndex: errorIndex >= 0 ? errorIndex : 0,
    confidence: frame?.file ? 'high' : 'medium',
    related: frames.map((item) => item.file),
    categoryHint: runtime ? 'runtime' : 'code',
  };
}

function findDependencySpecifier(text: string): string | null {
  const patterns = [
    /No module named ['"]?([A-Za-z0-9_.-]+)/i,
    /Cannot find module ['"]([^'"]+)['"]/i,
    /Can't resolve ['"]([^'"]+)['"]/i,
    /ERR_MODULE_NOT_FOUND[^\n]*['"]([^'"]+)['"]/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const specifier = match[1].trim();
    if (pattern.source.startsWith('No module named')) return specifier;
    if (specifier.startsWith('.') || specifier.startsWith('/') || /^[A-Za-z]:[\\/]/.test(specifier)) continue;
    return specifier;
  }
  if (/Could not resolve dependency|ERESOLVE|requires a peer of|Missing: .* from lock file/i.test(text)) {
    return '<dependency>';
  }
  return null;
}

function classifyFailureText(text: string, match: PrimaryMatch | null): FailureCategory {
  const testSummary = /(?:^|\n)\s*(?:FAIL\s+|Test Files\s+\d|Tests\s+\d+\s+(?:failed|passed))/m.test(text);
  if (
    /\bEADDRINUSE\b|address already in use/i.test(text)
    || /missing (?:required )?environment variable|env(?:ironment)? variable .* (?:is )?(?:missing|not set)/i.test(text)
    || (!testSummary && /\bECONNREFUSED\b|getaddrinfo (?:ENOTFOUND|EAI_AGAIN)|\bENOTFOUND\b|Could not resolve host/i.test(text))
    || /\bENOENT\b.*(?:playwright|chromium|chrome|firefox|webkit|python|node)\b/i.test(text)
    || /authentication failed|invalid api key|access denied.*(?:token|key)/i.test(text)
  ) {
    return 'environment';
  }
  if (findDependencySpecifier(text)) return 'dependency';
  if (/\bpageerror\b|uncaught\s*\(in promise\)|unhandledrejection|uncaught\s+exception/i.test(text)) {
    return 'runtime';
  }
  if (match?.categoryHint) return match.categoryHint;
  if (match) return 'code';
  if (/\b(?:error|failed|failure|fatal|cannot|exception)\b/i.test(text)) return 'code';
  return 'unknown';
}

function locateGenericFailure(lines: string[]): { index: number; message: string; confidence: FailureConfidence } {
  const noise = /^(?:>|exit\s+\d+|npm (?:ERR!|WARN)|yarn|pnpm|transforming|rendering chunks|computing gzip|built in|vite v|✓ \d+ modules)/i;
  let fallbackIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || noise.test(line)) continue;
    if (fallbackIndex < 0) fallbackIndex = index;
    if (/\b(?:error|failed|failure|fatal|cannot|exception)\b/i.test(line) || /\bE[A-Z]{3,}\b/.test(line)) {
      return { index, message: line.slice(0, 500), confidence: 'medium' };
    }
  }
  if (fallbackIndex >= 0) {
    return { index: fallbackIndex, message: lines[fallbackIndex].trim().slice(0, 500), confidence: 'low' };
  }
  return { index: 0, message: '命令失败但没有可解析的错误输出', confidence: 'low' };
}

function buildExcerpt(text: string, primaryIndex: number): string {
  const lines = text.split('\n');
  const start = Math.max(0, primaryIndex - 10);
  const selected = lines.slice(start, start + 60).join('\n').trim();
  if (selected.length <= 4000) return selected;
  return `${selected.slice(0, 3980)}\n…（已截断）`;
}

function normalizeMessageForFingerprint(message: string): string {
  return String(message || '')
    .toLowerCase()
    .replace(/\b0x[0-9a-f]+\b/gi, '0x<addr>')
    .replace(/\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/gi, '<time>')
    .replace(/\b(?:pid|process)\s*[=:#]?\s*\d+\b/gi, 'pid <n>')
    .replace(/localhost:\d+/gi, 'localhost:<port>')
    .replace(/:\d+:\d+\b/g, ':<loc>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 同步、浏览器可用的 64 位 FNV-1a；用于稳定指纹，不用于加密或安全校验。 */
export function stableFeedbackHash(text: string): string {
  const bytes = new TextEncoder().encode(String(text || ''));
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function buildFailureFingerprint(input: {
  category: FailureCategory;
  recipeId: string;
  primary: FailurePrimaryLocation;
}): string {
  const canonical = [
    input.recipeId,
    input.category,
    input.primary.code || '',
    normalizeMessageForFingerprint(input.primary.message),
    input.primary.file || '',
    input.primary.testName || input.primary.symbol || '',
  ].join('|');
  return stableFeedbackHash(canonical);
}

export function buildFailureBrief(input: FailureAnalysisInput): FailureBrief {
  const rawOutput = [input.stdout, input.stderr, input.output]
    .filter((item) => typeof item === 'string' && item.trim())
    .join('\n');
  const cleanRaw = stripAnsi(rawOutput || `命令退出码 ${input.exitCode ?? 1}`);
  const rawLines = cleanRaw.replace(/\r\n?/g, '\n').split('\n');
  const ts = findTsError(rawLines, input.workspaceRoot);
  const test = ts ? null : findTestFailure(rawLines, input.workspaceRoot);
  const stack = ts || test ? null : findRuntimeOrStackFailure(rawLines, input.workspaceRoot);
  const matched = ts || test || stack;
  const redacted = redactRunFeedbackText(cleanRaw, input.workspaceRoot);
  const redactedLines = redacted.split('\n');
  const generic = matched ? null : locateGenericFailure(rawLines);
  const primary: FailurePrimaryLocation = matched?.primary || {
    message: generic?.message || '命令失败但没有可解析的错误输出',
  };
  const category = classifyFailureText(cleanRaw, matched);
  const confidence: FailureConfidence = matched?.confidence || generic?.confidence || 'low';
  const relatedFiles = [...new Set([
    ...(matched?.related || []),
    ...extractStackFrames(rawLines, input.workspaceRoot).map((item) => item.file),
    ...(primary.file ? [primary.file] : []),
  ])].slice(0, 8);
  const primaryIndex = matched?.lineIndex ?? generic?.index ?? 0;
  const excerpt = buildExcerpt(redactedLines.join('\n'), primaryIndex);
  const safePrimary: FailurePrimaryLocation = {
    ...primary,
    message: redactRunFeedbackText(primary.message, input.workspaceRoot).slice(0, 500),
    ...(primary.file ? { file: normalizeFeedbackPath(primary.file, input.workspaceRoot) } : {}),
  };
  return {
    ...(input.loopId ? { loopId: input.loopId } : {}),
    ...(input.round != null ? { round: input.round } : {}),
    recipeId: String(input.recipeId || 'unknown'),
    category,
    fingerprint: buildFailureFingerprint({
      category,
      recipeId: String(input.recipeId || 'unknown'),
      primary: safePrimary,
    }),
    confidence,
    primary: safePrimary,
    relatedFiles,
    excerpt,
    retryable: category === 'code' || category === 'runtime' || category === 'unknown',
    evidenceIds: Array.isArray(input.evidenceIds) ? input.evidenceIds.map(String).filter(Boolean) : [],
    attempt: Math.max(1, Math.floor(Number(input.attempt) || 1)),
    maxAttempts: Math.max(1, Math.floor(Number(input.maxAttempts) || 2)),
  };
}

export function decideFeedbackAction(input: FeedbackBudgetInput): FeedbackBudgetDecision {
  if (input.category === 'integrity') {
    return { action: 'stop', loopStatus: 'needs_human', stopReason: 'integrity' };
  }
  if (input.category === 'environment') {
    return { action: 'stop', loopStatus: 'needs_human', stopReason: 'environment' };
  }
  if (input.category === 'dependency') {
    return { action: 'stop', loopStatus: 'needs_human', stopReason: 'dependency' };
  }
  if (input.category === 'flaky') {
    return { action: 'stop', loopStatus: 'needs_human', stopReason: 'flaky' };
  }
  if (
    input.roundCount > 0
    && input.previousFingerprint
    && input.currentFingerprint
    && input.previousFingerprint === input.currentFingerprint
  ) {
    return { action: 'stop', loopStatus: 'needs_human', stopReason: 'no_progress' };
  }
  if (input.roundCount >= input.maxRounds) {
    return { action: 'stop', loopStatus: 'exhausted', stopReason: 'max_rounds' };
  }
  return { action: 'repair' };
}

const TEST_FILE_PATTERN = /(?:^|\/)(?:__tests__|tests?|specs?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$/i;
const PROTECTED_CONFIG_PATTERN = /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^/]*\.json|jsconfig[^/]*\.json|vite\.config\.[^/]+|vitest\.config\.[^/]+|jest\.config\.[^/]+|eslint\.config\.[^/]+|\.eslintrc[^/]*|\.yan-zhi\.worktree\.json)$/i;

export function detectRepairIntegrityRisks(input: RepairIntegrityInput): RepairIntegrityResult {
  const reasons: string[] = [];
  const files = Array.isArray(input.changedFiles) ? input.changedFiles.map((item) => normalizeFeedbackPath(item)) : [];
  for (const file of files) {
    if (file.endsWith('/.yan-zhi.worktree.json') || file === '.yan-zhi.worktree.json') {
      reasons.push(`修改验证配方：${file}`);
      continue;
    }
    if (TEST_FILE_PATTERN.test(file)) {
      reasons.push(`自动修复轮修改测试文件：${file}`);
      continue;
    }
    if (PROTECTED_CONFIG_PATTERN.test(file)) {
      reasons.push(`自动修复轮修改验证/依赖配置：${file}`);
    }
  }
  const diff = String(input.diff || '');
  if (diff && /^\+\s*.*(?:test\.skip|describe\.skip|it\.skip|--passWithNoTests|\|\|\s*true\b|process\.exit\(0\))/mi.test(diff)) {
    reasons.push('检测到疑似跳过或弱化验证的新增内容');
  }
  return { risky: reasons.length > 0, reasons: [...new Set(reasons)].slice(0, 10) };
}

const CATEGORY_LABEL: Record<FailureCategory, string> = {
  code: '代码错误',
  dependency: '依赖问题',
  runtime: '运行时错误',
  environment: '环境问题',
  flaky: '不稳定测试',
  integrity: '完整性风险',
  unknown: '未知失败',
};

export function failureCategoryLabel(category: FailureCategory): string {
  return CATEGORY_LABEL[category] || category;
}

export function formatFailureRepairBrief(brief: FailureBrief): string {
  const location = brief.primary.file
    ? `${brief.primary.file}${brief.primary.line ? `:${brief.primary.line}` : ''}${brief.primary.column ? `:${brief.primary.column}` : ''}`
    : '未定位到具体文件';
  const parts = [
    `【运行反馈修复 · 第 ${brief.attempt}/${brief.maxAttempts} 轮】`,
    `失败类别：${failureCategoryLabel(brief.category)}（${brief.category}，置信度 ${brief.confidence}）`,
    `复现配方：${brief.recipeId}`,
    `首错位置：${location}`,
    ...(brief.primary.testName ? [`失败测试：${brief.primary.testName}`] : []),
    `首错信息：${brief.primary.message}`,
    ...(brief.relatedFiles.length > 1 ? [`相关文件：${brief.relatedFiles.join('、')}`] : []),
    '',
    '【错误摘要】',
    '```text',
    brief.excerpt.slice(0, 2400),
    '```',
    '',
    '【本轮边界】',
    '- 只修复当前失败，不重写无关模块。',
    '- 不得修改验证配方、package.json/锁文件、测试文件或断言来绕过失败。',
    '- 修复后系统会使用同一配方复验；不要声称“应该通过”。',
  ];
  return parts.join('\n');
}
