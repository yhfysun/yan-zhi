import { PROJECT_SKILL_BODY_MAX_CHARS } from './project-skills.js';
import {
  parseSkillManifest,
  runDeclarativeSkillEvals,
  type SkillEvalResult,
  type SkillPackageManifest,
} from './skill-eval.js';

export type SkillAuditStatus = 'pass' | 'warn' | 'fail';

export interface SkillAuditCheck {
  id: 'identity' | 'triggers' | 'budget' | 'safety' | 'package' | 'manifest' | 'provenance' | 'evals' | 'retrieval';
  label: string;
  status: SkillAuditStatus;
  detail: string;
}

export interface SkillAuditResult {
  status: SkillAuditStatus;
  summary: string;
  bodyChars: number;
  bodyBudget: number;
  fileCount: number;
  totalFileChars: number;
  checks: SkillAuditCheck[];
  manifest?: SkillPackageManifest;
  evals?: SkillEvalResult;
}

export interface SkillAuditInput {
  name?: unknown;
  description?: unknown;
  triggers?: unknown;
  body?: unknown;
  bodyMd?: unknown;
  files?: unknown;
}

interface AuditFile {
  path: string;
  content: string;
}

const GENERIC_TRIGGERS = new Set([
  '做', '写', '帮我', '处理', '分析', '总结', '查询', '代码', '文档', '工具',
  'help', 'do', 'write', 'code', 'doc', 'tool',
]);

