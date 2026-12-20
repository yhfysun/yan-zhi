/**
 * 电商带货视频流水线 HTTP API（2026-12-19）。
 *
 * 挂载点：/api/plugin/video-commerce-pipeline/*（由插件 registerBackendRoute 注册）。
 * 供带货工作台前端编排：脚本生成 → 脚本闸门 → 免费/AI 出片 → 配套文案。
 * agent 路径走 clip_project 等工具直接落地，本路由主要服务确定性流水线 UI。
 */
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import {
  generateScript, composeFree, composeAi, generateCopywriting,
  DEFAULT_PIPELINE_CONFIG, type ProductInput, type PipelineConfig, type GeneratedScript,
} from '../services/video-commerce-pipeline.js';
import {
  addSegmentVariant, selectSegmentVariant, listVariants, getSelectedVariant,
} from '../services/commerce-segment-variants.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('route-video-commerce');
const router = Router();
router.use(authMiddleware);

function uid(req: any): string { return req.user?.userId || 'guest'; }

// ── 脚本生成（C1）──
router.post('/script', async (req, res) => {
  try {
    const product = (req.body?.product || {}) as ProductInput;
    if (!product.name) return res.status(400).json({ error: '商品名称必填' });
    const config: PipelineConfig = { ...DEFAULT_PIPELINE_CONFIG, ...(req.body?.config || {}) };
    const script = await generateScript(uid(req), product, config);
    res.json({ data: script });
  } catch (e: unknown) {
    logger.error('[script]', e);
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── ★脚本闸门：确认后才出片（C3）──
router.post('/confirm-script', (req, res) => {
  // 纯状态确认：前端把确认后的 script + config 回传，服务端签发一个 composeToken 允许进入出片。
  // ★ 简化原型：无状态校验由前端保证；生产可加签名 token。此处校验脚本结构完整性。
  const script = req.body?.script as GeneratedScript;
  if (!script || !Array.isArray(script.segments) || !script.segments.length) {
    return res.status(400).json({ error: '脚本无效，无法进入出片闸门' });
  }
  const decision = String(req.body?.decision || 'approve'); // approve | regenerate | director_edit | cancel
  res.json({ data: { approved: decision === 'approve', decision } });
});

// ── 免费快剪出片（C2 免费档）──
router.post('/compose-free', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as ProductInput;
    if (!script?.segments?.length) return res.status(400).json({ error: '缺少已确认脚本' });
    const config: PipelineConfig = { ...DEFAULT_PIPELINE_CONFIG, ...(req.body?.config || {}), composeTier: 'free' };
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : undefined;
    const result = await composeFree(uid(req), script, product, config, conversationId);
    res.json({ data: result });
  } catch (e: unknown) {
    logger.error('[compose-free]', e);
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── AI 成片：返回画面 prompt 骨架（C2 AI 档 + C5 商品锁定）──
router.post('/compose-ai', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as any;
    if (!script?.segments?.length) return res.status(400).json({ error: '缺少已确认脚本' });
    const config: PipelineConfig = { ...DEFAULT_PIPELINE_CONFIG, ...(req.body?.config || {}), composeTier: 'ai' };
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : undefined;
    const result = await composeAi(uid(req), script, product, config, conversationId);
    res.json({ data: result });
  } catch (e: unknown) {
    logger.error('[compose-ai]', e);
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 配套文案（C10）──
router.post('/copywriting', async (req, res) => {
  try {
    const script = req.body?.script as GeneratedScript;
    const product = (req.body?.product || {}) as ProductInput;
    if (!script) return res.status(400).json({ error: '缺少脚本' });
    const copy = await generateCopywriting(uid(req), script, product);
    res.json({ data: copy });
  } catch (e: unknown) {
    logger.error('[copywriting]', e);
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 批量出片（C7）：服务端记录任务，逐个执行，关页不中断 ──
router.post('/batch', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: '批量项为空' });
    const config: PipelineConfig = { ...DEFAULT_PIPELINE_CONFIG, ...(req.body?.config || {}) };
    const jobId = `vcb-${Date.now()}`;
    // 后台异步执行，立即返回 jobId（原型：内存态 + 逐个 free-compose）
    (async () => {
      for (const item of items) {
        try {
          const script = await generateScript(uid(req), item.product || {}, config);
          if (config.composeTier === 'free') {
            await composeFree(uid(req), script, item.product || {}, config, item.conversationId);
          }
          item.status = 'done';
        } catch (e) {
          item.status = 'error';
          item.error = e instanceof Error ? e.message : String(e);
        }
      }
      logger.info(`[batch] ${jobId} 完成 ${items.length} 个商品`);
    })();
    res.json({ data: { jobId, total: items.length } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 镜头级重做（C6）：列出候选 ──
router.get('/variants', async (req, res) => {
  try {
    const conversationId = req.query.conversationId ? String(req.query.conversationId) : undefined;
    res.json({ data: await listVariants(conversationId) });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 镜头级重做（C6）：追加候选（重做单个镜头，旧候选保留）──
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
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// ── 镜头级重做（C6）：切换选中候选 ──
router.post('/variants/select', async (req, res) => {
  try {
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : undefined;
    const segId = String(req.body?.segId || '');
    const variantId = String(req.body?.variantId || '');
    const ok = await selectSegmentVariant(conversationId, segId, variantId);
    if (!ok) return res.status(404).json({ error: '候选不存在' });
    res.json({ data: { ok: true, selected: await getSelectedVariant(conversationId, segId) } });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
