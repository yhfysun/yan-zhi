#!/usr/bin/env node
// 模式分类与功能页面巡检（真实 Chromium + 真实 dev 后端）。
// 覆盖：全部模式页、核心功能页、插件工作台、桌面分类面板、移动分类面板与移动设置入口。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const require = createRequire(path.join(repo, 'apps', 'server', 'package.json'));
const { loadPlaywright, findChromium } = require(path.join(here, 'find-chromium.cjs'));
const { chromium } = loadPlaywright(repo);

const args = Object.fromEntries(
  process.argv.slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, value = 'true'] = item.slice(2).split('=');
      return [key, value];
    }),
);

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
const BASE = String(args.base || (args.cdp ? 'http://127.0.0.1:1420' : 'http://127.0.0.1:5173')).replace(/\/$/, '');
const USERNAME = String(args.username || process.env.YANZHI_DEV_USERNAME || localEnv.YANZHI_DEV_USERNAME || 'yanZhiPower');
const PASSWORD = String(args.password || process.env.YANZHI_DEV_PASSWORD || localEnv.YANZHI_DEV_PASSWORD || '');
const OUT = path.resolve(args.out || path.join(repo, 'artifacts', 'mode-navigation-acceptance'));
const FRESH_RELOAD = args['full-reload'] === 'true';

const modesCatalog = JSON.parse(fs.readFileSync(path.join(repo, 'build', 'modes.catalog.json'), 'utf8'));
const mobileCatalog = JSON.parse(fs.readFileSync(path.join(repo, 'build', 'mobile.catalog.json'), 'utf8'));

const MODE_ROUTE_ENTRIES = Object.entries(modesCatalog.modes).map(([key, value]) => ({
  path: value.route,
  mode: key,
  label: value.label,
  kind: 'mode',
}));
const WEB_DESKTOP_MODE_ROUTES = MODE_ROUTE_ENTRIES.filter((entry) => {
  const def = modesCatalog.modes[entry.mode];
  return !def.desktopOnly && entry.mode !== 'dev';
});

const DESKTOP_CORE_ROUTES = [
  ['/home', '首页'],
  ['/efficiency', '效率'],
  ['/news', '资讯'],
  ['/sentiment', '舆情'],
  ['/browser', '浏览器'],
  ['/agents', '智能体'],
  ['/skills', 'Skill'],
  ['/tools', '工具与连接'],
  ['/knowledge', '知识库'],
  ['/data-sources', '数据源'],
  ['/ontologies', '本体'],
  ['/sql-console', 'SQL 控制台'],
  ['/page-assets', '页面资产'],
  ['/memory', '记忆'],
  ['/models', '模型平台'],
  ['/connections', 'IM 连接'],
  ['/peers', '客户端节点'],
  ['/team', '团队工作台'],
  ['/plugins', '插件管理'],
  ['/settings', '设置'],
  ['/contacts', '通讯录'],
  ['/mail', '邮件'],
  ['/ui-design', 'UI 设计工作台'],
  ['/scheduled-tasks', '定时任务'],
  ['/task-board', '任务看板'],
  ['/publish-queue', '发布中心'],
  ['/chat-hub', '消息中心'],
  ['/diff', '对比中心'],
  ['/license-manage', '授权管理'],
  ['/system-monitor', '资源监控'],
  ['/admin/workspaces', '企业管理'],
  ['/admin/workspace', '企业空间'],
  ['/admin/enterprise', '平台工作台'],
  ['/admin/users', '平台用户'],
  ['/admin/orgs', '平台组织'],
  ['/admin/roles', '平台角色'],
  ['/admin/custom-requests', '推广中心'],
  ['/admin/design-image-requests', '生图记录'],
  ['/admin/security', '安全与入口'],
].map(([route, label]) => ({ path: route, mode: 'office', label, kind: 'core' }));

