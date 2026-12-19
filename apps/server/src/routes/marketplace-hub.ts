import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  createChannel,
  deleteChannel,
  getMarketplaceHiddenState,
  listChannelItems,
  listChannels,
  listListingVersions,
  marketContext,
  pullListing,
  restoreListingVersion,
  setChannelHidden,
  setListingHidden,
  setListingPublished,
  submitListing,
  updateChannel,
  type MarketItemType,
} from '../services/marketplace-hub.js';

const router = Router();
router.use(authMiddleware);

function ctxOf(req: Request) {
  return marketContext(req.user!.userId, String(req.headers['x-yz-workspace'] || '').trim());
}

function fail(res: Response, error: unknown, status = 400): void {
  res.status(status).json({ error: error instanceof Error ? error.message : String(error) });
}

function requireCtx(req: Request, res: Response): ReturnType<typeof ctxOf> {
  const ctx = ctxOf(req);
  if (!ctx) {
    res.status(403).json({ error: '当前账号未加入有效企业空间', code: 'WORKSPACE_REQUIRED' });
    return null;
  }
  return ctx;
}

router.get('/channels', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  const kind = String(req.query.kind || '') as MarketItemType | '';
  res.json({ data: listChannels(ctx, kind, req.user!.userId) });
});

router.post('/channels', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    res.json({ data: createChannel(ctx, req.user!.userId, req.body || {}) });
  } catch (error) {
    fail(res, error, /管理员/.test(String(error)) ? 403 : 400);
  }
});

router.patch('/channels/:id', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    res.json({ data: updateChannel(ctx, req.params.id, req.body || {}) });
  } catch (error) {
    fail(res, error, /无权/.test(String(error)) ? 403 : 400);
  }
});

router.delete('/channels/:id', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    deleteChannel(ctx, req.params.id);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error, /无权|不可删除/.test(String(error)) ? 403 : 400);
  }
});

router.patch('/channels/:id/hide', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  const hidden = req.body?.hidden;
  if (typeof hidden !== 'boolean') {
    res.status(400).json({ error: 'hidden 必须为布尔值' });
    return;
  }
  try {
    res.json({ data: setChannelHidden(ctx, req.params.id, req.user!.userId, hidden) });
  } catch (error) {
    fail(res, error, /不存在|无权/.test(String(error)) ? 404 : 400);
  }
});

router.get('/channels/:id/items', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    res.json({ data: listChannelItems(ctx, req.params.id, req.user!.userId) });
  } catch (error) {
    fail(res, error, /不存在|无权/.test(String(error)) ? 404 : 400);
  }
});

router.post('/channels/:id/items', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    const itemType = String(req.body?.itemType || '') as MarketItemType;
    const itemId = String(req.body?.itemId || '').trim();
    if (!['agent', 'skill', 'tool'].includes(itemType) || !itemId) {
      res.status(400).json({ error: 'itemType 与 itemId 为必填项' });
      return;
    }
    res.json({ data: submitListing(ctx, req.user!.userId, req.params.id, itemType, itemId) });
  } catch (error) {
    fail(res, error, /只有超级管理员|只能推送|无权/.test(String(error)) ? 403 : 400);
  }
});

router.patch('/listings/:id', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  if (typeof req.body?.published !== 'boolean') {
    res.status(400).json({ error: 'published 必须为布尔值' });
    return;
  }
  try {
    res.json({ data: setListingPublished(ctx, req.user!.userId, req.params.id, req.body.published) });
  } catch (error) {
    fail(res, error, /无权|不存在/.test(String(error)) ? 403 : 400);
  }
});

router.patch('/listings/:id/hide', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  if (typeof req.body?.hidden !== 'boolean') {
    res.status(400).json({ error: 'hidden 必须为布尔值' });
    return;
  }
  try {
    res.json({ data: setListingHidden(ctx, req.user!.userId, req.params.id, req.body.hidden) });
  } catch (error) {
    fail(res, error, /不存在|无权/.test(String(error)) ? 404 : 400);
  }
});

router.get('/listings/:id/versions', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    res.json({ data: listListingVersions(ctx, req.params.id) });
  } catch (error) {
    fail(res, error, /无权/.test(String(error)) ? 403 : 404);
  }
});

router.post('/listings/:id/restore', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  const versionNo = Number(req.body?.versionNo);
  if (!Number.isInteger(versionNo) || versionNo < 1) {
    res.status(400).json({ error: 'versionNo 必须为正整数' });
    return;
  }
  try {
    res.json({ data: restoreListingVersion(ctx, req.user!.userId, req.params.id, versionNo) });
  } catch (error) {
    fail(res, error, /无权/.test(String(error)) ? 403 : 400);
  }
});

router.post('/listings/:id/pull', (req, res) => {
  const ctx = requireCtx(req, res);
  if (!ctx) return;
  try {
    res.json({ data: pullListing(ctx, req.user!.userId, req.params.id) });
  } catch (error) {
    fail(res, error, /不存在|无权/.test(String(error)) ? 404 : 400);
  }
});

router.get('/visibility', (req, res) => {
  res.json({ data: getMarketplaceHiddenState(req.user!.userId) });
});

export default router;
