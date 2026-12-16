import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../src/db.js';
import {
  applySelfEvolutionProposal,
  createSelfEvolutionProposal,
  getSelfEvolutionProposal,
  prepareSelfEvolutionProposal,
  rejectSelfEvolutionProposal,
  verifySelfEvolutionProposal,
} from '../src/services/self-evolution.js';
import { cleanupWorkcell } from '../src/services/workcell-manager.js';

const USER_ID = 'u_self_evolution_flow';
let repoRoot = '';
let workcellRoot = '';
let previousSource = '';
let previousWorkcellRoot = '';
let gitReady = false;
let createdProposalId = '';

function git(args: string[], cwd: string) {
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
}

beforeAll(() => {
  previousSource = process.env.YZ_SELF_EVOLUTION_SOURCE || '';
  previousWorkcellRoot = process.env.YANZHI_WORKCELL_ROOT || '';
  repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-self-evo-repo-'));
  workcellRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-self-evo-wc-'));
  fs.mkdirSync(path.join(repoRoot, 'packages', 'ui', 'src'), { recursive: true });
  fs.mkdirSync(path.join(repoRoot, 'apps', 'server', 'src'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'packages', 'ui', 'src', 'TestButton.vue'), [
    '<template>',
    '  <button data-yz-id="test-button">保存</button>',
    '</template>',
  ].join('\n'));
  fs.writeFileSync(path.join(repoRoot, 'README.md'), '# before\n');
  try {
    git(['init', '-b', 'main'], repoRoot);
    git(['config', 'user.email', 'test@example.com'], repoRoot);
    git(['config', 'user.name', 'test'], repoRoot);
    git(['add', '.'], repoRoot);
    git(['commit', '-m', 'init'], repoRoot);
    gitReady = true;
  } catch {
    gitReady = false;
  }
  process.env.YZ_SELF_EVOLUTION_SOURCE = repoRoot;
  process.env.YANZHI_WORKCELL_ROOT = workcellRoot;
  db.prepare(
    'INSERT OR REPLACE INTO user (id, username, email, password_hash, created_at) VALUES (?, ?, NULL, ?, ?)',
  ).run(USER_ID, 'self_evolution_flow_test', 'x', Date.now());
});

afterAll(async () => {
  if (createdProposalId) {
    try {
      const proposal = getSelfEvolutionProposal(USER_ID, createdProposalId);
      if (proposal.workcellId) {
        await cleanupWorkcell(proposal.workcellId, { force: true }).catch(() => {});
      }
    } catch { /* ignore */ }
  }
  try { db.prepare('DELETE FROM self_evolution_proposal WHERE user_id = ?').run(USER_ID); } catch { /* ignore */ }
  try { db.prepare('DELETE FROM conversation WHERE user_id = ?').run(USER_ID); } catch { /* ignore */ }
  try { db.prepare('DELETE FROM space WHERE user_id = ?').run(USER_ID); } catch { /* ignore */ }
  try { db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID); } catch { /* ignore */ }
  if (previousSource) process.env.YZ_SELF_EVOLUTION_SOURCE = previousSource;
  else delete process.env.YZ_SELF_EVOLUTION_SOURCE;
  if (previousWorkcellRoot) process.env.YANZHI_WORKCELL_ROOT = previousWorkcellRoot;
  else delete process.env.YANZHI_WORKCELL_ROOT;
  try { fs.rmSync(repoRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(workcellRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('自进化闭环', () => {
  it('圈选需求生成提案，准备隔离 Workcell 和开发会话，放弃后清理', async () => {
    if (!gitReady) return;
    const proposal = createSelfEvolutionProposal({
      userId: USER_ID,
      requirement: '把保存按钮改得更紧凑',
      snapshot: {
        page: { path: '/chat' },
        element: {
          tag: 'button',
          text: '保存',
          attributes: { 'data-yz-id': 'test-button' },
        },
      },
    });
    createdProposalId = proposal.id;
    expect(proposal.status).toBe('draft');
    expect(proposal.candidates[0]?.file).toBe('packages/ui/src/TestButton.vue');

    const prepared = await prepareSelfEvolutionProposal(USER_ID, proposal.id);
    expect(prepared.proposal.status).toBe('in_progress');
    expect(prepared.workcell.status).toBe('running');
    expect(fs.existsSync(prepared.workcell.worktree_path)).toBe(true);
    expect(prepared.conversation.mode).toBe('dev');
    expect(prepared.space.dirPath).toBe(prepared.workcell.worktree_path);
    expect(prepared.prompt).toContain('把保存按钮改得更紧凑');

    const rejected = await rejectSelfEvolutionProposal(USER_ID, proposal.id, true);
    expect(rejected.proposal.status).toBe('rejected');
    expect(rejected.cleanup?.removed).toBe(true);
  });

  it('验证通过后人工应用补丁到源码目录', async () => {
    if (!gitReady) return;
    const proposal = createSelfEvolutionProposal({
      userId: USER_ID,
      requirement: '更新隔离区说明',
      snapshot: {
        page: { path: '/settings' },
        element: { tag: 'div', text: '设置', attributes: { 'data-yz-id': 'settings-root' } },
      },
    });
    const prepared = await prepareSelfEvolutionProposal(USER_ID, proposal.id);
    fs.writeFileSync(path.join(prepared.workcell.worktree_path, 'README.md'), '# after\n');

    const verified = await verifySelfEvolutionProposal(USER_ID, proposal.id);
    expect(verified.verification.ok).toBe(true);
    expect(verified.proposal.status).toBe('ready_to_apply');
    expect(verified.workcell.status).toBe('review_pending');

    const applied = await applySelfEvolutionProposal(USER_ID, proposal.id);
    expect(applied.applied).toBe(true);
    expect(applied.proposal.status).toBe('applied');
    expect(fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8').trim()).toBe('# after');
    await cleanupWorkcell(prepared.workcell.id, { force: true });
  });
});
