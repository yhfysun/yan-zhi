import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type CncSlicerId = 'prusa' | 'orca';

export interface CncSlicerInfo {
  id: CncSlicerId;
  label: string;
  executable: string;
  source: 'path' | 'known-location' | 'command';
}

const SLICER_LABELS: Record<CncSlicerId, string> = {
  prusa: 'PrusaSlicer',
  orca: 'OrcaSlicer',
};

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function knownExecutableCandidates(id: CncSlicerId): string[] {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  if (process.platform === 'win32') {
    return id === 'prusa'
      ? unique([
          path.join(programFiles, 'Prusa3D', 'PrusaSlicer', 'prusa-slicer-console.exe'),
          path.join(programFiles, 'Prusa3D', 'PrusaSlicer', 'prusa-slicer.exe'),
          path.join(programFiles, 'PrusaSlicer', 'prusa-slicer-console.exe'),
          path.join(programFilesX86, 'Prusa3D', 'PrusaSlicer', 'prusa-slicer-console.exe'),
          path.join(localAppData, 'Programs', 'PrusaSlicer', 'prusa-slicer-console.exe'),
        ])
      : unique([
          path.join(programFiles, 'OrcaSlicer', 'orca-slicer-console.exe'),
          path.join(programFiles, 'OrcaSlicer', 'orca-slicer.exe'),
          path.join(programFiles, 'OrcaSlicer', 'OrcaSlicer.exe'),
          path.join(localAppData, 'Programs', 'OrcaSlicer', 'orca-slicer-console.exe'),
          path.join(localAppData, 'Programs', 'OrcaSlicer', 'orca-slicer.exe'),
        ]);
  }
  if (process.platform === 'darwin') {
    return id === 'prusa'
      ? [
          '/Applications/PrusaSlicer.app/Contents/MacOS/PrusaSlicer',
          '/Applications/PrusaSlicer.app/Contents/MacOS/prusa-slicer',
        ]
      : [
          '/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer',
          '/Applications/OrcaSlicer.app/Contents/MacOS/orca-slicer',
        ];
  }
  return id === 'prusa'
    ? ['/usr/bin/prusa-slicer', '/usr/local/bin/prusa-slicer', '/snap/bin/prusa-slicer']
    : ['/usr/bin/orca-slicer', '/usr/local/bin/orca-slicer'];
}

function commandCandidates(id: CncSlicerId): string[] {
  return id === 'prusa'
    ? ['prusa-slicer-console', 'prusa-slicer']
    : ['orca-slicer-console', 'orca-slicer'];
}

function probeCommand(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, ['--help'], {
      timeout: 3500,
      windowsHide: true,
      maxBuffer: 512 * 1024,
    }, (error, stdout, stderr) => {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        resolve(false);
        return;
      }
      const text = `${stdout || ''}\n${stderr || ''}`;
      resolve(/slicer|prusa|orca|usage/i.test(text) || !error);
    });
  });
}

export async function detectCncSlicers(): Promise<CncSlicerInfo[]> {
  const results: CncSlicerInfo[] = [];
  for (const id of ['prusa', 'orca'] as const) {
    let found: CncSlicerInfo | null = null;
    for (const candidate of knownExecutableCandidates(id)) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          found = { id, label: SLICER_LABELS[id], executable: candidate, source: 'known-location' };
          break;
        }
      } catch { /* 继续检查 */ }
    }
    if (!found) {
      for (const command of commandCandidates(id)) {
        if (await probeCommand(command)) {
          found = { id, label: SLICER_LABELS[id], executable: command, source: 'command' };
          break;
        }
      }
    }
    if (found) results.push(found);
  }
  return results;
}

export function validateSlicerProfilePath(raw: unknown): { ok: true; profilePath: string | null } | { ok: false; message: string } {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: true, profilePath: null };
  if (value.length > 1024 || /[\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false, message: '切片配置路径非法' };
  }
  const resolved = path.resolve(value);
  if (!path.isAbsolute(resolved) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return { ok: false, message: '切片配置必须是已存在的绝对文件路径' };
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!['.ini', '.conf', '.json'].includes(ext)) {
    return { ok: false, message: '切片配置仅支持 .ini / .conf / .json 文件' };
  }
  return { ok: true, profilePath: resolved };
}

export function buildSlicerArgv(
  inputPath: string,
  outputPath: string,
  profilePath: string | null,
): string[] {
  return [
    '--export-gcode',
    '--output',
    outputPath,
    ...(profilePath ? ['--load', profilePath] : []),
    inputPath,
  ];
}

export async function runCncSlicer(
  slicerId: CncSlicerId,
  inputPath: string,
  outputPath: string,
  profilePath: string | null,
): Promise<{ ok: true; stdout: string; stderr: string; executable: string } | { ok: false; message: string; stdout?: string; stderr?: string }> {
  const detected = (await detectCncSlicers()).find((item) => item.id === slicerId);
  if (!detected) {
    return {
      ok: false,
      message: `未检测到 ${SLICER_LABELS[slicerId]}。请先安装，并确认命令行程序位于 PATH 或标准安装目录。`,
    };
  }
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  const argv = buildSlicerArgv(inputPath, outputPath, profilePath);
  return new Promise((resolve) => {
    execFile(detected.executable, argv, {
      timeout: 300_000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      const out = String(stdout || '');
      const err = String(stderr || '');
      if (error) {
        const detail = (err || out || error.message).trim().slice(0, 1200);
        resolve({
          ok: false,
          message: `切片失败：${detail || `退出码 ${String((error as { code?: unknown }).code ?? 1)}`}`,
          stdout: out.slice(0, 2000),
          stderr: err.slice(0, 2000),
        });
        return;
      }
      if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
        resolve({
          ok: false,
          message: '切片命令已结束，但没有生成非空 G-code 输出文件',
          stdout: out.slice(0, 2000),
          stderr: err.slice(0, 2000),
        });
        return;
      }
      resolve({
        ok: true,
        stdout: out.slice(0, 4000),
        stderr: err.slice(0, 4000),
        executable: detected.executable,
      });
    });
  });
}
