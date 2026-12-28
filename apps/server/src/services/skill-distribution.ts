// Skill 出向分发器（2026-12-28）
//
// 职责：把 DB 里的 skill（真相源）按目标适配器的形态写到**外部编辑器目录**，
// 并逐文件记录哈希，用于幂等重放、「用户手改过就不覆盖」与「撤销只删自己写的那份」。
//
// ★ 五条写盘守则（每条都有对应单测，见 test/skill-distribution.test.ts）：
//   1. 双闸：目标必须被用户显式授权（granted），且落点必须在授权根内；
//   2. 网络版（hosted）一律拒绝，绝不写服务器宿主机；
//   3. 冲突不覆盖：磁盘上已有同名文件、内容不同、而我们从未写过它 → conflict；
//   4. 幂等：内容一致直接 unchanged 不写盘（可反复调用）；
//   5. 撤销只删「哈希仍等于我们写入内容」的文件，被手改过的保留并标 conflict。
//
// 行粒度：skill_distribution 一行 = 一个落盘文件（abs_path + 该文件 sha256），
// 不是一个 (skill,target) 一行 —— 否则多文件目标无法判断「哪个文件被改过」。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { isHostedNetworkProfile, localUserWorkspaceRootForUser } from '../execution-profile.js';
import { currentDeviceExecution } from './device-execution.js';
import { serverState } from '../state.js';
import { isWithinRoot, normalizeForCompare } from './path-guard.js';
import { parseSkillFiles, skillDirName, type SkillFileEntry } from './skill-files.js';
import { createLogger } from './logger.js';
import { detectTargets, getTargetAdapter, normalizeForHash, removeAgentsBlock, upsertAgentsBlockText, type SkillRenderInput, type SkillTargetAdapter, type SkillTargetContext, type TargetStatus } from './skill-targets.js';

const logger = createLogger('skill-distribution');

export const DISTRIBUTION_SETTINGS_PREFIX = 'skill_distribution.settings';
/** app_config 没有 user 列 ⇒ 键按用户命名空间隔离，多用户本机部署不能串配置 */
function settingsKey(userId: string): string {
  return `${DISTRIBUTION_SETTINGS_PREFIX}:${userId || 'guest'}`;
}

export interface GrantedTarget {
  id: string;
  root: string;
  grantedAt: number;
}

export interface DistributionSettings {
  enabled: boolean;
  grantedTargets: GrantedTarget[];
}

export const DEFAULT_DISTRIBUTION_SETTINGS: DistributionSettings = { enabled: false, grantedTargets: [] };

export interface SkillDistributionRow {
  id: string;
  user_id: string;
  skill_id: string;
  target_id: string;
  abs_path: string;
  block_key: string | null;
  mode: string;
  content_hash: string;
  status: string;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface DistributeItem {
  targetId: string;
  path: string;
  status: 'written' | 'unchanged' | 'conflict' | 'error';
  message?: string;
}

function str(v: unknown, max = 4000): string {
  return String(v ?? '').trim().slice(0, max);
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf-8').digest('hex');
}

export function getDistributionSettings(userId = 'guest'): DistributionSettings {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(settingsKey(userId)) as
      | { value: string | null }
      | undefined;
    if (!row?.value) return { enabled: false, grantedTargets: [] };
    const parsed = JSON.parse(row.value) as Partial<DistributionSettings>;
    return {
      enabled: parsed.enabled === true,
      grantedTargets: Array.isArray(parsed.grantedTargets)
        ? parsed.grantedTargets
          .filter((g) => g && typeof g.id === 'string' && typeof g.root === 'string' && String(g.root).trim())
          .map((g) => ({ id: String(g.id), root: String(g.root), grantedAt: Number(g.grantedAt) || Date.now() }))
        : [],
    };
  } catch {
    return { enabled: false, grantedTargets: [] };
  }
}

export function saveDistributionSettings(userId: string, patch: Partial<DistributionSettings>): DistributionSettings {
  const cur = getDistributionSettings(userId);
  const next: DistributionSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    grantedTargets: Array.isArray(patch.grantedTargets) ? patch.grantedTargets : cur.grantedTargets,
  };
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(settingsKey(userId), JSON.stringify(next), Date.now());
  return next;
}

