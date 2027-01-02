import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import {
  MODEL_PROVIDER_PRESETS,
  findProviderPreset,
  findWebSessionTemplate,
  normalizeProtocol,
  providerPresetKeyForWebSession,
  webSessionModelsForPreset,
} from '@yan-zhi/shared';
import { buildProtocolHeaders, resolveUpstreamUrl } from '@yan-zhi/core';
import { authMiddleware } from '../auth.js';
import { db, getRuntimeWindow } from '../db.js';
import { resolveWindowBudgetFromPolicy, effectiveContextLimit } from '@yan-zhi/shared';
import { platformReadableCond, SHARED_PLATFORM_IN_SQL, canPublishShared } from '../services/platform-share.js';
import { aclExistsSql } from '../services/resource-acl.js';
import { fetchOutbound } from '../services/outbound-url.js';

import {
  listApiKeys,
  addApiKey,
  updateApiKey,
  deleteApiKey,
  resetFailCount,
  recordSuccess,
  recordFailure,
} from '../services/token-pool.js';
import { DEFAULT_CONTEXT_WINDOW } from '../constants.js';
import { inferCapabilitiesFromModelId } from '../agens-platform/service.js';
import { createLogger } from '../services/logger.js';
import { encrypt } from '../utils/crypto.js';
import {
  normalizeWebSessionConfig,
  parseStoredWebSessionConfig,
  storedWebSessionCredentialIds,
} from '../services/web-session-config.js';
import {
  deleteWebSessionProfile,
  getWebSessionQuotaUsage,
  resetWebSessionRuntime,
  testWebSessionLogin,
} from '../services/web-session-chat.js';
const logger = createLogger('platforms');


const router = Router();
router.use(authMiddleware);

interface WebSessionAccountInput {
  id: string;
  username: string;
  password: string;
}

function webSessionAccountInputs(body: any): WebSessionAccountInput[] {
  if (Array.isArray(body?.accounts)) {
    return body.accounts.map((item: any) => ({
      id: String(item?.id || '').trim().slice(0, 120),
      username: String(item?.username || '').trim().slice(0, 300),
      password: item?.password == null ? '' : String(item.password),
    }));
  }
  if (body?.username !== undefined || body?.password !== undefined) {
    return [{
      id: '',
      username: String(body?.username || '').trim().slice(0, 300),
      password: body?.password == null ? '' : String(body.password),
    }];
  }
  return [];
}

