// 智造设计 · 模型角色配置（生图 / 分析 / 识图）。
//
// 后台可显式指定三类模型；留空时走默认策略：
//   · 生图：显式配置 > 模型平台优先级 > 天材 nano-banana 等默认策略
//   · 分析：天材 GPT / 免费问答模型优先（web-session 一问一答），再到通用默认模型
//   · 识图：支持 vision 能力的模型（含讯飞等多模态），非讯飞兼容端点优先，显式配置优先

import { db } from '../db.js';
import { TOKEN_DEAD_PLATFORM_IDS_SQL } from './token-pool.js';
import type { PlatformModelRow } from './llm-call.js';
import { isTiancaiGptImageModel } from '@yan-zhi/shared';
import {
  declaresReferenceImageCapability,
  isLocalLlmMediaGateway,
  isKnownTextOnlyImageModel,
  isKeylessLocalMediaUrl,
} from './media-endpoints.js';
import { compareModelPriority } from './model-ranking.js';

export const DESIGN_MODEL_CONFIG_KEY = 'design_studio_model_config';

export interface DesignStudioModelConfig {
  textToImageModelId?: string;
  imageToImageModelId?: string;
  analysisModelId?: string;
  visionModelId?: string;
  textToVideoModelId?: string;
  imageToVideoModelId?: string;
  updatedAt?: number;
}

export type DesignMediaRole = 'text-to-image' | 'image-to-image' | 'text-to-video' | 'image-to-video';

interface ModelRow {
  model_row_id: string;
  user_id: string;
  platform_id: string;
  model_id: string;
  alias: string | null;
  type: string;
  capabilities_json: string | null;
  is_default: number;
  priority: number | null;
  is_public: number;
  created_at: number;
  platform_name: string;
  protocol: string;
  api_url: string;
  api_key_enc: string | null;
  headers_json: string | null;
  is_builtin: number;
  preset_key: string | null;
}

export interface DesignModelCandidate extends PlatformModelRow {
  id: string;
  modelRowId: string;
  platformId: string;
  modelId: string;
  label: string;
  protocol: string;
  presetKey: string | null;
  score: number;
}

function cleanId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : undefined;
}

/**
 * 免登录独立智造设计使用 guest 身份，但模型配置属于系统管理员；
 * guest 请求统一回落到管理员账号的模型/平台，普通登录用户仍用自己的配置。
 */
export function resolveDesignModelOwnerId(userId: string): string {
  const id = String(userId || '').trim();
  if (id && id !== 'guest') return id;
  const configured = String(process.env.YZ_DESIGN_PUBLIC_OWNER_USER_ID || '').trim();
  if (configured) return configured;
  try {
    const row = db.prepare(
      `SELECT ur.user_id AS user_id
       FROM user_role ur
       JOIN user u ON u.id = ur.user_id
       WHERE ur.role_id = 'role_admin'
       ORDER BY CASE WHEN u.username = 'yanZhiPower' THEN 0 ELSE 1 END, ur.created_at ASC
       LIMIT 1`,
    ).get() as { user_id?: string } | undefined;
    if (row?.user_id) return row.user_id;
  } catch { /* ignore */ }
  return id || 'guest';
}

export function getDesignStudioModelConfig(): DesignStudioModelConfig {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(DESIGN_MODEL_CONFIG_KEY) as { value: string } | undefined;
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    const legacyImage = cleanId(parsed.imageModelId);
    return {
      ...(cleanId(parsed.textToImageModelId) ? { textToImageModelId: cleanId(parsed.textToImageModelId) } : {}),
      ...(cleanId(parsed.imageToImageModelId) || legacyImage
        ? { imageToImageModelId: cleanId(parsed.imageToImageModelId) || legacyImage }
        : {}),
      ...(cleanId(parsed.analysisModelId) ? { analysisModelId: cleanId(parsed.analysisModelId) } : {}),
      ...(cleanId(parsed.visionModelId) ? { visionModelId: cleanId(parsed.visionModelId) } : {}),
      ...(cleanId(parsed.textToVideoModelId) ? { textToVideoModelId: cleanId(parsed.textToVideoModelId) } : {}),
      ...(cleanId(parsed.imageToVideoModelId) ? { imageToVideoModelId: cleanId(parsed.imageToVideoModelId) } : {}),
      ...(Number.isFinite(Number(parsed.updatedAt)) ? { updatedAt: Number(parsed.updatedAt) } : {}),
    };
  } catch {
    return {};
  }
}

