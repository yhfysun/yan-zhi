import type { Model, Platform } from '@yan-zhi/shared';
import type { YzSqliteDb } from './sqlite-driver.js';
import { resolvePool } from './model-pools.js';
import { modelPriorityOrderSql } from './model-ranking.js';

export interface ResolvedGatewayModel {
  platform: Platform;
  model: Model;
  requestedModel: string;
}

export type GatewayModelPurpose = 'chat' | 'embedding' | 'image' | 'video' | 'rerank' | 'audio';

export type GatewayModelResolutionError = {
  error: string;
  code: 'model_not_allowed' | 'model_not_found';
};

export type GatewayModelResolution =
  | { candidates: ResolvedGatewayModel[]; requestedModel: string }
  | GatewayModelResolutionError;

function platformFromRow(row: any): Platform {
  let headers: Record<string, string> = {};
  try {
    headers = JSON.parse(row.headers_json || '{}') || {};
  } catch {
    headers = {};
  }
  return {
    // 显式模型查询返回的是 `model.* + platform.*` 联查行：平台 id 在
    // m.platform_id，`row.id` 是模型主键。loadPlatformForModel 返回 p.* 时
    // 才以 row.id 为平台 id。
    id: String(row.platform_id ?? row.pid ?? row.id),
    name: String(row.platform_name ?? row.name ?? ''),
    protocol: String(row.protocol || 'openai') as Platform['protocol'],
    apiUrl: String(row.api_url || ''),
    apiKeyEnc: String(row.api_key_enc || ''),
    headers,
    status: 'unknown',
  } as Platform;
}

function modelFromRow(row: any): Model {
  let capabilities: string[] = [];
  try {
    const parsed = JSON.parse(row.capabilities_json || '[]');
    if (Array.isArray(parsed)) capabilities = parsed;
  } catch {
    capabilities = [];
  }
  return {
    id: String(row.id),
    platformId: String(row.platform_id),
    modelId: String(row.model_id),
    alias: row.alias || undefined,
    type: row.type || 'llm',
    contextWindow: Number(row.context_window) || 32768,
    priority: Number(row.priority) || 0,
    capabilities,
    enabled: Number(row.enabled) !== 0,
    isDefault: Number(row.is_default) === 1,
  } as Model;
}

function loadPlatformForModel(db: YzSqliteDb, userId: string, platformId: string): Platform | null {
  const row = db.prepare(`
    SELECT p.*
      FROM platform p
     WHERE p.id = ? AND p.llm_enabled = 1
       AND p.protocol <> 'web-session'
       AND (p.user_id = ? OR p.is_public = 1)
  `).get(platformId, userId) as any;
  return row ? platformFromRow(row) : null;
}

function allowedModelIds(allowedModels: string[]): Set<string> {
  return new Set(allowedModels.map((item) => item.trim()).filter(Boolean));
}

function isAutoModel(value: string): boolean {
  return value === 'auto' || value === 'yanzhi/auto' || value === 'yz/auto';
}