function webSessionAccountRows(platform: any, ownerId: string): Array<{ id: string; username: string }> {
  const ids = storedWebSessionCredentialIds(platform?.headers_json);
  if (!ids.length) return [];
  const rows = db.prepare(
    `SELECT id, username FROM saved_password
     WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
  ).all(ownerId, ...ids) as Array<{ id: string; username: string }>;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter(Boolean) as Array<{ id: string; username: string }>;
}

/** 内置「本地模型」(Ollama) 平台的确定性 ID：任何机器一致（与 ollama-embed.ts 的特判/内存兜底对齐）。
 *  注意避开 local-model-% 前缀——index.ts 启动清理会删除该前缀的残留行。 */
export const LOCAL_MODEL_PLATFORM_ID = 'ollama-local';
const OLLAMA_DEFAULT_URL = 'http://127.0.0.1:11434';
/** 新建/拉取模型时的默认上下文窗口：1M（常量定义在 constants.ts，前后端口径一致） */

/**
 * 模型能力口径：调用方显式传了就用传的，否则按模型名推断
 * （名字含 image → 图片生成；含 video → 视频生成，大小写不敏感）。
 */
function resolveCapabilities(modelId: string, capabilities?: string[]): string[] {
  return capabilities?.length ? capabilities : inferCapabilitiesFromModelId(modelId);
}

const rowToP = (r: any) => ({
  id: r.id,
  name: r.name,
  protocol: r.protocol,
  api_url: r.api_url,
  api_key_enc: r.api_key_enc,
  headers_json: r.headers_json,
  status: r.status,
  last_health_at: r.last_health_at,
  /** 平台级「可供大模型调用」总开关：0 = 该平台全部模型对下拉与智能体动态选型不可见 */
  llm_enabled: r.llm_enabled === undefined || r.llm_enabled === null ? 1 : r.llm_enabled,
  is_builtin: !!r.is_builtin,
  /** 内置厂商目录来源（2026-10-17 方案 §2.3）：NULL = 用户手动创建 */
  preset_key: r.preset_key || null,
  pause_min_ms: r.pause_min_ms || 0,
  pause_max_ms: r.pause_max_ms || 0,
  /** 共享平台（管理员统一创建授权大家用）：读可用、写归 owner（2026-11-01 RBAC） */
  is_public: !!r.is_public,
  created_at: r.created_at,
});

const rowToKey = (r: any) => ({
  id: r.id,
  platform_id: r.platform_id,
  api_key: r.api_key,
  label: r.label,
  fail_count: r.fail_count,
  last_fail_at: r.last_fail_at,
  enabled: !!r.enabled,
});

const rowToM = (r: any) => ({
  id: r.id,
  platform_id: r.platform_id,
  model_id: r.model_id,
  alias: r.alias,
  type: r.type,
  context_window: r.context_window,
  /** 模型侧可选输出上限 / 思考强度；NULL = 按厂商默认 */
  max_tokens: r.max_tokens ?? null,
  reasoning_effort: r.reasoning_effort ?? null,
  capabilities_json: r.capabilities_json,
  pricing_json: r.pricing_json,
  description: r.description,
  enabled: r.enabled,
  /** 用户自控可见性：0 = 该模型不进模型下拉，也不参与智能体动态选型 */
  visible: r.visible === undefined || r.visible === null ? 1 : r.visible,
  is_default: r.is_default,
  priority: Number(r.priority) || 0,
  is_builtin: !!r.is_builtin,
  /** 单模型共享（私有平台里挑几个模型授权大家用） */
  is_public: !!r.is_public,
  /** 团队来源（可见但非本人拥有，SQL 计算列）：选择器据此显示「团队」标签 */
  shared: !!r.shared,
  created_at: r.created_at,
});

function normalizeModelPriority(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1_000, Math.max(-1_000, Math.round(n)));
}

const userId = (req: Request) => req.user!.userId;

// === Platforms ===

router.get('/', (req: Request, res: Response) => {
  // 共享平台（is_public=1，管理员统一创建授权给大家用）对本机所有用户可见；
  // shared 标记区分"别人的共享平台"（前端据此收敛写入口，写路径后端也挡）。
  // ★ 本机 8099 网关按 user 逐行 seed（各自模型解析依赖自己的 user_id），
  //   但它们是同一台本机服务的重复副本：清单只展示当前用户那一条，
  //   不把其他用户名下的「共享」副本平铺成 N 张无法删除的同名卡片。
  const rows = db.prepare(
    `SELECT * FROM platform WHERE ${platformReadableCond('user_id', 'id')}
     AND id NOT LIKE 'local-model-%'
     AND (id NOT LIKE 'local-openai-8099:%' OR user_id = ?)
     ORDER BY created_at DESC`,
  ).all(userId(req), userId(req), userId(req), userId(req), userId(req)) as any[];
  res.json({ data: rows.map((r) => ({ ...rowToP(r), shared: !!(r.is_public && r.user_id !== userId(req)) })) });
});

// POST /:id/share —— 设为/取消公共平台（管理员统一创建语义）。
// 权限：owner 且 multi 模式需 share.platform.publish（guest 单机恒可）。
router.post('/:id/share', (req: Request, res: Response) => {
  const pid = req.params.id;
  const existing = db.prepare('SELECT * FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req)) as any;
  if (!existing) { res.status(404).json({ error: '平台不存在或无权共享（只有平台归属者能设置共享）' }); return; }
  if (existing.protocol === 'subscription') {
    res.status(403).json({ error: '订阅账号平台不能共享', code: 'SUBSCRIPTION_NOT_SHAREABLE' });
    return;
  }
  if (!canPublishShared('platform', userId(req))) {
    res.status(403).json({ error: '共享平台需要管理员授权（share.platform.publish）', code: 'FORBIDDEN' });
    return;
  }
  const isPublic = !!req.body?.isPublic;
  db.prepare('UPDATE platform SET is_public = ? WHERE id = ?').run(isPublic ? 1 : 0, pid);
  const row = db.prepare('SELECT * FROM platform WHERE id = ?').get(pid);
  res.json({ data: rowToP(row) });
});

router.post('/', (req: Request, res: Response) => {
  const { name, protocol, apiUrl, apiKeyEnc, headers, pauseMinMs, pauseMaxMs } = req.body || {};
  if (!name) { res.status(400).json({ error: '名称为必填项' }); return; }
  if (protocol === 'subscription') {
    res.status(400).json({ error: '订阅模型平台请使用专用登录入口创建' });
    return;
  }
  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, pause_min_ms, pause_max_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
  ).run(id, userId(req), name, protocol || 'openai', apiUrl || null, apiKeyEnc || null, JSON.stringify(headers || {}), 1, pauseMinMs || 0, pauseMaxMs || 0, now);
  if (apiKeyEnc) {
    try { addApiKey(id, userId(req), apiKeyEnc, '默认Key'); } catch {}
  }
  const row = db.prepare('SELECT * FROM platform WHERE id = ?').get(id);
  res.json({ data: rowToP(row) });
});

// POST /ensure-local —— 幂等创建内置「本地模型」(Ollama) 平台，确定性 ID：ollama-local。
// 前端本地模型商城接入 Ollama 时调用，替代随机 ID 的 POST /（跨机器 ID 一致）。
router.post('/ensure-local', (req: Request, res: Response) => {
  const uid = userId(req);
  db.prepare(
    `INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, '本地模型', 'openai', ?, '', '{}', 1, 0, 0, 0, ?)`,
  ).run(LOCAL_MODEL_PLATFORM_ID, uid, OLLAMA_DEFAULT_URL, Date.now());
  const row = db.prepare('SELECT * FROM platform WHERE id = ?').get(LOCAL_MODEL_PLATFORM_ID);
  res.json({ data: rowToP(row) });
});

// === 内置厂商目录（2026-10-17 方案 §2.3） ===

// GET /catalog —— 目录 + 各厂商「已添加」态（页面宫格的数据源）。
// ★ 目录是「可添加清单」而不是「已有平台」：已添加态由 preset_key 反查，
//   不往库里塞 16 个没有 Key 的空平台（那会污染模型下拉）。
router.get('/catalog', (req: Request, res: Response) => {
  const added = db
    .prepare('SELECT id, name, preset_key FROM platform WHERE user_id = ? AND preset_key IS NOT NULL')
    .all(userId(req)) as any[];
  const byKey = new Map(added.map((r) => [r.preset_key, r]));
  res.json({
    data: MODEL_PROVIDER_PRESETS.map((p) => {
      const row = byKey.get(p.key);
      return {
        ...p,
        added: !!row,
        platformId: row?.id || null,
        platformName: row?.name || null,
      };
    }),
  });
});

// POST /from-preset —— 从目录添加厂商：预填 baseUrl/协议，带上 Key 才真建平台。
// 幂等：同一 preset_key 已存在则返回既有平台（宫格重复点击不报错），有传 Key 时补一把。
router.post('/from-preset', (req: Request, res: Response) => {
  const { presetKey, apiKey, name } = req.body || {};
  const preset = typeof presetKey === 'string' ? findProviderPreset(presetKey) : undefined;
  if (!preset) { res.status(400).json({ error: '未知的厂商目录项' }); return; }
  if (preset.protocol === 'web-session') {
    res.status(400).json({ error: '网页会话平台请使用账号配置入口创建' });
    return;
  }
  const requestedProtocolRaw = String(req.body?.protocol ?? '').trim();
  const requestedProtocol = requestedProtocolRaw ? normalizeProtocol(requestedProtocolRaw) : preset.protocol;
  const protocol = (
    requestedProtocol === preset.protocol
    || !!preset.urlByProtocol?.[requestedProtocol]
  ) ? requestedProtocol : preset.protocol;
  const requestedUrl = typeof req.body?.apiUrl === 'string' ? req.body.apiUrl.trim() : '';
  const apiUrl = requestedUrl || preset.urlByProtocol?.[protocol] || preset.baseUrl;
  try {
    const parsed = new URL(apiUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error('invalid');
    }
  } catch {
    res.status(400).json({ error: 'API 地址必须是有效的 HTTP/HTTPS 地址，且不能包含账号密码' });
    return;
  }
  const uid = userId(req);
  const existing = db.prepare('SELECT * FROM platform WHERE user_id = ? AND preset_key = ?').get(uid, preset.key) as any;
  if (existing) {
    if (apiKey) { try { addApiKey(existing.id, uid, apiKey, '默认Key'); } catch { /* 重复 Key 等忽略 */ } }
    res.json({ data: rowToP(existing), existed: true });
    return;
  }
  const id = uuid();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      'INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 0, 0, ?)',
    ).run(id, uid, name || preset.name, protocol, apiUrl, apiKey || null, '{}', preset.key, now);
    if (apiKey) addApiKey(id, uid, apiKey, '默认Key');
  });
  tx();
  res.json({ data: rowToP(db.prepare('SELECT * FROM platform WHERE id = ?').get(id)) });
});

/**
 * 网页会话平台：平台配置与模型一次创建，账号密码单独 AES-GCM 加密保存。
 * 该接口不接受任意页面脚本，只接受 URL、受控选择器和登录凭据。
 */
router.post('/web-session', (req: Request, res: Response) => {
  const {
    name, preset, siteUrl, loginUrl, chatUrl, selectors,
    responseTimeoutMs, quota,
  } = req.body || {};
  const displayName = String(name || '').trim().slice(0, 64);
  const accountInputs = webSessionAccountInputs(req.body || {});
  if (!displayName) { res.status(400).json({ error: '平台名称不能为空' }); return; }
  if (!accountInputs.length || accountInputs.some((item) => !item.username || !item.password)) {
    res.status(400).json({ error: '网页会话账号池至少需要一个账号，且每个账号都要填写密码' });
    return;
  }

  let config;
  try {
    config = normalizeWebSessionConfig({
      preset,
      siteUrl,
      loginUrl,
      chatUrl,
      selectors,
      responseTimeoutMs,
      quota,
    });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '网页会话配置无效' });
    return;
  }

  const uid = userId(req);
  const id = uuid();
  const credentialIds = accountInputs.map(() => `pw_webchat_${uuid()}`);
  const now = Date.now();
  const presetKey = providerPresetKeyForWebSession(config.preset);
  const providerPreset = presetKey ? findProviderPreset(presetKey) : undefined;
  const template = findWebSessionTemplate(config.preset);
  const models = webSessionModelsForPreset(config.preset);
  const modelId = models.find((model) => model.default && model.type === 'llm')?.id
    || models.find((model) => model.type === 'llm')?.id
    || 'web-session';
  const headersJson = JSON.stringify({
    webSession: config,
    webSessionCredentialIds: credentialIds,
    webSessionCredentialId: credentialIds[0],
  });
  const host = new URL(config.siteUrl).hostname;
  const tx = db.transaction(() => {
    db.prepare(
      'INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, 0, 0, ?)',
    ).run(
      id,
      uid,
      displayName,
      'web-session',
      config.chatUrl,
      headersJson,
      providerPreset ? 1 : 0,
      presetKey,
      now,
    );
    const insertCredential = db.prepare(
      'INSERT INTO saved_password (id, user_id, host, url, name, username, password_enc, form_meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    accountInputs.forEach((account, index) => {
      insertCredential.run(
        credentialIds[index],
        uid,
        host,
        config.loginUrl,
        `网页会话 · ${displayName} · ${account.username}`,
        account.username,
        encrypt(account.password),
        JSON.stringify({ webSessionPlatformId: id, poolIndex: index }),
        now,
        now,
      );
    });
    const insertModel = db.prepare(
      'INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, is_default, is_builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, 0, ?)',
    );
    for (const presetModel of models) {
      insertModel.run(
        uuid(),
        id,
        uid,
        presetModel.id,
        presetModel.label,
        presetModel.type,
        JSON.stringify(presetModel.capabilities),
        JSON.stringify({}),
        presetModel.description || `${template?.name || displayName} · ${presetModel.label}`,
        presetModel.default ? 1 : 0,
        now,
      );
    }
  });
  tx();
  res.json({
    data: {
      id,
      modelId,
      accounts: accountInputs.map((account, index) => ({
        id: credentialIds[index],
        username: account.username,
      })),
    },
  });
});

router.get('/:id/web-session', (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM platform WHERE id = ? AND user_id = ?').get(req.params.id, userId(req)) as any;
  if (!row || row.protocol !== 'web-session') {
    res.status(404).json({ error: '网页会话平台不存在' });
    return;
  }
  const config = parseStoredWebSessionConfig(row.headers_json);
  const accounts = webSessionAccountRows(row, userId(req));
  const quotaUsage = config ? getWebSessionQuotaUsage(row.id, config) : null;
  const usageByAccount = new Map((quotaUsage?.accounts || []).map((item) => [item.accountId, item]));
  res.json({
    data: {
      id: row.id,
      name: row.name,
      config,
      username: accounts[0]?.username || '',
      hasPassword: accounts.length > 0,
      accounts: accounts.map((account) => ({
        id: account.id,
        username: account.username,
        quotaUsage: usageByAccount.get(account.id) || null,
      })),
      quotaUsage,
    },
  });
});

router.patch('/:id/web-session', async (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM platform WHERE id = ? AND user_id = ?').get(req.params.id, userId(req)) as any;
  if (!row || row.protocol !== 'web-session') {
    res.status(404).json({ error: '网页会话平台不存在' });
    return;
  }
  const {
    name, preset, siteUrl, loginUrl, chatUrl, selectors,
    responseTimeoutMs, quota,
  } = req.body || {};
  const displayName = String(name || row.name || '').trim().slice(0, 64);
  if (!displayName) { res.status(400).json({ error: '平台名称不能为空' }); return; }
  let config;
  try {
    config = normalizeWebSessionConfig({
      preset,
      siteUrl,
      loginUrl,
      chatUrl,
      selectors,
      responseTimeoutMs,
      quota,
    });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '网页会话配置无效' });
    return;
  }
  let headers: any = {};
  try { headers = JSON.parse(row.headers_json || '{}'); } catch {}
  const currentIds = storedWebSessionCredentialIds(row.headers_json);
  if (!currentIds.length) {
    res.status(409).json({ error: '网页会话凭证缺失，请重新创建平台' });
    return;
  }
  const nextHost = new URL(config.siteUrl).hostname;
  let currentHost = '';
  try {
    const currentConfig = parseStoredWebSessionConfig(row.headers_json);
    currentHost = currentConfig ? new URL(currentConfig.siteUrl).hostname : '';
  } catch {}

  const poolInput = Array.isArray(req.body?.accounts);
  const credentialInputs = webSessionAccountInputs(req.body || {});
  const ownerId = userId(req);
  const existingRows = db.prepare(
    `SELECT id, username FROM saved_password
     WHERE user_id = ? AND id IN (${currentIds.map(() => '?').join(',')})`,
  ).all(ownerId, ...currentIds) as Array<{ id: string; username: string }>;
  const existingById = new Map(existingRows.map((item) => [item.id, item]));
  const operations: Array<
    | { kind: 'update'; id: string; username: string; password: string; profileChanged: boolean }
    | { kind: 'insert'; id: string; username: string; password: string }
  > = [];
  let nextIds = [...currentIds];

  if (poolInput) {
    if (!credentialInputs.length) {
      res.status(400).json({ error: '网页会话账号池至少保留一个账号' });
      return;
    }
    const seenIds = new Set<string>();
    const seenUsernames = new Set<string>();
    nextIds = [];
    for (const input of credentialInputs) {
      const usernameKey = input.username.toLowerCase();
      if (!input.username) {
        res.status(400).json({ error: '账号池中每个账号都必须填写账号' });
        return;
      }
      if (seenUsernames.has(usernameKey)) {
        res.status(400).json({ error: `账号池中存在重复账号：${input.username}` });
        return;
      }
      seenUsernames.add(usernameKey);
      if (input.id) {
        if (!currentIds.includes(input.id) || !existingById.has(input.id)) {
          res.status(400).json({ error: '账号池中包含不存在或已移除的凭证' });
          return;
        }
        if (seenIds.has(input.id)) {
          res.status(400).json({ error: '账号池中存在重复凭证 ID' });
          return;
        }
        seenIds.add(input.id);
        const current = existingById.get(input.id)!;
        const profileChanged = !!input.password || input.username !== current.username;
        operations.push({
          kind: 'update',
          id: input.id,
          username: input.username,
          password: input.password,
          profileChanged,
        });
        nextIds.push(input.id);
      } else {
        if (!input.password) {
          res.status(400).json({ error: `新账号 ${input.username} 必须填写密码` });
          return;
        }
        const newId = `pw_webchat_${uuid()}`;
        operations.push({ kind: 'insert', id: newId, username: input.username, password: input.password });
        nextIds.push(newId);
      }
    }
  } else if (credentialInputs.length) {
    const input = credentialInputs[0];
    const firstId = currentIds[0];
    const current = existingById.get(firstId);
    if (!input.username) {
      res.status(400).json({ error: '修改网页会话账号时必须填写账号' });
      return;
    }
    if (!current) {
      if (!input.password) {
        res.status(400).json({ error: '网页会话凭证缺失，请填写密码后重新保存' });
        return;
      }
      const newId = `pw_webchat_${uuid()}`;
      operations.push({ kind: 'insert', id: newId, username: input.username, password: input.password });
      nextIds = [newId, ...currentIds.slice(1)];
    } else {
      operations.push({
        kind: 'update',
        id: firstId,
        username: input.username,
        password: input.password,
        profileChanged: !!input.password || input.username !== current.username,
      });
    }
  }

  const removedIds = currentIds.filter((id) => !nextIds.includes(id));
  const changedProfileIds = operations
    .filter((item) => item.kind === 'insert' || item.profileChanged)
    .map((item) => item.id);
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      'UPDATE platform SET name = ?, api_url = ?, headers_json = ?, preset_key = ? WHERE id = ?',
    ).run(
      displayName,
      config.chatUrl,
      JSON.stringify({
        ...headers,
        webSession: config,
        webSessionCredentialIds: nextIds,
        webSessionCredentialId: nextIds[0],
      }),
      config.preset === 'tiancai' ? 'tiancai-web' : null,
      row.id,
    );
    for (const operation of operations) {
      if (operation.kind === 'insert') {
        db.prepare(
          `INSERT INTO saved_password
           (id, user_id, host, url, name, username, password_enc, form_meta_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          operation.id,
          ownerId,
          nextHost,
          config.loginUrl,
          `网页会话 · ${displayName} · ${operation.username}`,
          operation.username,
          encrypt(operation.password),
          JSON.stringify({ webSessionPlatformId: row.id }),
          now,
          now,
        );
      } else if (operation.password) {
        db.prepare(
          `UPDATE saved_password
           SET host = ?, url = ?, name = ?, username = ?, password_enc = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        ).run(
          nextHost,
          config.loginUrl,
          `网页会话 · ${displayName} · ${operation.username}`,
          operation.username,
          encrypt(operation.password),
          now,
          operation.id,
          ownerId,
        );
      } else {
        db.prepare(
          `UPDATE saved_password
           SET host = ?, url = ?, name = ?, username = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        ).run(
          nextHost,
          config.loginUrl,
          `网页会话 · ${displayName} · ${operation.username}`,
          operation.username,
          now,
          operation.id,
          ownerId,
        );
      }
    }
    for (const removedId of removedIds) {
      db.prepare('DELETE FROM saved_password WHERE id = ? AND user_id = ?').run(removedId, ownerId);
      db.prepare(
        'DELETE FROM web_session_account_quota_usage WHERE platform_id = ? AND account_id = ?',
      ).run(row.id, removedId);
      db.prepare(
        'DELETE FROM web_session_account_health WHERE platform_id = ? AND account_id = ?',
      ).run(row.id, removedId);
    }
    db.prepare(
      'UPDATE model SET alias = ?, description = ? WHERE platform_id = ? AND user_id = ?',
    ).run(
      displayName,
      `${findWebSessionTemplate(config.preset)?.name || '网页会话'} · DOM 提交与回答读回`,
      row.id,
      ownerId,
    );
  });
  tx();
  if (nextHost !== currentHost) {
    await deleteWebSessionProfile(row.id);
  } else {
    for (const id of new Set([...removedIds, ...changedProfileIds])) {
      await deleteWebSessionProfile(row.id, id);
    }
    if (!removedIds.length && !changedProfileIds.length) {
      await resetWebSessionRuntime(row.id);
    }
  }
  const updated = db.prepare('SELECT * FROM platform WHERE id = ?').get(row.id) as any;
  res.json({
    data: {
      id: row.id,
      accounts: webSessionAccountRows(updated, ownerId),
    },
  });
});

