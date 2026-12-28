// 笔记接口（docs/笔记功能方案-2026-11-14.md §2）。业务规则唯一实现在 ../notes/service.ts，
// 本文件只做参数校验与 HTTP 编排。媒体上传见 ../notes/media.ts（音乐双方向重构方案 §3.5）。
import { raw, Router, type Request, type Response } from 'express';
import { rm } from 'node:fs/promises';
import { v4 as uuid } from 'uuid';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { db } from '../db.js';
import { createTask } from '../llm-task-manager.js';
import { getDefaultModel } from '../services/im.js';
import { findDefaultModel } from '../services/memory-llm.js';
import {
  commitMeetingActions,
  extractMeetingReview,
  storeMeetingReview,
} from '../services/meeting-review.js';
import { resolveNoteAudioFile, saveNoteAudioBuffer, saveNoteMedia } from '../notes/media.js';
import { transcribeAudioFile } from '../services/audio-transcription.js';
import { installFfmpeg, resolveFfmpeg } from '../mcp/ffmpeg-runtime.js';
import {
  DEFAULT_WHISPER_MODEL,
  installWhisper,
  resolveWhisper,
} from '../mcp/whisper-runtime.js';
import {
  listCategories, ensureCategory, renameCategory, deleteCategory, moveCategory, updateCategoryColor,
  listNotes, createNote, updateNote, toggleStar, togglePin, deleteNote, getNote, getNoteForView,
  listTrashNotes, restoreNote, purgeNote, purgeExpiredTrash,
  toggleTaskDone, getNoteAnalytics,
  dueReminders, drainReminders, ackReminders,
  listNoteTemplates, createNoteTemplate, updateNoteTemplate, deleteNoteTemplate,
  listNoteDictionaries, createNoteDictionary, updateNoteDictionary, deleteNoteDictionary,
  hasNoteLockPassword, setNoteLockPassword, verifyNoteLockPassword, clearNoteLockPassword,
  setNoteLocked, unlockNote,
  type NoteKind,
} from '../notes/service.js';
import { exportNote } from '../notes/export.js';
import { runOcr } from '../services/ocr.js';
import {
  backfillMeetingItems,
  searchMeetingItems,
  setMeetingItemStatus,
  traceTopic,
} from '../services/meeting-archaeology.js';

const router = Router();

// 鉴权分界：reminders/drain 与 ack 是**桌面主进程轮询专用**，main.cjs 的 fetch 不带 JWT
//（/api/plugin 提醒 drain 先例同款）。但必须收敛暴露面：仅放行本机回环请求，
// 服务端对外部署时远程调用直接 403 —— drain 会消费数据，不能对公网裸奔。
router.use((req, res, next) => {
  if (req.path.startsWith('/reminders/')) {
    const ip = String(req.ip || '');
    const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    if (!local) { res.status(403).json({ error: 'reminders 仅限本机调用' }); return; }
    next();
    return;
  }
  authMiddleware(req, res, next);
});

function userIdOf(req: { user?: { userId?: string } }): string {
  const uid = req.user?.userId;
  if (!uid) throw new Error('未登录');
  return uid;
}

function errOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ── 分类 ──

