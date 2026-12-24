import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { QaAppScanResult, QaAppScanStatus } from '@yan-zhi/shared';

const WINDOWS_CANDIDATES = [
  'C:\\Program Files (x86)\\HCL\\AppScan Standard\\AppScanCMD.exe',
  'C:\\Program Files\\HCL\\AppScan Standard\\AppScanCMD.exe',
  'C:\\Program Files (x86)\\AppScan\\AppScanCMD.exe',
  'C:\\Program Files\\AppScan\\AppScanCMD.exe',
];

function resolveCommandPath(): string | undefined {
  const explicit = String(process.env.YANZHI_APPSCAN_CMD || '').trim();
  const candidates = explicit ? [explicit, ...WINDOWS_CANDIDATES] : WINDOWS_CANDIDATES;
  return candidates.find((candidate) => fs.existsSync(candidate));
}

export function detectAppScanStatus(): QaAppScanStatus {
  const platform = process.platform;
  if (platform !== 'win32') {
    return {
      available: false,
      platform,
      templates: {},
      message: 'HCL AppScan Standard 仅支持 Windows 本机安装；当前系统未启用。',
    };
  }
  const commandPath = resolveCommandPath();
  if (!commandPath) {
    return {
      available: false,
      platform,
      templates: {},
      message: '未检测到 AppScanCMD.exe。安装 HCL AppScan Standard 后会自动识别，也可用 YANZHI_APPSCAN_CMD 指定路径。',
    };
  }
  const root = path.dirname(commandPath);
  const templateRoot = path.join(root, 'Templates');
  const quick = path.join(templateRoot, 'Quick and Light Scan.scant');
  const regular = path.join(templateRoot, 'Regular Scan.scant');
  return {
    available: true,
    platform,
    commandPath,
    templates: {
      ...(fs.existsSync(quick) ? { quick } : {}),
      ...(fs.existsSync(regular) ? { regular } : {}),
    },
    message: '已检测到 HCL AppScan Standard CLI。',
  };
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

export async function runAppScan(input: RunAppScanInput, outputRoot: string): Promise<QaAppScanResult> {
  const status = detectAppScanStatus();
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
    throw new Error(`缺少 AppScan ${input.template} 扫描模板`);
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
