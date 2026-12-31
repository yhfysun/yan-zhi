/**
 * 会话级工具呈现状态：已激活命名空间 + 短时工作事实。
 *
 * 这不是长期记忆。它只服务当前会话，随会话删除而清理；压缩不删除，重启从 SQLite 恢复。
 */
import { db } from '../db.js';
import {
  activateToolNamespace,
  formatWorkingContext,
  isWorkingFactKind,
  namespaceOfTool,
  removeWorkingFact,
  touchToolNamespace,
  upsertWorkingFact,
  type NamespaceActivation,
  type WorkingFact,
  type WorkingFactInput,
} from './tool-presentation.js';

export interface ConversationToolState {
  conversationId: string;
  activeNamespaces: NamespaceActivation[];
  facts: WorkingFact[];
  updatedAt: number;
}

let tableReady = false;

function ensureTable(): void {
  if (tableReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_tool_state (
      conversation_id TEXT PRIMARY KEY REFERENCES conversation(id) ON DELETE CASCADE,
      active_namespaces_json TEXT NOT NULL DEFAULT '[]',
      facts_json TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
    );
  `);
  tableReady = true;
}

function safeArray<T>(raw: string | null | undefined): T[] {
  try {
    const value = JSON.parse(String(raw || '[]'));
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

export function getConversationToolState(conversationId: string | null | undefined): ConversationToolState {
  const id = String(conversationId || '').trim();
  if (!id) return { conversationId: '', activeNamespaces: [], facts: [], updatedAt: 0 };
  ensureTable();
  const row = db.prepare(
    'SELECT active_namespaces_json, facts_json, updated_at FROM conversation_tool_state WHERE conversation_id = ?',
  ).get(id) as { active_namespaces_json?: string; facts_json?: string; updated_at?: number } | undefined;
  return {
    conversationId: id,
    activeNamespaces: sanitizeActivations(safeArray(row?.active_namespaces_json)),
    facts: sanitizeFacts(safeArray(row?.facts_json)),
    updatedAt: Number(row?.updated_at || 0),
  };
}

function sanitizeActivations(rows: unknown[]): NamespaceActivation[] {
  const out: NamespaceActivation[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const value = row as Partial<NamespaceActivation>;
    const namespace = String(value.namespace || '').trim().toLowerCase();
    if (!namespace) continue;
    const activatedAt = Number(value.activatedAt) || 0;
    const lastUsedAt = Number(value.lastUsedAt) || activatedAt;
    out.push({ namespace, activatedAt, lastUsedAt });
  }
  return out.sort((a, b) => a.lastUsedAt - b.lastUsedAt || a.namespace.localeCompare(b.namespace));
}

function sanitizeFacts(rows: unknown[]): WorkingFact[] {
  const out: WorkingFact[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const value = row as Partial<WorkingFact>;
    if (!value.key || !value.value || !isWorkingFactKind(value.kind)) continue;
    out.push({
      key: String(value.key).slice(0, 48),
      value: String(value.value).slice(0, 240),
      kind: value.kind,
      createdAt: Number(value.createdAt) || 0,
      updatedAt: Number(value.updatedAt) || 0,
    });
  }
  return out.sort((a, b) => a.updatedAt - b.updatedAt || a.key.localeCompare(b.key));
}

function persistState(state: ConversationToolState): ConversationToolState {
  if (!state.conversationId) return state;
  ensureTable();
  db.prepare(
    `INSERT INTO conversation_tool_state (conversation_id, active_namespaces_json, facts_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET
       active_namespaces_json = excluded.active_namespaces_json,
       facts_json = excluded.facts_json,
       updated_at = excluded.updated_at`,
  ).run(
    state.conversationId,
    JSON.stringify(state.activeNamespaces),
    JSON.stringify(state.facts),
    state.updatedAt,
  );
  return state;
}

export function getActiveToolNamespaceNames(conversationId: string | null | undefined): string[] {
  return getConversationToolState(conversationId).activeNamespaces.map((item) => item.namespace);
}

export function getActiveToolNamespaceSignature(conversationId: string | null | undefined): string {
  // ★ 排序后再拼（2027-01-01，缓存断点 P2）：命名空间 LRU touch 会改变数组顺序但集合不变；
  //   不排序 → 每 touch 一次签名就变 → 主循环整块重装 tools（无意义且可能打乱 schema 顺序）。
  return [...getActiveToolNamespaceNames(conversationId)].sort().join('\u001f');
}

export function activateConversationToolNamespace(
  conversationId: string | null | undefined,
  namespace: string,
): { state: ConversationToolState; evicted?: string; changed: boolean } {
  const current = getConversationToolState(conversationId);
  if (!current.conversationId) throw new Error('当前任务缺少 conversationId，无法激活工具命名空间');
  const now = Date.now();
  const mutation = activateToolNamespace(current.activeNamespaces, namespace, now);
  const state = persistState({
    ...current,
    activeNamespaces: mutation.active,
    updatedAt: now,
  });
  return { state, evicted: mutation.evicted, changed: mutation.changed };
}

export function touchConversationToolNamespace(
  conversationId: string | null | undefined,
  toolName: string,
): boolean {
  const namespace = namespaceOfTool(toolName);
  if (!namespace) return false;
  const current = getConversationToolState(conversationId);
  if (!current.conversationId) return false;
  const now = Date.now();
  const mutation = touchToolNamespace(current.activeNamespaces, namespace, now);
  if (!mutation.changed) return false;
  persistState({ ...current, activeNamespaces: mutation.active, updatedAt: now });
  return true;
}

export function registerConversationWorkingFact(
  conversationId: string | null | undefined,
  input: WorkingFactInput,
): { state: ConversationToolState; fact: WorkingFact; evictedKey?: string } {
  const current = getConversationToolState(conversationId);
  if (!current.conversationId) throw new Error('当前任务缺少 conversationId，无法登记工作事实');
  const now = Date.now();
  const mutation = upsertWorkingFact(current.facts, input, now);
  const state = persistState({
    ...current,
    facts: mutation.facts,
    updatedAt: now,
  });
  return { state, fact: mutation.fact!, evictedKey: mutation.evictedKey };
}

export function resolveConversationWorkingFact(
  conversationId: string | null | undefined,
  key: string,
): { state: ConversationToolState; removed: boolean } {
  const current = getConversationToolState(conversationId);
  if (!current.conversationId) throw new Error('当前任务缺少 conversationId，无法移除工作事实');
  const now = Date.now();
  const mutation = removeWorkingFact(current.facts, key);
  if (!mutation.changed) return { state: current, removed: false };
  const state = persistState({ ...current, facts: mutation.facts, updatedAt: now });
  return { state, removed: true };
}

export function getConversationWorkingContext(conversationId: string | null | undefined): string {
  const state = getConversationToolState(conversationId);
  return formatWorkingContext(state.activeNamespaces, state.facts);
}

