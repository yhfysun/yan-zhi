import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { hydrateSnapshot } from '../services/context-snapshot.js';
import { markEvidenceLostForMessages } from '../services/memory-service.js';

const router = Router();
router.use(authMiddleware);

// GET /api/messages/:mid/snapshot  按需获取单条消息的提示词快照
// 历史会话列表接口不再携带快照（减小还原流量），点「查看提示词」时才按需拉取。
router.get('/:mid/snapshot', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const row = db.prepare('SELECT id, system_prompt_snapshot FROM message WHERE id = ? AND user_id = ?').get(req.params.mid, userId) as any;
  if (!row) { res.status(404).json({ error: '消息不存在' }); return; }
  // ★ 回填：库里只存「messages 的 id 引用」，这里换回正文，返回结构与旧格式**完全一致**
  //   → 前端 formatSnapshot 零改动。见 services/context-snapshot.ts。
  res.json({ data: { id: row.id, systemPromptSnapshot: hydrateSnapshot(row.system_prompt_snapshot) } });
});

// PATCH /api/messages/:mid
router.patch('/:mid', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const mid = req.params.mid;
  const row = db.prepare('SELECT * FROM message WHERE id = ? AND user_id = ?').get(mid, userId) as any;
  if (!row) { res.status(404).json({ error: '消息不存在' }); return; }

  const sets: string[] = [];
  const vals: any[] = [];
  if (req.body.content !== undefined) { sets.push('content = ?'); vals.push(req.body.content); }
  if (req.body.reasoningContent !== undefined) { sets.push('reasoning_content = ?'); vals.push(req.body.reasoningContent); }
  if (req.body.tokens !== undefined) { sets.push('tokens = ?'); vals.push(req.body.tokens); }
  if (req.body.toolCalls !== undefined) { sets.push('tool_calls_json = ?'); vals.push(JSON.stringify(req.body.toolCalls)); }
  if (req.body.systemPromptSnapshot !== undefined) { sets.push('system_prompt_snapshot = ?'); vals.push(req.body.systemPromptSnapshot); }
  // 内嵌数据浏览/看板的展示态：只存 UI 状态，限 16KB 防滥用
  if (req.body.dataView !== undefined) {
    const view = req.body.dataView && typeof req.body.dataView === 'object' ? req.body.dataView : null;
    const json = view ? JSON.stringify(view) : null;
    if (json && json.length > 16 * 1024) { res.status(400).json({ error: 'dataView 过大（>16KB）' }); return; }
    sets.push('data_view_json = ?');
    vals.push(json);
  }
  if (sets.length === 0) { res.json({ data: row }); return; }
  vals.push(mid);
  db.prepare(`UPDATE message SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const updated = db.prepare('SELECT * FROM message WHERE id = ?').get(mid);
  res.json({ data: updated });
});

// DELETE /api/messages/:mid
router.delete('/:mid', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const mid = req.params.mid;
  const row = db.prepare('SELECT * FROM message WHERE id = ? AND user_id = ?').get(mid, userId);
  if (!row) { res.status(404).json({ error: '消息不存在' }); return; }
  db.prepare('DELETE FROM message WHERE id = ?').run(mid);
  // ★ Octop 对照优化 ⑥：该消息若是活跃记忆的证据来源，标记证据失效（召回层随后排除）。
  markEvidenceLostForMessages(userId, [mid]);
  res.json({ ok: true });
});

export default router;
