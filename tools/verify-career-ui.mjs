import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromServer = createRequire(new URL('../apps/server/package.json', import.meta.url));
const { chromium } = requireFromServer('playwright');
const requireFromUi = createRequire(new URL('../packages/ui/package.json', import.meta.url));
const { Document, HeadingLevel, Packer, Paragraph, TextRun } = requireFromUi('docx');
const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = process.env.YZ_TEST_BASE || 'http://127.0.0.1:1420';
const USER = process.env.YZ_TEST_USER || '';
const PASSWORD = process.env.YZ_TEST_PASSWORD || '';
const CHROME = process.env.YZ_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(REPO_ROOT, 'docs/prototypes');
const FIXTURE_DIR = await mkdtemp(path.join(os.tmpdir(), 'career-ui-'));
const consoleIssues = [];
const pageErrors = [];
const failedRequests = [];

function watch(page, label) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      consoleIssues.push({ label, type: message.type(), text: message.text() });
    }
  });
  page.on('pageerror', (error) => pageErrors.push({ label, text: error.message }));
  page.on('requestfailed', (request) => failedRequests.push({
    label,
    url: request.url(),
    error: request.failure()?.errorText || '',
  }));
}

async function loginIfNeeded(page) {
  await page.goto(`${BASE}/#/login`, { waitUntil: 'commit', timeout: 45_000 });
  await page.waitForSelector('body', { timeout: 45_000 });
  const userInput = page.getByPlaceholder('请输入用户名').or(page.getByPlaceholder('用户名'));
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!page.url().includes('/login')) return;
    if (await userInput.count()) break;
    await page.waitForTimeout(250);
  }
  if (!(await userInput.count())) return;
  if (!USER || !PASSWORD) throw new Error('测试账号凭据未注入');
  await userInput.first().fill(USER);
  await page.getByPlaceholder(/请输入密码|密码/).first().fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).last().click();
  await page.waitForFunction(() => !location.hash.includes('/login'), null, { timeout: 20_000 });
  await page.waitForTimeout(1200);
}

async function openCareer(page) {
  await page.goto(`${BASE}/#/career`, { waitUntil: 'commit', timeout: 45_000 });
  try {
    await page.waitForSelector('.career-page', { timeout: 15_000 });
  } catch (error) {
    const snapshot = {
      url: page.url(),
      title: await page.title().catch(() => ''),
      text: (await page.locator('body').innerText().catch(() => '')).slice(0, 1200),
    };
    await page.screenshot({ path: path.join(OUT, 'career-source-live-failure.png'), fullPage: false });
    throw new Error(`求职工作台未加载: ${JSON.stringify(snapshot)}; ${error instanceof Error ? error.message : String(error)}`);
  }
  await page.waitForTimeout(800);
}

async function openImport(page) {
  const add = page.getByRole('button', { name: '添加岗位' }).first();
  await add.click();
  await page.waitForSelector('.career-source-sheet', { timeout: 10_000 });
  await page.waitForTimeout(300);
}

async function createResumeFixtures(page) {
  const lines = [
    '目标岗位：AI 应用平台工程师、高级后端工程师',
    '工作年限：6 年',
    '学历：本科',
    '期望城市：上海、杭州',
    '期望薪资：30K-40K',
    '技能：Java、Python、Agent、模型路由、Kubernetes',
    '- 统一 4 家模型供应商接口，推理成本下降 18%。',
    '- 负责 Agent 平台工具调用与审核链路。',
  ];
  const doc = new Document({
    sections: [{
      properties: {},
      children: [
        new Paragraph({ text: '职业简历', heading: HeadingLevel.TITLE }),
        ...lines.map((line) => new Paragraph({ children: [new TextRun(line)] })),
      ],
    }],
  });
  const docxPath = path.join(FIXTURE_DIR, 'career-resume.docx');
  await writeFile(docxPath, await Packer.toBuffer(doc));

  const pdfPage = await page.context().newPage();
  await pdfPage.setContent(`<!doctype html><html><body>
    <h1>职业简历 PDF</h1>
    <p>目标岗位：AI 应用平台工程师</p>
    <p>期望城市：上海</p>
    <p>期望薪资：35K</p>
    <p>技能：Java、Agent、模型路由</p>
    <p>统一 5 家模型供应商接口，推理成本下降 20%。</p>
  </body></html>`, { waitUntil: 'load' });
  const pdfPath = path.join(FIXTURE_DIR, 'career-resume.pdf');
  await writeFile(pdfPath, await pdfPage.pdf({ format: 'A4' }));
  await pdfPage.close();
  return { docxPath, pdfPath };
}

