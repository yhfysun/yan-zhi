/**
 * 工作区 / `.git` 完整性护栏单测（2027-01-01）。
 *
 * 钉死两类硬约定：
 *   1. **硬拦截**：删除/改写 `.git`、递归删除工作区根或其祖先 → 任何权限档位都拒绝，
 *      不弹窗、不可确认放行（12-31 清理事故复盘）。
 *   2. **不误伤**：界内子目录清理（dist / node_modules / .cache / *.log）和 `.git` 只读命令照常放行。
 *
 * 另覆盖：写工具落进 `.git/` 由 path-guard 返回 `deny`（读 `.git`、写 `.gitignore` 不受影响）。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import {
  checkWorktreeDestruction,
  checkGitDirDamage,
  commandScanText,
  worktreeBlockedMessage,
} from '../src/services/worktree-guard';
import { checkPathAccess, resetAllAuthorizations, allowedRootsFor } from '../src/services/path-guard';

const isWin = process.platform === 'win32';
const WS = isWin ? 'C:\\work\\proj' : '/work/proj';
const PARENT = isWin ? 'C:\\work' : '/work';
const SUB = isWin ? 'C:\\work\\proj\\src' : '/work/proj/src';
const OUTSIDE = isWin ? 'D:\\scratch\\tmp' : '/scratch/tmp';
const join = (...p: string[]) => p.join(path.sep);
const opts = { workspaceDir: WS };

beforeEach(() => {
  resetAllAuthorizations();
});

describe('checkGitDirDamage — .git 破坏判定', () => {
  it('shell 删除/移动/改写 .git 一律命中', () => {
    const cases = [
      'rm -rf .git',
      'rm -rf ./.git/',
      `rm -rf ${WS}\\.git`,
      `rm -rf ${WS}/.git`,
      'del /s /q .git',
      'rd /s /q .git',
      'rmdir /s /q .git',
      'Remove-Item -Recurse -Force .git',
      'mv .git ../git-backup',
      'move .git D:\\backup',
      'echo evil > .git/config',
      'echo "[core]" >> .git/config',
      'find .git -delete',
      'git clean -fdx .git',
    ];
    for (const c of cases) {
      expect(checkGitDirDamage(c), c).not.toBeNull();
    }
  });

  it('python / node 删除或写 .git 同样命中', () => {
    const cases = [
      "import shutil; shutil.rmtree('.git')",
      "shutil.rmtree(r'C:\\work\\proj\\.git')",
      "os.system('rm -rf .git')",
      "subprocess.run(['rm', '-rf', '.git'])",
      "open('.git/config', 'w').write('x')",
      "fs.rmSync(path.join(root, '.git'), { recursive: true })",
      "Path('.git/hooks/pre-commit').write_text('#!/bin/sh')",
    ];
    for (const c of cases) {
      const hit = checkWorktreeDestruction(c, opts);
      expect(hit, c).not.toBeNull();
    }
  });

  it('.git 只读命令与 .gitignore 等文件名不命中', () => {
    const cases = [
      'git status',
      'git --git-dir=.git log --oneline -5',
      'cat .git/config',
      `ls ${WS}/.git`,
      'cp -r .git ../git-backup',
      'rm .gitignore',
      'rm -rf dist .gitignore',
      'echo ".yan-zhi/" >> .gitignore',
    ];
    for (const c of cases) {
      expect(checkWorktreeDestruction(c, opts), c).toBeNull();
    }
  });
});

describe('checkWorktreeDestruction — 工作区根/祖先保护', () => {
  it('删除工作区根、其上级、磁盘根、主目录命中', () => {
    const cases = [
      'rm -rf .',
      `rm -rf ${WS}`,
      `rm -rf ${PARENT}`,
      `rm -rf ${isWin ? 'C:\\' : '/'}`,
      'rm -rf ~',
      'rm -rf $HOME',
      'del /s /q .',
      'rd /s /q .',
      'Remove-Item -Recurse .',
      "python -c \"import shutil; shutil.rmtree('.')\"",
      "shutil.rmtree(r'" + WS + "')",
      `find ${WS} -delete`,
    ];
    for (const c of cases) {
      expect(checkWorktreeDestruction(c, opts), c).not.toBeNull();
    }
  });

  it('cwd 在子目录时 `rm -rf ..` 命中（目标是工作区根）', () => {
    const hit = checkWorktreeDestruction('rm -rf ..', { workspaceDir: WS, cwd: SUB });
    expect(hit).not.toBeNull();
    expect(hit!.why).toContain('工作区根');
  });

  it('`rm -rf *` 在工作区根命中，在子目录放行', () => {
    expect(checkWorktreeDestruction('rm -rf *', opts)).not.toBeNull();
    expect(checkWorktreeDestruction('del /s /q *.*', opts)).not.toBeNull();
    expect(checkWorktreeDestruction('rm -rf *', { workspaceDir: WS, cwd: SUB })).toBeNull();
  });

  it('含未展开变量的目标命中（无法证实安全）', () => {
    expect(checkWorktreeDestruction('rm -rf $WORK_DIR', opts)).not.toBeNull();
    expect(checkWorktreeDestruction('rm -rf "${TARGET}"', opts)).not.toBeNull();
    expect(checkWorktreeDestruction('mv $DIR /tmp/x', opts)).not.toBeNull();
  });

  it('内嵌子命令（bash -c / cmd /c / os.system / subprocess 数组）同样命中', () => {
    const cases = [
      `bash -c "rm -rf ${WS}"`,
      `sh -lc 'rm -rf .'`,
      `cmd /c rd /s /q ${WS}`,
      `powershell -Command "Remove-Item -Recurse ${WS}"`,
      `python -c "import os; os.system('rm -rf ${WS}')"`,
      `python -c "import subprocess; subprocess.run(['rm', '-rf', '${WS}'])"`,
    ];
    for (const c of cases) {
      expect(checkWorktreeDestruction(c, opts), c).not.toBeNull();
    }
  });

  it('界内子目录清理、工作区外无关目录、非递归删除放行', () => {
    const cases = [
      'rm -rf dist',
      'rm -rf node_modules .cache',
      'rm -rf src/old',
      'rm -rf *.log',
      'rm -rf build/*',
      `rm -rf ${join(WS, 'dist')}`,
      `rm -rf ${OUTSIDE}`,
      'rm -f README.md',
      'npm run build',
      'git checkout -b feat/x',
      'del /q temp.txt',
      'Remove-Item -Recurse dist',
      'find . -name "*.log" -delete',
      "shutil.rmtree('dist')",
    ];
    for (const c of cases) {
      expect(checkWorktreeDestruction(c, opts), c).toBeNull();
    }
  });

  it('工作区未知时：.git、`rm -rf .`、`rm -rf ..`、磁盘根仍拦，界内相对目录放行', () => {
    expect(checkWorktreeDestruction('rm -rf .git')).not.toBeNull();
    expect(checkWorktreeDestruction('rm -rf .')).not.toBeNull();
    expect(checkWorktreeDestruction('rm -rf ..')).not.toBeNull();
    expect(checkWorktreeDestruction(`rm -rf ${isWin ? 'C:\\' : '/'}`)).not.toBeNull();
    expect(checkWorktreeDestruction('rm -rf dist')).toBeNull();
  });
});

describe('path-guard — 写工具落进 .git 返回 deny', () => {
  const roots = allowedRootsFor(WS, null);
  const base = { workspaceDir: WS, allowedRoots: roots, mode: 'all' as const };

  it('file_write / file_edit / 补丁写 .git 一律 deny（all 档也拦）', () => {
    const v1 = checkPathAccess({ ...base, toolName: 'file_write', args: { path: join(WS, '.git', 'config'), content: 'x' } });
    expect(v1.kind).toBe('deny');

    const v2 = checkPathAccess({ ...base, toolName: 'file_edit', args: { path: join(WS, '.git', 'hooks', 'pre-commit'), oldText: 'a', newText: 'b' } });
    expect(v2.kind).toBe('deny');

    const v3 = checkPathAccess({
      ...base,
      toolName: 'file_edit',
      args: { patch: `*** Begin Patch\n*** Update File: ${join(WS, '.git', 'config')}\n@@\n-a\n+b\n*** End Patch` },
    });
    expect(v3.kind).toBe('deny');
  });

  it('普通文件、.gitignore、只读 .git 不触发 deny', () => {
    const ok1 = checkPathAccess({ ...base, toolName: 'file_write', args: { path: join(WS, 'src', 'app.ts'), content: 'x' } });
    expect(ok1.kind).not.toBe('deny');
    const ok2 = checkPathAccess({ ...base, toolName: 'file_write', args: { path: join(WS, '.gitignore'), content: 'x' } });
    expect(ok2.kind).not.toBe('deny');
    const ok3 = checkPathAccess({ ...base, toolName: 'file_read', args: { path: join(WS, '.git', 'config') } });
    expect(ok3.kind).not.toBe('deny');
  });
});

describe('辅助函数', () => {
  it('commandScanText 不截断长代码，能扫到藏在后面的删除行', () => {
    const code = 'x = 1\n'.repeat(300) + "shutil.rmtree(r'" + WS + "')";
    const text = commandScanText({ code });
    expect(text.length).toBeGreaterThan(500);
    expect(checkWorktreeDestruction(text, opts)).not.toBeNull();
  });

  it('worktreeBlockedMessage 带工具名与命中原因', () => {
    const hit = checkWorktreeDestruction('rm -rf .git', opts)!;
    const msg = worktreeBlockedMessage('cmd_exec', hit);
    expect(msg).toContain('cmd_exec');
    expect(msg).toContain('.git');
  });
});
