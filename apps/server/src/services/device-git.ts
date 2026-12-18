/**
 * 远程壳 Git 适配器。
 *
 * 只通过 desktop-capability 的 git.run 能力执行；工作区路径由壳端 runtime
 * 用已授权根做 realpath 校验，服务端绝不会退回本机 simple-git。
 */
import { decodeTextBytes } from '@yan-zhi/shared';
import { getPlatformAdapter } from '@yan-zhi/core';
import { currentDeviceExecution } from './device-execution.js';
import { callDesktopCapability } from '../plugins/desktop-capability.js';
import { parseUnifiedDiff, selectHunks, buildPatch, describeNoHunks } from './git-hunks.js';
import {
  parseRemoteVerbose, assertRemoteName, assertRemoteUrl, type GitRemote,
} from './git-remote.js';
import {
  isAnyAbsolutePath,
  joinAnyPath,
  relativeAnyPath,
  resolveAnyPath,
} from './path-any.js';

interface GitRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function ctxOrThrow() {
  const ctx = currentDeviceExecution();
  if (!ctx?.capabilities.git) throw new Error('本机壳 Git 能力未连接或未授权工作区');
  return ctx;
}

function decodeB64(b64: unknown): string {
  if (!b64) return '';
  return decodeTextBytes(new Uint8Array(Buffer.from(String(b64), 'base64'))).text;
}

async function runGit(repo: string, args: string[], timeout = 60_000): Promise<GitRunResult> {
  const ctx = ctxOrThrow();
  const r = await callDesktopCapability('git', 'run', {
    cwd: repo,
    args,
    timeout,
  }, {
    userId: ctx.userId,
    conversationId: ctx.conversationId,
    workspaceDir: ctx.workspaceDir,
    deviceId: ctx.deviceId,
    timeoutMs: timeout + 5000,
  }) as { stdoutB64?: string; stderrB64?: string; exitCode?: number };
  return {
    stdout: decodeB64(r.stdoutB64),
    stderr: decodeB64(r.stderrB64),
    exitCode: Number.isFinite(Number(r.exitCode)) ? Number(r.exitCode) : 1,
  };
}

async function gitOut(repo: string, args: string[], timeout?: number): Promise<string> {
  const r = await runGit(repo, args, timeout);
  if (r.exitCode !== 0) throw new Error((r.stderr || r.stdout || `git ${args[0]} 失败`).trim());
  return r.stdout;
}

function checkRepoPath(repo: string, rel: string): string {
  const root = resolveAnyPath(repo);
  const full = resolveAnyPath(String(rel || ''), root);
  const relative = relativeAnyPath(root, full);
  if (relative.startsWith('..') || isAnyAbsolutePath(relative)) throw new Error('非法路径');
  return full;
}

function parseStatus(raw: string) {
  const files: Array<{ path: string; index: string; working_dir: string }> = [];
  const not_added: string[] = [];
  const created: string[] = [];
  const deleted: string[] = [];
  const modified: string[] = [];
  const conflicted: string[] = [];
  const staged: string[] = [];
  for (const line of String(raw || '').split(/\r?\n/).filter(Boolean)) {
    const x = line[0] || ' ';
    const y = line[1] || ' ';
    let p = line.slice(3).trim();
    const arrow = p.indexOf(' -> ');
    if (arrow >= 0) p = p.slice(arrow + 4);
    files.push({ path: p, index: x, working_dir: y });
    if (x === '?' && y === '?') not_added.push(p);
    if (x === 'A') created.push(p);
    if (x === 'D' || y === 'D') deleted.push(p);
    if (x === 'M' || y === 'M') modified.push(p);
    if ('DD AU UD UA DU AA UU'.includes(`${x}${y}`)) conflicted.push(p);
    if (x !== ' ' && x !== '?') staged.push(p);
  }
  return { files, not_added, created, deleted, modified, conflicted, staged };
}

function parseLog(raw: string) {
  const all = String(raw || '').split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, date, message, author_name, author_email] = line.split('\x1f');
    return { hash, date, message, refs: '', body: '', author_name, author_email };
  });
  return { all, latest: all[0] || null, total: all.length };
}

