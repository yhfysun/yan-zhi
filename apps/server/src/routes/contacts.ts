// 通讯录核心 HTTP 路由（/api/contacts）——薄编排，业务在 contactsService / parse.js
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { contactsService } from '../contacts/service.js';

const router = Router();
router.use(authMiddleware);
function uid(req: { user?: { userId?: string } }): string { return req.user?.userId || 'local'; }

router.get('/', (req, res) => res.json({ ok: true, data: contactsService.list(uid(req), String(req.query.q || '')) }));
router.get('/:id', (req, res) => res.json({ ok: true, data: contactsService.get(uid(req), req.params.id) }));
router.post('/', (req, res) => { const r = contactsService.add(uid(req), req.body || {}); res.status(r.ok ? 200 : 400).json(r); });
router.patch('/:id', (req, res) => { const r = contactsService.patch(uid(req), req.params.id, req.body || {}); res.status(r.ok ? 200 : 400).json(r); });
router.delete('/:id', (req, res) => res.json(contactsService.remove(uid(req), req.params.id)));
router.post('/recognize', (req, res) => res.json({ ok: true, data: contactsService.recognize(String(req.body?.text || '')) }));
router.post('/from-text', (req, res) => { const r = contactsService.fromText(uid(req), String(req.body?.text || '')); res.status(r.ok ? 200 : 400).json(r); });
// 图片识别：body { image: base64 }。后端本地 OCR（RapidOCR 优先）→ 二维码/文字 → 结构化候选。
router.post('/scan', async (req, res) => {
  try { const r = await contactsService.scanImage(String(req.body?.image || '')); res.status(r.ok ? 200 : 400).json(r); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 160) }); }
});

export default router;
