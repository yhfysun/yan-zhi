// 工作区 / `.git` 完整性护栏（2027-01-01）
//
// ★ 为什么需要（12-31 清理事故复盘）：
//   命令类工具（cmd_exec / python_exec 等）能执行任意 shell / 代码，现有危险命令护栏
//   （checkDangerousCommand）只覆盖「常规破坏性操作」并且 **all 权限档位直接跳过**，
//   对两类事故性动作没有专门判定：
//     ① 删除 / 搬走 / 改写 `.git` 目录 —— 仓库历史与未提交改动直接没救；
//     ② 递归删除工作区根目录**或它的上级目录**（路径算错 / 变量没展开 / `rm -rf .`）。
//   这类动作与「用户主动承担风险」不同：一旦执行不可逆，且几乎没有正当理由让模型做。
//   ⇒ 本模块是**硬拦截**：不弹窗、不分权限档位、不记忆；命中即拒绝执行并给出替代建议。
//
// ★ 定位：**纯判定**（无 IO / 无 db），只吃命令文本 + 工作区上下文，返回命中原因。
//   调用方（llm-task-manager / host-command-guard / routes/tools / workflow-runner）
//   各自决定拒绝文案与审计落库。
//
// ★ 判据刻意收窄，避免误伤正当清理：
//   · 只拦「目标是工作区根或其祖先 / 整棵工作区」+「删除 `.git`」；
//   · `rm -rf dist`、`rm -rf node_modules`、`rm -rf .cache` 等界内子目录照常放行；
//   · `.git` 相关但只读的命令（`git status`、`git --git-dir=.git log`）不命中。

import path from 'node:path';
import { isWithinRoot } from './path-guard.js';

export interface WorktreeHit {
  /** 命中原因（拒绝文案 / 审计用） */
  why: string;
  /** 命中的命令片段（审计用） */
  matched: string;
}

export interface WorktreeGuardOptions {
  /** 会话工作目录（相对路径的最终基准） */
  workspaceDir?: string | null;
  /** 命令显式指定的 cwd（相对路径按工作目录解析） */
  cwd?: string | null;
}

