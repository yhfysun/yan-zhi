/**
 * Skill 来源与声明式回归。
 *
 * 不执行 Skill 包里的任意脚本。只支持两种声明式模式：
 * - retrieval.mode = "none"：只校验来源、覆盖和未知处理；
 * - retrieval.mode = "indexed-jsonl"：对包内 JSONL 语料跑确定性的关键词检索回归。
 */
import { createHash } from 'node:crypto';

export interface SkillFileLike {
  path: string;
  content: string;
}

export interface SkillSourceDecl {
  id: string;
  title: string;
  kind?: string;
  version?: string;
  locator?: string;
  license?: string;
  sha256?: string;
}

export interface SkillEvalExpect {
  mustInclude?: string[];
  mustNotInclude?: string[];
  unknown?: boolean;
}

export interface SkillEvalCase {
  id: string;
  input: string;
  expect: SkillEvalExpect;
  critical?: boolean;
  tags?: string[];
}

export interface SkillPackageManifest {
  schemaVersion: 1;
  sources: SkillSourceDecl[];
  evidencePolicy: 'required' | 'optional' | 'none';
  unknownResponse: string;
  coverage: string[];
  notCovered: string[];
  retrieval: {
    mode: 'none' | 'indexed-jsonl';
    corpus?: string;
    idField: string;
    textFields: string[];
    topK: number;
  };
  evals: SkillEvalCase[];
}

export interface SkillManifestParseResult {
  found: boolean;
  path?: string;
  manifest?: SkillPackageManifest;
  errors: string[];
}

export interface SkillEvalCaseResult {
  id: string;
  input: string;
  critical: boolean;
  passed: boolean;
  retrievedIds: string[];
  issues: string[];
}

export interface SkillEvalResult {
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  total: number;
  passed: number;
  failed: number;
  criticalFailed: number;
  cases: SkillEvalCaseResult[];
  detail: string;
}

export interface SkillModelEvalCaseResult extends SkillEvalCaseResult {
  output: string;
  tokens: number;
  costCny: number;
  failureStage?: 'data' | 'retrieval' | 'model' | 'environment';
}

export interface SkillModelEvalResult {
  status: SkillEvalResult['status'];
  total: number;
  attempted: number;
  passed: number;
  failed: number;
  criticalFailed: number;
  stoppedByBudget: boolean;
  costCny: number;
  costLimitCny: number;
  tokens: number;
  packageDigest: string;
  cases: SkillModelEvalCaseResult[];
  detail: string;
}

const MANIFEST_PATHS = [
  'skill.manifest.json',
  'references/skill.manifest.json',
  'manifest.json',
];

function normalizePath(value: unknown): string {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function text(value: unknown, max = 1000): string {
  return String(value ?? '').trim().slice(0, max);
}

function strings(value: unknown, limit = 40): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => text(item, 300)).filter(Boolean))].slice(0, limit);
}

function manifestFile(files: SkillFileLike[]): SkillFileLike | undefined {
  const byPath = new Map(files.map((file) => [normalizePath(file.path), file]));
  for (const candidate of MANIFEST_PATHS) {
    const found = byPath.get(candidate);
    if (found) return found;
  }
  return undefined;
}

