import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromServer = createRequire(new URL('../apps/server/package.json', import.meta.url));
const { chromium } = requireFromServer('playwright');
const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const BASE = process.env.YZ_TEST_BASE || 'http://127.0.0.1:5177';
const CHROME = process.env.YZ_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(REPO_ROOT, 'docs/prototypes');
const issues = [];

async function overflow(page) {
  return page.evaluate(() => ({
    viewport: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    panelWidth: document.querySelector('.research-connector')?.scrollWidth || 0,
  }));
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.on('console', (message) => {
  if (['error', 'warning'].includes(message.type())) issues.push(`${message.type()}: ${message.text()}`);
});
page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));

try {
  await page.goto(`${BASE}/#/tools?tab=research`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.research-auth-panel', { timeout: 45_000 });
  const label = page.locator('.research-auth-form input').first();
  const cookie = page.locator('.research-auth-form textarea');
  await label.fill('运行时验证账号');
  await cookie.fill('a1=public; web_session=fixture');
  await page.getByRole('button', { name: '保存连接' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('连接已保存'), null, { timeout: 15_000 });
  const leakedCookie = (await page.locator('body').innerText()).includes('web_session=fixture');
  const desktopOverflow = await overflow(page);
  await page.screenshot({ path: path.join(OUT, 'research-account-connected-1440.png'), fullPage: false });

  const storage = await context.storageState();
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: storage,
  });
  const mobile = await mobileContext.newPage();
  mobile.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) issues.push(`mobile ${message.type()}: ${message.text()}`);
  });
  await mobile.goto(`${BASE}/#/tools?tab=research`, { waitUntil: 'domcontentloaded' });
  await mobile.waitForSelector('.research-auth-panel', { timeout: 45_000 });
  const mobileOverflow = await overflow(mobile);
  await mobile.screenshot({ path: path.join(OUT, 'research-account-connected-390.png'), fullPage: false });
  await mobileContext.close();

  await page.getByRole('button', { name: '断开' }).click();
  console.log(JSON.stringify({
    leakedCookie,
    desktopOverflow,
    mobileOverflow,
    issues,
  }, null, 2));
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  process.exit(process.exitCode || 0);
}
