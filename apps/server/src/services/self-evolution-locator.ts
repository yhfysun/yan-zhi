import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_EXTENSIONS = new Set([
  '.vue',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.css',
  '.scss',
  '.less',
  '.html',
]);

const SKIP_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'release',
  'build',
  '.git',
  '.cache',
  'coverage',
  '.codegraph',
]);

const SIGNAL_WEIGHTS: Record<string, number> = {
  dataYzId: 125,
  dataYzAnnotateId: 120,
  dataYzAnnotateLabel: 68,
  dataTour: 112,
  id: 96,
  ariaLabel: 94,
  placeholder: 90,
  title: 88,
  name: 78,
  text: 72,
  className: 46,
};

const ATTRIBUTE_NAMES: Record<string, string> = {
  dataYzId: 'data-yz-id',
  dataYzAnnotateId: 'data-yz-annotate-id',
  dataYzAnnotateLabel: 'data-yz-annotate-label',
  dataTour: 'data-tour',
  id: 'id',
  ariaLabel: 'aria-label',
  placeholder: 'placeholder',
  title: 'title',
  name: 'name',
  className: 'class',
};

export interface SelfEvolutionSignal {
  kind: string;
  value: string;
  weight?: number;
}

export interface SelfEvolutionSnapshot {
  page?: {
    path?: string;
    title?: string;
    viewport?: { width?: number; height?: number };
    theme?: string;
  };
  element?: {
    tag?: string;
    text?: string;
    attributes?: Record<string, unknown>;
    classes?: string[];
    selector?: string;
  };
  signals?: Array<{ kind?: unknown; value?: unknown; weight?: unknown }>;
}