// GET /api/notes/categories —— 分类列表 + 每类计数（含虚拟「未分类」）
router.get('/categories', (req, res) => {
  try { res.json({ data: listCategories(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/categories —— 幂等创建（存在即返回既有）
router.post('/categories', (req, res) => {
  try {
    const body = req.body as any;
    const name = String(body?.name || '');
    const parentId = body?.parentId != null && String(body.parentId) ? String(body.parentId) : null;
    res.json({ data: ensureCategory(userIdOf(req), name, parentId, body?.color != null ? String(body.color) : null) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// PATCH /api/notes/categories/:id —— 重命名（撞唯一索引给明确错误）
router.patch('/categories/:id', (req, res) => {
  try {
    const body = req.body as any;
    const id = String(req.params.id);
    let item = body?.name != null
      ? renameCategory(userIdOf(req), id, String(body.name))
      : listCategories(userIdOf(req)).find((category) => category.id === id);
    if (!item) { res.status(404).json({ error: '分类不存在' }); return; }
    if (body?.parentId !== undefined) {
      item = moveCategory(
        userIdOf(req),
        id,
        body.parentId == null || String(body.parentId) === '' ? null : String(body.parentId),
      );
    }
    if (body?.color !== undefined) {
      item = updateCategoryColor(userIdOf(req), id, body.color == null ? null : String(body.color));
    }
    res.json({ data: item });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// DELETE /api/notes/categories/:id —— 删除（笔记迁到未分类，不丢数据）
router.delete('/categories/:id', (req, res) => {
  try {
    deleteCategory(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// ── 笔记 ──

// GET /api/notes/templates —— 内置模板 + 用户模板
router.get('/templates', (req, res) => {
  try { res.json({ data: listNoteTemplates(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/templates —— 创建自定义模板
router.post('/templates', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: createNoteTemplate(userIdOf(req), {
      name: String(b?.name || ''),
      description: b?.description != null ? String(b.description) : '',
      icon: b?.icon != null ? String(b.icon) : 'NotebookPen',
      tone: b?.tone != null ? String(b.tone) : 'slate',
      kind: b?.kind != null ? String(b.kind) as any : 'custom',
      fields: Array.isArray(b?.fields) ? b.fields : [],
      titleField: b?.titleField != null ? String(b.titleField) : undefined,
      contentField: b?.contentField != null ? String(b.contentField) : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// PATCH /api/notes/templates/:id —— 修改自定义模板；内置模板拒绝
router.patch('/templates/:id', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: updateNoteTemplate(userIdOf(req), String(req.params.id), {
      name: String(b?.name || ''),
      description: b?.description != null ? String(b.description) : '',
      icon: b?.icon != null ? String(b.icon) : 'NotebookPen',
      tone: b?.tone != null ? String(b.tone) : 'slate',
      kind: b?.kind != null ? String(b.kind) as any : 'custom',
      fields: Array.isArray(b?.fields) ? b.fields : [],
      titleField: b?.titleField != null ? String(b.titleField) : undefined,
      contentField: b?.contentField != null ? String(b.contentField) : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.delete('/templates/:id', (req, res) => {
  try {
    deleteNoteTemplate(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/dictionaries —— 内置字典 + 用户字典
router.get('/dictionaries', (req, res) => {
  try { res.json({ data: listNoteDictionaries(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.post('/dictionaries', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: createNoteDictionary(userIdOf(req), {
      name: String(b?.name || ''),
      description: b?.description != null ? String(b.description) : '',
      items: Array.isArray(b?.items) ? b.items : [],
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.patch('/dictionaries/:id', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: updateNoteDictionary(userIdOf(req), String(req.params.id), {
      name: b?.name != null ? String(b.name) : undefined,
      description: b?.description != null ? String(b.description) : undefined,
      items: Array.isArray(b?.items) ? b.items : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.delete('/dictionaries/:id', (req, res) => {
  try {
    deleteNoteDictionary(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/notes?kind=&category=&starred=&q=&sort= —— 列表（q 全文搜 title+content）
router.get('/notes', (req, res) => {
  try {
    const q = req.query as Record<string, string | undefined>;
    const kind: NoteKind | undefined = q.kind === 'plan' ? 'plan' : q.kind === 'note' ? 'note' : undefined;
    res.json({
      data: listNotes(userIdOf(req), {
        kind,
        categoryId: q.category || undefined,
        starred: q.starred === '1' || q.starred === 'true',
        q: q.q || undefined,
        sort: q.sort === 'created' ? 'created' : q.sort === 'plan' ? 'plan' : 'updated',
      }),
    });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes —— 创建（category_name 直传，不存在自动创建）
router.post('/notes', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: createNote(userIdOf(req), {
      title: String(b?.title || ''),
      content: b?.content != null ? String(b.content) : '',
      kind: b?.kind === 'plan' ? 'plan' : 'note',
      categoryId: b?.categoryId != null && String(b.categoryId) ? String(b.categoryId) : undefined,
      templateId: b?.templateId != null ? String(b.templateId) : undefined,
      data: b?.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : undefined,
      occurredAt: b?.occurredAt != null && Number(b.occurredAt) ? Number(b.occurredAt) : null,
      categoryName: b?.categoryName != null ? String(b.categoryName) : undefined,
      planAt: b?.planAt != null && Number(b.planAt) ? Number(b.planAt) : null,
      remindAt: b?.remindAt != null && Number(b.remindAt) ? Number(b.remindAt) : null,
      source: b?.source != null ? String(b.source) : 'manual',
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/notes/trash —— 回收站列表（须定义在 /notes/:id 之前，避免被当成 id）
router.get('/notes/trash', (req, res) => {
  try { res.json({ data: listTrashNotes(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/notes/:id —— 详情（私密笔记返回锁定壳，正文需 /unlock 口令解锁）
router.get('/notes/:id', (req, res) => {
  try {
    const item = getNoteForView(userIdOf(req), String(req.params.id));
    if (!item) { res.status(404).json({ error: '笔记不存在' }); return; }
    res.json({ data: item });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/notes/:id/export?format=md|pdf|png|longimage|html —— 导出
router.get('/notes/:id/export', async (req, res) => {
  try {
    const note = getNote(userIdOf(req), String(req.params.id));
    if (!note) { res.status(404).json({ error: '笔记不存在' }); return; }
    if (note.locked) {
      res.status(403).json({ error: '私密笔记需先解锁后再导出' });
      return;
    }
    const result = await exportNote(note, String(req.query.format || 'md'));
    if (req.query.download === '1') {
      const buf = result.base64
        ? Buffer.from(result.base64, 'base64')
        : Buffer.from(result.content || '', 'utf8');
      res.setHeader('Content-Type', result.mime);
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
      res.send(buf);
      return;
    }
    res.json({ data: result });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// ── 私密笔记 / 应用锁（本地口令；不上云、不加第三方） ───────────────────────
router.get('/lock/status', (req, res) => {
  try { res.json({ data: { enabled: hasNoteLockPassword(userIdOf(req)) } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.post('/lock/setup', (req, res) => {
  try {
    setNoteLockPassword(userIdOf(req), String((req.body as any)?.password || ''));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.post('/lock/verify', (req, res) => {
  try {
    res.json({ data: { ok: verifyNoteLockPassword(userIdOf(req), String((req.body as any)?.password || '')) } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

router.delete('/lock', (req, res) => {
  try {
    clearNoteLockPassword(userIdOf(req), String((req.body as any)?.password || ''));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes/:id/lock { locked: boolean } —— 设置/取消私密标记
router.post('/notes/:id/lock', (req, res) => {
  try {
    res.json({ data: setNoteLocked(userIdOf(req), String(req.params.id), req.body?.locked !== false) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes/:id/unlock { password } —— 本地口令解锁（仅解锁展示）
router.post('/notes/:id/unlock', (req, res) => {
  try {
    res.json({ data: unlockNote(userIdOf(req), String(req.params.id), String((req.body as any)?.password || '')) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/scan { name, base64, title?, create? } —— 拍照/选图 OCR 入笔记（复用现有 OCR 栈）
router.post('/scan', async (req, res) => {
  try {
    const uid = userIdOf(req);
    const body = req.body as { name?: string; base64?: string; title?: string; create?: boolean; categoryName?: string };
    const name = String(body.name || `scan-${Date.now()}.png`);
    const base64 = String(body.base64 || '');
    if (!base64) { res.status(400).json({ error: 'base64 必填' }); return; }
    const comma = base64.indexOf(',');
    const raw = base64.startsWith('data:') && comma >= 0 ? base64.slice(comma + 1) : base64;
    const buffer = Buffer.from(raw, 'base64');
    if (!buffer.length) { res.status(400).json({ error: '图片为空' }); return; }
    const media = saveNoteMedia(name, raw);
    const ocr = await runOcr(buffer);
    let note: ReturnType<typeof createNote> | null = null;
    if (body.create) {
      const text = String(ocr.text || '').trim();
      note = createNote(uid, {
        title: String(body.title || '').trim() || text.split(/\r?\n/)[0]?.slice(0, 30) || '扫描笔记',
        content: [text, '', `![${name}](${media.url})`].join('\n').trim(),
        categoryName: body.categoryName ? String(body.categoryName) : undefined,
        source: 'scan',
      });
    }
    res.json({ data: { url: media.url, text: ocr.text, provider: ocr.provider, confidence: ocr.confidence, note } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// PATCH /api/notes/notes/:id —— 改标题/内容/分类/计划/提醒/星标/置顶
router.patch('/notes/:id', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: updateNote(userIdOf(req), String(req.params.id), {
      title: b?.title != null ? String(b.title) : undefined,
      content: b?.content != null ? String(b.content) : undefined,
      templateId: b?.templateId !== undefined ? (b.templateId === null ? null : String(b.templateId)) : undefined,
      data: b?.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : undefined,
      occurredAt: b?.occurredAt !== undefined ? (b.occurredAt === null ? null : Number(b.occurredAt) || null) : undefined,
      categoryId: b?.categoryId !== undefined ? (b.categoryId === null ? null : String(b.categoryId)) : undefined,
      categoryName: b?.categoryName !== undefined ? String(b.categoryName ?? '') : undefined,
      starred: typeof b?.starred === 'boolean' ? b.starred : undefined,
      pinned: typeof b?.pinned === 'boolean' ? b.pinned : undefined,
      planAt: b?.planAt !== undefined ? (b.planAt === null ? null : Number(b.planAt) || null) : undefined,
      remindAt: b?.remindAt !== undefined ? (b.remindAt === null ? null : Number(b.remindAt) || null) : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes/:id/star · /pin —— 收藏 / 置顶切换
router.post('/notes/:id/star', (req, res) => {
  try { res.json({ data: { starred: toggleStar(userIdOf(req), String(req.params.id)) } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});
router.post('/notes/:id/pin', (req, res) => {
  try { res.json({ data: { pinned: togglePin(userIdOf(req), String(req.params.id)) } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});
router.post('/notes/:id/task-done', (req, res) => {
  try { res.json({ data: toggleTaskDone(userIdOf(req), String(req.params.id)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// DELETE /api/notes/notes/:id —— 软删除（进回收站，30 天内可恢复）
router.delete('/notes/:id', (req, res) => {
  try {
    deleteNote(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes/:id/restore —— 从回收站恢复
router.post('/notes/:id/restore', (req, res) => {
  try { res.json({ data: restoreNote(userIdOf(req), String(req.params.id)) }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// DELETE /api/notes/notes/:id/permanent —— 永久删除（仅回收站中的笔记）
router.delete('/notes/:id/permanent', (req, res) => {
  try {
    purgeNote(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/notes/trash/purge —— 手动清理超过保留期的回收站笔记
router.post('/notes/trash/purge', (req, res) => {
  try { res.json({ data: { removed: purgeExpiredTrash(userIdOf(req)) } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// GET /api/notes/analytics?from=&to= —— 账本、库存、时间和任务区间汇总
router.get('/analytics', (req, res) => {
  try {
    const from = Number((req.query as any)?.from) || (Date.now() - 86_400_000);
    const to = Number((req.query as any)?.to) || Date.now();
    res.json({ data: getNoteAnalytics(userIdOf(req), from, to) });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// ── 到期提醒（drain 范式：取走即标记，天然幂等不重复）──

// GET /api/notes/reminders/due —— 到期待提醒（只读；Web 端红点/列表高亮用）
router.get('/reminders/due', (req, res) => {
  try { res.json({ data: { items: dueReminders() } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/reminders/drain —— 桌面主进程 15s 轮询消费（取走即标记；两次 drain 第二次必空）
router.post('/reminders/drain', (req, res) => {
  try { res.json({ data: { items: drainReminders() } }); }
  catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// POST /api/notes/reminders/ack —— Web 端先查 due、处理后显式确认
router.post('/reminders/ack', (req, res) => {
  try {
    const ids = Array.isArray((req.body as any)?.ids) ? (req.body as any).ids.map(String) : [];
    res.json({ data: { acked: ackReminders(ids) } });
  } catch (e) { res.status(400).json({ error: errOf(e) }); }
});

// ── 媒体上传（笔记插图 / 曲谱图 · docs/音乐双方向重构方案-2026-11-15.md §3.5）──
// POST /api/notes/media { name, base64 } —— 业务规则唯一实现在 ../notes/media.ts

// POST /api/notes/media/audio —— 会议长录音直接走二进制，避免 base64 膨胀和 JSON 10MB 上限。
router.post('/media/audio', raw({ type: () => true, limit: '512mb' }), (req: Request, res: Response) => {
  try {
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      res.status(400).json({ error: '录音请求体为空' });
      return;
    }
    const encodedName = String(req.headers['x-note-filename'] || '');
    const name = encodedName
      ? decodeURIComponent(encodedName)
      : `recording-${Date.now()}.webm`;
    const mime = String(req.headers['content-type'] || 'audio/webm').split(';')[0];
    res.json({ data: saveNoteAudioBuffer(name, mime, req.body) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/notes/transcribe { url, model?, language? } —— 录音落盘后走本机 Whisper.cpp。
router.post('/transcribe', async (req: Request, res: Response) => {
  try {
    if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
      res.status(403).json({
        error: '网络版禁止在 Web 后端执行 Whisper 转写；请在本地桌面版或绑定壳执行。',
        code: 'HOSTED_NOTES_TRANSCRIBE_DISABLED',
      });
      return;
    }
    const url = String(req.body?.url || '');
    const file = resolveNoteAudioFile(url);
    const result = await transcribeAudioFile(file, {
      model: req.body?.model ? String(req.body.model) : undefined,
      language: req.body?.language ? String(req.body.language) : 'zh',
      maxSeconds: Number(req.body?.maxSeconds) > 0 ? Number(req.body.maxSeconds) : undefined,
    });
    if (!result.ok) {
      if (req.body?.deleteAfter === true) {
        try { await rm(file, { force: true }); } catch { /* ignore */ }
      }
      res.status(400).json({ error: result.error });
      return;
    }
    if (req.body?.deleteAfter === true) {
      try { await rm(file, { force: true }); } catch { /* 临时片段清理失败不影响转写结果 */ }
    }
    res.json({ data: result });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/notes/transcribe/setup —— 用户明确点击后才下载首次所需的本机转写运行环境。
router.post('/transcribe/setup', async (req: Request, res: Response) => {
  try {
    if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
      res.status(403).json({
        error: '网络版禁止在 Web 后端下载安装 ffmpeg/whisper；请在绑定壳自行安装。',
        code: 'HOSTED_NOTES_SETUP_DISABLED',
      });
      return;
    }
    const model = String(req.body?.model || DEFAULT_WHISPER_MODEL);
    let ffmpeg = await resolveFfmpeg();
    if (!ffmpeg.ok) {
      const installed = await installFfmpeg();
      if (!installed.ok) {
        res.status(400).json({ error: installed.message });
        return;
      }
      ffmpeg = await resolveFfmpeg();
    }
    let whisper = await resolveWhisper(model);
    if (!whisper.ok) {
      const installed = await installWhisper('all', model);
      if (!installed.ok) {
        res.status(400).json({ error: installed.message });
        return;
      }
      whisper = await resolveWhisper(model);
    }
    if (!ffmpeg.ok || !whisper.ok) {
      res.status(400).json({ error: '语音转写运行环境仍未就绪' });
      return;
    }
    res.json({
      data: {
        ready: true,
        ffmpeg: ffmpeg.source,
        whisper: whisper.modelName || model,
      },
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/media', (req, res) => {
  try {
    const { name, base64 } = (req.body ?? {}) as { name?: string; base64?: string };
    if (!name || typeof base64 !== 'string' || !base64) { res.status(400).json({ error: 'name 与 base64 为必填项' }); return; }
    res.json({ data: saveNoteMedia(String(name), base64) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/notes/meeting-extract —— 从会议转写提取「决议 / 行动项 / 未决问题」。
// 只做提取和保存到笔记 data.meetingReviewJson，不创建任务；任务必须由用户确认后另一步提交。
router.post('/meeting-extract', async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const { transcript, title, noteId } = (req.body ?? {}) as {
    transcript?: string; title?: string; noteId?: string;
  };
  const text = String(transcript || '').trim();
  if (!text) { res.status(400).json({ error: '转写文本为空，无法提取决议与行动项' }); return; }
  if (noteId && !getNote(userId, String(noteId))) {
    res.status(404).json({ error: '关联笔记不存在' });
    return;
  }
  const model = findDefaultModel(userId);
  if (!model) {
    res.status(409).json({ error: '未找到可用模型，请先在「设置 → 模型」配置并启用一个默认语言模型' });
    return;
  }
  try {
    const review = await extractMeetingReview(model, { transcript: text, title: String(title || '会议记录') });
    if (noteId) storeMeetingReview(userId, String(noteId), review);
    res.json({ data: review });
  } catch (e) {
    res.status(502).json({ error: errOf(e) });
  }
});

// POST /api/notes/meeting-review/:noteId/actions { actionIds: string[] }
// 只有用户勾选并提交的行动项才会进入任务列表；固定写入 office 主归属，不自动跨模式。
router.post('/meeting-review/:noteId/actions', (req: Request, res: Response) => {
  try {
    const actionIds = Array.isArray(req.body?.actionIds)
      ? req.body.actionIds.map((id: unknown) => String(id))
      : [];
    const result = commitMeetingActions(
      userIdOf(req),
      String(req.params.noteId),
      actionIds,
      executionProfileForRequest(isLoopbackRequest(req)),
    );
    res.json({ data: result });
  } catch (e) {
    res.status(400).json({ error: errOf(e) });
  }
});

// POST /api/notes/meeting-followup —— 「挂断即开工」（2026-12-16，Teamily 对标 P0-2）。
// 录音转写存进笔记后，用转写文本在一条独立新会话里后台跑「出纪要 + 待办」任务，
// 不劫持用户当前聊天会话（与 IM 机器人、发布队列的建会话+createTask 同构）。
// 入参：{ transcript, title?, audioUrl? }。无默认模型时 409，前端据此提示去「设置→模型」配置。
// ── 跨会议决策考古（2026-12-28）───────────────────────────────────────────
// GET /api/notes/meeting-items?text=&kind=&owner=&status=&since=&until=&limit=
// ★ 首次访问时懒跑一次历史回填（内部用 app_config 标记保证只跑一次），
//   比在服务端再起一个启动定时器省事，也不会让没用到该功能的实例付出代价。
router.get('/meeting-items', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  try {
    backfillMeetingItems(userId);
    const rows = searchMeetingItems(userId, {
      text: String(req.query.text || '').slice(0, 200) || undefined,
      kind: (['decision', 'action', 'question'] as const).includes(req.query.kind as any) ? req.query.kind as any : undefined,
      owner: String(req.query.owner || '').slice(0, 80) || undefined,
      status: String(req.query.status || '').slice(0, 20) || undefined,
      since: Number(req.query.since) || undefined,
      until: Number(req.query.until) || undefined,
      limit: Number(req.query.limit) || undefined,
    });
    res.json({ data: rows });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// GET /api/notes/meeting-items/trace?phrase= —— 同一件事跨会议的时间线（时间升序）
router.get('/meeting-items/trace', (req: Request, res: Response) => {
  const phrase = String(req.query.phrase || '').slice(0, 200);
  if (!phrase.trim()) { res.status(400).json({ error: '请先输入要追溯的话题' }); return; }
  try {
    res.json({ data: traceTopic(userIdOf(req), phrase) });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

// PATCH /api/notes/meeting-items/:id { status } —— open | done | waived
router.patch('/meeting-items/:id', (req: Request, res: Response) => {
  try {
    const ok = setMeetingItemStatus(userIdOf(req), String(req.params.id), String(req.body?.status || ''));
    if (!ok) { res.status(400).json({ error: '状态不合法或条目不存在' }); return; }
    res.json({ data: { updated: true } });
  } catch (e) {
    res.status(500).json({ error: errOf(e) });
  }
});

router.post('/meeting-followup', (req, res) => {
  const userId = userIdOf(req);
  const { transcript, title, audioUrl } = (req.body ?? {}) as {
    transcript?: string; title?: string; audioUrl?: string;
  };
  const text = String(transcript || '').trim();
  if (!text) { res.status(400).json({ error: '转写文本为空，无法生成纪要' }); return; }
  const model = getDefaultModel(userId);
  if (!model) {
    res.status(409).json({ error: '未找到可用模型，请先在「设置 → 模型平台」配置并启用一个默认模型' });
    return;
  }
  // 转写可能很长，护栏截断避免撑爆 prompt（2h 会议转写可达数万 token）。
  const TRIM = 60_000;
  const body = text.length > TRIM ? text.slice(0, TRIM) + '\n…（转写过长已截断）' : text;
  const noteTitle = String(title || '').trim() || '会议记录';
  const convTitle = `会议纪要 · ${noteTitle}`.slice(0, 60);
  const convId = uuid();
  const now = Date.now();
  db.prepare(
    `INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, permission_mode, mode, task_type, title_source, source, source_meta_json, created_at, updated_at)
     VALUES (?, ?, ?, 'a_default_assistant', ?, ?, NULL, '[]', '[]', 0, 'readonly', 'office', NULL, 'auto', NULL, ?, ?, ?)`,
  ).run(convId, userId, convTitle, model.platformId, model.modelId, JSON.stringify({ from: 'note-meeting' }), now, now);
  const userContent = [
    `请把下面这段会议录音转写整理成一份结构化「会议纪要」，直接输出正文（不要复述任务）。要求：`,
    `1. 顶部：会议主题（据内容归纳）、一句话概述。`,
    `2. 要点纪要：分议题用小标题归纳关键讨论点，去掉口水话、保留结论。`,
    `3. 决议：明确列出一条条已达成的决定（没有就写「无」）。`,
    `4. 待办清单：用 - [ ] 列出行动项，尽量标注负责人与时间（转写里没提到就留空，不要编造）。`,
    audioUrl ? `\n（原录音：${audioUrl}）` : '',
    `\n===== 转写原文 =====\n`,
    body,
  ].filter(Boolean).join('\n');
  try {
    const taskId = createTask({
      conversationId: convId, userId,
      platformId: model.platformId, modelId: model.modelId,
      userContent, agentId: 'a_default_assistant', origin: 'notes',
      executionProfile: executionProfileForRequest(isLoopbackRequest(req)),
    });
    res.json({ data: { conversationId: convId, taskId, title: convTitle } });
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (msg.startsWith('CONVERSATION_')) { res.status(409).json({ error: msg }); return; }
    // 会话建了但任务没建成功 → 清掉空壳，避免留下一条无任务的僵尸会话。
    try { db.prepare('DELETE FROM conversation WHERE id = ?').run(convId); } catch { /* ignore */ }
    res.status(500).json({ error: `纪要任务派发失败：${msg}` });
  }
});

export default router;