function listReadableModelRows(userId: string): ModelRow[] {
  const ownerId = resolveDesignModelOwnerId(userId);
  try {
    return db.prepare(
      `SELECT
         m.id AS model_row_id, m.user_id, m.platform_id, m.model_id, m.alias, m.type,
         m.capabilities_json, m.is_default, m.priority, m.is_public, m.created_at,
         p.name AS platform_name, p.protocol, p.api_url, p.api_key_enc, p.headers_json,
         p.is_builtin, p.preset_key
       FROM model m
       JOIN platform p ON p.id = m.platform_id
       WHERE m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
         AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL})
         AND (
           m.user_id = ?
           OR (m.is_public = 1 AND (p.user_id = ? OR p.is_public = 1))
         )`,
    ).all(ownerId, ownerId) as ModelRow[];
  } catch {
    return [];
  }
}

function hasCapability(row: ModelRow, capability: string): boolean {
  try {
    const caps = JSON.parse(row.capabilities_json || '[]');
    return Array.isArray(caps) && caps.some((item) => String(item).toLowerCase() === capability);
  } catch {
    return false;
  }
}

function isTiancaiWeb(row: ModelRow): boolean {
  return row.protocol === 'web-session' && row.preset_key === 'tiancai-web';
}

function isXunfeiCompat(row: ModelRow): boolean {
  return /xf-yun\.com\/v2/i.test(String(row.api_url || ''));
}

function isUnsupportedReferenceImageModel(row: ModelRow): boolean {
  if (isLocalLlmMediaGateway(row.api_url)) return false;
  if (declaresReferenceImageCapability(row.capabilities_json)) return false;
  if (
    /agnes-ai\.com/i.test(String(row.api_url || ''))
    && /^agnes-image-/i.test(String(row.model_id || ''))
  ) {
    return true;
  }
  if (isKnownTextOnlyImageModel(row.model_id)) return true;
  return isKeylessLocalMediaUrl(row.api_url);
}

function isTiancaiGptImageRow(row: ModelRow): boolean {
  return isTiancaiWeb(row) && isTiancaiGptImageModel(row.model_id);
}

function toCandidate(row: ModelRow, score: number): DesignModelCandidate {
  return {
    id: row.model_row_id,
    model_id: row.model_id,
    pid: row.platform_id,
    platform_id: row.platform_id,
    api_url: row.api_url,
    api_key_enc: row.api_key_enc || '',
    protocol: row.protocol,
    headers_json: row.headers_json,
    modelRowId: row.model_row_id,
    platformId: row.platform_id,
    modelId: row.model_id,
    label: `${row.alias?.trim() || row.model_id} · ${row.platform_name}`,
    presetKey: row.preset_key,
    score,
  };
}

/**
 * 分析类问答模型候选：显式配置 > 模型优先级 > 天材 GPT/免费问答 > 其他 web-session > 默认 LLM > 其余。
 */
export function resolveDesignAnalysisCandidates(userId: string): DesignModelCandidate[] {
  const config = getDesignStudioModelConfig();
  const tiancaiPreferred = ['gpt-5-mini', 'gpt-6-instant', 'gpt-4o-mini', 'gpt-6-thinking'];
  const rows = listReadableModelRows(userId).filter((row) => row.type === 'llm');
  return rows
    .map((row) => {
      const configured = Boolean(config.analysisModelId && row.model_row_id === config.analysisModelId);
      let score = 100;
      if (!configured && isTiancaiWeb(row)) {
        const index = tiancaiPreferred.indexOf(row.model_id);
        score = index >= 0 ? -1_000 + index * 10 : -500;
      } else if (!configured && row.protocol === 'web-session') score = -100;
      else if (!configured && row.is_default) score = 0;
      return { row, configured, score };
    })
    .sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1;
      const priority = compareModelPriority(a.row, b.row);
      return priority || a.score - b.score;
    })
    .map(({ row, configured, score }) => toCandidate(row, configured ? -10_000 : score));
}

/**
 * 识图模型候选：显式配置 > 模型优先级 > 非讯飞文本兼容端点的视觉模型 > 讯飞等视觉模型。
 */
