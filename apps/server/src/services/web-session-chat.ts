import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Locator, Page } from 'playwright';
import {
  findTiancaiWebSessionModel,
  isTiancaiGptImageModel,
  type ChatChunk,
  type Message,
  type WebSessionConfig,
} from '@yan-zhi/shared';
import { db, dataDir } from '../db.js';
import { decrypt } from '../utils/crypto.js';
import {
  buildWebSessionPrompt,
  isHostedVerifiedTiancaiConfig,
  parseStoredWebSessionConfig,
} from './web-session-config.js';
import { getExecutionProfile, isHostedNetworkProfile } from '../execution-profile.js';
import { currentRequestExecutionProfile } from './request-provenance.js';
import { freshGeneratedImageSources } from './web-session-image-detect.js';
import { KeyedMutex } from './keyed-mutex.js';

interface WebSessionRuntime {
  context: BrowserContext;
  page: Page;
  queue: Promise<void>;
  lastUsedAt: number;
  idleTimer?: NodeJS.Timeout;
}

interface WebSessionCredential {
  username: string;
  password: string;
}

const runtimes = new Map<string, WebSessionRuntime>();
const PROFILE_IDLE_MS = 10 * 60_000;
const hostedRuntimeMutex = new KeyedMutex();

export class WebSessionQuotaError extends Error {
  readonly status = 429;
  readonly code = 'WEB_SESSION_QUOTA_EXCEEDED';

  constructor(message: string) {
    super(message);
    this.name = 'WebSessionQuotaError';
  }
}

function browserExecutable(): string | undefined {
  const explicit = String(process.env.YZ_WEB_SESSION_CHROME || '').trim();
  const candidates = [
    explicit,
    process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '',
    process.platform === 'win32' ? 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' : '',
    process.platform === 'win32' && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
    process.platform === 'win32' ? 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe' : '',
    process.platform === 'win32' ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' : '',
    process.platform === 'linux' ? '/usr/bin/google-chrome' : '',
    process.platform === 'linux' ? '/usr/bin/google-chrome-stable' : '',
    process.platform === 'linux' ? '/usr/bin/chromium' : '',
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '',
  ].filter(Boolean);
  return candidates.find((candidate) => {
    try { return fs.existsSync(candidate); } catch { return false; }
  });
}

function safeProfileId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
}

function profileDirFor(platformId: string): string {
  return path.join(dataDir, 'web-session-profiles', safeProfileId(platformId));
}

async function closeRuntime(platformId: string): Promise<void> {
  const runtime = runtimes.get(platformId);
  if (!runtime) return;
  runtimes.delete(platformId);
  if (runtime.idleTimer) clearTimeout(runtime.idleTimer);
  await runtime.context.close().catch(() => {});
}

function scheduleIdleClose(platformId: string, runtime: WebSessionRuntime): void {
  if (runtime.idleTimer) clearTimeout(runtime.idleTimer);
  runtime.idleTimer = setTimeout(() => {
    if (Date.now() - runtime.lastUsedAt >= PROFILE_IDLE_MS) {
      void closeRuntime(platformId);
    }
  }, PROFILE_IDLE_MS + 1_000);
  runtime.idleTimer.unref?.();
}