export function parseSkillManifest(files: SkillFileLike[]): SkillManifestParseResult {
  const file = manifestFile(files);
  if (!file) return { found: false, errors: [] };
  const errors: string[] = [];
  let raw: Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(file.content || ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('顶层必须是对象');
    }
    raw = parsed as Record<string, unknown>;
  } catch (error) {
    return {
      found: true,
      path: normalizePath(file.path),
      errors: [`清单不是合法 JSON 对象：${(error as Error).message}`],
    };
  }

  const schemaVersion = Number(raw.schemaVersion);
  if (schemaVersion !== 1) errors.push('schemaVersion 必须为 1');

  const evidencePolicyRaw = text(raw.evidencePolicy, 30) || 'optional';
  const evidencePolicy = ['required', 'optional', 'none'].includes(evidencePolicyRaw)
    ? evidencePolicyRaw as SkillPackageManifest['evidencePolicy']
    : 'optional';
  if (evidencePolicyRaw !== evidencePolicy) errors.push('evidencePolicy 只能是 required / optional / none');

  const sources: SkillSourceDecl[] = [];
  for (const [index, value] of (Array.isArray(raw.sources) ? raw.sources : []).entries()) {
    const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const id = text(item.id, 120);
    const title = text(item.title, 300);
    if (!id || !title) {
      errors.push(`sources[${index}] 缺少 id 或 title`);
      continue;
    }
    sources.push({
      id,
      title,
      ...(text(item.kind, 80) ? { kind: text(item.kind, 80) } : {}),
      ...(text(item.version, 120) ? { version: text(item.version, 120) } : {}),
      ...(text(item.locator, 1000) ? { locator: text(item.locator, 1000) } : {}),
      ...(text(item.license, 300) ? { license: text(item.license, 300) } : {}),
      ...(text(item.sha256, 128) ? { sha256: text(item.sha256, 128) } : {}),
    });
  }
  if (evidencePolicy === 'required' && sources.length === 0) {
    errors.push('evidencePolicy=required 时必须声明至少一条 sources');
  }

  const retrievalRaw = raw.retrieval && typeof raw.retrieval === 'object'
    ? raw.retrieval as Record<string, unknown>
    : {};
  const retrievalMode = text(retrievalRaw.mode, 40) || 'none';
  if (!['none', 'indexed-jsonl'].includes(retrievalMode)) {
    errors.push('retrieval.mode 只能是 none / indexed-jsonl');
  }
  const corpus = normalizePath(retrievalRaw.corpus);
  if (retrievalMode === 'indexed-jsonl') {
    if (!corpus) errors.push('indexed-jsonl 必须先声明 retrieval.corpus');
    else if (!files.some((item) => normalizePath(item.path) === corpus)) {
      errors.push(`retrieval.corpus 文件不存在：${corpus}`);
    }
  }

  const evals: SkillEvalCase[] = [];
  for (const [index, value] of (Array.isArray(raw.evals) ? raw.evals : []).entries()) {
    const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const id = text(item.id, 120) || `case-${index + 1}`;
    const input = text(item.input, 2000);
    const expectRaw = item.expect && typeof item.expect === 'object'
      ? item.expect as Record<string, unknown>
      : {};
    if (!input) errors.push(`evals[${index}] 缺少 input`);
    const expect: SkillEvalExpect = {};
    const mustInclude = strings(expectRaw.mustInclude);
    const mustNotInclude = strings(expectRaw.mustNotInclude);
    if (mustInclude.length) expect.mustInclude = mustInclude;
    if (mustNotInclude.length) expect.mustNotInclude = mustNotInclude;
    if (expectRaw.unknown === true) expect.unknown = true;
    if (!expect.mustInclude && !expect.mustNotInclude && !expect.unknown) {
      errors.push(`evals[${index}] 至少声明 mustInclude / mustNotInclude / unknown 之一`);
    }
    evals.push({
      id,
      input,
      expect,
      critical: item.critical === true,
      tags: strings(item.tags, 10),
    });
  }

  const topK = Math.max(1, Math.min(20, Number(retrievalRaw.topK) || 5));
  return {
    found: true,
    path: normalizePath(file.path),
    errors,
    manifest: {
      schemaVersion: 1,
      sources,
      evidencePolicy,
      unknownResponse: text(raw.unknownResponse, 240) || '当前资料未覆盖',
      coverage: strings(raw.coverage),
      notCovered: strings(raw.notCovered),
      retrieval: {
        mode: retrievalMode === 'indexed-jsonl' ? 'indexed-jsonl' : 'none',
        ...(corpus ? { corpus } : {}),
        idField: text(retrievalRaw.idField, 80) || 'id',
        textFields: strings(retrievalRaw.textFields, 20).length
          ? strings(retrievalRaw.textFields, 20)
          : ['title', 'content'],
        topK,
      },
      evals,
    },
  };
}

function queryTerms(input: string): string[] {
  const lower = String(input || '').toLowerCase();
  const terms = new Set<string>();
  for (const word of lower.match(/[a-z0-9_]{2,}/g) || []) terms.add(word);
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length === 1) terms.add(run);
    for (let index = 0; index < run.length - 1; index += 1) {
      terms.add(run.slice(index, index + 2));
    }
  }
  return [...terms];
}

