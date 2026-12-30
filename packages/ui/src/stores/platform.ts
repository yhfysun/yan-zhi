import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Platform, Model, ModelType, PlatformApiKey } from '@yan-zhi/shared';
import { CHAT_MODEL_TYPES, runPricingUnitMigration, PRICING_UNIT_FLAG_KEY } from '@yan-zhi/shared';
import { getPlatformAdapter, LlmClient } from '@yan-zhi/core';
import type { CapabilityTestKind, CapabilityTestResult } from '@yan-zhi/core';
import { uid } from '@yan-zhi/shared';
import { api } from '../api/client';
import type { ApiError } from '../api/client';
import { DEFAULT_CONTEXT_WINDOW } from '../utils/context-window';
import { useAuthStore } from './auth';

function rowToPlatform(r: any): Platform {
  return {
    id: r.id,
    name: r.name,
    protocol: r.protocol,
    apiUrl: r.api_url,
    apiKeyEnc: r.api_key_enc,
    apiKeyDec: r.api_key_enc || '',
    headers: r.headers_json ? tryParse(r.headers_json) : {},
    status: r.status === 1 ? 'healthy' : r.status === 0 ? 'down' : 'unknown',
    lastHealthAt: r.last_health_at,
    llmEnabled: r.llm_enabled === undefined || r.llm_enabled === null ? true : !!r.llm_enabled,
    isBuiltin: !!r.is_builtin,
    /** 内置厂商目录来源（2026-10-17 方案 §2.3）：非空 = 目录添加的厂商平台（模型数据层可操作） */
    presetKey: r.preset_key || undefined,
    pauseMinMs: r.pause_min_ms || 0,
    pauseMaxMs: r.pause_max_ms || 0,
    /** 共享平台（is_public=1）+「别人的共享平台」标记（写入口前端收敛，后端也挡） */
    isPublic: !!r.is_public,
    shared: !!r.shared,
    createdAt: r.created_at,
  };
}

function rowToApiKey(r: any): PlatformApiKey {
  return {
    id: r.id,
    platformId: r.platform_id,
    apiKey: r.api_key,
    label: r.label,
    failCount: r.fail_count || 0,
    lastFailAt: r.last_fail_at || undefined,
    enabled: !!r.enabled,
    createdAt: r.created_at,
  };
}

/** 导出给 model-pool store 复用：候选池维护自己的全量模型清单，但行映射口径必须同一处 */
export function rowToModel(r: any): Model {
  return {
    id: r.id,
    platformId: r.platform_id,
    modelId: r.model_id,
    alias: r.alias,
    type: r.type,
    contextWindow: r.context_window,
    maxTokens: r.max_tokens ?? null,
    reasoningEffort: r.reasoning_effort ?? null,
    enabled: !!r.enabled,
    /** 单模型共享（is_public=1）*/
    isPublic: !!r.is_public,
    /** 团队来源（服务端 SQL 唯一判定）：选择器据此显示「团队」标签 */
    shared: !!r.shared,
    visible: r.visible === undefined || r.visible === null ? true : !!r.visible,
    isDefault: !!r.is_default,
    priority: Number(r.priority) || 0,
    capabilities: r.capabilities_json ? tryParse(r.capabilities_json) : undefined,
    description: r.description || undefined,
    pricing: r.pricing_json ? tryParse(r.pricing_json) : undefined,
    lastChatTestAt: r.last_chat_test_at || undefined,
    lastChatTestOk: r.last_chat_test_ok === null ? undefined : !!r.last_chat_test_ok,
    isBuiltin: !!r.is_builtin,
  };
}

function tryParse(v: string) {
  try { return JSON.parse(v); } catch { return {}; }
}

/**
 * ★★ 定价单位落库迁移（UI 端，坑 #20）：把本端库里仍是「元/千 token」的旧定价 ×1000 → 「元/百万」。
 *
 * 为什么 UI 端也要跑一遍：`addModel` / `updateModel` 在离线直连库分支下**也是直接写 `model` 表**的。
 * 只迁移 server 端 ⇒ 本端读到的仍是旧的「元/千」值，用户一编辑就**原样写回**，
 * 于是同一条记录两端单位不一致 —— 金额时大时小 1000 倍，且表现为"这台机器上算出来的钱不对"，极难复现。
 *
 * ⇒ 换算与驱动的**唯一实现在 `@yan-zhi/shared`**（`utils/pricing-migration.ts`），
 *   server 端（`services/pricing-unit-migration.ts`）与本端调的是**同一段逻辑**，不会漂移。
 *
 * ★ 幂等 + 不阻塞：只改 `unit !== 'per_1m'` 的行（改写后必带 per_1m ⇒ 第二次 0 写）；
 *   每个会话只跑一次，且失败不外抛（读时 `normalizePricing` 仍兜底，最坏只是"没迁移"）。
 */