async function getRuntime(platformId: string): Promise<WebSessionRuntime> {
  if (isHostedNetworkProfile(currentRequestExecutionProfile() || getExecutionProfile())) {
    const platform = currentPlatform(platformId);
    const config = parseStoredWebSessionConfig(platform.headers_json);
    if (!isHostedVerifiedTiancaiConfig(config)) {
      throw new Error('网络版禁止在 Web 后端启动 Chromium 网页会话；请改用在绑定本机壳执行的浏览器能力，或使用 API 模型。');
    }
  }
  const existing = runtimes.get(platformId);
  if (existing && !existing.page.isClosed()) return existing;
  if (existing) await closeRuntime(platformId);

  const { chromium } = await import('playwright');
  const profileDir = profileDirFor(platformId);
  await fs.promises.mkdir(profileDir, { recursive: true });
  const executablePath = browserExecutable();
  const launchOptions: Parameters<typeof chromium.launchPersistentContext>[1] = {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    acceptDownloads: false,
    timeout: 45_000,
    args: [
      '--disable-blink-features=AutomationControlled',
      ...(process.platform === 'linux'
        ? [
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-extensions',
            '--no-sandbox',
            '--renderer-process-limit=1',
            '--js-flags=--max-old-space-size=256',
          ]
        : []),
    ],
    ...(executablePath ? { executablePath } : {}),
  };
  let context: BrowserContext;
  if (executablePath) {
    try {
      context = await chromium.launchPersistentContext(profileDir, launchOptions);
    } catch (error: any) {
      throw new Error(
        `网页会话浏览器启动失败（${executablePath}）：${error?.message || error}。`
        + '请关闭占用该浏览器配置的进程，或通过 YZ_WEB_SESSION_CHROME 指定可用的 Chrome/Edge。',
      );
    }
  } else {
    try {
      context = await chromium.launchPersistentContext(profileDir, launchOptions);
    } catch (error: any) {
      throw new Error(
        `未检测到系统 Chrome/Edge，且 Playwright Chromium 不可用：${error?.message || error}。`
        + '请安装 Chrome/Edge，或设置 YZ_WEB_SESSION_CHROME 指向浏览器可执行文件。',
      );
    }
  }
  const page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(60_000);
  const runtime: WebSessionRuntime = {
    context,
    page,
    queue: Promise.resolve(),
    lastUsedAt: Date.now(),
  };
  runtimes.set(platformId, runtime);
  scheduleIdleClose(platformId, runtime);
  return runtime;
}

async function acquireRuntime(platformId: string): Promise<{ runtime: WebSessionRuntime; release: () => Promise<void> }> {
  const hosted = isHostedNetworkProfile(currentRequestExecutionProfile() || getExecutionProfile());
  let releaseHostedQueue: (() => void) | null = null;
  if (hosted) {
    releaseHostedQueue = await hostedRuntimeMutex.acquire(platformId);
  }
  let runtime: WebSessionRuntime;
  try {
    runtime = await getRuntime(platformId);
  } catch (error) {
    releaseHostedQueue?.();
    throw error;
  }
  let release!: () => void;
  const previous = runtime.queue;
  runtime.queue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  runtime.lastUsedAt = Date.now();
  scheduleIdleClose(platformId, runtime);
  let released = false;
  return {
    runtime,
    release: async () => {
      if (released) return;
      released = true;
      runtime.lastUsedAt = Date.now();
      release();
      if (hosted) {
        try {
          await closeRuntime(platformId);
        } finally {
          releaseHostedQueue?.();
        }
      }
    },
  };
}

async function firstVisible(page: Page, selector: string): Promise<Locator | null> {
  if (!selector.trim()) return null;
  const locators = page.locator(selector);
  const count = await locators.count().catch(() => 0);
  for (let index = 0; index < count; index++) {
    const locator = locators.nth(index);
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return null;
}

async function visible(page: Page, selector: string): Promise<boolean> {
  return !!(await firstVisible(page, selector));
}

async function clickIfVisible(page: Page, selector: string): Promise<boolean> {
  const locator = await firstVisible(page, selector);
  if (!locator) return false;
  try {
    await locator.evaluate((element) => (element as HTMLElement).click());
  } catch {
    await locator.click({ force: true }).catch(() => {});
  }
  return true;
}

async function clickWhenVisible(page: Page, selector: string, timeoutMs: number): Promise<boolean> {
  if (!selector.trim()) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await clickIfVisible(page, selector)) return true;
    await page.waitForTimeout(300);
  }
  return false;
}

