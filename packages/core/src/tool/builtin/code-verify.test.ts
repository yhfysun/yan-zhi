import { describe, expect, it, vi } from 'vitest';
import { CodeVerifyTool, buildCodeVerifyPlan, detectPackageManager } from './code-verify';

describe('code_verify planning', () => {
  it('quick mode runs typecheck and only a targeted test pattern', () => {
    expect(buildCodeVerifyPlan({
      packageManager: 'pnpm',
      scripts: { typecheck: 'vue-tsc --noEmit', test: 'vitest run', build: 'vite build' },
      mode: 'quick',
      testPattern: 'execution.test.ts',
    })).toEqual([
      { label: 'typecheck', command: 'pnpm', args: ['run', 'typecheck'], required: true },
      { label: 'test', command: 'pnpm', args: ['run', 'test', '--', 'execution.test.ts'], required: true },
    ]);
  });

  it('full mode runs present scripts in stable order and includes build', () => {
    expect(buildCodeVerifyPlan({
      packageManager: 'npm',
      scripts: { test: 'vitest run', build: 'vite build', lint: 'eslint .', typecheck: 'tsc --noEmit' },
      mode: 'full',
    }).map((c) => c.label)).toEqual(['typecheck', 'lint', 'test', 'build']);
  });

  it('detects package manager from lockfiles', () => {
    expect(detectPackageManager(new Set(['pnpm-lock.yaml']))).toBe('pnpm');
    expect(detectPackageManager(new Set(['yarn.lock']))).toBe('yarn');
    expect(detectPackageManager(new Set(['package.json']))).toBe('npm');
  });

  it('失败回执附带结构化 failureBrief，通过时保持原样', async () => {
    const fs = {
      exists: vi.fn(async (path: string) => path.endsWith('package.json')),
      readFile: vi.fn(async () => JSON.stringify({
        scripts: { typecheck: 'vue-tsc --noEmit' },
      })),
    };
    const shell = {
      exec: vi.fn(async () => ({
        exitCode: 1,
        stdout: '',
        stderr: "src/feature.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      })),
    };
    const result = await new CodeVerifyTool().execute(
      { mode: 'quick' },
      {
        workspaceDir: 'C:/repo',
        workspaceFs: fs as any,
        workspaceShell: shell as any,
      },
    );
    expect(result.isError).toBe(true);
    expect((result as any)._meta?.failureBrief).toMatchObject({
      category: 'code',
      recipeId: 'code_verify:quick',
      primary: {
        code: 'TS2322',
        file: 'src/feature.ts',
        line: 12,
        column: 7,
      },
    });

    shell.exec.mockResolvedValueOnce({ exitCode: 0, stdout: 'ok', stderr: '' });
    const passed = await new CodeVerifyTool().execute(
      { mode: 'quick' },
      {
        workspaceDir: 'C:/repo',
        workspaceFs: fs as any,
        workspaceShell: shell as any,
      },
    );
    expect(passed.isError).toBeUndefined();
    expect((passed as any)._meta?.failureBrief).toBeUndefined();
  });
});