router.post('/:id/web-session/login-test', async (req: Request, res: Response) => {
  const row = db.prepare('SELECT id FROM platform WHERE id = ? AND user_id = ? AND protocol = ?')
    .get(req.params.id, userId(req), 'web-session') as any;
  if (!row) {
    res.status(404).json({ error: '网页会话平台不存在' });
    return;
  }
  const accountId = String(req.body?.accountId || '').trim() || undefined;
  const result = await testWebSessionLogin(row.id, accountId);
  res.status(result.ok ? 200 : 409).json({ data: result });
});

// POST /custom-model —— 「自定义模型」一步式对话框的后端（方案 §2.4）。
// ★ 为什么必须一个事务：分两步（先建平台再建模型）会在中间失败时留下
//   「平台建了、模型没建」的半成品 —— 用户看到平台卡片点进去是空的，且删不干净。
router.post('/custom-model', (req: Request, res: Response) => {
  const { apiFormat, modelId, displayName, apiUrl, apiKey, pricing } = req.body || {};
  const protocol = normalizeProtocol(apiFormat);
  const mid = typeof modelId === 'string' ? modelId.trim() : '';
  if (!mid) { res.status(400).json({ error: '模型 ID 为必填项' }); return; }
  const label = (typeof displayName === 'string' && displayName.trim() ? displayName.trim() : mid).slice(0, 64);
  const uid = userId(req);
  const id = uuid();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      'INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, 0, 0, ?)',
    ).run(id, uid, label, protocol, apiUrl || null, apiKey || null, '{}', now);
    if (apiKey) addApiKey(id, uid, apiKey, '默认Key');
    db.prepare(
      'INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, is_default, is_builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
    ).run(uuid(), id, uid, mid, label, 'llm', null,
      JSON.stringify(inferCapabilitiesFromModelId(mid)), JSON.stringify(pricing || {}), null, 1, 0, now);
  });
  tx();
  res.json({ data: { platformId: id, modelId: mid } });
});