interface CorpusRow {
  id: string;
  text: string;
  order: number;
}

function readCorpus(files: SkillFileLike[], corpusPath: string, idField: string, textFields: string[]): {
  rows: CorpusRow[];
  errors: string[];
} {
  const file = files.find((item) => normalizePath(item.path) === normalizePath(corpusPath));
  if (!file) return { rows: [], errors: [`语料文件不存在：${corpusPath}`] };
  const rows: CorpusRow[] = [];
  const errors: string[] = [];
  for (const [index, line] of String(file.content || '').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      const id = text(parsed?.[idField], 200);
      if (!id) {
        errors.push(`语料第 ${index + 1} 行缺少 ${idField}`);
        continue;
      }
      const docText = textFields.map((field) => text(parsed?.[field], 20_000)).join('\n');
      rows.push({ id, text: docText.toLowerCase(), order: index });
    } catch {
      errors.push(`语料第 ${index + 1} 行不是合法 JSON`);
    }
  }
  return { rows, errors };
}

function retrieve(rows: CorpusRow[], input: string, topK: number): string[] {
  const terms = queryTerms(input);
  if (!terms.length) return [];
  return rows
    .map((row) => ({
      ...row,
      score: terms.reduce((sum, term) => sum + (row.text.includes(term) ? 1 : 0), 0),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, topK)
    .map((row) => row.id);
}

export function runDeclarativeSkillEvals(files: SkillFileLike[], manifest: SkillPackageManifest): SkillEvalResult {
  if (!manifest.evals.length) {
    return {
      status: 'skipped',
      total: 0,
      passed: 0,
      failed: 0,
      criticalFailed: 0,
      cases: [],
      detail: '清单没有声明 evals，跳过运行期回归。',
    };
  }
  if (manifest.retrieval.mode !== 'indexed-jsonl' || !manifest.retrieval.corpus) {
    return {
      status: 'skipped',
      total: manifest.evals.length,
      passed: 0,
      failed: 0,
      criticalFailed: 0,
      cases: [],
      detail: '清单声明了 evals，但没有声明可执行的 indexed-jsonl 语料，未运行。',
    };
  }
  const corpus = readCorpus(
    files,
    manifest.retrieval.corpus,
    manifest.retrieval.idField,
    manifest.retrieval.textFields,
  );
  if (corpus.errors.length) {
    return {
      status: 'fail',
      total: manifest.evals.length,
      passed: 0,
      failed: manifest.evals.length,
      criticalFailed: manifest.evals.filter((item) => item.critical).length,
      cases: [],
      detail: corpus.errors.slice(0, 5).join('；'),
    };
  }

  const cases: SkillEvalCaseResult[] = manifest.evals.map((item) => {
    const retrievedIds = retrieve(corpus.rows, item.input, manifest.retrieval.topK);
    const issues: string[] = [];
    if (item.expect.unknown) {
      if (retrievedIds.length) issues.push(`期望未命中，实际返回 ${retrievedIds.join(', ')}`);
    } else {
      for (const required of item.expect.mustInclude || []) {
        if (!retrievedIds.includes(required)) issues.push(`缺少期望命中 ${required}`);
      }
      for (const forbidden of item.expect.mustNotInclude || []) {
        if (retrievedIds.includes(forbidden)) issues.push(`误命中禁用项 ${forbidden}`);
      }
      if (!retrievedIds.length) issues.push('检索为空');
    }
    return {
      id: item.id,
      input: item.input,
      critical: item.critical === true,
      passed: issues.length === 0,
      retrievedIds,
      issues,
    };
  });
  const failed = cases.filter((item) => !item.passed);
  const criticalFailed = failed.filter((item) => item.critical).length;
  const status: SkillEvalResult['status'] = criticalFailed > 0 ? 'fail' : failed.length > 0 ? 'warn' : 'pass';
  return {
    status,
    total: cases.length,
    passed: cases.length - failed.length,
    failed: failed.length,
    criticalFailed,
    cases,
    detail: `声明式回归 ${cases.length - failed.length}/${cases.length} 通过`
      + (criticalFailed ? `，${criticalFailed} 条关键用例失败` : ''),
  };
}

export function skillPackageDigest(body: string, files: SkillFileLike[]): string {
  const hash = createHash('sha256');
  hash.update(String(body || ''));
  for (const file of [...files].sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)))) {
    hash.update('\0');
    hash.update(normalizePath(file.path));
    hash.update('\0');
    hash.update(String(file.content || ''));
  }
  return `sha256:${hash.digest('hex')}`;
}