export function grantTarget(userId: string, targetId: string, root: string): DistributionSettings {
  const cur = getDistributionSettings(userId);
  return saveDistributionSettings(userId, {
    grantedTargets: [...cur.grantedTargets.filter((g) => g.id !== targetId), { id: targetId, root, grantedAt: Date.now() }],
  });
}

export function revokeTarget(userId: string, targetId: string): DistributionSettings {
  const cur = getDistributionSettings(userId);
  return saveDistributionSettings(userId, { grantedTargets: cur.grantedTargets.filter((g) => g.id !== targetId) });
}

/**
 * 有效项目根（与 skill 落盘同口径；有意不从 12k 行的 llm-task-manager 引入，避免环依赖）：
 * 设备壳上下文优先（index.ts:415 的 requireLocalOrDeviceSurface 已注入）> 本机用户目录 > 进程全局工作目录。
 */
export function effectiveProjectRoot(userId = 'guest'): string {
  const dev = str(currentDeviceExecution()?.workspaceDir);
  if (dev) return dev;
  if (userId && userId !== 'guest') {
    try {
      const own = str(localUserWorkspaceRootForUser(userId));
      if (own) return own;
    } catch { /* 解析失败退回全局目录 */ }
  }
  return str(serverState.workspaceDir);
}

export function targetContext(userId = 'guest'): SkillTargetContext {
  return { home: os.homedir(), projectRoot: effectiveProjectRoot(userId), isWin: process.platform === 'win32' };
}

export function listTargetStatuses(userId = 'guest'): Array<TargetStatus & { writable: boolean }> {
  const settings = getDistributionSettings(userId);
  return detectTargets(targetContext(userId), settings.grantedTargets.map((g) => g.id)).map((t) => ({
    ...t,
    // ★ 授权根必须与当前解析出的根完全一致才算可写：目录变了要重新授权，不留「同前缀即可」的口子
    writable: settings.grantedTargets.some((g) => g.id === t.id && normalizeForCompare(g.root) === normalizeForCompare(t.root)),
  }));
}

export function listDistributions(userId: string, skillId?: string): SkillDistributionRow[] {
  const sql = skillId
    ? 'SELECT * FROM skill_distribution WHERE user_id = ? AND skill_id = ? ORDER BY updated_at DESC'
    : 'SELECT * FROM skill_distribution WHERE user_id = ? ORDER BY updated_at DESC';
  return (skillId ? db.prepare(sql).all(userId, skillId) : db.prepare(sql).all(userId)) as SkillDistributionRow[];
}

function loadSkillForDistribution(userId: string, skillId: string): SkillRenderInput | null {
  // 口径：自己的 ∪ guest 预置（内置技能也值得推到 Claude Code）。
  // ★ 有意不带 ACL 共享：商城/共享技能本就要先「拉取副本」（routes/skills.ts:31 的既有约定），
  //   分发只针对用户真正拥有的那一份，避免把别人的 skill 内容写进本机外部目录。
  const row = db.prepare(
    'SELECT name, description, triggers_json, body, files_json FROM skill WHERE id = ? AND (user_id = ? OR user_id = ?) LIMIT 1',
  ).get(skillId, userId, 'guest') as
    | { name: string; description: string | null; triggers_json: string | null; body: string | null; files_json: string | null }
    | undefined;
  if (!row) return null;
  let triggers: string[] = [];
  try {
    const parsed = JSON.parse(String(row.triggers_json || '[]'));
    if (Array.isArray(parsed)) triggers = parsed.map(String).map((t) => t.trim()).filter(Boolean);
  } catch { /* 非法 JSON 当作无触发词，不影响分发 */ }
  return {
    name: str(row.name, 200),
    description: str(row.description || '', 800),
    triggers,
    body: String(row.body || ''),
    files: parseSkillFiles(row.files_json) as SkillFileEntry[],
  };
}

function writeFileEnsured(abs: string, content: string): void {
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf-8');
}

