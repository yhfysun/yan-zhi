import { Router, Request, Response } from 'express';
import { getApiToolRegistry, getToolRegistry } from '@yan-zhi/core';
import { APP_GUIDE_DOCS, APP_GUIDE_VERSION } from '@yan-zhi/shared';
import { authMiddleware } from '../auth.js';
import { ensureToolsInitialized } from '../mcp/index.js';
import { isApiExecutableTool } from '../mcp/api-tool-executor.js';
import {
  buildBuiltinGuideDocs,
  builtinGuideVersion,
  collectBuiltinGuideTools,
} from '../services/builtin-guide.js';
import {
  listKnowledgeBases,
  createKnowledgeBase,
  getKnowledgeBase,
  updateKnowledgeBase,
  deleteKnowledgeBase,
  listKnowledgeDocs,
  addKnowledgeDoc,
  deleteKnowledgeDoc,
  searchKnowledgeBase,
  searchAllKnowledgeBases,
  vectorSearchChunks,
  vectorSearchAll,
  hybridSearchAll,
  listKnowledgeChunks,
  multiHopSearchKnowledge,
  getKnowledgeGraph,
  extractEntityGraph,
  getEntityGraph,
  entityGraphSearch,
  ensureBuiltinAppGuide,
  resetBuiltinAppGuide,
  revectorizeAllKnowledgeBases,
  revectorizeKnowledgeDoc,
  getRevectorizeStatus,
} from '../services/kb.js';
import { ingestChaptersToKb } from '../learning/book-knowledge-ingest.js';
import {
  listEmbeddingModels,
  getEmbeddingConfig,
  setEmbeddingConfig,
} from '../services/ollama-embed.js';

const router = Router();
router.use(authMiddleware);

function handleError(res: Response, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  res.status(400).json({ error: message });
}

function withLiveToolCatalog(bodyDocs: unknown, bodyVersion: unknown): {
  docs: Array<{ name: string; content: string }>;
  version: number;
} {
  ensureToolsInitialized();
  const baseDocs = Array.isArray(bodyDocs) && bodyDocs.length ? bodyDocs : APP_GUIDE_DOCS;
  const tools = collectBuiltinGuideTools({
    builtin: getToolRegistry().list(),
    api: [...getApiToolRegistry().values()],
    isExecutable: isApiExecutableTool,
  });
  const docs = buildBuiltinGuideDocs({ baseDocs, tools });
  const baseVersion = Number(bodyVersion) || APP_GUIDE_VERSION;
  return { docs, version: builtinGuideVersion(baseVersion, docs) };
}

// GET /api/kb
router.get('/', (req: Request, res: Response) => {
  res.json({ data: listKnowledgeBases(req.user!.userId) });
});