async function importResumeFixtures(page) {
  const { docxPath, pdfPath } = await createResumeFixtures(page);
  await page.locator('.career-tabs button').filter({ hasText: '简历资产' }).click();
  await page.waitForSelector('.career-vault-layout', { timeout: 10_000 });
  const input = page.locator('.career-panel input[type="file"][accept*=".docx"]').first();
  await input.setInputFiles(docxPath);
  await page.waitForFunction(() => document.body.innerText.includes('主简历已导入'), null, { timeout: 20_000 });
  await page.waitForTimeout(500);
  const afterDocx = await page.locator('.career-vault-table .row').count();
  await page.waitForTimeout(3_200);
  await page.locator('.career-panel input[type="file"][accept*=".docx"]').first().setInputFiles(pdfPath);
  await page.waitForSelector('.career-toast', { timeout: 20_000 });
  const pdfToast = await page.locator('.career-toast').innerText();
  if (pdfToast.includes('失败')) throw new Error(`PDF 主简历导入失败: ${pdfToast}`);
  await page.waitForTimeout(5_000);
  const afterPdf = await page.locator('.career-vault-table .row').count();
  if (afterDocx <= 0 || afterPdf <= 0 || !pdfToast.includes('生成 1 条候选证据')) {
    throw new Error(`DOCX/PDF 主简历导入证据数量异常: ${afterDocx} -> ${afterPdf}; toast=${pdfToast}`);
  }
}

async function saveDownload(page, trigger, filename) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 45_000 }),
    trigger(),
  ]);
  const target = path.join(FIXTURE_DIR, filename);
  await download.saveAs(target);
  return target;
}