async function dismissConsent(page: Page, config: WebSessionConfig, waitMs = 5_000): Promise<void> {
  if (!config.selectors.consent) return;
  const deadline = Date.now() + waitMs;
  let clickedOnce = false;
  while (Date.now() < deadline) {
    const clicked = await clickIfVisible(page, config.selectors.consent);
    if (clicked) {
      clickedOnce = true;
      await page.waitForTimeout(500);
      continue;
    }
    if (clickedOnce) return;
    await page.waitForTimeout(300);
  }
}

async function loginIfNeeded(
  page: Page,
  config: WebSessionConfig,
  credential: WebSessionCredential,
): Promise<void> {
  if (!(await visible(page, config.selectors.password))) return;
  const username = await firstVisible(page, config.selectors.username);
  const password = await firstVisible(page, config.selectors.password);
  if (!username || !password) {
    throw new Error('网页会话需要登录，但未识别到账号或密码输入框');
  }
  await username.fill(credential.username);
  await password.fill(credential.password);
  const submit = await firstVisible(page, config.selectors.submit);
  if (submit) {
    await submit.click();
  } else {
    await password.press('Enter');
  }
  await page.waitForTimeout(4_000);
  if (await visible(page, config.selectors.password)) {
    throw new Error('网页会话登录失败，请检查账号密码或站点验证码');
  }
}

async function preparePage(
  page: Page,
  config: WebSessionConfig,
  credential: WebSessionCredential,
): Promise<boolean> {
  await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(1_000);
  await loginIfNeeded(page, config, credential);

  await page.goto(config.chatUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2_000);
  await loginIfNeeded(page, config, credential);
  await clickIfVisible(page, config.selectors.enterApp);
  await page.waitForTimeout(2_000);
  await dismissConsent(page, config);
  const newChatClicked = await clickWhenVisible(page, config.selectors.newChat, 2_000);
  await page.waitForTimeout(800);
  await dismissConsent(page, config, 3_000);
  return newChatClicked;
}

async function selectTiancaiModel(page: Page, config: WebSessionConfig, modelId: string): Promise<void> {
  if (config.preset !== 'tiancai' || !modelId) return;
  const preset = findTiancaiWebSessionModel(modelId);
  if (!preset) return;
  const trigger = await firstVisible(page, config.selectors.modelTrigger);
  if (!trigger) throw new Error('网页会话未找到模型切换按钮');
  const currentLabel = (await trigger.innerText().catch(() => ''))
    .replace(/^GPT-/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const wantedLabel = preset.label.replace(/^GPT-/i, '').trim().toLowerCase();
  if (currentLabel && currentLabel.includes(wantedLabel)) return;
  await trigger.click({ force: true });
  await page.waitForTimeout(600);

  if (preset.group) {
    const group = page.locator(`[data-nextc-group="${preset.group}"]`).last();
    if (!(await group.isVisible().catch(() => false))) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error(`网页会话未找到模型分组：${preset.group}`);
    }
    await group.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600);
  }

  const openMenus = page.locator('[role="menu"][data-state="open"]');
  const groupedScope = preset.group
    ? page.locator(`[data-nextc-group-content="${preset.group}"]`).last()
    : null;
  const scope = groupedScope && await groupedScope.isVisible().catch(() => false)
    ? groupedScope
    : openMenus.last();
  const item = scope
    .getByText(preset.label, { exact: true })
    .locator('xpath=ancestor::*[@role="menuitemradio"][1]')
    .first();
  if (!(await item.isVisible().catch(() => false))) {
    await page.keyboard.press('Escape').catch(() => {});
    throw new Error(`网页会话未找到模型：${preset.label}`);
  }
  await item.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
}

async function fillPrompt(
  page: Page,
  selector: string,
  prompt: string,
): Promise<void> {
  const target = await firstVisible(page, selector);
  if (!target) {
    throw new Error('网页会话未找到聊天输入框，请检查输入框选择器');
  }
  try {
    await target.fill(prompt);
  } catch {
    await target.click({ force: true });
    await target.fill(prompt);
  }
}

