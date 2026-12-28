// 舆情路由：企业档案 CRUD、采集流水线触发、舆情记录/情绪趋势/K 线查询。
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  analyzeCompanyIntelligence,
  analyzeKlineTrend,
  createCompany,
  deleteCompany,
  getCompany,
  ingestSentimentNews,
  listKlineAnalyses,
  listCompanies,
  listKline,
  listSentimentNews,
  sentimentCounts,
  sentimentTrend,
  syncKline,
  type SentimentLabel,
} from '../services/sentiment-service.js';

const router = Router();
router.use(authMiddleware);

function ownerOf(req: Request): string {
  return req.user!.userId;
}

const LABELS: SentimentLabel[] = ['positive', 'neutral', 'negative'];

function isLabel(value: unknown): value is SentimentLabel {
  return typeof value === 'string' && LABELS.includes(value as SentimentLabel);
}

router.get('/companies', async (req: Request, res: Response) => {
  try {
    const userId = ownerOf(req);
    const companies = listCompanies(userId);
    const result = companies.map((c) => ({
      ...c,
      counts: sentimentCounts(c.id, userId),
      canDelete: c.user_id === userId,
    }));
    res.json({ data: result });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '企业列表加载失败' });
  }
});

router.post('/companies', async (req: Request, res: Response) => {
  try {
    const userId = ownerOf(req);
    const company = await createCompany({
      name: req.body?.name,
      aliases: Array.isArray(req.body?.aliases) ? req.body.aliases : [],
      stockCode: req.body?.stockCode,
    }, userId);
    let backfill = null;
    let backfillError = '';
    try {
      backfill = await ingestSentimentNews({ userId, companyIds: [company.id], forceKline: true });
    } catch (error) {
      backfillError = error instanceof Error ? error.message : '最近舆情与股票同步失败';
    }
    const latest = getCompany(company.id, userId) || company;
    res.json({
      data: {
        ...latest,
        counts: sentimentCounts(latest.id, userId),
        canDelete: latest.user_id === userId,
        backfill,
        backfillError,
      },
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '创建企业失败' });
  }
});

router.delete('/companies/:id', (req: Request, res: Response) => {
  const ok = deleteCompany(req.params.id, ownerOf(req));
  if (!ok) res.status(404).json({ error: '企业不存在' });
  else res.json({ data: { deleted: true } });
});

router.post('/companies/:id/kline/sync', async (req: Request, res: Response) => {
  try {
    const bars = await syncKline(req.params.id, ownerOf(req));
    res.json({ data: { synced: bars } });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'K线同步失败' });
  }
});

router.post('/companies/:id/refresh', async (req: Request, res: Response) => {
  const userId = ownerOf(req);
  const company = getCompany(req.params.id, userId);
  if (!company) {
    res.status(404).json({ error: '企业不存在' });
    return;
  }
  try {
    const summary = await ingestSentimentNews({ userId, companyIds: [company.id], forceKline: true });
    res.json({ data: summary });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '企业舆情刷新失败' });
  }
});

router.post('/ingest', async (req: Request, res: Response) => {
  try {
    res.json({ data: await ingestSentimentNews({ userId: ownerOf(req) }) });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '舆情采集失败' });
  }
});

router.get('/news', (req: Request, res: Response) => {
  try {
    const userId = ownerOf(req);
    const sentiment = isLabel(req.query.sentiment) ? req.query.sentiment : undefined;
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId ? req.query.companyId : undefined;
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    res.json({ data: listSentimentNews({ sentiment, companyId, limit, offset }, userId) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '舆情记录加载失败' });
  }
});

router.get('/trend', (req: Request, res: Response) => {
  try {
    const userId = ownerOf(req);
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId ? req.query.companyId : undefined;
    if (companyId && !getCompany(companyId, userId)) {
      res.status(404).json({ error: '企业不存在' });
      return;
    }
    const days = Number(req.query.days) || 30;
    res.json({ data: { trend: sentimentTrend(companyId, days, userId), counts: sentimentCounts(companyId, userId) } });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '趋势加载失败' });
  }
});

router.get('/kline', (req: Request, res: Response) => {
  const userId = ownerOf(req);
  const companyId = typeof req.query.companyId === 'string' ? req.query.companyId : '';
  if (!companyId) {
    res.status(400).json({ error: '缺少 companyId' });
    return;
  }
  try {
    if (!getCompany(companyId, userId)) {
      res.status(404).json({ error: '企业不存在' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: listKline(companyId, userId) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'K线加载失败' });
  }
});

router.post('/companies/:id/kline/analyze', async (req: Request, res: Response) => {
  try {
    res.json({ data: await analyzeKlineTrend(req.params.id, ownerOf(req)) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '智能分析生成失败' });
  }
});

router.post('/companies/:id/analyze', async (req: Request, res: Response) => {
  try {
    res.json({ data: await analyzeCompanyIntelligence(req.params.id, ownerOf(req)) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '综合研判生成失败' });
  }
});

router.get('/analysis', (req: Request, res: Response) => {
  try {
    const userId = ownerOf(req);
    res.setHeader('Cache-Control', 'no-store');
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId
      ? req.query.companyId
      : undefined;
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    res.json({ data: listKlineAnalyses({ companyId, limit, offset, userId }) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '分析记录加载失败' });
  }
});

export default router;