export interface SourceCandidate {
  file: string;
  line: number;
  score: number;
  matched: string[];
  preview: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface LocatorLimits {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxCandidates?: number;
}

const DEFAULT_LIMITS: Required<LocatorLimits> = {
  maxFiles: 5000,
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 32 * 1024 * 1024,
  maxCandidates: 8,
};

function cleanValue(value: unknown, max = 160): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function looksPrivate(value: string): boolean {
  return /(?:password|passwd|secret|token|api[_-]?key|credit[_-]?card)\s*[:=]\s*\S{4,}/i.test(value)
    || /\bBearer\s+[A-Za-z0-9._-]{12,}/i.test(value);
}

/**
 * 把前端脱敏快照整理成有限、可评分的检索信号。
 * 这里再次做长度与敏感值过滤，避免把前端异常数据直接送进全文扫描。
 */
export function normalizeSelfEvolutionSignals(snapshot: SelfEvolutionSnapshot): SelfEvolutionSignal[] {
  const out: SelfEvolutionSignal[] = [];
  const seen = new Set<string>();
  const push = (kind: string, raw: unknown, fallbackWeight?: number) => {
    const value = cleanValue(raw);
    if (value.length < 2 || looksPrivate(value)) return;
    const key = `${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      kind,
      value,
      weight: typeof fallbackWeight === 'number' ? fallbackWeight : SIGNAL_WEIGHTS[kind] || 35,
    });
  };

  if (Array.isArray(snapshot.signals)) {
    for (const item of snapshot.signals.slice(0, 18)) {
      if (!item || typeof item !== 'object') continue;
      const kind = cleanValue((item as any).kind, 40);
      const weight = Number((item as any).weight);
      if (!kind) continue;
      push(kind, (item as any).value, Number.isFinite(weight) && weight > 0 ? weight : undefined);
    }
  }

  const attrs = snapshot.element?.attributes || {};
  for (const [kind, attr] of Object.entries(ATTRIBUTE_NAMES)) {
    const value = attrs[attr] ?? attrs[kind];
    if (typeof value === 'string') push(kind, value);
  }
  if (Array.isArray(snapshot.element?.classes)) {
    const semantic = snapshot.element.classes
      .map((x) => cleanValue(x, 80))
      .filter((x) => x && !/^(?:el-|is-|has-|active$|open$|flex$|grid$|hidden$|visible$)/i.test(x))
      .slice(0, 6);
    for (const cls of semantic) push('className', cls);
  }
  push('text', snapshot.element?.text);
  if (snapshot.page?.path && snapshot.page.path !== '/') push('route', snapshot.page.path, 18);

  return out.slice(0, 24);
}

function looksLikeRepoRoot(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, 'packages', 'ui', 'src'))
      && fs.existsSync(path.join(dir, 'apps', 'server', 'src'));
  } catch {
    return false;
  }
}

/**
 * 定位可自修改的源码根目录。只接受显式环境变量或真实仓库结构，
 * 不读取前端传入的任意路径。
 */
export function resolveSelfEvolutionSourceRoot(
  starts: string[] = [process.cwd(), path.dirname(fileURLToPath(import.meta.url))],
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const configured = String(env.YZ_SELF_EVOLUTION_SOURCE || '').trim();
  if (configured) {
    const resolved = path.resolve(configured);
    if (looksLikeRepoRoot(resolved)) return resolved;
  }
  for (const start of starts) {
    let cursor = path.resolve(start || '.');
    for (let depth = 0; depth < 10; depth += 1) {
      if (looksLikeRepoRoot(cursor)) return cursor;
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }
  return null;
}

function sourceRootsOf(repoRoot: string): string[] {
  return [
    path.join(repoRoot, 'packages', 'ui', 'src'),
    path.join(repoRoot, 'apps', 'web', 'src'),
    path.join(repoRoot, 'plugins'),
  ].filter((dir) => {
    try { return fs.statSync(dir).isDirectory(); } catch { return false; }
  });
}

function collectFiles(
  roots: string[],
  limits: Required<LocatorLimits>,
): { files: Array<{ abs: string; bytes: number }>; scannedBytes: number } {
  const files: Array<{ abs: string; bytes: number }> = [];
  let scannedBytes = 0;
  for (const root of roots) {
    const stack = [root];
    while (stack.length && files.length < limits.maxFiles && scannedBytes < limits.maxTotalBytes) {
      const dir = stack.pop()!;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (files.length >= limits.maxFiles || scannedBytes >= limits.maxTotalBytes) break;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.')) stack.push(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        if (!ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
        try {
          const stat = fs.statSync(abs);
          if (!stat.isFile() || stat.size <= 0 || stat.size > limits.maxFileBytes) continue;
          if (scannedBytes + stat.size > limits.maxTotalBytes) continue;
          scannedBytes += stat.size;
          files.push({ abs, bytes: stat.size });
        } catch { /* 文件在扫描期间变化，跳过 */ }
      }
    }
  }
  return { files, scannedBytes };
}

function routeFileBonus(relativeFile: string, route: string): number {
  if (!route || route === '/') return 0;
  const normalized = relativeFile.replace(/\\/g, '/').toLowerCase();
  const hints: Array<{ test: RegExp; files: string[] }> = [
    { test: /^\/chat(?:\/|$)/, files: ['chat.vue', 'chatsidebar', 'chatinputarea', 'chatmessagelist', 'chattopbar', 'officeaisidebar'] },
    { test: /^\/code(?:\/|$)/, files: ['codeworkbench', 'codesidebar', 'codeeditorarea', 'chatpreviewpane'] },
    { test: /^\/learning/, files: ['learningv2', 'learning/'] },
    { test: /^\/visual-learning/, files: ['visuallearningworkbench', 'visual-learning'] },
    { test: /^\/settings/, files: ['settings.vue', 'settings/', 'settingsdrawer'] },
    { test: /^\/memory/, files: ['memorypage', 'memory/'] },
    { test: /^\/skills/, files: ['skillmarket', 'skills/'] },
    { test: /^\/agents/, files: ['agents.vue', 'agenteditform', 'agentcanvas'] },
    { test: /^\/game-studio/, files: ['gamestudioworkbench', 'gameprojecteditor', 'components/game/'] },
  ];
  const hit = hints.find((item) => item.test.test(route));
  if (!hit) return 0;
  return hit.files.some((marker) => normalized.includes(marker)) ? 28 : 0;
}

function signalNeedles(signal: SelfEvolutionSignal): Array<{ needle: string; factor: number }> {
  const attr = ATTRIBUTE_NAMES[signal.kind];
  if (!attr) return [{ needle: signal.value, factor: 1 }];
  const needles = [
    { needle: `${attr}="${signal.value}"`, factor: 1 },
    { needle: `${attr}='${signal.value}'`, factor: 1 },
    { needle: `${attr}:${signal.value}`, factor: 0.9 },
    { needle: signal.value, factor: 0.4 },
  ];
  return needles;
}

/**
 * 用页面快照在一组前端源码中找最多 N 个候选位置。
 * 只读、有限文件数/字节数，不执行源码，也不返回匹配文件全文。
 */
export function locateSelfEvolutionSources(input: {
  repoRoot: string;
  snapshot: SelfEvolutionSnapshot;
  limits?: LocatorLimits;
}): { candidates: SourceCandidate[]; scannedFiles: number; scannedBytes: number } {
  const repoRoot = path.resolve(input.repoRoot);
  const limits = { ...DEFAULT_LIMITS, ...(input.limits || {}) };
  const signals = normalizeSelfEvolutionSignals(input.snapshot || {});
  if (!signals.length) return { candidates: [], scannedFiles: 0, scannedBytes: 0 };

  const route = cleanValue(input.snapshot?.page?.path, 500);
  const root = sourceRootsOf(repoRoot);
  const { files, scannedBytes } = collectFiles(root, limits);
  const candidates: SourceCandidate[] = [];

  for (const { abs } of files) {
    let text = '';
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/);
    const relativeFile = path.relative(repoRoot, abs).replace(/\\/g, '/');
    const fileBonus = routeFileBonus(relativeFile, route);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      if (!line) continue;
      let score = 0;
      const matched = new Set<string>();
      for (const signal of signals) {
        const matchedNeedle = signalNeedles(signal)
          .filter((item) => item.needle.length >= 2 && line.includes(item.needle))
          .reduce((best, item) => Math.max(best, item.factor), 0);
        if (!matchedNeedle) continue;
        const weight = signal.weight || SIGNAL_WEIGHTS[signal.kind] || 35;
        score += Math.round(weight * matchedNeedle);
        matched.add(signal.kind);
      }
      if (!matched.size) continue;
      const total = score + fileBonus;
      candidates.push({
        file: relativeFile,
        line: lineIndex + 1,
        score: total,
        matched: Array.from(matched),
        preview: line.replace(/\s+/g, ' ').trim().slice(0, 280),
        confidence: total >= 100 ? 'high' : total >= 55 ? 'medium' : 'low',
      });
    }
  }

  candidates.sort((a, b) =>
    b.score - a.score
    || a.file.localeCompare(b.file)
    || a.line - b.line);

  return {
    candidates: candidates.slice(0, limits.maxCandidates),
    scannedFiles: files.length,
    scannedBytes,
  };
}