export function resolveGatewayCandidates(
  db: YzSqliteDb,
  userId: string,
  requested: string,
  allowedModels: string[],
  purpose: GatewayModelPurpose = 'chat',
): GatewayModelResolution {
  const modelName = String(requested || '').trim();
  const allowed = allowedModelIds(allowedModels);
  if (isAutoModel(modelName)) {
    if (!allowed.has('*') && !allowed.has('auto')) {
      return { error: `模型不在该密钥白名单内: ${modelName}`, code: 'model_not_allowed' };
    }
    if (purpose === 'chat') {
      const pool = resolvePool(db, { userId }, 'llm');
      const seen = new Set<string>();
      const candidates: ResolvedGatewayModel[] = [];
      for (const entry of pool) {
        const platform = loadPlatformForModel(db, userId, entry.platformId);
        if (!platform) continue;
        const key = `${platform.id}:${entry.model.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({ platform, model: entry.model, requestedModel: modelName });
      }
      if (!candidates.length) {
        return { error: '当前账号没有可用的对话模型', code: 'model_not_found' };
      }
      return { candidates, requestedModel: modelName };
    }
    const mediaType = purpose === 'embedding' ? 'embedding'
      : purpose === 'image' ? 'image'
        : purpose === 'video' ? 'video'
          : purpose === 'rerank' ? 'rerank'
            : purpose === 'audio' ? 'audio' : '';
    const media = mediaType ? db.prepare(`
      SELECT m.*
        FROM model m
        JOIN platform p ON p.id = m.platform_id
       WHERE m.type = ? AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
         AND p.protocol <> 'web-session'
         AND (m.user_id = ? OR p.is_public = 1 OR m.is_public = 1)
       ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at DESC
       LIMIT 1
    `).get(mediaType, userId) as any : null;
    if (!media) {
      return { error: `当前账号没有可用的 ${purpose} 模型`, code: 'model_not_found' };
    }
    const platform = loadPlatformForModel(db, userId, String(media.platform_id));
    if (!platform) return { error: `${purpose} 模型平台不可用`, code: 'model_not_found' };
    return {
      candidates: [{ platform, model: modelFromRow(media), requestedModel: modelName }],
      requestedModel: modelName,
    };
  }

  const row = db.prepare(`
    SELECT m.*, p.name AS platform_name, p.protocol, p.api_url, p.api_key_enc,
           p.headers_json, p.llm_enabled
      FROM model m
      JOIN platform p ON p.id = m.platform_id
     WHERE (m.id = ? OR m.model_id = ? OR m.alias = ?)
       AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
       AND p.protocol <> 'web-session'
       AND (m.user_id = ? OR p.is_public = 1 OR m.is_public = 1)
     ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at DESC
     LIMIT 1
  `).get(modelName, modelName, modelName, userId) as any;
  if (!row) return { error: `模型不存在或不可用: ${modelName}`, code: 'model_not_found' };

  const model = modelFromRow(row);
  const expectedType = purpose === 'chat' ? ''
    : purpose === 'audio' ? 'audio'
      : purpose;
  if (expectedType && model.type !== expectedType && !(purpose === 'audio' && model.type === 'tts')) {
    return { error: `模型类型不匹配（需要 ${expectedType}）: ${modelName}`, code: 'model_not_found' };
  }
  if (purpose === 'embedding' && row.protocol === 'anthropic') {
    return { error: 'Anthropic 协议不支持 Embeddings', code: 'model_not_found' };
  }
  if (!allowed.has('*') && !allowed.has(model.id) && !allowed.has(model.modelId) && !allowed.has(model.alias || '')) {
    return { error: `模型不在该密钥白名单内: ${modelName}`, code: 'model_not_allowed' };
  }
  return {
    candidates: [{ platform: platformFromRow(row), model, requestedModel: modelName }],
    requestedModel: modelName,
  };
}

export function resolveGatewayModel(
  db: YzSqliteDb,
  userId: string,
  requested: string,
  allowedModels: string[],
  purpose: GatewayModelPurpose = 'chat',
): ResolvedGatewayModel | GatewayModelResolutionError {
  const resolved = resolveGatewayCandidates(db, userId, requested, allowedModels, purpose);
  if ('error' in resolved) return resolved;
  return resolved.candidates[0] || { error: '没有可用的模型候选', code: 'model_not_found' };
}

export function listGatewayModels(
  db: YzSqliteDb,
  userId: string,
  allowedModels: string[],
): Array<{ id: string; object: 'model'; owned_by: string; yanzhi_id: string }> {
  const allowed = allowedModelIds(allowedModels);
  const out: Array<{ id: string; object: 'model'; owned_by: string; yanzhi_id: string }> = [];
  if (allowed.has('*') || allowed.has('auto')) {
    out.push({ id: 'auto', object: 'model', owned_by: 'yanzhi', yanzhi_id: 'auto' });
  }
  const rows = db.prepare(`
    SELECT m.id, m.model_id, m.alias, p.name AS platform_name
      FROM model m
      JOIN platform p ON p.id = m.platform_id
     WHERE m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
       AND p.protocol <> 'web-session'
       AND (m.user_id = ? OR p.is_public = 1 OR m.is_public = 1)
       AND NOT EXISTS (
         SELECT 1 FROM platform_api_key k
          WHERE k.platform_id = p.id
          GROUP BY k.platform_id
         HAVING COUNT(*) > 0 AND SUM(CASE WHEN k.enabled = 1 THEN 1 ELSE 0 END) = 0
       )
     ORDER BY p.name, ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at DESC
  `).all(userId) as any[];
  const seen = new Set(out.map((item) => item.id));
  for (const row of rows) {
    if (allowed.size > 0 && !allowed.has('*') && !allowed.has(row.id) && !allowed.has(row.model_id) && !allowed.has(row.alias || '')) {
      continue;
    }
    const publicId = String(row.model_id || row.id);
    if (seen.has(publicId)) continue;
    seen.add(publicId);
    out.push({
      id: publicId,
      object: 'model',
      owned_by: String(row.platform_name || 'yanzhi'),
      yanzhi_id: String(row.id),
    });
  }
  return out;
}