function upsertRow(input: {
  userId: string; skillId: string; targetId: string; absPath: string;
  fileHash: string; status: string; error?: string; blockKey?: string;
}): void {
  const now = Date.now();
  const existed = db.prepare(
    'SELECT id FROM skill_distribution WHERE user_id = ? AND skill_id = ? AND target_id = ? AND abs_path = ?',
  ).get(input.userId, input.skillId, input.targetId, input.absPath) as { id: string } | undefined;
  const err = str(input.error || '', 500) || null;
  if (existed) {
    db.prepare('UPDATE skill_distribution SET content_hash = ?, status = ?, last_error = ?, block_key = COALESCE(?, block_key), updated_at = ? WHERE id = ?')
      .run(input.fileHash, input.status, err, input.blockKey || null, now, existed.id);
    return;
  }
  db.prepare(
    'INSERT INTO skill_distribution (id, user_id, skill_id, target_id, abs_path, block_key, mode, content_hash, status, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uuid(), input.userId, input.skillId, input.targetId, input.absPath, input.blockKey || null, 'copy', input.fileHash, input.status, err, now, now);
}

const severity = { written: 3, error: 2, conflict: 1, unchanged: 0 } as const;

/** 聚合一个目标下多个文件的状态（写 > 错 > 冲突 > 未变） */
function worstStatus(list: Array<keyof typeof severity>): keyof typeof severity {
  return list.reduce((acc, s) => (severity[s] > severity[acc] ? s : acc), 'unchanged' as keyof typeof severity);
}

/** rel 安全性：禁绝对路径 / 盘符 / ..（防 adapter 实现漂移后越出授权根） */
function isSafeRel(rel: string): boolean {
  if (!rel) return false;
  const norm = rel.replace(/\\/g, '/');
  if (norm.startsWith('/')) return false;
  return !norm.split('/').some((seg) => seg === '..' || seg === '' || /^[a-zA-Z]:$/.test(seg));
}

/** AGENTS.md 这类「共享单文件」目标：只维护自己那对哨兵之间的内容 */
function distributeBlockTarget(
  adapter: SkillTargetAdapter,
  ctx: { userId: string; skillId: string; render: SkillRenderInput; root: string; entry: { rel: string; content: string } },
): DistributeItem {
  const abs = path.join(ctx.root, ...ctx.entry.rel.split('/'));
  const block = ctx.entry.content;
  // ★ 哨兵名必须是「技能目录名」，不是文件名 —— 所有技能都写同一个 AGENTS.md，
  //   用文件名会让所有技能共用一对哨兵（互相覆盖）。
  const name = skillDirName(ctx.render.name);
  const fileHash = sha256(block);
  const rowBase = { userId: ctx.userId, skillId: ctx.skillId, targetId: adapter.id, absPath: abs, blockKey: name };
  const report = (status: DistributeItem['status'], message?: string): DistributeItem => ({
    targetId: adapter.id, path: abs, status, message,
  });
  if (!existsSync(abs)) {
    try {
      writeFileEnsured(abs, block);
      upsertRow({ ...rowBase, fileHash, status: 'synced' });
      return report('written', '已创建文件并写入本技能段落');
    } catch (e: any) {
      return report('error', e?.message || String(e));
    }
  }
  let original = '';
  try { original = readFileSync(abs, 'utf-8'); } catch (e: any) { return report('error', e?.message || String(e)); }
  const { next, changed, appended } = upsertAgentsBlockText(original, name, block);
  if (!changed) {
    upsertRow({ ...rowBase, fileHash, status: 'synced' });
    return report('unchanged');
  }
  // 首次介入这个文件 ⇒ 先留一份备份（只留一份，不滚雪球）
  if (appended && !original.includes('yanzhi:skill:begin')) {
    try {
      const bak = `${abs}.yan-zhi.bak`;
      if (!existsSync(bak)) writeFileEnsured(bak, original);
    } catch (e: any) {
      logger.warn(`AGENTS.md 备份失败：${e?.message || e}`);
    }
  }
  try {
    writeFileEnsured(abs, next);
    upsertRow({ ...rowBase, fileHash, status: 'synced' });
    return report('written', appended ? '已追加到文件末尾（原文件已备份）' : '已更新本技能那一段');
  } catch (e: any) {
    return report('error', e?.message || String(e));
  }
}

export async function distributeSkill(
  userId: string,
  input: { skillId: string; targetIds: string[] },
): Promise<{ ok: boolean; items: DistributeItem[]; error?: string }> {
  if (isHostedNetworkProfile()) {
    return { ok: false, items: [], error: '网络版不允许写入本机外部目录（请使用绑定的本机执行端）' };
  }
  const settings = getDistributionSettings(userId);
  if (!settings.enabled) {
    return { ok: false, items: [], error: '分发功能未开启（设置 → 分发到编辑器）' };
  }
  const skillId = str(input.skillId, 120);
  if (!skillId) return { ok: false, items: [], error: '缺少 skillId' };
  const render = loadSkillForDistribution(userId, skillId);
  if (!render) return { ok: false, items: [], error: 'Skill 不存在或不属于当前用户' };
  if (!String(render.body || '').trim() && !render.files.length) {
    return { ok: false, items: [], error: '该 Skill 正文为空，没有可分发内容' };
  }

  const ctx = targetContext(userId);
  const targetIds = Array.from(new Set((input.targetIds || []).map((t) => str(t, 60)).filter(Boolean)));
  if (!targetIds.length) return { ok: false, items: [], error: '未选择分发目标' };

  const items: DistributeItem[] = [];
  for (const targetId of targetIds) {
    const adapter = getTargetAdapter(targetId);
    if (!adapter) { items.push({ targetId, path: '', status: 'error', message: '未知的分发目标' }); continue; }

    let root = '';
    try { root = adapter.rootDir(ctx) || ''; } catch { root = ''; }
    if (!root) {
      items.push({ targetId, path: '', status: 'error', message: adapter.scope === 'project' ? '当前没有可用工作目录（项目级目标需要本机工作目录）' : '无法解析目标目录' });
      continue;
    }
    const granted = settings.grantedTargets.find((g) => g.id === targetId);
    if (!granted) { items.push({ targetId, path: root, status: 'error', message: '该目标尚未授权，请在弹窗里点「允许」' }); continue; }
    if (normalizeForCompare(granted.root) !== normalizeForCompare(root)) {
      items.push({ targetId, path: root, status: 'error', message: `目标目录已变更（授权时为 ${granted.root}），请重新授权` });
      continue;
    }

    let entries: Array<{ rel: string; content: string }>;
    try { entries = adapter.layout(render, ctx); } catch (e: any) {
      items.push({ targetId, path: root, status: 'error', message: e?.message || String(e) });
      continue;
    }
    entries = entries.filter((e) => e && typeof e.content === 'string');
    if (!entries.length) { items.push({ targetId, path: root, status: 'error', message: '该技能在此目标下没有可写内容' }); continue; }
    const unsafe = entries.find((e) => !isSafeRel(e.rel));
    if (unsafe) { items.push({ targetId, path: root, status: 'error', message: `目标相对路径不合法：${unsafe.rel}` }); continue; }
    const outOfRoot = entries.find((e) => !isWithinRoot(path.join(root, ...e.rel.split('/')), root));
    if (outOfRoot) { items.push({ targetId, path: root, status: 'error', message: '落点越出授权根目录' }); continue; }

    if (adapter.id === 'agents-block') {
      items.push(distributeBlockTarget(adapter, { userId, skillId, render, root, entry: entries[0] }));
      continue;
    }

    const prevRows = listDistributions(userId, skillId).filter((r) => r.target_id === targetId);
    const perFile: Array<keyof typeof severity> = [];
    const messages: string[] = [];
    let firstAbs = '';
    let failed = false;
    for (const entry of entries) {
      const abs = path.join(root, ...entry.rel.split('/'));
      if (!firstAbs) firstAbs = abs;
      const fileHash = sha256(entry.content);
      const owned = prevRows.some((r) => normalizeForCompare(r.abs_path) === normalizeForCompare(abs));
      if (existsSync(abs) && statSync(abs).isDirectory()) {
        upsertRow({ userId, skillId, targetId, absPath: abs, fileHash, status: 'error', error: '目标路径是目录' });
        perFile.push('error'); messages.push(`${entry.rel} 是目录`); failed = true; break;
      }
      const disk = existsSync(abs) ? readFileSync(abs, 'utf-8') : null;
      if (disk === null) {
        try {
          writeFileEnsured(abs, entry.content);
          upsertRow({ userId, skillId, targetId, absPath: abs, fileHash, status: 'synced' });
          perFile.push('written');
        } catch (e: any) {
          perFile.push('error'); messages.push(`${entry.rel}: ${e?.message || e}`); failed = true; break;
        }
        continue;
      }
      // 内容一致（含仅行尾差异）⇒ 幂等跳过，不写盘、不刷新 mtime
      if (disk === entry.content || normalizeForHash(disk) === normalizeForHash(entry.content)) {
        upsertRow({ userId, skillId, targetId, absPath: abs, fileHash: sha256(disk), status: 'synced' });
        perFile.push('unchanged');
        continue;
      }
      if (owned) {
        // 我们写过它 ⇒ DB 更新后的正常刷新（覆盖自己写的东西）
        try {
          writeFileEnsured(abs, entry.content);
          upsertRow({ userId, skillId, targetId, absPath: abs, fileHash, status: 'synced' });
          perFile.push('written');
        } catch (e: any) {
          perFile.push('error'); messages.push(`${entry.rel}: ${e?.message || e}`); failed = true; break;
        }
        continue;
      }
      // 从没写过它、磁盘内容又不同 ⇒ 是用户或别的工具的文件 ⇒ 绝不覆盖
      upsertRow({ userId, skillId, targetId, absPath: abs, fileHash, status: 'conflict', error: '已存在同名文件且内容不同，未覆盖' });
      perFile.push('conflict'); messages.push(`${entry.rel} 已存在且内容不同，未覆盖`);
      failed = true;
      break;
    }
    const status = worstStatus(perFile.length ? perFile : ['unchanged']);
    items.push({
      targetId,
      path: firstAbs || root,
      status: failed ? status : (perFile.includes('written') ? 'written' : 'unchanged'),
      message: messages.join('；') || undefined,
    });
  }

  return { ok: items.every((i) => i.status !== 'error'), items };
}

export async function revokeDistribution(
  userId: string,
  input: { skillId: string; targetIds?: string[] },
): Promise<{ ok: boolean; items: DistributeItem[] }> {
  const skillId = str(input.skillId, 120);
  const wanted = Array.from(new Set((input.targetIds || []).map((t) => str(t, 60)).filter(Boolean)));
  const rows = listDistributions(userId, skillId).filter((r) => !wanted.length || wanted.includes(r.target_id));
  const items: DistributeItem[] = [];
  for (const row of rows) {
    const adapter = getTargetAdapter(row.target_id);
    if (!adapter) { items.push({ targetId: row.target_id, path: row.abs_path, status: 'error', message: '未知目标' }); continue; }
    const done = (status: DistributeItem['status'], message?: string) => items.push({ targetId: row.target_id, path: row.abs_path, status, message });
    try {
      if (row.target_id === 'agents-block') {
        if (!existsSync(row.abs_path)) {
          db.prepare('DELETE FROM skill_distribution WHERE id = ?').run(row.id);
          done('unchanged', '文件已不存在'); continue;
        }
        // ★ 靠入库时记录的 block_key 精确摘除；缺失（首版前的旧行）就跳过改写，
        //   绝不猜名字 —— 猜错会把别的技能段落留在用户文件里或误删。
        if (!row.block_key) {
          db.prepare('DELETE FROM skill_distribution WHERE id = ?').run(row.id);
          done('conflict', '缺少段落标识，未自动改写文件，请手动检查 AGENTS.md'); continue;
        }
        const original = readFileSync(row.abs_path, 'utf-8');
        const { next, changed } = removeAgentsBlock(original, row.block_key);
        if (changed) writeFileSync(row.abs_path, next, 'utf-8');
        db.prepare('DELETE FROM skill_distribution WHERE id = ?').run(row.id);
        done('written', changed ? '已摘除本技能那一段' : '未找到本技能的哨兵块，文件未改动');
        continue;
      }
      if (!existsSync(row.abs_path)) {
        db.prepare('DELETE FROM skill_distribution WHERE id = ?').run(row.id);
        done('unchanged', '文件已不存在'); continue;
      }
      const disk = readFileSync(row.abs_path, 'utf-8');
      // ★ 哈希不符 = 用户改过 ⇒ 保留文件，只在 UI 报出来（撤销不是「我说了算地删」）
      if (row.content_hash && sha256(disk) !== row.content_hash) {
        done('conflict', '文件已被修改，保留不删'); continue;
      }
      unlinkSync(row.abs_path);
      db.prepare('DELETE FROM skill_distribution WHERE id = ?').run(row.id);
      done('written', '已删除');
    } catch (e: any) {
      done('error', e?.message || String(e));
    }
  }
  return { ok: items.every((i) => i.status !== 'error'), items };
}

/** 供 UI 预览「将要写成什么样」（只算不写） */
export function previewDistribution(userId: string, skillId: string, targetId: string): Array<{ rel: string; content: string }> {
  const render = loadSkillForDistribution(userId, skillId);
  const adapter = getTargetAdapter(targetId);
  if (!render || !adapter) return [];
  try {
    return adapter.layout(render, targetContext(userId));
  } catch {
    return [];
  }
}
