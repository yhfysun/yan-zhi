import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import {
  locateSelfEvolutionSources,
  resolveSelfEvolutionSourceRoot,
  type SelfEvolutionSnapshot,
  type SourceCandidate,
} from './self-evolution-locator.js';
import type { WorkcellStatus } from './workcell-core.js';
import {
  cleanupWorkcell,
  createWorkcell,
  getWorkcell,
  getWorkcellDiff,
  updateWorkcellStatus,
  type WorkcellRow,
} from './workcell-manager.js';

const execFileAsync = promisify(execFile);

export type SelfEvolutionProposalStatus =
  | 'draft'
  | 'preparing'
  | 'in_progress'
  | 'verifying'
  | 'ready_to_apply'
  | 'verification_failed'
  | 'applied'
  | 'rejected'
  | 'failed';

export interface SelfEvolutionProposal {
  id: string;
  userId: string;
  kind: string;
  status: SelfEvolutionProposalStatus;
  title: string;
  requirement: string;
  sourceRoot: string;
  snapshot: SelfEvolutionSnapshot;
  candidates: SourceCandidate[];
  prompt: string;
  workcellId: string | null;
  spaceId: string | null;
  conversationId: string | null;
  taskId: string | null;
  verification: Record<string, unknown>;
  diffText: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PreparedSelfEvolution {
  proposal: SelfEvolutionProposal;
  workcell: WorkcellRow;
  conversation: Record<string, unknown>;
  space: Record<string, unknown>;
  prompt: string;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function mapProposal(row: any): SelfEvolutionProposal {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind: String(row.kind || 'ui'),
    status: String(row.status || 'draft') as SelfEvolutionProposalStatus,
    title: String(row.title || ''),
    requirement: String(row.requirement || ''),
    sourceRoot: String(row.source_root || ''),
    snapshot: parseJson(row.snapshot_json, {}),
    candidates: parseJson(row.candidates_json, []),
    prompt: String(row.prompt || ''),
    workcellId: row.workcell_id || null,
    spaceId: row.space_id || null,
    conversationId: row.conversation_id || null,
    taskId: row.task_id || null,
    verification: parseJson(row.verification_json, {}),
    diffText: row.diff_text || null,
    error: row.error || null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function getProposalRow(id: string, userId: string): any {
  const row = db.prepare(
    'SELECT * FROM self_evolution_proposal WHERE id = ? AND user_id = ?',
  ).get(id, userId);
  if (!row) throw new Error('自进化提案不存在或无权访问');
  return row;
}

function cleanRequirement(raw: unknown): string {
  const text = String(raw || '').trim().slice(0, 6000);
  if (!text) throw new Error('修改要求不能为空');
  return text;
}

function compact(value: unknown, max = 160): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function buildPrompt(input: {
  snapshot: SelfEvolutionSnapshot;
  candidates: SourceCandidate[];
  requirement: string;
  sourceRoot: string;
}): string {
  const el = input.snapshot.element || {};
  const page = input.snapshot.page || {};
  const attrs = el.attributes || {};
  const attrLines = Object.entries(attrs)
    .map(([key, value]) => `- ${key}: ${compact(value)}`)
    .join('\n') || '- （无稳定属性）';
  const candidateLines = input.candidates.length
    ? input.candidates.map((candidate, index) =>
        `${index + 1}. ${candidate.file}:${candidate.line}（${candidate.confidence}，${candidate.score}）\n   ${candidate.preview}`)
        .join('\n')
    : '（自动定位未命中；请用 code_search / code_graph 继续定位）';
  return [
    '请直接修改言智应用自身，完成下面的圈选界面改进任务。',
    '',
    '## 用户要求',
    input.requirement,
    '',
    '## 页面现场',
    `- 源码根目录：${input.sourceRoot}`,
    `- 路由：${compact(page.path, 500) || '/'}`,
    `- 页面标题：${compact(page.title, 120) || '（无）'}`,
    `- 视口：${Number(page.viewport?.width) || 0}×${Number(page.viewport?.height) || 0} / ${compact(page.theme || '')}`,
    `- 元素：<${compact(el.tag || 'element')}> ${compact(el.text || '')}`,
    `- 选择器：${compact(el.selector, 400) || '（无）'}`,
    '',
    '## 元素属性',
    attrLines,
    '',
    '## 源码定位候选',
    candidateLines,
    '',
    '## 执行要求',
    '1. 先读取候选文件确认真正组件与行号，不要只凭视觉位置猜。',
    '2. 只改本次需求相关代码，保持现有 Vue 架构、组件边界和样式体系。',
    '3. 修改后运行对应类型检查或定向测试，并修复由本次改动引入的问题。',
    '4. 不要提交、推送或部署；改动留在当前隔离 worktree，由用户验证后决定是否应用。',
  ].join('\n');
}

export function listSelfEvolutionProposals(userId: string, limit = 50): SelfEvolutionProposal[] {
  const rows = db.prepare(
    'SELECT * FROM self_evolution_proposal WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?',
  ).all(userId, Math.min(Math.max(Number(limit) || 50, 1), 200));
  return (rows as any[]).map(mapProposal);
}

export function getSelfEvolutionProposal(userId: string, id: string): SelfEvolutionProposal {
  return mapProposal(getProposalRow(id, userId));
}

export function createSelfEvolutionProposal(input: {
  userId: string;
  requirement: string;
  snapshot?: SelfEvolutionSnapshot;
  kind?: string;
  title?: string;
  locateNow?: boolean;
}): SelfEvolutionProposal {
  const requirement = cleanRequirement(input.requirement);
  const sourceRoot = resolveSelfEvolutionSourceRoot();
  if (!sourceRoot) throw new Error('当前运行环境没有可用的言智源码目录');
  const snapshot = input.snapshot && typeof input.snapshot === 'object' ? input.snapshot : {};
  const located = input.locateNow === false
    ? { candidates: [] as SourceCandidate[] }
    : locateSelfEvolutionSources({ repoRoot: sourceRoot, snapshot });
  const prompt = buildPrompt({
    snapshot,
    candidates: located.candidates,
    requirement,
    sourceRoot,
  });
  const id = `se_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  const title = cleanTitle(input.title || requirement);
  db.prepare(
    `INSERT INTO self_evolution_proposal
      (id, user_id, kind, status, title, requirement, source_root, snapshot_json, candidates_json,
       prompt, verification_json, created_at, updated_at)
     VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
  ).run(
    id,
    input.userId,
    String(input.kind || 'ui').slice(0, 30),
    title,
    requirement,
    sourceRoot,
    JSON.stringify(snapshot),
    JSON.stringify(located.candidates),
    prompt,
    now,
    now,
  );
  return getSelfEvolutionProposal(input.userId, id);
}

function cleanTitle(text: string): string {
  return String(text || '界面改进').replace(/\s+/g, ' ').trim().slice(0, 60) || '界面改进';
}

function linkDependency(sourceRoot: string, worktreePath: string, rel: string): void {
  const source = path.join(sourceRoot, rel);
  const target = path.join(worktreePath, rel);
  try {
    if (!fs.existsSync(source) || fs.existsSync(target)) return;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    // 依赖链接只是让 worktree 能跑类型检查；链接失败不阻断用户继续审阅代码。
  }
}

function linkWorktreeDependencies(sourceRoot: string, worktreePath: string): void {
  for (const rel of [
    'node_modules',
    'apps/server/node_modules',
    'apps/desktop/node_modules',
    'apps/web/node_modules',
    'packages/ui/node_modules',
    'packages/core/node_modules',
    'packages/shared/node_modules',
  ]) {
    linkDependency(sourceRoot, worktreePath, rel);
  }
}

function ensureSpaceForWorktree(userId: string, proposal: SelfEvolutionProposal, worktreePath: string): any {
  const existing = db.prepare(
    'SELECT * FROM space WHERE user_id = ? AND dir_path = ?',
  ).get(userId, worktreePath) as any;
  if (existing) return existing;
  const id = `sp_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO space (id, user_id, name, dir_path, description, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    `自迭代-${proposal.id.slice(-6)}`,
    worktreePath,
    `自进化提案 ${proposal.id} 的隔离工作区`,
    0,
    now,
    now,
  );
  try {
    db.prepare('UPDATE space SET modes_json = ? WHERE id = ?').run(JSON.stringify(['dev']), id);
  } catch { /* 旧库无 modes_json 时由启动迁移补 */ }
  return db.prepare('SELECT * FROM space WHERE id = ?').get(id);
}

function ensureConversationForProposal(
  userId: string,
  proposal: SelfEvolutionProposal,
  spaceId: string,
): any {
  if (proposal.conversationId) {
    const existing = db.prepare(
      'SELECT * FROM conversation WHERE id = ? AND user_id = ?',
    ).get(proposal.conversationId, userId) as any;
    if (existing) return existing;
  }
  const devAgent = db.prepare(
    "SELECT id FROM agent WHERE id = 'a_builtin_code_agent' AND (user_id = ? OR is_public = 1)",
  ).get(userId) as { id?: string } | undefined;
  const fallback = db.prepare(
    "SELECT id FROM agent WHERE id = 'a_default_assistant' AND (user_id = ? OR is_public = 1)",
  ).get(userId) as { id?: string } | undefined;
  const id = `conv_se_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  const title = `自迭代：${proposal.title || proposal.requirement.slice(0, 36)}`;
  db.prepare(
    `INSERT INTO conversation
      (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json,
       pinned, permission_mode, mode, modes_json, task_type, title_source, source, source_meta_json,
       ops_connection_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?, '[]', '[]', 0, 'default', 'dev', ?, NULL, 'auto', NULL, ?, NULL, ?, ?)`,
  ).run(
    id,
    userId,
    title,
    devAgent?.id || fallback?.id || null,
    spaceId,
    JSON.stringify(['dev']),
    JSON.stringify({ selfEvolutionProposalId: proposal.id }),
    now,
    now,
  );
  return db.prepare('SELECT * FROM conversation WHERE id = ?').get(id);
}

function advanceWorkcell(id: string, target: WorkcellStatus): WorkcellRow {
  let current = getWorkcell(id);
  if (!current) throw new Error('Workcell 不存在');
  if (current.status === target) return current;
  const order: WorkcellStatus[] = ['requested', 'creating', 'ready', 'running', 'verifying', 'review_pending', 'merge_pending', 'merged'];
  const currentIndex = order.indexOf(current.status);
  const targetIndex = order.indexOf(target);
  if (currentIndex < 0 || targetIndex < currentIndex) {
    throw new Error(`Workcell 状态无法从 ${current.status} 推进到 ${target}`);
  }
  for (const step of order.slice(currentIndex + 1, targetIndex + 1)) {
    current = updateWorkcellStatus(id, step);
  }
  if (current.status !== target) {
    throw new Error(`Workcell 状态无法从 ${current.status} 推进到 ${target}`);
  }
  return current;
}

export async function prepareSelfEvolutionProposal(
  userId: string,
  id: string,
): Promise<PreparedSelfEvolution> {
  let proposal = getSelfEvolutionProposal(userId, id);
  if (proposal.status === 'applied' || proposal.status === 'rejected') {
    throw new Error(`提案已经是 ${proposal.status} 状态，不能重新准备`);
  }
  if (!proposal.sourceRoot) {
    throw new Error('提案缺少源码目录');
  }
  let workcell = proposal.workcellId ? getWorkcell(proposal.workcellId) : null;
  if (!workcell) {
    db.prepare("UPDATE self_evolution_proposal SET status = 'preparing', updated_at = ? WHERE id = ?")
      .run(Date.now(), id);
    try {
      workcell = await createWorkcell({
        repoRoot: proposal.sourceRoot,
        userId,
        executorAgentId: 'a_builtin_code_agent',
        verificationPlan: {
          kind: 'self-evolution',
          proposalId: proposal.id,
          changedFilesRequired: true,
          autoMerge: false,
        },
      });
      linkWorktreeDependencies(proposal.sourceRoot, workcell.worktree_path);
      workcell = advanceWorkcell(workcell.id, 'running');
    } catch (error) {
      db.prepare("UPDATE self_evolution_proposal SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
        .run(String((error as Error)?.message || error), Date.now(), id);
      throw error;
    }
  } else if (workcell.status === 'ready') {
    workcell = advanceWorkcell(workcell.id, 'running');
  }

  const space = ensureSpaceForWorktree(userId, proposal, workcell.worktree_path);
  const conversation = ensureConversationForProposal(userId, proposal, String(space.id));
  db.prepare(
    `UPDATE self_evolution_proposal
        SET workcell_id = ?, space_id = ?, conversation_id = ?, status = 'in_progress',
            error = NULL, updated_at = ?
      WHERE id = ?`,
  ).run(workcell.id, space.id, conversation.id, Date.now(), id);
  proposal = getSelfEvolutionProposal(userId, id);
  return {
    proposal,
    workcell,
    conversation: {
      id: String(conversation.id),
      title: String(conversation.title || ''),
      spaceId: String(space.id),
      mode: 'dev',
    },
    space: {
      id: String(space.id),
      name: String(space.name || ''),
      dirPath: String(space.dir_path || ''),
    },
    prompt: proposal.prompt,
  };
}

async function runGit(repo: string, args: string[], timeout = 120_000): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', repo, ...args], {
      timeout,
      maxBuffer: 12 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    });
    return { ok: true, output: `${stdout || ''}${stderr || ''}`.trim() };
  } catch (error: any) {
    return {
      ok: false,
      output: `${error?.stdout || ''}${error?.stderr || error?.message || ''}`.trim(),
    };
  }
}