router.delete('/:id', async (req: Request, res: Response) => {
  const pid = req.params.id;
  const existing = db.prepare('SELECT * FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req)) as any;
  if (!existing) { res.status(404).json({ error: '平台不存在' }); return; }

  if (existing.protocol === 'web-session') {
    for (const credentialId of storedWebSessionCredentialIds(existing.headers_json)) {
      db.prepare('DELETE FROM saved_password WHERE id = ? AND user_id = ?').run(credentialId, userId(req));
    }
    db.prepare('DELETE FROM web_session_account_quota_usage WHERE platform_id = ?').run(pid);
    db.prepare('DELETE FROM web_session_account_health WHERE platform_id = ?').run(pid);
    db.prepare('DELETE FROM web_session_quota_usage WHERE platform_id = ?').run(pid);
    await deleteWebSessionProfile(pid);
  }
  if (existing.protocol === 'subscription') {
    db.prepare('DELETE FROM subscription_account WHERE platform_id = ? AND user_id = ?').run(pid, userId(req));
  }
  db.prepare('DELETE FROM model WHERE platform_id = ?').run(pid);
  db.prepare('DELETE FROM platform WHERE id = ?').run(pid);
  res.json({ ok: true });
});

router.patch('/:id', (req: Request, res: Response) => {
  const pid = req.params.id;
  const existing = db.prepare('SELECT * FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req));
  if (!existing) { res.status(404).json({ error: '平台不存在' }); return; }
  const { name, protocol, apiUrl, apiKeyEnc, headers, pauseMinMs, pauseMaxMs, llmEnabled } = req.body || {};
  const configTouched = [name, protocol, apiUrl, apiKeyEnc, headers, pauseMinMs, pauseMaxMs].some((v) => v !== undefined);
  // ★ 模型候选池不在这里：候选池的「平台」层是**智能体平台**（所有智能体的默认池，
  //   跨供应商），不是模型平台。该层走 PUT /api/model-pools/agent-platform（存 app_config）。
  //   见 services/model-pools.ts 文件头。
  // 「可供大模型调用」是使用偏好而非连接配置，内置平台也允许切（内置平台的连接信息才禁改）
  if (llmEnabled !== undefined) {
    db.prepare('UPDATE platform SET llm_enabled = ? WHERE id = ?').run(llmEnabled ? 1 : 0, pid);
    if (!configTouched) {
      res.json({ data: rowToP(db.prepare('SELECT * FROM platform WHERE id = ?').get(pid)) }); return;
    }
  }
  if ((existing as any).protocol === 'web-session' && configTouched) {
    res.status(400).json({ error: '网页会话平台请使用专用账号配置入口修改连接信息' });
    return;
  }
  if ((existing as any).protocol === 'subscription' && configTouched) {
    res.status(400).json({ error: '订阅模型平台请使用专用账号入口修改连接信息' });
    return;
  }
  if ((existing as any).is_builtin) {
    // ★ 目录来源内置厂商平台（有 preset_key）：连接**常量**（协议/API URL/headers，来自厂商文档）仍只读，
    //   但名称 / API Key / 请求停顿对用户开放（2026-10-18 实报「agnes 卡上没有编辑按钮」——
    //   厂商平台换个名、换把 Key 是正常诉求）。非目录内置平台维持原守卫。
    if (!(existing as any).preset_key) { res.status(403).json({ error: '内置平台不可编辑' }); return; }
    if ([protocol, apiUrl, headers].some((v) => v !== undefined)) {
      res.status(403).json({ error: '目录厂商平台的协议 / API URL 来自厂商文档，不可修改（名称与 Token 可编辑）' }); return;
    }
  }
  const sets: string[] = [];
  const vals: any[] = [];
  if (name !== undefined) { sets.push('name = ?'); vals.push(name); }
  if (protocol !== undefined) { sets.push('protocol = ?'); vals.push(protocol); }
  if (apiUrl !== undefined) { sets.push('api_url = ?'); vals.push(apiUrl); }
  if (apiKeyEnc !== undefined) { sets.push('api_key_enc = ?'); vals.push(apiKeyEnc); }
  if (headers !== undefined) { sets.push('headers_json = ?'); vals.push(JSON.stringify(headers)); }
  if (pauseMinMs !== undefined) { sets.push('pause_min_ms = ?'); vals.push(pauseMinMs); }
  if (pauseMaxMs !== undefined) { sets.push('pause_max_ms = ?'); vals.push(pauseMaxMs); }
  if (sets.length === 0) { res.json({ data: rowToP(existing) }); return; }
  vals.push(pid);
  db.prepare(`UPDATE platform SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const updated = db.prepare('SELECT * FROM platform WHERE id = ?').get(pid);
  res.json({ data: rowToP(updated) });
});

// === Models (platform-scoped + global) ===

router.get('/all-models', (req: Request, res: Response) => {

  // 可见模型 = 自己的 ∪ 共享平台的 ∪ 单模型共享（is_public=1）。
  // ★ shared = 可见但非本人拥有（含公开共享与 ACL 授权），是「团队来源」的唯一判定，
  //   前端选择器只读这个字段展示标签，不允许自行比对 user_id。占位符：SELECT 1 + WHERE 4。
  const rows = db.prepare(`SELECT *, (COALESCE(user_id,'') <> ?) AS shared FROM model WHERE (user_id = ? OR platform_id ${SHARED_PLATFORM_IN_SQL} OR is_public = 1 OR ${aclExistsSql('model', 'model.id')})
    AND id NOT LIKE 'local-model-%' AND platform_id NOT LIKE 'local-model-%'
    AND platform_id NOT IN (SELECT id FROM platform WHERE protocol = 'web-session')
    ORDER BY platform_id, is_default DESC`).all(userId(req), userId(req), userId(req), userId(req), userId(req));
  res.json({ data: rows.map(rowToM) });
});

// GET /models/:mid/runtime-window —— 动态实测窗口（2026-12-13）。
// 返回实测样本 + 三层预算（标称/策略/最终），供模型面板展示"这个端点真实能吃多少"。
router.get('/models/:mid/runtime-window', (req: Request, res: Response) => {
  const mid = req.params.mid;
  const m = db.prepare('SELECT * FROM model WHERE id = ?').get(mid) as any;
  if (!m) { res.status(404).json({ error: '模型不存在' }); return; }
  const platform = db.prepare('SELECT api_url FROM platform WHERE id = ?').get(m.platform_id) as any;
  const endpoint = String(platform?.api_url || '');
  const row = getRuntimeWindow(m.platform_id, m.model_id, endpoint);
  const policyBudget = effectiveContextLimit(Number(m.context_window) || 0);
  const budget = resolveWindowBudgetFromPolicy(policyBudget, row ? {
    overflowAt: row.overflowAt,
    maxSuccessTokens: row.maxSuccessTokens,
  } : null);
  res.json({
    data: {
      declaredWindow: m.context_window,
      policyBudget: budget.policyBudget,
      runtimeBudget: Number.isFinite(budget.runtimeBudget) ? budget.runtimeBudget : null,
      finalBudget: budget.finalBudget,
      source: row ? budget.source : 'policy',
      overflowAt: row?.overflowAt ?? null,
      maxSuccessTokens: row?.maxSuccessTokens ?? null,
      overflowHits: row?.overflowHits ?? 0,
      successHits: row?.successHits ?? 0,
    },
  });
});

// POST /models/:mid/share —— 单模型共享开关（私有平台里挑几个模型授权大家用）。
// 权限：模型归属者 + multi 模式需 share.model.publish（guest 单机恒可）。
router.post('/models/:mid/share', (req: Request, res: Response) => {
  const mid = req.params.mid;
  const m = db.prepare('SELECT * FROM model WHERE id = ? AND user_id = ?').get(mid, userId(req)) as any;
  if (!m) { res.status(404).json({ error: '模型不存在或无权共享（只有模型归属者能设置共享）' }); return; }
  const platform = db.prepare('SELECT protocol FROM platform WHERE id = ?').get(m.platform_id) as any;
  if (platform?.protocol === 'subscription') {
    res.status(403).json({ error: '订阅账号模型不能共享', code: 'SUBSCRIPTION_NOT_SHAREABLE' });
    return;
  }
  if (!canPublishShared('model', userId(req))) {
    res.status(403).json({ error: '共享模型需要管理员授权（share.model.publish）', code: 'FORBIDDEN' });
    return;
  }
  db.prepare('UPDATE model SET is_public = ? WHERE id = ?').run(req.body?.isPublic ? 1 : 0, mid);
  res.json({ data: rowToM(db.prepare('SELECT * FROM model WHERE id = ?').get(mid)) });
});

router.get('/:pid/models', (req: Request, res: Response) => {
  const pid = req.params.pid;
  // 平台可读（自己的或共享的）→ 其模型全部可见；私有平台里**单模型共享**的行也可见
  const platform = db.prepare(`SELECT id FROM platform WHERE id = ? AND ${platformReadableCond('user_id', 'id')}`).get(pid, userId(req), userId(req), userId(req), userId(req));
  if (!platform) {
    // 平台本身不可读：仍允许看到其中单模型共享的行（不能 404 掉整个列表）。
    // 占位符：shared 1 + platform_id 1 + owner 1 + ACL 3 = 6。
    const rows = db.prepare(`SELECT *, (COALESCE(user_id,'') <> ?) AS shared FROM model WHERE platform_id = ? AND (is_public = 1 OR user_id = ? OR ${aclExistsSql('model', 'model.id')})
    ORDER BY is_default DESC`).all(userId(req), pid, userId(req), userId(req), userId(req), userId(req));
    if (rows.length) { res.json({ data: rows.map(rowToM) }); return; }
    res.status(404).json({ error: '平台不存在' });
    return;
  }
  const rows = db.prepare(`SELECT *, (COALESCE(user_id,'') <> ?) AS shared FROM model WHERE platform_id = ? AND (user_id = ? OR is_public = 1 OR user_id = (SELECT user_id FROM platform WHERE id = ?)) ORDER BY is_default DESC`).all(userId(req), pid, userId(req), pid);
  res.json({ data: rows.map(rowToM) });
});

router.post('/:pid/models', (req: Request, res: Response) => {
  const pid = req.params.pid;
  const platform = db.prepare('SELECT id, is_builtin, preset_key FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req));
  if (!platform) { res.status(404).json({ error: '平台不存在' }); return; }
  // ★ 内置平台的禁改范围是**连接配置**（PATCH 拦），不是模型数据（2026-10-18 方案 §2.3）：
  //   目录来源的内置厂商平台（有 preset_key）要能「拉模型 / 设默认」，否则加完 Key 没法用。
  //   非目录来源的内置平台（如 ollama-local，模型由本地模型商城服务端直写）维持原守卫。
  if ((platform as any).is_builtin && !(platform as any).preset_key) { res.status(403).json({ error: '内置平台不可添加模型' }); return; }
  const {
    modelId, alias, type, contextWindow, maxTokens, reasoningEffort, capabilities, pricing, enabled, isDefault,
    description, priority,
  } = req.body || {};
  if (!modelId) { res.status(400).json({ error: 'modelId 为必填项' }); return; }
  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, max_tokens, reasoning_effort, capabilities_json, pricing_json, description, enabled, is_default, priority, is_builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
    // ★★★ D7（2026-10-10）：**保留 null 语义**（`||` 会把 null 兜成 1M，使前端改动白做）。
    //   背景：`resolveContextWindow` 把"恰好 1M"判为"用户没填"→ 退 32K 保守估算；
    //   而前端新增表单以前预填 1M ⇒ "没填"与"真 1M"**同形**（实测生产库 **561 个模型全是
    //   1048576**，含确实 1M 的 glm-5.3-prime / deepseek-v4.1-flash）⇒ **全被按 32K 估**。
    //   ⇒ 存 NULL（schema 允许，无 NOT NULL），与"真 1M"可区分。
  ).run(id, pid, userId(req), modelId, alias || null, type || 'llm',
    (contextWindow === null || contextWindow === undefined) ? null : contextWindow,
    (maxTokens === null || maxTokens === undefined || maxTokens === '') ? null : Number(maxTokens),
    (reasoningEffort === null || reasoningEffort === undefined || reasoningEffort === '') ? null : String(reasoningEffort),
    JSON.stringify(resolveCapabilities(modelId, capabilities)), JSON.stringify(pricing || {}), description || null,
    enabled !== undefined ? (enabled ? 1 : 0) : 1, isDefault ? 1 : 0,
    normalizeModelPriority(priority), now);
  res.json({ data: rowToM(db.prepare('SELECT * FROM model WHERE id = ?').get(id)) });
});

router.patch('/models/:mid', (req: Request, res: Response) => {
  const mid = req.params.mid;
  const row = db.prepare('SELECT * FROM model WHERE id = ? AND user_id = ?').get(mid, userId(req)) as any;
  if (!row) { res.status(404).json({ error: '模型不存在' }); return; }
  // 可见性与调度优先级是使用偏好，内置模型同样可调；别名/默认值等连接配置才只读
  if (req.body.visible !== undefined || req.body.priority !== undefined) {
    const preferences: string[] = [];
    const values: unknown[] = [];
    if (req.body.visible !== undefined) {
      preferences.push('visible = ?');
      values.push(req.body.visible ? 1 : 0);
    }
    if (req.body.priority !== undefined) {
      preferences.push('priority = ?');
      values.push(normalizeModelPriority(req.body.priority));
    }
    values.push(mid);
    db.prepare(`UPDATE model SET ${preferences.join(', ')} WHERE id = ?`).run(...values);
    const others = ['modelId', 'alias', 'type', 'isDefault', 'contextWindow', 'maxTokens', 'reasoningEffort', 'capabilities', 'pricing', 'description']
      .some((k) => req.body[k] !== undefined);
    if (!others) { res.json({ data: rowToM(db.prepare('SELECT * FROM model WHERE id = ?').get(mid)) }); return; }
  }
  if (row.is_builtin) { res.status(403).json({ error: '内置模型不可编辑' }); return; }
  const sets: string[] = [];
  const vals: any[] = [];
  if (req.body.modelId !== undefined) {
    const modelId = String(req.body.modelId || '').trim();
    if (!modelId) { res.status(400).json({ error: 'modelId 不能为空' }); return; }
    sets.push('model_id = ?');
    vals.push(modelId);
  }
  if (req.body.type !== undefined) {
    const type = String(req.body.type || '').trim();
    if (!type) { res.status(400).json({ error: '模型类型不能为空' }); return; }
    sets.push('type = ?');
    vals.push(type);
  }
  if (req.body.alias !== undefined) { sets.push('alias = ?'); vals.push(req.body.alias); }
  if (req.body.isDefault !== undefined) { sets.push('is_default = ?'); vals.push(req.body.isDefault ? 1 : 0); }
  if (req.body.enabled !== undefined) { sets.push('enabled = ?'); vals.push(req.body.enabled ? 1 : 0); }
  if (req.body.contextWindow !== undefined) { sets.push('context_window = ?'); vals.push(req.body.contextWindow); }
  if (req.body.maxTokens !== undefined) {
    sets.push('max_tokens = ?');
    vals.push(req.body.maxTokens === null || req.body.maxTokens === '' ? null : Number(req.body.maxTokens));
  }
  if (req.body.reasoningEffort !== undefined) {
    sets.push('reasoning_effort = ?');
    vals.push(req.body.reasoningEffort === null || req.body.reasoningEffort === '' ? null : String(req.body.reasoningEffort));
  }
  if (req.body.capabilities !== undefined) { sets.push('capabilities_json = ?'); vals.push(JSON.stringify(req.body.capabilities)); }
  if (req.body.pricing !== undefined) { sets.push('pricing_json = ?'); vals.push(JSON.stringify(req.body.pricing)); }
  if (req.body.description !== undefined) { sets.push('description = ?'); vals.push(req.body.description); }
  if (sets.length === 0) { res.json({ data: rowToM(row) }); return; }
  vals.push(mid);
  db.prepare(`UPDATE model SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  res.json({ data: rowToM(db.prepare('SELECT * FROM model WHERE id = ?').get(mid)) });
});

router.delete('/models/:mid', (req: Request, res: Response) => {
  const mid = req.params.mid;
  const row = db.prepare('SELECT id, is_builtin FROM model WHERE id = ? AND user_id = ?').get(mid, userId(req));
  if (!row) {
    res.status(404).json({ error: '模型不存在' }); return;
  }

  db.prepare('DELETE FROM model WHERE id = ?').run(mid);
  res.json({ ok: true });
});

router.post('/models/batch', (req: Request, res: Response) => {
  const { platformId, models } = req.body || {};
  if (!platformId || !Array.isArray(models)) { res.status(400).json({ error: 'platformId 和 models 为必填项' }); return; }
  const platform = db.prepare('SELECT id, is_builtin, preset_key FROM platform WHERE id = ? AND user_id = ?').get(platformId, userId(req));
  if (!platform) { res.status(404).json({ error: '平台不存在' }); return; }
  // 同 POST /:pid/models：目录来源内置平台开放模型数据层（拉模型），非目录内置仍禁
  if ((platform as any).is_builtin && !(platform as any).preset_key) { res.status(403).json({ error: '内置平台不可拉取或修改模型' }); return; }
  const uid = userId(req);
  const now = Date.now();

  const existingRows = db.prepare('SELECT model_id, is_builtin FROM model WHERE platform_id = ? AND user_id = ?').all(platformId, uid) as any[];
  const existingIds = new Set(existingRows.map((r: any) => r.model_id));
  const remoteIds = new Set(models.map((m: any) => m.modelId));

  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, enabled, is_default, is_builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
  );
  // 内置本地模型平台的模型行使用确定性 ID（ollama-local__<model_id>），跨机器一致
  const newRowId = (modelId: string) =>
    platformId === LOCAL_MODEL_PLATFORM_ID ? `${LOCAL_MODEL_PLATFORM_ID}__${modelId}` : uuid();

  // 拉取远程模型语义：同名只重新启用（不动用户配置），远程新增的入库，库里多出的隐藏
  //（enabled=0，不删除；下次远端又出现会被重新放开）。is_builtin = 1 的行不参与拉取
  db.transaction(() => {
    for (const m of models) {
      if (existingIds.has(m.modelId)) {
        // 同名：不动别名/类型/上下文等用户配置，仅「重新启用」（enabled=1），
        // 使远端再次出现的模型自动放开；is_builtin 行本就一直启用，跳过
        db.prepare('UPDATE model SET enabled = 1 WHERE platform_id = ? AND user_id = ? AND model_id = ? AND is_builtin = 0').run(platformId, uid, m.modelId);
        // ★ 2026-10-19 校准：历史行曾被一律写成哨兵默认值 1M（服务端把它当"未声明"→ 按 32K 估算，
        //   长任务反复压缩）。本次拉取若带来明确窗口，且该行仍是 NULL/哨兵值（说明用户没手填过），补写。
        //   用户手动改过的值一律不动。
        const incoming = Number((m as any).contextWindow);
        if (Number.isFinite(incoming) && incoming > 0) {
          db.prepare(
            `UPDATE model SET context_window = ?
             WHERE platform_id = ? AND user_id = ? AND model_id = ? AND is_builtin = 0
               AND (context_window IS NULL OR context_window = ?)`,
          ).run(incoming, platformId, uid, m.modelId, DEFAULT_CONTEXT_WINDOW);
        }
        continue;
      }
      // ★ D7：null = 未声明，不兜成 1M
      insertStmt.run(newRowId(m.modelId), platformId, uid, m.modelId, m.alias || null, m.type || 'llm',
        (m.contextWindow === null || m.contextWindow === undefined) ? null : m.contextWindow,
        JSON.stringify(resolveCapabilities(m.modelId, m.capabilities)), JSON.stringify(m.pricing || {}),
        m.enabled !== undefined ? (m.enabled ? 1 : 0) : 1, m.isDefault ? 1 : 0, now);
    }
    for (const r of existingRows) {
      if (!remoteIds.has(r.model_id) && !r.is_builtin) {
        db.prepare('UPDATE model SET enabled = 0 WHERE platform_id = ? AND user_id = ? AND model_id = ? AND is_builtin = 0').run(platformId, uid, r.model_id);
      }
    }
  })();

  const rows = db.prepare('SELECT * FROM model WHERE platform_id = ? AND user_id = ?').all(platformId, uid);
  res.json({ data: rows.map(rowToM) });
});

// === Platform API Keys（多 Token 池） ===

router.get('/:pid/keys', (req: Request, res: Response) => {
  const pid = req.params.pid;
  const platform = db.prepare('SELECT id FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req));
  if (!platform) { res.status(404).json({ error: '平台不存在' }); return; }
  res.json({ data: listApiKeys(pid).map(rowToKey) });
});

router.post('/:pid/keys', (req: Request, res: Response) => {
  const pid = req.params.pid;
  const platform = db.prepare('SELECT id, is_builtin, preset_key FROM platform WHERE id = ? AND user_id = ?').get(pid, userId(req));
  if (!platform) { res.status(404).json({ error: '平台不存在' }); return; }
  // 目录来源内置厂商平台（有 preset_key）允许加 Token（换 Key 是正常诉求）；非目录内置维持原守卫
  if ((platform as any).is_builtin && !(platform as any).preset_key) { res.status(403).json({ error: '内置平台不可添加 Key' }); return; }
  const { apiKey, label } = req.body || {};
  if (!apiKey) { res.status(400).json({ error: 'apiKey 为必填项' }); return; }
  try {
    const row = addApiKey(pid, userId(req), apiKey, label);
    res.json({ data: rowToKey(row) });
  } catch (e: any) {
    // addApiKey 失败（如密钥写入异常）返回结构化错误，避免请求直接崩成 500 裸栈
    logger.error(`[platforms] addApiKey 失败 pid=${pid}: ${e?.message || e}`);
    res.status(500).json({ error: e?.message || '添加 Token 失败' });
  }
});

router.patch('/keys/:kid', (req: Request, res: Response) => {
  const kid = req.params.kid;
  const row = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid) as any;
  if (!row) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const platform = db.prepare('SELECT user_id FROM platform WHERE id = ?').get(row.platform_id) as any;
  if (!platform || platform.user_id !== userId(req)) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const { apiKey, label, enabled } = req.body || {};
  updateApiKey(kid, { apiKey, label, enabled });
  const updated = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid);
  res.json({ data: rowToKey(updated) });
});

router.delete('/keys/:kid', (req: Request, res: Response) => {
  const kid = req.params.kid;
  const row = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid) as any;
  if (!row) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const platform = db.prepare('SELECT user_id FROM platform WHERE id = ?').get(row.platform_id) as any;
  if (!platform || platform.user_id !== userId(req)) { res.status(404).json({ error: 'Key 不存在' }); return; }
  deleteApiKey(kid);
  res.json({ ok: true });
});