/** 路径文本里是否含 `.git` 这一级（`.gitignore` / `.gitattributes` 不算） */
const GIT_SEGMENT_RE = /(?:^|[\\/'"\s=:()])\.git(?:[\\/'"\s]|$)/i;

/**
 * 会破坏 `.git` 目录内容的动作（删除 / 移动 / 覆盖写 / 改权限 / 重定向写）。
 * 只读命令（git log / cat / ls / cp 出去）不在内。
 */
const GIT_MUTATION_RE = new RegExp(
  [
    // shell 删除/移动/改权限类命令
    String.raw`(?:^|[\s;&|(])(?:rm|rmdir|rd|del|erase|unlink|mv|move|ren|rename|truncate|Remove-Item|ri|chmod|chown|attrib|icacls|takeown)\b`,
    // git clean -f 会清掉未跟踪文件（指定 `.git` 路径同样视为命中）
    String.raw`(?:^|[\s;&|(])git\s+clean\b`,
    // python / node 破坏性 API
    String.raw`(?:^|[^.\w])(?:shutil\.rmtree|os\.remove|os\.unlink|os\.rmdir|os\.rename|os\.replace|os\.system|rimraf)\s*\(`,
    String.raw`\bsubprocess\.\w+\s*\(`,
    String.raw`\.(?:rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rename|renameSync|truncate|truncateSync|writeFile|writeFileSync|write_text|write_bytes)\s*\(`,
    String.raw`\bopen\s*\([^)\n]*,\s*['"][^'"]*[wax]`,
    // shell 重定向写入 `.git/...`
    String.raw`(?:>>?)\s*[^\s|;&<>]*\.git`,
    // find ... -delete
    String.raw`\s-delete\b`,
  ].join('|'),
  'i',
);

/** 破坏/移动 `.git` 的硬拦截判定 */
export function checkGitDirDamage(text: string): WorktreeHit | null {
  const raw = String(text || '');
  if (!raw || !GIT_SEGMENT_RE.test(raw)) return null;
  if (!GIT_MUTATION_RE.test(raw)) return null;
  return {
    why: '删除或改写 .git 目录（仓库元数据 / 历史不可逆，未提交改动会丢失）',
    matched: '.git',
  };
}

// ───────────────────────── 命令文本 → 删除/移动目标 ─────────────────────────

/** 单个解析出的高危目标 */
interface DeleteTarget {
  /** 目标路径原文（已去引号） */
  raw: string;
  /** 是否带递归/整目录语义（决定能否删掉整个工作区） */
  recursive: boolean;
}

/** 分段：尊重引号，把 `;` `|` `&` 换行 括号 反引号 都当作命令分隔 */
function splitSegments(text: string): string[] {
  const segs: string[] = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (
      ch === ';' || ch === '\n' || ch === '|' || ch === '&'
      || ch === '(' || ch === ')' || ch === '`'
    ) {
      if (cur.trim()) segs.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segs.push(cur);
  return segs;
}

/** 简易分词：保留引号内空格 */
function tokenize(segment: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(segment))) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}

function baseName(token: string): string {
  const b = token.split(/[\\/]/).pop() || token;
  return b.toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
}

/** 命令前缀词（跳过它们后才是真正的命令） */
const PREFIX_WORDS = new Set([
  'sudo', 'nohup', 'time', 'exec', 'env', 'command', 'builtin', 'cmd', 'bash', 'sh', 'zsh',
  'powershell', 'pwsh', 'timeout', 'start', 'call', 'then', 'do', 'else', 'elif', 'if', '&', '!',
  'xargs', 'nice', 'ionice',
]);

/** Windows 风格旗标：/s /q /f /c 等（单个 `/` 是路径，不算旗标） */
function isWinFlag(token: string): boolean {
  return /^\/[a-zA-Z?]+$/.test(token);
}

/** 从一条命令段里解析「递归删除 / 移动」的目标 */
function extractFromSegment(seg: string): DeleteTarget[] {
  const tokens = tokenize(seg);
  if (tokens.length === 0) return [];
  let idx = 0;
  while (idx < tokens.length) {
    const tk = tokens[idx];
    const b = baseName(tk);
    if (PREFIX_WORDS.has(b) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tk) || /^[-/]c(?:ommand)?$/i.test(tk) || /^\d+[smh]?$/.test(tk)) {
      idx++;
      continue;
    }
    break;
  }
  if (idx >= tokens.length) return [];
  const cmd = baseName(tokens[idx]);
  const rest = tokens.slice(idx + 1);
  if (rest.length === 0) return [];

  const out: DeleteTarget[] = [];
  const pushTargets = (recursive: boolean, isFlag: (t: string) => boolean) => {
    for (const t of rest) {
      if (isFlag(t)) continue;
      if (t === '--') continue;
      out.push({ raw: t, recursive });
    }
  };

  const dashFlag = (t: string) => t.startsWith('-') && t !== '-';

  if (cmd === 'rm' || cmd === 'ri') {
    const recursive = rest.some((t) => /^-[a-zA-Z]*[rR]/.test(t) || /^--recursive$/i.test(t) || /^-Recurse$/i.test(t));
    pushTargets(recursive, dashFlag);
    return out;
  }
  if (cmd === 'rmdir' || cmd === 'rd') {
    const recursive = rest.some((t) => /^\/s$/i.test(t) || /^-[a-zA-Z]*[rR]/.test(t) || /^-Recurse$/i.test(t));
    pushTargets(recursive, (t) => dashFlag(t) || isWinFlag(t));
    return out;
  }
  if (cmd === 'del' || cmd === 'erase') {
    const recursive = rest.some((t) => /^\/[a-zA-Z]*s[a-zA-Z]*$/i.test(t));
    // 只有 /s 才可能整树删除；非递归 del 目标是文件，不会误伤工作区根
    if (!recursive) return [];
    pushTargets(true, (t) => isWinFlag(t));
    return out;
  }
  if (cmd === 'remove-item') {
    const recursive = rest.some((t) => /^-recurse$/i.test(t) || /^-r$/i.test(t));
    if (!recursive) return [];
    pushTargets(true, dashFlag);
    return out;
  }
  if (cmd === 'mv' || cmd === 'move' || cmd === 'ren' || cmd === 'rename') {
    pushTargets(false, (t) => dashFlag(t) || isWinFlag(t));
    return out;
  }
  if (cmd === 'find') {
    const delIdx = rest.findIndex((t) => t === '-delete');
    if (delIdx <= 0) return [];
    // 带收窄条件（按名/大小/时间过滤）的 -delete 只删匹配项，不算整目录删除；
    // 裸 `find <path> -delete` / `find . -type f -delete` 才当递归删除处理。
    const narrowing = rest.some((t) =>
      /^-(?:name|iname|path|ipath|wholename|iwholename|regex|iregex|size|mtime|mmin|newer|empty)$/i.test(t));
    if (narrowing) return [];
    // `find <paths...> -delete`：第一个 `-` 开头的 token 之前都是路径
    const paths = rest.slice(0, delIdx).filter((t) => !dashFlag(t));
    for (const p of paths) out.push({ raw: p, recursive: true });
    return out;
  }
  return out;
}