async function submitPrompt(page: Page, config: WebSessionConfig): Promise<void> {
  const send = await firstVisible(page, config.selectors.send);
  if (send) {
    try {
      await send.evaluate((element) => (element as HTMLElement).click());
    } catch {
      await send.click({ force: true });
    }
    return;
  }
  await page.keyboard.press('Enter');
}

/**
 * 页面级图片快照。天材改版后生成图未必继续挂在旧的 assistant img 选择器下面，
 * 因此在提交前后比较“页面上可见的大图”，比写死单个 DOM 路径更稳。
 */
async function collectVisibleImageSources(page: Page, minSide = 120): Promise<string[]> {
  return page.evaluate(({ minimum }) => {
    const seen = new Set<string>();
    for (const element of Array.from(document.querySelectorAll('img'))) {
      const rect = element.getBoundingClientRect();
      if (rect.width < minimum || rect.height < minimum) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') <= 0) continue;
      const candidates = [
        element.currentSrc,
        element.getAttribute('src'),
        element.getAttribute('data-src'),
        element.getAttribute('data-original'),
      ];
      for (const raw of candidates) {
        const src = String(raw || '').trim();
        if (/^(https?:\/\/|data:image\/|blob:)/i.test(src)) {
          seen.add(src);
          break;
        }
      }
    }
    return [...seen];
  }, { minimum: minSide });
}

function imageMimeType(value: string | undefined): string {
  const normalized = String(value || '').split(';')[0].trim().toLowerCase();
  return normalized.startsWith('image/') ? normalized : 'image/png';
}

/**
 * 天材的参考图预览、生成图都可能来自 blob 或鉴权对象存储。
 * 结果判定必须拿到真实图片内容做比较，不能只比较页面临时 URL。
 */
async function resolvePageImageDataUrl(page: Page, source: string): Promise<string> {
  if (/^data:image\//i.test(source)) return source;
  if (!/^blob:/i.test(source)) {
    try {
      const response = await page.context().request.get(source, { timeout: 30_000 });
      if (response.ok()) {
        const buffer = await response.body();
        if (buffer.length) {
          const mimeType = imageMimeType(response.headers()['content-type']);
          return `data:${mimeType};base64,${buffer.toString('base64')}`;
        }
      }
    } catch {
      /* 页面内 fetch 再兜底一次 */
    }
  }
  const dataUrl = await page.evaluate(async (imageSource) => {
    try {
      const response = await fetch(imageSource, { credentials: 'include' });
      if (!response.ok) return '';
      const blob = await response.blob();
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('读取网页图片失败'));
        reader.readAsDataURL(blob);
      });
    } catch {
      return '';
    }
  }, source).catch(() => '');
  return /^data:image\//i.test(dataUrl) ? dataUrl : '';
}

/**
 * 在浏览器里把参考图和候选图缩成 32×32 RGB 指纹并比较。
 * 这样不依赖服务端原生图像库，也能识别换 URL、缩尺寸和重新编码后的同一张参考图。
 */
