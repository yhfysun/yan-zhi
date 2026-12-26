import { Router, type Request, type Response } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { transcribeVoiceAudio } from '../services/voice-transcribe.js';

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

export default router;
