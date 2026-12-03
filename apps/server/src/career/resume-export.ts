import { chromium, type Browser } from 'playwright';
import type { CareerResumeVersion } from '@yan-zhi/shared';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function resumeToHtml(resume: Partial<CareerResumeVersion>): string {
  const bullets = Array.isArray(resume.bullets)
    ? resume.bullets.map((bullet) => `<li>${escapeHtml(bullet.text)}</li>`).join('')
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4; margin: 16mm 15mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #172033; font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif; font-size: 10.5pt; line-height: 1.55; }
    h1 { margin: 0 0 4px; font-size: 22pt; line-height: 1.2; }
    .target { color: #475569; font-size: 10pt; }
    h2 { margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; font-size: 12pt; }
    p { margin: 7px 0; }
    ul { margin: 6px 0 0; padding-left: 18px; }
    li { margin: 5px 0; }
    .footer { margin-top: 20px; color: #64748b; font-size: 8pt; }
  </style>
</head>
<body>
  <h1>${escapeHtml(String(resume.headline || '定制简历'))}</h1>
  <div class="target">${escapeHtml(String(resume.company || ''))} · ${escapeHtml(String(resume.jobTitle || ''))}</div>
  <h2>个人概述</h2>
  <p>${escapeHtml(String(resume.summary || ''))}</p>
  <h2>岗位相关经历</h2>
  <ul>${bullets}</ul>
  <div class="footer">由言智求职工作台生成 · 导出前请核验所有事实</div>
</body>
</html>`;
}

export function applicationToHtml(input: {
  company?: string;
  jobTitle?: string;
  kind?: 'cover' | 'email';
  subject?: string;
  content?: string;
}): string {
  const kind = input.kind === 'email' ? '申请邮件' : '求职信';
  const subject = input.subject
    ? `<div class="subject">主题：${escapeHtml(String(input.subject))}</div>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4; margin: 18mm 17mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #172033; font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif; font-size: 11pt; line-height: 1.7; }
    h1 { margin: 0 0 5px; font-size: 20pt; line-height: 1.25; }
    .target, .subject { color: #475569; font-size: 10pt; }
    .subject { margin-top: 5px; }
    h2 { margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; font-size: 12pt; }
    .content { white-space: pre-wrap; overflow-wrap: anywhere; }
    .footer { margin-top: 24px; color: #64748b; font-size: 8pt; }
  </style>
</head>
<body>
  <h1>${escapeHtml(kind)}</h1>
  <div class="target">${escapeHtml(String(input.company || ''))} · ${escapeHtml(String(input.jobTitle || ''))}</div>
  ${subject}
  <h2>正文</h2>
  <div class="content">${escapeHtml(String(input.content || ''))}</div>
  <div class="footer">由言智求职工作台生成 · 发送与提交由用户本人确认</div>
</body>
</html>`;
}

async function launchPdfBrowser(): Promise<Browser> {
  const executablePath = process.env.CAREER_PDF_BROWSER || (
    process.platform === 'win32'
      ? (
        process.env['PROGRAMFILES(X86)']
          ? `${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`
          : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
      )
      : undefined
  );
  try {
    return await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  } catch (error) {
    if (!executablePath) throw error;
    return chromium.launch({ headless: true });
  }
}

export async function renderResumePdf(resume: Partial<CareerResumeVersion>): Promise<Buffer> {
  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
    await page.setContent(resumeToHtml(resume), { waitUntil: 'load' });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', right: '15mm', bottom: '16mm', left: '15mm' },
    });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function renderApplicationPdf(input: {
  company?: string;
  jobTitle?: string;
  kind?: 'cover' | 'email';
  subject?: string;
  content?: string;
}): Promise<Buffer> {
  const browser = await launchPdfBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
    await page.setContent(applicationToHtml(input), { waitUntil: 'load' });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '18mm', right: '17mm', bottom: '18mm', left: '17mm' },
    });
  } finally {
    await browser.close().catch(() => {});
  }
}
