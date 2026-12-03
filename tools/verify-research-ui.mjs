import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromServer = createRequire(new URL('../apps/server/package.json', import.meta.url));
const { chromium } = requireFromServer('playwright');
const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = process.env.YZ_TEST_BASE || 'http://127.0.0.1:5173';
const USER = process.env.YZ_TEST_USER || '';
const PASSWORD = process.env.YZ_TEST_PASSWORD || '';
const CHROME = process.env.YZ_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(REPO_ROOT, 'docs/prototypes');
const consoleIssues = [];
const pageErrors = [];
const failedRequests = [];
const responseFailures = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function watchPage(page, label) {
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
  page.on('response', (response) => {
    if (response.status() >= 400) {
      responseFailures.push({ label, status: response.status(), url: response.url() });
    }
  });
}

async function loginIfNeeded(page) {
  await page.goto(`${BASE}/#/tools?tab=research`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  if (!page.url().includes('/login')) return;
  if (!USER || !PASSWORD) throw new Error('测试账号凭据未注入');
  await page.getByPlaceholder('请输入用户名').fill(USER);
  await page.getByPlaceholder('请输入密码').fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).last().click();
  await page.waitForFunction(() => !location.hash.includes('/login'), null, { timeout: 20_000 });
  await page.waitForTimeout(3500);
}

async function openResearchPage(page) {
  await page.goto(`${BASE}/#/tools?tab=research`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.tl-tabs', { timeout: 40_000 });
  const researchTab = page.getByRole('tab', { name: '联网调研' });
  if (await researchTab.count()) await researchTab.click();
  await page.waitForSelector('.research-connector', { timeout: 40_000 });
  await page.waitForFunction(() => {
    return document.body.innerText.includes('内置只读连接器已就绪');
  }, null, { timeout: 40_000 });
}

async function openCurrentLesson(page) {
  await page.goto(`${BASE}/#/learning-v2`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lv2', { timeout: 20_000 });
  if (!(await page.locator('.lv2-upnext').count())) {
    const humanEntry = page.getByRole('button', { name: '人工', exact: true }).first();
    if (await humanEntry.count()) {
      await humanEntry.click();
      await page.waitForTimeout(600);
    }
  }
  const upNext = page.locator('.lv2-upnext button').first();
  if (await upNext.count()) {
    await upNext.click();
  } else {
    const lesson = page.locator('[data-page="lesson"]').first();
    if (await lesson.count()) await lesson.click();
  }
  await page.waitForSelector('[data-learning-session]', { timeout: 20_000 });
}

async function accessibilitySummary(page) {
  return page.locator('button').evaluateAll((buttons) => buttons
    .filter((button) => {
      const text = (button.textContent || '').trim();
      const label = button.getAttribute('aria-label') || button.getAttribute('title') || '';
      return !text && !label;
    })
    .map((button) => button.outerHTML.slice(0, 200)));
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
watchPage(page, 'desktop');

try {
await loginIfNeeded(page);
await openResearchPage(page);
const desktopText = await page.locator('body').innerText();
if (!desktopText.includes('联网调研') || !desktopText.includes('research_search') || !desktopText.includes('无需安装')) {
  throw new Error('工具页缺少联网调研能力包');
}
await page.screenshot({ path: path.join(OUT, 'research-built-in-tools-1440.png'), fullPage: false });

const themeButton = page.locator('button[title="切换主题"]').first();
await themeButton.click();
await page.waitForTimeout(350);
const darkModeApplied = await page.evaluate(() => document.documentElement.dataset.theme === 'dark');
await page.screenshot({ path: path.join(OUT, 'research-built-in-tools-dark.png'), fullPage: false });
await themeButton.click();
await page.waitForTimeout(250);

await openCurrentLesson(page);
await page.locator('[aria-label="联网查证当前步骤"]').click();
await page.waitForSelector('.learning-research-drawer', { timeout: 10_000 });
await page.waitForTimeout(800);
const learningText = await page.locator('body').innerText();
if (!learningText.includes('联网调研') || !learningText.includes('言智内置只读连接器')) {
  throw new Error('学习态未打开联网查证抽屉');
}
const researchQuery = page.locator('.learning-research-form textarea');
await researchQuery.fill('五四运动 中国共产党成立 史料');
await page.locator('.learning-research-submit').click();
await page.waitForFunction(() => {
  return !!document.querySelector('.learning-research-results article')
    || !!document.querySelector('.learning-research-error');
}, null, { timeout: 45_000 });
const researchResultCount = await page.locator('.learning-research-results article').count();
const researchError = await page.locator('.learning-research-error').first().innerText().catch(() => '');
await page.screenshot({ path: path.join(OUT, 'research-built-in-learning-1440.png'), fullPage: false });

const desktopOverflow = await page.evaluate(() => ({
  viewport: window.innerWidth,
  scroll: document.documentElement.scrollWidth,
}));
const desktopA11y = await accessibilitySummary(page);
const storage = await context.storageState();

const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  storageState: storage,
});
const mobile = await mobileContext.newPage();
watchPage(mobile, 'mobile');
await mobile.goto(`${BASE}/#/learning-v2`, { waitUntil: 'domcontentloaded' });
await mobile.waitForSelector('.lv2', { timeout: 20_000 });
if (!(await mobile.locator('.lv2-upnext').count())) {
  const mobileHumanEntry = mobile.getByRole('button', { name: '人工', exact: true }).first();
  if (await mobileHumanEntry.count()) {
    await mobileHumanEntry.click();
    await mobile.waitForTimeout(600);
  }
}
const mobileUpNext = mobile.locator('.lv2-upnext button').first();
if (await mobileUpNext.count()) {
  await mobileUpNext.click();
} else {
  const mobileLesson = mobile.locator('[data-page="lesson"]').first();
  if (await mobileLesson.count()) await mobileLesson.click();
}
await mobile.waitForSelector('[data-learning-session]', { timeout: 20_000 });
await mobile.locator('[aria-label="联网查证当前步骤"]').click();
await mobile.waitForSelector('.learning-research-drawer', { timeout: 10_000 });
await mobile.waitForTimeout(500);
const mobileOverflow = await mobile.evaluate(() => ({
  viewport: window.innerWidth,
  scroll: document.documentElement.scrollWidth,
}));
await mobile.screenshot({ path: path.join(OUT, 'research-built-in-learning-mobile.png'), fullPage: false });

await Promise.race([mobileContext.close(), wait(2000)]);
await Promise.race([context.close(), wait(2000)]);

console.log(JSON.stringify({
  desktopOverflow,
  mobileOverflow,
  darkModeApplied,
  researchResultCount,
  researchError,
  desktopA11y,
  consoleIssues,
  pageErrors,
  failedRequests: failedRequests.filter((request) => !request.url.includes('favicon')),
  responseFailures: responseFailures.filter((response) => !response.url.includes('favicon')),
}, null, 2));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.race([browser.close(), wait(3000)]);
  process.exit(process.exitCode || 0);
}