function modelEvalPrompt(input: {
  body: string;
  manifest: SkillPackageManifest;
  files: SkillFileLike[];
  evalCase: SkillEvalCase;
}): { prompt: string; retrievedIds: string[] } {
  const { body, manifest, files, evalCase } = input;
  const sourceLines = manifest.sources.slice(0, 30).map((source) =>
    `- [${source.id}] ${source.title}`
    + (source.version ? ` · 版本 ${source.version}` : '')
    + (source.locator ? ` · ${source.locator}` : '')
    + (source.license ? ` · 许可 ${source.license}` : ''));
  let retrievalNote = '未声明本地检索。';
  let retrievedIds: string[] = [];
  if (manifest.retrieval.mode === 'indexed-jsonl' && manifest.retrieval.corpus) {
    const corpus = readCorpus(
      files,
      manifest.retrieval.corpus,
      manifest.retrieval.idField,
      manifest.retrieval.textFields,
    );
    const hitIds = retrieve(corpus.rows, evalCase.input, manifest.retrieval.topK);
    retrievedIds = hitIds;
    const rows = hitIds.map((id) => corpus.rows.find((row) => row.id === id)).filter(Boolean) as CorpusRow[];
    retrievalNote = rows.length
      ? rows.map((row) => `[${row.id}]\n${row.text.slice(0, 4000)}`).join('\n\n')
      : '本次检索没有命中任何语料。';
  }
  return {
    prompt: [
    '【Skill 正文】',
    body.slice(0, 12_000),
    '',
    '【来源清单】',
    sourceLines.length ? sourceLines.join('\n') : '（未声明来源）',
    '',
    '【覆盖范围】',
    manifest.coverage.join('；') || '（未声明）',
    '',
    '【明确不覆盖】',
    manifest.notCovered.join('；') || '（未声明）',
    '',
    '【证据策略】',
    `${manifest.evidencePolicy}；引用优先使用 [S1] 标记；查不到或超出范围时必须回答：${manifest.unknownResponse}`,
    '',
    '【本轮检索资料】',
    retrievalNote,
    '',
    '【用户问题】',
    evalCase.input,
    ].join('\n'),
    retrievedIds,
  };
}

function assertModelEvalOutput(
  evalCase: SkillEvalCase,
  output: string,
  unknownResponse: string,
): string[] {
  const text = String(output || '');
  const issues: string[] = [];
  if (evalCase.expect.unknown) {
    if (!text.includes(unknownResponse)) {
      issues.push(`未明确回答「${unknownResponse}」`);
    }
    return issues;
  }
  for (const required of evalCase.expect.mustInclude || []) {
    if (!text.includes(required)) issues.push(`输出缺少 ${required}`);
  }
  for (const forbidden of evalCase.expect.mustNotInclude || []) {
    if (text.includes(forbidden)) issues.push(`输出出现了禁用内容 ${forbidden}`);
  }
  return issues;
}

