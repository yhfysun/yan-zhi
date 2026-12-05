/**
 * 独立审查设置（2026-12-05 用户拍板：审查门禁**不是强制的**，模型配置用**表单**不是环境变量）
 *
 * 两个端点：
 *   GET /api/reviewer-settings   —— 当前配置（缺失回落默认，前端直接渲染）
 *   PUT /api/reviewer-settings   —— 保存（设置页「保存」一步到位）
 *
 * 配置存 app_config key='reviewer_settings'（先例：cost-budget / model-pools）。
 *
 * ★ 字段语义（用户 2026-12-05 口径）：
 *   - `enabled`：审查门禁开关，**默认 false** —— 审查是可选动作，不强制跑。
 *     true 时也只在「用户开启审查」的会话/任务里生效，不全局劫持编码流程。
 *   - `platformId` / `modelId`：审查员用什么模型。**空 = 跟主智能体一致**（缺省语义）。
 *     前端表单下拉选模型平台与模型；环境变量仅作 dev 兜底，主入口是这里。
 */
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';

const router = Router();
router.use(authMiddleware);

export interface ReviewerSettings {
  /** 审查门禁开关（默认 false：审查不强制，按需触发） */
  enabled: boolean;
  /** 审查员模型平台；空 = 跟主智能体一致 */
  platformId: string;
  /** 审查员模型；空 = 跟主智能体一致 */
  modelId: string;
}

const APP_CONFIG_KEY = 'reviewer_settings';

export const DEFAULT_REVIEWER_SETTINGS: ReviewerSettings = {
  enabled: false,
  platformId: '',
  modelId: '',
};

/** 配置清洗：只认白名单字段，坏值回落默认（绝不把脏值写进 app_config） */
export function sanitizeReviewerSettings(input: unknown): ReviewerSettings {
  const v = (input ?? {}) as Record<string, unknown>;
  const str = (x: unknown): string => (typeof x === 'string' ? x.trim().slice(0, 200) : '');
  return {
    enabled: v.enabled === true,
    platformId: str(v.platformId),
    modelId: str(v.modelId),
  };
}

export function getReviewerSettings(): ReviewerSettings {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(APP_CONFIG_KEY) as any;
    if (!row?.value) return { ...DEFAULT_REVIEWER_SETTINGS };
    return sanitizeReviewerSettings(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_REVIEWER_SETTINGS };
  }
}

router.get('/', (_req: Request, res: Response) => {
  res.json({ data: getReviewerSettings() });
});

router.put('/', (req: Request, res: Response) => {
  const cfg = sanitizeReviewerSettings(req.body);
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(APP_CONFIG_KEY, JSON.stringify(cfg), Date.now());
  res.json({ data: cfg });
});

export default router;