const MOBILE_ALLOWED_MODE_KEYS = new Set(mobileCatalog.profiles.default.modes);
const MOBILE_MODE_ROUTES = MODE_ROUTE_ENTRIES.filter((entry) => MOBILE_ALLOWED_MODE_KEYS.has(entry.mode));
const MOBILE_CORE_ROUTES = [
  ['/home', '首页'],
  ['/efficiency', '效率'],
  ['/news', '资讯'],
  ['/sentiment', '舆情'],
  ['/settings', '设置'],
  ['/models', '模型平台'],
  ['/agents', '智能体'],
  ['/skills', 'Skill'],
  ['/tools', '工具与连接'],
  ['/page-assets', '页面资产'],
  ['/memory', '记忆'],
  ['/plugins', '插件管理'],
  ['/ui-design', 'UI 设计工作台'],
  ['/contacts', '通讯录'],
  ['/mail', '邮件'],
  ['/publish-queue', '发布中心'],
  ['/scheduled-tasks', '定时任务'],
  ['/task-board', '任务看板'],
  ['/chat-hub', '消息中心'],
].map(([route, label]) => ({ path: route, mode: 'office', label, kind: 'core' }));

const MOBILE_320_ROUTES = [
  ...MOBILE_MODE_ROUTES,
  ...MOBILE_CORE_ROUTES.filter((entry) =>
    ['/settings', '/models', '/agents', '/skills', '/tools', '/ui-design', '/plugins', '/page-assets', '/efficiency', '/news'].includes(entry.path),
  ),
];

const ALL_PROFILES = [
  {
    key: 'web',
    label: 'Web 桌面 1440×900',
    viewport: { width: 1440, height: 900 },
    mobile: false,
    desktopPlatform: false,
    routes: [...WEB_DESKTOP_MODE_ROUTES, ...DESKTOP_CORE_ROUTES],
    interactions: ['desktop-mode-picker-web'],
  },
  {
    key: 'desktop-platform',
    label: '桌面平台 1440×900',
    viewport: { width: 1440, height: 900 },
    mobile: false,
    desktopPlatform: true,
    routes: [...MODE_ROUTE_ENTRIES, ...DESKTOP_CORE_ROUTES],
    interactions: ['desktop-mode-picker-platform'],
  },
  {
    key: 'mobile',
    label: '移动 390×844',
    viewport: { width: 390, height: 844 },
    mobile: true,
    routes: [...MOBILE_MODE_ROUTES, ...MOBILE_CORE_ROUTES],
    interactions: ['mobile-mode-picker', 'mobile-feature-entry'],
  },
  {
    key: 'mobile-320',
    label: '移动 320×568',
    viewport: { width: 320, height: 568 },
    mobile: true,
    routes: MOBILE_320_ROUTES,
    interactions: ['mobile-mode-picker-320'],
  },
];
const defaultProfiles = args.cdp ? 'desktop-platform' : 'web,mobile,mobile-320';
const requestedProfiles = String(args.profiles || defaultProfiles)
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
const PROFILES = requestedProfiles.length
  ? ALL_PROFILES.filter((profile) => requestedProfiles.includes(profile.key))
  : ALL_PROFILES;

const hashPath = (url) => {
  try {
    const hash = new URL(url).hash || '#/';
    return hash.replace(/^#/, '').split('?')[0] || '/';
  } catch {
    return '/';
  }
};
let navigationSeq = 0;

function freshRouteUrl(route) {
  navigationSeq += 1;
  if (!FRESH_RELOAD) return `${BASE}/#${route}`;
  return `${BASE}/?acceptance=${Date.now()}-${navigationSeq}#${route}`;
}

function routeMatches(actual, expected) {
  if (actual === expected) return true;
  if (expected === '/office' && actual === '/chat') return true;
  if (expected === '/' && actual === '/chat') return true;
  return false;
}

async function login() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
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
      return await chromium.launch({ headless: true, ...option });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`真实 Chromium 不可用：${lastError?.message || String(lastError)}`);
}

