#!/usr/bin/env node
// 桌面端 CSP 必须用 `--cdp=<port>` 连接真实 Electron 页面复验；普通 Chromium 不会经过主进程响应头注入。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const require = createRequire(path.join(repo, 'apps', 'server', 'package.json'));
const { loadPlaywright, findChromium } = require(path.join(here, 'find-chromium.cjs'));
const { chromium } = loadPlaywright(repo);

function readLocalEnv() {
  try {
    const raw = fs.readFileSync(path.join(repo, '.env.local'), 'utf8');
    return Object.fromEntries(
      raw.split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#') && line.includes('='))
        .map((line) => {
          const at = line.indexOf('=');
          return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '')];
        }),
    );
  } catch {
    return {};
  }
}

const localEnv = readLocalEnv();
const args = Object.fromEntries(
  process.argv.slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, value = 'true'] = item.slice(2).split('=');
      return [key, value];
    }),
);
const cdp = String(args.cdp || process.env.YANZHI_ACCEPTANCE_CDP || '').trim();
const base = String(process.env.YANZHI_ACCEPTANCE_BASE || 'http://127.0.0.1:1420').replace(/\/$/, '');
const outDir = path.join(repo, 'artifacts', 'cnc-manual-acceptance');
const username = localEnv.YANZHI_DEV_USERNAME || 'yanZhiPower';
const password = localEnv.YANZHI_DEV_PASSWORD || '';

async function login() {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.token) {
    throw new Error(`登录失败（${response.status}）：${payload.error || '未返回 token'}`);
  }
  return String(payload.token);
}

