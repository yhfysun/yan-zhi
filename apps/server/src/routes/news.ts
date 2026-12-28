import { Router, type Request, type Response } from 'express';
import { v4 as uuid } from 'uuid';
import { NEWS_CATEGORIES, type NewsCategory, type NewsUserSource } from '@yan-zhi/shared';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { isHostedNetworkProfile } from '../execution-profile.js';
import {
  buildDailyDigest,
  getDigestPrefs,
  getStoredDigest,
  saveDigestPrefs,
} from '../services/news-digest.js';
import {
  getNewsArticle,
  getNewsFeed,
  getNewsMarket,
  getNewsQuoteDetail,
  getQuoteListPage,
  getSectorSnapshot,
  isSafeUserNewsHost,
  searchQuotes,
} from '../services/news-service.js';

const router = Router();
router.use(authMiddleware);

function isNewsCategory(value: unknown): value is NewsCategory {
  return typeof value === 'string' && NEWS_CATEGORIES.includes(value as NewsCategory);
}

router.get('/feed', async (req: Request, res: Response) => {
  const category = isNewsCategory(req.query.category) ? req.query.category : 'top';
  try {
    res.json({ data: await getNewsFeed(category, req.query.refresh === '1', String(req.user?.userId || '')) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '资讯加载失败' });
  }
});

router.get('/article', async (req: Request, res: Response) => {
  const url = typeof req.query.url === 'string' ? req.query.url : '';
  try {
    res.json({ data: await getNewsArticle(url, req.query.refresh === '1', String(req.user?.userId || '')) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '正文加载失败' });
  }
});

// ── 用户订阅源（2026-12-28）───────────────────────────────────────────────
// ★ 只在完整桌面本机开放：hosted 后端允许用户提交任意 URL = 给生产内网开 SSRF 入口。
function guardUserSources(res: Response): boolean {
  if (isHostedNetworkProfile()) {
    res.status(403).json({
      error: '网络版不允许自定义订阅源（会形成对后端内网的 SSRF 面）；请在桌面端管理订阅。',
      code: 'HOSTED_LOCAL_SURFACE_DISABLED',
    });
    return false;
  }
  return true;
}

function toUserSource(row: any): NewsUserSource {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    url: String(row.url || ''),
    host: String(row.host || ''),
    category: (row.category || 'custom') as NewsUserSource['category'],
    weight: Number(row.weight) || 1,
    enabled: !!row.enabled,
    lastOkAt: row.last_ok_at ? Number(row.last_ok_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
  };
}

function parseSourceInput(body: any): { ok: boolean; error?: string; name?: string; url?: string; host?: string; category?: string; weight?: number; enabled?: boolean } {
  const name = String(body?.name || '').trim().slice(0, 60);
  const rawUrl = String(body?.url || '').trim();
  if (!name) return { ok: false, error: '请填写订阅源名称' };
  if (!rawUrl) return { ok: false, error: '请填写 RSS/Atom 地址' };
  let url: URL;
  try { url = new URL(rawUrl); } catch { return { ok: false, error: '地址不是合法 URL' }; }
  if (url.protocol !== 'https:') return { ok: false, error: '订阅源必须使用 https' };
  if (url.port || url.username || url.password) return { ok: false, error: '订阅源地址不允许带端口或账号信息' };
  const host = url.hostname.toLowerCase();
  if (!isSafeUserNewsHost(host)) return { ok: false, error: '该域名不允许作为订阅源（本机/内网名/IP 字面量）' };
  const category = String(body?.category || 'custom');
  if (!isNewsCategory(category) || category === 'top') return { ok: false, error: '分类不合法' };
  const weight = Math.min(2, Math.max(1, Number(body?.weight) || 1));
  return { ok: true, name, url: url.toString(), host, category, weight, enabled: body?.enabled !== false };
}

router.get('/sources', (req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM news_user_source WHERE user_id = ? ORDER BY created_at DESC').all(String(req.user!.userId)) as any[];
    res.json({ data: rows.map(toUserSource) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '订阅源读取失败' });
  }
});