// POST /api/kb
router.post('/', (req: Request, res: Response) => {
  try {
    res.json({ data: createKnowledgeBase(req.user!.userId, req.body || {}) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/builtin-guide —— 确保内置「应用使用说明」库存在，并在说明版本变化时按 docs 自动重建
router.post('/builtin-guide', async (req: Request, res: Response) => {
  try {
    const guide = withLiveToolCatalog(req.body?.docs, req.body?.guideVersion);
    const data = await ensureBuiltinAppGuide(
      req.user!.userId,
      guide.docs,
      guide.version,
    );
    // 首次种子化或版本升级重建后，异步重新抽取内置库的实体图谱（本地模型，不阻塞）
    if (data.seeded) extractEntityGraph('guest', 'builtin-app-guide').catch(() => undefined);
    res.json({ data });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/builtin-guide/reset —— 重置内置「应用使用说明」为默认 docs
router.post('/builtin-guide/reset', async (req: Request, res: Response) => {
  try {
    const guide = withLiveToolCatalog(req.body?.docs, req.body?.guideVersion);
    const data = await resetBuiltinAppGuide(
      req.user!.userId,
      guide.docs,
      guide.version,
    );
    // 重置后异步重新抽取实体图谱（本地模型，不阻塞）
    extractEntityGraph('guest', 'builtin-app-guide').catch(() => undefined);
    res.json({ data });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/search-all?query=... —— 跨所有库检索（prompt 命中注入用）。须在 /:id 之前注册，避免被当 id
router.get('/search-all', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const query = String(req.query.query || '');
    const topK = Number(req.query.topK) || 5;
    // RRF 混合检索：关键词 + 向量两路融合；向量不可用自动降级关键词
    const { data, mode } = await hybridSearchAll(userId, query, topK);
    res.json({ data, mode });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/multi-hop?query=&topK=&hops= —— 跨库多跳检索（知识查询工具）。须在 /:id 之前注册
router.get('/multi-hop', (req: Request, res: Response) => {
  try {
    res.json({
      data: multiHopSearchKnowledge(
        req.user!.userId,
        String(req.query.query || ''),
        Number(req.query.topK) || 3,
        Number(req.query.hops) || 2,
      ),
    });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/entity-search?query=&hops=&topK= —— 实体导向多跳查询：问题匹配实体→取其切片→沿关系BFS最多hops级取关联实体切片。须在 /:id 之前注册
router.get('/entity-search', (req: Request, res: Response) => {
  try {
    res.json({
      data: entityGraphSearch(
        req.user!.userId,
        String(req.query.query || ''),
        Number(req.query.hops) || 3,
        Number(req.query.topK) || 3,
      ),
    });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// ── 全局 Embedding 模型配置（可从任意已配置平台选择）──
// 注意：以下静态路径必须在 /:id 之前注册，否则会被当作知识库 id 匹配
// GET /api/kb/embedding-model —— 所有平台的 embedding 模型列表 + 当前选中
router.get('/embedding-model', async (_req: Request, res: Response) => {
  const { platforms, models } = await listEmbeddingModels();
  const current = getEmbeddingConfig();
  res.json({ data: { platforms, models, current } });
});

// POST /api/kb/embedding-model —— 设置选中的 embedding 平台+模型 { platformId, modelId }
router.post('/embedding-model', (req: Request, res: Response) => {
  const { platformId, modelId } = req.body || {};
  if (!platformId || !modelId) { res.status(400).json({ error: 'platformId 和 modelId 为必填项' }); return; }
  setEmbeddingConfig({ platformId, modelId });
  res.json({ ok: true, current: { platformId, modelId } });
});

// POST /api/kb/revectorize —— 重新向量化。body 可选 { baseId }：传了只重建该知识库，不传 = 全量。
router.post('/revectorize', async (req: Request, res: Response) => {
  try {
    const baseId = typeof req.body?.baseId === 'string' && req.body.baseId ? req.body.baseId : undefined;
    const r = await revectorizeAllKnowledgeBases(baseId);
    res.json({ ok: true, ...r });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/revectorize-status —— 重新向量化进度
router.get('/revectorize-status', (_req: Request, res: Response) => {
  res.json({ data: getRevectorizeStatus() });
});

// GET /api/kb/:id
router.get('/:id', (req: Request, res: Response) => {
  try {
    res.json({ data: getKnowledgeBase(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// PATCH /api/kb/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    res.json({ data: updateKnowledgeBase(req.user!.userId, req.params.id, req.body || {}) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// DELETE /api/kb/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    deleteKnowledgeBase(req.user!.userId, req.params.id);
    res.json({ ok: true });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/:id/documents
router.get('/:id/documents', (req: Request, res: Response) => {
  try {
    res.json({ data: listKnowledgeDocs(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/:id/documents —— 添加文档（切块），随后异步自动增量提取实体图谱
router.post('/:id/documents', async (req: Request, res: Response) => {
  try {
    const data = await addKnowledgeDoc(req.user!.userId, req.params.id, req.body || {});
    // 自动增量提取（fire-and-forget，不阻塞响应）；模型链：设置下发的图谱抽取模型 → 全局默认模型 → 本地 Ollama
    extractEntityGraph(req.user!.userId, req.params.id, {
      platformId: typeof (req.body || {}).graphExtractPlatformId === 'string' ? req.body.graphExtractPlatformId : undefined,
      modelId: typeof (req.body || {}).graphExtractModelId === 'string' ? req.body.graphExtractModelId : undefined,
    }).catch(() => undefined);
    res.json({ data });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/:id/book-import —— 公版书/学习库章节批量入库（接入向量 RAG，复用 P1 切分 + P2 出处 URL）。
// body: { bookName, maxChapters?, chapters: [{ title, url, content: string | string[] }] }
//   章节正文由前端（已抓取的库内章节）带上，服务端不再联网；每章一文档、结构化切块、后台向量化。
router.post('/:id/book-import', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const chapters = Array.isArray(b.chapters) ? b.chapters : [];
    if (!chapters.length) return res.status(400).json({ error: 'chapters 不能为空' });
    if (!String(b.bookName || '').trim()) return res.status(400).json({ error: 'bookName 必填' });
    const r = await ingestChaptersToKb({
      userId: req.user!.userId,
      baseId: req.params.id,
      bookName: String(b.bookName),
      maxChapters: Number(b.maxChapters) || undefined,
      chapters: chapters.map((c: any) => ({ title: String(c?.title || ''), url: String(c?.url || '') })),
      readChapter: async (ch) => {
        const src = chapters.find((c: any) => String(c?.title || '') === ch.title) || chapters[0];
        const raw = src?.content;
        const paragraphs = Array.isArray(raw) ? raw.map((p: unknown) => String(p)) : [String(raw ?? '')];
        return { title: ch.title, paragraphs };
      },
    });
    res.json({ data: r });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/:id/chunks?docId=... —— 列出分片节点（关系/可视化用），可按文档过滤
router.get('/:id/chunks', (req: Request, res: Response) => {
  try {
    res.json({
      data: listKnowledgeChunks(req.user!.userId, req.params.id, req.query.docId ? String(req.query.docId) : undefined),
    });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/:id/graph —— 知识库关系图谱（节点=库/文档/分片，边=归属），供前端 Vue Flow 渲染
router.get('/:id/graph', (req: Request, res: Response) => {
  try {
    res.json({ data: getKnowledgeGraph(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/:id/entity-graph —— 实体关系图谱（节点=实体，边=关系，实体带来源切片）
router.get('/:id/entity-graph', (req: Request, res: Response) => {
  try {
    res.json({ data: getEntityGraph(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/:id/graph/extract —— 增量提取/融合实体图谱，未处理文档自动处理。
// body 可选 { graphExtractPlatformId, graphExtractModelId }（设置页「图谱抽取模型」），缺省用全局默认模型 → 本地 Ollama
router.post('/:id/graph/extract', async (req: Request, res: Response) => {
  try {
    const r = await extractEntityGraph(req.user!.userId, req.params.id, {
      platformId: typeof (req.body || {}).graphExtractPlatformId === 'string' ? req.body.graphExtractPlatformId : undefined,
      modelId: typeof (req.body || {}).graphExtractModelId === 'string' ? req.body.graphExtractModelId : undefined,
    });
    res.json({ data: r });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// GET /api/kb/:id/search?query=...
router.get('/:id/search', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const baseId = req.params.id;
    const query = String(req.query.query || '');
    const topK = Number(req.query.topK) || 5;
    // 优先向量检索，失败/不可用降级为关键词 LIKE
    const vec = await vectorSearchChunks(userId, baseId, query, topK);
    if (vec) { res.json({ data: vec, mode: 'vector' }); return; }
    res.json({ data: searchKnowledgeBase(userId, baseId, query, topK), mode: 'keyword' });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// DELETE /api/kb/documents/:docId
router.delete('/documents/:docId', (req: Request, res: Response) => {
  try {
    deleteKnowledgeDoc(req.user!.userId, req.params.docId);
    res.json({ ok: true });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

// POST /api/kb/documents/:docId/revectorize —— 单独向量化一个文档（文档右击触发）
router.post('/documents/:docId/revectorize', async (req: Request, res: Response) => {
  try {
    const r = await revectorizeKnowledgeDoc(req.user!.userId, req.params.docId);
    res.json({ ok: true, ...r });
  } catch (e: unknown) {
    handleError(res, e);
  }
});

export default router;