function runGitWithInput(repo: string, args: string[], input: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn('git', ['-C', repo, ...args], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => child.kill(), 120_000);
    child.stdout.on('data', (chunk) => { output += String(chunk); });
    child.stderr.on('data', (chunk) => { output += String(chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output: output.trim() });
    });
    child.stdin.end(input, 'utf8');
  });
}

function runCommand(
  cwd: string,
  command: string,
  args: string[],
  timeout = 240_000,
): Promise<{ command: string; ok: boolean; exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const executable = process.platform === 'win32' && command === 'pnpm' ? 'pnpm.cmd' : command;
    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const push = (chunk: unknown) => {
      output += String(chunk);
      if (output.length > 120_000) output = output.slice(-120_000);
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ command: `${command} ${args.join(' ')}`, ok: false, exitCode: -1, output: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        command: `${command} ${args.join(' ')}`,
        ok: code === 0,
        exitCode: code ?? -1,
        output: output.trim().slice(-20_000),
      });
    });
  });
}

export async function verifySelfEvolutionProposal(
  userId: string,
  id: string,
): Promise<{ proposal: SelfEvolutionProposal; workcell: WorkcellRow; verification: Record<string, unknown> }> {
  const proposal = getSelfEvolutionProposal(userId, id);
  if (!proposal.workcellId) throw new Error('请先准备隔离工作区并执行修改');
  let workcell = getWorkcell(proposal.workcellId);
  if (!workcell) throw new Error('Workcell 不存在');
  workcell = advanceWorkcell(workcell.id, 'verifying');
  db.prepare("UPDATE self_evolution_proposal SET status = 'verifying', updated_at = ? WHERE id = ?")
    .run(Date.now(), id);

  const base = workcell.base_revision || 'HEAD';
  const diffCheck = await runGit(workcell.worktree_path, ['diff', '--check', base]);
  const names = await runGit(workcell.worktree_path, ['diff', '--name-only', base]);
  const stat = await runGit(workcell.worktree_path, ['diff', '--stat', base]);
  const diff = await getWorkcellDiff(workcell.id);
  const changedFiles = names.ok ? names.output.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [];
  const commands: Array<{ command: string; ok: boolean; exitCode: number; output: string }> = [];

  if (changedFiles.some((file) => file.startsWith('packages/ui/') || file.startsWith('apps/web/'))) {
    commands.push(await runCommand(workcell.worktree_path, 'pnpm', [
      '--filter', '@yan-zhi/ui', 'exec', 'vue-tsc', '--noEmit', '--pretty', 'false',
    ]));
  }
  if (changedFiles.some((file) => file.startsWith('apps/server/') || file.startsWith('packages/core/') || file.startsWith('packages/shared/'))) {
    commands.push(await runCommand(workcell.worktree_path, 'pnpm', [
      '--filter', '@yan-zhi/server', 'exec', 'tsc', '--noEmit',
    ]));
  }

  const latestTask = proposal.conversationId
    ? db.prepare(
        'SELECT id, status, step, error FROM llm_task WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1',
      ).get(proposal.conversationId)
    : null;
  const ok = !!diff.trim() && diffCheck.ok && commands.every((item) => item.ok);
  const verification = {
    checkedAt: Date.now(),
    ok,
    changedFiles,
    diffStat: stat.output,
    diffCheck: { ok: diffCheck.ok, output: diffCheck.output.slice(-4000) },
    commands,
    latestTask: latestTask || null,
  };

  if (ok) {
    workcell = advanceWorkcell(workcell.id, 'review_pending');
  }
  db.prepare(
    `UPDATE self_evolution_proposal
        SET status = ?, verification_json = ?, diff_text = ?, error = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    ok ? 'ready_to_apply' : 'verification_failed',
    JSON.stringify(verification),
    diff,
    ok ? null : (!diff.trim() ? '没有检测到改动' : '验证未通过'),
    Date.now(),
    id,
  );
  return {
    proposal: getSelfEvolutionProposal(userId, id),
    workcell: getWorkcell(workcell.id)!,
    verification,
  };
}

export async function applySelfEvolutionProposal(
  userId: string,
  id: string,
): Promise<{ proposal: SelfEvolutionProposal; workcell: WorkcellRow; applied: boolean }> {
  const proposal = getSelfEvolutionProposal(userId, id);
  if (proposal.status !== 'ready_to_apply') {
    throw new Error('请先完成验证，确认验证通过后再应用');
  }
  if (!proposal.workcellId) throw new Error('缺少 Workcell');
  let workcell = getWorkcell(proposal.workcellId);
  if (!workcell) throw new Error('Workcell 不存在');
  const diff = await getWorkcellDiff(workcell.id);
  if (!diff.trim()) throw new Error('没有可应用的改动');
  const check = await runGitWithInput(workcell.repo_root, ['apply', '--check', '--whitespace=nowarn'], diff);
  if (!check.ok) {
    throw new Error(`当前仓库无法干净应用这份补丁：${check.output.slice(-1000) || '存在冲突'}`);
  }
  const applied = await runGitWithInput(workcell.repo_root, ['apply', '--whitespace=nowarn'], diff);
  if (!applied.ok) {
    throw new Error(`应用补丁失败：${applied.output.slice(-1000)}`);
  }
  workcell = advanceWorkcell(workcell.id, 'merge_pending');
  workcell = advanceWorkcell(workcell.id, 'merged');
  db.prepare(
    "UPDATE self_evolution_proposal SET status = 'applied', diff_text = ?, error = NULL, updated_at = ? WHERE id = ?",
  ).run(diff, Date.now(), id);
  return { proposal: getSelfEvolutionProposal(userId, id), workcell, applied: true };
}

export async function rejectSelfEvolutionProposal(
  userId: string,
  id: string,
  cleanup = true,
): Promise<{ proposal: SelfEvolutionProposal; cleanup: { removed: boolean; reason?: string } | null }> {
  const proposal = getSelfEvolutionProposal(userId, id);
  let cleanupResult: { removed: boolean; reason?: string } | null = null;
  if (cleanup && proposal.workcellId) {
    cleanupResult = await cleanupWorkcell(proposal.workcellId, { force: true });
  }
  db.prepare(
    "UPDATE self_evolution_proposal SET status = 'rejected', error = ?, updated_at = ? WHERE id = ?",
  ).run(cleanupResult?.reason || null, Date.now(), id);
  return { proposal: getSelfEvolutionProposal(userId, id), cleanup: cleanupResult };
}