export function resolveDesignVisionCandidates(userId: string): DesignModelCandidate[] {
  const config = getDesignStudioModelConfig();
  const rows = listReadableModelRows(userId).filter((row) => row.type === 'llm' && hasCapability(row, 'vision'));
  const configured = config.visionModelId
    ? rows.find((row) => row.model_row_id === config.visionModelId)
    : undefined;
  // 讯飞 /v2 文本兼容端点会吞掉图片输入，自动模式不尝试；只有后台显式指定时才试。
  const usable = rows.filter((row) => !isXunfeiCompat(row));
  const rest = usable
    .filter((row) => row.model_row_id !== configured?.model_row_id)
    .map((row) => ({ row, score: row.is_default ? -10 : 0 }))
    .sort((a, b) => compareModelPriority(a.row, b.row) || a.score - b.score)
    .map(({ row, score }) => toCandidate(row, score));
  return [
    ...(configured ? [toCandidate(configured, -10_000)] : []),
    ...rest,
  ];
}

export function validateDesignModelConfigInput(userId: string, raw: unknown): {
  ok: true;
  config: DesignStudioModelConfig;
} | {
  ok: false;
  error: string;
} {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const rows = new Map(listReadableModelRows(userId).map((row) => [row.model_row_id, row]));
  const result: DesignStudioModelConfig = {};
  const roles: Array<{
    key: keyof Pick<
      DesignStudioModelConfig,
      | 'textToImageModelId'
      | 'imageToImageModelId'
      | 'analysisModelId'
      | 'visionModelId'
      | 'textToVideoModelId'
      | 'imageToVideoModelId'
    >;
    label: string;
    accepts: (row: ModelRow) => boolean;
  }> = [
    {
      key: 'textToImageModelId',
      label: '文生图模型',
      accepts: (row) => row.type === 'image' || isTiancaiGptImageRow(row),
    },
    {
      key: 'imageToImageModelId',
      label: '图生图模型',
      accepts: (row) => (
        (row.type === 'image' || isTiancaiGptImageRow(row))
        && !isUnsupportedReferenceImageModel(row)
      ),
    },
    { key: 'analysisModelId', label: '分析模型', accepts: (row) => row.type === 'llm' },
    {
      key: 'visionModelId',
      label: '识图模型',
      accepts: (row) => row.type === 'llm' && hasCapability(row, 'vision'),
    },
    {
      key: 'textToVideoModelId',
      label: '文生视频模型',
      accepts: (row) => row.type === 'video' || hasCapability(row, 'video'),
    },
    {
      key: 'imageToVideoModelId',
      label: '图生视频模型',
      accepts: (row) => row.type === 'video' || hasCapability(row, 'video'),
    },
  ];
  for (const role of roles) {
    const id = cleanId(input[role.key]);
    if (!id) continue;
    const row = rows.get(id);
    if (!row) return { ok: false, error: `${role.label}不存在、已停用或当前账号无权使用` };
    if (!role.accepts(row)) return { ok: false, error: `${role.label}所选模型能力不匹配` };
    result[role.key] = id;
  }
  return { ok: true, config: result };
}

export function saveDesignStudioModelConfig(config: DesignStudioModelConfig): DesignStudioModelConfig {
  const next: DesignStudioModelConfig = {
    ...(config.textToImageModelId ? { textToImageModelId: config.textToImageModelId } : {}),
    ...(config.imageToImageModelId ? { imageToImageModelId: config.imageToImageModelId } : {}),
    ...(config.analysisModelId ? { analysisModelId: config.analysisModelId } : {}),
    ...(config.visionModelId ? { visionModelId: config.visionModelId } : {}),
    ...(config.textToVideoModelId ? { textToVideoModelId: config.textToVideoModelId } : {}),
    ...(config.imageToVideoModelId ? { imageToVideoModelId: config.imageToVideoModelId } : {}),
    updatedAt: Date.now(),
  };
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(DESIGN_MODEL_CONFIG_KEY, JSON.stringify(next), next.updatedAt);
  return next;
}

/** 后台配置的媒体模型偏好（生图/视频的四种模式）；未配置返回 null。 */
export function resolveDesignMediaPreference(
  userId: string,
  role: DesignMediaRole,
): { platformId: string; modelId: string; modelRowId: string; label: string } | null {
  const config = getDesignStudioModelConfig();
  const id = role === 'text-to-image'
    ? config.textToImageModelId
    : role === 'image-to-image'
      ? config.imageToImageModelId
      : role === 'text-to-video'
        ? config.textToVideoModelId
        : config.imageToVideoModelId;
  if (!id) return null;
  const row = listReadableModelRows(userId).find((item) => item.model_row_id === id);
  if (!row) return null;
  return {
    platformId: row.platform_id,
    modelId: row.model_id,
    modelRowId: row.model_row_id,
    label: `${row.alias?.trim() || row.model_id} · ${row.platform_name}`,
  };
}