let pricingUnitMigrated = false;

async function ensurePricingUnitMigrated(): Promise<void> {
  if (pricingUnitMigrated) return;
  pricingUnitMigrated = true; // 先置位：一次会话内不重试，避免每次读表都扫一遍
  try {
    await runPricingUnitMigration(getPlatformAdapter().db, { flagKey: PRICING_UNIT_FLAG_KEY });
  } catch {
    /* 迁移失败不阻塞读模型；读时兜底仍在 */
  }
}

/** 从模型 ID 自动推断模型类型 */
function inferModelType(modelId: string, apiType?: string): ModelType {
  const id = modelId.toLowerCase();
  // 已知聊天 LLM 模式
  if (/^(gpt|claude|gemini|llama|mistral|qwen|deepseek|yi|moonshot|ernie|spark|hunyuan|chatglm|baichuan|phi|openchat|falcon|command|cohere)/.test(id)) return 'llm';
  // embedding（含 bge / minilm / e5 等常见向量模型族）
  if (/embed|bge|minilm|e5|ada-002/.test(id)) return 'embedding';
  // rerank
  if (/rerank/.test(id)) return 'rerank';
  // image generation
  if (/dall-e|image|img|stable.diffusion|flux|midjourney/.test(id)) return 'image';
  // video generation
  if (/video|sora|kling|pika|gen-|runway/.test(id)) return 'video';
  // audio transcription/translation
  if (/whisper|speech|audio.transcri/.test(id)) return 'audio';
  // TTS
  if (/tts|text.to.speech|elevenlabs|bark/.test(id)) return 'tts';
  // API 返回的 type 字段
  if (apiType) {
    const t = apiType.toLowerCase();
    if (t === 'chat' || t === 'llm') return 'llm';
    if (t === 'embedding' || t === 'embeddings') return 'embedding';
    if (t === 'rerank') return 'rerank';
    if (t === 'image') return 'image';
    if (t === 'video') return 'video';
    if (t === 'audio' || t === 'speech-to-text') return 'audio';
    if (t === 'tts' || t === 'text-to-speech') return 'tts';
  }
  return 'llm';
}

function assertEditablePlatform(id: string) {
  const store = usePlatformStore();
  const p = store.platforms.find((x) => x.id === id);
  // 目录厂商平台（preset）可编辑：名称/Token/停顿开放；协议/API URL 由 UI 只读 + 服务端拦截
  if (p?.isBuiltin && !p?.presetKey) {
    throw new Error('内置平台不可编辑');
  }
  // 别人的共享平台只读（管理员统一创建授权大家用；改配置归 owner）
  if (p?.shared) {
    throw new Error('共享平台只读（由管理员统一管理）');
  }
}

/** 别人的共享平台：只读（编辑/删除都拒绝）。 */
function assertSharedReadOnly(id: string) {
  const store = usePlatformStore();
  const p = store.platforms.find((x) => x.id === id);
  if (p?.shared) throw new Error('共享平台只读（由管理员统一管理）');
}

function assertEditableModel(id: string) {
  const store = usePlatformStore();
  const m = store.models.find((x) => x.id === id);
  if (m?.isBuiltin) {
    throw new Error('内置模型不可编辑');
  }
}

/**
 * ★★ 移动端首启竞态：内嵌 Node 后端要几秒才监听 3001，而本 store 的加载只在
 * useChat.onMounted 里发**一次**请求 —— 扑空后 platforms/models 永久为空，
 * 表现为「模型下拉是空的、必须自己去模型平台页点一下才出现」（用户实测反馈）。
 *
 * 处置：对「取列表」这类幂等只读请求加**指数退避重试**。只在拿到明确失败
 * （网络层错误 / 5xx）时重试；4xx 是确定性业务错误（如鉴权、路径不存在），
 * 重试没有意义反而拖慢首屏，直接返回。
 *
 * 为什么不用统一给 api client 加拦截器：那会让所有写请求也带重试语义，
 * 而 POST 重试可能造成重复创建。这里只覆盖需要它的两个只读入口，范围可控。
 *
 * ★ 2026-10-09 移到模块级并导出，供 agent.ts / chat.ts 复用（唯一定义，
 *   禁止各 store 复刻一份）：更新安装后首启，后端端口已监听但 seed/迁移未完，
 *   一次性请求拿到空列表且无重试 → 「智能体/会话列表为空，进对应管理页才出现」。
 */
const RETRY_DELAYS_MS = [300, 700, 1500, 3000, 5000]; // 共 5 次重试，累计 ~10.5s 足够覆盖后端冷启