async function inspectGeneratedCandidate(
  page: Page,
  referenceDataUrl: string,
  candidateDataUrl: string,
): Promise<{ nearDuplicate: boolean; pngBase64: string } | null> {
  return page.evaluate(async ({ reference, candidate }) => {
    const loadImage = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = document.createElement('img');
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = source;
    });
    const fingerprint = (image: HTMLImageElement): Uint8ClampedArray => {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 32;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('无法创建图片指纹画布');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    try {
      const candidateImage = await loadImage(candidate);
      if (reference) {
        const referenceImage = await loadImage(reference);
        const left = fingerprint(referenceImage);
        const right = fingerprint(candidateImage);
        let difference = 0;
        let channels = 0;
        for (let index = 0; index + 3 < left.length; index += 4) {
          for (let channel = 0; channel < 3; channel += 1) {
            difference += Math.abs(left[index + channel] - right[index + channel]);
            channels += 1;
          }
        }
        if (channels > 0 && difference / (channels * 255) <= 0.04) {
          return { nearDuplicate: true, pngBase64: '' };
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = candidateImage.naturalWidth || 1024;
      canvas.height = candidateImage.naturalHeight || 1024;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法创建结果图导出画布');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(candidateImage, 0, 0);
      return {
        nearDuplicate: false,
        pngBase64: canvas.toDataURL('image/png').split(',')[1] || '',
      };
    } catch {
      return null;
    }
  }, { reference: referenceDataUrl, candidate: candidateDataUrl }).catch(() => null);
}

function decodeReferenceImageDataUrl(dataUrl: string): {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  extension: string;
} {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/i.exec(dataUrl.trim());
  if (!match) throw new Error('参考图必须是 PNG、JPEG 或 WebP 的 data URL');
  const mimeType = match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp';
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > 12 * 1024 * 1024) {
    throw new Error('参考图为空或超过 12MB');
  }
  return {
    buffer,
    mimeType,
    extension: mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png',
  };
}

/**
 * 天材聊天页自带隐藏的图片上传控件，上传完成后会在输入区生成 oss 图片预览。
 * 等待新预览出现再提交提示词，避免提示词先于参考图送达。
 */
async function attachReferenceImage(
  page: Page,
  config: WebSessionConfig,
  dataUrl: string,
): Promise<Set<string>> {
  if (config.preset !== 'tiancai') {
    throw new Error('当前网页会话尚未验证参考图上传，请改用支持图生图的 API 模型或天材 AI');
  }
  const image = decodeReferenceImageDataUrl(dataUrl);
  const uploadInput = (await page.locator('#upload-photos').count())
    ? page.locator('#upload-photos').first()
    : page.locator('input[type="file"][accept*="image"]').first();
  if (!(await page.locator('input[type="file"]').count())) {
    throw new Error('天材图片上传入口不可用，页面可能已更新，请检查网页会话模板');
  }
  const beforeUpload = new Set(await collectVisibleImageSources(page, 1));
  await uploadInput.setInputFiles({
    name: `design-reference-${Date.now()}.${image.extension}`,
    mimeType: image.mimeType,
    buffer: image.buffer,
  });
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    const current = await collectVisibleImageSources(page, 1);
    const added = current.filter((src) => !beforeUpload.has(src));
    if (added.length) {
      await page.waitForTimeout(600);
      const settled = await collectVisibleImageSources(page, 1);
      return new Set(settled.filter((src) => !beforeUpload.has(src)));
    }
  }
  throw new Error('天材参考图上传超时：没有检测到图片预览，请稍后重试');
}

function assistantText(page: Page, selector: string): Promise<string> {
  return page.locator(selector).last().innerText({ timeout: 2_000 })
    .then((text) => text.replace(/\u200b/g, '').trim())
    .catch(() => '');
}

async function* streamAnswer(
  page: Page,
  config: WebSessionConfig,
  signal?: AbortSignal,
): AsyncIterable<string> {
  const deadline = Date.now() + config.responseTimeoutMs;
  let previous = '';
  let stableSince = Date.now();
  let sawText = false;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      if (config.selectors.stop) {
        await clickIfVisible(page, config.selectors.stop);
      }
      const error = new Error('网页会话请求已中止');
      error.name = 'AbortError';
      throw error;
    }
    await page.waitForTimeout(180);
    const current = await assistantText(page, config.selectors.assistant);
    if (current) sawText = true;
    if (current !== previous) {
      if (current.startsWith(previous)) {
        const delta = current.slice(previous.length);
        if (delta) yield delta;
      }
      previous = current;
      stableSince = Date.now();
    }
    const stopVisible = config.selectors.stop ? await visible(page, config.selectors.stop) : false;
    const stableFor = Date.now() - stableSince;
    if (sawText && !stopVisible && stableFor >= (config.selectors.stop ? 2_500 : 4_000)) return;
  }
  if (sawText) return;
  throw new Error('网页会话等待回答超时，请检查页面是否出现验证码、登录失效或发送按钮未生效');
}