async function createPage(browser, profile, token) {
  if (browser.contexts().length) {
    const context = browser.contexts()[0];
    const page = context.pages().find((item) => item.url().startsWith(BASE))
      || context.pages()[0]
      || await context.newPage();
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.evaluate((authToken) => localStorage.setItem('auth_token', authToken), token);
    return { context, page, ownedContext: false };
  }
  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.mobile ? 2 : 1,
    isMobile: profile.mobile,
    hasTouch: profile.mobile,
    locale: 'zh-CN',
  });
  await context.addInitScript(({ authToken }) => {
    try {
      localStorage.setItem('auth_token', authToken);
    } catch {
      // ignore
    }
  }, { authToken: token });
  return { context, page: await context.newPage(), ownedContext: true };
}

async function inspectRoute(page, profile, entry, sink) {
  const result = {
    path: entry.path,
    label: entry.label,
    kind: entry.kind,
    ok: false,
    actualPath: '',
    title: '',
    failures: [],
    consoleErrors: [],
    pageErrors: [],
    badResponses: [],
    httpErrors: [],
  };

  try {
    await page.evaluate((mode) => localStorage.setItem('yz:mode', mode), entry.mode);
  } catch {
    // 首次打开前尚未建立同源上下文时，由路由守卫自行同步模式。
  }
  await page.goto(freshRouteUrl(entry.path), { waitUntil: 'domcontentloaded', timeout: 120_000 });
  try {
    await page.waitForFunction(() => {
      const shell = document.querySelector('[data-yz-id="app-shell"]');
      const main = document.querySelector('[data-yz-id="app-main-content"]');
      const fallback = document.querySelector('.rf-page');
      return !!shell && !!main && main.children.length > 0 && !fallback;
    }, null, { timeout: 90_000 });
    await page.waitForTimeout(650);
  } catch {
    result.failures.push('页面外壳或主体内容未渲染，或落到了 RouteFallback');
  }

  const snapshot = await page.evaluate(() => ({
    actualPath: location.hash.replace(/^#/, '').split('?')[0] || '/',
    title: document.querySelector('.mobile-topbar-title, .page-title, h1')?.textContent?.trim() || document.title,
    textLength: document.body.innerText.trim().length,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    fallback: !!document.querySelector('.rf-page'),
    loginVisible: !!document.querySelector('form input[type="password"]'),
  }));
  result.actualPath = snapshot.actualPath;
  result.title = snapshot.title;
  if (!routeMatches(snapshot.actualPath, entry.path)) {
    result.failures.push(`路由发生非预期跳转：${snapshot.actualPath}`);
  }
  if (snapshot.fallback) result.failures.push('显示了 RouteFallback');
  if (snapshot.loginVisible) result.failures.push('页面落到了登录页');
  if (snapshot.textLength < 8) result.failures.push('页面正文为空');
  if (snapshot.overflowX > 1) result.failures.push(`页面横向溢出 ${snapshot.overflowX}px`);
  result.consoleErrors = sink.consoleErrors.splice(0);
  result.pageErrors = sink.pageErrors.splice(0);
  result.badResponses = sink.badResponses.splice(0);
  result.httpErrors = sink.httpErrors.splice(0);
  if (result.pageErrors.length) result.failures.push(`pageerror：${result.pageErrors[0]}`);
  if (result.consoleErrors.length) result.failures.push(`console.error：${result.consoleErrors[0]}`);
  if (result.badResponses.length) result.failures.push(`API 5xx：${result.badResponses[0]}`);
  result.ok = result.failures.length === 0;
  return result;
}

async function openRoute(page, route, timeout = 90_000) {
  await page.goto(freshRouteUrl(route), { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(() => {
    const shell = document.querySelector('[data-yz-id="app-shell"]');
    const main = document.querySelector('[data-yz-id="app-main-content"]');
    return !!shell && !!main && main.children.length > 0 && !document.querySelector('.rf-page');
  }, null, { timeout });
  await page.waitForTimeout(500);
}

async function runDesktopModePicker(page, desktopPlatform) {
  const check = { name: 'desktop-mode-picker', ok: false, failures: [] };
  await openRoute(page, '/chat');
  const trigger = page.locator('.titlebar-mode-switcher .mode-switcher');
  await trigger.hover();
  await page.locator('.mode-picker').waitFor({ state: 'visible', timeout: 10_000 });
  const groupCount = await page.locator('.mode-group-tab').count();
  if (groupCount < 4) check.failures.push(`桌面模式分类只有 ${groupCount} 组`);
  await page.locator('.mode-group-tab').filter({ hasText: '专业工作' }).click();
  const workText = await page.locator('.mode-picker-pane').innerText();
  if (!workText.includes('测试')) {
    check.failures.push('专业工作分类缺少测试模式');
  }
  if (desktopPlatform && !workText.includes('开发')) {
    check.failures.push('桌面平台专业工作分类缺少开发模式');
  }
  await page.screenshot({ path: path.join(OUT, 'desktop-mode-picker.png'), fullPage: false });
  await page.locator('.brand-home').click();
  await page.waitForFunction(() => location.hash.replace(/^#/, '').split('?')[0] === '/home', null, {
    timeout: 10_000,
  });
  await page.locator('.home-page').waitFor({ state: 'visible', timeout: 20_000 });
  check.ok = check.failures.length === 0;
  return check;
}

async function runMobileModePicker(page, profile) {
  const check = { name: `mobile-mode-picker-${profile.viewport.width}`, ok: false, failures: [] };
  const baseline = profile.viewport.width === 320 ? '/qa' : '/qa';
  await openRoute(page, baseline);
  await page.locator('.mode-pill').click();
  await page.locator('.mode-sheet').waitFor({ state: 'visible', timeout: 10_000 });
  const tabLabels = await page.locator('.mode-sheet-tab').allInnerTexts();
  for (const expected of ['全部', '办公与运营', '专业工作', '学习与职业', '创意与娱乐']) {
    if (!tabLabels.some((label) => label.includes(expected))) {
      check.failures.push(`移动分类缺少「${expected}」`);
    }
  }
  const overflow = await page.evaluate(() => {
    const sheet = document.querySelector('.mode-sheet');
    if (!sheet) return 999;
    const box = sheet.getBoundingClientRect();
    return Math.max(document.documentElement.scrollWidth - window.innerWidth, Math.round(box.right - window.innerWidth));
  });
  if (overflow > 1) check.failures.push(`移动模式面板横向溢出 ${overflow}px`);
  await page.locator('.mode-sheet-tab').filter({ hasText: '学习与职业' }).click();
  const optionText = await page.locator('.mode-sheet-list').innerText();
  if (!optionText.includes('学习') || !optionText.includes('视觉学习') || !optionText.includes('求职')) {
    check.failures.push('学习与职业分类缺少应有模式');
  }
  await page.screenshot({ path: path.join(OUT, `${profile.key}-mode-picker.png`), fullPage: false });
  check.ok = check.failures.length === 0;
  return check;
}

async function runMobileFeatureEntry(page) {
  const check = { name: 'mobile-feature-entry', ok: false, failures: [] };
  await openRoute(page, '/settings');
  const featureGroup = page.locator('.settings-group-row').filter({ hasText: '功能与扩展' });
  if (!(await featureGroup.count())) {
    check.failures.push('移动设置首层没有「功能与扩展」入口');
    return check;
  }
  await featureGroup.click();
  await page.locator('.mobile-feature-pane').waitFor({ state: 'visible', timeout: 10_000 });
  const featureText = await page.locator('.mobile-feature-pane').innerText();
  if (!featureText.includes('UI 设计工作台')) {
    check.failures.push('已启用的 UI 设计工作台没有出现在功能入口');
  }
  await page.screenshot({ path: path.join(OUT, 'mobile-feature-entry.png'), fullPage: false });
  const uiRow = page.locator('.mobile-feature-row').filter({ hasText: 'UI 设计工作台' });
  if (await uiRow.count()) {
    await uiRow.click();
    await page.locator('.uid-page').waitFor({ state: 'visible', timeout: 60_000 });
    if (hashPath(page.url()) !== '/ui-design') check.failures.push(`UI 设计入口跳转错误：${hashPath(page.url())}`);
    const back = page.locator('[aria-label="返回设置"]');
    if (!(await back.count())) {
      check.failures.push('UI 设计页缺少返回设置按钮');
    } else {
      await back.click();
      await page.locator('.mobile-feature-pane').waitFor({ state: 'visible', timeout: 10_000 });
    }
  }
  check.ok = check.failures.length === 0;
  return check;
}

async function runProfile(browser, profile, token) {
  const { context, page, ownedContext } = await createPage(browser, profile, token);
const sink = { consoleErrors: [], pageErrors: [], badResponses: [], httpErrors: [] };
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    sink.consoleErrors.push(message.text().slice(0, 500));
  });
  page.on('pageerror', (error) => sink.pageErrors.push(String(error?.message || error).slice(0, 500)));
  page.on('response', (response) => {
    const url = response.url();
    if (!url.includes('/api/')) return;
    if (response.status() >= 400) {
      sink.httpErrors.push(`${response.status()} ${new URL(url).pathname}`);
    }
    if (response.status() >= 500) {
      sink.badResponses.push(`${response.status()} ${new URL(url).pathname}`);
    }
  });

  const result = {
    key: profile.key,
    label: profile.label,
    viewport: profile.viewport,
    routes: [],
    interactions: [],
    ok: false,
  };

  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    for (const entry of profile.routes) {
      sink.consoleErrors.length = 0;
      sink.pageErrors.length = 0;
      sink.badResponses.length = 0;
      sink.httpErrors.length = 0;
      result.routes.push(await inspectRoute(page, profile, entry, sink));
    }
    for (const interaction of profile.interactions) {
      try {
        if (interaction === 'desktop-mode-picker-web') {
          result.interactions.push(await runDesktopModePicker(page, false));
        } else if (interaction === 'desktop-mode-picker-platform') {
          result.interactions.push(await runDesktopModePicker(page, true));
        } else if (interaction === 'mobile-mode-picker' || interaction === 'mobile-mode-picker-320') {
          result.interactions.push(await runMobileModePicker(page, profile));
        } else if (interaction === 'mobile-feature-entry') {
          result.interactions.push(await runMobileFeatureEntry(page));
        }
      } catch (error) {
        result.interactions.push({
          name: interaction,
          ok: false,
          failures: [String(error?.message || error)],
        });
      }
    }
  } finally {
    if (ownedContext) await context.close();
  }
  result.ok = result.routes.every((route) => route.ok) && result.interactions.every((item) => item.ok);
  return result;
}

async function main() {
  await fsp.mkdir(OUT, { recursive: true });
  const token = await login();
  const browser = args.cdp
    ? await chromium.connectOverCDP(String(args.cdp))
    : await launchBrowser();
  const report = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    connection: args.cdp ? `CDP ${args.cdp}` : 'headless Chromium',
    browser: browser.version(),
    profiles: [],
    ok: false,
  };
  try {
    for (const profile of PROFILES) {
      const result = await runProfile(browser, profile, token);
      report.profiles.push(result);
      const passed = result.routes.filter((route) => route.ok).length;
      console.log(`[${result.ok ? 'PASS' : 'FAIL'}] ${result.label} routes=${passed}/${result.routes.length}`);
      for (const route of result.routes.filter((item) => !item.ok)) {
        console.log(`  - ${route.path}: ${route.failures.join('；')}`);
      }
      for (const interaction of result.interactions.filter((item) => !item.ok)) {
        console.log(`  - ${interaction.name}: ${interaction.failures.join('；')}`);
      }
    }
  } finally {
    await browser.close();
  }
  report.ok = report.profiles.every((profile) => profile.ok);
  await fsp.writeFile(path.join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`报告：${path.join(OUT, 'report.json')}`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
