/**
 * 入站 webhook（2026-12-15 §4.4）：外部/前端把事件 POST 进来，落 goal_trigger_event（幂等）+ 发事件总线。
 *
 *   POST /api/hooks/:source   body: { eventId, goalId?, payload?, user_id? }
 *
 * 幂等复用 goal_trigger 的 (source + event_id)：重复投递不二次触发（返 duplicate）。
 * ★ 本轮走已登录通道（authMiddleware），不暴露公网无鉴权入口；公网 HMAC 签名留 P2。
 * ★ 纯新增 + 复用既有存储，不改主循环/唤醒既有路径 ⇒ 零回归。
 */
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { findGoalTrigger, saveGoalTrigger } from '../services/goal-trigger.js';
import { emit } from '../services/event-bus.js';
import { createAgentJob } from '../services/agent-jobs.js';

const router = Router();
router.use(authMiddleware);

router.post('/:source', (req: Request, res: Response) => {
  try {
    const source = String(req.params.source || '').slice(0, 120);
    if (!source) return res.status(400).json({ error: 'source 必填' });
    const eventId = String(req.body?.eventId || '').trim();
    if (!eventId) return res.status(400).json({ error: 'eventId 必填（用于幂等去重）' });
    const userId = req.user?.userId || 'guest';
    const goalId = req.body?.goalId ? String(req.body.goalId) : null;

    const existing = findGoalTrigger(userId, source, eventId);
    if (existing) return res.json({ data: { ok: true, duplicate: true, id: existing.id } });

    let saved;
    try {
      saved = saveGoalTrigger({
        userId,
        source,
        eventId,
        goalId: goalId || '',
        payload: req.body?.payload ?? {},
      });
    } catch (e: any) {
      // 真并发下 UNIQUE 冲突 ⇒ 视作重复，不当错误
      if (/已处理过|UNIQUE/i.test(String(e?.message || ''))) {
        const again = findGoalTrigger(userId, source, eventId);
        return res.json({ data: { ok: true, duplicate: true, id: again?.id ?? null } });
      }
      throw e;
    }
    // 通知订阅方（goal runner 等）；总线失败绝不影响入站应答。
    emit('hook.received', { source, eventId, goalId, userId, payload: req.body?.payload ?? {} });
    let agentJobId: string | null = null;
    if (req.body?.agentJob && typeof req.body.agentJob === 'object' && !Array.isArray(req.body.agentJob)) {
      const spec = req.body.agentJob as Record<string, unknown>;
      const payloadText = (() => {
        try { return JSON.stringify(req.body?.payload ?? {}); } catch { return '{}'; }
      })();
      const created = createAgentJob(userId, {
        ...spec,
        workspaceId: (req as any).workspace?.workspace?.id || null,
        executionProfile: requestExecutionProfile(req),
        title: String(spec.title || `[事件] ${source}`).trim(),
        instruction: String(spec.instruction || `事件 ${source}/${eventId} 触发了这张 AI 工作单。\n\n事件载荷：\n${payloadText}`).trim(),
        sourceKind: 'hook',
        sourceId: `${source}:${eventId}`,
        idempotencyKey: `hook:${source}:${eventId}`,
      });
      agentJobId = created.job.id;
    }
    res.json({ data: { ok: true, duplicate: false, id: saved.id, agentJobId } });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'hook failed' });
  }
});

export default router;
