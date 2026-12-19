// 页面数据集路由（2026-12-19）。挂在 /api/page-datasets，authMiddleware 收口。
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  appendRows,
  createDataset,
  deleteDataset,
  ensureDatasetsSchema,
  getDatasetMeta,
  getDatasetPage,
  listDatasets,
} from '../services/page-datasets.js';

const router = Router();
router.use(authMiddleware);

try { ensureDatasetsSchema(); } catch (e) { console.warn('[page-datasets] 建表失败:', e); }

function code(msg: string): string { return msg.split(':', 1)[0] || 'DATASET_ERROR'; }
function fail(res: Response, error: unknown, status = 400): void {
  const message = error instanceof Error ? error.message : String(error);
  res.status(status).json({ error: message, code: code(message) });
}

// 列表（摘要 + 分页）
router.get('/', (req: Request, res: Response) => {
  try {
    const r = listDatasets(req.user!.userId, {
      query: req.query.query ? String(req.query.query) : undefined,
      sourceKind: req.query.sourceKind ? String(req.query.sourceKind) : undefined,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 50,
    });
    res.json({
      data: r.data.map((m) => ({
        id: m.id, title: m.title, sourceKind: m.sourceKind, url: m.url,
        columnCount: m.columns.length, rowCount: m.rowCount, tags: m.tags,
        originAssetId: m.originAssetId, createdAt: m.createdAt, updatedAt: m.updatedAt,
      })),
      pagination: r.pagination,
    });
  } catch (e) { fail(res, e, 500); }
});

// 单个数据集：元信息 + 列 + 一页行（服务端 total 权威）+ 分页状态
router.get('/:id', (req: Request, res: Response) => {
  try {
    const r = getDatasetPage(req.user!.userId, req.params.id, {
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 10,
      filter: req.query.filter ? String(req.query.filter) : undefined,
      sortKey: req.query.sortKey ? String(req.query.sortKey) : undefined,
      sortDir: req.query.sortDir === 'desc' ? 'desc' : 'asc',
    });
    res.json({ data: r });
  } catch (e) { fail(res, e, /NOT_FOUND/.test(String((e as Error).message)) ? 404 : 500); }
});

// 建集（可带初始行）
router.post('/', (req: Request, res: Response) => {
  try {
    const meta = createDataset(req.user!.userId, {
      title: req.body?.title,
      columns: req.body?.columns,
      sourceKind: req.body?.sourceKind,
      originAssetId: req.body?.originAssetId ?? null,
      originOperationId: req.body?.originOperationId ?? null,
      url: req.body?.url ?? null,
      tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
      maxRows: req.body?.maxRows,
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
    });
    res.status(201).json({ data: meta });
  } catch (e) { fail(res, e); }
});

// 追加行（幂等：有 primary 列按其去重）
router.post('/:id/rows', (req: Request, res: Response) => {
  try {
    if (!getDatasetMeta(req.user!.userId, req.params.id)) {
      return res.status(404).json({ error: `DATASET_NOT_FOUND: ${req.params.id}`, code: 'DATASET_NOT_FOUND' });
    }
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    res.json({ data: appendRows(req.user!.userId, req.params.id, rows) });
  } catch (e) { fail(res, e); }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    deleteDataset(req.user!.userId, req.params.id);
    res.json({ ok: true });
  } catch (e) { fail(res, e, /NOT_FOUND/.test(String((e as Error).message)) ? 404 : /READ_ONLY/.test(String((e as Error).message)) ? 403 : 500); }
});

export default router;
