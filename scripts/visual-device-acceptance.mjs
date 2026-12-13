#!/usr/bin/env node
// 视觉学习端侧验收（真实 Chromium，不使用 mock 浏览器）：
//   桌面 / 桌面低端（CPU 降速）/ 移动 / 移动 320px 四个档位，
//   记录首帧、视觉模式可交互耗时、场景切换、动态场景帧率与横向溢出。
//
// 用法：
//   node scripts/visual-device-acceptance.mjs                     # 自带静态服务（离线，/api 返回 404）
//   node scripts/visual-device-acceptance.mjs --base=http://127.0.0.1:4173
//   node scripts/visual-device-acceptance.mjs --api=http://127.0.0.1:3199   # 把 /api 代理到真实 guest 后端
//   其他参数：--dist=apps/web/dist  --out=artifacts/visual-device-acceptance  --guest-stub=true|false
//
// 边界：
//   - 只验证本机真实 Chromium（系统 Chrome/Edge）；移动档位是浏览器视口 + CPU 降速，不等同真机。
//   - Android 端没有真机时固定标记「未验证」，不用浏览器模拟冒充。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '..', 'apps', 'server', 'package.json'));
const { chromium } = require('playwright');

const args = Object.fromEntries(
  process.argv.slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, value = 'true'] = item.slice(2).split('=');
      return [key, value];
    }),
);
const OUT = path.resolve(args.out || path.join(here, '..', 'artifacts', 'visual-device-acceptance'));
const DIST = path.resolve(args.dist || path.join(here, '..', 'apps', 'web', 'dist'));
const API_TARGET = args.api ? args.api.replace(/\/$/, '') : '';
const MODE_KEY = 'visual-learning';
const SCENES = ['thermal-transfer', 'mechanical-wave', 'magnetic-superposition', 'quadratic'];
/** 只有复用外部 multi 模式后端时才需要越过登录墙；自带离线静态服务时不需要。 */
const GUEST_STUB = args['guest-stub'] === 'true' || (args['guest-stub'] === undefined && !!args.base);

const PROFILES = [
  { key: 'desktop', label: '桌面 1440×900', viewport: { width: 1440, height: 900 }, mobile: false, cpuThrottle: 1 },
  { key: 'desktop-low', label: '桌面低端（CPU ×4 降速）', viewport: { width: 1440, height: 900 }, mobile: false, cpuThrottle: 4 },
  { key: 'mobile', label: '移动 390×844（CPU ×4 降速）', viewport: { width: 390, height: 844 }, mobile: true, cpuThrottle: 4 },
  { key: 'mobile-320', label: '移动 320×568（CPU ×4 降速）', viewport: { width: 320, height: 568 }, mobile: true, cpuThrottle: 4 },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
};

/** 静态服务 + SPA 回退；/api 默认 404 JSON，配置 --api 时转发到真实后端。 */
async function startStaticServer(root) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/api')) {
        if (!API_TARGET) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'offline', message: '验收静态服务未配置后端' }));
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const upstream = await fetch(`${API_TARGET}${url.pathname}${url.search}`, {
          method: req.method,
          headers: { 'content-type': req.headers['content-type'] || 'application/json' },
          body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : Buffer.concat(chunks),
        });
        const body = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, {
          'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        });
        res.end(body);
        return;
      }

      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.join(root, rel);
      if (!file.startsWith(root)) {
        res.writeHead(403);
        res.end();
        return;
      }
      try {
        const data = await fsp.readFile(file);
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      } catch {
        const html = await fsp.readFile(path.join(root, 'index.html'));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
      }
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