/** Python / Node 代码里「字面量目标」的删除调用（只认字符串字面量，变量不猜；兼容 r"..." 原始串） */
const CODE_LITERAL_RES: RegExp[] = [
  /\b(?:rmtree|rimraf)\s*\(\s*[rRbBuU]?(['"])([^'"]+)\1/g,
  /\b(?:rmSync|rmdirSync|unlinkSync)\s*\(\s*[rRbB]?(['"])([^'"]+)\1/g,
  /\.(?:rm|unlink|rmdir|remove)\s*\(\s*[rRbB]?(['"])([^'"]+)\1/g,
];

function extractCodeLiteralTargets(text: string): DeleteTarget[] {
  const out: DeleteTarget[] = [];
  for (const re of CODE_LITERAL_RES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const t = m[2];
      if (t) out.push({ raw: t, recursive: true });
    }
  }
  return out;
}

/** 从命令文本里扒出内嵌的「子命令字符串」（shell -c / os.system / subprocess） */
function extractInnerCommands(text: string): string[] {
  const out: string[] = [];
  const patterns: RegExp[] = [
    /(?:^|[\s;&|])(?:ba|z)?sh\s+-[a-zA-Z]*[lc][a-zA-Z]*\s+(["'])([\s\S]+?)\1/g,
    /\bcmd(?:\.exe)?\s+\/[ck]\s+(["'])([\s\S]+?)\1/gi,
    /\b(?:powershell|pwsh)(?:\.exe)?\s+-(?:c|command|encodedcommand)\s+(["'])([\s\S]+?)\1/gi,
    /\bos\.system\s*\(\s*([rRbB]?)(["'])([\s\S]+?)\2/g,
    /\bos\.popen\s*\(\s*([rRbB]?)(["'])([\s\S]+?)\2/g,
    /\bsubprocess\.\w+\s*\(\s*([rRbB]?)(["'])([\s\S]+?)\2/g,
  ];
  for (let pi = 0; pi < patterns.length; pi++) {
    const re = patterns[pi];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const inner = pi < 3 ? m[2] : m[3];
      if (inner?.trim()) out.push(inner);
    }
  }
  // subprocess.run(["rm", "-rf", "/x"])：数组形式 → 把引号里的参数拼成一条命令
  const arrRe = /\bsubprocess\.\w+\s*\(\s*\[([^\]]*)\]/g;
  let am: RegExpExecArray | null;
  while ((am = arrRe.exec(text))) {
    const parts: string[] = [];
    const innerRe = /(["'])([\s\S]*?)\1/g;
    let im: RegExpExecArray | null;
    while ((im = innerRe.exec(am[1]))) parts.push(im[2]);
    if (parts.length) out.push(parts.join(' '));
  }
  return out;
}

/** 带未展开变量/占位符/通配的路径无法静态判定 → 作为"不可证实安全"的递归目标处理 */
const UNRESOLVED_TARGET_RE = /[$%{}]|\*|\?/;

interface ClassifiedTarget {
  why: string;
  matched: string;
}

function literalDangerReason(raw: string): string | null {
  const t = raw.trim().replace(/[\\/]+$/, '') || raw.trim();
  if (t === '/' || t === '\\' || t === '/*' || t === '/.') return '删除文件系统根';
  if (/^[a-zA-Z]:$/.test(t) || /^[a-zA-Z]:[\\/](\*)?$/.test(t)) return '删除磁盘根';
  if (t === '~' || t === '~/*' || t === '$HOME' || t === '${HOME}' || t === '%USERPROFILE%') return '删除用户主目录';
  return null;
}

/**
 * 判定单个删除/移动目标是否命中「工作区根 / 其祖先 / 整个工作区」。
 * @param baseAbs 命令实际执行目录的绝对路径（无则空串）
 * @param workspaceRoot 工作区根绝对路径（无则空串）
 */
function classifyTarget(
  target: DeleteTarget,
  baseAbs: string,
  workspaceRoot: string,
): ClassifiedTarget | null {
  const raw = target.raw.trim();
  if (!raw) return null;

  const literal = literalDangerReason(raw);
  if (literal) return { why: literal, matched: raw };

  // 未展开变量 / 通配符：静态判不准，不能证明安全
  if (UNRESOLVED_TARGET_RE.test(raw)) {
    if (/[$%{}]/.test(raw)) {
      if (!target.recursive && !isUnresolvedRootCandidate(raw)) return null;
      return { why: '删除/移动目标含未展开变量（无法确认不会命中工作区根）', matched: raw };
    }
    // 纯通配：只有整目录通配（`*` / `*.*` / `.*` / `**`）才拦，`*.log` / `tmp-*` 这类窄通配放行
    const wholeDirGlob = /^["']?(?:\*|\*\.\*|\.\*|\*\*)(?:[\\/]?\*)?["']?$/.test(raw);
    if (!wholeDirGlob) return null;
    if (!baseAbs) return { why: '通配删除（无法确认当前目录不是工作区根）', matched: raw };
    if (workspaceRoot && isWithinRoot(workspaceRoot, baseAbs)) {
      return { why: '通配删除会清空工作区根目录', matched: raw };
    }
    return null;
  }

  if (!baseAbs) {
    // 工作目录未知时，`. ` / `..` 这类整目录目标仍然拦（删当前目录永远不该静默放行）
    if (target.recursive && /^(?:\.|\.\.)(?:[\\/])?$/.test(raw)) {
      return { why: '删除当前目录（无法确认不在工作区内）', matched: raw };
    }
    return null;
  }
  const abs = path.isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\')
    ? path.resolve(raw)
    : path.resolve(baseAbs, raw);

  if (workspaceRoot && isWithinRoot(workspaceRoot, abs)) {
    // abs 是工作区根 或 它的祖先
    if (!target.recursive && norm(abs) !== workspaceRoot) {
      // 非递归移动：只拦正好搬走工作区根（搬祖先目录等递归场景）
      return null;
    }
    return {
      why: norm(abs) === workspaceRoot || !workspaceRoot
        ? '删除/移动工作区根目录'
        : '删除/移动工作区的上级目录（会连带工作区一起删掉）',
      matched: raw,
    };
  }
  return null;
}

function isUnresolvedRootCandidate(raw: string): boolean {
  // 变量本身当目标（`rm -rf $DIR` / `rm -rf "$WORKSPACE"`）→ 直接当高危处理
  return /^["']?[$%]/.test(raw) || /^["']?\$\{/.test(raw) || /^[*?]["']?$/.test(raw);
}

function norm(p: string): string {
  return path.resolve(p).replace(/[\\/]+$/, '');
}

/** 解析命令实际执行目录（与 CmdExecTool 同口径：显式 cwd 相对工作区解析） */
function resolveBaseAbs(opts: WorktreeGuardOptions, workspaceRoot: string): string {
  const rawCwd = typeof opts.cwd === 'string' ? opts.cwd.trim() : '';
  if (rawCwd) {
    if (path.isAbsolute(rawCwd) || /^[a-zA-Z]:[\\/]/.test(rawCwd)) return norm(rawCwd);
    if (workspaceRoot) return norm(path.resolve(workspaceRoot, rawCwd));
  }
  return workspaceRoot;
}

/**
 * 工作区 / `.git` 完整性硬拦截判定。
 *
 * @param text 命令文本（cmd_exec 为 `command + args` 拼接；python_exec 为整段代码）
 * @param opts 工作区上下文（workspaceDir / cwd）
 * @returns 命中返回原因，未命中返回 null
 */
export function checkWorktreeDestruction(text: string, opts: WorktreeGuardOptions = {}): WorktreeHit | null {
  const raw = String(text || '');
  if (!raw.trim()) return null;

  // ① `.git` 破坏（与工作区根是否已知无关）
  const gitHit = checkGitDirDamage(raw);
  if (gitHit) return gitHit;

  const wsRaw = typeof opts.workspaceDir === 'string' ? opts.workspaceDir.trim() : '';
  const workspaceRoot = wsRaw && (path.isAbsolute(wsRaw) || /^[a-zA-Z]:[\\/]/.test(wsRaw)) ? norm(wsRaw) : '';
  const baseAbs = resolveBaseAbs(opts, workspaceRoot);

  // ② 递归删除 / 移动 工作区根或其祖先
  const targets: DeleteTarget[] = [];

  // 内嵌子命令（bash -c / cmd /c / os.system / subprocess）
  const inner = extractInnerCommands(raw);
  for (const piece of [raw, ...inner]) {
    for (const seg of splitSegments(piece)) {
      targets.push(...extractFromSegment(seg));
    }
  }
  targets.push(...extractCodeLiteralTargets(raw));

  for (const t of targets) {
    const hit = classifyTarget(t, baseAbs, workspaceRoot);
    if (hit) return hit;
  }
  return null;
}

/**
 * 给命令类工具做扫描用的完整文本（**不截断** —— summarizeCommandArgs 会截到 500 字，
 * 长脚本里藏在后面的删除行会被漏掉）。
 */
export function commandScanText(args: Record<string, unknown> | null | undefined): string {
  if (!args) return '';
  const cmd = typeof args.command === 'string' ? args.command : '';
  const arr = Array.isArray(args.args) ? (args.args as unknown[]).map(String) : [];
  if (cmd) return [cmd, ...arr].join(' ');
  if (typeof args.code === 'string') return args.code;
  if (typeof args.script === 'string') return args.script;
  return '';
}

/** 命中后的统一拒绝文案（调用方直接返回给模型） */
export function worktreeBlockedMessage(toolName: string, hit: WorktreeHit): string {
  return `⛔ 工作区完整性护栏拦截了 \`${toolName}\`：${hit.why}（命中：${hit.matched.slice(0, 120)}）。`
    + '该动作不可逆且属于硬拦截，任何权限档位都不会放行；请改用精确的子目录/文件路径，或使用 git 自身命令完成仓库操作。';
}