function currentPlatform(platformId: string): any {
  const row = db.prepare('SELECT * FROM platform WHERE id = ?').get(platformId) as any;
  if (!row) throw new Error('网页会话平台不存在');
  if (row.protocol !== 'web-session') throw new Error('该平台不是网页会话协议');
  return row;
}

function loadCredential(platform: any): WebSessionCredential {
  let headers: any = {};
  try { headers = JSON.parse(platform.headers_json || '{}'); } catch {}
  const credentialId = String(headers?.webSessionCredentialId || '').trim();
  if (!credentialId) throw new Error('网页会话凭证未配置，请重新编辑平台并填写账号密码');
  const row = db.prepare(
    'SELECT username, password_enc FROM saved_password WHERE id = ? AND user_id = ?',
  ).get(credentialId, platform.user_id) as any;
  if (!row) throw new Error('网页会话凭证已删除，请重新编辑平台并填写账号密码');
  return {
    username: String(row.username || ''),
    password: decrypt(String(row.password_enc || '')),
  };
}

function shanghaiWindowKeys(now = new Date()): { day: string; hour: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value || '00';
  const day = `${value('year')}-${value('month')}-${value('day')}`;
  return { day, hour: `${day}T${value('hour')}` };
}

function consumeWebSessionQuota(platformId: string, config: WebSessionConfig): void {
  const keys = shanghaiWindowKeys();
  const checks = [
    { kind: 'day', key: keys.day, limit: config.quota.dailyLimit, label: '今日' },
    { kind: 'hour', key: keys.hour, limit: config.quota.hourlyLimit, label: '本小时' },
  ];
  const tx = db.transaction(() => {
    for (const item of checks) {
      const row = db.prepare(
        'SELECT used_count FROM web_session_quota_usage WHERE platform_id = ? AND window_key = ?',
      ).get(platformId, item.key) as { used_count?: number } | undefined;
      const used = Number(row?.used_count || 0);
      if (used >= item.limit) {
        throw new WebSessionQuotaError(
          `网页会话${item.label}额度已用尽（${used}/${item.limit}）。请在模型平台高级设置调整额度，或等待下一个时间窗口。`,
        );
      }
    }
    const now = Date.now();
    for (const item of checks) {
      db.prepare(`
        INSERT INTO web_session_quota_usage (platform_id, window_key, window_kind, used_count, updated_at)
        VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(platform_id, window_key) DO UPDATE SET
          used_count = used_count + 1,
          updated_at = excluded.updated_at
      `).run(platformId, item.key, item.kind, now);
    }
  });
  tx();
}

export function getWebSessionQuotaUsage(platformId: string, config: WebSessionConfig): {
  dailyUsed: number;
  dailyLimit: number;
  hourlyUsed: number;
  hourlyLimit: number;
} {
  const keys = shanghaiWindowKeys();
  const read = (key: string): number => {
    const row = db.prepare(
      'SELECT used_count FROM web_session_quota_usage WHERE platform_id = ? AND window_key = ?',
    ).get(platformId, key) as { used_count?: number } | undefined;
    return Number(row?.used_count || 0);
  };
  return {
    dailyUsed: read(keys.day),
    dailyLimit: config.quota.dailyLimit,
    hourlyUsed: read(keys.hour),
    hourlyLimit: config.quota.hourlyLimit,
  };
}