router.post('/keys/:kid/reset', (req: Request, res: Response) => {
  const kid = req.params.kid;
  const row = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid) as any;
  if (!row) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const platform = db.prepare('SELECT user_id FROM platform WHERE id = ?').get(row.platform_id) as any;
  if (!platform || platform.user_id !== userId(req)) { res.status(404).json({ error: 'Key 不存在' }); return; }
  resetFailCount(kid);
  const updated = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid);
  res.json({ data: rowToKey(updated) });
});

// POST /keys/:kid/test —— 单 Key 连通性测试：用该 Key 直连平台上游 models 端点，
// 结果回写 token 池成功/失败记录（与代理轮换共用同一份 fail_count）。
// 始终返回 200 + ok 标志，避免前端把上游错误当请求异常抛出。
router.post('/keys/:kid/test', async (req: Request, res: Response) => {
  const kid = req.params.kid;
  const row = db.prepare('SELECT * FROM platform_api_key WHERE id = ?').get(kid) as any;
  if (!row) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const platform = db.prepare('SELECT user_id, api_url, protocol, headers_json FROM platform WHERE id = ?').get(row.platform_id) as any;
  if (!platform || platform.user_id !== userId(req)) { res.status(404).json({ error: 'Key 不存在' }); return; }
  const base = (platform.api_url || '').replace(/\/$/, '');
  if (!base) { res.json({ ok: false, status: 0, message: '平台未配置 API URL', durationMs: 0 }); return; }
  const anthropic = (platform.protocol || 'openai') === 'anthropic';
  const headers = buildProtocolHeaders(anthropic ? 'anthropic' : 'openai', row.api_key || '');
  try { Object.assign(headers, JSON.parse(platform.headers_json || '{}')); } catch {}
  const started = Date.now();
  try {
    const upstream = await fetchOutbound(
      resolveUpstreamUrl(base, 'models'),
      { headers, signal: AbortSignal.timeout(15000) },
      { label: '模型平台地址' },
    );
    const text = await upstream.text().catch(() => '');
    const durationMs = Date.now() - started;
    if (upstream.ok) {
      recordSuccess(kid);
      res.json({ ok: true, status: upstream.status, message: 'Key 有效', durationMs });
    } else {
      recordFailure(kid);
      res.json({ ok: false, status: upstream.status, message: `HTTP ${upstream.status} ${text.slice(0, 160)}`, durationMs });
    }
  } catch (e: any) {
    res.json({ ok: false, status: 0, message: `网络错误: ${e?.message || e}`, durationMs: Date.now() - started });
  }
});

