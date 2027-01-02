/**
 * 本机 OpenAI 兼容模型网关的幂等注册（dev 与安装包环境共用）。
 *
 * 背景：本机 `D:\llm-home\bin\llm.cmd` 指向 `cli\llm.py`，实际 OpenAI 兼容网关是
 * `D:\AI\server.py` 监听的 127.0.0.1:8099：
 * - /v1/chat/completions → 转发 llama.cpp（8080 的 Qwen3.5-4B-Q8_0.gguf）
 * - /v1/images/generations & /edits → 本机 z-image-turbo / SDXL 生图
 * 因此只需注册 8099 **一个**平台，8080 只是它的上游，不重复挂第二个平台。
 *
 * 纪律：
 * - 只 INSERT OR IGNORE，不覆盖用户在设置页改过的平台/模型字段；
 * - `platform.user_id` 是 NOT NULL 外键，故平台与模型均按 user 表逐用户补行
 *   （平台 `is_public=1`），与 `resolveMediaCapabilities` 的 `m.user_id = ?`
 *   和 `executeApiTool#resolveMediaPlatform` 口径一致；
 *   但 GET /api/platforms 清单只展示当前用户那一条（其余副本留库供各自 user 解析，
 *   不在平台管理页平铺成 N 张同名「共享」卡片）；
 * - 生图模型给高优先级，保证云端生图 Key 失效时视觉创作仍优先走本机真实模型；
 *   LLM 模型保持低优先级，不改变用户现有默认聊天模型。
 */
import { db } from '../db.js';

export const LOCAL_OPENAI_GATEWAY_URL = 'http://127.0.0.1:8099/v1';

/** 历史重复 seed：8080 是 8099 网关的上游，不再单独注册为平台。 */
const LEGACY_8080_PLATFORM_PREFIX = 'local-llama-8080:';

export interface LocalModelSpec {
  id: string;
  modelId: string;
  alias: string;
  type: 'llm' | 'image' | 'video';
  capabilities: string[];
  priority: number;
  description: string;
  contextWindow?: number;
}

export interface LocalPlatformSpec {
  id: string;
  name: string;
  apiUrl: string;
  protocol: 'openai';
  models: LocalModelSpec[];
}

export const LOCAL_MODEL_PLATFORMS: LocalPlatformSpec[] = [
  {
    id: 'local-openai-8099',
    name: '本机模型网关 (8099)',
    apiUrl: LOCAL_OPENAI_GATEWAY_URL,
    protocol: 'openai',
    models: [
      {
        id: 'local-openai-8099-z-image-turbo',
        modelId: 'z-image-turbo',
        alias: '本机 z-image-turbo',
        type: 'image',
        capabilities: ['text-to-image', 'image-to-image'],
        priority: 9999,
        description: '本机 Z-Image-Turbo 生图（D:/llm-home 网关，无需 API Key）',
      },
      {
        id: 'local-openai-8099-sdxl',
        modelId: 'sdxl',
        alias: '本机 SDXL',
        type: 'image',
        capabilities: ['text-to-image', 'image-to-image'],
        priority: 9998,
        description: '本机 SDXL 生图（D:/llm-home 网关，无需 API Key）',
      },
      {
        id: 'local-openai-8099-qwen3.5-4b-vlm',
        modelId: 'qwen3.5-4b-vlm',
        alias: '本机 Qwen3.5-4B VLM (8099)',
        type: 'llm',
        capabilities: ['vision', 'function_call'],
        priority: 1,
        contextWindow: 8192,
        description: '本机 Qwen3.5-4B 多模态对话模型（网关转发 llama.cpp）',
      },
    ],
  },
];

export interface LocalPlatformSeedResult {
  platforms: string[];
  models: string[];
  removedLegacy: number;
}

/**
 * 幂等补齐本机模型平台与模型；返回本次真正新增的 id 列表及清理的旧重复行数。
 * 可在服务启动时调用，也可对指定数据库单独执行。
 */
export function ensureLocalModelPlatforms(): LocalPlatformSeedResult {
  const result: LocalPlatformSeedResult = { platforms: [], models: [], removedLegacy: 0 };
  const users = (db.prepare('SELECT id FROM user').all() as Array<{ id: string }>).map((r) => r.id);
  const now = Date.now();

  const insertPlatform = db.prepare(
    `INSERT OR IGNORE INTO platform (
      id, user_id, name, protocol, api_url, status, is_builtin, created_at,
      llm_enabled, is_public
    ) VALUES (?, ?, ?, ?, ?, 1, 0, ?, 1, 1)`,
  );
  const insertModel = db.prepare(
    `INSERT OR IGNORE INTO model (
      id, platform_id, user_id, model_id, alias, type, context_window,
      capabilities_json, enabled, visible, is_default, is_builtin, created_at,
      description, is_public, priority
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, 0, ?, ?, 1, ?)`,
  );

  const tx = db.transaction(() => {
    // 清掉此前误挂的 8080 重复平台（只删本 seed 前缀，不动用户自建平台）。
    result.removedLegacy += db.prepare('DELETE FROM model WHERE platform_id LIKE ?').run(`${LEGACY_8080_PLATFORM_PREFIX}%`).changes;
    result.removedLegacy += db.prepare('DELETE FROM platform WHERE id LIKE ?').run(`${LEGACY_8080_PLATFORM_PREFIX}%`).changes;

    for (const plat of LOCAL_MODEL_PLATFORMS) {
      for (const userId of users) {
        const platformId = `${plat.id}:${userId}`;
        const p = insertPlatform.run(platformId, userId, plat.name, plat.protocol, plat.apiUrl, now);
        if (p.changes > 0) result.platforms.push(platformId);
        for (const model of plat.models) {
          const caps = JSON.stringify(model.capabilities);
          const m = insertModel.run(
            `${model.id}:${userId}`,
            platformId,
            userId,
            model.modelId,
            model.alias,
            model.type,
            model.contextWindow ?? null,
            caps,
            now,
            model.description,
            model.priority,
          );
          if (m.changes > 0) result.models.push(`${model.id}:${userId}`);
        }
      }
    }
  });
  tx();
  return result;
}