export async function* streamWebSessionChat(
  platformId: string,
  messages: Message[],
  options?: { signal?: AbortSignal; modelId?: string },
): AsyncIterable<ChatChunk> {
  const platform = currentPlatform(platformId);
  const config = parseStoredWebSessionConfig(platform.headers_json);
  if (!config) throw new Error('网页会话配置缺失或无效，请重新编辑平台');
  const credential = loadCredential(platform);
  const prompt = buildWebSessionPrompt(messages);
  const { runtime, release } = await acquireRuntime(platformId);
  try {
    const { page } = runtime;
    const newChatClicked = await preparePage(page, config, credential);
    await selectTiancaiModel(page, config, options?.modelId || '');
    const beforeCount = await page.locator(config.selectors.assistant).count().catch(() => 0);
    const beforeLastText = beforeCount ? await assistantText(page, config.selectors.assistant) : '';
    await fillPrompt(page, config.selectors.input, prompt);
    await dismissConsent(page, config, 1_500);
    consumeWebSessionQuota(platformId, config);
    await submitPrompt(page, config);

    const deadline = Date.now() + 20_000;
    let replyAppeared = false;
    while (Date.now() < deadline) {
      await page.waitForTimeout(250);
      const count = await page.locator(config.selectors.assistant).count().catch(() => 0);
      const lastText = count ? await assistantText(page, config.selectors.assistant) : '';
      if (
        count > beforeCount
        || (!!lastText && lastText !== beforeLastText)
        || (!newChatClicked && !beforeCount && await visible(page, config.selectors.assistant))
      ) {
        replyAppeared = true;
        break;
      }
    }
    if (!replyAppeared) {
      throw new Error('网页提交后未出现新的回答，请检查发送按钮与回答消息选择器');
    }

    let content = '';
    for await (const delta of streamAnswer(page, config, options?.signal)) {
      content += delta;
      yield { delta: { content: delta } };
    }
    if (!content.trim()) {
      throw new Error('网页会话已完成提交，但未读取到回答');
    }
    yield { finishReason: 'stop', terminated: true };
  } finally {
    await release();
  }
}

export async function generateWebSessionImage(
  platformId: string,
  modelId: string,
  prompt: string,
  referenceImageDataUrl?: string,
): Promise<{ url?: string; b64_json?: string; model: string }> {
  const platform = currentPlatform(platformId);
  const config = parseStoredWebSessionConfig(platform.headers_json);
  if (!config) throw new Error('网页会话配置缺失或无效，请重新编辑平台');
  if (!prompt.trim()) throw new Error('图片提示词不能为空');
  const credential = loadCredential(platform);
  const { runtime, release } = await acquireRuntime(platformId);
  try {
    const { page } = runtime;
    await preparePage(page, config, credential);
    await selectTiancaiModel(page, config, modelId);
    const generationPrompt = isTiancaiGptImageModel(modelId)
      ? `${prompt}\n\n请直接调用图像生成能力输出最终图片，不要只返回文字方案、提示词或代码。`
      : prompt;
    let referenceSources = new Set<string>();
    if (referenceImageDataUrl) {
      referenceSources = await attachReferenceImage(page, config, referenceImageDataUrl);
    }
    const beforeImages = new Set([
      ...await collectVisibleImageSources(page, 120),
      ...referenceSources,
    ]);
    await fillPrompt(page, config.selectors.input, generationPrompt);
    await dismissConsent(page, config, 1_500);
    consumeWebSessionQuota(platformId, config);
    await submitPrompt(page, config);

    const deadline = Date.now() + (
      isTiancaiGptImageModel(modelId)
        ? Math.max(config.responseTimeoutMs, 300_000)
        : config.responseTimeoutMs
    );
    const pageErrorPattern = /(登录.*(?:失效|过期)|请先登录|积分不足|额度.*(?:不足|用尽)|触发.*(?:频率|使用).*限制|次数.*(?:限制|上限|用完)|限制为\s*\d+\s*次|请等待.*(?:小时|分钟).*后再试|生成失败|无法生成|暂不支持.*(?:图片|上传|生成)|上传失败|图片.*(?:违规|格式错误))/i;
    let lastAssistantText = '';
    let pageErrorSince = 0;
    const rejectedSources = new Set<string>();
    while (Date.now() < deadline) {
      await page.waitForTimeout(1_000);
      const currentImages = await collectVisibleImageSources(page, 120);
      const freshSources = freshGeneratedImageSources({
        before: beforeImages,
        reference: referenceSources,
        current: currentImages,
      });
      for (const fresh of freshSources) {
        if (rejectedSources.has(fresh)) continue;
        const resolved = await resolvePageImageDataUrl(page, fresh);
        if (!resolved) continue;
        const inspected = await inspectGeneratedCandidate(page, referenceImageDataUrl || '', resolved);
        if (!inspected) continue;
        if (referenceImageDataUrl && inspected.nearDuplicate) {
          rejectedSources.add(fresh);
          continue;
        }
        if (!inspected.pngBase64) continue;
        return { b64_json: inspected.pngBase64, model: modelId };
      }
      const assistantNow = await assistantText(page, config.selectors.assistant);
      if (assistantNow) lastAssistantText = assistantNow;
      if (assistantNow && pageErrorPattern.test(assistantNow)) {
        if (!pageErrorSince) pageErrorSince = Date.now();
        if (Date.now() - pageErrorSince >= 2_000) {
          throw new Error(`天材图片生成失败：${assistantNow.slice(-300)}`);
        }
      } else {
        pageErrorSince = 0;
      }
    }
    throw new Error(
      `网页会话等待图片生成超时${lastAssistantText ? `：${lastAssistantText.slice(-240)}` : ''}`,
    );
  } finally {
    await release();
  }
}