/** 历史版本给内置「本地模型」(Ollama) 平台生成过随机 ID（uuid / p_ / m_ 前缀行），
 *  导致不同电脑上的内置数据 ID 不一致、悬空引用无法对账。
 *  启动时统一迁移为确定性 ID：平台 ollama-local、模型行 ollama-local__<model_id>，
 *  并同步全部引用（model / conversation / scheduled_task / agent / platform_api_key / app_config）。
 *  幂等：无旧平台行时直接返回；目标行已存在时合并删除旧行。 */
export function migrateLegacyLocalPlatformRows(): void {
  const legacy = db.prepare(
    "SELECT id FROM platform WHERE id != ? AND api_url LIKE '%11434%'",
  ).all(LOCAL_MODEL_PLATFORM_ID) as any[];
  for (const p of legacy) {
    const oldId = p.id;
    db.transaction(() => {
      // 平台/模型 ID 改名过程中存在中间悬挂态（子表先指向新 ID、父行后改名），
      // 延迟外键约束到 COMMIT 时统一校验（此时所有行已一致）
      db.pragma('defer_foreign_keys = ON');
      // 模型行 → 确定性 ID（ollama-local__<model_id>）
      const models = db.prepare('SELECT id FROM model WHERE platform_id = ?').all(oldId) as any[];
      for (const m of models) {
        const modelId = (db.prepare('SELECT model_id FROM model WHERE id = ?').get(m.id) as any)?.model_id;
        if (!modelId) continue;
        const newId = `${LOCAL_MODEL_PLATFORM_ID}__${modelId}`;
        const dup = db.prepare('SELECT id FROM model WHERE id = ?').get(newId);
        if (dup) {
          db.prepare('UPDATE conversation SET model_id = ? WHERE model_id = ?').run(newId, m.id);
          db.prepare('UPDATE scheduled_task SET model_id = ? WHERE model_id = ?').run(newId, m.id);
          db.prepare('UPDATE agent SET model_id = ? WHERE model_id = ?').run(newId, m.id);
          db.prepare('DELETE FROM model WHERE id = ?').run(m.id);
        } else {
          db.prepare('UPDATE conversation SET model_id = ?, platform_id = ? WHERE model_id = ?').run(newId, LOCAL_MODEL_PLATFORM_ID, m.id);
          db.prepare('UPDATE scheduled_task SET model_id = ?, platform_id = ? WHERE model_id = ?').run(newId, LOCAL_MODEL_PLATFORM_ID, m.id);
          db.prepare('UPDATE agent SET model_id = ?, platform_id = ? WHERE model_id = ?').run(newId, LOCAL_MODEL_PLATFORM_ID, m.id);
          db.prepare('UPDATE model SET id = ?, platform_id = ? WHERE id = ?').run(newId, LOCAL_MODEL_PLATFORM_ID, m.id);
        }
      }
      // 平台行：目标行不存在则原地改名；已存在（如 ensure-local 先建）则合并删除旧行
      const target = db.prepare('SELECT id FROM platform WHERE id = ?').get(LOCAL_MODEL_PLATFORM_ID);
      if (!target) {
        db.prepare('UPDATE platform SET id = ? WHERE id = ?').run(LOCAL_MODEL_PLATFORM_ID, oldId);
      } else {
        db.prepare('DELETE FROM model WHERE platform_id = ?').run(oldId);
        db.prepare('DELETE FROM platform WHERE id = ?').run(oldId);
      }
      db.prepare('UPDATE platform_api_key SET platform_id = ? WHERE platform_id = ?').run(LOCAL_MODEL_PLATFORM_ID, oldId);
      // app_config.embedding_config 里的 platformId 引用同步
      try {
        const row = db.prepare("SELECT value FROM app_config WHERE key = 'embedding_config'").get() as any;
        if (row?.value) {
          const cfg = JSON.parse(row.value);
          if (cfg?.platformId === oldId) {
            cfg.platformId = LOCAL_MODEL_PLATFORM_ID;
            db.prepare("UPDATE app_config SET value = ? WHERE key = 'embedding_config'").run(JSON.stringify(cfg));
          }
        }
      } catch { /* 配置损坏不阻塞迁移主流程 */ }
    })();
    logger.info(`[migrate] 本地模型平台已迁移为确定性 ID: ${oldId} -> ${LOCAL_MODEL_PLATFORM_ID}`);
  }
}

export default router;
