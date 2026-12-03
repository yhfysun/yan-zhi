import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromServer = createRequire(new URL('../apps/server/package.json', import.meta.url));
const { chromium } = requireFromServer('playwright');
const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = process.env.YZ_TEST_BASE || 'http://localhost:5174';
const USER = process.env.YZ_TEST_USER || '';
const PASSWORD = process.env.YZ_TEST_PASSWORD || '';
const CONVERSATION_ID = process.env.YZ_TEST_CONV_ID || 'conv-research-ui-fixture-20261203';
const CHROME = process.env.YZ_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(REPO_ROOT, 'docs/prototypes');
const consoleIssues = [];
const pageErrors = [];
const failedRequests = [];
const responseFailures = [];

function watchPage(page) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      consoleIssues.push({ type: message.type(), text: message.text() });
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failedRequests.push({
    url: request.url(),
    error: request.failure()?.errorText || '',
  }));
  page.on('response', (response) => {
    if (response.status() >= 400) responseFailures.push({ status: response.status(), url: response.url() });
  });
}

async function loginIfNeeded(page, target) {
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  if (!page.url().includes('/login')) return;
  if (!USER || !PASSWORD) throw new Error('测试账号凭据未注入');
  await page.getByPlaceholder('请输入用户名').fill(USER);
  await page.getByPlaceholder('请输入密码').fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).last().click();
  await page.waitForFunction(() => !location.hash.includes('/login'), null, { timeout: 20_000 });
  await page.waitForTimeout(2000);
}

async function overflowSnapshot(page) {
  return page.evaluate(() => ({
    viewport: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    panelWidth: document.querySelector('.research-sources-panel')?.scrollWidth || 0,
    panelClientWidth: document.querySelector('.research-sources-panel')?.clientWidth || 0,
  }));
}

async function openResearchPanel(page) {
  const closeContext = page.locator('.context-sidebar.open button[aria-label="关闭上下文栏"]').first();
  if (await closeContext.isVisible().catch(() => false)) {
    await closeContext.evaluate((button) => button.click());
    await page.waitForTimeout(200);
  }
  if (await page.locator('.research-sources-panel').isVisible().catch(() => false)) return;
  const trigger = page.locator('.research-round-sources').first();
  if (await trigger.count()) await trigger.click();
  await page.waitForSelector('.research-sources-panel', { timeout: 15_000 });
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
watchPage(page);

try {
  const targetUrl = `${BASE}/#/chat/${CONVERSATION_ID}`;
  await loginIfNeeded(page, targetUrl);
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.messages', { timeout: 30_000 });
  await page.waitForSelector('.research-tool-step, .research-round-sources', { timeout: 30_000 });
  await openResearchPanel(page);
  await page.waitForSelector('.research-source-card', { timeout: 30_000 });
  const processSummary = page.locator('.agent-process-summary.is-clickable').last();
  if (await processSummary.count()) {
    await processSummary.click();
    await page.waitForSelector('.research-tool-step', { timeout: 15_000 });
  }

  const desktop = {
    cards: await page.locator('.research-source-card').count(),
    groups: await page.locator('.research-group').count(),
    citations: await page.locator('.research-citation').count(),
    toolSteps: await page.locator('.research-tool-step').count(),
    hasRawJson: await page.locator('.tool-item-body pre.tool-item-json').filter({ hasText: '"items"' }).count(),
    overflow: await overflowSnapshot(page),
  };
  await page.screenshot({ path: path.join(OUT, 'research-chat-sources-1440.png'), fullPage: false });

  const initialReadState = {
    bodyVisible: await page.locator('.research-source-body').count(),
    truncatedVisible: await page.getByText('内容已截断', { exact: true }).count(),
  };
  const readButton = page.locator('.research-source-actions button').first();
  if (await readButton.count()) {
    await readButton.click();
    await page.waitForFunction(() => {
      const button = document.querySelector('.research-source-actions button');
      return !!document.querySelector('.research-source-body, .research-source-error')
        && !button?.classList.contains('is-loading');
    }, null, { timeout: 45_000 });
  }
  const readState = {
    bodyVisible: await page.locator('.research-source-body').count(),
    errorVisible: await page.locator('.research-source-error').count(),
    truncatedVisible: await page.getByText('内容已截断', { exact: true }).count(),
  };
  await page.screenshot({ path: path.join(OUT, 'research-chat-read-1440.png'), fullPage: false });

  const storage = await context.storageState();
  const responsive = {};
  for (const width of [1024, 390, 375, 320]) {
    const responsiveContext = await browser.newContext({
      viewport: { width, height: width <= 390 ? 844 : 900 },
      storageState: storage,
    });
    await responsiveContext.addInitScript(() => {
      localStorage.setItem('yz_context_sidebar_open', '0');
    });
    const responsivePage = await responsiveContext.newPage();
    watchPage(responsivePage);
    await responsivePage.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await responsivePage.waitForSelector('.research-round-sources', { timeout: 30_000 });
    await openResearchPanel(responsivePage);
    await responsivePage.waitForSelector('.research-source-card', { timeout: 15_000 });
    responsive[width] = await overflowSnapshot(responsivePage);
    await responsivePage.screenshot({
      path: path.join(OUT, `research-chat-sources-${width}.png`),
      fullPage: false,
    });
    await responsiveContext.close();
  }

  console.log(JSON.stringify({
    desktop,
    initialReadState,
    readState,
    responsive,
    consoleIssues,
    pageErrors,
    failedRequests: failedRequests.filter((request) => !request.url.includes('favicon')),
    responseFailures: responseFailures.filter((response) => !response.url.includes('favicon')),
  }, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(OUT, 'research-chat-failure.png'), fullPage: false }).catch(() => {});
  console.error(JSON.stringify({
    error: error instanceof Error ? error.message : String(error),
    url: page.url(),
    body: (await page.locator('body').innerText().catch(() => '')).slice(0, 1200),
    responseFailures,
    pageErrors,
    consoleIssues,
  }, null, 2));
  process.exitCode = 1;
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  process.exit(process.exitCode || 0);
}