export async function testWebSessionLogin(platformId: string): Promise<{ ok: boolean; durationMs: number; msg: string }> {
  const startedAt = Date.now();
  try {
    const platform = currentPlatform(platformId);
    const config = parseStoredWebSessionConfig(platform.headers_json);
    if (!config) throw new Error('网页会话配置缺失或无效，请重新编辑平台');
    const credential = loadCredential(platform);
    const { runtime, release } = await acquireRuntime(platformId);
    try {
      await preparePage(runtime.page, config, credential);
      const ready = await visible(runtime.page, config.selectors.input);
      if (!ready) {
        throw new Error('未进入聊天页：请检查登录按钮、登录后跳转地址和聊天输入框选择器');
      }
      return {
        ok: true,
        durationMs: Date.now() - startedAt,
        msg: '登录成功，网页聊天页已就绪',
      };
    } finally {
      await release();
    }
  } catch (error) {
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      msg: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function testWebSessionPlatform(platformId: string): Promise<{ ok: boolean; durationMs: number; content?: string; msg?: string }> {
  const startedAt = Date.now();
  try {
    let content = '';
    const messages: Message[] = [{
      id: 'web-session-test',
      conversationId: '',
      role: 'user',
      content: '请只回复：连接成功',
      createdAt: Date.now(),
    }];
    for await (const chunk of streamWebSessionChat(platformId, messages, { modelId: 'gpt-5-mini' })) {
      content += chunk.delta?.content || '';
    }
    return {
      ok: !!content.trim(),
      durationMs: Date.now() - startedAt,
      content: content.trim().slice(0, 200),
      msg: content.trim() ? '网页会话调用成功' : '网页已提交，但没有读到回答',
    };
  } catch (error: any) {
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      msg: error?.message || '网页会话调用失败',
    };
  }
}

export async function resetWebSessionRuntime(platformId: string): Promise<void> {
  await closeRuntime(platformId);
}

export async function deleteWebSessionProfile(platformId: string): Promise<void> {
  await closeRuntime(platformId);
  await fs.promises.rm(profileDirFor(platformId), { recursive: true, force: true }).catch(() => {});
}