async function verifyResumeExports(page) {
  await page.locator('.career-tabs button').filter({ hasText: '职位漏斗' }).click();
  await page.locator('.career-job-row').first().click();
  await page.getByRole('button', { name: '定制简历' }).click();
  await page.waitForSelector('.career-resume-sheet', { timeout: 10_000 });
  await page.getByRole('button', { name: '生成定制简历' }).click();
  await page.getByRole('button', { name: '核验简历' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('事实核验'), null, { timeout: 20_000 });
  const docx = await saveDownload(page, () => page.getByRole('button', { name: 'DOCX' }).click(), 'resume-export.docx');
  const pdf = await saveDownload(page, () => page.getByRole('button', { name: 'ATS PDF' }).click(), 'resume-export.pdf');
  await page.getByRole('button', { name: '保存简历版本' }).click();
  await page.waitForTimeout(500);
  return { docx, pdf };
}

async function verifyApplicationExports(page) {
  await page.getByRole('button', { name: '申请材料' }).first().click();
  await page.waitForSelector('.career-application-sheet', { timeout: 10_000 });
  const docx = await saveDownload(page, () => page.getByRole('button', { name: 'DOCX' }).click(), 'application-export.docx');
  const pdf = await saveDownload(page, () => page.getByRole('button', { name: 'PDF' }).click(), 'application-export.pdf');
  await page.getByRole('button', { name: '关闭申请材料' }).click();
  return { docx, pdf };
}

function overflow(page) {
  return page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ['--no-proxy-server'],
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  watch(page, 'desktop');
  await loginIfNeeded(page);
  await openCareer(page);
  await page.screenshot({ path: path.join(OUT, 'career-source-live-human-1440.png'), fullPage: false });

  const switchLabels = await page.locator('.workspace-lead-switch button').allTextContents();
  const switchCount = await page.locator('.workspace-lead-switch').count();
  if (switchCount !== 1) throw new Error(`全局工作方式切换数量异常: ${switchCount}`);
  if (!switchLabels.some((label) => label.includes('AI 协作')) || !switchLabels.some((label) => label.includes('求职台'))) {
    throw new Error(`统一切换器文案异常: ${switchLabels.join(' / ')}`);
  }

  await importResumeFixtures(page);
  await openImport(page);
  const desktopImportOverflow = await overflow(page);
  const sourceCount = await page.locator('.career-source-item').count();
  if (sourceCount < 10) throw new Error(`招聘渠道数量不足: ${sourceCount}`);
  if (desktopImportOverflow.document > desktopImportOverflow.viewport + 1) {
    throw new Error(`桌面导入弹窗横向溢出: ${JSON.stringify(desktopImportOverflow)}`);
  }
  await page.getByRole('button', { name: /国家大学生就业服务平台/ }).click();
  await page.waitForTimeout(12_000);
  const feedCount = await page.locator('.career-feed-job').count();
  if (!feedCount) {
    const feedError = [
      await page.locator('.career-form-error').first().innerText().catch(() => ''),
      await page.locator('.career-feed-empty').first().innerText().catch(() => ''),
      await page.locator('.career-feed-loading').first().innerText().catch(() => ''),
    ].filter(Boolean).join(' / ');
    await page.screenshot({ path: path.join(OUT, 'career-source-live-feed-failure.png'), fullPage: false });
    throw new Error(`公开岗位库未返回岗位: ${feedError}`);
  }
  await page.screenshot({ path: path.join(OUT, 'career-source-live-feed-1440.png'), fullPage: false });
  await page.getByRole('button', { name: /中国公共招聘网/ }).click();
  await page.waitForTimeout(8_000);
  const mohrssFeedCount = await page.locator('.career-feed-job').count();
  if (!mohrssFeedCount) throw new Error('中国公共招聘网岗位库未返回岗位');
  await page.screenshot({ path: path.join(OUT, 'career-source-live-feed-mohrss-1440.png'), fullPage: false });
  await page.locator('.career-feed-job input').first().check();
  await page.locator('.career-feed-panel footer .career-button.primary').click();
  await page.waitForFunction(() => document.querySelectorAll('.career-job-row').length > 0, null, { timeout: 45_000 });
  const resumeExports = await verifyResumeExports(page);
  const applicationExports = await verifyApplicationExports(page);

  await openImport(page);
  await page.getByRole('button', { name: /BOSS 直聘/ }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, 'career-source-live-import-1440.png'), fullPage: false });
  await page.getByRole('button', { name: '取消' }).click();
  await page.waitForTimeout(250);

  const ai = page.locator('.workspace-lead-switch button', { hasText: 'AI 协作' }).first();
  await ai.click();
  await page.waitForTimeout(500);
  await page.waitForSelector('.career-ai-workspace', { timeout: 10_000 });
  const aiEmpty = await page.locator('.career-ai-empty-state').count();
  await page.screenshot({
    path: path.join(OUT, aiEmpty ? 'career-source-live-ai-empty-1440.png' : 'career-source-live-ai-job-1440.png'),
    fullPage: false,
  });

  const storage = await context.storageState();
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: storage,
  });
  const mobile = await mobileContext.newPage();
  watch(mobile, 'mobile');
  await openCareer(mobile);
  await openImport(mobile);
  const mobileOverflow = await overflow(mobile);
  if (mobileOverflow.document > mobileOverflow.viewport + 1) {
    throw new Error(`移动导入弹窗横向溢出: ${JSON.stringify(mobileOverflow)}`);
  }
  const touchHeights = await mobile.locator('.career-source-sheet button').evaluateAll((buttons) => (
    buttons.map((button) => button.getBoundingClientRect().height).filter((height) => height > 0)
  ));
  if (touchHeights.some((height) => height < 40)) {
    throw new Error(`移动端存在小于 40px 的按钮: ${touchHeights.join(',')}`);
  }
  await mobile.screenshot({ path: path.join(OUT, 'career-source-live-import-390.png'), fullPage: false });
  await mobileContext.close();

  const narrowContext = await browser.newContext({
    viewport: { width: 320, height: 720 },
    storageState: storage,
  });
  const narrow = await narrowContext.newPage();
  watch(narrow, 'mobile-320');
  await openCareer(narrow);
  await openImport(narrow);
  const narrowOverflow = await overflow(narrow);
  if (narrowOverflow.document > narrowOverflow.viewport + 1) {
    throw new Error(`320px 导入弹窗横向溢出: ${JSON.stringify(narrowOverflow)}`);
  }
  await narrow.screenshot({ path: path.join(OUT, 'career-source-live-import-320.png'), fullPage: false });
  await narrowContext.close();
  await context.close();

  const filteredConsole = consoleIssues.filter((item) => !(
    /Download the Vue Devtools extension/i.test(item.text)
    || /\[desktop\].*(数据库初始化失败|降级挂载)/i.test(item.text)
    || /Unhandled error during execution of mounted hook/i.test(item.text)
    || /Failed to load resource: the server responded with a status of 404/i.test(item.text)
  ));
  const filteredPageErrors = pageErrors.filter((item) => !/reading 'keyring'/.test(item.text));
  const filteredRequests = failedRequests.filter((item) => !/favicon|hot-update|__vite/i.test(item.url));
  console.log(JSON.stringify({
    sourceCount,
    feedCount,
    mohrssFeedCount,
    resumeExports,
    applicationExports,
    switchLabels,
    desktopImportOverflow,
    mobileOverflow,
    narrowOverflow,
    consoleIssues: filteredConsole,
    pageErrors: filteredPageErrors,
    failedRequests: filteredRequests,
  }, null, 2));
  if (filteredConsole.length || filteredPageErrors.length || filteredRequests.length) process.exitCode = 2;
} finally {
  await browser.close();
}
