/**
 * 验收判定：把「任务是否真的完成」变成 satisfied / unsatisfied / unknown 三态。
 *
 * unknown 的三种真实来源（都来自实测，不是兜底话术）：
 * 1. 元素树遍历不完整（elementsComplete=false）时断言「元素不存在」；
 * 2. 树中含不可信区域，元素结论不可信；
 * 3. 文件路径超出任务允许目录。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BackendError,
  type BackendObservation,
  type BackendWindowHandle,
  type NativeDelegate,
  type VerifyPredicate,
  type VerifyPredicateResult,
  type VerifyStatus,
} from './types.js';

export function combineVerifyStatuses(results: VerifyPredicateResult[]): VerifyStatus {
  if (results.some((item) => item.status === 'unknown')) return 'unknown';
  if (results.every((item) => item.status === 'satisfied')) return 'satisfied';
  return 'unsatisfied';
}

function withinAllowedRoots(target: string, roots: string[]): boolean {
  const resolved = path.resolve(target);
  return roots.some((root) => {
    const base = path.resolve(root);
    const rel = path.relative(base, resolved);
    return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

function sha256(file: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

/** 元素谓词只对「已经拿到的快照节点」求值，不额外触发一次 UIA 遍历。 */
export function evaluateElementPredicate(
  predicate: Extract<VerifyPredicate, { kind: 'element' }>,
  observation: BackendObservation | null,
): VerifyPredicateResult {
  const index = 0;
  if (!observation) {
    return { index, status: 'unknown', observed: {}, unknownReason: 'observation-required' };
  }
  const nodes = observation.nodes;
  const wantsAbsence = predicate.exists === false;
  if (wantsAbsence && (!observation.elementsComplete || observation.containsUntrustedRegion)) {
    return {
      index,
      status: 'unknown',
      observed: { nodeCount: nodes.length, elementsComplete: observation.elementsComplete },
      unknownReason: observation.containsUntrustedRegion ? 'untrusted_source' : 'incomplete_walk',
    };
  }
  const needle = (predicate.nameContains || predicate.name || '').toLowerCase();
  const exactName = (predicate.name || '').toLowerCase();
  const matches = nodes.filter((node) => {
    if (predicate.ref && String(node.ref) !== String(predicate.ref)) return false;
    if (predicate.role && !String(node.controlType || '').toLowerCase().includes(predicate.role.toLowerCase())) return false;
    if (predicate.automationId && !String(node.automationId || '').toLowerCase().includes(predicate.automationId.toLowerCase())) return false;
    if (exactName && String(node.name || '').toLowerCase() !== exactName) return false;
    if (!exactName && needle && !String(node.name || '').toLowerCase().includes(needle)) return false;
    if (predicate.valueEquals != null && String(node.value || '') !== String(predicate.valueEquals)) return false;
    if (predicate.enabled != null && !!node.enabled !== !!predicate.enabled) return false;
    return true;
  });
  const found = matches.length > 0;
  const satisfied = wantsAbsence ? !found : found;
  return {
    index,
    status: satisfied ? 'satisfied' : 'unsatisfied',
    observed: { matches: matches.length, sample: matches.slice(0, 3).map((node) => node.name || node.controlType) },
  };
}

/** 窗口谓词：重新枚举一次窗口，标题与进程匹配即结论。 */
export async function evaluateWindowPredicate(
  delegate: NativeDelegate,
  predicate: Extract<VerifyPredicate, { kind: 'window' }>,
  handle: BackendWindowHandle,
): Promise<VerifyPredicateResult> {
  const wantsExists = predicate.exists !== false;
  let candidates: Awaited<ReturnType<NativeDelegate['listWindows']>> = [];
  try {
    candidates = await delegate.listWindows({
      processName: predicate.processName || handle.window.app || '',
      page: 1,
      pageSize: 100,
    });
  } catch (e) {
    return { index: 0, status: 'unknown', observed: {}, unknownReason: `list-failed:${String((e as Error)?.message || e)}` };
  }
  const title = (predicate.titleContains || '').toLowerCase();
  const pid = handle.pid ?? handle.window.pid;
  const matched = candidates.filter((window) => {
    if (pid != null && Number(window.pid) !== Number(pid)) return false;
    if (title && !String(window.title || '').toLowerCase().includes(title)) return false;
    return true;
  });
  const exists = matched.length > 0;
  const observed = { exists, windows: matched.slice(0, 3).map((window) => window.title) };
  if (!wantsExists) return { index: 0, status: exists ? 'unsatisfied' : 'satisfied', observed };
  if (!exists) return { index: 0, status: 'unsatisfied', observed };
  if (predicate.boundsAtLeast) {
    const ok = matched.some((window) => {
      const rect = window.rect;
      return !!rect && rect.width >= predicate.boundsAtLeast!.width && rect.height >= predicate.boundsAtLeast!.height;
    });
    return { index: 0, status: ok ? 'satisfied' : 'unsatisfied', observed: { ...observed, boundsAtLeast: predicate.boundsAtLeast } };
  }
  return { index: 0, status: 'satisfied', observed };
}

