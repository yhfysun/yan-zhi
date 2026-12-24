/**
 * 电商带货视频流水线 HTTP API（2026-12-23 P0）。
 *
 * 挂载点：/api/plugin/video-commerce-pipeline/*
 * 主流程：脚本生成 → 用户确认（前端闸门）→ 创建项目（后台真实生产）→ 轮询进度 → 预览/单镜重做/候选切换。
 */
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import {
  DEFAULT_PIPELINE_CONFIG,
  generateCopywriting,
  generateScript,
  type GeneratedScript,
  type PipelineConfig,
  type ProductInput,
} from '../services/video-commerce-pipeline.js';
import {
  cancelCommerceProduction,
  getCommerceProject,
  resumeCommerceProduction,
  retryCommerceShot,
  selectCommerceShotVariant,
  startCommerceProduction,
} from '../services/video-commerce-director.js';
import {
  addSegmentVariant,
  selectSegmentVariant,
  listVariants,
  getSelectedVariant,
} from '../services/commerce-segment-variants.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('route-video-commerce');
const router = Router();
router.use(authMiddleware);

function uid(req: any): string {
  return req.user?.userId || 'guest';
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function mergeConfig(bodyConfig: unknown): PipelineConfig {
  return { ...DEFAULT_PIPELINE_CONFIG, ...((bodyConfig && typeof bodyConfig === 'object') ? bodyConfig as Partial<PipelineConfig> : {}) };
}

// ── 脚本生成 ──
router.post('/script', async (req, res) => {
  try {
    const product = (req.body?.product || {}) as ProductInput;
    if (!product.name) return res.status(400).json({ error: '商品名称必填' });
    const config = mergeConfig(req.body?.config);
    const script = await generateScript(uid(req), product, config);
    res.json({ data: script });
  } catch (e: unknown) {
    logger.error('[script]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 脚本闸门（兼容旧客户端；新流程在创建项目时即视为已确认）──
router.post('/confirm-script', (req, res) => {
  const script = req.body?.script as GeneratedScript;
  if (!script || !Array.isArray(script.segments) || !script.segments.length) {
    return res.status(400).json({ error: '脚本无效，无法进入出片闸门' });
  }
  const decision = String(req.body?.decision || 'approve');
  res.json({ data: { approved: decision === 'approve', decision } });
});

// ── 创建视频项目：立即返回 projectId，后台真实生产 ──
router.post('/projects', async (req, res) => {
  try {
    const product = (req.body?.product || {}) as ProductInput;
    const script = req.body?.script as GeneratedScript;
    if (!product?.name) return res.status(400).json({ error: '商品名称必填' });
    if (!script?.segments?.length) return res.status(400).json({ error: '缺少已确认的脚本' });
    const config = mergeConfig(req.body?.config);
    const project = await startCommerceProduction(uid(req), { product, script, config });
    res.status(201).json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/create]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 查询项目/进度/成片/镜头候选 ──
router.get('/projects/:id', async (req, res) => {
  try {
    const project = await getCommerceProject(uid(req), String(req.params.id));
    if (!project) return res.status(404).json({ error: '视频项目不存在' });
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/get]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 取消生产（当前步骤结束后停止；已完成镜头保留）──
router.post('/projects/:id/cancel', async (req, res) => {
  try {
    const project = await cancelCommerceProduction(uid(req), String(req.params.id));
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/cancel]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 继续/重试：保留已完成镜头，只补未完成或失败镜头 ──
router.post('/projects/:id/resume', async (req, res) => {
  try {
    const project = await resumeCommerceProduction(uid(req), String(req.params.id));
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/resume]', e);
    res.status(500).json({ error: errText(e) });
  }
});
router.post('/projects/:id/retry', async (req, res) => {
  try {
    const project = await resumeCommerceProduction(uid(req), String(req.params.id));
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/retry]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 单镜重做：旧候选保留，新候选追加并重新合成成片 ──
router.post('/projects/:id/shots/:shotId/retry', async (req, res) => {
  try {
    const project = await retryCommerceShot(uid(req), String(req.params.id), String(req.params.shotId));
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/shot/retry]', e);
    res.status(400).json({ error: errText(e) });
  }
});

// ── 切换某镜选中的候选并重新合成 ──
router.post('/projects/:id/shots/:shotId/select', async (req, res) => {
  try {
    const variantId = String(req.body?.variantId || '').trim();
    if (!variantId) return res.status(400).json({ error: 'variantId 必填' });
    const project = await selectCommerceShotVariant(
      uid(req), String(req.params.id), String(req.params.shotId), variantId,
    );
    res.json({ data: project });
  } catch (e: unknown) {
    logger.error('[projects/shot/select]', e);
    res.status(400).json({ error: errText(e) });
  }
});

// ── 兼容旧入口：免费快剪 / AI 成片现在都走同一后台生产项目 ──
router.post('/compose-free', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as ProductInput;
    if (!script?.segments?.length) return res.status(400).json({ error: '缺少已确认脚本' });
    const config = mergeConfig({ ...(req.body?.config || {}), composeTier: 'free' });
    const project = await startCommerceProduction(uid(req), { product, script, config });
    res.json({ data: { ...project, jobId: project.id } });
  } catch (e: unknown) {
    logger.error('[compose-free]', e);
    res.status(500).json({ error: errText(e) });
  }
});

router.post('/compose-ai', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as ProductInput;
    if (!script?.segments?.length) return res.status(400).json({ error: '缺少已确认脚本' });
    const config = mergeConfig({ ...(req.body?.config || {}), composeTier: 'ai' });
    const project = await startCommerceProduction(uid(req), { product, script, config });
    res.json({ data: { ...project, jobId: project.id } });
  } catch (e: unknown) {
    logger.error('[compose-ai]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 配套文案 ──
router.post('/copywriting', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as ProductInput;
    if (!script) return res.status(400).json({ error: '缺少脚本' });
    const copy = await generateCopywriting(uid(req), script, product);
    res.json({ data: copy });
  } catch (e: unknown) {
    logger.error('[copywriting]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 批量出片：付费批量必须逐项确认脚本与报价，P0 仅保留免费档批量排队 ──
router.post('/batch', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: '批量项为空' });
    if (items.length > 20) return res.status(400).json({ error: '单次批量最多 20 个商品' });
    const config = mergeConfig(req.body?.config);
    if (config.composeTier === 'ai') {
      return res.status(400).json({ error: 'AI 档批量会按镜产生模型费用，必须逐个确认脚本与预算；请先逐项创建项目' });
    }
    const projects: Array<{ productName: string; projectId: string }> = [];
    for (const item of items) {
      const product = (item?.product || {}) as ProductInput;
      if (!product?.name) throw new Error('批量项缺少商品名称');
      const script = await generateScript(uid(req), product, { ...config, composeTier: 'free' });
      const project = await startCommerceProduction(uid(req), {
        product, script, config: { ...config, composeTier: 'free' },
      });
      projects.push({ productName: product.name, projectId: project.id });
    }
    res.json({ data: { total: projects.length, projects, note: '每个商品已创建独立项目，可通过项目接口查看进度与成片' } });
  } catch (e: unknown) {
    logger.error('[batch]', e);
    res.status(500).json({ error: errText(e) });
  }
});

// ── 旧版镜头候选接口（兼容旧客户端；新项目候选已内嵌在 project.shots[].variants）──
router.get('/variants', async (req, res) => {
  try {
    const conversationId = req.query.conversationId ? String(req.query.conversationId) : undefined;
    res.json({ data: await listVariants(conversationId) });
  } catch (e: unknown) {
    logger.error('[variants/list]', e);
    res.status(500).json({ error: errText(e) });
  }
});

router.post('/variants', async (req, res) => {
  try {
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : undefined;
    const segId = String(req.body?.segId || '');
    const mediaFile = String(req.body?.mediaFile || '');
    if (!segId || !mediaFile) return res.status(400).json({ error: 'segId 和 mediaFile 必填' });
    const id = await addSegmentVariant(conversationId, segId, {
      mediaFile,
      prompt: req.body?.prompt ? String(req.body.prompt) : undefined,
      score: Number.isFinite(Number(req.body?.score)) ? Number(req.body.score) : undefined,
    });
    res.json({ data: { variantId: id } });
  } catch (e: unknown) {
    logger.error('[variants/add]', e);
    res.status(500).json({ error: errText(e) });
  }
});

router.post('/variants/select', async (req, res) => {
  try {
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : undefined;
    const segId = String(req.body?.segId || '');
    const variantId = String(req.body?.variantId || '');
    const ok = await selectSegmentVariant(conversationId, segId, variantId);
    if (!ok) return res.status(404).json({ error: '候选不存在' });
    res.json({ data: { ok: true, selected: await getSelectedVariant(conversationId, segId) } });
  } catch (e: unknown) {
    logger.error('[variants/select]', e);
    res.status(500).json({ error: errText(e) });
  }
});

export default router;
