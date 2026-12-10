// 智造设计 · 地址地理编码路由（前端只调这里，不接触第三方 Key）。
//   GET    /api/design/geocode/providers            当前可用 provider 与配置状态（不回显 Key）
//   POST   /api/design/geocode/resolve              { address } → { data: { result } } 或 4xx/5xx + code
//   PUT    /api/design/geocode/config               { provider, apiKey } 写入加密 Key（仅本机回环）
//   DELETE /api/design/geocode/config/:provider     清除 Key（仅本机回环）
// 失败时前端保留用户输入（交接文档第五节 1：解析失败不让表单数据丢失）。

import { Router, type Request, type Response } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import {
  clearGeocodeKey,
  geocodeProviderStatus,
  geocodeAddress,
  isKeyedGeocodeProvider,
  setGeocodeKey,
} from '../services/design-geocode.js';

const router = Router();
router.use(authMiddleware);

/** Key 属本机敏感配置：只允许回环请求写入，远程一律 403 */
function requireLocal(req: Request, res: Response): boolean {
  if (isLoopbackRequest(req)) return true;
  res.status(403).json({ error: '地理编码 Key 只能在本机设置', code: 'LOCAL_ONLY' });
  return false;
}

router.get('/providers', (_req: Request, res: Response) => {
  res.json({ data: { providers: geocodeProviderStatus() } });
});

router.put('/config', (req: Request, res: Response) => {
  if (!requireLocal(req, res)) return;
  const provider = req.body?.provider;
  if (!isKeyedGeocodeProvider(provider)) {
    res.status(400).json({ error: 'provider 只能是 amap 或 tencent', code: 'PROVIDER_INVALID' });
    return;
  }
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
  if (!apiKey.trim()) {
    res.status(400).json({ error: 'apiKey 不能为空（清除请用 DELETE）', code: 'API_KEY_INVALID' });
    return;
  }
  setGeocodeKey(provider, apiKey);
  res.json({ data: { providers: geocodeProviderStatus() } });
});

router.delete('/config/:provider', (req: Request, res: Response) => {
  if (!requireLocal(req, res)) return;
  const provider = req.params.provider;
  if (!isKeyedGeocodeProvider(provider)) {
    res.status(400).json({ error: 'provider 只能是 amap 或 tencent', code: 'PROVIDER_INVALID' });
    return;
  }
  clearGeocodeKey(provider);
  res.json({ data: { providers: geocodeProviderStatus() } });
});

router.post('/resolve', async (req: Request, res: Response) => {
  const address = typeof req.body?.address === 'string' ? req.body.address : '';
  const outcome = await geocodeAddress(address);

  if (outcome.result) {
    res.json({
      data: {
        result: outcome.result,
        fromCache: !!outcome.fromCache,
        attempts: outcome.attempts,
      },
    });
    return;
  }

  const status = outcome.code === 'GEOCODE_INVALID_ADDRESS'
    ? 400
    : outcome.code === 'GEOCODE_NOT_FOUND'
      ? 404
      : 503;
  res.status(status).json({
    error: outcome.message || '地址解析失败',
    code: outcome.code,
    data: { attempts: outcome.attempts },
  });
});

export default router;