const DANGEROUS_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'curl 管道执行', pattern: /\bcurl\b[^\n]{0,260}\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
  { label: 'wget 管道执行', pattern: /\bwget\b[^\n]{0,260}\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
  { label: 'PowerShell 解码执行', pattern: /\b(?:powershell|pwsh)\b[^\n]{0,160}(?:-enc(?:odedcommand)?\b|invoke-expression\b)/i },
  { label: 'Invoke-Expression', pattern: /\biex\s*\(/i },
  { label: 'Base64 解码后交给 shell', pattern: /\bbase64\s+(?:-d|--decode)\b[^\n]{0,160}\|\s*(?:ba)?sh\b/i },
  { label: '高危递归删除', pattern: /\brm\s+-rf\s+(?:\/(?:\s|$)|~|%USERPROFILE%|[a-z]:\\)/i },
  { label: '磁盘格式化', pattern: /\bformat\s+[a-z]:/i },
  { label: '关机/重启命令', pattern: /\b(?:shutdown|reboot)\b[^\n]{0,100}(?:\/s|-h|-r)/i },
];

const SCRIPT_EXT = /\.(?:sh|bash|zsh|ps1|bat|cmd|vbs|exe|dll|py|js|mjs|cjs|ts)$/i;
const REFERENCE_PATH = /(?:^|[\s`'"(])((?:references|scripts)\/[A-Za-z0-9._/-]+)/g;

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeTriggers(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => text(item)).filter(Boolean);
}

function normalizeFiles(raw: unknown): AuditFile[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const path = text(row.path).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!path || path.includes('..') || path.startsWith('/')) return [];
    return [{ path, content: String(row.content ?? '') }];
  });
}

function worst(statuses: SkillAuditStatus[]): SkillAuditStatus {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('warn')) return 'warn';
  return 'pass';
}

export function auditSkill(input: SkillAuditInput): SkillAuditResult {
  const name = text(input.name);
  const description = text(input.description);
  const body = text(input.body ?? input.bodyMd);
  const triggers = normalizeTriggers(input.triggers);
  const files = normalizeFiles(input.files);
  const bodyChars = body.length;
  const totalFileChars = files.reduce((sum, file) => sum + file.content.length, 0);

  const identityProblems: string[] = [];
  if (!name) identityProblems.push('缺少名称');
  if (!body) identityProblems.push('正文为空');
  const identityStatus: SkillAuditStatus = identityProblems.length
    ? 'fail'
    : description.length < 8 ? 'warn' : 'pass';
  const identityDetail = identityProblems.length
    ? identityProblems.join('；')
    : description.length < 8
      ? '名称和正文齐全，但描述过短，模型不容易判断何时加载。'
      : `名称、描述与正文齐全（正文 ${bodyChars} 字）。`;

  const normalizedTriggers = triggers.map((item) => item.toLowerCase());
  const duplicateTriggers = normalizedTriggers.filter((item, index) => normalizedTriggers.indexOf(item) !== index);
  const genericOnly = triggers.length > 0 && triggers.every((item) => GENERIC_TRIGGERS.has(item.toLowerCase()));
  const triggerNotes: string[] = [];
  if (triggers.length === 0) triggerNotes.push('没有触发词，只能依赖描述做语义匹配');
  if (triggers.length > 20) triggerNotes.push(`触发词 ${triggers.length} 个，容易过度命中`);
  if (duplicateTriggers.length) triggerNotes.push(`重复触发词：${[...new Set(duplicateTriggers)].join('、')}`);
  if (genericOnly) triggerNotes.push('触发词全部过于宽泛');
  const triggerStatus: SkillAuditStatus = duplicateTriggers.length || genericOnly
    ? 'warn'
    : triggers.length === 0 || triggers.length > 20 ? 'warn' : 'pass';
  const triggerDetail = triggerNotes.length
    ? triggerNotes.join('；')
    : `${triggers.length} 个触发词，未发现重复或全部泛化。`;

  let budgetStatus: SkillAuditStatus = 'pass';
  let budgetDetail = `${bodyChars} / ${PROJECT_SKILL_BODY_MAX_CHARS} 字，完整进入注入预算。`;
  if (!bodyChars) {
    budgetStatus = 'fail';
    budgetDetail = '正文为空，无法形成有效 Skill。';
  } else if (bodyChars > PROJECT_SKILL_BODY_MAX_CHARS) {
    budgetStatus = 'fail';
    budgetDetail = `正文超出 ${PROJECT_SKILL_BODY_MAX_CHARS} 字预算，超出部分会在注入时被截断；请把长资料移到 references/。`;
  } else if (bodyChars > PROJECT_SKILL_BODY_MAX_CHARS * 0.85) {
    budgetStatus = 'warn';
    budgetDetail = `正文已接近 ${PROJECT_SKILL_BODY_MAX_CHARS} 字上限，建议压缩流程或拆到 references/。`;
  }

  const scanTargets = [
    { path: 'SKILL.md', content: body },
    ...files,
  ];
  const dangerousHits = new Map<string, string[]>();
  for (const target of scanTargets) {
    for (const rule of DANGEROUS_PATTERNS) {
      if (!rule.pattern.test(target.content)) continue;
      const paths = dangerousHits.get(rule.label) || [];
      if (!paths.includes(target.path)) paths.push(target.path);
      dangerousHits.set(rule.label, paths);
    }
  }
  const safetyStatus: SkillAuditStatus = dangerousHits.size ? 'fail' : 'pass';
  const safetyDetail = dangerousHits.size
    ? [...dangerousHits.entries()].map(([label, paths]) => `${label}（${paths.join('、')}）`).join('；')
    : '未发现 Pipe-to-shell、编码执行、高危删除或磁盘格式化模式。';

  const scriptFiles = files.filter((file) => SCRIPT_EXT.test(file.path)).map((file) => file.path);
  const referencePaths = [...new Set([...body.matchAll(REFERENCE_PATH)].map((match) => match[1]))];
  const suppliedPaths = new Set(files.map((file) => file.path));
  const missingRefs = referencePaths.filter((path) => !suppliedPaths.has(path));
  const packageNotes: string[] = [];
  if (scriptFiles.length) packageNotes.push(`包含脚本/可执行文件：${scriptFiles.join('、')}，启用前请确认来源与用途`);
  if (missingRefs.length) packageNotes.push(`正文引用但包内缺少：${missingRefs.join('、')}`);
  if (files.length > 80) packageNotes.push(`子文件 ${files.length} 个，建议合并或拆成独立 Skill`);
  if (totalFileChars > 200_000) packageNotes.push(`子文件合计 ${totalFileChars} 字，体积偏大`);
  const packageStatus: SkillAuditStatus = packageNotes.length ? 'warn' : 'pass';
  const packageDetail = packageNotes.length
    ? packageNotes.join('；')
    : files.length ? `${files.length} 个子文件，未发现脚本或缺失引用。` : '没有子文件，也没有缺失引用。';

  const manifestResult = parseSkillManifest(files);
  const manifestChecks: SkillAuditCheck[] = [];
  let evalResult: SkillEvalResult | undefined;
  if (manifestResult.found) {
    const manifestProblems = manifestResult.errors;
    manifestChecks.push({
      id: 'manifest',
      label: 'Skill 清单',
      status: manifestProblems.length ? 'fail' : 'pass',
      detail: manifestProblems.length
        ? manifestProblems.join('；')
        : `已读取 ${manifestResult.path}，schemaVersion=${manifestResult.manifest?.schemaVersion}。`,
    });
    if (manifestResult.manifest) {
      const manifest = manifestResult.manifest;
      const provenanceStatus: SkillAuditStatus = manifest.evidencePolicy === 'required' && manifest.sources.length === 0
        ? 'fail'
        : manifest.sources.length > 0 || manifest.evidencePolicy === 'none'
          ? 'pass'
          : 'warn';
      manifestChecks.push({
        id: 'provenance',
        label: '来源与覆盖',
        status: provenanceStatus,
        detail: manifest.sources.length
          ? `${manifest.sources.length} 条来源；证据策略 ${manifest.evidencePolicy}；覆盖 ${manifest.coverage.length} 项，明确不覆盖 ${manifest.notCovered.length} 项。`
          : `未声明来源；证据策略 ${manifest.evidencePolicy}；未覆盖时回答「${manifest.unknownResponse}」。`,
      });
      const retrievalStatus: SkillAuditStatus = manifest.retrieval.mode === 'indexed-jsonl'
        ? manifest.retrieval.corpus ? 'pass' : 'fail'
        : 'pass';
      manifestChecks.push({
        id: 'retrieval',
        label: '确定性检索',
        status: retrievalStatus,
        detail: manifest.retrieval.mode === 'indexed-jsonl'
          ? `indexed-jsonl · ${manifest.retrieval.corpus || '未声明语料'} · topK=${manifest.retrieval.topK}（不执行 Skill 包内任意脚本）。`
          : '未声明本地检索；只使用列表文件和来源约束。',
      });
      evalResult = runDeclarativeSkillEvals(files, manifest);
      manifestChecks.push({
        id: 'evals',
        label: '声明式回归',
        status: evalResult.status === 'skipped' ? 'warn' : evalResult.status === 'warn' ? 'warn' : evalResult.status,
        detail: evalResult.detail,
      });
    }
  }

  const checks: SkillAuditCheck[] = [
    { id: 'identity', label: '基本信息', status: identityStatus, detail: identityDetail },
    { id: 'triggers', label: '触发词', status: triggerStatus, detail: triggerDetail },
    { id: 'budget', label: '上下文预算', status: budgetStatus, detail: budgetDetail },
    { id: 'safety', label: '危险指令', status: safetyStatus, detail: safetyDetail },
    { id: 'package', label: '子文件与脚本', status: packageStatus, detail: packageDetail },
    ...manifestChecks,
  ];
  const status = worst(checks.map((check) => check.status));
  const failCount = checks.filter((check) => check.status === 'fail').length;
  const warnCount = checks.filter((check) => check.status === 'warn').length;
  const summary = status === 'pass'
    ? '体检通过，可以继续使用。'
    : status === 'warn'
      ? `有 ${warnCount} 项提醒，建议启用或发布前复核。`
      : `有 ${failCount} 项阻断问题，请先修正。`;

  return {
    status,
    summary,
    bodyChars,
    bodyBudget: PROJECT_SKILL_BODY_MAX_CHARS,
    fileCount: files.length,
    totalFileChars,
    checks,
    ...(manifestResult.manifest ? { manifest: manifestResult.manifest } : {}),
    ...(evalResult ? { evals: evalResult } : {}),
  };
}