export async function evaluateFilePredicate(
  predicate: Extract<VerifyPredicate, { kind: 'file' }>,
  allowedRoots: string[],
): Promise<VerifyPredicateResult> {
  const target = path.resolve(String(predicate.path || ''));
  if (!target) return { index: 0, status: 'unknown', observed: {}, unknownReason: 'path-required' };
  if (allowedRoots.length && !withinAllowedRoots(target, allowedRoots)) {
    return { index: 0, status: 'unknown', observed: { target }, unknownReason: 'path_outside_allowed_roots' };
  }
  const exists = fs.existsSync(target);
  if (predicate.exists === false) return { index: 0, status: exists ? 'unsatisfied' : 'satisfied', observed: { exists } };
  if (!exists) return { index: 0, status: 'unsatisfied', observed: { exists, target } };
  const stat = fs.statSync(target);
  const observed: Record<string, unknown> = { exists, size: stat.size, mtimeMs: stat.mtimeMs };
  if (predicate.nonEmpty && stat.size <= 0) return { index: 0, status: 'unsatisfied', observed };
  if (predicate.modifiedAfter != null && stat.mtimeMs <= Number(predicate.modifiedAfter)) {
    return { index: 0, status: 'unsatisfied', observed };
  }
  if (predicate.sha256) {
    try {
      const digest = sha256(target);
      observed.sha256 = digest;
      if (digest.toLowerCase() !== String(predicate.sha256).toLowerCase()) {
        return { index: 0, status: 'unsatisfied', observed };
      }
    } catch (e) {
      return { index: 0, status: 'unknown', observed, unknownReason: `hash-failed:${String((e as Error)?.message || e)}` };
    }
  }
  return { index: 0, status: 'satisfied', observed };
}

export async function evaluateProcessPredicate(
  delegate: NativeDelegate,
  predicate: Extract<VerifyPredicate, { kind: 'process' }>,
): Promise<VerifyPredicateResult> {
  if (predicate.pid == null && !predicate.name) {
    return { index: 0, status: 'unknown', observed: {}, unknownReason: 'pid-or-name-required' };
  }
  let running = false;
  try {
    running = await delegate.processRunning({ pid: predicate.pid, name: predicate.name });
  } catch (e) {
    return { index: 0, status: 'unknown', observed: {}, unknownReason: `process-probe-failed:${String((e as Error)?.message || e)}` };
  }
  const satisfied = running === !!predicate.running;
  return { index: 0, status: satisfied ? 'satisfied' : 'unsatisfied', observed: { running } };
}

/**
 * 与后端无关的本地验收集合：窗口 / 元素（基于已有快照）/ 文件 / 进程。
 * Cua 后端会用自己的 verify_state 覆盖窗口与元素两类，其余仍走这里。
 */
export async function verifyLocalPredicates(
  delegate: NativeDelegate,
  handle: BackendWindowHandle,
  predicates: VerifyPredicate[],
  observation: BackendObservation | null,
  allowedRoots: string[] = [],
): Promise<VerifyPredicateResult[]> {
  const out: VerifyPredicateResult[] = [];
  for (const [index, predicate] of predicates.entries()) {
    let result: VerifyPredicateResult;
    switch (predicate.kind) {
      case 'window':
        result = await evaluateWindowPredicate(delegate, predicate, handle);
        break;
      case 'element':
        result = evaluateElementPredicate(predicate, observation);
        break;
      case 'file':
        result = await evaluateFilePredicate(predicate, allowedRoots);
        break;
      case 'process':
        result = await evaluateProcessPredicate(delegate, predicate);
        break;
      default:
        throw new BackendError('unsupported_action', `未知验收类型: ${String((predicate as { kind?: string })?.kind)}`);
    }
    out.push({ ...result, index });
  }
  return out;
}
