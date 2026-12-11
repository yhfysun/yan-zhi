/**
 * 验证账本（verify ledger）—— 把「性质 / 代码哈希 / 证据 / 状态」绑在一起。
 *
 * 来源：100x-engineer-skill 的 verify/ledger.tsv 机制（2026-12-11 融合方案 P0），
 * 但**不引入它的 CLI**：只借两条硬规则——
 *   ① 性质覆盖的代码一变，对应行即 stale，finish 必须拒绝；
 *   ② 性质必须先在植入 bug 的副本上失败一次（mutationKilled），否则是空洞断言。
 *
 * 本模块是纯逻辑（无 Node / DOM 依赖），三端共用；落盘与命令执行由调用方负责。
 * 与 ExecutionReceipt 的关系：receipt 证明「跑过什么」，ledger 证明「哪条性质在什么代码版本上被验证过」。
 */

export type VerifyPropertyStatus = 'holds' | 'stale' | 'broken';
export type VerifyDecision = 'ship' | 'conditional' | 'blocked';

export interface VerifyProperty {
  /** 稳定业务标识，建议 `<模块>:<性质>`，不要UUID（跨会话可追溯） */
  id: string;
  /** 自然语言断言，必须是可判真假的陈述句 */
  statement: string;
  /** 覆盖的符号名（函数 / 类 / 方法），用于哈希锚点 */
  symbols: string[];
  /** 验证时记录的代码哈希；与当前哈希不同即 stale */
  codeHash: string;
  /** holds / stale / broken */
  status: VerifyPropertyStatus;
  /** 是否在植入 bug 的副本上先失败过（变异验证） */
  mutationKilled: boolean;
  /** 证据引用（execution receipt id / 测试文件路径 / 短哈希） */
  evidenceRef?: string;
  verifiedAt: number;
}

export interface VerifyLedger {
  schemaVersion: 1;
  /** 账本所属目标，例如工作目录相对路径或模块名 */
  target: string;
  properties: VerifyProperty[];
  updatedAt: number;
}

export interface CreateVerifyLedgerInput {
  target: string;
  properties?: VerifyProperty[];
  updatedAt?: number;
}

export interface LedgerCheckInput {
  ledger: VerifyLedger;
  /** 当前符号 → 代码哈希；键须与 property.symbols 对应 */
  currentHashes: Record<string, string>;
  now?: number;
}

export interface LedgerIssue {
  propertyId: string;
  reason: 'stale' | 'broken' | 'not-mutated' | 'no-evidence' | 'empty-symbols' | 'duplicate-id';
  message: string;
}

export interface LedgerCheckResult {
  decision: VerifyDecision;
  issues: LedgerIssue[];
  refreshed: VerifyLedger;
  summary: string;
}

const SCHEMA_VERSION = 1 as const;
const MAX_ID = 200;
const MAX_STATEMENT = 1000;
const MAX_SYMBOLS = 50;
const MAX_PROPERTIES = 500;

function cleanString(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max).trim();
}

/** FNV-1a 32bit 确定性哈希（跨端可复现，不用 Node crypto） */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * 一条性质覆盖多个符号时，用「符号名排序 + 每个符号当前哈希」算组合哈希。
 * 任何符号变化都会改变结果 → 性质进入 stale。
 */
export function computePropertyHash(symbols: string[], hashes: Record<string, string>): string {
  const canonical = [...symbols]
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .sort()
    .map((s) => `${s}=${String(hashes?.[s] ?? '').trim()}`)
    .join('|');
  return fnv1a(canonical);
}

/** 单个符号的内容哈希（调用方传入源码/符号文本即可） */
export function hashSymbolSource(source: string): string {
  return fnv1a(String(source ?? ''));
}

/** 建空账本；properties 去重（按 id，保留首次出现）并归一化字段 */
export function createVerifyLedger(input: CreateVerifyLedgerInput): VerifyLedger {
  const seen = new Set<string>();
  const properties: VerifyProperty[] = [];
  for (const raw of Array.isArray(input.properties) ? input.properties.slice(0, MAX_PROPERTIES) : []) {
    const id = cleanString(raw?.id, MAX_ID);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const symbols = Array.isArray(raw?.symbols)
      ? raw.symbols.slice(0, MAX_SYMBOLS).map((s) => cleanString(s, MAX_ID)).filter(Boolean)
      : [];
    const status: VerifyPropertyStatus =
      raw?.status === 'stale' || raw?.status === 'broken' ? raw.status : 'holds';
    properties.push({
      id,
      statement: cleanString(raw?.statement, MAX_STATEMENT),
      symbols,
      codeHash: cleanString(raw?.codeHash, 200),
      status,
      mutationKilled: raw?.mutationKilled === true,
      ...(raw?.evidenceRef ? { evidenceRef: cleanString(raw.evidenceRef, 500) } : {}),
      verifiedAt: Number(raw?.verifiedAt) || Number(input.updatedAt) || Date.now(),
    });
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    target: cleanString(input.target, MAX_ID) || 'unknown',
    properties,
    updatedAt: Number(input.updatedAt) || Date.now(),
  };
}