export async function getWithRetry<T>(path: string): Promise<{ data: T } | ApiError> {
  let last: { data: T } | ApiError | null = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    const r = await api.get<T>(path);
    if ('data' in r) return r;
    last = r;
    // 4xx 属确定性错误，重试无意义
    const status = (r as ApiError).status;
    if (typeof status === 'number' && status >= 400 && status < 500) return r;
    // ★ status === 0 = 网络层没拿到响应（后端还没起 / 连接被拒）→ **必须重试**。
    //   修复 `apiFetch` 之前这类错误是直接**抛异常**的，根本走不到这里；
    //   现在它以 `{ error:'NETWORK_UNREACHABLE', status:0 }` 返回，
    //   正好由本重试吃掉（与"移动端首启竞态"的设计意图一致）。
    //   显式写出来而不是"落到默认重试"，是为了让这个哨兵值的语义在代码里可见。
    if (status === 0) { /* 网络不可达 → 继续退避重试 */ }
    if (attempt < RETRY_DELAYS_MS.length) {
      await new Promise((res) => setTimeout(res, RETRY_DELAYS_MS[attempt]));
    }
  }
  return last as { data: T } | ApiError;
}

export const usePlatformStore = defineStore('platform', () => {
  const platforms = ref<Platform[]>([]);
  const models = ref<Model[]>([]);
  const apiKeys = ref<PlatformApiKey[]>([]);
  const loading = ref(false);
  /**
   * ★★ 「已成功拉到过数据」标记（区别于「拉到了但结果为空」）。
   *
   * 为什么必须区分：`healStalePlatform()` 会在「持久化的默认平台/模型不在列表里」时
   * 把它们**改写**成回退值。而列表为空有两种截然不同的原因：
   *   ① 还没拉到（后端未就绪）→ **绝不能改用户配置**
   *   ② 确实没有可用模型 → 才应该回退
   * 混为一谈的后果（实测 bug）：移动端首启后端未就绪 → models 为空 →
   * `healStalePlatform` 把持久化的 defaultModelId 写成空串 → **默认模型永久丢失**，
   * 表现为「刚进去模型平台没初始化、输入框没有默认挂载」，且**重试也救不回来**
   * （配置已被抹掉）。这正是该问题反复修不好的原因。
   */
  const platformsLoaded = ref(false);
  const modelsLoaded = ref(false);

  // 单库收敛：数据面恒走后端（auth.useServerApi 恒 true），本地 adapter.db 分支已废弃。
  const on = () => useAuthStore().useServerApi; // 恒 true

  async function loadPlatforms() {
    loading.value = true;
    try {
      if (on()) {
        const r = await getWithRetry<any[]>('/platforms');
        if ('data' in r) {
          platforms.value = (r.data as any[]).map(rowToPlatform);
          const adapter = getPlatformAdapter();
          for (const row of r.data as any[]) {
            if (row.api_key_enc) {
              await adapter.keyring.set(`platform:${row.id}:apikey`, row.api_key_enc);
            }
          }
          platformsLoaded.value = true;
        }
      } else {
        // 不再自动注册内置本地模型——本地模型改由「本地模型商城」按需下载注册
        const adapter = getPlatformAdapter();
        const rows = await adapter.db.query<any>('SELECT * FROM platform ORDER BY created_at DESC');
        platforms.value = rows.map(rowToPlatform);
        platformsLoaded.value = true;
      }
    } finally { loading.value = false; }
  }

  /**
   * 失效模型缓存（Task 4）：撤权 / ACL 名单变更后调用，下次 ensureModels 会重新拉取，
   * 已被撤掉权限的团队模型从选择器消失。
   */
  function invalidateModels() {
    models.value = [];
    modelsLoaded.value = false;
  }

  async function loadModels(platformId?: string) {
    if (on()) {
      const url = platformId ? `/platforms/${platformId}/models` : '/platforms/all-models';
      const r = await getWithRetry<any[]>(url);
      if ('data' in r) {
        models.value = (r.data as any[]).map(rowToModel);
        modelsLoaded.value = true;
      }
      return;
    }
    const adapter = getPlatformAdapter();
    await ensurePricingUnitMigrated(); // 读之前先把旧「元/千」定价统一成「元/百万」（坑 #20）
    const rows = platformId
      ? await adapter.db.query<any>('SELECT * FROM model WHERE platform_id = ? ORDER BY is_default DESC', [platformId])
      : await adapter.db.query<any>('SELECT * FROM model ORDER BY platform_id, is_default DESC');
    models.value = rows.map(rowToModel);
    modelsLoaded.value = true;
  }

  /**
   * ★★ 「兜底加载」：**列表为空才补拉**，非空直接幂等返回（进行中的请求复用同一个 Promise）。
   *
   * 为什么需要（2026-10-16 用户实报「模型/智能体数据经常容易丢，要点进平台页再回会话下拉才出来」）：
   * 拉清单只在 `useChat.onMounted`（会话页挂载）与几个管理页里发**一次**请求。冷启动那次若没落地——
   * 后端还在起（网络层失败）、授权码未就绪（403，`getWithRetry` 对 4xx **不重试**）、
   * 或后端重启窗口超过 5 次退避的总预算（~10.5s）——`models/platforms` 就**永久为空**，
   * 用户只能自己进「模型平台」页逛一圈把共享缓存补回来。
   *
   * `modelsLoaded` 标志救不了这种情形：后端 200 + **空数组**一样会被判成"拉到了"（见上方注释的
   * ①/② 之分），所以判据必须是「**有没有数据**」而不是「有没有拉过」。
   *
   * 与 `agentStore.ensureAgents()` 完全同口径 —— 智能体下拉早就靠它自愈（见
   * `ChatInputArea.onAgentDropdownVisible` 的注释），模型这一侧一直没有，这才是「点平台页才出来」的根因。
   */
  let platformsInflight: Promise<void> | null = null;
  let modelsInflight: Promise<void> | null = null;

  async function ensurePlatforms(): Promise<void> {
    if (platforms.value.length) return;
    // 进行中的请求复用同一个 Promise：壳层预热与下拉展开兜底几乎同时触发，别发两遍。
    // ★ 这里**不**与会话页的 `loadPlatforms()`（无条件全量刷新）去重 —— 那条路径保留原样，
    //   因为它兼着"修复被 loadModels(pid) 整体替换成单平台清单的共享缓存"的职责，不能省。
    if (!platformsInflight) {
      platformsInflight = loadPlatforms().finally(() => { platformsInflight = null; });
    }
    return platformsInflight;
  }

  async function ensureModels(): Promise<void> {
    if (models.value.length) return;
    if (!modelsInflight) {
      modelsInflight = loadModels().finally(() => { modelsInflight = null; });
    }
    return modelsInflight;
  }

  async function addPlatform(p: Omit<Platform, 'id' | 'createdAt'>): Promise<string> {
    if (on()) {
      const r = await api.post<any>('/platforms', {
        name: p.name, protocol: p.protocol, apiUrl: p.apiUrl,
        apiKeyEnc: p.apiKeyEnc, headers: p.headers,
        pauseMinMs: p.pauseMinMs, pauseMaxMs: p.pauseMaxMs,
      });
      if ('data' in r) {
        const row = rowToPlatform(r.data);
        if (p.apiKeyEnc) {
          const adapter = getPlatformAdapter();
          await adapter.keyring.set(`platform:${row.id}:apikey`, p.apiKeyEnc);
        }
        platforms.value.unshift(row);
        return row.id;
      }
      throw new Error('添加平台失败');
    }
    const adapter = getPlatformAdapter();
    const id = uid('p_');
    await adapter.db.exec(
      'INSERT INTO platform (id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)',
      [id, p.name, p.protocol, p.apiUrl, p.apiKeyEnc, JSON.stringify(p.headers || {}), 1, Date.now()],
    );
    if (p.apiKeyEnc) await adapter.keyring.set(`platform:${id}:apikey`, p.apiKeyEnc);
    await loadPlatforms();
    return id;
  }

  async function deletePlatform(id: string) {
    // 别人的共享平台不可删（owner 才能删；后端同样 404 兜底）
    assertSharedReadOnly(id);    if (on()) {
      await api.delete(`/platforms/${id}`);
      const adapter = getPlatformAdapter();
      await adapter.keyring.delete(`platform:${id}:apikey`);
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec('DELETE FROM model WHERE platform_id = ?', [id]);
      await adapter.db.exec('DELETE FROM platform WHERE id = ?', [id]);
      await adapter.keyring.delete(`platform:${id}:apikey`);
    }
    await loadPlatforms();
  }

  /** 设为/取消共享（owner + share.platform.publish 权限；后端校验）。 */
  async function setPlatformShared(id: string, isPublic: boolean): Promise<void> {
    if (on()) {
      await api.post(`/platforms/${id}/share`, { isPublic });
      await loadPlatforms();
    } else {
      throw new Error('共享为多用户服务端能力，本地模式不可用');
    }
  }

  async function updatePlatform(id: string, patch: Partial<{ name: string; protocol: string; apiUrl: string; apiKeyEnc: string; headers: Record<string, string>; status: string; pauseMinMs: number; pauseMaxMs: number; llmEnabled: boolean }>) {
    // llmEnabled（可供大模型调用）是使用偏好，内置平台也允许切；改连接配置才校验可编辑性
    const onlyVisibility = Object.keys(patch).every((k) => k === 'llmEnabled');
    if (!onlyVisibility) assertEditablePlatform(id);
    if (on()) {
      const body: any = {};
      if (patch.name !== undefined) body.name = patch.name;
      if (patch.protocol !== undefined) body.protocol = patch.protocol;
      if (patch.apiUrl !== undefined) body.apiUrl = patch.apiUrl;
      if (patch.apiKeyEnc !== undefined) body.apiKeyEnc = patch.apiKeyEnc;
      if (patch.headers !== undefined) body.headers = patch.headers;
      if (patch.pauseMinMs !== undefined) body.pauseMinMs = patch.pauseMinMs;
      if (patch.pauseMaxMs !== undefined) body.pauseMaxMs = patch.pauseMaxMs;
      if (patch.llmEnabled !== undefined) body.llmEnabled = patch.llmEnabled;
      if (Object.keys(body).length === 0) return;
      await api.patch(`/platforms/${id}`, body);
      if (patch.apiKeyEnc) {
        const adapter = getPlatformAdapter();
        await adapter.keyring.set(`platform:${id}:apikey`, patch.apiKeyEnc);
      }
    } else {
      const adapter = getPlatformAdapter();
      const sets: string[] = [];
      const params: unknown[] = [];
      if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
      if (patch.protocol !== undefined) { sets.push('protocol = ?'); params.push(patch.protocol); }
      if (patch.apiUrl !== undefined) { sets.push('api_url = ?'); params.push(patch.apiUrl); }
      if (patch.apiKeyEnc !== undefined) { sets.push('api_key_enc = ?'); params.push(patch.apiKeyEnc); }
      if (patch.headers !== undefined) { sets.push('headers_json = ?'); params.push(JSON.stringify(patch.headers)); }
      if (patch.llmEnabled !== undefined) { sets.push('llm_enabled = ?'); params.push(patch.llmEnabled ? 1 : 0); }
      if (sets.length === 0) return;
      params.push(id);
      await adapter.db.exec(`UPDATE platform SET ${sets.join(', ')} WHERE id = ?`, params);
      if (patch.apiKeyEnc) await adapter.keyring.set(`platform:${id}:apikey`, patch.apiKeyEnc);
    }
    await loadPlatforms();
  }

  async function addModel(m: Omit<Model, 'id'>): Promise<string> {
    if (on()) {
      const r = await api.post<any>(`/platforms/${m.platformId}/models`, {
        modelId: m.modelId, alias: m.alias, type: m.type,
        contextWindow: m.contextWindow, maxTokens: m.maxTokens, reasoningEffort: m.reasoningEffort, capabilities: m.capabilities, pricing: m.pricing,
        description: m.description, enabled: m.enabled, isDefault: m.isDefault,
        priority: m.priority ?? 0,
      });
      if ('data' in r) { await loadModels(m.platformId); return (r.data as any).id; }
      throw new Error('添加模型失败');
    }
    const adapter = getPlatformAdapter();
    await ensurePricingUnitMigrated(); // 写之前先统一单位，避免把「元/千」值原样写回（坑 #20）
    const id = uid('m_');
    await adapter.db.exec(
      'INSERT INTO model (id, platform_id, model_id, alias, type, context_window, max_tokens, reasoning_effort, enabled, is_default, priority, is_builtin, capabilities_json, pricing_json, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
      [id, m.platformId, m.modelId, m.alias || null, m.type, m.contextWindow, m.maxTokens ?? null, m.reasoningEffort ?? null,
        m.enabled ? 1 : 0, m.isDefault ? 1 : 0, m.priority ?? 0,
        m.capabilities ? JSON.stringify(m.capabilities) : null,
        m.pricing ? JSON.stringify(m.pricing) : null,
        m.description || null],
    );
    await loadModels(m.platformId);
    return id;
  }

  async function updateModel(id: string, patch: Partial<Model>) {
    // visible（是否对下拉/智能体可见）是使用偏好，内置模型也允许切；
    // 改别名/默认值/上下文窗口等配置才校验可编辑性。
    const onlyVisibility = Object.keys(patch).every((k) => k === 'visible');
    if (!onlyVisibility) assertEditableModel(id);
    if (on()) {
      const body: any = {};
      if (patch.alias !== undefined) body.alias = patch.alias;
      if (patch.contextWindow !== undefined) body.contextWindow = patch.contextWindow;
      if (patch.maxTokens !== undefined) body.maxTokens = patch.maxTokens;
      if (patch.reasoningEffort !== undefined) body.reasoningEffort = patch.reasoningEffort;
      if (patch.enabled !== undefined) body.enabled = patch.enabled;
      if (patch.visible !== undefined) body.visible = patch.visible;
      if (patch.isDefault !== undefined) body.isDefault = patch.isDefault;
      if (patch.priority !== undefined) body.priority = patch.priority;
      if (patch.type !== undefined) body.type = patch.type;
      if (patch.capabilities !== undefined) body.capabilities = patch.capabilities;
      if (patch.pricing !== undefined) body.pricing = patch.pricing;
      if (patch.description !== undefined) body.description = patch.description;
      if (Object.keys(body).length === 0) return;
      await api.patch(`/platforms/models/${id}`, body);
      if (patch.platformId) await loadModels(patch.platformId);
      else await loadModels();
      return;
    }
    const adapter = getPlatformAdapter();
    await ensurePricingUnitMigrated(); // 同上：编辑保存前先把单位统一（坑 #20）
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.alias !== undefined) { sets.push('alias = ?'); params.push(patch.alias); }
    if (patch.contextWindow !== undefined) { sets.push('context_window = ?'); params.push(patch.contextWindow); }
    if (patch.maxTokens !== undefined) { sets.push('max_tokens = ?'); params.push(patch.maxTokens); }
    if (patch.reasoningEffort !== undefined) { sets.push('reasoning_effort = ?'); params.push(patch.reasoningEffort); }
    if (patch.enabled !== undefined) { sets.push('enabled = ?'); params.push(patch.enabled ? 1 : 0); }
    if (patch.visible !== undefined) { sets.push('visible = ?'); params.push(patch.visible ? 1 : 0); }
    if (patch.isDefault !== undefined) { sets.push('is_default = ?'); params.push(patch.isDefault ? 1 : 0); }
    if (patch.priority !== undefined) { sets.push('priority = ?'); params.push(patch.priority); }
    if (patch.type !== undefined) { sets.push('type = ?'); params.push(patch.type); }
    if (patch.capabilities !== undefined) { sets.push('capabilities_json = ?'); params.push(JSON.stringify(patch.capabilities)); }
    if (patch.pricing !== undefined) { sets.push('pricing_json = ?'); params.push(JSON.stringify(patch.pricing)); }
    if (patch.description !== undefined) { sets.push('description = ?'); params.push(patch.description); }
    if (sets.length === 0) return;
    params.push(id);
    await adapter.db.exec(`UPDATE model SET ${sets.join(', ')} WHERE id = ?`, params);
    if (patch.isDefault) {
      const m = models.value.find((x) => x.id === id);
      if (m) await adapter.db.exec('UPDATE model SET is_default = 0 WHERE platform_id = ? AND id != ?', [m.platformId, id]);
    }
    if (patch.platformId !== undefined) await loadModels(patch.platformId);
    else await loadModels();
  }

  /** 单模型共享开关（owner + share.model.publish 权限；后端校验）。 */
  async function setModelShared(id: string, isPublic: boolean): Promise<void> {
    if (!on()) throw new Error('共享为多用户服务端能力，本地模式不可用');
    await api.post(`/platforms/models/${id}/share`, { isPublic });
    await loadModels();
  }

  async function testModel(modelId: string): Promise<{ ok: boolean; msg: string; durationMs?: number }> {
    const m = models.value.find((x) => x.id === modelId);
    if (!m) return { ok: false, msg: '模型不存在' };
    const p = platforms.value.find((x) => x.id === m.platformId);
    if (!p) return { ok: false, msg: '平台不存在' };
    const client = new LlmClient(p, m);
    const r = await client.chatTest();
    return { ok: r.ok, durationMs: r.durationMs, msg: r.ok ? `连通正常（${r.durationMs}ms）` : (r.msg || '请求失败') };
  }

  /**
   * 单项能力测试：chat / vision / function_call / embedding / image / video。
   * 通过且该能力可勾选（chat→reasoning、vision→vision、function_call→function_call、
   * image→image、video→video）时，默认自动把能力写回模型（autoApply=false 可只测不写）。
   */
  async function testModelCapability(
    modelId: string,
    kind: CapabilityTestKind,
    opts?: { autoApply?: boolean },
  ): Promise<CapabilityTestResult> {
    const empty: CapabilityTestResult = { kind, label: '', ok: false, durationMs: 0, msg: '模型不存在' };
    const m = models.value.find((x) => x.id === modelId);
    if (!m) return empty;
    const p = platforms.value.find((x) => x.id === m.platformId);
    if (!p) return { ...empty, msg: '平台不存在' };
    const client = new LlmClient(p, m);
    const r = await client.capabilityTest(kind);
    if (r.ok && r.capability && opts?.autoApply !== false) {
      const cur = m.capabilities || [];
      if (!cur.includes(r.capability)) await updateModel(modelId, { capabilities: [...cur, r.capability] });
    }
    return r;
  }

  async function deleteModel(id: string) {

    if (on()) {
      await api.delete(`/platforms/models/${id}`);
    } else {
      const adapter = getPlatformAdapter();
      const m = models.value.find((x) => x.id === id);
      await adapter.db.exec('DELETE FROM model WHERE id = ?', [id]);
      if (m) await loadModels(m.platformId);
      return;
    }
    await loadModels();
  }

  async function fetchRemoteModels(platformId: string): Promise<string[]> {
    // ★ 拉模型是**数据层**操作，目录来源的内置厂商平台（有 presetKey）必须可用
    //   （方案 §2.3：点已添加 → 进详情 → 拉模型 / 设默认）。
    //   非目录内置平台（如本地模型商城管理的 ollama-local）仍禁 —— 连接配置守卫不变。
    {
      const store = usePlatformStore();
      const p = store.platforms.find((x) => x.id === platformId);
      if (p?.isBuiltin && !p?.presetKey) throw new Error('内置平台不可拉取模型');
    }
    const p = platforms.value.find((x) => x.id === platformId);
    if (!p) throw new Error('平台不存在');
    const client = new LlmClient(p, {} as Model);
    const list = await client.listModels();
    if (on()) {
      await api.post('/platforms/models/batch', {
        platformId,
        // 2026-10-19 用户拍板：默认一律 1M（与建库默认同值，且 resolveContextWindow 已改为信任 1M）。
        models: list.map((m) => ({ modelId: m.id, type: inferModelType(m.id, m.type), contextWindow: DEFAULT_CONTEXT_WINDOW })),
      });
    } else {
      const adapter = getPlatformAdapter();
      const existing = new Map(
        models.value.filter((m) => m.platformId === platformId).map((m) => [m.modelId, m]),
      );
      const remoteIds = new Set(list.map((item) => item.id));
      const seenInBatch = new Set<string>();
      // 新增或重新启用远程有的模型
      for (const item of list) {
        // 同批次去重（API 极少返回重复项，防御性处理）
        if (seenInBatch.has(item.id)) continue;
        seenInBatch.add(item.id);
        const local = existing.get(item.id);
        const type = inferModelType(item.id, item.type);
        if (local) {
          await adapter.db.exec(
            'UPDATE model SET type = ?, enabled = 1 WHERE id = ?',
            [type, local.id],
          );
        } else {
          await adapter.db.exec(
            'INSERT INTO model (id, platform_id, model_id, type, context_window, enabled, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [uid('m_'), platformId, item.id, type, DEFAULT_CONTEXT_WINDOW, 1, 0],
          );
        }
      }
      // 禁用本地有但远程已删除的模型
      for (const [modelId, m] of existing) {
        if (!remoteIds.has(modelId) && m.enabled) {
          await adapter.db.exec('UPDATE model SET enabled = 0 WHERE id = ?', [m.id]);
        }
      }
    }
    await loadModels(platformId);
    return list.map((x) => x.id);
  }

  async function testConnectivity(platformId: string): Promise<{ ok: boolean; msg: string; durationMs?: number }> {
    const p = platforms.value.find((x) => x.id === platformId);
    if (!p) return { ok: false, msg: '平台不存在' };
    const start = Date.now();
    try {
      const client = new LlmClient(p, {} as Model);
      const ok = await client.ping();
      const durationMs = Date.now() - start;
      return { ok, msg: ok ? '连通正常' : '请求失败', durationMs };
    } catch (e: any) {
      return { ok: false, msg: e?.message || '请求异常' };
    }
  }

  async function testPlatformConfig(config: { apiUrl: string; apiKey?: string; headers?: Record<string, string>; platformId?: string; protocol?: string }) {
    if (!config.apiUrl) return { ok: false, msg: 'API URL 必填' };
    const start = Date.now();
    try {
      const r = await api.post<any>('/llm/preview-models', {
        apiUrl: config.apiUrl, apiKey: config.apiKey, headers: config.headers,
        platformId: config.platformId, protocol: config.protocol,
      });
      const ms = Date.now() - start;
      if ('error' in r) return { ok: false, msg: r.error, durationMs: ms };
      const data = r.data as any;
      const list = Array.isArray(data) ? data : (data?.data || []);
      return { ok: true, msg: `连通正常，${list.length} 个模型`, durationMs: ms };
    } catch (e: any) {
      return { ok: false, msg: e?.message || '请求异常', durationMs: Date.now() - start };
    }
  }

  async function fetchModelsPreview(config: { apiUrl: string; apiKey?: string; headers?: Record<string, string>; platformId?: string; protocol?: string }) {
    if (!config.apiUrl) return { ok: false, models: [] as { id: string; type?: string }[], msg: 'API URL 必填' };
    try {
      const r = await api.post<any>('/llm/preview-models', {
        apiUrl: config.apiUrl, apiKey: config.apiKey, headers: config.headers,
        platformId: config.platformId, protocol: config.protocol,
      });
      if ('error' in r) return { ok: false, models: [], msg: r.error };
      const data = r.data as any;
      const list = Array.isArray(data) ? data : (data?.data || []);
      return { ok: true, models: list.map((m: any) => ({ id: m.id, type: inferModelType(m.id, m.type) })), msg: `共 ${list.length} 个` };
    } catch (e: any) {
      return { ok: false, models: [], msg: e?.message || '请求异常' };
    }
  }

  async function startHealthCheck() {
    if (platforms.value.length === 0) return;
    for (const p of platforms.value) {
      try {
        const ok = await testConnectivity(p.id);
        const current = platforms.value.find((x) => x.id === p.id);
        if (current) current.status = ok.ok ? 'healthy' : 'down';
      } catch {}
    }
  }

  async function loadApiKeys(platformId: string) {
    if (!on()) return;
    try {
      const r = await api.get<any[]>(`/platforms/${platformId}/keys`);
      if ('data' in r) apiKeys.value = (r.data as any[]).map(rowToApiKey);
    } catch {}
  }

  async function addApiKey(platformId: string, apiKey: string, label?: string): Promise<void> {
    if (!on()) return;
    await api.post(`/platforms/${platformId}/keys`, { apiKey, label });
    await loadApiKeys(platformId);
  }

  async function updateApiKey(id: string, patch: Partial<{ apiKey: string; label: string; enabled: boolean }>, platformId: string): Promise<void> {
    if (!on()) return;
    await api.patch(`/platforms/keys/${id}`, patch);
    await loadApiKeys(platformId);
  }

  async function deleteApiKey(id: string, platformId: string): Promise<void> {
    if (!on()) return;
    await api.delete(`/platforms/keys/${id}`);
    await loadApiKeys(platformId);
  }

  async function resetApiKeyFailCount(id: string, platformId: string): Promise<void> {
    if (!on()) return;
    await api.post(`/platforms/keys/${id}/reset`);
    await loadApiKeys(platformId);
  }

  /** 单 Key 连通性测试：后端用该 Key 直连上游 /v1/models，并回写 token 池成功/失败记录 */
  async function testApiKey(id: string, platformId: string): Promise<{ ok: boolean; message: string; durationMs?: number }> {
    if (!on()) return { ok: false, message: '后端未连接' };
    try {
      const resp = await api.post<any>(`/platforms/keys/${id}/test`);
      await loadApiKeys(platformId);
      // api.post 统一包一层 { data: <响应体> }（见 api/client.ts），需先解包再判断 ok
      const body: any = (resp && typeof resp === 'object' && 'data' in resp) ? (resp as any).data : resp;
      if (body && typeof body === 'object' && 'ok' in body) {
        return { ok: !!body.ok, message: body.message || (body.ok ? 'Key 有效' : 'Key 无效'), durationMs: body.durationMs };
      }
      return { ok: false, message: (body as any)?.error || '测试失败' };
    } catch (e: any) {
      return { ok: false, message: e?.message || '请求异常' };
    }
  }

  return {
    platforms, models, apiKeys, loading, platformsLoaded, modelsLoaded,
    loadPlatforms, loadModels, ensurePlatforms, ensureModels, invalidateModels, addPlatform, updatePlatform, deletePlatform, setPlatformShared, setModelShared,
    addModel, updateModel, deleteModel,
    fetchRemoteModels, testConnectivity, testModel, testModelCapability,
    testPlatformConfig, fetchModelsPreview, startHealthCheck,
    loadApiKeys, addApiKey, updateApiKey, deleteApiKey, resetApiKeyFailCount, testApiKey,
    /** 按 modelId 名称查找模型，兼容存量会话中存储的是内部 ID 的情况 */
    resolveModel(modelIdOrInternalId: string, platformId?: string): Model | undefined {
      const candidates = platformId
        ? models.value.filter((m) => m.platformId === platformId)
        : models.value;
      // 1) 按 modelId 名称匹配
      const byName = candidates.find((m) => m.modelId === modelIdOrInternalId);
      if (byName) return byName;
      // 2) 存量兼容：按内部 id 查找
      return candidates.find((m) => m.id === modelIdOrInternalId);
    },
  };
});