async function launchBrowser() {
  const attempts = [{}, { channel: 'chrome' }, { channel: 'msedge' }];
  let lastError = null;
  for (const option of attempts) {
    try {
      return await chromium.launch({ headless: true, ...option });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`真实 Chromium 不可用：${lastError?.message || String(lastError)}`);
}

async function measureFps(page, durationMs) {
  return page.evaluate((ms) => new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    function tick(now) {
      frames += 1;
      if (now - start >= ms) {
        resolve(Math.round((frames / ((now - start) / 1000)) * 10) / 10);
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), durationMs);
}

async function runProfile(browser, base, profile) {
  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.mobile ? 2 : 1,
    isMobile: profile.mobile,
    hasTouch: profile.mobile,
  });
  await context.addInitScript((modeKey) => {
    try {
      localStorage.setItem('yz:mode', modeKey);
    } catch {
      // 存储不可用时按路由自身推导模式。
    }
  }, MODE_KEY);

  if (GUEST_STUB) {
    await context.route('**/api/auth/status', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ mode: 'guest', authRequired: false, setupRequired: false }),
    }));
  }

  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`.slice(0, 300)));

  const client = await context.newCDPSession(page);
  if (profile.cpuThrottle > 1) {
    await client.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottle });
  }

  const result = {
    profile: profile.key,
    label: profile.label,
    viewport: profile.viewport,
    cpuThrottle: profile.cpuThrottle,
    ok: false,
    failures: [],
    overview: null,
    scenes: [],
    consoleErrors,
  };

  const started = Date.now();
  await page.goto(`${base}/#/${MODE_KEY}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  try {
    await page.waitForSelector('[data-visual-mode]', { timeout: 120_000 });
  } catch {
    result.failures.push('视觉学习模式未渲染（缺少 [data-visual-mode]）');
    result.hash = await page.evaluate(() => location.hash);
    result.bodyText = (await page.evaluate(() => document.body?.innerText || '')).slice(0, 300);
    await context.close();
    return result;
  }
  result.modeReadyMs = Date.now() - started;

  result.overview = await page.evaluate(() => {
    const paints = Object.fromEntries(
      performance.getEntriesByType('paint').map((entry) => [entry.name, Math.round(entry.startTime)]),
    );
    const doc = document.documentElement;
    const root = document.querySelector('[data-visual-mode]');
    return {
      paints,
      documentOverflowX: doc.scrollWidth - doc.clientWidth,
      containerOverflowX: root ? root.scrollWidth - root.clientWidth : null,
      sceneCount: document.querySelectorAll('[data-visual-scene]').length,
      sceneIds: [...document.querySelectorAll('[data-visual-scene]')]
        .map((node) => node.getAttribute('data-visual-scene')),
    };
  });
  if (result.overview.documentOverflowX > 0) {
    result.failures.push(`总览层横向溢出 ${result.overview.documentOverflowX}px`);
  }
  await page.screenshot({ path: path.join(OUT, `${profile.key}-overview.png`) });

  for (const sceneId of SCENES) {
    const scene = { sceneId, ok: false, failures: [] };
    const entry = page.locator(`[data-visual-scene="${sceneId}"]`);
    if ((await entry.count()) === 0) {
      scene.failures.push('总览未列出该场景');
      result.scenes.push(scene);
      continue;
    }
    const switchStarted = Date.now();
    await entry.first().click();
    try {
      await page.waitForSelector(`[data-visual-stage="${sceneId}"]`, { timeout: 60_000 });
    } catch {
      scene.failures.push('进入场景后未渲染舞台');
      result.scenes.push(scene);
      continue;
    }
    scene.switchMs = Date.now() - switchStarted;

    // 动态场景先尝试播放，再测帧率；静态场景直接测渲染帧率。
    const play = page.locator('.visual-time-control button').first();
    if ((await play.count()) > 0) {
      await play.click().catch(() => {});
      await page.waitForTimeout(300);
    }
    scene.fps = await measureFps(page, 3000);

    scene.layout = await page.evaluate(() => {
      const doc = document.documentElement;
      const stage = document.querySelector('[data-visual-stage]');
      const root = document.querySelector('[data-visual-mode]');
      return {
        documentOverflowX: doc.scrollWidth - doc.clientWidth,
        modeOverflowX: root ? root.scrollWidth - root.clientWidth : null,
        stageOverflowX: stage ? stage.scrollWidth - stage.clientWidth : null,
        stepTitle: document.querySelector('[data-visual-step-title]')?.textContent || null,
      };
    });
    if (scene.layout.documentOverflowX > 0) {
      scene.failures.push(`场景页横向溢出 ${scene.layout.documentOverflowX}px`);
    }
    await page.screenshot({ path: path.join(OUT, `${profile.key}-${sceneId}.png`) });
    scene.ok = scene.failures.length === 0;
    result.scenes.push(scene);

    const back = page.locator('[data-visual-back="overview"]');
    if ((await back.count()) > 0) {
      await back.first().click();
      await page.waitForSelector('[data-visual-overview]', { timeout: 30_000 }).catch(() => {});
    }
  }

  result.ok = result.failures.length === 0 && result.scenes.every((scene) => scene.ok);
  await context.close();
  return result;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  let server = null;
  let base = args.base ? args.base.replace(/\/$/, '') : '';
  if (!base) {
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      throw new Error(`未找到 web 产物：${DIST}（先执行 pnpm build:web）`);
    }
    server = await startStaticServer(DIST);
    base = server.origin;
  }

  const browser = await launchBrowser();
  const report = {
    generatedAt: new Date().toISOString(),
    base,
    servedFrom: server ? DIST : '外部服务',
    apiTarget: API_TARGET || '无（离线静态服务，/api 返回 404）',
    authStub: GUEST_STUB
      ? '/api/auth/status 返回 guest 桩（仅用于越过外部 multi 模式后端的登录墙）'
      : '未使用',
    browser: {
      version: browser.version(),
      channel: 'playwright-chromium / 系统 Chrome / 系统 Edge 依次回退',
      headless: true,
    },
    host: {
      platform: `${os.platform()} ${os.release()}`,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model || 'unknown',
      totalMemGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    },
    profiles: [],
    android: {
      verified: false,
      reason: '本机没有 Android 真机；移动档位是真实 Chromium 视口 + CPU 降速，不能冒充 Android 端验证。',
    },
  };

  try {
    for (const profile of PROFILES) {
      report.profiles.push(await runProfile(browser, base, profile));
    }
  } finally {
    await browser.close();
    if (server) await new Promise((resolve) => server.server.close(resolve));
  }

  report.ok = report.profiles.every((profile) => profile.ok);
  fs.writeFileSync(path.join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  for (const profile of report.profiles) {
    const scenes = profile.scenes
      .map((scene) => `${scene.sceneId}:${scene.ok ? 'ok' : 'fail'}${scene.fps ? `@${scene.fps}fps` : ''}`)
      .join(' ');
    console.log(`[${profile.ok ? 'PASS' : 'FAIL'}] ${profile.label} ready=${profile.modeReadyMs ?? '-'}ms ${scenes}`);
    for (const failure of profile.failures) console.log(`    - ${failure}`);
    for (const scene of profile.scenes) {
      for (const failure of scene.failures) console.log(`    - ${scene.sceneId}: ${failure}`);
    }
  }
  console.log(`报告：${path.join(OUT, 'report.json')}`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
