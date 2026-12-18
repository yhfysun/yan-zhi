import { access, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { AutomationRunContext, AutomationStepAdapter, AutomationStepExecution } from '@yan-zhi/core';
import { getPlatformAdapter } from '@yan-zhi/core';
import type { AutomationStep } from '@yan-zhi/shared';
import { currentDeviceExecution } from './device-execution.js';
import { isHostedNetworkProfile, type ExecutionProfile } from '../execution-profile.js';
import { dirnameAnyPath } from './path-any.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const localFallbackFs = {
  async stat(filePath: string) {
    const info = await stat(filePath);
    return { size: info.size, mtimeMs: info.mtimeMs, isDir: info.isDirectory() };
  },
  async exists(filePath: string) {
    try { await access(filePath); return true; } catch { return false; }
  },
  async mkdir(dir: string) { await mkdir(dir, { recursive: true }); },
  async remove(filePath: string) { await rm(filePath, { recursive: true, force: true }); },
  async copy(from: string, to: string) { await copyFile(from, to); },
  async rename(from: string, to: string) { await rename(from, to); },
  async readFileBase64(filePath: string) { return (await readFile(filePath)).toString('base64'); },
  async writeFileBase64(filePath: string, b64: string) { await writeFile(filePath, Buffer.from(b64, 'base64')); },
  async readDir(dir: string) {
    const { readdir } = await import('node:fs/promises');
    return await readdir(dir);
  },
};

function fsFacade(): typeof localFallbackFs {
  try {
    return getPlatformAdapter().fs as typeof localFallbackFs;
  } catch {
    return localFallbackFs;
  }
}

async function fileSnapshot(path: string): Promise<{ path: string; exists: boolean; size: number; isFile: boolean }> {
  try {
    const fs = fsFacade();
    const info = fs.stat
      ? await fs.stat(path)
      : await fs.readDir(path).then(() => ({ size: 0, mtimeMs: 0, isDir: true }));
    return { path, exists: true, size: info.size, isFile: !info.isDir };
  } catch {
    return { path, exists: false, size: 0, isFile: false };
  }
}

async function pathExists(path: string): Promise<boolean> {
  return fsFacade().exists(path).catch(() => false);
}

async function assertTransferSource(path: string): Promise<void> {
  const snapshot = await fileSnapshot(path);
  if (!snapshot.exists) throw new Error(`源文件不存在：${path}`);
  if (!snapshot.isFile) throw new Error(`源路径不是文件：${path}`);
}

export class FileAutomationAdapter implements AutomationStepAdapter {
  constructor(private readonly options: {
    pollMs?: number;
    allowHostFileOps?: boolean;
    executionProfile?: ExecutionProfile;
  } = {}) {}

  async execute(step: AutomationStep, _context: AutomationRunContext): Promise<AutomationStepExecution> {
    if (this.options.allowHostFileOps === false) {
      throw new Error('网络版禁止在 Web 后端宿主机执行 RPA 文件步骤；请将脚本绑定到支持文件能力的本机壳');
    }
    const device = currentDeviceExecution();
    if (isHostedNetworkProfile(this.options.executionProfile) && !device?.capabilities.filesystem) {
      throw new Error('网络版 RPA 文件步骤需要绑定具备 filesystem 能力的本机壳，不能回落到 Web 后端宿主机');
    }
    const fs = fsFacade();
    if (step.type === 'file.exists') {
      return { output: await fileSnapshot(step.path) };
    }
    if (step.type === 'file.wait') {
      const timeoutMs = Math.max(100, Math.min(10 * 60_000, step.timeoutMs || 120_000));
      const deadline = Date.now() + timeoutMs;
      const pollMs = Math.max(20, Math.min(2_000, this.options.pollMs || 500));
      while (Date.now() <= deadline) {
        const snapshot = await fileSnapshot(step.path);
        if (snapshot.exists && snapshot.isFile && snapshot.size > 0) return { output: snapshot };
        await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
      }
      throw new Error(`等待文件超时：${step.path}`);
    }
    if (step.type === 'file.copy') {
      await assertTransferSource(step.from);
      await fs.mkdir(dirnameAnyPath(step.to));
      if (!step.overwrite && await pathExists(step.to)) {
        throw new Error(`目标文件已存在：${step.to}`);
      }
      if (step.overwrite && await pathExists(step.to)) await fs.remove(step.to);
      if (fs.copy) await fs.copy(step.from, step.to);
      else {
        const data = await fs.readFileBase64(step.from);
        await fs.writeFileBase64(step.to, data);
      }
      return {
        output: {
          operation: 'copy',
          from: step.from,
          to: step.to,
          ...(await fileSnapshot(step.to)),
        },
      };
    }
    if (step.type === 'file.move') {
      await assertTransferSource(step.from);
      await fs.mkdir(dirnameAnyPath(step.to));
      if (!step.overwrite && await pathExists(step.to)) {
        throw new Error(`目标文件已存在：${step.to}`);
      }
      if (step.overwrite && await pathExists(step.to)) {
        await fs.remove(step.to);
      }
      try {
        if (fs.rename) await fs.rename(step.from, step.to);
        else {
          const data = await fs.readFileBase64(step.from);
          await fs.writeFileBase64(step.to, data);
          await fs.remove(step.from);
        }
      } catch (error) {
        const data = await fs.readFileBase64(step.from);
        await fs.writeFileBase64(step.to, data);
        await fs.remove(step.from);
      }
      return {
        output: {
          operation: 'move',
          from: step.from,
          to: step.to,
          ...(await fileSnapshot(step.to)),
        },
      };
    }
    throw new Error(`步骤 ${step.id} 不是文件步骤`);
  }
}