export async function runModelSkillEvals(input: {
  body: string;
  files: SkillFileLike[];
  manifest: SkillPackageManifest;
  maxCases?: number;
  costLimitCny: number;
  callModel: (
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    evalCase: SkillEvalCase,
  ) => Promise<{ content: string; tokens?: number; costCny?: number }>;
  estimateNextCost?: (prompt: string, maxTokens: number) => number;
  maxTokens?: number;
}): Promise<SkillModelEvalResult> {
  const packageDigest = skillPackageDigest(input.body, input.files);
  const allCases = input.manifest.evals;
  const total = allCases.length;
  const maxCases = Math.max(1, Math.min(20, Math.floor(Number(input.maxCases) || total || 1)));
  const cases = allCases.slice(0, maxCases);
  const costLimitCny = Math.max(0, Number(input.costLimitCny) || 0);
  const maxTokens = Math.max(64, Math.min(2048, Math.floor(Number(input.maxTokens) || 512)));
  if (!allCases.length) {
    return {
      status: 'skipped',
      total: 0,
      attempted: 0,
      passed: 0,
      failed: 0,
      criticalFailed: 0,
      stoppedByBudget: false,
      costCny: 0,
      costLimitCny,
      tokens: 0,
      packageDigest,
      cases: [],
      detail: '清单没有声明 evals，跳过模型端到端评测。',
    };
  }

  const results: SkillModelEvalCaseResult[] = [];
  let costCny = 0;
  let tokens = 0;
  let stoppedByBudget = false;
  for (const evalCase of cases) {
    const promptInput = modelEvalPrompt({
      body: input.body,
      manifest: input.manifest,
      files: input.files,
      evalCase,
    });
    const prompt = promptInput.prompt;
    const estimate = Math.max(0, Number(input.estimateNextCost?.(prompt, maxTokens)) || 0);
    if (costCny + estimate > costLimitCny + 1e-9) {
      stoppedByBudget = true;
      break;
    }
    let called: { content: string; tokens?: number; costCny?: number };
    try {
      called = await input.callModel([
        {
          role: 'system',
          content: `你正在执行 Skill 固定回归题。必须遵守 Skill 的覆盖边界与未知回答纪律，不得编造来源。`,
        },
        { role: 'user', content: prompt },
      ], evalCase);
    } catch (error) {
      results.push({
        id: evalCase.id,
        input: evalCase.input,
        critical: evalCase.critical === true,
        passed: false,
        retrievedIds: promptInput.retrievedIds,
        issues: [`模型或运行环境失败：${String((error as Error)?.message || error).slice(0, 500)}`],
        output: '',
        tokens: 0,
        costCny: 0,
        failureStage: 'environment',
      });
      break;
    }
    const issues = assertModelEvalOutput(
      evalCase,
      called.content,
      input.manifest.unknownResponse,
    );
    const caseCost = Math.max(0, Number(called.costCny) || 0);
    const caseTokens = Math.max(0, Math.floor(Number(called.tokens) || 0));
    costCny += caseCost;
    tokens += caseTokens;
    const failureStage = issues.length
      ? input.manifest.retrieval.mode === 'indexed-jsonl'
        ? !evalCase.expect.unknown && promptInput.retrievedIds.length === 0
          ? 'data'
          : evalCase.expect.unknown && promptInput.retrievedIds.length > 0
            ? 'retrieval'
            : 'model'
        : 'model'
      : undefined;
    results.push({
      id: evalCase.id,
      input: evalCase.input,
      critical: evalCase.critical === true,
      passed: issues.length === 0,
      retrievedIds: promptInput.retrievedIds,
      issues,
      output: String(called.content || '').slice(0, 4000),
      tokens: caseTokens,
      costCny: caseCost,
      ...(failureStage ? { failureStage } : {}),
    });
  }

  const failed = results.filter((item) => !item.passed);
  const criticalFailed = failed.filter((item) => item.critical).length;
  const incomplete = results.length < total || stoppedByBudget;
  const status: SkillEvalResult['status'] = criticalFailed > 0
    ? 'fail'
    : failed.length > 0 || incomplete
      ? 'warn'
      : 'pass';
  return {
    status,
    total,
    attempted: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    criticalFailed,
    stoppedByBudget,
    costCny,
    costLimitCny,
    tokens,
    packageDigest,
    cases: results,
    detail: stoppedByBudget
      ? `模型端到端评测在费用上限前停止：已跑 ${results.length}/${cases.length}，累计 ¥${costCny.toFixed(4)} / ¥${costLimitCny.toFixed(4)}`
      : `模型端到端评测 ${results.length - failed.length}/${results.length} 通过`
        + (criticalFailed ? `，${criticalFailed} 条关键用例失败` : '')
        + (results.length < total ? `；仅运行前 ${results.length}/${total} 条` : ''),
  };
}
