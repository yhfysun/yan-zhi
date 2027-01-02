import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginStorage } from '@yan-zhi/core';
import type { QaAppScanResult, QaAppScanStatus } from '@yan-zhi/shared';

const STORAGE_KEY = 'appscan:cli_path';

const WINDOWS_CANDIDATES = [
  'C:\\Program Files (x86)\\HCL\\AppScan Standard\\AppScanCMD.exe',
  'C:\\Program Files\\HCL\\AppScan Standard\\AppScanCMD.exe',
  'C:\\Program Files (x86)\\HCL\\AppScan\\AppScanCMD.exe',
  'C:\\Program Files\\HCL\\AppScan\\AppScanCMD.exe',
  'C:\\Program Files (x86)\\AppScan\\AppScanCMD.exe',
  'C:\\Program Files\\AppScan\\AppScanCMD.exe',
];

function isExeFile(file: string): boolean {
  try {
    return fs.existsSync(file) && fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** 扫描常见安装盘符下的 HCL / AppScan 目录，覆盖自定义安装位置（不依赖 reg.exe） */
function installRootCandidates(): string[] {
  if (process.platform !== 'win32') return [];
  const out: string[] = [];
  const roots = ['C:\\', 'D:\\', 'E:\\', 'C:\\Program Files', 'C:\\Program Files (x86)', 'D:\\Program Files'];
  for (const root of roots) {
    try {
      for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
        if (!dir.isDirectory() || !/hcl|appscan|ibm/i.test(dir.name)) continue;
        const base = path.join(root, dir.name);
        out.push(path.join(base, 'AppScanCMD.exe'));
        try {
          for (const child of fs.readdirSync(base, { withFileTypes: true })) {
            if (!child.isDirectory()) continue;
            const nested = path.join(base, child.name);
            out.push(path.join(nested, 'AppScanCMD.exe'));
            if (/appscan/i.test(child.name)) {
              try {
                for (const leaf of fs.readdirSync(nested, { withFileTypes: true })) {
                  if (leaf.isDirectory()) out.push(path.join(nested, leaf.name, 'AppScanCMD.exe'));
                }
              } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      }
    } catch { /* 盘符不存在或无权限时跳过 */ }
  }
  return out;
}

function discoverTemplates(root: string): Record<string, string> {
  const templateRoot = path.join(root, 'Templates');
  const templates: Record<string, string> = {};
  try {
    for (const file of fs.readdirSync(templateRoot)) {
      if (!file.toLowerCase().endsWith('.scant')) continue;
      const key = file.toLowerCase().includes('quick') ? 'quick'
        : file.toLowerCase().includes('regular') ? 'regular'
          : file.toLowerCase().replace(/\.scant$/i, '');
      templates[key] = path.join(templateRoot, file);
    }
  } catch { /* 模板目录不存在：仍允许使用已有 .scan 文件 */ }
  return templates;
}

export async function getConfiguredAppScanPath(storage: PluginStorage): Promise<string> {
  try {
    return String(await storage.get<string>(STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export async function setConfiguredAppScanPath(storage: PluginStorage, commandPath: string): Promise<QaAppScanStatus> {
  const trimmed = String(commandPath || '').trim();
  if (trimmed && !isExeFile(trimmed)) {
    throw new Error(`找不到可执行的 AppScanCMD.exe：${trimmed}`);
  }
  if (trimmed && path.basename(trimmed).toLowerCase() !== 'appscancmd.exe') {
    throw new Error('请选择 AppScanCMD.exe（HCL AppScan Standard 命令行程序）');
  }
  await storage.set(STORAGE_KEY, trimmed);
  return detectAppScanStatus(trimmed);
}

export function detectAppScanStatus(configuredPath = ''): QaAppScanStatus {
  const platform = process.platform;
  if (platform !== 'win32') {
    return {
      available: false,
      platform,
      templates: {},
      message: 'HCL AppScan Standard 仅支持 Windows 本机安装；当前系统未启用。',
    };
  }
  const explicit = String(process.env.YANZHI_APPSCAN_CMD || '').trim();
  const candidates = [configuredPath, explicit, ...WINDOWS_CANDIDATES, ...installRootCandidates()].filter(Boolean);
  const commandPath = candidates.find((candidate) => isExeFile(candidate));
  if (!commandPath) {
    return {
      available: false,
      platform,
      templates: {},
      message: '未检测到 AppScanCMD.exe。可在下方选择本机 AppScan Standard 安装目录中的 AppScanCMD.exe，或直接启动 AppScan 桌面版。',
    };
  }
  const root = path.dirname(commandPath);
  const templates = discoverTemplates(root);
  const guiPath = path.join(root, 'AppScan.exe');
  return {
    available: true,
    platform,
    commandPath,
    templates,
    ...(isExeFile(guiPath) ? { guiPath } : {}),
    message: `已就绪：${commandPath}`,
  } as QaAppScanStatus;
}

/** 直接启动 HCL AppScan Standard 桌面版（不经过伪装扫描） */
export function openAppScanGui(configuredPath = ''): { ok: boolean; message: string } {
  const status = detectAppScanStatus(configuredPath);
  const guiPath = (status as QaAppScanStatus & { guiPath?: string }).guiPath;
  if (!guiPath) return { ok: false, message: '未检测到 AppScan.exe，请确认已安装 HCL AppScan Standard 桌面版' };
  try {
    const child = spawn(guiPath, [], { cwd: path.dirname(guiPath), detached: true, shell: false, windowsHide: false, stdio: 'ignore' });
    child.unref();
    return { ok: true, message: `已启动 HCL AppScan Standard：${guiPath}` };
  } catch (error) {
    return { ok: false, message: `启动 AppScan 失败：${error instanceof Error ? error.message : String(error)}` };
  }
}

export interface RunAppScanInput {
  targetUrl: string;
  template: 'quick' | 'regular';
  baseScanPath?: string;
  reportType?: 'Html' | 'Xml' | 'Pdf' | 'Txt';
  confirmed?: boolean;
}

function reportExtension(type: string): string {
  if (type === 'Html') return 'html';
  if (type === 'Xml') return 'xml';
  if (type === 'Pdf') return 'pdf';
  return 'txt';
}

export async function runAppScan(input: RunAppScanInput, outputRoot: string, configuredPath = ''): Promise<QaAppScanResult> {
  const status = detectAppScanStatus(configuredPath);
  if (!status.available || !status.commandPath) {
    return {
      ok: false,
      exitCode: null,
      durationMs: 0,
      stdout: '',
      stderr: '',
      reportType: input.reportType || 'Html',
      message: status.message,
    };
  }
  if (input.confirmed !== true) {
    return {
      ok: false,
      exitCode: null,
      durationMs: 0,
      stdout: '',
      stderr: '',
      reportType: input.reportType || 'Html',
      message: '启动 AppScan 前必须确认目标已获得书面授权。',
    };
  }
  let target: URL;
  try {
    target = new URL(input.targetUrl);
  } catch {
    throw new Error('AppScan 目标 URL 无效');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('AppScan 目标必须是 http:// 或 https:// URL');
  }
  const templatePath = input.template === 'regular' ? status.templates.regular : status.templates.quick;
  let baseScanPath = '';
  if (input.baseScanPath?.trim()) {
    baseScanPath = path.resolve(input.baseScanPath.trim());
    if (!fs.existsSync(baseScanPath) || !baseScanPath.toLowerCase().endsWith('.scan')) {
      throw new Error('模板扫描文件必须是已存在的 .scan 文件');
    }
  } else if (!templatePath) {
    throw new Error(`缺少 AppScan ${input.template} 扫描模板，可选择 Quick/Regular 模板或指定已有 .scan 文件`);
  }
  const reportType = input.reportType && ['Html', 'Xml', 'Pdf', 'Txt'].includes(input.reportType)
    ? input.reportType
    : 'Html';
  const runId = `appscan_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const runDir = path.join(outputRoot, 'appscan', runId);
  await fsp.mkdir(runDir, { recursive: true });
  const scanPath = path.join(runDir, 'result.scan');
  const reportPath = path.join(runDir, `report.${reportExtension(reportType)}`);
  const args = baseScanPath
    ? ['exec', '/starting_url', target.toString(), '/base_scan', baseScanPath]
    : ['exec', '/starting_url', target.toString(), '/scan_template', templatePath!];
  args.push('/dest_scan', scanPath, '/report_file', reportPath, '/report_type', reportType, '/verbose');
  const startedAt = Date.now();
  const timeoutMs = 15 * 60 * 1000;
  return await new Promise<QaAppScanResult>((resolve) => {
    const child = spawn(status.commandPath!, args, {
      cwd: runDir,
      shell: false,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const append = (current: string, chunk: Buffer) => `${current}${chunk.toString('utf8')}`.slice(-200_000);
    const finish = (exitCode: number | null, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: exitCode === 0,
        exitCode,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr,
        ...(fs.existsSync(scanPath) ? { scanPath } : {}),
        ...(fs.existsSync(reportPath) ? { reportPath } : {}),
        reportType,
        message,
      });
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish(null, `AppScan 执行超过 ${Math.round(timeoutMs / 60000)} 分钟，已终止`);
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
    child.once('error', (error) => finish(null, `AppScan 启动失败：${error.message}`));
    child.once('close', (code) => finish(code, code === 0 ? 'AppScan 执行完成' : `AppScan 退出码 ${code}`));
  });
}