export const deviceGit = {
  async discover(dir: string): Promise<string | null> {
    const r = await runGit(dir, ['rev-parse', '--show-toplevel']).catch(() => null);
    return r && r.exitCode === 0 ? r.stdout.trim() || null : null;
  },
  async isRepo(repo: string): Promise<{ isRepo: boolean; root: string | null }> {
    const root = await this.discover(repo);
    return { isRepo: !!root, root };
  },
  async discoverAll(dir: string): Promise<Array<{ path: string; branch: string; ahead: number; behind: number }>> {
    const fs = getPlatformAdapter().fs;
    const entries = fs.listDirEntries
      ? await fs.listDirEntries(dir)
      : (await fs.readDir(dir)).map((name) => ({
        name, path: joinAnyPath(dir, name), isDir: true, isSymlink: false,
      }));
    const candidates = [
      dir,
      ...entries
        .filter((e) => e.isDir && !e.isSymlink && !e.name.startsWith('.') && e.name !== 'node_modules')
        .slice(0, 100)
        .map((e) => e.path || joinAnyPath(dir, e.name)),
    ];
    const results: Array<{ path: string; branch: string; ahead: number; behind: number }> = [];
    for (const candidate of candidates) {
      try {
        const state = await this.status(candidate);
        const ab = await this.aheadBehind(candidate, state.current || undefined);
        results.push({ path: candidate, branch: state.current || '', ahead: ab.ahead, behind: ab.behind });
      } catch { /* 不是仓库或不可访问 */ }
    }
    return results;
  },
  async initRepo(repo: string): Promise<void> {
    await gitOut(repo, ['init']);
  },
  async status(repo: string) {
    const [status, branch] = await Promise.all([
      gitOut(repo, ['status', '--porcelain=v1', '-uall']),
      runGit(repo, ['branch', '--show-current']).then((r) => r.stdout.trim()).catch(() => ''),
    ]);
    return { current: branch, ...parseStatus(status) };
  },
  async diff(repo: string, opts: { file?: string; staged?: boolean } = {}): Promise<string> {
    const args = ['diff'];
    if (opts.staged) args.push('--cached');
    if (opts.file) args.push('--', opts.file);
    return await gitOut(repo, args);
  },
  async log(repo: string, opts: { branch?: string; n?: number } = {}) {
    const n = Math.max(1, Math.min(Number(opts.n) || 50, 500));
    const args = ['log', '--format=%H%x1f%aI%x1f%s%x1f%an%x1f%ae', '-n', String(n)];
    if (opts.branch) args.unshift(opts.branch);
    return parseLog(await gitOut(repo, args));
  },
  async graph(repo: string, opts: { n?: number } = {}) {
    const n = Math.max(1, Math.min(Number(opts.n) || 50, 500));
    const raw = await gitOut(repo, [
      'log', '--format=%H%x1f%P%x1f%D%x1f%s%x1f%an%x1f%ae%x1f%aI', '-n', String(n),
    ]);
    return raw.trim().split('\n').filter(Boolean).map((line) => {
      const p = line.split('\x1f');
      return {
        hash: p[0] || '',
        parents: (p[1] || '').split(' ').filter(Boolean),
        refs: (p[2] || '').split(',').map((x) => x.trim()).filter(Boolean),
        subject: p[3] || '',
        authorName: p[4] || '',
        authorEmail: p[5] || '',
        date: p[6] || '',
      };
    });
  },
  async branches(repo: string): Promise<string[]> {
    const raw = await gitOut(repo, ['branch', '--format=%(refname:short)']);
    return raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  },
  async fileTree(repo: string, subPath = '') {
    const root = checkRepoPath(repo, subPath);
    const fs = getPlatformAdapter().fs;
    const entries = fs.listDirEntries
      ? await fs.listDirEntries(root)
      : (await fs.readDir(root)).map((name) => ({ name, path: joinAnyPath(root, name), isDir: false }));
    const statusMap = new Map<string, string>();
    try {
      const st = parseStatus(await gitOut(repo, ['status', '--porcelain=v1']));
      for (const f of st.files) statusMap.set(f.path, f.working_dir !== ' ' ? f.working_dir : f.index);
    } catch { /* 非 Git 仓库 */ }
    const nodes = [];
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.yan-zhi') continue;
      const full = e.path || joinAnyPath(root, e.name);
      const rel = relativeAnyPath(resolveAnyPath(repo), full).replace(/\\/g, '/');
      const st = fs.stat ? await fs.stat(full).catch(() => null) : null;
      nodes.push({
        name: e.name,
        path: rel,
        type: e.isDir ? 'dir' : 'file',
        gitStatus: statusMap.get(rel),
        ...(st ? { size: st.size } : {}),
      });
    }
    return nodes.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  },
  async add(repo: string, files: string[]): Promise<void> {
    await gitOut(repo, ['add', '--', ...files]);
  },
  async commit(repo: string, message: string, files?: string[]): Promise<void> {
    if (files?.length) await this.add(repo, files);
    await gitOut(repo, ['commit', '-m', message]);
  },
  async commitAmend(repo: string, message?: string): Promise<void> {
    const args = ['commit', '--amend'];
    if (message) args.push('-m', message); else args.push('--no-edit');
    await gitOut(repo, args);
  },
  async listHunks(repo: string, file: string) {
    const raw = await gitOut(repo, ['diff', '--no-color', '--no-ext-diff', '-U3', '--', file]);
    const parsed = parseUnifiedDiff(raw);
    if (!parsed.hunks.length) throw new Error(describeNoHunks(parsed));
    return {
      file,
      hunks: parsed.hunks.map((h) => ({
        id: h.id, summary: h.summary, added: h.added, removed: h.removed, header: h.header,
      })),
    };
  },
  async stageHunks(repo: string, file: string, ids: number[]) {
    const raw = await gitOut(repo, ['diff', '--no-color', '--no-ext-diff', '-U3', '--', file]);
    const parsed = parseUnifiedDiff(raw);
    if (!parsed.hunks.length) throw new Error(describeNoHunks(parsed));
    const picked = selectHunks(parsed, ids);
    const ctx = ctxOrThrow();
    const fs = getPlatformAdapter().fs;
    const dir = joinAnyPath(ctx.workspaceDir || repo, '.yan-zhi', 'tmp');
    const patchFile = joinAnyPath(dir, `git-${Date.now()}-${Math.random().toString(36).slice(2)}.patch`);
    await fs.mkdir(dir).catch(() => undefined);
    await fs.writeFile(patchFile, buildPatch(parsed, picked));
    try {
      await gitOut(repo, ['apply', '--cached', '--whitespace=nowarn', patchFile]);
    } finally {
      await fs.remove(patchFile).catch(() => undefined);
    }
    return { file, staged: picked.map((h) => h.id) };
  },
  async pull(repo: string, branch?: string): Promise<void> {
    await gitOut(repo, ['pull', 'origin', ...(branch ? [branch] : [])]);
  },
  async push(repo: string, branch?: string): Promise<void> {
    await gitOut(repo, ['push', 'origin', ...(branch ? [branch] : [])]);
  },
  async dirtyFiles(repo: string): Promise<string[]> {
    return parseStatus(await gitOut(repo, ['status', '--porcelain=v1', '-uall'])).files.map((f) => f.path);
  },
  async checkout(repo: string, branch: string, strategy: 'check' | 'normal' | 'smart' | 'force' = 'normal') {
    const dirty = await this.dirtyFiles(repo);
    if (strategy === 'check') {
      return { ok: true, conflicts: [], dirty, stashed: false, message: '预检通过' };
    }
    if (strategy === 'smart' && dirty.length) {
      await gitOut(repo, ['stash', 'push', '-u', '-m', `yan-zhi: auto stash before checkout ${branch}`]);
      await gitOut(repo, ['checkout', branch]);
      await gitOut(repo, ['stash', 'pop']).catch(() => '');
      return { ok: true, conflicts: [], dirty, stashed: true, message: `已切换并恢复本地修改：${branch}` };
    }
    await gitOut(repo, ['checkout', ...(strategy === 'force' ? ['-f'] : []), branch]);
    return { ok: true, conflicts: [], dirty, stashed: false, message: `已切换到 ${branch}` };
  },
  async restore(repo: string, files: string[]): Promise<void> {
    await gitOut(repo, ['checkout', '--', ...files]);
  },
  async numstat(repo: string) {
    const raw = await gitOut(repo, ['diff', '--numstat']);
    return raw.split(/\r?\n/).filter(Boolean).map((line) => {
      const [a, d, ...rest] = line.split('\t');
      return { path: rest.join('\t'), added: a === '-' ? 0 : Number(a) || 0, deleted: d === '-' ? 0 : Number(d) || 0 };
    });
  },
  async aheadBehind(repo: string, branch?: string) {
    const r = await runGit(repo, ['rev-list', '--left-right', '--count', `${branch || 'HEAD'}...@{upstream}`]);
    if (r.exitCode !== 0) return { ahead: 0, behind: 0 };
    const [ahead, behind] = r.stdout.trim().split(/\s+/).map(Number);
    return { ahead: ahead || 0, behind: behind || 0 };
  },
  async unstage(repo: string, files: string[]): Promise<void> {
    if (files.length) await gitOut(repo, ['reset', 'HEAD', '--', ...files]);
  },
  async ignore(repo: string, entries: string[]) {
    const wanted = Array.from(new Set(entries.map((p) => p.trim().replace(/\\/g, '/').replace(/^\/+/, '')).filter(Boolean)));
    if (!wanted.length) return { added: [], skipped: [] };
    const fs = getPlatformAdapter().fs;
    const p = checkRepoPath(repo, '.gitignore');
    let raw = '';
    try { raw = await fs.readFile(p); } catch { raw = ''; }
    const have = new Set(raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean));
    const added = wanted.filter((x) => !have.has(x));
    if (added.length) await fs.writeFile(p, `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${added.join('\n')}\n`);
    return { added, skipped: wanted.filter((x) => !added.includes(x)) };
  },
  async createBranch(repo: string, name: string): Promise<void> {
    await gitOut(repo, ['checkout', '-b', name]);
  },
  async lsTree(repo: string): Promise<Array<{ path: string; type: 'file' }>> {
    const raw = await gitOut(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).catch(() => '');
    return raw.split(/\r?\n/).filter(Boolean).map((p) => ({ path: p, type: 'file' as const }));
  },
  async readFile(repo: string, filePath: string): Promise<string> {
    return await getPlatformAdapter().fs.readFile(checkRepoPath(repo, filePath));
  },
  async show(repo: string, filePath: string, ref = 'HEAD'): Promise<string> {
    const r = await runGit(repo, ['show', `${ref}:${filePath}`]);
    return r.exitCode === 0 ? r.stdout : '';
  },
  async conflicts(repo: string): Promise<string[]> {
    return parseStatus(await gitOut(repo, ['status', '--porcelain=v1', '-uall'])).conflicted;
  },
  async conflictVersions(repo: string, filePath: string) {
    const read = async (stage: number) => {
      const r = await runGit(repo, ['show', `:${stage}:${filePath}`]);
      return r.exitCode === 0 ? r.stdout : '';
    };
    const [base, ours, theirs] = await Promise.all([read(1), read(2), read(3)]);
    return { base, ours, theirs };
  },
  async merge(repo: string, branch: string) {
    const r = await runGit(repo, ['merge', branch]);
    if (r.exitCode === 0) return { ok: true, conflicts: [], message: r.stdout.trim() || '合并完成' };
    return { ok: false, conflicts: await this.conflicts(repo).catch(() => []), message: r.stderr || r.stdout || '合并失败' };
  },
  async abortMerge(repo: string): Promise<void> { await gitOut(repo, ['merge', '--abort']); },
  async resolveConflict(repo: string, filePath: string): Promise<void> { await gitOut(repo, ['add', '--', filePath]); },
  async resolveConflictWithContent(repo: string, filePath: string, content: string): Promise<void> {
    await getPlatformAdapter().fs.writeFile(checkRepoPath(repo, filePath), content);
    await gitOut(repo, ['add', '--', filePath]);
  },
  async fetch(repo: string, remote = 'origin', branch?: string): Promise<string> {
    return await gitOut(repo, ['fetch', remote, ...(branch ? [branch] : [])]);
  },
  async stashSave(repo: string, message?: string): Promise<string> {
    return await gitOut(repo, ['stash', 'push', ...(message ? ['-m', message] : [])]);
  },
  async stashList(repo: string): Promise<string[]> {
    return (await gitOut(repo, ['stash', 'list'])).split(/\r?\n/).filter(Boolean);
  },
  async stashPop(repo: string, index = 0): Promise<string> {
    return await gitOut(repo, ['stash', 'pop', `stash@{${index}}`]);
  },
  async stashApply(repo: string, index = 0): Promise<string> {
    return await gitOut(repo, ['stash', 'apply', `stash@{${index}}`]);
  },
  async stashDrop(repo: string, index = 0): Promise<void> {
    await gitOut(repo, ['stash', 'drop', `stash@{${index}}`]);
  },
  async tagCreate(repo: string, name: string, message?: string, ref?: string): Promise<void> {
    const args = ['tag'];
    if (message) args.push('-a', name, '-m', message); else args.push(name);
    if (ref) args.push(ref);
    await gitOut(repo, args);
  },
  async tagList(repo: string): Promise<string[]> {
    return (await gitOut(repo, ['tag'])).split(/\r?\n/).filter(Boolean);
  },
  async tagDelete(repo: string, name: string): Promise<void> { await gitOut(repo, ['tag', '-d', name]); },
  async blame(repo: string, file: string) {
    const raw = await gitOut(repo, ['blame', '--line-porcelain', '--', file]);
    const lines = raw.split(/\r?\n/);
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const header = lines[i];
      if (!header) { i++; continue; }
      const hash = header.split(' ')[0];
      const line = Number(header.split(' ')[1]) || 0;
      let author = '';
      let content = '';
      i++;
      while (i < lines.length && !lines[i].startsWith('\t')) {
        if (lines[i].startsWith('author ')) author = lines[i].slice(7);
        i++;
      }
      if (i < lines.length && lines[i].startsWith('\t')) { content = lines[i].slice(1); i++; }
      out.push({ hash: /^0+$/.test(hash) ? '(未提交)' : hash.slice(0, 8), author, line, content });
    }
    return out;
  },
  async revert(repo: string, commit: string): Promise<string> { return await gitOut(repo, ['revert', '--no-edit', commit]); },
  async reset(repo: string, mode: 'soft' | 'mixed' | 'hard', target: string): Promise<string> {
    return await gitOut(repo, ['reset', `--${mode}`, target]);
  },
  async cherryPick(repo: string, commit: string): Promise<string> { return await gitOut(repo, ['cherry-pick', '--no-edit', commit]); },
  async rebase(repo: string, branch: string): Promise<string> { return await gitOut(repo, ['rebase', branch]); },
  async rebaseAbort(repo: string): Promise<void> { await gitOut(repo, ['rebase', '--abort']); },
  async remoteBranches(repo: string): Promise<string[]> {
    return (await gitOut(repo, ['branch', '-r'])).split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.includes('->'));
  },
  async listRemotes(repo: string): Promise<GitRemote[]> {
    try { return parseRemoteVerbose(await gitOut(repo, ['remote', '-v'])); } catch { return []; }
  },
  async addRemote(repo: string, name: string, url: string): Promise<void> {
    await gitOut(repo, ['remote', 'add', assertRemoteName(name), assertRemoteUrl(url)]);
  },
  async setRemoteUrl(repo: string, name: string, url: string, push = false): Promise<void> {
    const args = ['remote', 'set-url'];
    if (push) args.push('--push');
    args.push(assertRemoteName(name), assertRemoteUrl(url));
    await gitOut(repo, args);
  },
  async renameRemote(repo: string, oldName: string, newName: string): Promise<void> {
    await gitOut(repo, ['remote', 'rename', assertRemoteName(oldName), assertRemoteName(newName)]);
  },
  async removeRemote(repo: string, name: string): Promise<void> {
    await gitOut(repo, ['remote', 'remove', assertRemoteName(name)]);
  },
  async deleteBranch(repo: string, name: string): Promise<void> { await gitOut(repo, ['branch', '-d', name]); },
  async renameBranch(repo: string, oldName: string, newName: string): Promise<void> {
    await gitOut(repo, ['branch', '-m', oldName, newName]);
  },
  async diffTree(repo: string, commit: string) {
    const raw = await gitOut(repo, ['diff-tree', '--no-commit-id', '--name-status', '-r', commit]);
    return raw.split(/\r?\n/).filter(Boolean).map((line) => {
      const [status, ...rest] = line.split('\t');
      return { status: status.trim(), path: rest.join('\t') };
    });
  },
  async commitDiff(repo: string, commit: string, file?: string): Promise<string> {
    return await gitOut(repo, file
      ? ['diff', `${commit}^`, commit, '--', file]
      : ['show', '--format=', '--no-color', commit]);
  },
  async readCache(): Promise<Record<string, unknown> | null> { return null; },
  async writeCache(): Promise<void> {},
  async clearCache(): Promise<void> {},
  async batchPull(repos: string[]) {
    const results = [];
    for (const repo of repos) {
      try { await this.pull(repo); results.push({ repo, ok: true }); }
      catch (e) { results.push({ repo, ok: false, error: (e as Error).message }); }
    }
    return results;
  },
  async batchPush(repos: string[]) {
    const results = [];
    for (const repo of repos) {
      try { await this.push(repo); results.push({ repo, ok: true }); }
      catch (e) { results.push({ repo, ok: false, error: (e as Error).message }); }
    }
    return results;
  },
  async batchCheckout(repos: string[], branch: string) {
    const results = [];
    for (const repo of repos) {
      try { await this.checkout(repo, branch); results.push({ repo, ok: true }); }
      catch (e) { results.push({ repo, ok: false, error: (e as Error).message }); }
    }
    return results;
  },
};