/**
 * 刷新账本并出交付结论。
 *
 * 判定顺序（先硬后软）：
 * 1. 无性质 / 空 symbols / id 重复 → blocked（账本本身不可信）
 * 2. codeHash 对不上 → stale → blocked
 * 3. status=broken → blocked
 * 4. mutationKilled=false → 降级 conditional（不是硬失败，但要人看）
 * 5. 无 evidenceRef → 降级 conditional
 */
export function checkVerifyLedger(input: LedgerCheckInput): LedgerCheckResult {
  const { ledger, currentHashes, now } = input;
  const hashes = currentHashes && typeof currentHashes === 'object' ? currentHashes : {};
  const issues: LedgerIssue[] = [];
  const ids = new Set<string>();
  const refreshed = createVerifyLedger({
    target: ledger?.target,
    properties: ledger?.properties,
    updatedAt: now ?? Date.now(),
  });

  if (!refreshed.properties.length) {
    issues.push({
      propertyId: '*',
      reason: 'empty-symbols',
      message: '账本没有任何已验证性质，不能判定交付',
    });
  }

  refreshed.properties = refreshed.properties.map((p) => {
    let status = p.status;
    if (ids.has(p.id)) {
      issues.push({ propertyId: p.id, reason: 'duplicate-id', message: '性质 id 重复' });
      status = 'broken';
    }
    ids.add(p.id);
    if (!p.symbols.length) {
      issues.push({ propertyId: p.id, reason: 'empty-symbols', message: '性质没有覆盖任何符号' });
      status = 'broken';
    }
    const hasAnyHash = p.symbols.some((symbol) => typeof hashes[symbol] === 'string' && hashes[symbol] !== '');
    // 调用方没提供任何相关哈希时不误判 stale（避免把「没查到」当成「变了」）
    const changed = hasAnyHash && computePropertyHash(p.symbols, hashes) !== p.codeHash;
    if (changed) {
      status = 'stale';
      issues.push({
        propertyId: p.id,
        reason: 'stale',
        message: `覆盖的符号代码已变化（记录 ${p.codeHash.slice(0, 12)}），需重验`,
      });
    } else if (status === 'broken') {
      issues.push({ propertyId: p.id, reason: 'broken', message: '性质已被标记为 broken' });
    }
    if (!p.mutationKilled) {
      issues.push({
        propertyId: p.id,
        reason: 'not-mutated',
        message: '性质未在植入 bug 的副本上失败过，可能是空洞断言',
      });
    }
    if (!p.evidenceRef) {
      issues.push({ propertyId: p.id, reason: 'no-evidence', message: '性质缺少证据引用' });
    }
    return { ...p, status };
  });

  const hard = issues.some(
    (i) => i.reason === 'stale' || i.reason === 'broken' || i.reason === 'duplicate-id' || i.reason === 'empty-symbols',
  );
  const soft = issues.some((i) => i.reason === 'not-mutated' || i.reason === 'no-evidence');
  const decision: VerifyDecision = hard ? 'blocked' : soft ? 'conditional' : 'ship';
  const counts = {
    stale: issues.filter((i) => i.reason === 'stale').length,
    broken: issues.filter((i) => i.reason === 'broken').length,
    soft: issues.filter((i) => i.reason === 'not-mutated' || i.reason === 'no-evidence').length,
  };
  const summary = decision === 'ship'
    ? `✅ 交付可放行：${refreshed.properties.length} 条性质全部有效且有证据`
    : decision === 'conditional'
      ? `⚠️ 需人工确认：${counts.soft} 条性质缺变异验证或证据`
      : `❌ 交付被拦截：${counts.stale} 条过期 / ${counts.broken} 条损坏`;

  return { decision, issues, refreshed, summary };
}

/** 变异验证：性质在植入 bug 的副本上必须失败，才算有效（mutationKilled） */
export function applyMutationResult(
  property: VerifyProperty,
  mutantFailed: boolean,
  evidenceRef?: string,
): VerifyProperty {
  return {
    ...property,
    mutationKilled: mutantFailed === true,
    ...(evidenceRef ? { evidenceRef: cleanString(evidenceRef, 500) } : {}),
    status: mutantFailed === true ? 'holds' : 'broken',
  };
}

/** 六问题建模（只对有状态模块启用，普通 UI 改动不强制） */
export const SIX_QUESTIONS = [
  { key: 'state', label: '状态', question: '这个模块可能存在哪些状态？' },
  { key: 'transitions', label: '变迁', question: '状态之间如何变化？触发条件是什么？' },
  { key: 'preconditions', label: '前置条件', question: '每一步允许发生的前提是什么？' },
  { key: 'postconditions', label: '后置条件', question: '一步完成后，什么必然为真？' },
  { key: 'invariants', label: '不变量', question: '什么在任何时刻都成立？' },
  { key: 'liveness', label: '活性', question: '最终必须发生什么？依赖什么假设？' },
] as const;

export function sixQuestionChecklist(): string {
  return SIX_QUESTIONS.map((q, i) => `${i + 1}. ${q.label}：${q.question}`).join('\n');
}
