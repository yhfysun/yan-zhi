import { Router, type Request, type Response } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { transcribeVoiceAudio } from '../services/voice-transcribe.js';
import { getPolishSettings, polishTranscript, savePolishSettings } from '../services/voice-polish.js';

const router = Router();
router.use(authMiddleware);

// Neutral voice transcription endpoint. Kept separate from /api/learning/voice so
// computer control does not depend on the learning feature namespace.
router.post('/transcribe', async (req: Request, res: Response) => {
  try {
    if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
      res.status(403).json({
        error: '网络版禁止在 Web 后端临时落盘并启动 whisper；请在本地桌面版或绑定壳执行。',
        code: 'HOSTED_VOICE_TRANSCRIBE_DISABLED',
      });
      return;
    }
    const body = (req.body || {}) as {
      audioBase64?: string;
      mime?: string;
      language?: string;
      duration?: number;
    };
    const result = await transcribeVoiceAudio({
      ...body,
      duration: body.duration || 120,
      maxBytes: 15 * 1024 * 1024,
      tmpPrefix: 'voice-control',
    });
    if (!result.ok) {
      res.status(result.status || 400).json({
        error: result.error || '识别失败',
        ...(result.extra || {}),
      });
      return;
    }
    res.json({ data: { text: result.text || '', model: result.model || '' } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// ── 语音成稿（2026-12-28，机制参考 Chatterfly「说话即成稿」）─────────────────
// ★ 只走用户已配置的模型，不新增任何第三方出口（红线 4）。
router.get('/polish/settings', (req: Request, res: Response) => {
  res.json({ data: getPolishSettings(String(req.user?.userId || 'guest')) });
});

router.put('/polish/settings', (req: Request, res: Response) => {
  try {
    res.json({ data: savePolishSettings(String(req.user?.userId || 'guest'), req.body || {}) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/voice/polish { raw, scene?, tone? }
// 失败一定带 text=原文：前端已经先把原文插进输入框了，这里不能吞字。
router.post('/polish', async (req: Request, res: Response) => {
  const userId = String(req.user?.userId || 'guest');
  const raw = String((req.body || {}).raw || '');
  try {
    const result = await polishTranscript(userId, {
      raw,
      scene: (req.body || {}).scene,
      tone: (req.body || {}).tone,
    });
    res.json({ data: result });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err), data: { ok: false, text: raw, reason: 'MODEL_ERROR' } });
  }
});

export default router;
