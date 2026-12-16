import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { enqueueRuntimeContextUpdate } from '../llm-task-manager.js';
import { truncateSkillBody } from '../services/project-skills.js';
import type { RuntimeContextUpdateKind } from '../services/runtime-context.js';

const router = Router();
router.use(authMiddleware);

const SKILL_BODY_MAX = 2000;
const MEMORY_MAX = 2400;
const TEXT_MAX = 2000;

function parseSkillIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))).slice(0, 8);
}

function loadConversation(conversationId: string, userId: string) {
  return db.prepare(
    'SELECT id, skill_ids_json FROM conversation WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND archived_at IS NULL',
  ).get(conversationId, userId) as { id: string; skill_ids_json?: string | null } | undefined;
}

function loadSkill(skillId: string, userId: string) {
  return db.prepare(
    'SELECT id, name, description, body, enabled, user_id, is_public FROM skill WHERE id = ? AND enabled = 1 AND (user_id = ? OR user_id IS NULL OR is_public = 1)',
  ).get(skillId, userId) as { id: string; name: string; description?: string | null; body?: string | null } | undefined;
}

function skillContent(skill: { id: string; name: string; description?: string | null; body?: string | null }): string {
  const body = truncateSkillBody(skill.body || '', SKILL_BODY_MAX);
  return [
    `Skill：${skill.name}（${skill.id}）`,
    skill.description ? `说明：${skill.description}` : '',
    body,
  ].filter(Boolean).join('\n');
}

function clientUpdateId(req: Request): string | undefined {
  const raw = String(req.body?.clientId || req.body?.clientMsgId || '').trim();
  return raw ? raw.slice(0, 160) : undefined;
}

router.post('/conversations/:id/updates', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const conversationId = String(req.params.id || '');
  const conv = loadConversation(conversationId, userId);
  if (!conv) {
    res.status(404).json({ error: '会话不存在、已归档或不属于当前用户' });
    return;
  }

  const action = String(req.body?.action || '').trim();
  const clientId = clientUpdateId(req);

  try {
    if (action === 'append-skills' || action === 'append-skill') {
      const ids = action === 'append-skills'
        ? parseSkillIds(req.body?.skillIds)
        : parseSkillIds([req.body?.skillId]);
      if (!ids.length) {
        res.status(400).json({ error: '缺少 skillId / skillIds' });
        return;
      }
      const skills = ids.map((id) => loadSkill(id, userId));
      if (skills.some((skill) => !skill)) {
        res.status(400).json({ error: 'Skill 不存在、已禁用或当前用户不可用' });
        return;
      }
      const valid = skills.filter(Boolean) as Array<{ id: string; name: string; description?: string | null; body?: string | null }>;
      const previous = (() => {
        try { return JSON.parse(conv.skill_ids_json || '[]') as unknown[]; } catch { return []; }
      })().map((x) => String(x));
      const nextIds = Array.from(new Set([...previous, ...valid.map((skill) => skill.id)]));
      db.prepare('UPDATE conversation SET skill_ids_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(nextIds), Date.now(), conversationId);

      const content = valid.map(skillContent).join('\n\n---\n\n');
      const queued = enqueueRuntimeContextUpdate(conversationId, userId, {
        kind: 'append-skill',
        label: valid.map((skill) => skill.name).join('、'),
        content,
        clientId,
      });
      res.json({
        data: {
          status: queued.status === 'queued' ? 'queued' : 'saved',
          persisted: true,
          skillIds: nextIds,
          updateId: queued.updateId,
          duplicate: !!queued.duplicate,
        },
      });
      return;
    }

    if (action === 'emphasize-skill') {
      const skillId = String(req.body?.skillId || '').trim();
      const skill = skillId ? loadSkill(skillId, userId) : undefined;
      if (!skill) {
        res.status(400).json({ error: 'Skill 不存在、已禁用或当前用户不可用' });
        return;
      }
      const queued = enqueueRuntimeContextUpdate(conversationId, userId, {
        kind: 'emphasize-skill',
        label: skill.name,
        content: skillContent(skill),
        clientId,
      });
      res.json({
        data: {
          status: queued.status,
          updateId: queued.updateId,
          duplicate: !!queued.duplicate,
        },
      });
      return;
    }

    if (action === 'emphasize-memory') {
      const memoryId = String(req.body?.memoryId || '').trim();
      const memory = memoryId
        ? db.prepare('SELECT id, content FROM memory WHERE id = ? AND user_id = ?').get(memoryId, userId) as
          | { id: string; content: string }
          | undefined
        : undefined;
      if (!memory) {
        res.status(404).json({ error: '记忆不存在或不属于当前用户' });
        return;
      }
      const queued = enqueueRuntimeContextUpdate(conversationId, userId, {
        kind: 'emphasize-memory',
        label: memoryId,
        content: String(memory.content || '').slice(0, MEMORY_MAX),
        clientId,
      });
      res.json({
        data: {
          status: queued.status,
          updateId: queued.updateId,
          duplicate: !!queued.duplicate,
        },
      });
      return;
    }

    if (action === 'emphasize-text') {
      const content = String(req.body?.content || '').trim().slice(0, TEXT_MAX);
      if (!content) {
        res.status(400).json({ error: 'emphasis content 不能为空' });
        return;
      }
      const queued = enqueueRuntimeContextUpdate(conversationId, userId, {
        kind: 'emphasize-text',
        label: String(req.body?.label || '').slice(0, 80) || undefined,
        content,
        clientId,
      });
      res.json({
        data: {
          status: queued.status,
          updateId: queued.updateId,
          duplicate: !!queued.duplicate,
        },
      });
      return;
    }

    res.status(400).json({ error: '未知的上下文更新动作' });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

export default router;
