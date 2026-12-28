// Skill 出向分发 REST 面（2026-12-28）
//
// 挂载见 index.ts：必须排在 authMiddleware + requireLocalOrDeviceSurface(['filesystem']) 之后，
// 与 /api/workspace（index.ts:615）同一口径 —— 本机回环放行，远程只在同用户已授权 filesystem
// 的设备壳下放行，网络版绝不回落到服务器宿主机。
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { createLogger } from '../services/logger.js';
import {
  DEFAULT_DISTRIBUTION_SETTINGS,
  distributeSkill,
  getDistributionSettings,
  grantTarget,
  listDistributions,
  listTargetStatuses,
  previewDistribution,
  revokeDistribution,
  revokeTarget,
  saveDistributionSettings,
  targetContext,
} from '../services/skill-distribution.js';
import { getTargetAdapter } from '../services/skill-targets.js';

const logger = createLogger('route:skill-distribution');
const router = Router();

router.use(authMiddleware);

function uid(req: Request): string {
  return String(req.user?.userId || 'guest');
}

function errOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// GET /api/skill-distribution/targets —— 目标探测 + 授权状态（UI 弹窗主数据）
router.get('/targets', (req: Request, res: Response) => {
  try {
    const settings = getDistributionSettings(uid(req));
    res.json({ data: { enabled: settings.enabled, targets: listTargetStatuses(uid(req)) } });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// GET /api/skill-distribution/settings
router.get('/settings', (req: Request, res: Response) => {
  res.json({ data: getDistributionSettings(uid(req)) || DEFAULT_DISTRIBUTION_SETTINGS });
});

// PUT /api/skill-distribution/settings { enabled }
router.put('/settings', (req: Request, res: Response) => {
  try {
    const enabled = req.body?.enabled === true;
    const next = saveDistributionSettings(uid(req), { enabled });
    // 关闭总开关 **不清空授权、也不删已分发文件**：关开关 ≠ 撤销（红线 2）
    res.json({ data: next });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// POST /api/skill-distribution/grant { targetId } —— 用户点「允许」时把当时解析出的根记下来
router.post('/grant', (req: Request, res: Response) => {
  const targetId = String(req.body?.targetId || '').trim();
  const adapter = getTargetAdapter(targetId);
  if (!adapter) { res.status(400).json({ error: '未知的分发目标' }); return; }
  try {
    const ctx = targetContext(uid(req));
    const root = adapter.rootDir(ctx) || '';
    if (!root) { res.status(409).json({ error: '当前上下文解析不到该目标目录（项目级目标需要本机工作目录）' }); return; }
    const next = grantTarget(uid(req), targetId, root);
    res.json({ data: next });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// DELETE /api/skill-distribution/grant/:targetId —— 收回授权（同样不删已分发文件）
router.delete('/grant/:targetId', (req: Request, res: Response) => {
  try {
    res.json({ data: revokeTarget(uid(req), String(req.params.targetId || '')) });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// GET /api/skill-distribution?skillId= —— 分发记录
router.get('/', (req: Request, res: Response) => {
  try {
    const skillId = String(req.query.skillId || '').trim();
    res.json({ data: listDistributions(uid(req), skillId || undefined) });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// GET /api/skill-distribution/preview?skillId=&targetId= —— 只算不写
router.get('/preview', (req: Request, res: Response) => {
  try {
    const skillId = String(req.query.skillId || '').trim();
    const targetId = String(req.query.targetId || '').trim();
    if (!skillId || !targetId) { res.status(400).json({ error: '缺少 skillId 或 targetId' }); return; }
    res.json({ data: previewDistribution(uid(req), skillId, targetId) });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// POST /api/skill-distribution/apply { skillId, targetIds[] }
router.post('/apply', async (req: Request, res: Response) => {
  const skillId = String(req.body?.skillId || '').trim();
  const targetIds = Array.isArray(req.body?.targetIds) ? req.body.targetIds.map(String) : [];
  if (!skillId || !targetIds.length) { res.status(400).json({ error: '缺少 skillId 或 targetIds' }); return; }
  try {
    const result = await distributeSkill(uid(req), { skillId, targetIds });
    if (result.error) { res.status(400).json({ error: result.error, data: result.items }); return; }
    res.json({ data: result.items });
  } catch (e) {
    logger.warn(`分发失败：${errOf(e)}`);
    res.status(500).json({ error: errOf(e) });
  }
});

// DELETE /api/skill-distribution/apply { skillId, targetIds[] } —— 撤销（只删自己写的那份）
router.delete('/apply', async (req: Request, res: Response) => {
  const skillId = String(req.body?.skillId || req.query.skillId || '').trim();
  const targetIds = Array.isArray(req.body?.targetIds) ? req.body.targetIds.map(String) : [];
  if (!skillId) { res.status(400).json({ error: '缺少 skillId' }); return; }
  try {
    const result = await revokeDistribution(uid(req), { skillId, targetIds });
    res.json({ data: result.items });
  } catch (e) {
    logger.warn(`撤销分发失败：${errOf(e)}`);
    res.status(500).json({ error: errOf(e) });
  }
});

export default router;
