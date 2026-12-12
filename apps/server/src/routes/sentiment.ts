// 舆情路由：企业档案 CRUD、采集流水线触发、舆情记录/情绪趋势/K 线查询。
import { Router, type Request, type Response } from 'express';
import {
  createCompany,
  deleteCompany,
  ingestSentimentNews,
  listCompanies,
  listKline,
  listSentimentNews,
  sentimentCounts,
  sentimentTrend,
  syncKline,
  type SentimentLabel,
} from '../services/sentiment-service.js';

const router = Router();

const LABELS: SentimentLabel[] = ['positive', 'neutral', 'negative'];

function isLabel(value: unknown): value is SentimentLabel {
  return typeof value === 'string' && LABELS.includes(value as SentimentLabel);
}

router.get('/companies', async (_req: Request, res: Response) => {
  try {
    const companies = listCompanies();
    const result = companies.map((c) => ({ ...c, counts: sentimentCounts(c.id) }));
    res.json({ data: result });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '企业列表加载失败' });
  }
});

router.post('/companies', async (req: Request, res: Response) => {
  try {
    const company = await createCompany({
      name: req.body?.name,
      aliases: Array.isArray(req.body?.aliases) ? req.body.aliases : [],
      stockCode: req.body?.stockCode,
    });
    res.json({ data: { ...company, counts: sentimentCounts(company.id) } });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '创建企业失败' });
  }
});

router.delete('/companies/:id', (req: Request, res: Response) => {
  const ok = deleteCompany(req.params.id);
  if (!ok) res.status(404).json({ error: '企业不存在' });
  else res.json({ data: { deleted: true } });
});

router.post('/companies/:id/kline/sync', async (req: Request, res: Response) => {
  try {
    const bars = await syncKline(req.params.id);
    res.json({ data: { synced: bars } });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'K线同步失败' });
  }
});

router.post('/ingest', async (_req: Request, res: Response) => {
  try {
    res.json({ data: await ingestSentimentNews() });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : '舆情采集失败' });
  }
});

router.get('/news', (req: Request, res: Response) => {
  try {
    const sentiment = isLabel(req.query.sentiment) ? req.query.sentiment : undefined;
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId ? req.query.companyId : undefined;
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    res.json({ data: listSentimentNews({ sentiment, companyId, limit, offset }) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '舆情记录加载失败' });
  }
});

router.get('/trend', (req: Request, res: Response) => {
  try {
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId ? req.query.companyId : undefined;
    const days = Number(req.query.days) || 30;
    res.json({ data: { trend: sentimentTrend(companyId, days), counts: sentimentCounts(companyId) } });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '趋势加载失败' });
  }
});

router.get('/kline', (req: Request, res: Response) => {
  const companyId = typeof req.query.companyId === 'string' ? req.query.companyId : '';
  if (!companyId) {
    res.status(400).json({ error: '缺少 companyId' });
    return;
  }
  try {
    res.json({ data: listKline(companyId) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'K线加载失败' });
  }
});

export default router;