async function launchBrowser() {
  const executablePath = findChromium();
  const attempts = [
    ...(executablePath ? [{ executablePath }] : []),
    {},
    { channel: 'chrome' },
    { channel: 'msedge' },
  ];
  let lastError;
  for (const option of attempts) {
    try {
      return await chromium.launch({
        headless: true,
        args: ['--use-gl=swiftshader', '--enable-webgl'],
        ...option,
      });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Chromium 不可用：${lastError?.message || String(lastError)}`);
}

async function assertImageNotBlank(file) {
  const stats = await sharp(file).stats();
  const channel = stats.channels[0];
  if (!channel || channel.stdev < 3 || stats.entropy < 0.5) {
    throw new Error(`截图疑似空白：${path.basename(file)}`);
  }
}

function factsVolume(text) {
  const match = String(text).match(/体积\s*([0-9.]+)\s*cm³/);
  return match ? Number(match[1]) : 0;
}

async function installBlobExportCapture(page) {
  await page.evaluate(() => {
    const entries = [];
    Object.defineProperty(window, '__yzAcceptanceBlobExports', {
      value: entries,
      configurable: true,
    });
    const originalCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = originalCreateObjectURL(blob);
      const entry = {
        url,
        fileName: '',
        type: blob.type,
        size: blob.size,
        text: null,
      };
      entries.push(entry);
      void blob.text()
        .then((text) => { entry.text = text; })
        .catch((error) => { entry.error = String(error); });
      return url;
    };
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click() {
      const entry = [...entries].reverse().find((item) => item.url === this.href);
      if (entry) entry.fileName = this.download || '';
      return originalClick.call(this);
    };
  });
}

async function captureExport(page, trigger, label) {
  if (!cdp) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      trigger(),
    ]);
    const file = path.join(outDir, download.suggestedFilename());
    await download.saveAs(file);
    return { file, text: await fsp.readFile(file, 'utf8') };
  }

  const start = await page.evaluate(() => window.__yzAcceptanceBlobExports.length);
  await trigger();
  const handle = await page.waitForFunction(
    (offset) => {
      const entries = window.__yzAcceptanceBlobExports.slice(offset);
      return entries.find((item) => (
        item.fileName
        && typeof item.text === 'string'
        && item.size > 0
      )) || false;
    },
    start,
    { timeout: 60_000 },
  );
  const entry = await handle.jsonValue();
  const file = path.join(outDir, entry.fileName || `${label}.bin`);
  await fsp.writeFile(file, entry.text, 'utf8');
  return { file, text: entry.text };
}

await fsp.mkdir(outDir, { recursive: true });
const token = await login();
const browser = cdp ? await chromium.connectOverCDP(cdp) : await launchBrowser();
let context;
let page;
if (cdp) {
  context = browser.contexts()[0];
  if (!context) throw new Error(`CDP ${cdp} 没有可用的 Electron 浏览器上下文`);
  page = context.pages().find((item) => item.url().startsWith(base))
    || context.pages()[0]
    || await context.newPage();
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.evaluate((authToken) => {
    try {
      localStorage.setItem('auth_token', authToken);
      localStorage.removeItem('yz.cnc-studio.workspace.v1');
    } catch {
      // ignore
    }
  }, token);
} else {
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-CN',
  });
  await context.addInitScript(({ authToken }) => {
    try {
      localStorage.setItem('auth_token', authToken);
    } catch {
      // ignore
    }
  }, { authToken: token });
  page = await context.newPage();
}
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(error.message));

let result;
let failure = null;
try {
  await page.goto(`${base}/#/cnc-studio`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  });
  if (cdp) await installBlobExportCapture(page);
  await page.getByText('数控工作室', { exact: false }).first().waitFor({ timeout: 120_000 });
  await page.getByRole('button', { name: '手动建模', exact: true }).click({ timeout: 120_000 });
  await page.getByText('特征树', { exact: true }).waitFor({ timeout: 60_000 });
  await page.getByText('OCCT B-Rep', { exact: true }).waitFor({ timeout: 45_000 });
  await page.waitForTimeout(400);

  const initialFacts = await page.locator('.cad-facts-grid').innerText();
  const initialVolume = factsVolume(initialFacts);
  await page.getByRole('button', { name: '编辑二维草图', exact: true }).click();
  await page.getByRole('dialog', { name: '二维草图编辑' }).waitFor({ timeout: 10_000 });
  const sketchShot = path.join(outDir, 'sketch-editor-1440.png');
  await page.screenshot({ path: sketchShot, fullPage: false });
  await assertImageNotBlank(sketchShot);
  const handle = page.locator('.sketch-handle circle').first();
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error('素描控制点没有渲染出来');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 36, handleBox.y + handleBox.height / 2 - 20, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    (previousVolume) => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return !document.querySelector('.cad-stage__busy')
        && Boolean(facts)
        && Math.abs(volume - previousVolume) > 0.05
        && !document.body.textContent?.includes('重建失败');
    },
    initialVolume,
    { timeout: 30_000 },
  );

  const beforeFacts = await page.locator('.cad-facts-grid').innerText();
  const beforeVolume = factsVolume(beforeFacts);
  await page.getByRole('button', { name: '切除孔', exact: true }).click();
  await page.getByText('2 个特征', { exact: false }).waitFor({ timeout: 15_000 });
  await page.waitForFunction(
    (previousVolume) => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return !document.querySelector('.cad-stage__busy')
        && Boolean(facts)
        && volume > 0
        && volume < previousVolume - 0.05
        && !document.body.textContent?.includes('重建失败');
    },
    beforeVolume,
    { timeout: 30_000 },
  );
  const afterHole = await page.locator('.cad-facts-grid').innerText();
  const manualShot = path.join(outDir, 'manual-modeling-1440.png');
  await page.screenshot({ path: manualShot, fullPage: false });
  await assertImageNotBlank(manualShot);

  await page.getByRole('button', { name: '圆角', exact: true }).click();
  await page.getByText('选择边', { exact: true }).waitFor({ timeout: 10_000 });
  const canvasBox = await page.locator('.cad-stage canvas').boundingBox();
  if (!canvasBox) throw new Error('CAD 视口没有渲染 canvas');
  let singleEdgeFilletCreated = false;
  for (const [rx, ry] of [[0.49, 0.53], [0.59, 0.53], [0.55, 0.57], [0.46, 0.56]]) {
    await page.mouse.click(
      canvasBox.x + canvasBox.width * rx,
      canvasBox.y + canvasBox.height * ry,
    );
    await page.waitForTimeout(180);
    if (await page.locator('.cad-tree-row').count() >= 3) {
      singleEdgeFilletCreated = true;
      break;
    }
  }
  if (!singleEdgeFilletCreated) {
    throw new Error('在视口里没有点选到可用于圆角的 B-Rep 边');
  }
  await page.waitForFunction(
    () => !document.querySelector('.cad-stage__busy')
      && !document.body.textContent?.includes('重建失败'),
    null,
    { timeout: 30_000 },
  );
  await page.keyboard.press('Control+z');
  await page.getByText('2 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(120);
  await page.waitForFunction(
    (expectedVolume) => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return !document.querySelector('.cad-stage__busy')
        && Math.abs(volume - expectedVolume) < 0.02
        && facts.includes('268 面')
        && !document.body.textContent?.includes('重建失败');
    },
    factsVolume(afterHole),
    { timeout: 30_000 },
  );

  const stepExport = await captureExport(
    page,
    () => page.getByRole('button', { name: '导出可编辑 STEP', exact: true }).click(),
    'step',
  );
  const stepFile = stepExport.file;
  const stepText = stepExport.text;
  if (!stepText.startsWith('ISO-10303-21')) {
    throw new Error('STEP 下载内容缺少 ISO-10303-21 文件头');
  }

  const stlExport = await captureExport(
    page,
    () => page.keyboard.press('Control+e'),
    'stl',
  );
  const stlFile = stlExport.file;
  const stlText = stlExport.text;
  if (!stlText.startsWith('solid ') || !stlText.includes('endsolid')) {
    throw new Error('STL 下载内容不是完整 ASCII STL');
  }

  const jsonExport = await captureExport(
    page,
    () => page.getByRole('button', { name: 'JSON', exact: true }).click(),
    'project-json',
  );
  const jsonFile = jsonExport.file;
  const project = JSON.parse(jsonExport.text);
  if (project.version !== 2 || project.modelMode !== 'manual' || project.cad?.features?.length !== 2) {
    throw new Error('手动建模项目 JSON 没有携带 v2 CAD 特征文档');
  }

  await page.getByRole('button', { name: '仿真', exact: true }).click();
  await page.getByRole('button', { name: '运行线性静力分析', exact: true }).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: '运行线性静力分析', exact: true }).click();
  await page.getByText('求解结果', { exact: true }).waitFor({ timeout: 60_000 });
  await page.getByText('各向同性线性静力近似', { exact: true }).waitFor({ timeout: 10_000 });
  const simulationFacts = await page.locator('.cad-fea-results').innerText();
  const simulationShot = path.join(outDir, 'linear-fea-result-1440.png');
  await page.screenshot({ path: simulationShot, fullPage: false });
  await assertImageNotBlank(simulationShot);

  await page.getByRole('button', { name: '建模', exact: true }).click();
  await page.waitForTimeout(120);
  await page.getByRole('button', { name: '移动/旋转', exact: true }).click();
  await page.getByText('3 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(120);
  await page.waitForFunction(
    () => !document.querySelector('.cad-stage__busy')
      && !document.body.textContent?.includes('重建失败'),
    null,
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: '镜像', exact: true }).click();
  await page.getByText('4 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(120);
  await page.getByRole('button', { name: '线性阵列', exact: true }).click();
  await page.getByText('5 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.waitForFunction(
    (minimumVolume) => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return !document.querySelector('.cad-stage__busy')
        && volume > minimumVolume
        && !document.body.textContent?.includes('重建失败');
    },
    factsVolume(afterHole) * 3.5,
    { timeout: 30_000 },
  );
  await page
    .locator('input[type="file"][accept=".step,.stp,.stl"]')
    .setInputFiles(stepFile);
  await page.getByText('6 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(120);
  await page.waitForFunction(
    (minimumVolume) => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return !document.querySelector('.cad-stage__busy')
        && volume > minimumVolume
        && !document.body.textContent?.includes('重建失败');
    },
    factsVolume(afterHole) * 4.8,
    { timeout: 30_000 },
  );
  const multiBodyShot = path.join(outDir, 'multi-body-pattern-import-1440.png');
  await page.screenshot({ path: multiBodyShot, fullPage: false });
  await assertImageNotBlank(multiBodyShot);
  await page.keyboard.press('F2');
  const focusedAfterF2 = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') || '',
  );
  if (focusedAfterF2 !== '特征名称') {
    throw new Error('F2 没有聚焦当前特征名称输入框');
  }
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.press('f');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+z');
  await page.getByText('5 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.keyboard.press('Control+y');
  await page.getByText('6 个特征', { exact: false }).waitFor({ timeout: 10_000 });
  await page.keyboard.press('Delete');
  await page.getByText('5 个特征', { exact: false }).waitFor({ timeout: 10_000 });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '建模', exact: true }).click();
  await page.waitForTimeout(300);
  const mobileShot = path.join(outDir, 'manual-modeling-390x844.png');
  await page.screenshot({ path: mobileShot, fullPage: false });
  await assertImageNotBlank(mobileShot);
  const mobileNoOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  if (!mobileNoOverflow) throw new Error('390px 视口出现横向溢出');
  const mobileLayout = await page.evaluate(() => {
    const right = document.querySelector('.cad-side--right');
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect().toJSON?.() || null;
    return {
      media1120: matchMedia('(max-width: 1120px)').matches,
      rightClass: right?.className || '',
      rightTransform: right ? getComputedStyle(right).transform : '',
      rightRect: right?.getBoundingClientRect().toJSON?.() || null,
      pageRect: rect('.cnc-page'),
      hostRect: rect('.cnc-manual-host'),
      manualRect: rect('.cad-manual'),
    };
  });

  let stlPage;
  if (cdp) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => localStorage.removeItem('yz.cnc-studio.workspace.v1'));
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 });
    stlPage = page;
  } else {
    stlPage = await context.newPage();
    stlPage.on('dialog', (dialog) => dialog.accept());
    await stlPage.goto(`${base}/#/cnc-studio`, {
      waitUntil: 'domcontentloaded',
      timeout: 120_000,
    });
  }
  await stlPage.getByText('数控工作室', { exact: false }).first().waitFor({ timeout: 120_000 });
  await stlPage.getByRole('button', { name: '手动建模', exact: true }).click();
  await stlPage.getByText('OCCT B-Rep', { exact: true }).waitFor({ timeout: 45_000 });
  if (cdp) {
    const chooser = stlPage.waitForEvent('filechooser');
    await stlPage.getByRole('button', { name: '导入 STL', exact: true }).click();
    await chooser;
    stlPage.once('dialog', (dialog) => dialog.accept());
    await stlPage
      .locator('input[type="file"][accept=".step,.stp,.stl"]')
      .setInputFiles(stlFile);
  } else {
    const [stlChooser] = await Promise.all([
      stlPage.waitForEvent('filechooser'),
      stlPage.getByRole('button', { name: '导入 STL', exact: true }).click(),
    ]);
    await stlChooser.setFiles(stlFile);
  }
  await stlPage.waitForTimeout(120);
  await stlPage.waitForFunction(
    () => {
      const facts = document.querySelector('.cad-facts-grid')?.textContent?.trim() || '';
      const match = facts.match(/体积\s*([0-9.]+)\s*cm³/);
      const volume = match ? Number(match[1]) : 0;
      return document.querySelector('.cad-tree-main strong')?.textContent?.includes('导入 STL')
        && !document.querySelector('.cad-stage__busy')
        && volume > 1
        && volume < 50
        && !document.body.textContent?.includes('重建失败');
    },
    null,
    { timeout: 45_000 },
  );
  const stlImportFacts = await stlPage.locator('.cad-facts-grid').innerText();
  const stlShot = path.join(outDir, 'stl-mesh-import-1440.png');
  await stlPage.screenshot({ path: stlShot, fullPage: false });
  await assertImageNotBlank(stlShot);
  if (!cdp) await stlPage.close();

  const bodyText = await page.locator('body').innerText();
  if (/重建失败|求解失败/.test(bodyText)) {
    throw new Error('页面出现 CAD 或仿真失败状态');
  }
  const relevantErrors = consoleErrors.filter((line) => /worker|wasm|occt|cad|fea|uncaught/i.test(line));
  if (relevantErrors.length) {
    throw new Error(`浏览器控制台出现相关错误：${relevantErrors.join(' | ')}`);
  }

  result = {
    ok: true,
    connection: cdp ? `CDP ${cdp}` : 'headless Chromium',
    url: page.url(),
    beforeFacts,
    afterHole,
    simulationFacts,
    screenshots: [sketchShot, manualShot, simulationShot, multiBodyShot, mobileShot, stlShot],
    stlImportFacts,
    mobileLayout,
    downloads: { step: stepFile, stl: stlFile, project: jsonFile },
    consoleErrors,
  };
} catch (error) {
  failure = error;
  const failureShot = path.join(outDir, 'manual-modeling-failure.png');
  await page.screenshot({ path: failureShot, fullPage: false }).catch(() => {});
  result = {
    ok: false,
    connection: cdp ? `CDP ${cdp}` : 'headless Chromium',
    url: page.url(),
    error: error instanceof Error ? error.message : String(error),
    consoleErrors,
    failureShot,
  };
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (failure) process.exitCode = 1;