router.post('/sources', (req: Request, res: Response) => {
  if (!guardUserSources(res)) return;
  const parsed = parseSourceInput(req.body);
  if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
  try {
    const id = uuid();
    db.prepare(
      'INSERT INTO news_user_source (id, user_id, name, url, host, category, weight, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, String(req.user!.userId), parsed.name, parsed.url, parsed.host, parsed.category, parsed.weight, parsed.enabled ? 1 : 0, Date.now());
    const row = db.prepare('SELECT * FROM news_user_source WHERE id = ?').get(id) as any;
    res.json({ data: toUserSource(row) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '订阅源保存失败' });
  }
});

router.patch('/sources/:id', (req: Request, res: Response) => {
  if (!guardUserSources(res)) return;
  const userId = String(req.user!.userId);
  const row = db.prepare('SELECT * FROM news_user_source WHERE id = ? AND user_id = ?').get(String(req.params.id), userId) as any;
  if (!row) { res.status(404).json({ error: '订阅源不存在' }); return; }
  const merged = { name: row.name, url: row.url, category: row.category, weight: row.weight, enabled: !!row.enabled, ...req.body };
  // 只改名/开关时不必重新校验 URL（URL 未变就已经过校验）
  if (String(merged.url) !== String(row.url) || String(merged.name) !== String(row.name)) {
    const parsed = parseSourceInput(merged);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    db.prepare('UPDATE news_user_source SET name = ?, url = ?, host = ?, category = ?, weight = ? WHERE id = ?')
      .run(parsed.name, parsed.url, parsed.host, parsed.category, parsed.weight, row.id);
  }
  db.prepare('UPDATE news_user_source SET enabled = ? WHERE id = ?').run(merged.enabled ? 1 : 0, row.id);
  const next = db.prepare('SELECT * FROM news_user_source WHERE id = ?').get(row.id) as any;
  res.json({ data: toUserSource(next) });
});

router.delete('/sources/:id', (req: Request, res: Response) => {
  if (!guardUserSources(res)) return;
  const info = db.prepare('DELETE FROM news_user_source WHERE id = ? AND user_id = ?')
    .run(String(req.params.id), String(req.user!.userId));
  if (!info.changes) { res.status(404).json({ error: '订阅源不存在' }); return; }
  res.json({ data: { removed: true } });
});

// ── 每日日报（2026-12-28）─────────────────────────────────────────────────
// ★ 生成时机由用户自己排：这里只暴露一次性的 POST /digest/generate，
//   交给「自动化工作台」调度。不在服务端养第二个常驻定时器 ——
//   失败重试/补跑正是自动化侧已有的能力，重复实现一遍只会分叉。
router.get('/digest/settings', (req: Request, res: Response) => {
  res.json({ data: getDigestPrefs(String(req.user!.userId)) });
});

router.put('/digest/settings', (req: Request, res: Response) => {
  try {
    res.json({ data: saveDigestPrefs(String(req.user!.userId), req.body || {}) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '设置保存失败' });
  }
});

router.get('/digest', (req: Request, res: Response) => {
  const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day)
    ? req.query.day
    : new Date().toLocaleDateString('sv-SE');
  res.json({ data: getStoredDigest(String(req.user!.userId), day) });
});

router.post('/digest/generate', async (req: Request, res: Response) => {
  const userId = String(req.user!.userId);
  const prefs = getDigestPrefs(userId);
  if (!prefs.enabled) {
    res.status(409).json({ error: '日报未开启，请先在「资讯 → 今日日报」里打开开关' });
    return;
  }
  const day = typeof req.body?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.day) ? req.body.day : undefined;
  try {
    res.json({ data: await buildDailyDigest(userId, day, { force: req.body?.force === true }) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '日报生成失败' });
  }
});

router.get('/market', async (req: Request, res: Response) => {
  try {
    res.json({ data: await getNewsMarket(req.query.refresh === '1') });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '行情加载失败' });
  }
});

router.get('/quote', async (req: Request, res: Response) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  try {
    res.json({ data: await getNewsQuoteDetail(code, req.query.refresh === '1') });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '行情详情加载失败' });
  }
});

router.get('/quote/search', async (req: Request, res: Response) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  try {
    res.json({ data: await searchQuotes(query) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '行情搜索失败' });
  }
});

router.get('/sector', async (req: Request, res: Response) => {
  try {
    res.json({ data: await getSectorSnapshot(req.query.refresh === '1') });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '行业板块加载失败' });
  }
});

router.get('/quote/list', async (req: Request, res: Response) => {
  const raw = typeof req.query.market === 'string' ? req.query.market : 'cn';
  const market = raw === 'hk' || raw === 'us' || raw === 'crypto' ? raw : 'cn';
  const pn = Number(req.query.pn);
  try {
    res.json({ data: await getQuoteListPage(market, pn) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '股票列表加载失败' });
  }
});

export default router;
